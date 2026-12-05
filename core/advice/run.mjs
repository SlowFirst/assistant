// 建议生成：规则算骨架，模型写措辞，最后用骨架覆盖数字。
import { buildEnvelope, buildSlots, validateSlots } from './rules.mjs';
import { saveAdvice, weekKey, findWeekAdvice, refreshAdvice, supersedeAdvice, weekIndex, recentSwapNotes } from './store.mjs';
import { completenessOf } from '../memory.mjs';
import { withTimeout } from '../util/timeout.mjs';

export async function generateRunAdvice({ store, userId, provider, now = new Date(), variant = 0 }) {
  const facts = store.all(
    "select domain, key, value, evidence from profile_facts where user_id = ? and status = 'active'",
    [userId],
  );

  const week = weekKey(now);
  // 上周做完了没有，决定这周加量 / 持平 / 减量
  const lastCheckin = previousCheckin(store, userId, week);
  // 连续完成了几周，决定要不要进阶
  const doneStreak = countDoneStreak(store, userId, week);
  // "换一个"时说的原因：决定避开哪个项目、要不要减量、排哪天
  const tuning = readTuning(store, userId);

  const envelope = buildEnvelope(facts, { now, lastCheckin, doneStreak });
  const skeleton = buildSlots(envelope, {
    variant,
    exclude: tuning.exclude,
    when: tuning.when,
    lighter: tuning.lighter,
  });
  // 模型超过 8 秒就不等了，先用骨架文案——手机上等十几秒会觉得"点了没反应"
  const phrased = await withTimeout(phraseSlots({ provider, skeleton, facts, envelope }), 8000, 'advice');
  const slots = validateSlots(phrased, skeleton, envelope) ?? skeleton;

  if (phrased && slots === skeleton) {
    console.warn('[advice] 措辞未通过校验，改用默认文案：', JSON.stringify(phrased).slice(0, 240));
  }

  const payload = {
    kind: 'run_week',
    title: envelope.specialState ? '本周保守计划' : envelope.injuryLimited ? '本周保守计划' : '本周运动计划',
    week,
    envelope,
    slots,
    // 让卡片能自证"为什么是这个量"
    basis: envelope.rationale,
    // "换一个"换的是项目，不是数字；把变体记下来，下次接着往后换
    variant: (skeleton[0]?.variant ?? 0),
    // 上周回访对本周的影响（start 表示没有上周数据）
    adjust: envelope.adjust,
    // 连续完成带来的进阶（没有就是不进阶）
    progress: envelope.progress?.note ? envelope.progress : null,
    // "换一个"原因带来的调整：文案给用户看，证明系统听进去了
    tuning: tuning.summary || null,
    // 特殊情况单独提示：不替用户判断，只提醒先确认
    safety: envelope.specialState
      ? '有备孕/孕期相关的限制：本计划按最保守方案给出，强度请先和医生确认。'
      : null,
  };

  const completeness = completenessOf(facts);

  // 存下生成当时的档案完成度：以后看采纳率时能区分"建议差"还是"还不了解我"
  const context = {
    facts: facts.length,
    baselineKm: envelope.baselineKm,
    completeness: { covered: completeness.covered, total: completeness.total },
  };

  // 一周只保留一份"当前计划"：
  // 还没表态 → 原地刷新（反复点生成不会堆出多份）
  // 已经表过态 → 旧的那份退位，新生成一份
  const existing = findWeekAdvice(store, userId, 'run_week', week);

  if (existing && existing.status === 'shown') {
    refreshAdvice(store, Number(existing.id), { payload, context, now: now.toISOString() });
    return { id: Number(existing.id), ...payload, refreshed: true };
  }

  if (existing) supersedeAdvice(store, Number(existing.id), now.toISOString());

  const id = saveAdvice(store, userId, {
    kind: 'run_week',
    weekKey: week,
    payload,
    context,
    now: now.toISOString(),
  });

  return { id, ...payload };
}

/**
 * 把"换一个"的原因翻译成生成参数。
 * 只认三种：太累 / 不喜欢这个项目 / 时间不合适。
 */
function readTuning(store, userId) {
  const notes = recentSwapNotes(store, userId, { withinDays: 21, limit: 5 });

  const exclude = [];
  let lighter = false;
  let movedDay = false;

  for (const note of notes) {
    const reason = String(note.feedback_note ?? '').trim();

    if (reason === 'tired') lighter = true;
    if (reason === 'time') movedDay = true;

    if (reason === 'dislike') {
      try {
        const payload = JSON.parse(note.payload ?? '{}');
        const title = payload?.slots?.[0]?.title;
        if (title) {
          const activity = String(title).replace('（轻松版）', '');
          if (!exclude.includes(activity)) exclude.push(activity);
        }
      } catch {
        /* 旧数据没有 payload，忽略 */
      }
    }
  }

  const parts = [];
  if (lighter) parts.push('上次你说太累，这次把量减了一成');
  if (exclude.length) parts.push(`上次你换掉了「${exclude.join('、')}」，这次没再推`);
  if (movedDay) parts.push('上次你说时间不合适，这次挪到周日');

  return { exclude, lighter, when: movedDay ? '周日' : '周六', summary: parts.join('；') };
}

/**
 * 连续完成了几周（从最近一周往前数，遇到非 done 就停）。
 * 同一周有多条记录时只认最新那条。
 */
function countDoneStreak(store, userId, currentWeek) {
  const rows = store.all(
    `select id, week_key, checkin from advice
      where user_id = ? and kind = 'run_week' and week_key is not null
      order by id desc`,
    [userId],
  );

  const latestPerWeek = new Map();
  for (const row of rows) {
    if (!latestPerWeek.has(row.week_key)) latestPerWeek.set(row.week_key, row);
  }

  const current = weekIndex(currentWeek);
  const weeks = [...latestPerWeek.values()]
    .filter((row) => weekIndex(row.week_key) < current)
    .sort((a, b) => weekIndex(b.week_key) - weekIndex(a.week_key));

  let streak = 0;
  for (const week of weeks) {
    if (week.checkin !== 'done') break;
    streak += 1;
  }
  return streak;
}

/** 找上一周（不是本周）那份计划的回访结果。 */
function previousCheckin(store, userId, currentWeek) {  const rows = store.all(
    `select week_key, checkin from advice
      where user_id = ? and kind = 'run_week' and week_key is not null
      order by id desc limit 8`,
    [userId],
  );

  const current = weekIndex(currentWeek);
  const previous = rows.find((row) => weekIndex(row.week_key) < current);
  return previous?.checkin ?? null;
}

/** 让模型改写每张卡的 why / alternative；失败就保留骨架里的默认措辞。 */
export async function phraseSlots({ provider, skeleton, facts, envelope }) {
  if (!provider?.complete) return null;

  const factLines = facts
    .filter((f) => ['exercise', 'health', 'basics', 'goals'].includes(f.domain))
    .map((f) => `- ${f.domain}.${f.key}: ${f.value}`)
    .join('\n');

  const messages = [
    {
      role: 'system',
      content: `你是运动教练。给你几张已经定好参数（时长、强度、日期）的训练卡片，你只负责写"为什么"和"替代方案"。

规则：
1. 时长、强度、日期一个字都不能改，也不要编造新的数字。
2. why 不超过 40 字，要引用用户的具体情况，不要空泛鼓励。
3. 不做医学诊断，不承诺效果，不提药物。
4. 中文，直接说，不要"亲爱的"这类客套。

输出 JSON：{"slots":[{"id":"...","why":"...","alternative":"..."}]}`,
    },
    {
      role: 'user',
      content: `用户信息：\n${factLines || '（暂无）'}\n\n本周上限：${envelope.weeklyCapKm} 公里；每次约 ${envelope.minutesPerSession} 分钟。\n\n卡片：\n${JSON.stringify(
        skeleton.map((s) => ({ id: s.id, title: s.title, when: s.when, minutes: s.minutes, intensity: s.intensity })),
        null,
        2,
      )}`,
    },
  ];

  try {
    const raw = await provider.complete(messages, { json: true, temperature: 0.4, maxTokens: 400 });
    return parseSlots(raw);
  } catch (error) {
    console.warn('[advice] 措辞生成失败，用默认文案:', error.message);
    return null;
  }
}

function parseSlots(raw) {
  if (!raw) return null;
  const text = String(raw).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;

  try {
    const data = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(data.slots) ? data.slots : null;
  } catch {
    return null;
  }
}
