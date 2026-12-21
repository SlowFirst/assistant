// P0 服务端：静态页 + 会话 API + SSE 流式对话。零框架依赖，只用 node:http。
import '../core/env.mjs'; // 必须第一个：.env 要在其它模块读 process.env 之前生效
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { openStore } from '../db/index.mjs';
import { createProvider, describeError } from '../core/llm/index.mjs';
import { createOllamaProvider } from '../core/llm/ollama.mjs';
import { createOpenAiProvider } from '../core/llm/openai.mjs';
import { listConversations, createConversation, getMessages, runChatTurn, findConversation } from '../core/chat.mjs';
import { createLlmExtractor } from '../core/extract.mjs';
import { generateRunAdvice } from '../core/advice/run.mjs';
import { generateMealAdvice } from '../core/advice/meal.mjs';
import { buildWeeklyReview } from '../core/advice/review.mjs';
import { recordWeighIn, latestWeighIn, listWeighIns, weighInDue } from '../core/goal.mjs';
import { applyAdjustment } from '../core/advice/adjust.mjs';
import {
  listAdvice,
  recordFeedback,
  metrics as adviceMetrics,
  latestUnseen,
  markSeen,
  toCsv,
  pendingCheckin,
  recordCheckin,
  latestOfKind,
  getAdvice,
  updateAdvicePayload,
} from '../core/advice/store.mjs';
import { startAdviceScheduler } from '../core/advice/scheduler.mjs';
import { notifyConfig, describeNotify } from '../core/notify/index.mjs';
import {
  findUserByToken,
  isConfigured,
  touchUser,
  tooManyAttempts,
  recordAttempt,
  clearAttempts,
} from '../core/auth.mjs';
import {
  mergeFacts,
  snapshot,
  confirmFact,
  rejectFact,
  updateFact,
  deleteFact,
  activeFactsForPrompt,
  setManualFact,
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

export function createApp({ store, provider, extractor = null, adviceProvider = null, notify = null }) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    try {
      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, { store, provider, extractor, adviceProvider, notify: notify ?? notifyConfig(), pathname, url });
        return;
      }
      serveStatic(res, pathname);
    } catch (error) {
      // 业务校验失败带 status（400/404），别一律报 500
      const status = Number(error?.status) || 500;
      if (!res.headersSent) sendJson(res, status, { error: describeError(error, provider) });
      else res.end();

      if (status >= 500) console.error('[server] 未处理异常:', error);
    }
  });
}

async function handleApi(req, res, { store, provider, extractor, adviceProvider, notify, pathname, url }) {
  if (req.method === 'GET' && pathname === '/api/health') {
    const llm = await provider.available();
    return sendJson(res, 200, {
      ok: true,
      auth: { configured: isConfigured(store) },
      llm: { provider: provider.name, model: provider.model, ...llm },
      notify: { channel: notify.channel, enabled: notify.enabled, describe: describeNotify(notify) },
    });
  }

  if (req.method === 'POST' && pathname === '/api/login') {
    const ip = clientIp(req);
    if (tooManyAttempts(ip)) return sendJson(res, 429, { error: '尝试太频繁，请一分钟后再试' });

    const body = await readJson(req);
    const token = String(body.token ?? '').trim();
    const user = token ? findUserByToken(store, token) : null;

    if (!user) {
      recordAttempt(ip);
      return sendJson(res, 401, { error: '令牌无效' });
    }

    clearAttempts(ip);
    touchUser(store, user.id);
    res.setHeader('set-cookie', cookieFor(token));
    return sendJson(res, 200, { user });
  }

  if (req.method === 'POST' && pathname === '/api/logout') {
    res.setHeader('set-cookie', 'assistant_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return sendJson(res, 200, { ok: true });
  }

  // 其余接口一律要求登录
  const user = requireUser(req, store);
  if (!user) return sendJson(res, 401, { error: '未登录', code: 'unauthorized' });

  if (req.method === 'GET' && pathname === '/api/me') {
    return sendJson(res, 200, { user });
  }

  if (req.method === 'GET' && pathname === '/api/conversations') {
    return sendJson(res, 200, { conversations: listConversations(store, user.id) });
  }

  if (req.method === 'POST' && pathname === '/api/conversations') {
    const body = await readJson(req);
    return sendJson(res, 201, { conversation: createConversation(store, user.id, body.title?.trim() || '新对话') });
  }

  const messagesMatch = pathname.match(/^\/api\/conversations\/(\d+)\/messages$/);
  if (req.method === 'GET' && messagesMatch) {
    const id = Number(messagesMatch[1]);
    const messages = getMessages(store, user.id, id);
    if (!messages) return sendJson(res, 404, { error: '会话不存在' });
    return sendJson(res, 200, { messages });
  }

  const conversationMatch = pathname.match(/^\/api\/conversations\/(\d+)$/);
  if (req.method === 'DELETE' && conversationMatch) {
    const id = Number(conversationMatch[1]);
    if (!findConversation(store, user.id, id)) return sendJson(res, 404, { error: '会话不存在' });

    store.run('delete from messages where conversation_id = ?', [id]);
    store.run('delete from conversations where id = ? and user_id = ?', [id, user.id]);
    store.save();
    return sendJson(res, 200, { ok: true });
  }

  const chatMatch = pathname.match(/^\/api\/conversations\/(\d+)\/chat$/);
  if (req.method === 'POST' && chatMatch) {
    return handleChat(req, res, {
      store,
      provider,
      extractor,
      userId: user.id,
      conversationId: Number(chatMatch[1]),
    });
  }

  if (req.method === 'GET' && pathname === '/api/profile') {
    return sendJson(res, 200, snapshot(store, user.id));
  }

  const factMatch = pathname.match(/^\/api\/profile\/facts\/(\d+)(?:\/(confirm|reject))?$/);
  if (factMatch) {
    const id = Number(factMatch[1]);
    const action = factMatch[2];

    if (req.method === 'POST' && action === 'confirm') {
      const fact = confirmFact(store, user.id, id);
      if (!fact) return sendJson(res, 404, { error: '事实不存在' });
      return sendJson(res, 200, { fact, profile: snapshot(store, user.id) });
    }

    if (req.method === 'POST' && action === 'reject') {
      if (!rejectFact(store, user.id, id)) return sendJson(res, 404, { error: '事实不存在' });
      return sendJson(res, 200, { profile: snapshot(store, user.id) });
    }

    if (req.method === 'PATCH' && !action) {
      const body = await readJson(req);
      const fact = updateFact(store, user.id, id, { value: body.value, confidence: body.confidence });
      if (!fact) return sendJson(res, 404, { error: '事实不存在' });
      return sendJson(res, 200, { fact, profile: snapshot(store, user.id) });
    }

    if (req.method === 'DELETE' && !action) {
      if (!deleteFact(store, user.id, id)) return sendJson(res, 404, { error: '事实不存在' });
      return sendJson(res, 200, { profile: snapshot(store, user.id) });
    }
  }

  // 档案补全：直接写一条手工事实（source=manual）
  if (req.method === 'POST' && pathname === '/api/profile/facts') {
    const body = await readJson(req);
    const fact = setManualFact(store, user.id, body);
    return sendJson(res, 201, { fact, profile: snapshot(store, user.id) });
  }

  // --- 建议与埋点 ---
  if (req.method === 'GET' && pathname === '/api/advice') {
    const kind = url.searchParams.get('kind') ?? 'run_week';
    return sendJson(res, 200, { items: listAdvice(store, user.id, 10, kind), metrics: adviceMetrics(store, user.id) });
  }

  // --- 饮食建议（按天） ---
  if (req.method === 'GET' && pathname === '/api/meal') {
    return sendJson(res, 200, { advice: latestOfKind(store, user.id, 'meal_day') });
  }

  if (req.method === 'POST' && pathname === '/api/meal/generate') {
    try {
      const advice = await generateMealAdvice({ store, userId: user.id, provider: adviceProvider ?? provider });
      return sendJson(res, 201, { advice });
    } catch (error) {
      return sendJson(res, 502, { error: describeError(error, adviceProvider ?? provider) });
    }
  }

  if (req.method === 'GET' && pathname === '/api/advice/unseen') {
    return sendJson(res, 200, { advice: latestUnseen(store, user.id) });
  }

  if (req.method === 'GET' && pathname === '/api/advice/metrics') {
    return sendJson(res, 200, adviceMetrics(store, user.id));
  }

  if (req.method === 'GET' && pathname === '/api/advice/export.csv') {
    const csv = toCsv(store, user.id);
    res.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="advice.csv"',
    });
    // BOM：让 Excel 正确识别中文
    return res.end(`\ufeff${csv}`);
  }

  if (req.method === 'GET' && pathname === '/api/advice/checkin') {
    return sendJson(res, 200, { advice: pendingCheckin(store, user.id) });
  }

  if (req.method === 'GET' && pathname === '/api/review') {
    return sendJson(res, 200, { review: buildWeeklyReview(store, user.id) });
  }

  // 目标追踪：每月问一次体重方向
  if (req.method === 'GET' && pathname === '/api/weigh-in') {
    return sendJson(res, 200, {
      due: weighInDue(store, user.id),
      latest: latestWeighIn(store, user.id),
      history: listWeighIns(store, user.id, 6),
    });
  }

  if (req.method === 'POST' && pathname === '/api/weigh-in') {
    const body = await readJson(req);
    // 可以只传 change，也可以只传 weight（方向由上次数字推出来）
    const latest = recordWeighIn(store, user.id, { change: body.change, weight: body.weight });
    return sendJson(res, 201, { latest, due: weighInDue(store, user.id) });
  }

  const checkinMatch = pathname.match(/^\/api\/advice\/(\d+)\/checkin$/);
  if (req.method === 'POST' && checkinMatch) {
    const id = Number(checkinMatch[1]);
    const body = await readJson(req);
    const result = recordCheckin(store, user.id, id, String(body.result ?? ''));
    if (!result) return sendJson(res, 404, { error: '建议不存在' });
    return sendJson(res, 200, { result, metrics: adviceMetrics(store, user.id) });
  }

  // 周中调整：没空就换天，不舒服就减量，不重新生成
  const adjustMatch = pathname.match(/^\/api\/advice\/(\d+)\/adjust$/);
  if (req.method === 'POST' && adjustMatch) {
    const id = Number(adjustMatch[1]);
    const body = await readJson(req);
    const current = getAdvice(store, user.id, id);
    if (!current) return sendJson(res, 404, { error: '建议不存在' });

    const { payload, note } = applyAdjustment(current.payload, String(body.reason ?? ''));
    const advice = updateAdvicePayload(store, user.id, id, payload);
    return sendJson(res, 200, { advice, note });
  }

  const seenMatch = pathname.match(/^\/api\/advice\/(\d+)\/seen$/);
  if (req.method === 'POST' && seenMatch) {
    const id = Number(seenMatch[1]);
    if (!markSeen(store, user.id, id)) return sendJson(res, 404, { error: '建议不存在' });
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'POST' && pathname === '/api/advice/generate') {
    const body = await readJson(req);
    if (body.kind && body.kind !== 'run_week') {
      return sendJson(res, 400, { error: `暂不支持的建议类型：${body.kind}` });
    }
    try {
      const advice = await generateRunAdvice({
        store,
        userId: user.id,
        provider: adviceProvider ?? provider,
        variant: Number(body.variant ?? 0),
      });
      return sendJson(res, 201, { advice, metrics: adviceMetrics(store, user.id) });
    } catch (error) {
      return sendJson(res, 502, { error: describeError(error) });
    }
  }

  const adviceFeedbackMatch = pathname.match(/^\/api\/advice\/(\d+)\/feedback$/);
  if (req.method === 'POST' && adviceFeedbackMatch) {
    const id = Number(adviceFeedbackMatch[1]);
    const body = await readJson(req);
    const status = recordFeedback(store, user.id, id, String(body.action ?? ''), body.note);
    if (!status) return sendJson(res, 404, { error: '建议不存在' });
    return sendJson(res, 200, { status, metrics: adviceMetrics(store, user.id) });
  }

  return sendJson(res, 404, { error: `没有这个接口：${req.method} ${pathname}` });
}

/* ---------- 鉴权小工具 ---------- */

function parseCookies(req) {
  const raw = req.headers.cookie;
  if (!raw) return {};
  const out = {};
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

function tokenFromRequest(req) {
  const header = req.headers.authorization ?? '';
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
  return parseCookies(req).assistant_token ?? '';
}

function requireUser(req, store) {
  const token = tokenFromRequest(req);
  return token ? findUserByToken(store, token) : null;
}

function cookieFor(token) {
  // 局域网 http 场景不加 Secure；换到 https 时应补上
  return `assistant_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`;
}

function clientIp(req) {
  return req.socket?.remoteAddress ?? 'unknown';
}


// 同一个会话同时只处理一轮：多标签页或网络重试时，避免两条提问只回一条
const activeTurns = new Set();

async function handleChat(req, res, { store, provider, extractor, userId, conversationId }) {
  const body = await readJson(req);
  const content = String(body.content ?? '').trim();

  if (!content) return sendJson(res, 400, { error: 'content 不能为空' });
  if (content.length > 4000) return sendJson(res, 400, { error: '单条消息上限 4000 字' });
  if (!findConversation(store, userId, conversationId)) {
    return sendJson(res, 404, { error: '会话不存在' });
  }

  if (activeTurns.has(conversationId)) {
    return sendJson(res, 409, { error: '上一条还在生成，等它说完再发' });
  }
  activeTurns.add(conversationId);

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
      userId,
      conversationId,
      content,
      signal: controller.signal,
      onDelta: (delta) => send('delta', { text: delta }),
    });

    if (result.failure) send('error', { message: describeError(result.failure, provider) });
    send('done', {
      userMessageId: result.userMessageId,
      assistantMessageId: result.assistantMessageId,
      aborted: result.aborted,
      ms: result.ms,
    });

    // 检测到整段复读并重生成过：把气泡内容替换掉（流式已经吐过旧文本）
    if (result.regenerated) send('replace', { text: result.text, reason: 'duplicate' });

    // 回复已经完整发出，立刻解锁会话。抽取慢（CPU 上可能几十秒）不该挡住下一句，
    // 否则用户看到回复后马上追问会一直收到 409。
    activeTurns.delete(conversationId);

    // 抽取放在 done 之后：用户已经看到回复，档案更新晚一两秒不影响体验。
    if (extractor && result.text && !result.failure) {
      try {
        const facts = await extractor({
          userText: content,
          assistantText: result.text,
          existing: activeFactsForPrompt(store, userId),
        });

        if (facts.length) {
          const summary = mergeFacts(store, userId, facts);
          send('facts', {
            summary: {
              added: summary.added.length,
              staged: summary.staged.length,
              reinforced: summary.reinforced.length,
              superseded: summary.superseded.length,
              merged: summary.merged.length,
            },
            profile: snapshot(store, userId),
          });
        }
      } catch (error) {
        console.error('[extract] 抽取失败:', error.message);
        send('facts', { error: `这次没能记下来：${describeError(error)}` });
      }
    }
  } catch (error) {
    send('error', { message: describeError(error, provider) });
  } finally {
    activeTurns.delete(conversationId);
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

/**
 * 辅助任务（抽取 / 建议措辞）用的模型：默认指向抽取那个 3B，因为它指令遵循更好，
 * 而且这两件事都在关键路径之外，慢一点没关系。
 */
function createAuxProvider(provider, { modelEnv = 'ASSISTANT_EXTRACT_MODEL', baseEnv = 'ASSISTANT_EXTRACT_BASE' } = {}) {
  // mock 或测试用的 stub：没有第二套模型可用，直接复用
  if (!['ollama', 'openai'].includes(provider.name)) return provider;

  if (provider.name === 'openai') {
    const model = process.env[modelEnv] || process.env.ASSISTANT_EXTRACT_MODEL || provider.model;
    const baseUrl = process.env[baseEnv] || process.env.ASSISTANT_EXTRACT_BASE || process.env.ASSISTANT_OPENAI_BASE;
    return createOpenAiProvider({ model, baseUrl });
  }

  const model = process.env[modelEnv] || process.env.ASSISTANT_EXTRACT_MODEL || 'qwen2.5:1.5b-instruct';
  return createOllamaProvider({ model });
}

/** 默认抽取器：Ollama 用单独的小模型（1.5B），openai 兼容服务复用同一端点。 */
function createDefaultExtractor(provider) {
  if (process.env.ASSISTANT_EXTRACT === 'off') return null;
  return createLlmExtractor({ provider: createAuxProvider(provider) });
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
  const adviceProvider = createAuxProvider(provider, {
    modelEnv: 'ASSISTANT_ADVICE_MODEL',
    baseEnv: 'ASSISTANT_ADVICE_BASE',
  });
  const notify = notifyConfig();
  const server = createApp({ store, provider, extractor: resolvedExtractor, adviceProvider, notify });

  // 端口被占用时给一句能照做的提示，而不是抛一串 EADDRINUSE 栈
  await new Promise((resolve, reject) => {
    server.once('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        reject(new Error(`端口 ${port} 已被占用：先运行 scripts\\stop-all.ps1，或设 PORT=其它端口后重试。`));
      } else {
        reject(error);
      }
    });
    server.listen(port, host, resolve);
  });

  return {
    server,
    store,
    provider,
    notify,
    extractor: resolvedExtractor,
    adviceProvider,
    url: `http://${host}:${server.address().port}`,
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

/**
 * 单实例锁：Windows 上 Node 允许同一端口被绑两次，两个进程同时写同一个库会互相覆盖。
 * 用 pid 文件挡住第二个实例。
 */
function acquireLock(lockFile) {
  const takeOver = () => fs.writeFileSync(lockFile, String(process.pid), 'utf8');

  try {
    fs.writeFileSync(lockFile, String(process.pid), { encoding: 'utf8', flag: 'wx' });
    return { ok: true };
  } catch {
    let holder = 0;
    try {
      holder = Number(fs.readFileSync(lockFile, 'utf8').trim());
    } catch {
      holder = 0;
    }

    if (holder && isAlive(holder)) return { ok: false, pid: holder };
    takeOver(); // 上一个进程已经死了，接管
    return { ok: true };
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }

  // Windows 上 pid 会被复用：kill(pid,0) 成功不代表还是我们的进程。
  // 只按 pid 判断会出现"锁被 RuntimeBroker 之类的进程占着，服务永远起不来"。
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
      const name = String(out).trim().split('","')[0].replace(/^"/, '').toLowerCase();
      const self = path.basename(process.execPath).toLowerCase();
      if (name && name !== self) return false;
    } catch {
      // tasklist 不可用时保守处理：认为它还活着
    }
  }

  return true;
}

if (isMain) {
  const LOCK_FILE = path.join(path.dirname(DATA_FILE), 'assistant.lock');
  fs.mkdirSync(path.dirname(LOCK_FILE), { recursive: true });

  const lock = acquireLock(LOCK_FILE);
  if (!lock.ok) {
    console.error(`已经有一个实例在跑（pid ${lock.pid}）。`);
    console.error('要重启先运行 scripts\\stop-all.ps1，或 kill 掉那个进程。');
    process.exit(1);
  }

  const { url, provider, store, extractor, adviceProvider, notify } = await startServer();
  console.log(`小助已启动: ${url}`);
  console.log(`provider: ${provider.name} / ${provider.model}`);
  console.log(`抽取:     ${extractor ? (provider.name === 'mock' ? 'mock 关键词（仅演示）' : process.env.ASSISTANT_EXTRACT_MODEL || 'qwen2.5:1.5b-instruct') : '已关闭'}`);
  console.log(`数据库:   ${DATA_FILE}（${store.get('select count(*) as n from messages').n} 条消息）`);

  const scheduler = startAdviceScheduler({ store, provider: adviceProvider ?? provider, notify });

  const user = store.get('select id, name from users order by id limit 1');
  if (!isConfigured(store)) {
    console.log('');
    console.log('⚠ 还没有设置访问令牌，所有 API 都会返回 401。');
    console.log('  运行： npm run user:create -- --name 你的名字');
    console.log('  然后把打印出来的令牌填到登录页。');
  } else {
    console.log(`登录：    用户 ${user?.name ?? '?'}（未设置令牌时用 npm run user:create）`);
  }

  const shutdown = () => {
    scheduler.stop();
    store.close();
    fs.rmSync(LOCK_FILE, { force: true });
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
