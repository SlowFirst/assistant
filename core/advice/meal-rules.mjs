// 饮食规则的规则层：过敏与特殊状态是硬过滤，其余是偏好打分。
// 和运动一样：数字（花费、份数）由这里定，模型只写"为什么"。
import { MEALS, ALLERGEN_WORDS } from './meals.data.mjs';

const MEAL_SLOTS = [
  { id: 'breakfast', label: '早餐' },
  { id: 'lunch', label: '午餐' },
  { id: 'dinner', label: '晚餐' },
];

// 备孕/孕期要避开的：生食、酒精、咖啡因（保守起见，未消毒奶制品也算）
const SPECIAL_FLAGS = ['生食', '酒精', '咖啡因'];

export function buildMealEnvelope(facts = []) {
  const value = (domain, key) => facts.find((f) => f.domain === domain && f.key === key)?.value ?? '';

  const allergyText = value('diet', 'allergies');
  // 用户明确说"不过敏"，就别自作聪明去过滤
  const noAllergy = /不过敏|没有过敏|都不过敏|啥都不过敏|什么都不过敏/.test(allergyText);
  const allergens = noAllergy ? [] : ALLERGEN_WORDS.filter((word) => allergyText.includes(word));

  const special = /备孕|怀孕|孕期|哺乳|孕中/.test(value('health', 'injury_or_limit'));
  const budget = parseBudget(value('money', 'weekly_budget'));
  // "能不花就不花" 这类没有数字，但表达了节俭，应该影响排序
  const frugal = /不花钱|省钱|节省|便宜|能省则省|少花/.test(value('money', 'weekly_budget'));
  const prefs = `${value('diet', 'preferences')} ${value('diet', 'dislikes')}`.trim();

  return {
    allergens: [...new Set(allergens)],
    noAllergy,
    special,
    frugal,
    budgetPerDay: budget ? Math.round(budget / 7) : null,
    prefs,
    basis: buildBasis({ allergens, noAllergy, special, budget, frugal }),
  };
}

function buildBasis({ allergens, noAllergy, special, budget, frugal }) {
  const parts = [];
  if (noAllergy) parts.push('你说了不过敏，所以没有按过敏过滤');
  else if (allergens.length) parts.push(`按过敏过滤掉：${allergens.join('、')}`);

  if (special) parts.push('备孕/孕期，避开生食、酒精和咖啡因');
  if (budget) parts.push(`每天约 ${Math.round(budget / 7)} 元`);
  else if (frugal) parts.push('按你"能省就省"的偏好，优先便宜的组合');

  return parts.length ? parts.join('；') + '。' : '按均衡饮食给的三餐，没有额外限制。';
}

/** "每周 500 元" → 500；"能不花就不花" → null（没有数字就不猜）。 */
export function parseBudget(text) {
  if (!text) return null;
  const match = String(text).match(/(\d{2,5})\s*(?:元|块)/);
  return match ? Number(match[1]) : null;
}

/** 按日期轮换，保证同一天稳定、不同天有变化。 */
export function pickMeals(envelope, date = new Date()) {
  const dayIndex = Math.floor(date.getTime() / 86400000);
  const used = new Set();
  const slots = [];

  MEAL_SLOTS.forEach((slot, index) => {
    const candidates = MEALS.filter((dish) => dish.meals.includes(slot.id))
      .filter((dish) => isSafe(dish, envelope))
      .filter((dish) => !used.has(dish.id));

    const scored = candidates
      .map((dish) => ({ dish, score: scoreDish(dish, envelope) }))
      .sort((a, b) => b.score - a.score || a.dish.cost - b.dish.cost);

    const pick = scored.length ? scored[(dayIndex + index) % scored.length].dish : null;
    if (!pick) return;

    used.add(pick.id);

    const alternative = scored.find((item) => item.dish.id !== pick.id)?.dish ?? null;

    slots.push({
      id: slot.id,
      label: slot.label,
      title: pick.name,
      cost: pick.cost,
      protein: pick.protein,
      veg: pick.veg,
      why: templateWhy(pick),
      alternative: alternative ? alternative.name : '同类的清蒸或水煮做法都可以替换',
    });
  });

  const totalCost = slots.reduce((sum, slot) => sum + slot.cost, 0);

  return {
    slots,
    totalCost,
    basis: envelope.basis,
    overBudget: envelope.budgetPerDay ? totalCost > envelope.budgetPerDay : false,
  };
}

/** 硬过滤：过敏原 + 特殊人群忌讳。 */
export function isSafe(dish, envelope) {
  if (dish.tags.some((tag) => envelope.allergens.includes(tag))) return false;
  if (envelope.special && dish.flags.some((flag) => SPECIAL_FLAGS.includes(flag))) return false;
  return true;
}

function scoreDish(dish, envelope) {
  let score = 0;
  if (dish.protein === 'high') score += 2;
  else if (dish.protein === 'mid') score += 1;
  if (dish.veg) score += 1;

  // 用户提过的口味偏好，命中就加分
  if (envelope.prefs) {
    const words = envelope.prefs.split(/[、,，\s]+/).filter((word) => word.length >= 2);
    if (words.some((word) => dish.name.includes(word))) score += 3;
  }

  // 预算紧、或用户表达了节俭 → 压低贵的
  if (envelope.budgetPerDay && dish.cost > envelope.budgetPerDay / 3) score -= 2;
  if (envelope.frugal) score -= dish.cost / 10;

  return score;
}

function templateWhy(dish) {
  const bits = [];
  if (dish.protein === 'high') bits.push('蛋白质足');
  else if (dish.protein === 'mid') bits.push('蛋白质够用');
  if (dish.veg) bits.push('有蔬菜');
  if (dish.cook) bits.push('自己做更省钱');
  return bits.length ? `${bits.join('，')}，约 ${dish.cost} 元。` : `简单一餐，约 ${dish.cost} 元。`;
}

/** 校验模型改写：不能编菜名、不能编价格。 */
export function validateMealSlots(slots, skeleton) {
  if (!Array.isArray(slots) || slots.length !== skeleton.length) return null;

  const byId = new Map(slots.map((slot) => [slot?.id, slot]));
  const result = [];

  for (const base of skeleton) {
    const draft = byId.get(base.id);
    if (!draft) return null;

    const why = String(draft.why ?? '').trim();
    if (why.length < 8 || why.length > 100) return null;

    // 出现金额就必须等于这道菜的价格
    const money = why.match(/(\d+)\s*元/);
    if (money && Number(money[1]) !== base.cost) return null;

    // 必须提到这道菜的成分之一（按词匹配，不要求完整菜名）
    const tokens = base.title.split(/[+\s、,，/]+/).filter((token) => token.length >= 2);
    if (tokens.length && !tokens.some((token) => why.includes(token))) return null;

    result.push({
      ...base,
      why,
      alternative: String(draft.alternative ?? base.alternative).trim().slice(0, 80) || base.alternative,
    });
  }

  return result;
}
