// 每周复盘：一周结束时，把"计划了什么、做到没有、跟上周比"讲清楚。
// 纯规则生成，不调模型——数字必须准，措辞不需要花哨。
import { weekKey, weekIndex } from './store.mjs';

const CHECKIN_LABEL = { done: '都做了', partial: '做了一部分', none: '没做' };

const ADVICE = {
  done: '保持这个节奏，下周会小幅加量。',
  partial: '先别加量，把三个动作拆小一点，能做完比做满更重要。',
  none: '下周会降到 0.9 倍，先把习惯恢复起来。',
  none_checkin: '记得点一下回访，不然下周只能按猜的排。',
};

/**
 * 取"刚结束的那一周"做复盘。
 * now 传周日晚上即可；找不到更早的周就返回 null。
 */
export function buildWeeklyReview(store, userId, { now = new Date() } = {}) {
  const rows = store.all(
    `select id, week_key, status, checkin, payload from advice
      where user_id = ? and kind = 'run_week' and week_key is not null
      order by id desc`,
    [userId],
  );

  const current = weekIndex(weekKey(now));
  const target = rows.find((row) => weekIndex(row.week_key) < current);
  if (!target) return null;

  const week = target.week_key;
  const plan = rows.find((row) => row.week_key === week) ?? target;
  const previous = rows.find((row) => weekIndex(row.week_key) < weekIndex(week)) ?? null;

  const slots = readSlots(plan);
  const actions = slots.length;
  const minutes = slots.reduce((sum, slot) => sum + (slot.minutes ?? 0), 0);
  const checkin = plan.checkin ?? null;

  // 连续采纳：从这一周往前数，中间不断档
  let streak = 0;
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.week_key)) continue;
    seen.add(row.week_key);
    if (weekIndex(row.week_key) > weekIndex(week)) continue;
    if (row.status !== 'accepted') break;
    streak += 1;
  }

  const title = slots.map((slot) => slot.title).join(' + ') || plan.payload?.title || '本周计划';
  const previousLabel = previous?.checkin ? CHECKIN_LABEL[previous.checkin] : null;

  const lines = [
    `计划：${title}`,
    `共 ${actions} 个动作、约 ${minutes} 分钟`,
    `结果：${checkin ? CHECKIN_LABEL[checkin] : '还没回访'}`,
  ];

  if (previousLabel) lines.push(`对比：上一周你${previousLabel}`);
  if (streak > 1) lines.push(`连续 ${streak} 周采纳了计划`);

  lines.push('', checkin ? ADVICE[checkin] : ADVICE.none_checkin);

  return {
    week,
    actions,
    minutes,
    checkin,
    previousCheckin: previous?.checkin ?? null,
    streak,
    advice: checkin ? ADVICE[checkin] : ADVICE.none_checkin,
    subject: `小助 · ${week} 回顾`,
    text: lines.join('\n'),
  };
}

function readSlots(row) {
  try {
    const payload = row?.payload ? JSON.parse(row.payload) : null;
    return Array.isArray(payload?.slots) ? payload.slots : [];
  } catch {
    return [];
  }
}
