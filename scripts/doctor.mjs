// 体检：确认运行时、数据库、模型三件事就绪，并给出可复制的修复命令。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { openStore } from '../db/index.mjs';
import { createProvider } from '../core/llm/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dbFile = process.env.ASSISTANT_DB || path.join(HERE, '..', 'data', 'assistant.db');

const RECOMMENDED = {
  chat: process.env.ASSISTANT_MODEL || 'qwen2.5:7b-instruct-q4_K_M',
  extract: 'qwen2.5:1.5b-instruct',
  embed: 'bge-m3',
};

const [major] = process.versions.node.split('.').map(Number);
const problems = [];
const notes = [];

line(`Node ${process.versions.node}`, major >= 18, '需要 >= 18');
if (major < 20) notes.push('Node 18 可用，但 P1 之后建议升到 20 或 22（内置 sqlite、性能更好）');

const store = await openStore(dbFile);
const counts = {
  conversations: store.get('select count(*) as n from conversations').n,
  messages: store.get('select count(*) as n from messages').n,
  facts: store.get('select count(*) as n from profile_facts').n,
};
store.close();
line(`数据库 ${dbFile}`, fs.existsSync(dbFile), `${counts.conversations} 会话 / ${counts.messages} 消息 / ${counts.facts} 条档案`);

const provider = createProvider();
const available = await provider.available();

if (provider.name === 'mock') {
  notes.push('当前用 mock provider：可以用 ASSISTANT_LLM=mock 演示，但没有真实回复能力');
} else if (!available.ok) {
  line(`Ollama (${provider.name})`, false, available.error ?? '连接失败');
  problems.push('先安装并启动 Ollama：https://ollama.com/download ，然后运行 ollama serve');
} else {
  line(`${provider.name} 已连接`, true, `${available.models.length} 个模型`);

  if (provider.name === 'ollama') {
    const has = (name) => available.models.some((m) => m === name || m.startsWith(`${name}:`));
    for (const [role, model] of Object.entries(RECOMMENDED)) {
      const ok = has(model);
      line(`  ${role} 模型 ${model}`, ok, ok ? '已安装' : `缺失 → ollama pull ${model}`);
      if (!ok) problems.push(`ollama pull ${model}`);
    }
  }
}

console.log('');
for (const note of notes) console.log(`提示：${note}`);

if (problems.length) {
  console.log('\n需要处理：');
  for (const problem of problems) console.log(`  - ${problem}`);
  process.exitCode = 1;
} else {
  console.log('\n一切就绪，运行 npm start 后在浏览器打开 http://127.0.0.1:8787');
}

function line(label, ok, detail = '') {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
}
