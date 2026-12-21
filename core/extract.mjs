// 抽取：从一轮对话里提取关于用户的稳定事实。
// 原则：宁缺勿滥。抽取失败不能影响正常对话，所以调用方必须 try/catch。

export const DOMAINS = ['basics', 'health', 'diet', 'exercise', 'money', 'social', 'goals'];

export const DOMAIN_LABELS = {
  basics: '基本作息',
  health: '健康',
  diet: '饮食',
  exercise: '运动',
  money: '消费',
  social: '社交与出行',
  goals: '目标',
};

// 标准字段：让不同轮次的抽取落到同一个 key 上，否则会散成一堆近义字段
export const STANDARD_KEYS = {
  basics: ['sleep_schedule', 'work_schedule', 'weekly_free_time', 'city', 'living_situation'],
  health: ['injury_or_limit', 'sleep_quality', 'chronic_issue', 'body_metrics'],
  diet: ['allergies', 'dislikes', 'preferences', 'diet_goal', 'cooking_habit', 'eating_out_frequency'],
  exercise: ['routine', 'level', 'preferred_type', 'recent_load'],
  money: ['weekly_budget', 'spending_style', 'big_purchase_attitude'],
  social: ['travel_preference', 'companionship', 'weekend_style'],
  goals: ['primary', 'secondary', 'motivation'],
};

const EXTRACTION_SYSTEM = `你是信息抽取器。从对话中抽取关于"用户本人"的稳定事实，供个人助手长期记忆使用。

只输出 JSON，格式：
{"facts":[{"domain":"...","key":"...","value":"...","confidence":0.0,"evidence":"..."}]}

domain 只能取：${DOMAINS.join(' / ')}
含义：basics=作息与生活节奏，health=身体状况与伤病，diet=口味忌口过敏，exercise=运动习惯与水平，money=消费观与预算，social=社交与出行偏好，goals=目标与想改善的事。

key 必须从下面的列表里选，**不允许自创**；没有合适的 key 就返回空数组：
${Object.entries(STANDARD_KEYS)
  .map(([domain, keys]) => `- ${domain}: ${keys.join(', ')}`)
  .join('\n')}

规则：
1. 只抽取用户明确说过的内容。助手说的话不算，推测不算。
2. value 必须是**短结论**，不超过 20 个字，不要复述整句，不要带"用户："。
   好："约 01:00 睡，08:00 起"、"花生过敏"、"目前基本不运动"
   坏："我每天大概一点睡八点起，基本不运动，最多周末走走路"
3. 临时状态（"这两天""最近有点""刚"）不是长期事实，返回空数组。
   只有"一直""平时""通常"这类表述才算长期。
4. confidence 按证据强度给，不要一律给 0.95：
   - 硬约束（过敏/忌口/伤病）明确说过：0.95
   - 明确的长期习惯或偏好：0.85
   - 含糊、可能临时、需要再确认：0.5
5. evidence 必须是用户原话片段，用于溯源，不要改写。
6. 同一条信息只输出一次，不要用近义 key 重复记录。
7. 最多 3 条。没有可抽取的就返回 {"facts":[]}。

示例 1：
用户：我一点睡八点起，基本不运动。
输出：{"facts":[{"domain":"basics","key":"sleep_schedule","value":"约 01:00 睡，08:00 起","confidence":0.9,"evidence":"我一点睡八点起"},{"domain":"exercise","key":"routine","value":"目前基本不运动","confidence":0.85,"evidence":"基本不运动"}]}

示例 2：
用户：这两天胃不太舒服，吃辣就疼，过几天应该就好了。
输出：{"facts":[]}

示例 3：
用户：我对花生过敏，吃了会起疹子。
输出：{"facts":[{"domain":"diet","key":"allergies","value":"花生过敏","confidence":0.95,"evidence":"我对花生过敏"}]}`;

/** 拼抽取用的消息；existing 用来提示模型别重复抽取已知信息。 */
export function buildExtractionMessages({ userText, assistantText, existing = [], includeAssistant = false }) {
  const known = existing.length
    ? `\n\n已知信息（这些不用重复抽取，除非用户这次说了更新）：\n${existing
        .map((f) => `- ${f.domain}.${f.key} = ${f.value}`)
        .join('\n')}`
    : '';

  // 默认不给助手的话：小模型会把助手的问句当成用户事实抽出来
  const dialogue = includeAssistant && assistantText
    ? `用户：${userText}\n助手：${assistantText}`
    : `用户：${userText}`;

  return [
    { role: 'system', content: EXTRACTION_SYSTEM },
    { role: 'user', content: `对话片段：\n${dialogue}${known}\n\n请输出 JSON。` },
  ];
}

/** 容错解析：模型偶尔会包 ```json、加解释、或多层嵌套。 */
export function parseFacts(raw, { userText = '' } = {}) {
  if (!raw) return [];
  const text = String(raw)
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();

  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return [];

  let data;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }

  const list = Array.isArray(data) ? data : Array.isArray(data.facts) ? data.facts : [];
  return dedupe(list.map((item) => normalizeFact(item, userText)).filter(Boolean)).slice(0, 3);
}

// 临时性表述：出现这些词且没有"长期"标记时，不能自动生效
const TEMPORARY = /这两天|这几天|最近|暂时|今天|昨天|刚|有点|一会儿|过几天/;
const DURABLE = /一直|平时|通常|常年|从来|每天都|每周都/;

// 字段级取值校验：key 对了但内容不对（"不喜欢节食"不是外食频率）也要拦掉
const VALUE_RULES = {
  'diet.eating_out_frequency': /每天|每周|每月|经常|偶尔|很少|几乎|从不|基本|次|\d/,
  'money.weekly_budget': /元|块|预算|¥|\d/,
  'basics.sleep_schedule': /点|睡|起|小时/,
  'diet.diet_goal': /减|增|控|少|多|蛋白|碳水|热量|清淡/,
  // 目标得像个目标，不能是作息描述（1.5B 会把"约 01:00 睡"塞进来）
  'goals.primary': /想|目标|希望|打算|减|增|改善|坚持|养成|早睡|戒烟|存钱|练/,
  'goals.secondary': /想|目标|希望|打算|减|增|改善|坚持|养成|早睡|戒烟|存钱|练/,
};

function normalizeFact(item, userText = '') {
  if (!item || typeof item !== 'object') return null;

  let domain = String(item.domain ?? '').trim().toLowerCase();
  if (!DOMAINS.includes(domain)) return null;

  let key = String(item.key ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!key) return null;

  // 校验：key 必须属于该 domain 的标准字段，否则域会乱（模型常把作息塞进 goals）
  if (!(STANDARD_KEYS[domain] ?? []).includes(key)) return null;

  // 归一：减重/增肌这类"结果目标"统一收到 goals.primary，
  // 否则不同模型会各归各的（3B 一律塞 diet.diet_goal），完成度永远差一项。
  if (domain === 'diet' && key === 'diet_goal' && /减重|减脂|减肥|增肌|增重|减.{0,4}(斤|公斤|kg)/i.test(String(item.value ?? ''))) {
    domain = 'goals';
    key = 'primary';
  }

  const evidence = String(item.evidence ?? '').trim().slice(0, 200);

  let value = String(item.value ?? '')
    .replace(/^用户[:：]\s*/, '')
    .replace(/^我/, '')
    .replace(/[。；;，,]+$/, '')
    .trim();

  if (!value) return null;
  if (/^(无|没有|不详|不知道|未知|暂无)$/.test(value)) return null;
  if (value.length > 40) value = value.slice(0, 40);

  const rule = VALUE_RULES[`${domain}.${key}`];
  if (rule && !rule.test(value)) return null;

  // 溯源校验：证据必须能在用户原话里找到，否则视为编造
  if (userText && evidence && !containsLoose(userText, evidence)) return null;

  let confidence = clamp(Number(item.confidence), 0.1, 1);

  // 后处理兜底：证据里是临时状态，就不能自动进档案，只能等用户确认
  const source = `${evidence} ${value}`;
  if (TEMPORARY.test(source) && !DURABLE.test(source)) {
    confidence = Math.min(confidence, 0.6);
  }

  return { domain, key, value, confidence, evidence, source: 'chat' };
}

/** 忽略空白与标点的"包含"判断，用来核对证据是否真的出自原话。 */
function containsLoose(haystack, needle) {
  const strip = (s) => s.replace(/[\s，。！？、；：""''（）,.!?;:()]/g, '');
  return strip(haystack).includes(strip(needle));
}

function dedupe(facts) {
  const byKey = new Map();
  for (const fact of facts) {
    const id = `${fact.domain}.${fact.key}`;
    const existing = byKey.get(id);
    if (!existing || fact.confidence > existing.confidence) byKey.set(id, fact);
  }
  return [...byKey.values()];
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(max, Math.max(min, value));
}

/** 基于 LLM 的抽取器：给 runChatTurn 之后的钩子用。
 *  跑多轮再取并集：小模型单次会漏，两次采样的并集召回明显更稳。
 *  代价是抽取耗时翻倍——它在 done 之后跑，不挡用户。
 */
export function createLlmExtractor({
  provider,
  // CPU 上跑 3B：一整遍（prompt + 200 来个 token）常常超过 25 秒，超时会导致档案永远抽不到东西
  timeoutMs = Number(process.env.ASSISTANT_EXTRACT_TIMEOUT_MS || 60000),
  passes = Number(process.env.ASSISTANT_EXTRACT_PASSES || 2),
  maxTokens = Number(process.env.ASSISTANT_EXTRACT_MAX_TOKENS || 384),
} = {}) {
  const rounds = Math.max(1, Math.min(3, Number(passes) || 1));

  return async function extract({ userText, assistantText, existing }) {
    const messages = buildExtractionMessages({ userText, assistantText, existing });
    const results = [];

    for (let round = 0; round < rounds; round += 1) {
      try {
        const raw = await provider.complete(messages, {
          signal: AbortSignal.timeout(timeoutMs),
          json: true,
          maxTokens,
          temperature: round === 0 ? 0.2 : 0.7,
        });
        results.push(parseFacts(raw, { userText }));
      } catch (error) {
        if (round === 0) throw error; // 第一轮就失败，整体失败
        console.warn('[extract] 第 %d 轮失败：%s', round + 1, error.message);
      }
    }

    return unionFacts(results);
  };
}

/** 多轮结果取并集：一致则加固置信度，不一致则降级（模型自己都不确定，别自动进档案）。 */
export function unionFacts(rounds) {
  const merged = new Map();
  const seen = new Map(); // 出现过几轮

  for (const facts of rounds) {
    for (const fact of facts) {
      const id = `${fact.domain}.${fact.key}`;
      const prev = merged.get(id);
      seen.set(id, (seen.get(id) ?? 0) + 1);

      if (!prev) {
        merged.set(id, { ...fact });
        continue;
      }

      if (sameText(prev.value, fact.value)) {
        prev.confidence = Math.min(1, Math.max(prev.confidence, fact.confidence) + 0.05);
        if (fact.evidence.length > prev.evidence.length) prev.evidence = fact.evidence;
        continue;
      }

      // 两轮说法不同：留更确信的那条，但整体降级，交给用户确认
      const winner = fact.confidence > prev.confidence ? { ...fact } : prev;
      merged.set(id, { ...winner, confidence: Math.min(winner.confidence, 0.7) });
    }
  }

  // 只在一轮里出现的事实 = 可能是那次采样编出来的，一律降级到待确认
  if (rounds.length > 1) {
    for (const [id, fact] of merged) {
      if ((seen.get(id) ?? 0) < rounds.length) {
        merged.set(id, { ...fact, confidence: Math.min(fact.confidence, 0.7) });
      }
    }
  }

  return [...merged.values()];
}

function sameText(a, b) {
  const norm = (text) => String(text).replace(/[\s，。、；;,.]/g, '');
  return norm(a) === norm(b);
}
