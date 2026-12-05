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
  checkin: document.getElementById('checkin'),
  weighin: document.getElementById('weighin'),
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

  const checkin = await api('/api/advice/checkin').catch(() => ({ advice: null }));
  renderCheckin(checkin.advice);

  const weighIn = await api('/api/weigh-in').catch(() => null);
  renderWeighIn(weighIn);
}

/** 每月一次：体重往哪个方向走了。只问方向，不问数字。 */
function renderWeighIn(data) {
  if (!el.weighin || !data || !data.due) {
    if (el.weighin) el.weighin.hidden = true;
    return;
  }

  el.weighin.hidden = false;
  el.weighin.replaceChildren();

  const title = document.createElement('h2');
  title.textContent = '这个月体重有变化吗？';

  const meta = document.createElement('p');
  meta.className = 'checkin-meta';
  meta.textContent = data.latest
    ? `上次记录：${data.latest.label}${data.latest.weightKg ? `（${data.latest.weightKg} kg）` : ''} · ${data.latest.at.slice(0, 10)}`
    : '第一次记录，以后每月问一次。';

  const buttons = document.createElement('div');
  buttons.className = 'checkin-actions';

  for (const [change, label] of [
    ['down', '降了'],
    ['same', '没变'],
    ['up', '涨了'],
    ['skip', '不想称'],
  ]) {
    buttons.append(
      actionButton(label, '', async () => {
        await submitWeighIn({ change });
      }),
    );
  }

  // 也可以直接填数字：填了数字，方向由上次的体重自动判断
  const form = document.createElement('div');
  form.className = 'weighin-form';

  const input = document.createElement('input');
  input.type = 'number';
  input.step = '0.1';
  input.min = '20';
  input.max = '300';
  input.inputMode = 'decimal';
  input.placeholder = '或者直接填体重（kg），例如 62.5';
  input.setAttribute('aria-label', '体重（公斤）');

  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'mini primary';
  save.textContent = '记录';

  const submit = async () => {
    const value = Number(input.value);
    if (!Number.isFinite(value) || value <= 0) {
      input.focus();
      return;
    }
    await submitWeighIn({ weight: value });
  };

  save.addEventListener('click', submit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) submit();
  });

  form.append(input, save);
  el.weighin.append(title, meta, buttons, form);
}

async function submitWeighIn(body) {
  try {
    const result = await api('/api/weigh-in', { method: 'POST', body });
    const latest = result.latest ?? {};
    el.weighin.hidden = false;
    el.weighin.replaceChildren();

    const done = document.createElement('h2');
    const detail = latest.weightKg ? `${latest.weightKg} kg` : latest.label;
    done.textContent = `已记录${detail ? `：${detail}` : ''}`;

    const note = document.createElement('p');
    note.className = 'checkin-meta';
    note.textContent = latest.weightKg
      ? `和上次比：${latest.label}。下个月再问。`
      : '下个月再问。';

    el.weighin.append(done, note);
  } catch (error) {
    el.empty.hidden = false;
    el.empty.textContent = `记录失败：${error.message}`;
  }
}

/** 上周的计划做完了没有——「采纳」不等于「做到」。 */
function renderCheckin(advice) {
  el.checkin.replaceChildren();

  if (!advice) {
    el.checkin.hidden = true;
    return;
  }

  el.checkin.hidden = false;

  const title = document.createElement('h2');
  title.textContent = '上周的计划，完成得怎么样？';

  const slots = advice.payload?.slots ?? [];
  const total = slots.reduce((sum, slot) => sum + (slot.minutes ?? 0), 0);

  const meta = document.createElement('p');
  meta.className = 'checkin-meta';
  meta.textContent = `${advice.week_key ?? ''} · ${slots.length} 个动作 · 约 ${total} 分钟`;

  // 上次做的是什么，直接列出来——忘了一周前的安排就没法诚实回答
  const plan = document.createElement('ul');
  plan.className = 'checkin-plan';
  for (const slot of slots) {
    const item = document.createElement('li');
    item.textContent = `${slot.title} · ${slot.when ?? ''} · ${slot.minutes} 分钟`;
    plan.append(item);
  }

  const buttons = document.createElement('div');
  buttons.className = 'checkin-actions';

  for (const [result, label] of [
    ['done', '都做了'],
    ['partial', '做了一部分'],
    ['none', '没做'],
  ]) {
    buttons.append(
      actionButton(label, result === 'done' ? 'primary' : '', async () => {
        await api(`/api/advice/${advice.id}/checkin`, { method: 'POST', body: { result } });
        await load();
      }),
    );
  }

  el.checkin.append(title, meta, plan, buttons);
}

async function generate(variant) {
  el.generate.disabled = true;
  el.generate.textContent = '生成中…';
  try {
    await api('/api/advice/generate', {
      method: 'POST',
      body: variant === undefined ? {} : { variant },
    });
    await load();
  } catch (error) {
    el.empty.hidden = false;
    el.empty.textContent = `生成失败：${error.message}`;
  } finally {
    el.generate.disabled = false;
    el.generate.textContent = '生成 / 刷新';
  }
}

let busy = false;

async function feedback(id, action, note) {
  if (busy) return;
  busy = true;

  const buttons = [...document.querySelectorAll('.plan-buttons .mini')];
  const labels = buttons.map((button) => button.textContent);
  const target = { accept: 0, swap: 1, reject: 2 }[action];
  const pending = { accept: '采纳中…', swap: '换一个中…', reject: '处理中…' }[action] ?? '处理中…';

  // 三颗按钮立刻禁用，被点的那颗改文案——十几秒的模型调用不能没有任何反馈
  buttons.forEach((button) => {
    button.disabled = true;
  });
  if (buttons[target]) buttons[target].textContent = pending;

  try {
    // "换一个"：换的是项目，不是数字——把变体往后推一格
    const nextVariant = ((latest?.payload?.variant ?? 0) + 1) % 3;

    await api(`/api/advice/${id}/feedback`, {
      method: 'POST',
      body: note ? { action, note } : { action },
    });
    if (action === 'swap') await generate(nextVariant);
    else await load();
  } catch (error) {
    el.empty.hidden = false;
    el.empty.textContent = `操作失败：${error.message}`;
  } finally {
    busy = false;
    // 重新渲染后这组按钮已经不在文档里，恢复它们只是为了失败时不卡住
    buttons.forEach((button, index) => {
      button.disabled = false;
      if (labels[index] !== undefined) button.textContent = labels[index];
    });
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
    `共 ${metrics.generated} 份 · 覆盖 ${metrics.weekCount} 周 · 采纳 ${metrics.accepted} 周 · ` +
    `不要 ${metrics.rejected} 周 · 采纳率 ${rate}`;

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
  for (const label of ['周次', '生成次数', '采纳', '不要', '采纳率', '档案完成度']) {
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
      String(week.attempts ?? 1),
      week.accepted ? '✓' : '—',
      week.rejected ? '✓' : '—',
      week.rate == null ? '未表态' : `${Math.round(week.rate * 100)}%`,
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

  // 上周的回访结果对这周的影响（没有上周数据时不显示）
  if (item.payload.adjust?.note && item.payload.adjust.level !== 'start') {
    const adjust = document.createElement('p');
    adjust.className = 'plan-adjust';
    adjust.textContent = item.payload.adjust.note;
    el.cards.append(adjust);
  }

  // 上次"换一个"的原因带来的调整
  if (item.payload.tuning) {
    const tune = document.createElement('p');
    tune.className = 'plan-adjust';
    tune.textContent = item.payload.tuning;
    el.cards.append(tune);
  }

  // 周中调整过：说明改了什么，别让人以为计划自己变了
  const lastAdjust = item.payload.adjustments?.[item.payload.adjustments.length - 1];
  if (lastAdjust?.note) {
    const line = document.createElement('p');
    line.className = 'plan-adjust';
    line.textContent = `已调整：${lastAdjust.note}`;
    el.cards.append(line);
  }

  // 连续完成带来的进阶：让"坚持"看得见
  if (item.payload.progress?.note) {
    const line = document.createElement('p');
    line.className = 'plan-progress';
    line.textContent = item.payload.progress.note;
    el.cards.append(line);
  }

  const slots = item.payload.slots ?? [];
  const totalMinutes = slots.reduce((sum, slot) => sum + (slot.minutes ?? 0), 0);

  if (item.payload.safety) {
    const warn = document.createElement('p');
    warn.className = 'plan-safety';
    warn.textContent = item.payload.safety;
    el.cards.append(warn);
  }

  const summary = document.createElement('p');
  summary.className = 'plan-summary';
  summary.textContent = `这一份计划包含 ${slots.length} 个动作，累计约 ${totalMinutes} 分钟`;
  el.cards.append(summary);

  for (const slot of slots) el.cards.append(card(slot));

  // 采纳是对"整份计划"的记录，所以操作栏只有一处，不放在每张卡上
  if (item.status === 'shown') el.cards.append(planActions(item));
  else {
    el.cards.append(statusLine(item));
    // 已经采纳了也想再看看别的形式——否则点错了只能等下周
    if (item.status === 'accepted') el.cards.append(reconsider(item));
  }
}

function reconsider(item) {
  const bar = document.createElement('div');
  bar.className = 'plan-actions';

  const hint = document.createElement('span');
  hint.className = 'plan-hint';
  hint.textContent = '已经采纳了。想看看别的形式也可以，换完再决定。';

  const buttons = document.createElement('div');
  buttons.className = 'plan-buttons';
  buttons.append(
    actionButton('换一份再看看', '', async () => {
      const next = ((item.payload?.variant ?? 0) + 1) % 3;
      await generate(next);
    }),
  );

  bar.append(hint, buttons);
  return bar;
}

const ROLE_LABELS = { main: '主课', support: '恢复', stretch: '每日' };

function card(slot) {
  const node = document.createElement('article');
  node.className = 'card';

  const head = document.createElement('div');
  head.className = 'card-head';

  const left = document.createElement('span');
  left.className = 'card-title';
  left.textContent = `${ROLE_LABELS[slot.id] ?? '动作'} · ${slot.title}`;

  head.append(left, span('card-when', `${slot.when} · ${slot.minutes} 分钟`));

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
  return node;
}

function planActions(item) {
  const bar = document.createElement('div');
  bar.className = 'plan-actions';

  const hint = document.createElement('span');
  hint.className = 'plan-hint';
  hint.textContent = '这三张卡是一份计划，采纳会整份记录';

  const buttons = document.createElement('div');
  buttons.className = 'plan-buttons';
  buttons.append(
    actionButton('采纳这份', 'primary', () => feedback(item.id, 'accept')),
    actionButton('换一个', '', () => askSwapReason(item, bar)),
    actionButton('调整', '', () => askAdjustment(item, bar)),
    actionButton('不想要', 'danger', () => feedback(item.id, 'reject')),
  );

  bar.append(hint, buttons);
  return bar;
}

/**
 * 周中调整：计划已经定了，但现实变了。
 * 没空 → 换天；不舒服 → 减量。都不重新生成。
 */
function askAdjustment(item, bar) {
  const hint = document.createElement('span');
  hint.className = 'plan-hint';
  hint.textContent = '怎么调？';

  const buttons = document.createElement('div');
  buttons.className = 'plan-buttons';
  buttons.append(
    actionButton('今天没空', '', () => adjust(item.id, 'busy')),
    actionButton('身体不舒服', '', () => adjust(item.id, 'unwell')),
    actionButton('取消', '', () => load()),
  );

  bar.replaceChildren(hint, buttons);
}

async function adjust(id, reason) {
  if (busy) return;
  busy = true;
  try {
    await api(`/api/advice/${id}/adjust`, { method: 'POST', body: { reason } });
    await load();
  } catch (error) {
    el.empty.hidden = false;
    el.empty.textContent = `调整失败：${error.message}`;
  } finally {
    busy = false;
  }
}

/**
 * 换一个之前问一句为什么。
 * 这句话会喂给下次生成：太累→减量，不喜欢→不再推，时间不合适→挪到周日。
 */
function askSwapReason(item, bar) {
  const hint = document.createElement('span');
  hint.className = 'plan-hint';
  hint.textContent = '为什么换？';

  const buttons = document.createElement('div');
  buttons.className = 'plan-buttons';

  for (const [reason, label] of [
    ['tired', '太累'],
    ['dislike', '不喜欢这个项目'],
    ['time', '时间不合适'],
  ]) {
    buttons.append(actionButton(label, '', () => feedback(item.id, 'swap', reason)));
  }
  buttons.append(actionButton('跳过', '', () => feedback(item.id, 'swap')));

  bar.replaceChildren(hint, buttons);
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
