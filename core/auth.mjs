// 鉴权：令牌只存哈希；用户按 user_id 隔离数据。
// B+ 阶段只有一个账号，但表结构与查询都按多用户写，开注册时不用返工。
import crypto from 'node:crypto';

/** 令牌只以 sha256 形式落库，明文仅存在于用户手里。 */
export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

export function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function findUserByToken(store, token) {
  if (!token) return null;
  const hash = hashToken(token);
  return store.get('select id, name from users where token_hash = ? and token_hash != ?', [hash, '']) ?? null;
}

export function countUsers(store) {
  return store.get('select count(*) as n from users').n;
}

/** 建用户；已存在同 id 时只改名。 */
export function upsertUser(store, { id, name }) {
  const now = new Date().toISOString();
  const existing = id ? store.get('select id from users where id = ?', [id]) : null;
  if (existing) {
    store.run('update users set name = ? where id = ?', [name, id]);
    return id;
  }
  return Number(store.run('insert into users(name, token_hash, created_at) values (?, ?, ?)', [name, '', now]).lastInsertRowid);
}

/** 设置/轮换访问凭证，返回明文（只此一次可见）。可传入自定义密码，否则生成随机令牌。 */
export function issueToken(store, userId, secret = null) {
  const token = secret ? String(secret) : newToken();
  store.run('update users set token_hash = ? where id = ?', [hashToken(token), userId]);
  store.save();
  return token;
}

export function isConfigured(store) {
  return Boolean(store.get("select id from users where token_hash != '' limit 1"));
}

export function touchUser(store, userId) {
  store.run('update users set last_seen_at = ? where id = ?', [new Date().toISOString(), userId]);
}

/* ---------- 登录限速：同一来源每分钟 5 次 ---------- */
const attempts = new Map();
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 5;

export function tooManyAttempts(key) {
  const now = Date.now();
  const record = attempts.get(key);
  if (!record || now - record.start > WINDOW_MS) return false;
  return record.count >= MAX_ATTEMPTS;
}

export function recordAttempt(key) {
  const now = Date.now();
  const record = attempts.get(key);
  if (!record || now - record.start > WINDOW_MS) {
    attempts.set(key, { start: now, count: 1 });
    return;
  }
  record.count += 1;
}

export function clearAttempts(key) {
  attempts.delete(key);
}
