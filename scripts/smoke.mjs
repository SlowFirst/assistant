// 冒烟测试：用 mock provider + 确定性抽取器，把整条链路跑一遍。
// 覆盖：流式对话 → 落库 → 抽取 → 档案合并（自动生效/待确认/冲突替代）→ 确认/编辑/删除 → 重启后仍在。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startServer } from '../server/index.mjs';
import { createMockProvider } from '../core/llm/mock.mjs';
import { openStore } from '../db/index.mjs';
import { hashToken } from '../core/auth.mjs';
import { buildEnvelope, buildSlots, validateSlots, advance } from '../core/advice/rules.mjs';
import { generateRunAdvice } from '../core/advice/run.mjs';
import { toCsv } from '../core/advice/store.mjs';
import { buildWeeklyReview } from '../core/advice/review.mjs';
import { applyAdjustment } from '../core/advice/adjust.mjs';
import { recordWeighIn, latestWeighIn, weighInDue, weighInVerdict } from '../core/goal.mjs';
import { wasSent } from '../core/notify/index.mjs';
import { dueAt, isDue, nextRunAt, parseSchedule } from '../core/advice/schedule.mjs';
import { buildMealEnvelope, pickMeals, isSafe, parseBudget, validateMealSlots } from '../core/advice/meal-rules.mjs';
import net from 'node:net';
import { sendMail } from '../core/notify/smtp.mjs';
import { notifyConfig, adviceMessage, checkinMessage, markSent, describeNotify } from '../core/notify/index.mjs';
import { withTimeout } from '../core/util/timeout.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dbFile = path.join(HERE, '..', 'data', `smoke-${Date.now()}.db`);

const TOKEN = 'smoke-token-primary';
const TOKEN_OTHER = 'smoke-token-other';
const authHeader = { authorization: `Bearer ${TOKEN}` };

let passed = 0;
const step = (name) => {
  passed += 1;
  console.log(`  ✓ ${name}`);
};

// 确定性抽取器：避免测试依赖真实模型
const extractor = async ({ userText }) => {
  if (userText.includes('目标改成增肌')) {
    return [{ domain: 'goals', key: 'primary', value: '增肌', confidence: 0.9, evidence: '目标改成增肌' }];
  }
  if (userText.includes('减五公斤')) {
    return [{ domain: 'goals', key: 'primary', value: '减五公斤', confidence: 0.9, evidence: '想减五公斤' }];
  }
  if (userText.includes('能吃一点辣')) {
    return [{ domain: 'diet', key: 'allergies', value: '能吃一点辣了', confidence: 0.9, evidence: '我现在能吃一点辣' }];
  }
  if (userText.includes('辣')) {
    return [
      { domain: 'diet', key: 'allergies', value: '完全不能吃辣', confidence: 0.95, evidence: '我不能吃辣' },
      { domain: 'money', key: 'weekly_budget', value: '每周 500 元', confidence: 0.6, evidence: '预算每周 500' },
    ];
  }
  return [];
};

async function main() {
  // 迁移会插入 1 号占位用户；先给它设置一个已知令牌，测试才能过鉴权
  const seed = await openStore(dbFile);
  seed.run('update users set token_hash = ? where id = 1', [hashToken(TOKEN)]);
  seed.save();
  seed.close();

  const { server, store, url } = await startServer({
    port: 0,
    provider: createMockProvider({ delayMs: 0 }),
    dbFile,
    extractor,
  });

  // 第二个用户，用来验证隔离
  store.run('insert into users(name, token_hash, created_at) values (?, ?, ?)', [
    '另一个人',
    hashToken(TOKEN_OTHER),
    new Date().toISOString(),
  ]);
  store.save();

  let conversationId;

  try {
    console.log('冒烟测试：');

    const health = await get(`${url}/api/health`);
    assert.equal(health.ok, true);
    assert.equal(health.llm.provider, 'mock');
    assert.equal(health.auth.configured, true);
    step('健康检查');

    // --- 鉴权 ---
    const anonymous = await fetch(`${url}/api/conversations`);
    assert.equal(anonymous.status, 401, '未带令牌应当 401');
    step('未登录被拒绝');

    const badLogin = await fetch(`${url}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token' }),
    });
    assert.equal(badLogin.status, 401, '错误令牌应当 401');

    const goodLogin = await fetch(`${url}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN }),
    });
    assert.equal(goodLogin.status, 200);
    assert.match(goodLogin.headers.get('set-cookie') ?? '', /assistant_token=/, '登录成功应当下发 cookie');
    step('令牌登录');

    const created = await post(`${url}/api/conversations`, {});
    conversationId = created.conversation.id;
    assert.ok(conversationId > 0);
    step('新建会话');

    // --- 对话 + 抽取 ---
    const first = await chat(`${url}/api/conversations/${conversationId}/chat`, '我不能吃辣，预算每周 500');
    const text = first.events.filter((e) => e.event === 'delta').map((e) => e.data.text).join('');
    assert.ok(text.length > 10, '应当收到流式增量');
    assert.ok(first.events.some((e) => e.event === 'done'), '应当收到 done');
    step(`流式对话（${first.events.length} 个事件）`);

    const factsEvent = first.events.find((e) => e.event === 'facts');
    assert.ok(factsEvent, '应当收到 facts 事件');
    assert.equal(factsEvent.data.summary.added, 1, '高置信度事实应当自动生效');
    assert.equal(factsEvent.data.summary.staged, 1, '低置信度事实应当进待确认');
    step('抽取结果按置信度分流');

    const { messages } = await get(`${url}/api/conversations/${conversationId}/messages`);
    assert.equal(messages.length, 2);
    assert.equal(messages[1].content, text);
    step('消息落库');

    // --- 档案读回 ---
    let profile = await get(`${url}/api/profile`);
    assert.equal(profile.facts.length, 1);
    assert.equal(profile.facts[0].key, 'allergies');
    assert.equal(profile.facts[0].value, '完全不能吃辣');
    assert.equal(profile.pending.length, 1);
    assert.equal(profile.pending[0].key, 'weekly_budget');
    assert.equal(profile.completeness.total, 6);
    assert.equal(profile.completeness.covered, 1, '只有 allergies 命中关键字段');
    step(`档案读回（完成度 ${profile.completeness.covered}/${profile.completeness.total}）`);

    // --- 确认待定项 ---
    const confirmed = await post(`${url}/api/profile/facts/${profile.pending[0].id}/confirm`, {});
    assert.equal(confirmed.profile.facts.length, 2);
    assert.equal(confirmed.profile.pending.length, 0);
    assert.equal(confirmed.profile.completeness.covered, 2, '预算也算关键字段');
    step('确认待定事实');

    // --- 编辑 ---
    const allergyFact = confirmed.profile.facts.find((f) => f.key === 'allergies');
    const edited = await patch(`${url}/api/profile/facts/${allergyFact.id}`, {
      value: '完全不能吃辣（含花椒）',
      confidence: 0.8,
    });
    assert.equal(edited.fact.value, '完全不能吃辣（含花椒）');
    assert.equal(edited.fact.source, 'manual');
    step('手动编辑事实');

    // --- 多值字段：同主题的新说法应覆盖旧值，而不是叠加 ---
    const second = await chat(`${url}/api/conversations/${conversationId}/chat`, '其实我现在能吃一点辣了');
    const secondFacts = second.events.find((e) => e.event === 'facts');
    assert.ok(secondFacts, '第二次对话也应当抽取');
    assert.equal(secondFacts.data.summary.merged, 1, '过敏是列表字段，应当走合并/覆盖');

    profile = await get(`${url}/api/profile`);
    let current = profile.facts.find((f) => f.key === 'allergies');
    assert.equal(current.value, '能吃一点辣了', '同主题应当覆盖');
    step('多值字段同主题覆盖');

    // --- 冲突替代：单值字段，新值置信度更高时顶掉旧值 ---
    const third = await chat(`${url}/api/conversations/${conversationId}/chat`, '我想减五公斤');
    const thirdFacts = third.events.find((e) => e.event === 'facts');
    assert.equal(thirdFacts.data.summary.added, 1, '新字段应当直接生效');

    profile = await get(`${url}/api/profile`);
    const goal = profile.facts.find((f) => f.key === 'primary');
    assert.equal(goal.value, '减五公斤');
    await patch(`${url}/api/profile/facts/${goal.id}`, { confidence: 0.8 });

    const fourth = await chat(`${url}/api/conversations/${conversationId}/chat`, '目标改成增肌');
    const fourthFacts = fourth.events.find((e) => e.event === 'facts');
    assert.equal(fourthFacts.data.summary.superseded, 1, '0.9 > 0.8 应当替代旧目标');

    profile = await get(`${url}/api/profile`);
    assert.equal(profile.facts.find((f) => f.key === 'primary').value, '增肌');
    assert.ok(!profile.facts.some((f) => f.value === '减五公斤'), '旧目标应当退位');
    step('冲突时按置信度替代');

    // --- 删除 ---
    const budget = profile.facts.find((f) => f.key === 'weekly_budget');
    const removed = await del(`${url}/api/profile/facts/${budget.id}`);
    assert.ok(!removed.profile.facts.some((f) => f.key === 'weekly_budget'));
    step('删除事实');

    // --- 会话标题 ---
    const list = await get(`${url}/api/conversations`);
    assert.equal(list.conversations[0].title, '我不能吃辣，预算每周 500');
    step('会话标题自动生成');

    // --- 多用户隔离 ---
    const otherList = await get(`${url}/api/conversations`, TOKEN_OTHER);
    assert.equal(otherList.conversations.length, 0, '另一个用户看不到别人的会话');

    const peek = await fetch(`${url}/api/conversations/${conversationId}/messages`, {
      headers: { authorization: `Bearer ${TOKEN_OTHER}` },
    });
    assert.equal(peek.status, 404, '跨用户读取别人的会话应当 404');

    const otherCreated = await post(`${url}/api/conversations`, {}, TOKEN_OTHER);
    assert.ok(otherCreated.conversation.id > 0);

    const mine = await get(`${url}/api/conversations`);
    assert.ok(
      !mine.conversations.some((c) => c.id === otherCreated.conversation.id),
      '自己的列表里不该出现别人的会话',
    );

    const otherProfile = await get(`${url}/api/profile`, TOKEN_OTHER);
    assert.equal(otherProfile.facts.length, 0, '别人的档案不该被看到');
    step('多用户数据隔离');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
  }

  // --- 重启验证 ---
  const reopened = await openStore(dbFile);
  try {
    assert.equal(reopened.get('select count(*) as n from messages').n, 8, '重启后 4 轮共 8 条消息应当仍在');
    assert.equal(reopened.get('select count(*) as n from profile_facts').n, 3, '档案事实应当仍在（含被替代的历史行，预算已删）');
    const active = reopened.get("select value from profile_facts where status = 'active' and key = 'allergies'");
    assert.equal(active.value, '能吃一点辣了');
    step('重启后消息与档案都在');
  } finally {
    reopened.close();
    fs.rmSync(dbFile, { force: true });
    fs.rmSync(`${dbFile}.tmp`, { force: true });
  }

  // --- 抽取慢不能挡住下一句 ---
  await testExtractionDoesNotBlock();

  // --- 复读守卫（独立实例，用 stub provider）---
  await testRepeatGuard();

  // --- 建议引擎 ---
  testAdviceRules();
  testAdviceSchedule();
  await testAdviceApi();
  await testManualFact();
  testMealRules();
  await testEmailNotify();
  await testChatConcurrency();
  await testAdviceTuning();
  await testWeeklyReview();
  testAdjustment();
  await testProgression();
  await testWeighIn();

  console.log(`\n全部通过（${passed} 项检查）`);
}

/** "换一个"的原因要真的影响下次生成；CSV 里饮食卡不能导出 undefined。 */
async function testAdviceTuning() {
  const db = path.join(HERE, '..', 'data', `smoke-tune-${Date.now()}.db`);

  const store = await openStore(db);
  store.run('update users set token_hash = ? where id = 1', [hashToken(TOKEN)]);
  store.run(
    `insert into profile_facts(user_id, domain, key, value, confidence, source, status, valid_from, updated_at)
     values (1, 'exercise', 'routine', '每周跑 3 次，每次 5 公里', 1, 'manual', 'active', ?, ?)`,
    [new Date().toISOString(), new Date().toISOString()],
  );
  store.save();

  // 第一份：正常（无模型，直接用骨架文案）
  const first = await generateRunAdvice({ store, userId: 1, provider: null });
  assert.equal(first.slots[0].title, '慢跑', '有跑量基础时默认推慢跑');

  // 用户换掉了它，并说"不喜欢这个项目"
  store.run("update advice set status = 'swapped', feedback_note = 'dislike' where id = ?", [first.id]);
  store.save();

  const second = await generateRunAdvice({ store, userId: 1, provider: null, variant: 0 });
  assert.notEqual(second.slots[0].title, '慢跑', '说过不喜欢的项目不该再推');
  assert.match(second.tuning ?? '', /慢跑/, '要在计划里说明为什么调整');

  // "太累" → 时长降一成或标轻松版
  store.run("update advice set feedback_note = 'tired' where id = ?", [first.id]);
  store.save();
  const third = await generateRunAdvice({ store, userId: 1, provider: null, variant: 0 });
  assert.ok(
    third.slots[0].minutes < second.slots[0].minutes || third.slots[0].title.includes('轻松版'),
    '"太累"应当减量',
  );

  // "时间不合适" → 挪到周日
  store.run("update advice set feedback_note = 'time' where id = ?", [first.id]);
  store.save();
  const fourth = await generateRunAdvice({ store, userId: 1, provider: null, variant: 0 });
  assert.equal(fourth.slots[0].when, '周日', '"时间不合适"应当换天');

  // CSV：饮食卡没有 minutes，不能导出 undefinedmin
  store.run(
    `insert into advice(user_id, kind, week_key, generated_at, payload, status)
     values (1, 'meal_day', '2026-11-01', ?, ?, 'shown')`,
    [new Date().toISOString(), JSON.stringify({ title: '今日三餐', slots: [{ title: '牛肉面', cost: 20 }] })],
  );
  store.save();

  const csv = toCsv(store, 1);
  assert.ok(csv.includes('20元'), '饮食卡应当导出价格');
  assert.ok(!csv.includes('undefined'), 'CSV 里不该出现 undefined');

  store.close();
  fs.rmSync(db, { force: true });
  fs.rmSync(`${db}.tmp`, { force: true });

  step('换一个的原因：避开项目 / 减量 / 换天 / CSV 兜底');
}

/** 饮食规则：过敏/备孕硬过滤、预算解析、三餐不重复、数字不可改。 */
function testMealRules() {
  // 明确说"不过敏" → 不能自作聪明过滤花生
  const noAllergy = buildMealEnvelope([{ domain: 'diet', key: 'allergies', value: '爱吃花生，也不过敏' }]);
  assert.equal(noAllergy.allergens.length, 0, '"也不过敏" 时不该过滤任何东西');
  assert.equal(noAllergy.noAllergy, true);

  // 真过敏 → 过滤掉含过敏原的菜
  const allergic = buildMealEnvelope([{ domain: 'diet', key: 'allergies', value: '花生过敏，海鲜过敏' }]);
  assert.deepEqual([...allergic.allergens].sort(), ['海鲜', '花生'].sort());
  assert.equal(isSafe({ tags: ['海鲜'], flags: [] }, allergic), false, '海鲜过敏不该出现海鲜');
  assert.equal(isSafe({ tags: ['蛋'], flags: [] }, allergic), true, '没有蛋过敏就允许蛋');

  // 备孕 → 避开生食
  const pregnant = buildMealEnvelope([{ domain: 'health', key: 'injury_or_limit', value: '正在备孕' }]);
  assert.equal(pregnant.special, true);
  assert.equal(isSafe({ tags: [], flags: ['生食'] }, pregnant), false, '备孕不该出现生食');

  // 预算：有数字才算
  assert.equal(parseBudget('每周 500 元'), 500);
  assert.equal(parseBudget('能不花就不花'), null);

  // 三餐齐全且不重复
  const plan = pickMeals(noAllergy, new Date(2026, 10, 1));
  assert.equal(plan.slots.length, 3, '应当给出早中晚三餐');
  assert.equal(new Set(plan.slots.map((slot) => slot.title)).size, 3, '三餐不该重复');

  // 校验：价格被改 / 菜名被换 都要拒绝
  const good = plan.slots.map((slot) => ({ id: slot.id, why: `${slot.title}蛋白质够，约 ${slot.cost} 元` }));
  assert.ok(validateMealSlots(good, plan.slots), '原文应当通过');

  const badPrice = plan.slots.map((slot) => ({ id: slot.id, why: `${slot.title}不错，约 999 元` }));
  assert.equal(validateMealSlots(badPrice, plan.slots), null, '编造价格应当拒绝');

  const badDish = plan.slots.map((slot) => ({ id: slot.id, why: '换了一道别的菜，约 10 元' }));
  assert.equal(validateMealSlots(badDish, plan.slots), null, '换了菜名应当拒绝');

  step('饮食规则：过敏/备孕过滤 / 预算 / 三餐不重复 / 数字不可改');
}

/** 并发与中断：同一会话只处理一轮；中断不留下"没有回复的提问"。 */
async function testChatConcurrency() {
  const db = path.join(HERE, '..', 'data', `smoke-conv-${Date.now()}.db`);

  const seed = await openStore(db);
  seed.run('update users set token_hash = ? where id = 1', [hashToken(TOKEN)]);
  seed.save();
  seed.close();

  let release = null;
  const gate = new Promise((resolve) => {
    release = resolve;
  });

  const slow = {
    name: 'slow',
    model: 'slow',
    async available() {
      return { ok: true, models: ['slow'] };
    },
    async *stream() {
      yield '先说一半';
      await gate;
      yield '，说完了';
    },
    async complete() {
      return '换个说法';
    },
  };

  const { server, store, url } = await startServer({ port: 0, provider: slow, dbFile: db, extractor: null });

  try {
    const conv = await post(`${url}/api/conversations`, { title: '并发测试' });
    const id = conv.conversation.id;

    const first = fetch(`${url}/api/conversations/${id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ content: '第一句' }),
    });

    await new Promise((resolve) => setTimeout(resolve, 120));

    const second = await fetch(`${url}/api/conversations/${id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ content: '第二句' }),
    });
    assert.equal(second.status, 409, '上一轮还没结束，第二轮应当被拒绝');

    release();
    const firstResponse = await first;
    assert.equal(firstResponse.status, 200);
    await firstResponse.text();

    // 中断：signal 已 abort，一个字都没生成时不该留下孤儿用户消息
    const before = store.get('select count(*) as n from messages where conversation_id = ?', [id]).n;
    const controller = new AbortController();
    controller.abort();

    const { runChatTurn } = await import('../core/chat.mjs');
    await runChatTurn({
      store,
      provider: slow,
      userId: 1,
      conversationId: id,
      content: '这句话发出去就断网了',
      signal: controller.signal,
    });

    const after = store.get('select count(*) as n from messages where conversation_id = ?', [id]).n;
    assert.equal(after, before, '中断且没有回复时，不该留下没有回复的提问');

    step('聊天并发：同会话 409 / 中断不留孤儿消息');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(db, { force: true });
    fs.rmSync(`${db}.tmp`, { force: true });
  }
}

/**
 * 回归：回复已经吐完、抽取还没跑完时，下一句必须能发出去。
 * 真实故障：CPU 上 3B 抽取要几十秒，守卫等到抽取结束才释放，用户看到回复后立刻追问全是 409。
 */
async function testExtractionDoesNotBlock() {
  const db = path.join(HERE, '..', 'data', `smoke-extract-${Date.now()}.db`);

  const seed = await openStore(db);
  seed.run('update users set token_hash = ? where id = 1', [hashToken(TOKEN)]);
  seed.save();
  seed.close();

  let releaseExtract = null;
  const extractGate = new Promise((resolve) => {
    releaseExtract = resolve;
  });
  let extractStarted = false;

  const slowExtractor = async () => {
    extractStarted = true;
    await extractGate;
    return [];
  };

  const { server, store, url } = await startServer({
    port: 0,
    provider: createMockProvider({ delayMs: 0 }),
    dbFile: db,
    extractor: slowExtractor,
  });

  try {
    const conv = await post(`${url}/api/conversations`, { title: '抽取不挡下一句' });
    const id = conv.conversation.id;

    const first = await fetch(`${url}/api/conversations/${id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ content: '第一句' }),
    });
    assert.equal(first.status, 200);

    // 读到 done 事件为止：此时回复已完整，抽取还在挂着
    const reader = first.body.getReader();
    const decoder = new TextDecoder();
    let seen = '';
    while (!seen.includes('event: done')) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += decoder.decode(value, { stream: true });
    }
    assert.ok(seen.includes('event: done'), '第一轮应当先收到 done');
    assert.equal(extractStarted, true, '抽取应在 done 之后启动');

    const second = await fetch(`${url}/api/conversations/${id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ content: '第二句' }),
    });
    assert.equal(second.status, 200, '抽取还没结束，第二句也不该被 409 挡掉');

    releaseExtract();
    await second.text();

    while (true) {
      const { done } = await reader.read();
      if (done) break;
    }

    step('抽取慢不挡下一句：done 之后立即解锁会话');
  } finally {
    releaseExtract?.();
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(db, { force: true });
    fs.rmSync(`${db}.tmp`, { force: true });
  }
}

/** 目标追踪：每月问一次方向，30 天内不重复问，非法值拒绝。 */
async function testWeighIn() {
  const db = path.join(HERE, '..', 'data', `smoke-weigh-${Date.now()}.db`);
  const store = await openStore(db);
  store.run('update users set token_hash = ? where id = 1', [hashToken(TOKEN)]);
  store.save();

  assert.equal(weighInDue(store, 1), true, '第一次应当要问');
  assert.equal(latestWeighIn(store, 1), null);

  const first = recordWeighIn(store, 1, 'down');
  assert.equal(first.change, 'down');
  assert.equal(first.label, '降了');
  assert.equal(first.weightKg, null, '只选方向时不记数字');
  assert.equal(weighInDue(store, 1), false, '刚记录过就不该再问');

  // 直接填体重：第一次没有历史数字，方向按"没变"落库
  const byWeight = recordWeighIn(store, 1, { weight: 62.4 });
  assert.equal(byWeight.weightKg, 62.4);
  assert.equal(byWeight.change, 'same', '没有上次数字时无法判断方向');

  // 第二次填数字：方向由差值自动判断（0.3 以内算没变）
  assert.equal(recordWeighIn(store, 1, { weight: 61.8 }).change, 'down');
  assert.equal(recordWeighIn(store, 1, { weight: 61.9 }).change, 'same', '小幅波动不算降');
  assert.equal(recordWeighIn(store, 1, { weight: 62.5 }).change, 'up');

  assert.throws(() => recordWeighIn(store, 1, { weight: 10 }), /公斤/, '超范围要拒绝');
  assert.throws(() => recordWeighIn(store, 1, { weight: 'abc' }), /数字/, '非数字要拒绝');
  assert.throws(() => recordWeighIn(store, 1, 'maybe'), /变化方向|未知/);

  // 31 天后再问
  const later = new Date(Date.now() + 31 * 86400000);
  assert.equal(weighInDue(store, 1, later), true, '超过 30 天应当再问');

  // 结合执行情况给判断
  assert.match(weighInVerdict(store, 1, { checkin: 'done', weeks: 3 }).text, /先别急着加运动量/);

  store.close();
  fs.rmSync(db, { force: true });
  fs.rmSync(`${db}.tmp`, { force: true });

  step('目标追踪：方向 / 体重自动判向 / 范围校验 / 30 天去重');
}

/** 连续完成两周之后，下一周应当真的加量（而不是原地复读）。 */
async function testProgression() {
  const db = path.join(HERE, '..', 'data', `smoke-progress-${Date.now()}.db`);
  const store = await openStore(db);

  store.run('update users set token_hash = ? where id = 1', [hashToken(TOKEN)]);
  store.run(
    `insert into profile_facts(user_id, domain, key, value, confidence, source, status, valid_from, updated_at)
     values (1, 'exercise', 'routine', '每周跑 3 次，每次 5 公里', 1, 'manual', 'active', ?, ?)`,
    [new Date().toISOString(), new Date().toISOString()],
  );

  const now = new Date();
  const weekOf = (offset) => {
    const d = new Date(now);
    d.setDate(d.getDate() - offset * 7);
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const day = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    const week = Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
    return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
  };

  for (const offset of [1, 2]) {
    store.run(
      `insert into advice(user_id, kind, week_key, generated_at, payload, status, checkin)
       values (1, 'run_week', ?, ?, '{"slots":[]}', 'accepted', 'done')`,
      [weekOf(offset), new Date().toISOString()],
    );
  }
  store.save();

  const advice = await generateRunAdvice({ store, userId: 1, provider: null });
  assert.ok(advice.progress, '连续两周完成后应当给出进阶说明');
  assert.match(advice.progress.note, /连续 2 周/);
  assert.ok(
    advice.slots[0].minutes > 39 || advice.envelope.sessions > 3,
    '进阶必须体现在时长或次数上，不能只是文案',
  );

  store.close();
  fs.rmSync(db, { force: true });
  fs.rmSync(`${db}.tmp`, { force: true });

  step('连续进阶：两周完成 → 下周真的加量');
}

/** 周中调整：没空换天、不舒服减量，都不重新生成。 */
function testAdjustment() {
  const payload = {
    slots: [
      { id: 'main', title: '快走', when: '周六', minutes: 40, intensity: '能说话但略喘' },
      { id: 'support', title: '轻活动', when: '周日', minutes: 20 },
    ],
  };

  const busy = applyAdjustment(payload, 'busy');
  assert.equal(busy.payload.slots[0].when, '周日', '没空应当换天');
  assert.equal(busy.payload.slots[0].minutes, 40, '换天不该改量');
  assert.match(busy.note, /挪到周日/);
  assert.equal(busy.payload.adjustments.length, 1);
  assert.equal(payload.slots[0].when, '周六', '不能改动原对象');

  const unwell = applyAdjustment(payload, 'unwell');
  assert.equal(unwell.payload.slots[0].minutes, 24, '不舒服按 0.6 减量');
  assert.match(unwell.payload.slots[0].title, /不舒服版/);
  assert.match(unwell.payload.slots[0].why, /24 分钟/);

  // 再调一次不会重复叠加后缀
  const twice = applyAdjustment(unwell.payload, 'unwell');
  assert.equal((twice.payload.slots[0].title.match(/不舒服版/g) ?? []).length, 1);

  assert.throws(() => applyAdjustment(payload, 'unknown'), /未知的调整原因/);

  step('周中调整：没空换天 / 不舒服减量 / 不改原对象');
}

/** 周复盘：取刚结束的一周、写清结果与对比、同一周只发一次。 */
async function testWeeklyReview() {
  const base = new Date(2026, 10, 9, 10, 0); // 2026-11-09 周一，当前周 W46

  const row = (week, status, checkin, title = '散步', minutes = 30) => ({
    id: Math.floor(Math.random() * 1e6),
    week_key: week,
    status,
    checkin,
    payload: JSON.stringify({ slots: [{ title, minutes }] }),
  });

  const makeStore = (rows) => ({ all: () => rows });

  const review = buildWeeklyReview(
    makeStore([
      row('2026-W45', 'accepted', 'done'),
      row('2026-W44', 'accepted', 'partial'),
      row('2026-W43', 'accepted', null),
    ]),
    1,
    { now: base },
  );

  assert.equal(review.week, '2026-W45');
  assert.match(review.text, /结果：都做了/);
  assert.match(review.text, /对比：上一周你做了一部分/);
  assert.match(review.text, /连续 3 周/, '连续采纳要数出来');
  assert.match(review.text, /保持这个节奏/);

  // 没回访的那一周
  const unchecked = buildWeeklyReview(makeStore([row('2026-W45', 'accepted', null)]), 1, { now: base });
  assert.match(unchecked.text, /还没回访/);
  assert.match(unchecked.advice, /点一下回访/);

  // 没有任何已结束的周
  assert.equal(buildWeeklyReview(makeStore([]), 1, { now: base }), null, '没有历史时不该生成复盘');

  // 同一周只发一次
  const db = path.join(HERE, '..', 'data', `smoke-review-${Date.now()}.db`);
  const store = await openStore(db);
  store.run('update users set token_hash = ? where id = 1', [hashToken(TOKEN)]);
  store.save();

  assert.equal(wasSent(store, 1, 'weekly_review', '2026-W45'), false);
  markSent(store, 1, 'weekly_review', '2026-W45');
  assert.equal(wasSent(store, 1, 'weekly_review', '2026-W45'), true, '同一周不该重复发');

  store.close();
  fs.rmSync(db, { force: true });
  fs.rmSync(`${db}.tmp`, { force: true });

  step('周复盘：结果 / 对比 / 连续周数 / 每周只发一次');
}

/** 邮件通知：用自己的假 SMTP 服务器验证协议，不联网。 */
async function testEmailNotify() {
  // 配置校验
  const empty = notifyConfig({ ASSISTANT_NOTIFY: 'email' });
  assert.equal(empty.enabled, false, '缺授权码时不该算已启用');
  assert.match(describeNotify(empty), /不完整/);

  // 模板：只写"有事发生"，不带健康信息
  const adviceMsg = adviceMessage({ slots: [{}, {}, {}] }, 'http://192.168.1.10:8787');
  assert.match(adviceMsg.subject, /计划/);
  assert.match(adviceMsg.text, /192\.168\.1\.10:8787\/advice\.html/);
  assert.ok(!/备孕|膝|过敏/.test(adviceMsg.text), '通知里不该出现健康信息');

  const checkinMsg = checkinMessage({ week_key: '2026-W43' }, 'http://h');
  assert.match(checkinMsg.text, /2026-W43/);

  // 忘了上周做了什么就没法诚实回答：提醒里要带具体安排
  const checkinWithPlan = checkinMessage(
    {
      week_key: '2026-W48',
      payload: { slots: [{ title: '散步', when: '周六', minutes: 30 }] },
    },
    'http://h',
  );
  assert.match(checkinWithPlan.text, /散步/, '邮件里要写出上次的安排');
  assert.match(checkinWithPlan.text, /30 分钟/);

  // 假服务器：按客户端的固定顺序应答
  let received = '';
  const fake = net.createServer((socket) => {
    let stage = 0;
    let buffered = '';
    let inData = false;

    socket.write('220 fake.smtp ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffered += chunk.toString('utf8');

      for (;;) {
        if (inData) {
          const end = buffered.indexOf('\r\n.\r\n');
          if (end < 0) return;
          received = buffered.slice(0, end);
          buffered = buffered.slice(end + 5);
          inData = false;
          socket.write('250 OK queued\r\n');
          continue;
        }

        const idx = buffered.indexOf('\r\n');
        if (idx < 0) return;
        const line = buffered.slice(0, idx);
        buffered = buffered.slice(idx + 2);

        if (stage === 0) {
          socket.write('250-fake\r\n250 AUTH LOGIN\r\n');
          stage = 1;
        } else if (stage === 1) {
          socket.write('334 VXNlcm5hbWU6\r\n');
          stage = 2;
        } else if (stage === 2) {
          socket.write('334 UGFzc3dvcmQ6\r\n');
          stage = 3;
        } else if (stage === 3) {
          socket.write('235 Authentication successful\r\n');
          stage = 4;
        } else if (/^MAIL FROM/i.test(line) || /^RCPT TO/i.test(line)) {
          socket.write('250 OK\r\n');
        } else if (/^DATA/i.test(line)) {
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          inData = true;
        } else if (/^QUIT/i.test(line)) {
          socket.write('221 Bye\r\n');
          socket.end();
        }
      }
    });
  });

  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const port = fake.address().port;

  try {
    await sendMail({
      host: '127.0.0.1',
      port,
      insecure: true,
      user: 'someone@qq.com',
      pass: 'auth-code',
      to: 'someone@qq.com',
      subject: '小助：本周计划已经生成',
      text: '本周计划准备好了。',
    });

    assert.match(received, /^Subject: =\?UTF-8\?B\?/m, '主题要按 RFC 2047 编码');
    const body = received.split('\r\n\r\n').slice(1).join('\r\n\r\n');
    const decoded = Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8');
    assert.match(decoded, /本周计划准备好了/, '正文要能解码回中文');
    assert.match(received, /To: someone@qq\.com/);
  } finally {
    await new Promise((resolve) => fake.close(resolve));
  }

  // 去重：同一 (user, kind, ref) 只发一次
  const notifyDb = path.join(HERE, '..', 'data', `smoke-notify-${Date.now()}.db`);
  const store = await openStore(notifyDb);
  store.run('update users set token_hash = ? where id = 1', [hashToken(TOKEN)]);
  store.save();

  assert.equal(markSent(store, 1, 'advice_run', '42'), true, '第一次应当发送');
  assert.equal(markSent(store, 1, 'advice_run', '42'), false, '同一份计划不该发第二封');
  assert.equal(markSent(store, 1, 'advice_run', '43'), true, '换一份计划可以再发');

  store.close();
  fs.rmSync(notifyDb, { force: true });

  step('邮件通知：SMTP 协议 / 主题编码 / 去重');

  // 模型超时保护：慢调用不能让交互卡住
  const slow = await withTimeout(new Promise((resolve) => setTimeout(() => resolve('late'), 300)), 50, 'test');
  assert.equal(slow, null, '超时应当返回 null，让调用方用默认文案');

  const fast = await withTimeout(Promise.resolve({ ok: true }), 500, 'test');
  assert.deepEqual(fast, { ok: true }, '没超时要原样返回');

  step('模型超时保护：超时回退 / 正常返回');
}

/** 规则层：跑量上限、伤病降级、模型改数字无效。 */
function testAdviceRules() {
  const facts = [
    { domain: 'exercise', key: 'routine', value: '每周跑 3 次，每次 5 公里' },
    { domain: 'health', key: 'injury_or_limit', value: '膝盖有点疼' },
    { domain: 'basics', key: 'weekly_free_time', value: '每周两个晚上' },
  ];

  const env = buildEnvelope(facts);
  assert.equal(env.baselineKm, 15, '3 次 × 5 公里 = 15');
  assert.equal(env.weeklyCapKm, 16.5, '周增幅上限 10%');
  assert.equal(env.sessions, 2, '"两个晚上" 要能解析中文数字');
  assert.equal(env.injuryLimited, true, '膝盖不适应当命中伤病');

  const beginner = buildEnvelope([]);
  assert.equal(beginner.baselineKm, 0);
  assert.equal(beginner.weeklyCapKm, 10, '无记录时按每周 10 公里起步');
  assert.equal(beginner.injuryLimited, false);

  // 备孕/孕期：不推单车、时长压到 30 分钟内
  const special = buildEnvelope([
    { domain: 'exercise', key: 'routine', value: '每周跑 3 次，每次 5 公里' },
    { domain: 'health', key: 'injury_or_limit', value: '膝盖不太好，正在备孕，不能长时间骑车' },
  ]);
  assert.equal(special.specialState, true, '应当识别出备孕');
  const specialSlots = buildSlots(special);
  assert.equal(specialSlots[0].title, '散步', '特殊情况只推散步');
  assert.ok(specialSlots[0].minutes <= 30, '特殊情况单次不超过 30 分钟');
  assert.ok(!/单车|骑行/.test(specialSlots[0].title + specialSlots[0].alternative), '特殊情况不推单车');

  const slots = buildSlots(env);
  assert.equal(slots.length, 3);
  assert.equal(slots[0].title, '低冲击有氧', '有伤病时不该开跑');
  // 模型擅自改数字，必须被骨架覆盖
  const merged = validateSlots(
    slots.map((s) => ({
      id: s.id,
      why: `${s.title}安排在这个时间，理由说得足够具体清楚`,
      alternative: '替代方案',
      minutes: 999,
    })),
    slots,
  );
  assert.ok(merged, '字段齐全时应当通过校验');
  assert.equal(merged[0].minutes, slots[0].minutes, '分钟数必须来自骨架');
  assert.equal(validateSlots([{ id: 'main', why: '太短', alternative: '' }], slots), null, '缺卡片应当判无效');

  // 变体：换一个要真的换项目，时长不变
  const variant1 = buildSlots(env, { variant: 1 });
  assert.notEqual(variant1[0].title, slots[0].title, '"换一个" 应当换项目');
  assert.equal(variant1[0].minutes, slots[0].minutes, '换项目不该改时长');

  // 上周回访影响本周的量
  const down = buildEnvelope(facts, { lastCheckin: 'none' });
  const hold = buildEnvelope(facts, { lastCheckin: 'partial' });
  const up = buildEnvelope(facts, { lastCheckin: 'done' });
  assert.ok(down.weeklyCapKm < hold.weeklyCapKm, '没做成应当减量');
  assert.ok(hold.weeklyCapKm < up.weeklyCapKm, '只做一部分应当不加量');
  assert.match(down.rationale, /没做成/, '理由里要说明为什么减');
  assert.match(buildSlots(down)[0].title, /轻松版/, '减量时标题要标明轻松版');

  // 连续完成才进阶：时长没到顶先加时长，到顶了加次数
  const noStreak = advance({ doneStreak: 1, minutesPerSession: 30, capMinutes: 60, sessions: 2 });
  assert.equal(noStreak.kind, 'none', '只完成一周不该进阶');

  const addMinutes = advance({ doneStreak: 2, minutesPerSession: 30, capMinutes: 60, sessions: 2 });
  assert.equal(addMinutes.kind, 'minutes');
  assert.equal(addMinutes.minutes, 35);

  // 备孕场景：时长被压在 30 分钟，加不动，只能加次数
  const addSessions = advance({ doneStreak: 3, minutesPerSession: 30, capMinutes: 30, sessions: 2 });
  assert.equal(addSessions.kind, 'sessions');
  assert.equal(addSessions.sessions, 3);

  const maxed = advance({ doneStreak: 4, minutesPerSession: 30, capMinutes: 30, sessions: 4 });
  assert.equal(maxed.kind, 'none', '次数也到顶时就保持');

  const progressed = buildEnvelope(
    [...facts, { domain: 'health', key: 'injury_or_limit', value: '正在备孕' }],
    { doneStreak: 2 },
  );
  assert.equal(progressed.sessions, 3, '连续完成 + 时长封顶 → 加一次');
  assert.match(progressed.progress.note, /连续 2 周/, '理由要说清为什么加');

  step('建议规则：跑量上限 / 伤病降级 / 数字不可篡改 / 变体 / 回访调量 / 连续进阶');
}

/** 定时策略：触发日、是否到点、下一次。 */
function testAdviceSchedule() {
  const schedule = parseSchedule({});
  assert.equal(schedule.enabled, true);
  assert.equal(schedule.weekday, 5, '默认周五');
  assert.equal(schedule.hour, 20);
  assert.equal(schedule.minute, 0);

  const due = dueAt(new Date(2026, 9, 21, 12, 0), schedule);
  assert.equal(due.getDay(), 5, '触发时刻应当落在周五');
  assert.equal(due.getHours(), 20);

  const before = new Date(due.getTime() - 60_000);
  const after = new Date(due.getTime() + 60_000);
  assert.equal(isDue(before, schedule), false, '到点前一分钟不该触发');
  assert.equal(isDue(after, schedule), true, '到点后应当触发');
  assert.equal(nextRunAt(before, schedule).getTime(), due.getTime());
  assert.equal(nextRunAt(after, schedule).getTime(), due.getTime() + 7 * 86400_000, '过了本周就排到下周');

  const off = parseSchedule({ ASSISTANT_ADVICE_AUTO: 'off' });
  assert.equal(off.enabled, false);

  step('定时策略：周五 20:00 / 到点判断 / 下周排期');
}

/** 建议接口：生成 → 采纳 → 埋点。 */
async function testAdviceApi() {
  const adviceDb = path.join(HERE, '..', 'data', `smoke-advice-${Date.now()}.db`);

  const seed = await openStore(adviceDb);
  seed.run('update users set token_hash = ? where id = 1', [hashToken(TOKEN)]);
  seed.run(
    `insert into profile_facts(user_id, domain, key, value, confidence, source, evidence, status, valid_from, updated_at)
     values (1, 'exercise', 'routine', '每周跑 3 次，每次 5 公里', 0.9, 'chat', '我每周跑三次', 'active', ?, ?)`,
    [new Date().toISOString(), new Date().toISOString()],
  );
  seed.save();
  seed.close();

  const stub = {
    name: 'stub-advice',
    model: 'stub',
    async available() {
      return { ok: true, models: ['stub'] };
    },
    async *stream() {
      yield '未使用';
    },
    async complete() {
      return JSON.stringify({
        slots: [
          { id: 'main', why: '你有膝盖不适的记录，先用低冲击有氧替代跑跳。', alternative: '关节疼就换成拉伸。' },
          { id: 'support', why: '恢复性的一次，不追求距离，只看是否放松。', alternative: '酸痛就休息。' },
          { id: 'stretch', why: '把拉伸固定成睡前动作，比想起来才做更容易坚持。', alternative: '只做小腿和髋部。' },
        ],
      });
    },
  };

  const { server, store, url } = await startServer({
    port: 0,
    provider: stub,
    dbFile: adviceDb,
    extractor: null,
  });

  try {
    const created = await post(`${url}/api/advice/generate`, {});
    assert.equal(created.advice.slots.length, 3);
    // 15 公里基线 → 上限 16.5 公里 → 3 次 → 16.5/3×7 ≈ 38.5 → 39 分钟
    assert.equal(created.advice.slots[0].minutes, 39, '时长必须来自规则层');
    assert.match(created.advice.slots[0].why, /膝盖/, '模型写的 why 应当被采用');

    const accepted = await post(`${url}/api/advice/${created.advice.id}/feedback`, { action: 'accept' });
    assert.equal(accepted.status, 'accepted');
    assert.equal(accepted.metrics.accepted, 1);
    assert.equal(accepted.metrics.adoptionRate, 1);

    // 周中调整：换天不改量，且立刻落库
    const shifted = await post(`${url}/api/advice/${created.advice.id}/adjust`, { reason: 'busy' });
    assert.match(shifted.note, /挪到周日/);
    assert.equal(shifted.advice.payload.slots[0].when, '周日');
    assert.equal(shifted.advice.payload.slots[0].minutes, created.advice.slots[0].minutes, '换天不该改量');

    const list = await get(`${url}/api/advice`);
    assert.equal(list.items[0].status, 'accepted');
    assert.ok(list.metrics.generated >= 1);

    // 未读提醒：生成后未读 → 标记已读后消失
    const unseen = await get(`${url}/api/advice/unseen`);
    assert.ok(unseen.advice, '刚生成的计划应当是未读');
    await post(`${url}/api/advice/${unseen.advice.id}/seen`, {});
    const afterSeen = await get(`${url}/api/advice/unseen`);
    assert.equal(afterSeen.advice, null, '标记已读后不该再有未读');

    // 按周统计与 CSV 导出
    const stats = await get(`${url}/api/advice/metrics`);
    assert.ok(Array.isArray(stats.weeks) && stats.weeks.length >= 1, '应当有按周拆分');
    assert.ok(stats.weeks[0].attempts >= 1, '这一周应当至少生成过一次');
    assert.ok(stats.weeks[0].label, '应当有相对周次（本周/上周）');
    assert.ok(stats.weeks[0].completeness, '应当记录生成时的档案完成度');
    assert.equal(stats.weeks[0].completeness.total, 6);

    const csv = await fetch(`${url}/api/advice/export.csv`, { headers: { authorization: `Bearer ${TOKEN}` } });
    assert.equal(csv.status, 200);
    const csvText = await csv.text();
    assert.match(csvText, /^﻿?id,week,kind/, 'CSV 应当有表头');

    step('建议接口：生成 / 采纳 / 采纳率埋点 / 未读提醒');

    // --- 完成回访：把这份计划的周次改成"很久以前"，模拟一周已过 ---
    store.run("update advice set week_key = '2020-W01' where id = ?", [created.advice.id]);
    store.save();

    const pending = await get(`${url}/api/advice/checkin`);
    assert.ok(pending.advice, '过期且已采纳的计划应当待回访');
    assert.equal(pending.advice.id, created.advice.id);

    const checked = await post(`${url}/api/advice/${created.advice.id}/checkin`, { result: 'done' });
    assert.equal(checked.result, 'done');
    assert.equal(checked.metrics.checkin.done, 1);
    assert.equal(checked.metrics.executionRate, 1, '做完了 → 执行率 100%');

    const afterCheckin = await get(`${url}/api/advice/checkin`);
    assert.equal(afterCheckin.advice, null, '回访过就不该再提示');

    step('完成回访：执行率');

    // --- 回访结果回灌：上周"没做" → 本周减量 ---
    store.run(
      `insert into advice(user_id, kind, week_key, generated_at, payload, status, checkin)
       values (1, 'run_week', '2020-W02', ?, '{}', 'accepted', 'none')`,
      [new Date().toISOString()],
    );
    store.save();

    const adjusted = await post(`${url}/api/advice/generate`, {});
    assert.equal(adjusted.advice.adjust.level, 'down', '上周没做 → 本周降量');
    assert.match(adjusted.advice.slots[0].title, /轻松版/, '降量时卡片要标明轻松版');
    assert.ok(
      adjusted.advice.envelope.weeklyCapKm < 15,
      `本周上限应当低于基线 15 公里，实际 ${adjusted.advice.envelope.weeklyCapKm}`,
    );

    step('回访回灌：没做就减量');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(adviceDb, { force: true });
    fs.rmSync(`${adviceDb}.tmp`, { force: true });
  }
}

/** 档案补全：手工写入一条事实。 */
async function testManualFact() {
  const db = path.join(HERE, '..', 'data', `smoke-manual-${Date.now()}.db`);

  const seed = await openStore(db);
  seed.run('update users set token_hash = ? where id = 1', [hashToken(TOKEN)]);
  seed.save();
  seed.close();

  const { server, store, url } = await startServer({
    port: 0,
    provider: createMockProvider({ delayMs: 0 }),
    dbFile: db,
    extractor: null,
  });

  try {
    const before = await get(`${url}/api/profile`);
    assert.equal(before.completeness.covered, 0, '新库应当没有关键字段');

    const created = await post(`${url}/api/profile/facts`, {
      domain: 'health',
      key: 'injury_or_limit',
      value: '右膝旧伤，不能跑跳',
    });
    assert.equal(created.fact.source, 'manual');
    assert.equal(created.fact.confidence, 1);
    assert.equal(created.profile.completeness.covered, 1, '补上后完成度应当 +1');

    // 同字段再写一次：更新而不是新增一行
    const again = await post(`${url}/api/profile/facts`, {
      domain: 'health',
      key: 'injury_or_limit',
      value: '右膝旧伤，可以慢走',
    });
    assert.equal(again.fact.value, '右膝旧伤，可以慢走');
    assert.equal(store.get("select count(*) as n from profile_facts where key = 'injury_or_limit'").n, 1);

    // 非法字段应当被拒
    const bad = await fetch(`${url}/api/profile/facts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ domain: 'health', key: '不存在的字段', value: 'x' }),
    });
    assert.equal(bad.status, 400, '不在白名单里的字段应当拒绝');

    step('档案补全：手工写入 / 同字段更新 / 非法字段拒绝');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(db, { force: true });
    fs.rmSync(`${db}.tmp`, { force: true });
  }
}

/** 复读守卫：用 stub provider 按剧本出牌，覆盖"重复上一条"和"搬来更早的旧回答"两种情况。 */
async function testRepeatGuard() {
  const guardDb = path.join(HERE, '..', 'data', `smoke-guard-${Date.now()}.db`);

  const seed = await openStore(guardDb);
  seed.run('update users set token_hash = ? where id = 1', [hashToken(TOKEN)]);
  seed.save();
  seed.close();

  const oldAnswer =
    '了解了，你打算喝一盒酸奶，然后做轻运动。酸奶富含蛋白质和钙，对健康有益。轻运动方面，你可以尝试散步或瑜伽，这两种运动对身体有很好的好处。';
  const otherAnswer = '泡脚的时候可以顺便拉伸小腿，水温别超过四十五度，十分钟左右就够。';
  const regenerated = '换个说法：傍晚散步二十分钟，比躺着刷手机更容易睡着，也不需要换衣服出门跑步。';

  // 剧本：旧回答 → 旧回答（重复上一条）→ 新回答 → 旧回答（搬来更早的那条）
  const script = [oldAnswer, oldAnswer, otherAnswer, oldAnswer];
  let turn = 0;

  const stub = {
    name: 'stub',
    model: 'stub',
    async available() {
      return { ok: true, models: ['stub'] };
    },
    async *stream() {
      yield script[Math.min(turn, script.length - 1)];
      turn += 1;
    },
    async complete() {
      return regenerated;
    },
  };

  const { server, store, url } = await startServer({
    port: 0,
    provider: stub,
    dbFile: guardDb,
    extractor: null,
  });

  try {
    const created = await post(`${url}/api/conversations`, {});
    const id = created.conversation.id;

    const first = await chat(`${url}/api/conversations/${id}/chat`, '第一个问题');
    assert.ok(first.events.some((e) => e.event === 'done'));
    assert.ok(!first.events.some((e) => e.event === 'replace'), '第一条不该触发重生成');

    const second = await chat(`${url}/api/conversations/${id}/chat`, '第二个问题');
    const secondReplace = second.events.find((e) => e.event === 'replace');
    assert.ok(secondReplace, '重复上一条时应当收到 replace');
    assert.equal(secondReplace.data.text, regenerated);
    step('复读检测：重复上一条');

    const third = await chat(`${url}/api/conversations/${id}/chat`, '第三个问题');
    assert.ok(!third.events.some((e) => e.event === 'replace'), '新内容是正常回答，不该重生成');

    const fourth = await chat(`${url}/api/conversations/${id}/chat`, '第四个问题');
    const fourthReplace = fourth.events.find((e) => e.event === 'replace');
    assert.ok(fourthReplace, '把更早的旧回答搬过来时也应当收到 replace');

    const { messages } = await get(`${url}/api/conversations/${id}/messages`);
    assert.equal(messages.at(-1).content, regenerated, '库里应当保存重生成后的内容');
    step('复读检测：搬来更早的旧回答');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(guardDb, { force: true });
    fs.rmSync(`${guardDb}.tmp`, { force: true });
  }
}

main().catch((error) => {
  console.error('\n冒烟测试失败：', error.message);
  process.exit(1);
});

/* ---------- 小工具 ---------- */

async function get(url, token = TOKEN) {
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return res.json();
}

async function post(url, body, token = TOKEN) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`POST ${url} → ${res.status}`);
  return res.json();
}

async function patch(url, body, token = TOKEN) {
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`PATCH ${url} → ${res.status}`);
  return res.json();
}

async function del(url, token = TOKEN) {
  const res = await fetch(url, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`DELETE ${url} → ${res.status}`);
  return res.json();
}

async function chat(url, content, token = TOKEN) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ content }),
  });
  if (!res.ok) throw new Error(`POST ${url} → ${res.status}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let index;
    while ((index = buffer.indexOf('\n\n')) >= 0) {
      const raw = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);

      let event = 'message';
      const data = [];
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trim());
      }
      if (data.length) events.push({ event, data: JSON.parse(data.join('\n')) });
    }
  }

  return { events, done: events.find((e) => e.event === 'done')?.data };
}
