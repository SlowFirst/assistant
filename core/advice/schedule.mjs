// 定时策略：纯函数，方便单测。
// 默认每周五 20:00 生成下一周的运动计划；服务停了再起来会补一次。

export function parseSchedule(env = process.env) {
  const enabled = String(env.ASSISTANT_ADVICE_AUTO ?? 'on').toLowerCase() !== 'off';
  const weekday = clampInt(Number(env.ASSISTANT_ADVICE_WEEKDAY ?? 5), 1, 7);
  const [hour, minute] = String(env.ASSISTANT_ADVICE_TIME ?? '20:00')
    .split(':')
    .map((part) => clampInt(Number(part), 0, 59));

  return { enabled, weekday, hour: hour || 0, minute: minute || 0 };
}

/**
 * 每周复盘的触发时刻：默认周一 20:00。
 * 放周一而不是周日，是因为"回访"要等这一周真正结束才问得到；
 * 周一早上催回访、晚上出复盘，中间留了一整天给用户点。
 */
export function parseReviewSchedule(env = process.env) {
  const enabled = String(env.ASSISTANT_REVIEW_AUTO ?? 'on').toLowerCase() !== 'off';
  const weekday = clampInt(Number(env.ASSISTANT_REVIEW_WEEKDAY ?? 1), 1, 7);
  const [hour, minute] = String(env.ASSISTANT_REVIEW_TIME ?? '20:00')
    .split(':')
    .map((part) => clampInt(Number(part), 0, 59));

  return { enabled, weekday, hour: hour || 0, minute: minute || 0 };
}

/** 本周的触发时刻（周一为一周起点）。 */
export function dueAt(now, schedule) {
  const day = now.getDay() || 7; // 周日 → 7
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (day - 1));
  const at = new Date(monday);
  at.setDate(monday.getDate() + (schedule.weekday - 1));
  at.setHours(schedule.hour, schedule.minute, 0, 0);
  return at;
}

/** 本周的触发时刻是否已经过了。 */
export function isDue(now, schedule) {
  return now.getTime() >= dueAt(now, schedule).getTime();
}

/** 下一次触发时刻（用于日志和调试）。 */
export function nextRunAt(now, schedule) {
  const due = dueAt(now, schedule);
  if (now.getTime() < due.getTime()) return due;
  const next = new Date(due);
  next.setDate(due.getDate() + 7);
  return next;
}

function clampInt(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
