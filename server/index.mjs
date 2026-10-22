// P0 服务端：静态页 + 会话 API + SSE 流式对话。零框架依赖，只用 node:http。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { openStore } from '../db/index.mjs';
import { createProvider, describeError } from '../core/llm/index.mjs';
import { createOllamaProvider } from '../core/llm/ollama.mjs';
import { createOpenAiProvider } from '../core/llm/openai.mjs';
import { listConversations, createConversation, getMessages, runChatTurn } from '../core/chat.mjs';
import { createLlmExtractor } from '../core/extract.mjs';
import {
  mergeFacts,
  snapshot,
  confirmFact,
  rejectFact,
  updateFact,
  deleteFact,
  activeFactsForPrompt,
} from '../core/memory.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.join(HERE, '..', 'web');
const DATA_FILE = process.env.ASSISTANT_DB || path.join(HERE, '..', 'data', 'assistant.db');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

export function createApp({ store, provider, extractor = null }) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    try {
      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, { store, provider, extractor, pathname });
        return;
      }
      serveStatic(res, pathname);
    } catch (error) {
      if (!res.headersSent) sendJson(res, 500, { error: describeError(error) });
      else res.end();
      console.error('[server] 未处理异常:', error);
    }
  });
}

async function handleApi(req, res, { store, provider, extractor, pathname }) {
  if (req.method === 'GET' && pathname === '/api/health') {
    const llm = await provider.available();
    return sendJson(res, 200, {
      ok: true,
      llm: { provider: provider.name, model: provider.model, ...llm },
      db: {
        file: DATA_FILE,
        conversations: store.get('select count(*) as n from conversations').n,
        messages: store.get('select count(*) as n from messages').n,
      },
    });
  }

  if (req.method === 'GET' && pathname === '/api/conversations') {
    return sendJson(res, 200, { conversations: listConversations(store) });
  }

  if (req.method === 'POST' && pathname === '/api/conversations') {
    const body = await readJson(req);
    return sendJson(res, 201, { conversation: createConversation(store, body.title?.trim() || '新对话') });
  }

  const messagesMatch = pathname.match(/^\/api\/conversations\/(\d+)\/messages$/);
  if (req.method === 'GET' && messagesMatch) {
    const id = Number(messagesMatch[1]);
    if (!store.get('select id from conversations where id = ?', [id])) {
      return sendJson(res, 404, { error: '会话不存在' });
    }
    return sendJson(res, 200, { messages: getMessages(store, id) });
  }

  const conversationMatch = pathname.match(/^\/api\/conversations\/(\d+)$/);
  if (req.method === 'DELETE' && conversationMatch) {
    const id = Number(conversationMatch[1]);
    if (!store.get('select id from conversations where id = ?', [id])) {
      return sendJson(res, 404, { error: '会话不存在' });
    }
    store.run('delete from messages where conversation_id = ?', [id]);
    store.run('delete from conversations where id = ?', [id]);
    store.save();
    return sendJson(res, 200, { ok: true });
  }

  const chatMatch = pathname.match(/^\/api\/conversations\/(\d+)\/chat$/);
  if (req.method === 'POST' && chatMatch) {
    return handleChat(req, res, { store, provider, extractor, conversationId: Number(chatMatch[1]) });
  }

  if (req.method === 'GET' && pathname === '/api/profile') {
    return sendJson(res, 200, snapshot(store));
  }

  const factMatch = pathname.match(/^\/api\/profile\/facts\/(\d+)(?:\/(confirm|reject))?$/);
  if (factMatch) {
    const id = Number(factMatch[1]);
    const action = factMatch[2];

    if (req.method === 'POST' && action === 'confirm') {
      const fact = confirmFact(store, id);
      if (!fact) return sendJson(res, 404, { error: '事实不存在' });
      return sendJson(res, 200, { fact, profile: snapshot(store) });
    }

    if (req.method === 'POST' && action === 'reject') {
      rejectFact(store, id);
      return sendJson(res, 200, { profile: snapshot(store) });
    }

    if (req.method === 'PATCH' && !action) {
      const body = await readJson(req);
      const fact = updateFact(store, id, { value: body.value, confidence: body.confidence });
      if (!fact) return sendJson(res, 404, { error: '事实不存在' });
      return sendJson(res, 200, { fact, profile: snapshot(store) });
    }

    if (req.method === 'DELETE' && !action) {
      deleteFact(store, id);
      return sendJson(res, 200, { profile: snapshot(store) });
    }
  }

  return sendJson(res, 404, { error: `没有这个接口：${req.method} ${pathname}` });
}

async function handleChat(req, res, { store, provider, extractor, conversationId }) {
  const body = await readJson(req);
  const content = String(body.content ?? '').trim();

  if (!content) return sendJson(res, 400, { error: 'content 不能为空' });
  if (content.length > 4000) return sendJson(res, 400, { error: '单条消息上限 4000 字' });
  if (!store.get('select id from conversations where id = ?', [conversationId])) {
    return sendJson(res, 404, { error: '会话不存在' });
  }

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });

  const send = (event, data) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  send('start', { conversationId, provider: provider.name, model: provider.model });

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const result = await runChatTurn({
      store,
      provider,
      conversationId,
      content,
      signal: controller.signal,
      onDelta: (delta) => send('delta', { text: delta }),
    });

    if (result.failure) send('error', { message: describeError(result.failure) });
    send('done', {
      userMessageId: result.userMessageId,
      assistantMessageId: result.assistantMessageId,
      aborted: result.aborted,
      ms: result.ms,
    });

    // 检测到整段复读并重生成过：把气泡内容替换掉（流式已经吐过旧文本）
    if (result.regenerated) send('replace', { text: result.text, reason: 'duplicate' });

    // 抽取放在 done 之后：用户已经看到回复，档案更新晚一两秒不影响体验。
    if (extractor && result.text && !result.failure) {
      try {
        const facts = await extractor({
          userText: content,
          assistantText: result.text,
          existing: activeFactsForPrompt(store),
        });

        if (facts.length) {
          const summary = mergeFacts(store, facts);
          send('facts', {
            summary: {
              added: summary.added.length,
              staged: summary.staged.length,
              reinforced: summary.reinforced.length,
              superseded: summary.superseded.length,
              merged: summary.merged.length,
            },
            profile: snapshot(store),
          });
        }
      } catch (error) {
        console.error('[extract] 抽取失败:', error.message);
        send('facts', { error: `这次没能记下来：${describeError(error)}` });
      }
    }
  } catch (error) {
    send('error', { message: describeError(error) });
  } finally {
    if (!res.writableEnded) res.end();
  }
}

function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.join(WEB_DIR, rel);

  // 防目录穿越：解析后必须仍在 web/ 内
  if (!file.startsWith(WEB_DIR)) return sendJson(res, 403, { error: 'forbidden' });
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return sendJson(res, 404, { error: 'not found' });
  }

  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJson(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

/** 默认抽取器：Ollama 用单独的小模型（1.5B），openai 兼容服务复用同一端点。 */
function createDefaultExtractor(provider) {
  if (process.env.ASSISTANT_EXTRACT === 'off') return null;
  if (provider.name === 'mock') return createLlmExtractor({ provider });

  if (provider.name === 'openai') {
    const model = process.env.ASSISTANT_EXTRACT_MODEL || provider.model;
    // 抽取可以指向另一个端口上的更大模型：慢一点但不占对话的关键路径
    const baseUrl = process.env.ASSISTANT_EXTRACT_BASE || process.env.ASSISTANT_OPENAI_BASE;
    return createLlmExtractor({ provider: createOpenAiProvider({ model, baseUrl }) });
  }

  const model = process.env.ASSISTANT_EXTRACT_MODEL || 'qwen2.5:1.5b-instruct';
  return createLlmExtractor({ provider: createOllamaProvider({ model }) });
}

export async function startServer({
  port = Number(process.env.PORT || 8787),
  host = process.env.HOST || '127.0.0.1',
  provider = createProvider(),
  dbFile = DATA_FILE,
  extractor,
} = {}) {
  const store = await openStore(dbFile);
  const resolvedExtractor = extractor === null ? null : (extractor ?? createDefaultExtractor(provider));
  const server = createApp({ store, provider, extractor: resolvedExtractor });
  await new Promise((resolve) => server.listen(port, host, resolve));
  return { server, store, provider, extractor: resolvedExtractor, url: `http://${host}:${server.address().port}` };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { url, provider, store, extractor } = await startServer();
  console.log(`小助 P0 已启动: ${url}`);
  console.log(`provider: ${provider.name} / ${provider.model}`);
  console.log(`抽取:     ${extractor ? (provider.name === 'mock' ? 'mock 关键词（仅演示）' : process.env.ASSISTANT_EXTRACT_MODEL || 'qwen2.5:1.5b-instruct') : '已关闭'}`);
  console.log(`数据库:   ${DATA_FILE}（${store.get('select count(*) as n from messages').n} 条消息）`);

  const shutdown = () => {
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
