// Ollama provider：走 /api/chat 的流式 NDJSON。
// 默认模型按本机 4GB 显存选 7B（部分卸载到 CPU），抽取模型另外配。

const DEFAULT_HOST = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
const DEFAULT_MODEL = process.env.ASSISTANT_MODEL || 'qwen2.5:7b-instruct-q4_K_M';

export function createOllamaProvider({ host = DEFAULT_HOST, model = DEFAULT_MODEL } = {}) {
  return {
    name: 'ollama',
    model,
    baseUrl: host,

    async listModels() {
      try {
        const res = await fetch(`${host}/api/tags`, { signal: AbortSignal.timeout(2500) });
        if (!res.ok) throw new Error(`ollama /api/tags ${res.status}`);
        const data = await res.json();
        return (data.models ?? []).map((m) => m.name);
      } catch (error) {
        const code = error.cause?.code ?? error.code ?? '';
        throw new Error(`连不上 ${host}${code ? `（${code}）` : ''}: ${error.message}`);
      }
    },

    async available() {
      try {
        const models = await this.listModels();
        return { ok: true, models };
      } catch (error) {
        return { ok: false, models: [], error: error.message };
      }
    },

    /** 一次性返回（抽取用）：要求模型输出 JSON。 */
    async complete(messages, { signal, model = this.model, json = true } = {}) {
      const res = await fetch(`${host}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          messages,
          stream: false,
          ...(json ? { format: 'json' } : {}),
          options: { temperature: 0.2, num_ctx: 4096 },
        }),
        signal,
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`ollama ${res.status}: ${body.slice(0, 200)}`);
      }

      const data = await res.json();
      return data.message?.content ?? '';
    },

    /** 产出增量文本块，而不是整段。 */
    async *stream(messages, { signal } = {}) {
      const res = await fetch(`${host}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          messages,
          stream: true,
          options: { temperature: 0.6, num_ctx: 4096 },
        }),
        signal,
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`ollama ${res.status}: ${body.slice(0, 200)}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        let idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line) continue;

          let chunk;
          try {
            chunk = JSON.parse(line);
          } catch {
            continue; // 半行/脏行，跳过
          }

          if (chunk.error) throw new Error(chunk.error);
          const piece = chunk.message?.content;
          if (piece) yield piece;
          if (chunk.done) return;
        }
      }
    },
  };
}
