// 「我了解到的你」面板：显示档案事实、待确认项、完成度，支持改/删/确认。
// 所有用户输入都用 textContent 写入，不拼 HTML。

const DOMAIN_ORDER = ['basics', 'goals', 'diet', 'exercise', 'health', 'money', 'social'];

const el = {
  panel: document.getElementById('profile-panel'),
  toggle: document.getElementById('profile-toggle'),
  close: document.getElementById('profile-close'),
  bar: document.getElementById('profile-bar'),
  progress: document.getElementById('profile-progress'),
  missing: document.getElementById('profile-missing'),
  pending: document.getElementById('profile-pending'),
  facts: document.getElementById('profile-facts'),
  empty: document.getElementById('profile-empty'),
};

// 补全时的输入提示：让用户知道这个字段该写什么
const FIELD_HINTS = {
  'diet.allergies': '例如：花生过敏；不吃香菜',
  'health.injury_or_limit': '例如：右膝旧伤，不能跑跳',
  'goals.primary': '例如：减 5 公斤',
  'basics.weekly_free_time': '例如：工作日晚 8 点后、周末上午',
  'money.weekly_budget': '例如：每周 500 元',
  'exercise.routine': '例如：每周跑 3 次，每次 5 公里',
};

let data = { facts: [], pending: [], completeness: { covered: 0, total: 6, items: [], ready: false } };

export function initProfile() {
  if (window.innerWidth < 1180) document.body.classList.add('profile-hidden');
  el.toggle?.addEventListener('click', () => document.body.classList.toggle('profile-hidden'));
  el.close?.addEventListener('click', () => document.body.classList.add('profile-hidden'));

  return { refresh, apply };
}

export async function refresh() {
  try {
    apply(await request('/api/profile'));
  } catch (error) {
    el.progress.textContent = `档案读取失败：${error.message}`;
  }
}

export function apply(payload) {
  if (!payload) return;
  data = payload;
  render();
}

/* ---------------- 渲染 ---------------- */

function render() {
  renderProgress();
  renderMissing();
  renderPending();
  renderFacts();
}

function renderProgress() {
  const { covered, total, items, ready } = data.completeness;
  const percent = total ? Math.round((covered / total) * 100) : 0;
  el.bar.style.width = `${percent}%`;

  if (ready) {
    el.progress.textContent = `${covered}/${total} 项关键信息已齐，可以开始给建议了`;
    return;
  }

  const next = items.find((item) => !item.done);
  el.progress.textContent = `已了解 ${covered}/${total} 项关键信息${next ? `，还差「${next.label}」` : ''}`;
}

/** 把缺失的关键字段变成可填的表单——硬约束靠表单比靠抽取准。 */
function renderMissing() {
  el.missing.replaceChildren();

  const missing = data.completeness.items.filter((item) => !item.done);
  if (!missing.length) {
    el.missing.hidden = true;
    return;
  }

  el.missing.hidden = false;

  const title = document.createElement('div');
  title.className = 'missing-title';
  title.textContent = `还差 ${missing.length} 项，可以直接填`;
  el.missing.append(title);

  for (const item of missing) {
    const row = document.createElement('div');
    row.className = 'missing-row';

    const label = document.createElement('span');
    label.className = 'missing-label';
    label.textContent = item.label;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mini';
    button.textContent = '填写';
    button.addEventListener('click', () => startFill(row, item, button));

    row.append(label, button);
    el.missing.append(row);
  }
}

function startFill(row, item, trigger) {
  if (row.querySelector('.missing-form')) return;

  trigger.disabled = true;

  const form = document.createElement('div');
  form.className = 'missing-form';

  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 120;
  input.placeholder = FIELD_HINTS[`${item.domain}.${item.key}`] ?? '写一句就行';
  input.setAttribute('aria-label', item.label);

  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'mini primary';
  save.textContent = '保存';

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'mini';
  cancel.textContent = '取消';

  const submit = async () => {
    const value = input.value.trim();
    if (!value) {
      input.focus();
      return;
    }
    save.disabled = true;
    try {
      const result = await request('/api/profile/facts', {
        method: 'POST',
        body: { domain: item.domain, key: item.key, value },
      });
      apply(result.profile);
      toast('已补上');
    } catch (error) {
      toast(`保存失败：${error.message}`);
      save.disabled = false;
    }
  };

  save.addEventListener('click', submit);
  cancel.addEventListener('click', () => {
    form.remove();
    trigger.disabled = false;
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) submit();
    if (event.key === 'Escape') cancel.click();
  });

  form.append(input, save, cancel);
  row.append(form);
  input.focus();
}

function renderPending() {
  el.pending.replaceChildren();
  if (!data.pending.length) return;

  const box = document.createElement('div');
  box.className = 'pending';

  const title = document.createElement('h3');
  title.textContent = `有 ${data.pending.length} 条需要你确认`;
  box.append(title);

  const why = document.createElement('div');
  why.className = 'why';
  why.textContent = '这些信息不太确定，或者和你以前说的不一样。确认后我才会记住。';
  box.append(why);

  for (const fact of data.pending) {
    const row = document.createElement('div');
    row.className = 'fact';

    const head = document.createElement('div');
    head.className = 'fact-head';
    head.append(span('fact-label', `${fact.domainLabel} · ${fact.label}`), confidenceTag(fact.confidence));

    const value = document.createElement('div');
    value.className = 'fact-value';
    value.textContent = fact.value;

    const note = document.createElement('div');
    note.className = 'fact-src';
    note.textContent = fact.note ?? (fact.evidence ? `依据：「${fact.evidence}」` : '');

    const actions = document.createElement('div');
    actions.className = 'fact-actions';
    actions.style.opacity = '1';

    const confirm = button('mini primary', '确认', async () => {
      const result = await request(`/api/profile/facts/${fact.id}/confirm`, { method: 'POST' });
      apply(result.profile);
      toast('已记住');
    });

    const ignore = button('mini', '忽略', async () => {
      const result = await request(`/api/profile/facts/${fact.id}/reject`, { method: 'POST' });
      apply(result.profile);
    });

    actions.append(confirm, ignore);
    row.append(head, value, note, actions);
    box.append(row);
  }

  el.pending.append(box);
}

function renderFacts() {
  el.facts.replaceChildren();

  if (!data.facts.length) {
    el.empty.hidden = false;
    return;
  }
  el.empty.hidden = true;

  const groups = new Map();
  for (const fact of data.facts) {
    if (!groups.has(fact.domain)) groups.set(fact.domain, []);
    groups.get(fact.domain).push(fact);
  }

  const order = [...DOMAIN_ORDER.filter((d) => groups.has(d)), ...[...groups.keys()].filter((d) => !DOMAIN_ORDER.includes(d))];

  for (const domain of order) {
    const list = groups.get(domain);
    const heading = document.createElement('div');
    heading.className = 'domain-title';
    heading.textContent = list[0].domainLabel;
    el.facts.append(heading);

    for (const fact of list) el.facts.append(factRow(fact));
  }
}

function factRow(fact) {
  const row = document.createElement('div');
  row.className = 'fact';

  const head = document.createElement('div');
  head.className = 'fact-head';
  head.append(span('fact-label', fact.label), confidenceTag(fact.confidence));

  const value = document.createElement('div');
  value.className = 'fact-value';
  value.textContent = fact.value;

  const source = document.createElement('div');
  source.className = 'fact-src';
  const origin = span('', fact.source === 'manual' ? '手动填写' : fact.evidence ? `依据：「${clip(fact.evidence, 28)}」` : '对话');
  if (fact.source === 'manual') origin.className = 'manual';
  if (fact.evidence) source.title = fact.evidence;
  const when = span('', formatDate(fact.updated_at));
  source.append(origin, when);

  const actions = document.createElement('div');
  actions.className = 'fact-actions';

  const edit = button('mini', '编辑', () => startEdit(row, fact));
  const remove = button('mini danger', '删除', async () => {
    if (!window.confirm(`忘掉「${fact.label}：${fact.value}」？`)) return;
    const result = await request(`/api/profile/facts/${fact.id}`, { method: 'DELETE' });
    apply(result.profile);
  });

  actions.append(edit, remove);
  row.append(head, value, source, actions);
  return row;
}

function startEdit(row, fact) {
  const value = row.querySelector('.fact-value');
  if (!value || row.querySelector('.fact-edit')) return;

  const editor = document.createElement('div');
  editor.className = 'fact-edit';

  const input = document.createElement('input');
  input.value = fact.value;
  input.maxLength = 300;

  const save = button('mini primary', '保存', async () => {
    const next = input.value.trim();
    if (!next) return input.focus();
    const result = await request(`/api/profile/facts/${fact.id}`, {
      method: 'PATCH',
      body: { value: next },
    });
    apply(result.profile);
    toast('已更新');
  });

  const cancel = button('mini', '取消', () => {
    editor.remove();
    value.hidden = false;
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) save.click();
    if (event.key === 'Escape') cancel.click();
  });

  editor.append(input, save, cancel);
  value.hidden = true;
  row.insertBefore(editor, value.nextSibling);
  input.focus();
  input.select();
}

/* ---------------- 小工具 ---------------- */

function span(className, text) {
  const node = document.createElement('span');
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function button(className, text, onClick) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.textContent = text;
  node.addEventListener('click', async (event) => {
    event.stopPropagation();
    node.disabled = true;
    try {
      await onClick();
    } catch (error) {
      toast(`操作失败：${error.message}`);
    } finally {
      node.disabled = false;
    }
  });
  return node;
}

function confidenceTag(confidence) {
  const percent = Math.round((confidence ?? 0) * 100);
  const level = percent >= 85 ? 'high' : percent >= 70 ? '' : 'low';
  return span(`conf ${level}`.trim(), `${percent}%`);
}

function clip(text, max) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

export function toast(message) {
  const node = document.createElement('div');
  node.className = 'toast';
  node.textContent = message;
  document.body.append(node);
  setTimeout(() => node.remove(), 2400);
}

async function request(url, options = {}) {
  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers: options.body ? { 'content-type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.error ?? `HTTP ${res.status}`);
  return payload;
}
