// 会话编排：把消息写库、拼上下文、调 provider 流式产出。
import { SYSTEM_PROMPT, renderSystemPrompt } from './prompt.mjs';

const HISTORY_LIMIT = 40; // 只带最近 40 条进上下文，控制 4GB 显存下的 prefill 开销

export function listConversations(store, limit = 50) {
  return store.all(
    `select c.id, c.title, c.updated_at,
            (select content from messages m where m.conversation_id = c.id order by m.id desc limit 1) as last_message,
            (select count(*) from messages m where m.conversation_id = c.id) as message_count
       from conversations c
      order by c.updated_at desc
      limit ?`,
    [limit],
  );
}

export function createConversation(store, title = '新对话') {
  const now = new Date().toISOString();
  const { lastInsertRowid } = store.run(
    'insert into conversations(title, channel, created_at, updated_at) values (?, ?, ?, ?)',
    [title, 'web', now, now],
  );
  store.save();
  return store.get('select * from conversations where id = ?', [lastInsertRowid]);
}

export function getMessages(store, conversationId, limit = 200) {
  return store.all(
    'select id, role, content, meta, created_at from messages where conversation_id = ? order by id asc limit ?',
    [conversationId, limit],
  );
}

export function loadFacts(store) {
  return store.all(
    "select domain, key, value, evidence from profile_facts where status = 'active' order by domain, key",
  );
}

/**
 * 一轮对话：落用户消息 → 拼上下文 → 流式产出 → 落助手消息。
 * onDelta 抛异常会中止生成（客户端断开时用 stopSignal 更好，这里保持简单）。
 */
export async function runChatTurn({ store, provider, conversationId, content, onDelta, signal }) {
  const conversation = store.get('select * from conversations where id = ?', [conversationId]);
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
    { role: 'system', content: renderSystemPrompt(loadFacts(store)) || SYSTEM_PROMPT },
    ...history,
  ];

  let text = '';
  let failure = null;
  const startedAt = Date.now();

  try {
    for await (const delta of provider.stream(llmMessages, { signal })) {
      if (signal?.aborted) break;
      text += delta;
      onDelta?.(delta);
    }
  } catch (error) {
    failure = error;
  }

  const meta = {
    provider: provider.name,
    model: provider.model,
    ms: Date.now() - startedAt,
  };
  if (failure) meta.error = String(failure.message ?? failure);
  if (signal?.aborted) meta.aborted = true;

  let assistantId = null;
  if (text.length > 0) {
    assistantId = store.run(
      'insert into messages(conversation_id, role, content, meta, created_at) values (?, ?, ?, ?, ?)',
      [conversationId, 'assistant', text, JSON.stringify(meta), new Date().toISOString()],
    ).lastInsertRowid;
    store.save();
  }

  return {
    userMessageId: Number(userMessage.lastInsertRowid),
    assistantMessageId: assistantId ? Number(assistantId) : null,
    text,
    failure,
    aborted: Boolean(signal?.aborted),
    ms: meta.ms,
  };
}

export function makeTitle(content) {
  const clean = content.replace(/\s+/g, ' ').trim();
  return clean.length > 18 ? `${clean.slice(0, 18)}…` : clean || '新对话';
}
