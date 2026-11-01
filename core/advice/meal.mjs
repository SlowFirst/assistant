// 饮食建议生成：规则选菜 → 模型只写"为什么" → 校验后落库。
// 一天一份，按日期去重：同一天反复点生成是刷新，不是堆多份。
import { buildMealEnvelope, pickMeals, validateMealSlots } from './meal-rules.mjs';
import { saveAdvice, findWeekAdvice, refreshAdvice, supersedeAdvice } from './store.mjs';
import { withTimeout } from '../util/timeout.mjs';

export function dayKey(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export async function generateMealAdvice({ store, userId, provider, now = new Date() }) {
  const facts = store.all(
    "select domain, key, value from profile_facts where user_id = ? and status = 'active'",
    [userId],
  );

  const envelope = buildMealEnvelope(facts);
  const plan = pickMeals(envelope, now);
  // 同样给模型 8 秒，超时就用模板文案
  const phrased = await withTimeout(phraseMeals({ provider, plan, envelope }), 8000, 'meal');
  const slots = validateMealSlots(phrased, plan.slots) ?? plan.slots;

  const day = dayKey(now);
  const payload = {
    kind: 'meal_day',
    title: '今日三餐',
    date: day,
    basis: plan.basis,
    totalCost: plan.totalCost,
    slots,
    safety: envelope.special ? '备孕/孕期：已避开生食、酒精和咖啡因。' : null,
  };

  const existing = findWeekAdvice(store, userId, 'meal_day', day);

  if (existing && existing.status === 'shown') {
    refreshAdvice(store, Number(existing.id), { payload, context: { allergens: envelope.allergens }, now: now.toISOString() });
    return { id: Number(existing.id), ...payload, refreshed: true };
  }

  if (existing) supersedeAdvice(store, Number(existing.id), now.toISOString());

  const id = saveAdvice(store, userId, {
    kind: 'meal_day',
    weekKey: day,
    payload,
    context: { allergens: envelope.allergens, special: envelope.special },
    now: now.toISOString(),
  });

  return { id, ...payload };
}

async function phraseMeals({ provider, plan, envelope }) {
  if (!provider?.complete) return null;

  const messages = [
    {
      role: 'system',
      content: `你是饮食助手。给你一天三餐的菜品和价格，你只写每餐的"为什么"。

规则：
1. 菜名和价格一个字都不能改，也不能换成别的菜。
2. why 不超过 40 字，要提到这道菜的名字，说清营养或省钱上的理由。
3. 如果提到价格，必须和给的一致（多少元）。
4. 不做医疗和营养治疗建议，不提保健品。
5. 中文，直接说。`,
    },
    {
      role: 'user',
      content: `限制条件：${envelope.basis}\n\n三餐：\n${JSON.stringify(
        plan.slots.map((slot) => ({ id: slot.id, label: slot.label, title: slot.title, cost: slot.cost })),
        null,
        2,
      )}\n\n输出 JSON：{"meals":[{"id":"...","why":"..."}]}`,
    },
  ];

  try {
    const raw = await provider.complete(messages, { json: true, temperature: 0.4, maxTokens: 400 });
    return parseMeals(raw);
  } catch (error) {
    console.warn('[meal] 措辞生成失败，用默认文案:', error.message);
    return null;
  }
}

function parseMeals(raw) {
  if (!raw) return null;
  const text = String(raw).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;

  try {
    const data = JSON.parse(text.slice(start, end + 1));
    const list = Array.isArray(data.meals) ? data.meals : Array.isArray(data.slots) ? data.slots : null;
    return list;
  } catch {
    return null;
  }
}
