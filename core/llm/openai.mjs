// OpenAI 兼容 provider：llama.cpp 的 llama-server、DeepSeek、vLLM、LM Studio 都是这套协议。
// 用它的原因：国内拉 Ollama 的模型只有 100 多 KB/s，而 ModelScope 上的 GGUF 有 4MB/s。
const DEFAULT_BASE = process.env.ASSISTANT_OPENAI_BASE || 'http://127.0.0.1:11435/v1';
const DEFAULT_MODEL = process.env.ASSISTANT_MODEL || 'qwen2.5-1.5b-instruct';

export function createOpenAiProvider({ baseUrl = DEFAULT_BASE, model = DEFAULT_MODEL, apiKey = process.env.ASSISTANT_API_KEY } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;

  // 只有本机 llama.cpp 才认 cache_prompt；云端 API 传未知字段可能直接 400
  let isLocalEndpoint = false;
  try {
    isLocalEndpoint = ['127.0.0.1', 'localhost', '::1'].includes(new URL(baseUrl).hostname);
  } catch {
    isLocalEndpoint = false;
  }

  return {
    name: 'openai',
    model,
    baseUrl,

    async listModels() {
      const res = await fetch(`${baseUrl}/models`, {
        headers,
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error(`/v1/models ${res.status}`);
      const data = await res.json();
      return (data.data ?? []).map((m) => m.id);
    },

    async available() {
      try {
        return { ok: true, models: await this.listModels() };
      } catch (error) {
        return { ok: false, models: [], error: `连不上 ${baseUrl}（${error.cause?.code ?? error.message}）` };
      }
    },

    async *stream(messages, { signal } = {}) {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages,
          stream: true,
          temperature: 0.6,
          // 小模型容易整段复读自己上一条回答，压一下重复倾向
          repeat_penalty: 1.08,
          presence_penalty: 0.3,
          // 本地 llama.cpp：复用 prompt 前缀的 KV 缓存会出现"复读更早那轮回答"，
          // 关掉复用（多花一点 prefill 时间，换正确性）。云端 API 不认这个字段，所以只对本机加。
          ...(isLocalEndpoint ? { cache_prompt: false } : {}),
        }),
        signal,
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`${res.status}: ${body.slice(0, 200)}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (!line.startsWith('data:')) continue;

          const payload = line.slice(5).trim();
          if (payload === '[DONE]') return;

          let chunk;
          try {
            chunk = JSON.parse(payload);
          } catch {
            continue;
          }

          if (chunk.error) throw new Error(chunk.error.message ?? String(chunk.error));
          const piece = chunk.choices?.[0]?.delta?.content;
          if (piece) yield piece;
        }
      }
    },

    /** 抽取用：一次返回，尽量让模型输出 JSON。 */
    async complete(messages, { signal, json = true, maxTokens = 512, temperature = 0.2 } = {}) {
      const body = { model, messages, stream: false, temperature, max_tokens: maxTokens };
      if (json) body.response_format = { type: 'json_object' };

      let res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      });

      // 部分服务端不认 response_format，降级重试一次
      if (res.status === 400 && json) {
        delete body.response_format;
        res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal,
        });
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`${res.status}: ${text.slice(0, 200)}`);
      }

      const data = await res.json();
      return data.choices?.[0]?.message?.content ?? '';
    },
  };
}
