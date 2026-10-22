// 生成/重置访问令牌。
// 用法：
//   npm run user:create -- --name 你的名字
//   npm run user:create -- --rotate        # 重置令牌（旧令牌立即失效）
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { openStore } from '../db/index.mjs';
import { upsertUser, issueToken, isConfigured, hashToken } from '../core/auth.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dbFile = process.env.ASSISTANT_DB || path.join(HERE, '..', 'data', 'assistant.db');

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const rotate = args.includes('--rotate');
const name = (flag('--name') ?? '我').trim() || '我';

const store = await openStore(dbFile);

// 服务在跑时，它内存里的库会在下次写入时覆盖这个文件，刚生成的令牌会丢
const port = process.env.PORT || 8787;
try {
  const probe = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(800) });
  if (probe.ok) {
    console.log('');
    console.log(`⚠ 检测到服务正在 ${port} 端口运行。`);
    console.log('  直接写库会被它覆盖：请先停止服务（scripts\\stop-all.ps1），');
    console.log('  生成令牌后再启动（scripts\\start-all.ps1）。');
    console.log('');
  }
} catch {
  /* 服务没跑，正常情况 */
}

let user = store.get('select id, name from users order by id limit 1');
if (!user) {
  const id = upsertUser(store, { name });
  user = { id, name };
} else if (user.name !== name) {
  store.run('update users set name = ? where id = ?', [name, user.id]);
  user.name = name;
}

if (isConfigured(store) && !rotate) {
  console.log(`用户「${user.name}」已经有访问令牌了。`);
  console.log('要换新令牌（旧的立即失效）： npm run user:create -- --rotate');
  store.close();
  process.exit(0);
}

const token = issueToken(store, user.id);
store.close();

console.log('');
console.log(`用户：${user.name}（id=${user.id}）`);
console.log(`令牌：${token}`);
console.log('');
console.log('把这一串贴到登录页即可。它只显示这一次——库里只存哈希，丢了只能 --rotate 重发。');
console.log('同一局域网的其他设备访问时，也在它们的登录页填这串令牌。');
