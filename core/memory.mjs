// 记忆合并：把抽取出的候选事实写进档案，并处理"和已知信息冲突"。
// 规则刻意保守：低置信度只进 staging 等用户确认，绝不静默覆盖已有认知。
// 所有读写都按 user_id 隔离——合并规则（同 domain+key 只能有一条 active）必须限定在单个用户内，
// 否则 A 的过敏信息会把 B 的顶掉。

const AUTO_ACTIVATE = 0.75; // 达到这个置信度才自动生效
const OVERRIDE = 0.8; // 冲突时，新事实至少要这么确信才允许顶掉旧的

// 这些字段天然是多值的（过敏可以有好几样），不能按"一个 key 一个值"处理
const LIST_KEYS = new Set([
  'diet.allergies',
  'diet.dislikes',
  'diet.preferences',
  'exercise.preferred_type',
  'social.travel_preference',
]);

import { DOMAIN_LABELS, DOMAINS, STANDARD_KEYS } from './extract.mjs';

export const KEY_LABELS = {
  'basics.sleep_schedule': '作息',
  'basics.work_schedule': '工作节奏',
  'basics.weekly_free_time': '每周可支配时间',
  'basics.city': '所在城市',
  'basics.living_situation': '居住情况',
  'health.injury_or_limit': '伤病与限制',
  'health.sleep_quality': '睡眠质量',
  'health.chronic_issue': '长期健康问题',
  'health.body_metrics': '身高体重',
  'diet.allergies': '过敏/忌口',
  'diet.dislikes': '不吃的',
  'diet.preferences': '口味偏好',
  'diet.diet_goal': '饮食目标',
  'diet.cooking_habit': '做饭习惯',
  'diet.eating_out_frequency': '外食频率',
  'exercise.routine': '运动习惯',
  'exercise.level': '运动水平',
  'exercise.preferred_type': '喜欢的运动',
  'exercise.recent_load': '近期运动量',
  'money.weekly_budget': '预算',
  'money.spending_style': '消费风格',
  'money.big_purchase_attitude': '大额消费态度',
  'social.travel_preference': '出行偏好',
  'social.companionship': '同行偏好',
  'social.weekend_style': '周末偏好',
  'goals.primary': '主要目标',
  'goals.secondary': '次要目标',
  'goals.motivation': '想改善的动机',
};

// 达到这些字段就算"能开口给建议"的最小档案
export const REQUIRED_FACTS = [
  { domain: 'diet', key: 'allergies', label: '过敏/忌口' },
  { domain: 'health', key: 'injury_or_limit', label: '伤病与限制' },
  { domain: 'goals', key: 'primary', label: '主要目标' },
  { domain: 'basics', key: 'weekly_free_time', label: '每周可支配时间' },
  { domain: 'money', key: 'weekly_budget', label: '预算' },
  { domain: 'exercise', key: 'routine', label: '运动习惯' },
];

export function labelOf(domain, key) {
  return KEY_LABELS[`${domain}.${key}`] ?? key;
}

/** 合并一批候选事实，返回这次发生了什么（UI 用它提示"我记下了 X 条"）。 */
export function mergeFacts(store, userId, facts, { now = new Date().toISOString() } = {}) {
  const summary = { added: [], staged: [], superseded: [], reinforced: [], merged: [] };

  for (const fact of facts) {
    const existing = store.get(
      `select * from profile_facts
        where user_id = ? and domain = ? and key = ? and status = 'active'
        order by id desc limit 1`,
      [userId, fact.domain, fact.key],
    );

    if (!existing) {
      const status = fact.confidence >= AUTO_ACTIVATE ? 'active' : 'staging';

      // 同一条信息已经在待确认里了，就别重复堆一条
      if (status === 'staging') {
        const pending = store.get(
          `select id from profile_facts
            where user_id = ? and domain = ? and key = ? and value = ? and status = 'staging'`,
          [userId, fact.domain, fact.key, fact.value],
        );
        if (pending) {
          store.run('update profile_facts set updated_at = ?, confidence = max(confidence, ?) where id = ?', [
            now,
            fact.confidence,
            pending.id,
          ]);
          summary.reinforced.push(pending.id);
          continue;
        }
      }

      const id = insert(store, userId, { ...fact, status, now });
      (status === 'active' ? summary.added : summary.staged).push(id);
      continue;
    }

    // 多值字段：合并而不是判冲突（"不能吃辣" + "花生过敏" 是两条，不互斥）
    if (LIST_KEYS.has(`${fact.domain}.${fact.key}`)) {
      const merged = mergeListValues(existing.value, fact.value);
      if (merged === existing.value) {
        store.run('update profile_facts set updated_at = ?, confidence = max(confidence, ?) where id = ?', [
          now,
          fact.confidence,
          existing.id,
        ]);
        summary.reinforced.push(existing.id);
      } else {
        store.run('update profile_facts set value = ?, confidence = max(confidence, ?), updated_at = ? where id = ?', [
          merged,
          fact.confidence,
          now,
          existing.id,
        ]);
        // 这条值已经并入正式档案，之前挂着等确认的同字段副本就不必再问了
        store.run(
          `update profile_facts set status = 'rejected', updated_at = ?
            where user_id = ? and domain = ? and key = ? and status = 'staging'`,
          [now, userId, fact.domain, fact.key],
        );
        summary.merged.push(existing.id);
      }
      continue;
    }

    if (sameValue(existing.value, fact.value)) {
      store.run('update profile_facts set updated_at = ?, confidence = max(confidence, ?) where id = ?', [
        now,
        fact.confidence,
        existing.id,
      ]);
      summary.reinforced.push(existing.id);
      continue;
    }

    if (fact.confidence >= OVERRIDE && fact.confidence > existing.confidence) {
      store.run("update profile_facts set status = 'superseded', valid_to = ?, updated_at = ? where id = ?", [
        now,
        now,
        existing.id,
      ]);
      const id = insert(store, userId, { ...fact, status: 'active', now, supersedesId: existing.id });
      summary.superseded.push({ oldId: existing.id, newId: id });
      continue;
    }

    const id = insert(store, userId, {
      ...fact,
      status: 'staging',
      now,
      supersedesId: existing.id,
      note: `与已有记录冲突：「${existing.value}」`,
    });
    summary.staged.push(id);
  }

  store.save();
  return summary;
}

function insert(store, userId, { domain, key, value, confidence, evidence, source = 'chat', status, now, supersedesId = null, note = null }) {
  return Number(
    store.run(
      `insert into profile_facts(user_id, domain, key, value, confidence, source, evidence, status, valid_from, updated_at, supersedes_id, note)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, domain, key, value, confidence, source, evidence ?? null, status, now, now, supersedesId, note],
    ).lastInsertRowid,
  );
}

function sameValue(a, b) {
  return String(a).replace(/\s+/g, '').toLowerCase() === String(b).replace(/\s+/g, '').toLowerCase();
}

/** 把 "不能吃辣" + "花生过敏" 合成 "不能吃辣、花生过敏"；同一主题则覆盖。 */
function mergeListValues(current, incoming) {
  const split = (text) =>
    String(text)
      .split(/[、,，;；/]+/)
      .map((item) => item.trim())
      .filter(Boolean);

  const items = split(current);

  for (const item of split(incoming)) {
    const sameTopic = items.findIndex((old) => sharesTopic(old, item));
    if (sameTopic >= 0) items[sameTopic] = item; // "不能吃辣" → "能吃一点辣了" 是更新，不是新增
    else if (!items.some((old) => old.includes(item) || item.includes(old))) items.push(item);
  }

  return items.join('、');
}

/** 去掉否定词后比较是否在说同一件事（共享 2 字片段即可）。 */
function sharesTopic(a, b) {
  const core = (text) => String(text).replace(/[不没无]/g, '');
  const left = core(a);
  const right = core(b);
  const size = Math.min(left.length, right.length);
  for (let i = 0; i + 1 < size; i += 1) {
    if (right.includes(left.slice(i, i + 2))) return true;
  }
  return false;
}

/** 用户确认一条待定事实：它成为 active，同字段的旧值退位。 */
export function confirmFact(store, userId, id) {
  const fact = store.get('select * from profile_facts where id = ? and user_id = ?', [id, userId]);
  if (!fact) return null;

  const now = new Date().toISOString();
  store.run(
    `update profile_facts set status = 'superseded', valid_to = ?, updated_at = ?
      where user_id = ? and domain = ? and key = ? and status = 'active' and id != ?`,
    [now, now, userId, fact.domain, fact.key, id],
  );
  store.run("update profile_facts set status = 'active', valid_from = ?, updated_at = ?, note = null where id = ?", [
    now,
    now,
    id,
  ]);
  store.save();
  return store.get('select * from profile_facts where id = ?', [id]);
}

export function rejectFact(store, userId, id) {
  const fact = store.get('select id from profile_facts where id = ? and user_id = ?', [id, userId]);
  if (!fact) return false;
  store.run("update profile_facts set status = 'rejected', updated_at = ? where id = ?", [
    new Date().toISOString(),
    id,
  ]);
  store.save();
  return true;
}

/**
 * 手工写入一条事实（档案面板里「补全」用）。
 * 手工值直接生效、置信度 1、来源标 manual——硬约束这类东西，表单比抽取准。
 */
export function setManualFact(store, userId, { domain, key, value }) {
  const d = String(domain ?? '').trim().toLowerCase();
  const k = String(key ?? '').trim().toLowerCase();
  const v = String(value ?? '').trim();

  if (!DOMAINS.includes(d)) throw Object.assign(new Error('未知的域'), { status: 400 });
  if (!(STANDARD_KEYS[d] ?? []).includes(k)) throw Object.assign(new Error('未知的字段'), { status: 400 });
  if (!v) throw Object.assign(new Error('内容不能为空'), { status: 400 });
  if (v.length > 120) throw Object.assign(new Error('内容太长（上限 120 字）'), { status: 400 });

  const now = new Date().toISOString();
  const existing = store.get(
    "select * from profile_facts where user_id = ? and domain = ? and key = ? and status = 'active' order by id desc limit 1",
    [userId, d, k],
  );

  if (existing) {
    store.run(
      "update profile_facts set value = ?, confidence = 1, source = 'manual', evidence = NULL, updated_at = ? where id = ?",
      [v, now, existing.id],
    );
    store.save();
    return store.get('select * from profile_facts where id = ?', [existing.id]);
  }

  const id = store.run(
    `insert into profile_facts(user_id, domain, key, value, confidence, source, evidence, status, valid_from, updated_at)
     values (?, ?, ?, ?, 1, 'manual', NULL, 'active', ?, ?)`,
    [userId, d, k, v, now, now],
  ).lastInsertRowid;

  store.save();
  return store.get('select * from profile_facts where id = ?', [id]);
}

export function updateFact(store, userId, id, { value, confidence }) {  const fact = store.get('select * from profile_facts where id = ? and user_id = ?', [id, userId]);
  if (!fact) return null;

  const nextValue = value === undefined ? fact.value : String(value).trim();
  if (!nextValue) throw Object.assign(new Error('value 不能为空'), { status: 400 });

  const nextConfidence =
    confidence === undefined ? fact.confidence : Math.min(1, Math.max(0.1, Number(confidence) || fact.confidence));

  store.run('update profile_facts set value = ?, confidence = ?, source = ?, updated_at = ? where id = ?', [
    nextValue,
    nextConfidence,
    'manual',
    new Date().toISOString(),
    id,
  ]);
  store.save();
  return store.get('select * from profile_facts where id = ?', [id]);
}

export function deleteFact(store, userId, id) {
  const fact = store.get('select id from profile_facts where id = ? and user_id = ?', [id, userId]);
  if (!fact) return false;
  store.run('delete from profile_facts where id = ?', [id]);
  store.save();
  return true;
}

/** 套餐：给 UI 一次拿全（活跃事实 + 待确认 + 完成度）。 */
export function snapshot(store, userId) {
  const select = `select id, domain, key, value, confidence, source, evidence, status, note, valid_from, updated_at
                    from profile_facts`;
  const facts = store.all(`${select} where user_id = ? and status = 'active' order by domain, key`, [userId]);
  const pending = store.all(`${select} where user_id = ? and status = 'staging' order by id desc`, [userId]);

  const ranked = facts.map((f) => ({ ...f, label: labelOf(f.domain, f.key), domainLabel: DOMAIN_LABELS[f.domain] ?? f.domain }));
  const pendingRanked = pending.map((f) => ({
    ...f,
    label: labelOf(f.domain, f.key),
    domainLabel: DOMAIN_LABELS[f.domain] ?? f.domain,
  }));

  return {
    facts: ranked,
    pending: pendingRanked,
    completeness: completenessOf(ranked),
  };
}

export function completenessOf(facts) {
  const has = new Set(facts.map((f) => `${f.domain}.${f.key}`));
  const items = REQUIRED_FACTS.map((item) => ({
    ...item,
    done: has.has(`${item.domain}.${item.key}`),
  }));
  const covered = items.filter((i) => i.done).length;
  return { covered, total: items.length, items, ready: covered === items.length };
}

/** 抽取时用于提示模型"已知什么"，只取最近更新的若干条。 */
export function activeFactsForPrompt(store, userId, limit = 30) {
  return store.all(
    `select domain, key, value from profile_facts
      where user_id = ? and status = 'active'
      order by updated_at desc limit ?`,
    [userId, limit],
  );
}
