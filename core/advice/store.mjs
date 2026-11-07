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

/** 同一周同一类建议只保留一份"当前"：找到本周那条。 */
export function findWeekAdvice(store, userId, kind, week) {
  return store.get(
    'select * from advice where user_id = ? and kind = ? and week_key = ? order by id desc limit 1',
    [userId, kind, week],
  );
}

/** 还没表态就重新生成：原地更新，不产生重复行。 */
export function refreshAdvice(store, id, { payload, context = null, now = new Date().toISOString() }) {
  store.run(
    'update advice set payload = ?, context = ?, generated_at = ?, seen_at = null where id = ?',
    [JSON.stringify(payload), context ? JSON.stringify(context) : null, now, id],
  );
  store.save();
}

/** 只改 payload（周中调整用）：不动状态、不动生成时间。 */
export function updateAdvicePayload(store, userId, id, payload) {
  const row = store.get('select id from advice where id = ? and user_id = ?', [id, userId]);
  if (!row) return null;

  store.run('update advice set payload = ? where id = ?', [JSON.stringify(payload), id]);
  store.save();
  return hydrate(store.get('select * from advice where id = ?', [id]));
}

/** 已经表过态又重新生成：旧的退位，保留历史但不参与"本周"统计。 */
export function supersedeAdvice(store, id, now = new Date().toISOString()) {  store.run("update advice set status = 'superseded', acted_at = ? where id = ?", [now, id]);
  store.save();
}

/** kind 为空表示"所有类型"（CSV 导出用）；计划页只取 run_week，别把饮食当成运动计划。 */
export function listAdvice(store, userId, limit = 10, kind = null) {
  const sql = `select id, kind, week_key, generated_at, payload, status, feedback, feedback_note, acted_at, seen_at, checkin, checkin_at
                 from advice where user_id = ?${kind ? ' and kind = ?' : ''} order by id desc limit ?`;

  const params = kind ? [userId, kind, limit] : [userId, limit];
  return store.all(sql, params).map(hydrate);
}

export function getAdvice(store, userId, id) {
  const row = store.get('select * from advice where id = ? and user_id = ?', [id, userId]);
  return row ? hydrate(row) : null;
}

/** 某一类建议的最新一份（饮食按天生成，用它取"今天那份"）。 */
export function latestOfKind(store, userId, kind) {
  const row = store.get(
    'select * from advice where user_id = ? and kind = ? order by id desc limit 1',
    [userId, kind],
  );
  return row ? hydrate(row) : null;
}

/**
 * 最近的"换一个"原因。
 * 用户换方案时说的那句话，比点击行为更能说明哪里不对。
 */
export function recentSwapNotes(store, userId, { withinDays = 21, limit = 5, now = new Date() } = {}) {
  const since = new Date(now.getTime() - withinDays * 86400000).toISOString();
  return store.all(
    // superseded 也算：换掉之后再生成一份，旧记录会从 swapped 变成 superseded，
    // 但用户当时说的原因还得继续生效
    `select id, week_key, payload, feedback_note, acted_at from advice
      where user_id = ? and kind = 'run_week' and status in ('swapped', 'superseded')
        and feedback_note is not null and coalesce(acted_at, generated_at) >= ?
      order by id desc limit ?`,
    [userId, since, limit],
  );
}

/** 未读提醒：定时生成的计划，用户还没看过。默认只看运动周计划。 */
export function latestUnseen(store, userId, kind = 'run_week') {
  const row = store.get(
    'select * from advice where user_id = ? and kind = ? and seen_at is null order by id desc limit 1',
    [userId, kind],
  );
  return row ? hydrate(row) : null;
}

/**
 * 上一周已经采纳、但还没回访的那份计划。
 * 只在"周已经过去"之后才问，不然周中就催人交作业。
 */
export function pendingCheckin(store, userId, now = new Date()) {
  const currentIndex = weekIndex(weekKey(now));
  const rows = store.all(
    `select * from advice
      where user_id = ? and kind = 'run_week' and status = 'accepted' and checkin is null and week_key is not null
      order by week_key desc limit 10`,
    [userId],
  );

  const row = rows.find((candidate) => weekIndex(candidate.week_key) < currentIndex);
  return row ? hydrate(row) : null;
}

/** result: done | partial | none */
export function recordCheckin(store, userId, id, result) {
  if (!['done', 'partial', 'none'].includes(result)) {
    throw Object.assign(new Error('未知的回访结果'), { status: 400 });
  }

  const row = store.get('select id from advice where id = ? and user_id = ?', [id, userId]);
  if (!row) return null;

  store.run('update advice set checkin = ?, checkin_at = ? where id = ?', [result, new Date().toISOString(), id]);
  store.save();
  return result;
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

/**
 * 埋点：按周计一份，不是按行计。
 * 用户在手机上对同一周点了两次「采纳」，只算一周的表态——否则指标会被重复点击放大。
 */
export function metrics(store, userId, kind = 'run_week') {
  const rows = store.all(
    'select id, week_key, status, context, generated_at, checkin from advice where user_id = ? and kind = ? order by id desc',
    [userId, kind],
  );

  const currentWeek = weekKey(new Date());

  // 每周最新一条（id 最大）代表这一周的决策；attempts 记录这一周生成过几次
  const latestByWeek = new Map();
  const attempts = new Map();

  for (const row of rows) {
    const week = row.week_key ?? '';
    attempts.set(week, (attempts.get(week) ?? 0) + 1);
    if (!latestByWeek.has(week)) latestByWeek.set(week, row);
  }

  const weeks = [...latestByWeek.entries()]
    .map(([week, row]) => {
      const accepted = row.status === 'accepted' ? 1 : 0;
      const rejected = row.status === 'rejected' ? 1 : 0;
      const acted = accepted + rejected;

      let completeness = null;
      if (row.context) {
        try {
          completeness = JSON.parse(row.context)?.completeness ?? null;
        } catch {
          completeness = null;
        }
      }

      return {
        week,
        label: relativeWeekLabel(currentWeek, week),
        status: row.status,
        attempts: attempts.get(week) ?? 1,
        accepted,
        rejected,
        // 每周一个 0/1 的决策，未表态为 null
        rate: acted ? accepted : null,
        checkin: row.checkin ?? null,
        completeness,
      };
    })
    .sort((a, b) => (a.week < b.week ? 1 : -1));

  const judged = weeks.filter((w) => w.rate !== null);
  const acceptedWeeks = weeks.filter((w) => w.status === 'accepted').length;
  const rejectedWeeks = weeks.filter((w) => w.status === 'rejected').length;

  // 执行率：采纳之后真的做完了多少
  const checked = weeks.filter((w) => w.checkin);
  const done = checked.filter((w) => w.checkin === 'done').length;
  const partial = checked.filter((w) => w.checkin === 'partial').length;
  const none = checked.filter((w) => w.checkin === 'none').length;

  return {
    // 生成过多少份（含重复生成）；weeks 才是"决策次数"
    generated: rows.length,
    weekCount: weeks.length,
    shownWeeks: weeks.filter((w) => w.status === 'shown').length,
    accepted: acceptedWeeks,
    rejected: rejectedWeeks,
    swapped: weeks.filter((w) => w.status === 'swapped').length,
    adoptionRate: judged.length ? Math.round((acceptedWeeks / judged.length) * 100) / 100 : null,
    // 执行率只统计"回访过"的周：done / (done + partial + none)
    checkin: { done, partial, none, checked: checked.length },
    executionRate: checked.length ? Math.round((done / checked.length) * 100) / 100 : null,
    thisWeek: weeks.find((w) => w.week === currentWeek) ?? null,
    weeks,
  };
}

/** 导出 CSV，拿去和日历对照，或丢进 Excel 看趋势。 */
export function toCsv(store, userId, limit = 200) {
  const rows = listAdvice(store, userId, limit);
  const header = ['id', 'week', 'kind', 'generated_at', 'status', 'acted_at', 'checkin', 'title', 'slots'];
  const lines = [header.join(',')];

  for (const row of rows) {
    const cells = [
      row.id,
      row.week_key ?? '',
      row.kind,
      row.generated_at,
      row.status,
      row.acted_at ?? '',
      row.checkin ?? '',
      row.payload?.title ?? '',
      (row.payload?.slots ?? [])
        // 运动卡有 minutes，饮食卡只有 cost——别再导出 undefinedmin
        .map((s) => `${s.title}(${s.minutes != null ? `${s.minutes}min` : `${s.cost ?? '?'}元`})`)
        .join(' '),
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
export function weekIndex(week) {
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
