// 运动建议的规则层：所有数字（跑量、时长、能否跑）都由这里算，模型只负责措辞。
// 这是"硬约束零违反"的根基——模型可以写错话，但不能改数字。
//
// 事实是自由文本（"每周跑 3 次，每次 5 公里"），所以这里用保守的启发式：
// 解析不出来就按"新手"处理，宁可少给，不可给多。

const KM = /([一二三四五六七八九十两\d]+(?:\.\d+)?)\s*(?:公里|千米|km)/i;
const TIMES_PER_WEEK = /(?:每周|一周|每星期|周)[^\d一二三四五六七八九十两]{0,4}?([一二三四五六七八九十两\d]+)\s*次/;
const EVENINGS = /([一二三四五六七八九十两\d]+)\s*个?(?:晚上|次|天)/;

const INJURY = /膝|踝|腰|肩|颈|伤|疼|痛|不适|手术|复发/;
const SPECIAL_STATE = /备孕|怀孕|孕期|哺乳|孕中/;

export function buildEnvelope(facts, { now = new Date(), lastCheckin = null, doneStreak = 0 } = {}) {
  const value = (domain, key) => facts.find((f) => f.domain === domain && f.key === key)?.value ?? '';

  const routine = value('exercise', 'routine');
  const recentLoad = value('exercise', 'recent_load');
  const injury = value('health', 'injury_or_limit');
  const freeTime = value('basics', 'weekly_free_time');
  const goal = value('goals', 'primary');

  const baselineKm = extractWeeklyKm(routine) ?? extractWeeklyKm(recentLoad) ?? 0;
  const injuryLimited = INJURY.test(injury);
  // 备孕/孕期/哺乳：强度与时长都要更保守，且不该由我们替用户判断
  const specialState = SPECIAL_STATE.test(injury);
  let sessions = clamp(extractSessions(freeTime) ?? (baselineKm > 0 ? 3 : 2), 1, 4);

  // 上周做完了没有，决定这周该加量、持平还是减量
  const adjust = checkinAdjust(lastCheckin, baselineKm > 0);
  const baseCap = baselineKm > 0 ? baselineKm : 10;
  const weeklyCapKm = round1(baseCap * adjust.factor);
  let minutesPerSession = clamp(Math.round((weeklyCapKm / sessions) * 7), 15, 60);

  // 连续完成才进阶：先把时长加满，加不动了再增加次数
  const capMinutes = specialState ? 30 : injuryLimited ? 45 : 60;
  const progress = advance({ doneStreak, minutesPerSession, capMinutes, sessions });

  if (progress.kind === 'minutes') minutesPerSession = progress.minutes;
  if (progress.kind === 'sessions') sessions = progress.sessions;

  return {
    baselineKm,
    weeklyCapKm,
    sessions,
    minutesPerSession,
    injuryLimited,
    injuryNote: injury,
    specialState,
    lastCheckin,
    doneStreak,
    adjust,
    progress,
    goal,
    rationale: specialState
      ? '有备孕/孕期相关的限制，本周按最保守的强度排，具体强度请先和医生确认。'
      : `${baselineKm > 0 ? `你目前每周约 ${baselineKm} 公里。` : '你还没有稳定的跑量记录。'}${adjust.note}${progress.note}本周上限 ${weeklyCapKm} 公里。`,
    computedAt: now.toISOString(),
  };
}

/**
 * 连续完成 2 周及以上才进阶；否则维持原样（退阶交给 checkinAdjust）。
 * 时长没到上限就加时长，到了就加次数——散步这种被限制强度的项目，
 * 唯一能进阶的维度是"多去几次"。
 */
export function advance({ doneStreak = 0, minutesPerSession, capMinutes, sessions }) {
  if (doneStreak < 2) return { kind: 'none', note: '' };

  if (minutesPerSession < capMinutes) {
    const minutes = Math.min(capMinutes, minutesPerSession + 5);
    return {
      kind: 'minutes',
      minutes,
      note: `连续 ${doneStreak} 周都完成了，这次加到 ${minutes} 分钟。`,
    };
  }

  if (sessions < 4) {
    const next = sessions + 1;
    return {
      kind: 'sessions',
      sessions: next,
      note: `连续 ${doneStreak} 周都完成了，时长已经到上限，这周加到 ${next} 次。`,
    };
  }

  return { kind: 'none', note: `连续 ${doneStreak} 周都完成了，保持这个量。` };
}

/**
 * 上周回访结果 → 本周的量怎么调。
 * done：正常加量（10%）；partial：持平不加；none：减到 0.9 倍并换更轻的形式。
 */
export function checkinAdjust(lastCheckin, hasBaseline = false) {
  if (lastCheckin === 'done') {
    return { factor: 1.1, level: 'up', note: '上周的都完成了，这周按 10% 正常加量。' };
  }
  if (lastCheckin === 'partial') {
    return { factor: 1, level: 'hold', note: '上周只完成了一部分，这周先不加量。' };
  }
  if (lastCheckin === 'none') {
    return { factor: 0.9, level: 'down', note: '上周没做成，这周先把量降下来，换更轻的形式。' };
  }
  // 没有历史回访：有跑量基础的按常规加量，纯新手就按 10 公里的起点
  return hasBaseline
    ? { factor: 1.1, level: 'start', note: '' }
    : { factor: 1, level: 'start', note: '' };
}

export function extractWeeklyKm(text) {
  if (!text) return null;
  const km = text.match(KM);
  if (!km) return null;

  const perSession = toNumber(km[1]);
  if (!Number.isFinite(perSession) || perSession <= 0) return null;

  const times = text.match(TIMES_PER_WEEK);
  const perWeekFactor = times ? toNumber(times[1]) : 1;
  // 只说了"一次 20 公里"这种，按每周 1 次保守算
  return round1(perSession * Math.min(perWeekFactor, 7));
}

export function extractSessions(text) {
  if (!text) return null;
  const match = text.match(EVENINGS);
  if (!match) return null;
  const value = toNumber(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** 支持"三 / 两 / 3"这类混写；认不出来返回 NaN。 */
export function toNumber(token) {
  const text = String(token ?? '').trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);

  const digits = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (text === '十') return 10;
  if (text.startsWith('十')) return 10 + (digits[text[1]] ?? 0);
  if (text.endsWith('十')) return (digits[text[0]] ?? 0) * 10;
  if (text.length === 2 && text[1] === '十') return (digits[text[0]] ?? 0) * 10;

  return digits[text] ?? Number.NaN;
}

/** 生成计划骨架：数字与强度在这里定死，措辞留给模型。 */
export function buildSlots(envelope, { variant = 0, exclude = [], when = '周六', lighter = false } = {}) {
  const { injuryLimited, minutesPerSession, weeklyCapKm, sessions, specialState, adjust } = envelope;

  // 变体：约束不变，只换项目——"换一个"才真的换一个
  const allActivities = specialState
    ? ['散步', '快走', '室内拉伸 + 靠墙静蹲']
    : injuryLimited
      ? ['低冲击有氧', '快走', '游泳或水中走']
      : envelope.baselineKm > 0
        ? ['慢跑', '常规跑', '变速跑']
        : ['快走 + 慢跑交替', '慢跑', '走跑结合'];

  // 用户说过"不喜欢这个项目"的，先排除；全被排掉就退回原列表
  const allowed = allActivities.filter((activity) => !exclude.includes(activity));
  const activities = allowed.length ? allowed : allActivities;

  const index = Math.abs(Number(variant) || 0) % activities.length;
  const eased = lighter || adjust?.level === 'down';
  const title = eased ? `${activities[index]}（轻松版）` : activities[index];

  const baseMinutes = specialState
    ? clamp(minutesPerSession, 15, 30)
    : injuryLimited
      ? clamp(minutesPerSession, 15, 45)
      : minutesPerSession;

  // "太累"这种反馈：量再降 10%，但保底 15 分钟
  const minutes = lighter ? clamp(Math.round(baseMinutes * 0.9), 15, 60) : baseMinutes;

  const intensity = specialState
    ? '能正常说话，不喘'
    : injuryLimited
      ? '能正常说话，不喘到说不出整句'
      : envelope.baselineKm > 0
        ? '能说话但略喘'
        : '以走为主，能完整聊天';

  const why = specialState
    ? '有备孕/孕期相关的限制，先按最保守的强度来，走够时间就停。'
    : injuryLimited
      ? `你有「${envelope.injuryNote}」的记录，这次用${activities[index]}代替跑跳。`
      : `本周总量控制在 ${weeklyCapKm} 公里以内，这次占 ${minutes} 分钟。`;

  const alternative = specialState
    ? '任何不适就停；强度请先和医生确认。'
    : injuryLimited
      ? '关节有不适就改成 15 分钟拉伸，不要硬撑。'
      : '下雨或太累：换成室内快走 20 分钟，效果接近。';

  const main = { id: 'main', title, when, minutes, intensity, why, alternative, variant: index };

  const support = specialState
    ? {
        id: 'support',
        title: '轻活动',
        when: '周日',
        minutes: 15,
        intensity: '轻，微出汗',
        why: '恢复性的一次，只求放松，不追求量。',
        alternative: '累就直接休息，不用补。',
      }
    : {
        id: 'support',
        title: '轻活动',
        when: '周日',
        minutes: 20,
        intensity: '轻松，微出汗即可',
        why: `一周 ${sessions} 次里，这次是恢复性的，不追求量。`,
        alternative: '如果周六跑完明显酸痛，这次改成散步或直接休息。',
      };

  const stretch = {
    id: 'stretch',
    title: '拉伸与放松',
    when: '每天睡前',
    minutes: 10,
    intensity: '轻',
    why: '固定一个低门槛动作，比"想起来才做"更容易坚持。',
    alternative: '时间不够就只做小腿和髋部两个动作。',
  };

  return [main, support, stretch];
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

/** 校验模型改写后的卡片：数字必须对得上，项目不能换，字段不能缺。 */
export function validateSlots(slots, skeleton, envelope = null) {
  if (!Array.isArray(slots) || slots.length !== skeleton.length) return null;

  const byId = new Map(slots.map((slot) => [slot?.id, slot]));
  const result = [];

  for (const base of skeleton) {
    const draft = byId.get(base.id);
    if (!draft) return null;

    const why = String(draft.why ?? '').trim();
    if (why.length < 8 || why.length > 120) return null;
    if (!whyIsConsistent(why, base, envelope)) return null;

    result.push({
      ...base,
      // 数字与强度一律取骨架，模型只能改写 why / alternative
      why,
      alternative: String(draft.alternative ?? base.alternative).trim().slice(0, 120) || base.alternative,
    });
  }

  return result;
}

const PRIMARY_ACTIVITIES = ['跑', '走', '散步', '拉伸', '伸展', '游泳', '骑', '单车', '瑜伽'];

/**
 * 拦两类错误：
 * 1. 编造数字：出现的公里/次/分钟必须等于规则层算出来的值
 * 2. 跑题：卡片是"快走+慢跑"，就得提走或跑——不能整段都在说骑车
 */
function whyIsConsistent(why, slot, envelope) {
  const pattern = /(\d+(?:\.\d+)?)\s*(公里|千米|km|分钟|次)/gi;
  let match;

  while ((match = pattern.exec(why)) !== null) {
    const value = Number(match[1]);
    const unit = match[2].toLowerCase();

    if (unit === '分钟') {
      if (value !== slot.minutes) return false;
      continue;
    }

    // 没有 envelope 时（单元测试），只允许复述卡片自己的分钟数
    if (!envelope) return false;

    if ((unit === '公里' || unit === '千米' || unit === 'km') && value === envelope.weeklyCapKm) continue;
    if (unit === '次' && value === envelope.sessions) continue;

    return false;
  }

  // 正向要求：卡片标题里的项目，why 里必须提到一个
  const primary = PRIMARY_ACTIVITIES.filter((word) => slot.title.includes(word));
  if (primary.length && !primary.some((word) => why.includes(word))) return false;

  return true;
}
