// 今日三餐：展示规则选出的三餐，支持换一份（当天去重，不会堆多份）。
const el = {
  title: document.getElementById('title'),
  basis: document.getElementById('basis'),
  safety: document.getElementById('safety'),
  cards: document.getElementById('cards'),
  empty: document.getElementById('empty'),
  total: document.getElementById('total'),
  generate: document.getElementById('generate'),
};

init();

async function init() {
  el.generate.addEventListener('click', () => generate());
  try {
    await load();
  } catch (error) {
    el.empty.hidden = false;
    el.empty.textContent = `读取失败：${error.message}`;
  }
}

async function load() {
  const { advice } = await api('/api/meal');
  render(advice);
}

async function generate() {
  el.generate.disabled = true;
  el.generate.textContent = '搭配中…';
  try {
    const { advice } = await api('/api/meal/generate', { method: 'POST', body: {} });
    render(advice);
  } catch (error) {
    el.empty.hidden = false;
    el.empty.textContent = `生成失败：${error.message}`;
  } finally {
    el.generate.disabled = false;
    el.generate.textContent = '换一份';
  }
}

function render(advice) {
  el.cards.replaceChildren();

  if (!advice) {
    el.empty.hidden = false;
    el.title.textContent = '今日三餐';
    el.basis.textContent = '';
    el.total.textContent = '';
    el.safety.hidden = true;
    return;
  }

  el.empty.hidden = true;
  el.title.textContent = advice.payload.title ?? '今日三餐';
  el.basis.textContent = `${advice.payload.date ?? ''} · ${advice.payload.basis ?? ''}`;

  el.safety.hidden = !advice.payload.safety;
  if (advice.payload.safety) el.safety.textContent = advice.payload.safety;

  for (const slot of advice.payload.slots ?? []) {
    el.cards.append(card(slot));
  }

  el.total.textContent = `合计约 ${advice.payload.totalCost ?? 0} 元`;
}

function card(slot) {
  const node = document.createElement('article');
  node.className = 'card';

  const head = document.createElement('div');
  head.className = 'card-head';

  const left = document.createElement('span');
  left.className = 'card-title';
  left.textContent = `${slot.label} · ${slot.title}`;

  head.append(left, span('card-when', `约 ${slot.cost} 元`));

  const why = document.createElement('p');
  why.className = 'card-line';
  why.textContent = slot.why;

  const alt = document.createElement('p');
  alt.className = 'card-line muted';
  alt.textContent = `换着吃：${slot.alternative}`;

  node.append(head, why, alt);
  return node;
}

function span(className, text) {
  const node = document.createElement('span');
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers: options.body ? { 'content-type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401) {
    location.replace('/login.html');
    throw new Error('未登录');
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.error ?? `HTTP ${res.status}`);
  return payload;
}
