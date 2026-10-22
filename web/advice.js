// 建议页：展示本周计划卡片，采集采纳/拒绝，显示采纳率。
const el = {
  title: document.getElementById('title'),
  basis: document.getElementById('basis'),
  metrics: document.getElementById('metrics'),
  stats: document.getElementById('stats'),
  cards: document.getElementById('cards'),
  empty: document.getElementById('empty'),
  history: document.getElementById('history'),
  generate: document.getElementById('generate'),
};

let latest = null;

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
  const data = await api('/api/advice');
  latest = data.items.find((item) => item.status === 'shown') ?? data.items[0] ?? null;
  renderMetrics(data.metrics);
  renderPlan(latest);
  renderHistory(data.items.filter((item) => item !== latest));

  // 打开页面就算看过了，聊天页那条未读提示会自动消失
  if (latest && !latest.seen_at) {
    api(`/api/advice/${latest.id}/seen`, { method: 'POST' }).catch(() => {});
  }
}

async function generate() {
  el.generate.disabled = true;
  el.generate.textContent = '生成中…';
  try {
    await api('/api/advice/generate', { method: 'POST', body: {} });
    await load();
  } catch (error) {
    el.empty.hidden = false;
    el.empty.textContent = `生成失败：${error.message}`;
  } finally {
    el.generate.disabled = false;
    el.generate.textContent = '生成 / 刷新';
  }
}

async function feedback(id, action) {
  try {
    await api(`/api/advice/${id}/feedback`, { method: 'POST', body: { action } });
    if (action === 'swap') await generate();
    else await load();
  } catch (error) {
    el.empty.hidden = false;
    el.empty.textContent = `操作失败：${error.message}`;
  }
}

/* ---------------- 渲染 ---------------- */

function renderMetrics(metrics) {
  if (!metrics || !metrics.generated) {
    el.metrics.hidden = true;
    el.stats.hidden = true;
    return;
  }

  const rate = metrics.adoptionRate == null ? '还没表态' : `${Math.round(metrics.adoptionRate * 100)}%`;
  el.metrics.hidden = false;
  el.metrics.textContent =
    `累计生成 ${metrics.generated} 份 · 采纳 ${metrics.accepted} · 不要 ${metrics.rejected} · ` +
    `换过 ${metrics.swapped} · 采纳率 ${rate}`;

  renderStats(metrics);
}

/** 按周拆开：两周以上才值得看趋势。 */
function renderStats(metrics) {
  const weeks = metrics.weeks ?? [];
  if (weeks.length < 2) {
    el.stats.hidden = true;
    return;
  }

  el.stats.hidden = false;
  el.stats.replaceChildren();

  const title = document.createElement('div');
  title.className = 'stats-title';
  title.textContent = '按周采纳情况';
  el.stats.append(title);

  const table = document.createElement('table');
  const head = document.createElement('tr');
  for (const label of ['周次', '生成', '采纳', '不要', '采纳率', '档案完成度']) {
    const th = document.createElement('th');
    th.textContent = label;
    head.append(th);
  }
  table.append(head);

  for (const week of weeks) {
    const tr = document.createElement('tr');
    const coverage = week.completeness ? `${week.completeness.covered}/${week.completeness.total}` : '—';
    const cells = [
      `${week.label} · ${week.week}`,
      String(week.generated),
      String(week.accepted),
      String(week.rejected),
      week.rate == null ? '—' : `${Math.round(week.rate * 100)}%`,
      coverage,
    ];
    for (const [index, text] of cells.entries()) {
      const td = document.createElement('td');
      td.textContent = text;
      if (index === 4) td.className = 'rate';
      if (index === 0) td.className = 'week';
      tr.append(td);
    }
    table.append(tr);
  }

  el.stats.append(table);

  const hint = document.createElement('p');
  hint.className = 'stats-hint';
  hint.textContent = '档案完成度是那一周生成计划时的快照：数值低时采纳率低，是"还不了解你"，不是建议本身差。';
  el.stats.append(hint);
}

function renderPlan(item) {
  el.cards.replaceChildren();

  if (!item) {
    el.empty.hidden = false;
    el.title.textContent = '本周计划';
    el.basis.textContent = '';
    return;
  }

  el.empty.hidden = true;
  el.title.textContent = item.payload.title ?? '本周计划';
  el.basis.textContent = item.payload.basis ?? '';

  for (const slot of item.payload.slots ?? []) {
    el.cards.append(card(item, slot));
  }
}

function card(item, slot) {
  const node = document.createElement('article');
  node.className = 'card';

  const head = document.createElement('div');
  head.className = 'card-head';
  head.append(span('card-title', slot.title), span('card-when', `${slot.when} · ${slot.minutes} 分钟`));

  const intensity = document.createElement('p');
  intensity.className = 'card-line';
  intensity.textContent = `强度：${slot.intensity}`;

  const why = document.createElement('p');
  why.className = 'card-line';
  why.textContent = slot.why;

  const alt = document.createElement('p');
  alt.className = 'card-line muted';
  alt.textContent = `替代：${slot.alternative}`;

  node.append(head, intensity, why, alt);

  if (item.status === 'shown') {
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    actions.append(
      actionButton('采纳', 'primary', () => feedback(item.id, 'accept')),
      actionButton('换一个', '', () => feedback(item.id, 'swap')),
      actionButton('不想要', 'danger', () => feedback(item.id, 'reject')),
    );
    node.append(actions);
  } else {
    node.append(statusLine(item));
  }

  return node;
}

function statusLine(item) {
  const label = { accepted: '已采纳', rejected: '已拒绝', swapped: '已换过' }[item.status] ?? item.status;
  const line = document.createElement('p');
  line.className = 'card-line muted';
  line.textContent = `状态：${label}`;
  return line;
}

function renderHistory(items) {
  el.history.replaceChildren();
  if (!items.length) return;

  const title = document.createElement('h2');
  title.className = 'history-title';
  title.textContent = '之前的计划';
  el.history.append(title);

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'history-row';
    row.append(
      span('', `${item.week_key ?? ''} · ${item.payload?.title ?? item.kind}`),
      span('muted', { accepted: '已采纳', rejected: '已拒绝', swapped: '已换过', shown: '未处理' }[item.status] ?? item.status),
    );
    el.history.append(row);
  }
}

/* ---------------- 小工具 ---------------- */

function span(className, text) {
  const node = document.createElement('span');
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function actionButton(text, variant, onClick) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = `mini ${variant}`.trim();
  node.textContent = text;
  node.addEventListener('click', async () => {
    node.disabled = true;
    await onClick();
    node.disabled = false;
  });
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
