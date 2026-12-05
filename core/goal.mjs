// 目标追踪：每月问一次方向，不追具体数字。
// 只存 down / same / up / skip —— 数字会诱发每天称，方向就够判断计划有没有用。
const CHANGES = new Set(['down', 'same', 'up', 'skip']);
const LABELS = { down: '降了', same: '没变', up: '涨了', skip: '不想称' };

export function recordWeighIn(store, userId, change, now = new Date()) {
  const key = String(change ?? '').trim();
  if (!CHANGES.has(key)) throw Object.assign(new Error('未知的变化'), { status: 400 });

  store.run('insert into weigh_ins(user_id, change, created_at) values (?, ?, ?)', [
    userId,
    key,
    now.toISOString(),
  ]);
  store.save();
  return latestWeighIn(store, userId);
}

export function latestWeighIn(store, userId) {
  const row = store.get('select change, created_at from weigh_ins where user_id = ? order by id desc limit 1', [
    userId,
  ]);
  if (!row) return null;
  return { change: row.change, label: LABELS[row.change] ?? row.change, at: row.created_at };
}

export function listWeighIns(store, userId, limit = 12) {
  return store
    .all('select change, created_at from weigh_ins where user_id = ? order by id desc limit ?', [userId, limit])
    .map((row) => ({ change: row.change, label: LABELS[row.change] ?? row.change, at: row.created_at }));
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
