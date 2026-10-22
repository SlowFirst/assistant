// 建议的持久化与埋点。
// 状态机：shown（已生成未处理）→ accepted / rejected / swapped。
// 采纳率只统计"用户明确表过态"的：accepted / (accepted + rejected)。

export function weekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7; // 周一 = 1
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function saveAdvice(store, userId, { kind, weekKey: week, payload, context = null, now = new Date().toISOString() }) {
  const id = store.run(
    `insert into advice(user_id, kind, week_key, generated_at, payload, status, context)
     values (?, ?, ?, ?, ?, 'shown', ?)`,
    [userId, kind, week, now, JSON.stringify(payload), context ? JSON.stringify(context) : null],
  ).lastInsertRowid;

  store.save();
  return Number(id);
}

export function listAdvice(store, userId, limit = 10) {
  return store
    .all(
      `select id, kind, week_key, generated_at, payload, status, feedback, feedback_note, acted_at, seen_at
         from advice where user_id = ? order by id desc limit ?`,
      [userId, limit],
    )
    .map(hydrate);
}

export function getAdvice(store, userId, id) {
  const row = store.get('select * from advice where id = ? and user_id = ?', [id, userId]);
  return row ? hydrate(row) : null;
}

/** 未读提醒：定时生成的计划，用户还没看过。 */
export function latestUnseen(store, userId) {
  const row = store.get(
    'select * from advice where user_id = ? and seen_at is null order by id desc limit 1',
    [userId],
  );
  return row ? hydrate(row) : null;
}

export function markSeen(store, userId, id) {
  const row = store.get('select id from advice where id = ? and user_id = ?', [id, userId]);
  if (!row) return false;
  store.run('update advice set seen_at = ? where id = ? and seen_at is null', [new Date().toISOString(), id]);
  store.save();
  return true;
}

/** action: accept | reject | swap */
export function recordFeedback(store, userId, id, action, note = null) {
  const status = { accept: 'accepted', reject: 'rejected', swap: 'swapped' }[action];
  if (!status) throw Object.assign(new Error('未知的操作'), { status: 400 });

  const row = store.get('select id from advice where id = ? and user_id = ?', [id, userId]);
  if (!row) return null;

  store.run('update advice set status = ?, feedback = ?, feedback_note = ?, acted_at = ? where id = ?', [
    status,
    action,
    note ? String(note).slice(0, 200) : null,
    new Date().toISOString(),
    id,
  ]);
  store.save();
  return status;
}

/** 埋点：总量、采纳率、按周拆分（看趋势用）。 */
export function metrics(store, userId) {
  const rows = store.all('select status, count(*) as n from advice where user_id = ? group by status', [userId]);
  const byStatus = Object.fromEntries(rows.map((r) => [r.status, r.n]));

  const accepted = byStatus.accepted ?? 0;
  const rejected = byStatus.rejected ?? 0;
  const acted = accepted + rejected;

  const weeklyRows = store.all(
    `select week_key, status, count(*) as n from advice
      where user_id = ? group by week_key, status order by week_key desc limit 40`,
    [userId],
  );

  const byWeek = new Map();
  for (const row of weeklyRows) {
    if (!byWeek.has(row.week_key)) {
      byWeek.set(row.week_key, { week: row.week_key, generated: 0, shown: 0, accepted: 0, rejected: 0, swapped: 0 });
    }
    const item = byWeek.get(row.week_key);
    item.generated += row.n;
    if (item[row.status] !== undefined) item[row.status] += row.n;
  }

  // 每周最新一条建议生成时的档案完成度（context 里存的快照）
  const contextRows = store.all(
    `select week_key, context, generated_at from advice
      where user_id = ? and context is not null order by generated_at desc limit 80`,
    [userId],
  );

  const completenessByWeek = new Map();
  for (const row of contextRows) {
    if (!row.week_key || completenessByWeek.has(row.week_key)) continue;
    try {
      const context = JSON.parse(row.context);
      if (context?.completeness) completenessByWeek.set(row.week_key, context.completeness);
    } catch {
      /* 旧数据没有 context，忽略 */
    }
  }

  const currentWeek = weekKey(new Date());

  const weeks = [...byWeek.values()]
    .map((item) => {
      const actedThisWeek = item.accepted + item.rejected;
      return {
        ...item,
        label: relativeWeekLabel(currentWeek, item.week),
        // 生成那一周的档案完成度：用来区分"建议差"和"还不了解我"
        completeness: completenessByWeek.get(item.week) ?? null,
        rate: actedThisWeek ? Math.round((item.accepted / actedThisWeek) * 100) / 100 : null,
      };
    })
    .sort((a, b) => (a.week < b.week ? 1 : -1));

  const thisWeek = weeks.find((w) => w.week === currentWeek) ?? null;

  return {
    generated: rows.reduce((sum, r) => sum + r.n, 0),
    shown: byStatus.shown ?? 0,
    accepted,
    rejected,
    swapped: byStatus.swapped ?? 0,
    adoptionRate: acted ? Math.round((accepted / acted) * 100) / 100 : null,
    thisWeek,
    weeks,
  };
}

/** 导出 CSV，拿去和日历对照，或丢进 Excel 看趋势。 */
export function toCsv(store, userId, limit = 200) {
  const rows = listAdvice(store, userId, limit);
  const header = ['id', 'week', 'kind', 'generated_at', 'status', 'acted_at', 'title', 'slots'];
  const lines = [header.join(',')];

  for (const row of rows) {
    const cells = [
      row.id,
      row.week_key ?? '',
      row.kind,
      row.generated_at,
      row.status,
      row.acted_at ?? '',
      row.payload?.title ?? '',
      (row.payload?.slots ?? []).map((s) => `${s.title}(${s.minutes}min)`).join(' '),
    ].map(csvCell);
    lines.push(cells.join(','));
  }

  return lines.join('\r\n');
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** "2026-W43" → 可比较的序号（同年内够用，跨年差一周误差可忽略）。 */
function weekIndex(week) {
  const match = /^(\d{4})-W(\d{2})$/.exec(String(week ?? ''));
  if (!match) return Number.NaN;
  return Number(match[1]) * 53 + Number(match[2]);
}

function relativeWeekLabel(currentWeek, week) {
  const diff = weekIndex(currentWeek) - weekIndex(week);
  if (!Number.isFinite(diff)) return week ?? '';
  if (diff === 0) return '本周';
  if (diff === 1) return '上周';
  if (diff > 1) return `${diff} 周前`;
  return '未来';
}

function hydrate(row) {
  let payload = null;
  try {
    payload = JSON.parse(row.payload);
  } catch {
    payload = { slots: [] };
  }
  return { ...row, payload };
}
