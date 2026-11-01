// 最小 SMTP 客户端：只够发一封纯文本邮件。
// 不用第三方库（项目零依赖），QQ 邮箱走 smtp.qq.com:465 隐式 TLS。
import net from 'node:net';
import tls from 'node:tls';

class Connection {
  constructor(socket) {
    this.socket = socket;
    this.buffer = '';
    this.pending = null;
    this.error = null;

    socket.on('data', (chunk) => {
      this.buffer += chunk.toString('utf8');
      this.check();
    });
    socket.on('error', (error) => {
      this.error = error;
      this.check();
    });
    socket.on('close', () => {
      this.error ??= new Error('SMTP 连接被关闭');
      this.check();
    });
  }

  check() {
    if (!this.pending) return;

    const lines = this.buffer.split('\r\n');
    const last = lines[lines.length - 2];
    // SMTP 多行响应：中间行是 "250-"，最后一行是 "250 "
    if (!last || !/^\d{3} /.test(last)) {
      if (this.error) {
        const reject = this.pending.reject;
        this.pending = null;
        reject(this.error);
      }
      return;
    }

    const complete = lines.slice(0, -1).filter(Boolean);
    this.buffer = lines[lines.length - 1];

    const { resolve } = this.pending;
    this.pending = null;
    resolve({ code: Number(complete[0].slice(0, 3)), lines: complete });
  }

  expect(expected, step) {
    return new Promise((resolve, reject) => {
      this.pending = {
        resolve: (response) => {
          if (response.code !== expected) {
            reject(new Error(`${step} 失败：${response.lines.join(' | ')}`));
            return;
          }
          resolve(response);
        },
        reject,
      };
      this.check();
    });
  }

  write(line) {
    this.socket.write(`${line}\r\n`);
  }
}

const encodeHeader = (value) => `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
const wrap = (text, width = 76) => text.replace(/(.{1,76})/g, '$1\r\n').replace(/\r\n$/, '');

/** 组装一封纯文本邮件（正文 base64，避免中文被截断）。 */
export function buildMessage({ from, to, subject, text, date = new Date() }) {
  const body = wrap(Buffer.from(text, 'utf8').toString('base64'));
  return [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${date.toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

/**
 * 发一封信。insecure 只给测试用（跳过 TLS，连本地假服务器）。
 */
export async function sendMail({
  host,
  port = 465,
  secure = true,
  user,
  pass,
  from,
  to,
  subject,
  text,
  timeoutMs = 20000,
  insecure = false,
}) {
  if (!host || !user || !pass) throw new Error('SMTP 配置不完整（host / 账号 / 授权码）');
  if (!to) throw new Error('缺少收件人');

  const useTls = secure && !insecure;
  const socket = useTls
    ? tls.connect({ host, port, servername: host })
    : net.connect({ host, port });

  socket.setTimeout(timeoutMs, () => socket.destroy(new Error('SMTP 超时')));

  await new Promise((resolve, reject) => {
    socket.once(useTls ? 'secureConnect' : 'connect', resolve);
    socket.once('error', reject);
  });

  const conn = new Connection(socket);

  try {
    await conn.expect(220, '连接');

    const name = 'assistant.local';
    conn.write(`EHLO ${name}`);
    await conn.expect(250, 'EHLO');

    conn.write('AUTH LOGIN');
    await conn.expect(334, 'AUTH LOGIN');
    conn.write(Buffer.from(user, 'utf8').toString('base64'));
    await conn.expect(334, '用户名');
    conn.write(Buffer.from(pass, 'utf8').toString('base64'));
    await conn.expect(235, '授权码');

    conn.write(`MAIL FROM:<${from ?? user}>`);
    await conn.expect(250, 'MAIL FROM');
    conn.write(`RCPT TO:<${to}>`);
    await conn.expect(250, 'RCPT TO');

    conn.write('DATA');
    await conn.expect(354, 'DATA');

    const message = buildMessage({ from: from ?? user, to, subject, text });
    socket.write(`${message}\r\n.\r\n`);
    await conn.expect(250, '正文');

    conn.write('QUIT');
    return true;
  } finally {
    socket.end();
    setTimeout(() => socket.destroy(), 1000).unref?.();
  }
}
