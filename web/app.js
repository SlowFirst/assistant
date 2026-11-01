// P0/P1 前端：无构建步骤的原生 ES module，直接由服务端静态托管。
import { initProfile, toast } from './profile.js';

const $ = (id) => document.getElementById(id);
const el = {
  conversations: $('conversations'),
  messages: $('messages'),
  input: $('input'),
  send: $('send'),
  composer: $('composer'),
  title: $('chat-title'),
  badge: $('provider-badge'),
  status: $('llm-status'),
  banner: $('banner'),
  notice: $('notice'),
  dbStat: $('db-stat'),
  newChat: $('new-chat'),
  user: $('user-name'),
  logout: $('logout'),
};

const state = {
  conversations: [],
  currentId: null,
  streaming: false,
  health: null,
  seq: 0,
  user: null,
};

const profile = initProfile();

/* ---------------- 启动 ---------------- */
init();

async function init() {
  await refreshHealth();
  await loadMe();
  await loadConversations();
  await profile.refresh();
  await checkUnseenAdvice();

  const saved = Number(localStorage.getItem('assistant.lastConversation'));
  const target = state.conversations.find((c) => c.id === saved) ?? state.conversations[0];
  if (target) await selectConversation(target.id);
  else await newConversation();
}

async function loadMe() {
  try {
    const { user } = await api('/api/me');
    state.user = user;
    el.user.textContent = user?.name ? `${user.name}` : '';
  } catch {
    /* 未登录时 api() 已经跳转 */
  }
}

/** 顶部提示条：优先催上周回访，其次才是新计划未读。 */
async function checkUnseenAdvice() {
  try {
    const pending = await api('/api/advice/checkin').catch(() => ({ advice: null }));
    if (pending.advice) {
      showNotice(`上周计划还没回访（${pending.advice.week_key ?? ''}）`, '去回访', null);
      return;
    }

    const { advice } = await api('/api/advice/unseen');
    if (!advice) {
      el.notice.hidden = true;
      return;
    }

    showNotice(`本周计划已生成${advice.week_key ? `（${advice.week_key}）` : ''}`, '去看看', () => {
      api(`/api/advice/${advice.id}/seen`, { method: 'POST' }).catch(() => {});
    });
  } catch {
    /* 忽略：没登录或接口不可用时不影响聊天 */
  }
}

function showNotice(text, label, onClick) {
  el.notice.hidden = false;
  el.notice.replaceChildren();

  const span = document.createElement('span');
  span.textContent = text;

  const link = document.createElement('a');
  link.href = '/advice.html';
  link.textContent = label;
  if (onClick) link.addEventListener('click', onClick);

  el.notice.append(span, link);
}

async function refreshHealth() {
  try {
    const health = await api('/api/health');
    state.health = health;
    const { provider, model, ok, models } = health.llm;

    el.badge.textContent = `${provider} · ${model}`;

    if (!health.auth?.configured) {
      el.banner.hidden = false;
      el.banner.textContent = '还没有设置访问令牌：在电脑上运行 npm run user:create，然后用打印出的令牌登录。';
    } else if (ok) {
      el.status.className = 'status ok';
      el.status.textContent = '模型就绪';
      el.banner.hidden = true;
    } else {
      el.status.className = 'status bad';
      el.status.textContent = '模型未连接';
      el.banner.hidden = false;
      el.banner.textContent =
        `连不上模型服务（${provider}）。先运行 scripts\\start-all.ps1 起模型，或用 ASSISTANT_LLM=mock 启动；` +
        (models?.length ? `已安装模型：${models.join('、')}` : '当前没有可用模型。');
    }
  } catch (error) {
    el.status.className = 'status bad';
    el.status.textContent = '服务异常';
  }
}

/* ---------------- 会话 ---------------- */
async function loadConversations() {
  const { conversations } = await api('/api/conversations');
  state.conversations = conversations;
  renderConversations();
  const total = conversations.reduce((sum, c) => sum + (c.message_count ?? 0), 0);
  el.dbStat.textContent = `${total} 条消息`;
}

function renderConversations() {
  el.conversations.replaceChildren();
  for (const conv of state.conversations) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `conv${conv.id === state.currentId ? ' active' : ''}`;
    button.textContent = conv.title;

    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = `${conv.message_count} 条 · ${shortTime(conv.updated_at)}`;
    button.append(meta);

    button.addEventListener('click', () => selectConversation(conv.id));
    el.conversations.append(button);
  }
}

async function selectConversation(id) {
  state.currentId = id;
  localStorage.setItem('assistant.lastConversation', String(id));
  renderConversations();

  const conv = state.conversations.find((c) => c.id === id);
  el.title.textContent = conv?.title ?? '对话';

  const { messages } = await api(`/api/conversations/${id}/messages`);
  el.messages.replaceChildren();
  for (const message of messages) appendMessage(message.role, message.content, message.created_at);
  scrollToBottom();
}

async function newConversation() {
  const { conversation } = await api('/api/conversations', { method: 'POST', body: {} });
  state.conversations.unshift({ ...conversation, message_count: 0, last_message: null });
  await selectConversation(conversation.id);
  el.input.focus();
}

/* ---------------- 发送 ---------------- */
el.composer.addEventListener('submit', (event) => {
  event.preventDefault();
  send();
});

el.input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    send();
  }
});

el.input.addEventListener('input', () => {
  el.input.style.height = 'auto';
  el.input.style.height = `${Math.min(el.input.scrollHeight, 200)}px`;
});

el.newChat.addEventListener('click', () => {
  if (!state.streaming) newConversation();
});

el.logout?.addEventListener('click', async () => {
  try {
    await fetch('/api/logout', { method: 'POST' });
  } finally {
    location.replace('/login.html');
  }
});

async function send() {
  const content = el.input.value.trim();
  if (!content || state.streaming || !state.currentId) return;

  appendMessage('user', content);
  el.input.value = '';
  el.input.style.height = 'auto';
  setStreaming(true);

  const typing = document.createElement('div');
  typing.className = 'row assistant';
  typing.innerHTML = '<div class="bubble typing">思考中…</div>';
  el.messages.append(typing);
  scrollToBottom();

  let bubble = null;
  let text = '';
  const seq = ++state.seq;

  try {
    await streamChat(state.currentId, content, {
      onDelta(delta) {
        if (!bubble) {
          typing.remove();
          bubble = appendMessage('assistant', '');
        }
        text += delta;
        bubble.textContent = text;
        scrollToBottom();
      },
      onDone() {
        typing.remove();
        if (bubble) {
          const stamp = document.createElement('span');
          stamp.className = 'stamp';
          stamp.textContent = formatTime(new Date().toISOString());
          bubble.append(stamp);
        }
        // 抽取在 done 之后还会跑一会儿，不必让输入框一直禁用
        if (seq === state.seq) setStreaming(false);
      },
      onReplace(next) {
        // 服务端发现回复是复读，重生成后替换内容
        if (!next) return;
        text = next;
        if (!bubble) {
          typing.remove();
          bubble = appendMessage('assistant', '');
        }
        const node = bubble.firstChild;
        if (node && node.nodeType === Node.TEXT_NODE) node.nodeValue = next;
        else bubble.textContent = next;
        scrollToBottom();
      },
      onError(message) {
        typing.remove();
        if (bubble) {
          const note = document.createElement('span');
          note.className = 'stamp';
          note.style.color = 'var(--danger)';
          note.textContent = `中断：${message}`;
          bubble.append(note);
        } else {
          appendMessage('assistant', `（没有收到回复）${message}`);
        }
      },
      onFacts(payload) {
        if (payload.profile) profile.apply(payload.profile);
        const summary = payload.summary;
        if (!summary) {
          if (payload.error) console.warn('[facts]', payload.error);
          return;
        }
        const parts = [];
        if (summary.added) parts.push(`新记住 ${summary.added} 条`);
        if (summary.merged) parts.push(`补充 ${summary.merged} 条`);
        if (summary.staged) parts.push(`${summary.staged} 条待你确认`);
        if (summary.superseded) parts.push(`更新 ${summary.superseded} 条`);
        if (summary.reinforced) parts.push(`确认 ${summary.reinforced} 条`);
        if (parts.length) toast(parts.join('，'));
      },
    });
  } catch (error) {
    typing.remove();
    appendMessage('assistant', `（请求失败）${error.message}`);
    // 没发出去就把内容放回输入框，省得重新打一遍
    if (!el.input.value.trim()) {
      el.input.value = content;
      el.input.focus();
    }
  } finally {
    if (seq === state.seq) {
      setStreaming(false);
      await loadConversations();
      const conv = state.conversations.find((c) => c.id === state.currentId);
      if (conv) el.title.textContent = conv.title;
    }
  }
}

function setStreaming(value) {
  state.streaming = value;
  el.send.disabled = value;
  el.send.textContent = value ? '生成中' : '发送';
}

/* ---------------- SSE ---------------- */
async function streamChat(conversationId, content, handlers) {
  const res = await fetch(`/api/conversations/${conversationId}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content }),
  });

  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error(payload.error ?? `HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    let index;
    while ((index = buffer.indexOf('\n\n')) >= 0) {
      const rawEvent = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      dispatchEvent(rawEvent, handlers);
    }
  }
}

function dispatchEvent(rawEvent, handlers) {
  let event = 'message';
  const dataLines = [];

  for (const line of rawEvent.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }

  if (!dataLines.length) return;
  let payload;
  try {
    payload = JSON.parse(dataLines.join('\n'));
  } catch {
    return;
  }

  if (event === 'delta') handlers.onDelta?.(payload.text ?? '');
  else if (event === 'done') handlers.onDone?.(payload);
  else if (event === 'replace') handlers.onReplace?.(payload.text ?? '');
  else if (event === 'facts') handlers.onFacts?.(payload);
  else if (event === 'error') handlers.onError?.(payload.message ?? '未知错误');
}

/* ---------------- 渲染 ---------------- */
function appendMessage(role, content, createdAt) {
  const row = document.createElement('div');
  row.className = `row ${role}`;

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = content;

  if (createdAt) {
    const stamp = document.createElement('span');
    stamp.className = 'stamp';
    stamp.textContent = formatTime(createdAt);
    bubble.append(stamp);
  }

  row.append(bubble);
  el.messages.append(row);
  return bubble;
}

function scrollToBottom() {
  el.messages.scrollTop = el.messages.scrollHeight;
}

function formatTime(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function shortTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

/* ---------------- HTTP ---------------- */
async function api(url, options = {}) {
  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers: options.body ? { 'content-type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  // 令牌过期或被清掉：回登录页，别在主界面上堆一堆报错
  if (res.status === 401 && !url.endsWith('/api/login')) {
    location.replace('/login.html');
    throw new Error('未登录');
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.error ?? `HTTP ${res.status}`);
  return payload;
}
