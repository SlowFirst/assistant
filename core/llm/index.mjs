// provider 工厂：默认 ollama；也支持 openai 兼容服务（llama.cpp / DeepSeek）与 mock。
import { createOllamaProvider } from './ollama.mjs';
import { createMockProvider } from './mock.mjs';
import { createOpenAiProvider } from './openai.mjs';

export function createProvider(env = process.env) {
  const kind = (env.ASSISTANT_LLM || 'ollama').toLowerCase();
  if (kind === 'mock') return createMockProvider({ delayMs: Number(env.MOCK_DELAY_MS ?? 12) });
  if (kind === 'openai') return createOpenAiProvider();
  if (kind === 'ollama') return createOllamaProvider({ model: env.ASSISTANT_MODEL || undefined });
  throw new Error(`未知的 ASSISTANT_LLM：${kind}（可选 ollama / openai / mock）`);
}

/**
 * 把底层报错翻译成能照做的提示。
 * 一定要带上实际在用的是哪个 provider / 哪个地址——否则"连不上 Ollama:11434"
 * 会在用 llama.cpp 的时候把人带偏。
 */
export function describeError(error, provider = null) {
  const message = String(error?.message ?? error);
  const where = provider?.baseUrl ? `${provider.name} @ ${provider.baseUrl}` : provider?.name ?? '模型服务';

  if (/ECONNREFUSED|fetch failed|连接被拒绝/i.test(message)) {
    if (provider?.name === 'ollama') {
      return `连不上模型服务（${where}）。先运行 \`ollama serve\`，或改用 scripts\\start-all.ps1 起本地模型。`;
    }
    return `连不上模型服务（${where}）。检查 models 是否起好：scripts\\start-all.ps1，或看 logs\\chat.err.log。`;
  }

  if (/model .* not found|pull model|不存在的模型/i.test(message)) {
    const name = message.match(/model ['"]?([^'"\s]+)['"]?/i)?.[1];
    return `模型不存在（${where}）${name ? `：${name}` : ''}。检查 start-all.ps1 里的 -m 路径，或先下载模型。`;
  }

  return message;
}
