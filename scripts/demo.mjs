// 演示模式：不需要下载模型，用 mock provider 把完整界面跑起来。
// 用法：
//   npm run demo
//   npm run demo -- --port 8788
// 数据写在 data/demo.db，和正式库分开，随时可删。
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { openStore } from '../db/index.mjs';
import { upsertUser, issueToken } from '../core/auth.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const port = Number(flag('--port') ?? process.env.PORT ?? 8787);
const host = flag('--host') ?? process.env.HOST ?? '127.0.0.1';
const dbFile = path.join(HERE, '..', 'data', 'demo.db');

// 必须在加载 server 之前设置：provider 在模块初始化时读取环境变量。
process.env.ASSISTANT_LLM = 'mock';

const seed = await openStore(dbFile);
const existing = seed.get('select id, name from users order by id limit 1');
const userId = existing ? existing.id : upsertUser(seed, { name: '演示用户' });
if (existing && existing.name !== '演示用户') {
  seed.run('update users set name = ? where id = ?', ['演示用户', userId]);
}
const token = issueToken(seed, userId);
seed.close();

const { startServer } = await import('../server/index.mjs');
const { server, store, url } = await startServer({ port, host, dbFile });

const shownUrl = url.replace('0.0.0.0', '127.0.0.1');

console.log('');
console.log('演示模式：mock provider，不需要下载模型');
console.log(`打开：${shownUrl}`);
console.log(`令牌：${token}`);
console.log('数据：data/demo.db（演示数据，可随时删除）');
console.log('按 Ctrl+C 停止。');
console.log('');

const shutdown = () => {
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 800).unref();
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
