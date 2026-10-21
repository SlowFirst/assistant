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

export function describeError(error) {
  const message = String(error?.message ?? error);
  if (/ECONNREFUSED|fetch failed/i.test(message)) {
    return '连不上 Ollama（127.0.0.1:11434）。先运行 `ollama serve`，或临时用 ASSISTANT_LLM=mock 启动。';
  }
  if (/model .* not found|pull model/i.test(message)) {
    return `模型不存在。先运行 \`ollama pull ${message.match(/model "([^"]+)"/)?.[1] ?? 'qwen2.5:7b-instruct-q4_K_M'}\`。`;
  }
  return message;
}
