// 发一封测试邮件，验证 SMTP 配置是否可用。
// 用法：npm run notify:test
import '../core/env.mjs';
import { notifyConfig, describeNotify, sendNotification } from '../core/notify/index.mjs';

const config = notifyConfig();
console.log(`通知渠道：${describeNotify(config)}`);

if (!config.enabled) {
  console.log('');
  console.log('还没配好。在项目根目录建一个 .env（参考 .env.example）：');
  console.log('  ASSISTANT_NOTIFY=email');
  console.log('  ASSISTANT_SMTP_USER=你的QQ邮箱@qq.com');
  console.log('  ASSISTANT_SMTP_PASS=邮箱授权码（不是登录密码）');
  console.log('  ASSISTANT_NOTIFY_TO=你的QQ邮箱@qq.com');
  process.exit(1);
}

console.log(`SMTP：${config.host}:${config.port}  发件人：${config.user}`);

try {
  await sendNotification(config, {
    subject: '小助：测试邮件',
    text: [
      '如果你看到这封邮件，说明通知已经通了。',
      '',
      '以后只会在三件事发生时收到：',
      '  1. 周五晚上新计划生成',
      '  2. 上周计划还没回访',
      '  3. 每周一晚上的复盘',
      '',
      '其它时间不会打扰。',
      '',
      '下面这个链接就是你以后收到的那种：',
      `${config.url}/advice.html`,
      '',
      '在手机上点一下试试——能打开就说明远程访问也通了。',
    ].join('\n'),
  });
  console.log(`已发送 → ${config.to}，去手机上看看（可能要等十几秒）。`);
} catch (error) {
  console.error(`发送失败：${error.message}`);
  console.error('常见原因：授权码填成了登录密码 / 邮箱没开 SMTP / 网络拦截 465 端口。');
  process.exit(1);
}
