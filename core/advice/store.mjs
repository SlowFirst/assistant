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

/** 埋点：生成量、采纳率、按周的采纳情况。 */
export function metrics(store, userId) {
  const rows = store.all('select status, count(*) as n from advice where user_id = ? group by status', [userId]);
  const byStatus = Object.fromEntries(rows.map((r) => [r.status, r.n]));

  const accepted = byStatus.accepted ?? 0;
  const rejected = byStatus.rejected ?? 0;
  const acted = accepted + rejected;

  const weekly = store.all(
    `select week_key, status, count(*) as n from advice
      where user_id = ? group by week_key, status order by week_key desc limit 20`,
    [userId],
  );

  return {
    generated: rows.reduce((sum, r) => sum + r.n, 0),
    shown: byStatus.shown ?? 0,
    accepted,
    rejected,
    swapped: byStatus.swapped ?? 0,
    adoptionRate: acted ? Math.round((accepted / acted) * 100) / 100 : null,
    weekly,
  };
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
