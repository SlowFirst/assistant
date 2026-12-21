// 会话编排：把消息写库、拼上下文、调 provider 流式产出。
// 所有入口都带 userId：会话归属校验在这里做一次，路由层不用重复判。
import { SYSTEM_PROMPT, renderSystemPrompt } from './prompt.mjs';

const HISTORY_LIMIT = 40; // 只带最近 40 条进上下文，控制 4GB 显存下的 prefill 开销

// 一轮生成的上限：模型进程假死时，没有超时会让这个会话一直占着"正在生成"的锁。
const TURN_TIMEOUT_MS = Math.max(10_000, Number(process.env.ASSISTANT_CHAT_TIMEOUT_MS || 180_000));

export function listConversations(store, userId, limit = 50) {
  return store.all(
    `select c.id, c.title, c.updated_at,
            (select content from messages m where m.conversation_id = c.id order by m.id desc limit 1) as last_message,
            (select count(*) from messages m where m.conversation_id = c.id) as message_count
       from conversations c
      where c.user_id = ?
      order by c.updated_at desc
      limit ?`,
    [userId, limit],
  );
}

export function createConversation(store, userId, title = '新对话') {
  const now = new Date().toISOString();
  const { lastInsertRowid } = store.run(
    'insert into conversations(user_id, title, channel, created_at, updated_at) values (?, ?, ?, ?, ?)',
    [userId, title, 'web', now, now],
  );
  store.save();
  return store.get('select * from conversations where id = ?', [lastInsertRowid]);
}

export function findConversation(store, userId, conversationId) {
  return store.get('select * from conversations where id = ? and user_id = ?', [conversationId, userId]);
}

export function getMessages(store, userId, conversationId, limit = 200) {
  if (!findConversation(store, userId, conversationId)) return null;
  return store.all(
    'select id, role, content, meta, created_at from messages where conversation_id = ? order by id asc limit ?',
    [conversationId, limit],
  );
}

export function loadFacts(store, userId) {
  return store.all(
    "select domain, key, value, evidence from profile_facts where user_id = ? and status = 'active' order by domain, key",
    [userId],
  );
}

/**
 * 一轮对话：落用户消息 → 拼上下文 → 流式产出 → 落助手消息。
 * onDelta 抛异常会中止生成（客户端断开时用 stopSignal 更好，这里保持简单）。
 */
export async function runChatTurn({ store, provider, userId, conversationId, content, onDelta, signal }) {
  const conversation = findConversation(store, userId, conversationId);
  if (!conversation) throw Object.assign(new Error('会话不存在'), { status: 404 });

  const now = new Date().toISOString();
  const userMessage = store.run(
    'insert into messages(conversation_id, role, content, created_at) values (?, ?, ?, ?)',
    [conversationId, 'user', content, now],
  );

  const patch = { updated_at: now };
  if (conversation.title === '新对话') patch.title = makeTitle(content);
  store.run('update conversations set updated_at = ?, title = ? where id = ?', [
    patch.updated_at,
    patch.title ?? conversation.title,
    conversationId,
  ]);
  store.save();

  const history = store
    .all(
      'select role, content from messages where conversation_id = ? order by id desc limit ?',
      [conversationId, HISTORY_LIMIT],
    )
    .reverse();

  const llmMessages = [
    { role: 'system', content: renderSystemPrompt(loadFacts(store, userId)) || SYSTEM_PROMPT },
    ...history,
  ];

  let text = '';
  let failure = null;
  const startedAt = Date.now();

  // 内层信号：客户端断开 或 生成超时，都中止上游请求
  const turn = new AbortController();
  let timedOut = false;
  const abortTurn = () => turn.abort();
  if (signal?.aborted) turn.abort();
  else signal?.addEventListener('abort', abortTurn, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    turn.abort();
  }, TURN_TIMEOUT_MS);
  timer.unref?.();

  try {
    for await (const delta of provider.stream(llmMessages, { signal: turn.signal })) {
      if (turn.signal.aborted) break;
      text += delta;
      onDelta?.(delta);
    }
  } catch (error) {
    failure = timedOut ? new Error(`生成超过 ${Math.round(TURN_TIMEOUT_MS / 1000)} 秒未完成，已中断`) : error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abortTurn);
  }

  // 只有客户端真的走了才撤回用户消息；超时属于服务端失败，消息要留着
  const clientGone = Boolean(signal?.aborted);

  // 小模型会把更早某轮的回答整段搬过来（不只是上一条）。比对最近 6 条，命中就重生成一次。
  let regenerated = false;
  if (!failure && !turn.signal.aborted && !clientGone && text.length > 40 && provider.name !== 'mock' && typeof provider.complete === 'function') {
    const recent = store.all(
      "select content from messages where conversation_id = ? and role = 'assistant' order by id desc limit 6",
      [conversationId],
    );

    const worst = recent.reduce((max, row) => Math.max(max, similarity(row.content, text)), 0);

    if (worst >= 0.85) {
      try {
        const retry = await provider.complete(
          [
            ...llmMessages,
            {
              role: 'system',
              content:
                '你刚才那段回复和之前说过的内容几乎一样（可能是把旧回答搬了过来）。请针对用户这次的新问题作答，给出新的、具体的信息，不要复述之前的任何一条回复。',
            },
          ],
          { json: false, temperature: 0.9, signal: AbortSignal.timeout(TURN_TIMEOUT_MS) },
        );
        const cleaned = String(retry ?? '').trim();
        if (cleaned && similarity(cleaned, text) < 0.85) {
          text = cleaned;
          regenerated = true;
        }
      } catch (error) {
        console.warn('[chat] 重生成失败:', error.message);
      }
    }
  }

  const meta = {
    provider: provider.name,
    model: provider.model,
    ms: Date.now() - startedAt,
  };
  if (failure) meta.error = String(failure.message ?? failure);
  if (clientGone) meta.aborted = true;
  if (regenerated) meta.regenerated = true;

  let assistantId = null;
  if (text.length > 0) {
    assistantId = store.run(
      'insert into messages(conversation_id, role, content, meta, created_at) values (?, ?, ?, ?, ?)',
      [conversationId, 'assistant', text, JSON.stringify(meta), new Date().toISOString()],
    ).lastInsertRowid;
    store.save();
  } else if (clientGone) {
    // 中途断掉、一个字都没生成：把这条用户消息撤回，
    // 否则历史里会留下"一条没有回复的提问"，重发后看起来像重复发送
    store.run('delete from messages where id = ?', [Number(userMessage.lastInsertRowid)]);
    store.save();
  }

  return {
    userMessageId: Number(userMessage.lastInsertRowid),
    assistantMessageId: assistantId ? Number(assistantId) : null,
    text,
    failure,
    aborted: clientGone,
    regenerated,
    ms: meta.ms,
  };
}

/** 字符二元组 Jaccard 相似度，用来判断"是不是同一段话"。 */
function similarity(a, b) {
  const norm = (s) => String(s).replace(/[\s，。！？、；：""''（）,.!?;:()\-]/g, '');
  const left = norm(a);
  const right = norm(b);
  if (!left || !right) return 0;
  if (left === right) return 1;

  const grams = (s) => {
    const set = new Set();
    for (let i = 0; i + 1 < s.length; i += 1) set.add(s.slice(i, i + 2));
    return set;
  };

  const g1 = grams(left);
  const g2 = grams(right);
  let shared = 0;
  for (const gram of g1) if (g2.has(gram)) shared += 1;
  return shared / (g1.size + g2.size - shared);
}

export function makeTitle(content) {
  const clean = content.replace(/\s+/g, ' ').trim();
  return clean.length > 18 ? `${clean.slice(0, 18)}…` : clean || '新对话';
}
