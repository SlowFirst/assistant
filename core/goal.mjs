// 目标追踪：每月问一次。
// 可以只选方向（低摩擦），也可以直接填体重——有数字时方向由上次的数字自动判断。
const CHANGES = new Set(['down', 'same', 'up', 'skip']);
const LABELS = { down: '降了', same: '没变', up: '涨了', skip: '不想称' };

/** 变化小于 0.3 公斤算没变，避免体重每天波动造成误判。 */
const NEUTRAL_KG = 0.3;

/**
 * 记录一次。参数可以是：
 *   recordWeighIn(store, userId, 'down')                 // 只选方向
 *   recordWeighIn(store, userId, { weight: 62.4 })        // 只填数字
 *   recordWeighIn(store, userId, { change: 'same', weight: 62.4 })
 */
export function recordWeighIn(store, userId, input, now = new Date()) {
  const parsed = typeof input === 'string' ? { change: input } : { ...(input ?? {}) };

  const weight = parseWeight(parsed.weight);
  const previous = latestWeight(store, userId);

  let change = String(parsed.change ?? '').trim();

  if (!change && weight != null) {
    // 没有上次数字就无从比较，按"没变"落库，但数字要留下
    change = previous == null ? 'same' : directionOf(previous, weight);
  }

  if (!CHANGES.has(change)) {
    throw Object.assign(new Error('请选择变化方向，或者填一个体重'), { status: 400 });
  }

  store.run('insert into weigh_ins(user_id, change, weight_kg, created_at) values (?, ?, ?, ?)', [
    userId,
    change,
    weight,
    now.toISOString(),
  ]);
  store.save();
  return latestWeighIn(store, userId);
}

/** 20–300 公斤之外的输入按无效处理（大概率是填了"斤"或者手误）。 */
export function parseWeight(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) throw Object.assign(new Error('体重必须是数字'), { status: 400 });
  if (number < 20 || number > 300) {
    throw Object.assign(new Error('体重请用公斤填写（20–300）'), { status: 400 });
  }
  return Math.round(number * 10) / 10;
}

/** 和上次比，往哪边走了。 */
export function directionOf(previousKg, nextKg) {
  const diff = nextKg - previousKg;
  if (diff <= -NEUTRAL_KG) return 'down';
  if (diff >= NEUTRAL_KG) return 'up';
  return 'same';
}

export function latestWeighIn(store, userId) {
  const row = store.get(
    'select change, weight_kg, created_at from weigh_ins where user_id = ? order by id desc limit 1',
    [userId],
  );
  if (!row) return null;
  return {
    change: row.change,
    label: LABELS[row.change] ?? row.change,
    weightKg: row.weight_kg ?? null,
    at: row.created_at,
  };
}

/** 最近一次有数字的体重，用来判断方向。 */
export function latestWeight(store, userId) {
  const row = store.get(
    'select weight_kg from weigh_ins where user_id = ? and weight_kg is not null order by id desc limit 1',
    [userId],
  );
  return row ? Number(row.weight_kg) : null;
}

export function listWeighIns(store, userId, limit = 12) {
  return store
    .all('select change, weight_kg, created_at from weigh_ins where user_id = ? order by id desc limit ?', [
      userId,
      limit,
    ])
    .map((row) => ({
      change: row.change,
      label: LABELS[row.change] ?? row.change,
      weightKg: row.weight_kg ?? null,
      at: row.created_at,
    }));
}

/** 超过 30 天没记录就该问了。 */
export function weighInDue(store, userId, now = new Date()) {
  const latest = latestWeighIn(store, userId);
  if (!latest) return true;
  const days = (now.getTime() - new Date(latest.at).getTime()) / 86400000;
  return days >= 30;
}

/**
 * 把体重变化和这一周的执行情况放在一起看。
 * 没有回访或没有记录就返回 null，不硬凑结论。
 */
export function weighInVerdict(store, userId, { checkin = null, weeks = 0 } = {}) {
  const latest = latestWeighIn(store, userId);
  if (!latest || !checkin) return null;

  if (latest.change === 'down') {
    return { tone: 'good', text: `体重在降，这周也完成了计划——保持现在的量就行。` };
  }
  if (latest.change === 'same') {
    return {
      tone: 'neutral',
      text: weeks >= 2
        ? '体重没变，但你连着几周都完成了——先别加量，把饮食里的含糖饮料去掉更直接。'
        : '体重没变。计划刚起步，先看两周完成情况。',
    };
  }
  if (latest.change === 'up') {
    return { tone: 'warn', text: '体重涨了。先别急着加运动量，看看是不是吃多了或睡不够。' };
  }
  return null;
}

export { LABELS as WEIGH_IN_LABELS };
