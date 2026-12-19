// 生成/重置访问令牌，或设置自己的访问密码。
// 用法：
//   npm run user:create -- --name 你的名字
//   npm run user:create -- --rotate                  # 重置为随机令牌（旧凭证立即失效）
//   npm run user:create -- --password "我的密码"      # 设置自定义密码（至少 8 位）
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { openStore } from '../db/index.mjs';
import { upsertUser, issueToken, isConfigured } from '../core/auth.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dbFile = process.env.ASSISTANT_DB || path.join(HERE, '..', 'data', 'assistant.db');

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const name = (flag('--name') ?? '我').trim() || '我';
const password = flag('--password');
const rotate = args.includes('--rotate') || Boolean(password);

if (password !== undefined) {
  const value = String(password).trim();
  if (value.length < 8) {
    console.error('密码至少 8 位（建议 12 位以上，不要复用其他网站的密码）。');
    process.exit(1);
  }
  if (value.length > 128) {
    console.error('密码太长（上限 128 位）。');
    process.exit(1);
  }
}

// 服务在跑时，它内存里的库会在下次写入时覆盖这个文件，刚设置的凭证会丢
const port = process.env.PORT || 8787;
try {
  const probe = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(800) });
  if (probe.ok) {
    console.error('');
    console.error(`检测到服务正在 ${port} 端口运行，现在写库会被覆盖。`);
    console.error('请先停止服务，再执行本命令，最后重新启动：');
    console.error('  powershell -ExecutionPolicy Bypass -File scripts\\stop-all.ps1');
    console.error('  npm run user:create -- --password "你的密码"');
    console.error('  npm start');
    console.error('');
    process.exit(1);
  }
} catch {
  /* 服务没跑，正常情况 */
}

const store = await openStore(dbFile);

let user = store.get('select id, name from users order by id limit 1');
if (!user) {
  const id = upsertUser(store, { name });
  user = { id, name };
} else if (user.name !== name) {
  store.run('update users set name = ? where id = ?', [name, user.id]);
  user.name = name;
}

if (isConfigured(store) && !rotate) {
  console.log(`用户「${user.name}」已经有访问凭证了。`);
  console.log('换随机令牌： npm run user:create -- --rotate');
  console.log('设置好记的密码： npm run user:create -- --password "你的密码"');
  store.close();
  process.exit(0);
}

const secret = password === undefined ? null : String(password).trim();
const value = issueToken(store, user.id, secret);
store.close();

console.log('');
console.log(`用户：${user.name}（id=${user.id}）`);
if (secret) {
  console.log('已设置访问密码。登录页输入这串密码即可，命令不会再次显示它。');
} else {
  console.log(`令牌：${value}`);
  console.log('');
  console.log('把这一串贴到登录页即可。它只显示这一次——库里只存哈希，丢了只能重置。');
}
console.log('同一局域网的其他设备访问时，也在它们的登录页填同一个凭证。');
