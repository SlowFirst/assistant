// 假 provider：没装 Ollama 也能把 UI、SSE、持久化整条链路跑通（冒烟测试用它）。
export function createMockProvider({ model = 'mock-1', delayMs = 12 } = {}) {
  return {
    name: 'mock',
    model,

    async listModels() {
      return [model];
    },

    async available() {
      return { ok: true, models: [model] };
    },

    /**
     * 假抽取器：按关键词返回几条事实，让 P1 的管线在没有模型时也能演示。
     * 真正的抽取靠 Ollama；这里只是让 UI 有东西可看，不要当真实能力。
     */
    async complete(messages) {
      const prompt = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
      // 抽取提示里同时含"用户："和"助手："，只从用户那句话里取，避免把助手的话当依据
      const text = prompt.split('用户：')[1]?.split('助手：')[0] ?? prompt;
      const facts = [];

      const pick = (pattern) => text.match(pattern)?.[0]?.slice(0, 60) ?? '';

      if (/睡|熬夜|起床|几点起/.test(text)) {
        facts.push({
          domain: 'basics',
          key: 'sleep_schedule',
          value: '晚睡，约 1 点入睡、8 点起床',
          confidence: 0.9,
          evidence: pick(/[^。\n]*(睡|起床)[^。\n]*/),
        });
      }

      // 否定句优先判断：'基本不运动' 不能被 '运动' 命中成习惯
      if (/不(怎么|太)?(运动|锻炼)/.test(text)) {
        facts.push({
          domain: 'exercise',
          key: 'routine',
          value: '目前基本不运动',
          confidence: 0.85,
          evidence: pick(/[^。\n]*不(怎么|太)?(运动|锻炼)[^。\n]*/),
        });
      } else if (/跑|健身|游泳|骑车/.test(text)) {
        facts.push({
          domain: 'exercise',
          key: 'routine',
          value: '有运动习惯，但频率不稳定',
          confidence: 0.8,
          evidence: pick(/[^。\n]*(跑|健身|游泳|骑车)[^。\n]*/),
        });
      }

      if (/辣|过敏|不吃|忌口/.test(text)) {
        facts.push({
          domain: 'diet',
          key: 'allergies',
          value: '不能吃辣',
          confidence: 0.95,
          evidence: pick(/[^。\n]*(辣|过敏|不吃|忌口)[^。\n]*/),
        });
      }

      if (/预算|花钱|省/.test(text)) {
        facts.push({
          domain: 'money',
          key: 'weekly_budget',
          value: '每周可支配预算约 500 元',
          confidence: 0.6,
          evidence: pick(/[^。\n]*(预算|花钱|省)[^。\n]*/),
        });
      }

      return JSON.stringify({ facts });
    },

    async *stream(messages) {
      const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
      const reply =
        `（模拟回复）我收到的是：「${lastUser.slice(0, 40)}」。` +
        '当前跑的是 mock provider，用来验证流式输出、消息落库和重启后历史恢复；' +
        '装上 Ollama 后把 ASSISTANT_LLM 设为 ollama 就是真模型了。';

      for (const piece of chunk(reply, 6)) {
        if (delayMs) await sleep(delayMs);
        yield piece;
      }
    },
  };
}

function chunk(text, size) {
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
