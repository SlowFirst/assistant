// 通知：目前只支持邮件（QQ 邮箱 SMTP）。
// 设计约束：邮件只写"有事发生"，不放健康信息——邮件会落在服务商服务器上。
import { sendMail } from './smtp.mjs';

export function notifyConfig(env = process.env) {
  const channel = String(env.ASSISTANT_NOTIFY ?? 'off').toLowerCase();
  const config = {
    channel,
    host: env.ASSISTANT_SMTP_HOST ?? 'smtp.qq.com',
    port: Number(env.ASSISTANT_SMTP_PORT ?? 465),
    user: env.ASSISTANT_SMTP_USER ?? '',
    pass: env.ASSISTANT_SMTP_PASS ?? '',
    to: env.ASSISTANT_NOTIFY_TO ?? '',
    url: (env.ASSISTANT_PUBLIC_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, ''),
  };

  config.enabled = channel === 'email' && Boolean(config.user && config.pass && config.to);
  return config;
}

export function describeNotify(config) {
  if (config.channel === 'off') return '未开启';
  if (!config.enabled) return '邮件通知配置不完整（需要 SMTP 账号、授权码、收件人）';
  return `邮件 → ${config.to}`;
}

export async function sendNotification(config, { subject, text }) {
  if (!config.enabled) return { sent: false, reason: '通知未开启或配置不完整' };

  await sendMail({
    host: config.host,
    port: config.port,
    user: config.user,
    pass: config.pass,
    to: config.to,
    subject,
    text,
  });

  return { sent: true };
}

/** 计划生成好了。内容刻意含糊：不写伤病、体重这些。 */
export function adviceMessage(advice, url) {
  const count = advice?.slots?.length ?? 0;
  return {
    subject: '小助：本周计划已经生成',
    text: [
      `本周计划准备好了，共 ${count} 个动作。`,
      '',
      `打开看看：${url}/advice.html`,
      '',
      '看完可以选「采纳这份」，不满意就「换一个」。',
    ].join('\n'),
  };
}

/** 上周计划还没回访。 */
export function checkinMessage(advice, url) {
  const slots = advice?.payload?.slots ?? [];
  const planLines = slots.map(
    (slot) => `  · ${slot.title}${slot.when ? `（${slot.when}）` : ''} ${slot.minutes ?? ''} 分钟`,
  );

  return {
    subject: '小助：上周的计划还没回访',
    text: [
      advice?.week_key ? `${advice.week_key} 的计划还没告诉我做得怎么样。` : '上周的计划还没告诉我做得怎么样。',
      ...(planLines.length ? ['', '当时安排的是：', ...planLines] : []),
      '',
      `花 10 秒点一下：${url}/advice.html`,
      '',
      '做完了、做了一部分、没做，点哪个都行——这会影响下周给你的量。',
    ].join('\n'),
  };
}

/** 每周复盘：把上周的计划、结果、对比讲清楚。 */
export function reviewMessage(review, url) {
  return {
    subject: review.subject,
    text: [review.text, '', `打开看看：${url}/advice.html`].join('\n'),
  };
}

/** 去重登记：同一 (user, kind, ref) 只发一次。 */
export function wasSent(store, userId, kind, ref) {
  return Boolean(
    store.get('select id from notifications where user_id = ? and kind = ? and ref = ?', [userId, kind, ref]),
  );
}

export function markSent(store, userId, kind, ref) {
  const exists = store.get('select id from notifications where user_id = ? and kind = ? and ref = ?', [
    userId,
    kind,
    ref,
  ]);
  if (exists) return false;

  store.run('insert into notifications(user_id, kind, ref, sent_at) values (?, ?, ?, ?)', [
    userId,
    kind,
    ref,
    new Date().toISOString(),
  ]);
  store.save();
  return true;
}
