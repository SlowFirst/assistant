// 定时器：每周到点生成计划；生成后发提醒邮件；每天催回访；每周一出一份复盘。
// 启动时先补一次（服务停过也不怕）。
import { generateRunAdvice } from './run.mjs';
import { pendingCheckin, weekKey } from './store.mjs';
import { buildWeeklyReview } from './review.mjs';
import { isDue, nextRunAt, parseSchedule, parseReviewSchedule } from './schedule.mjs';
import {
  notifyConfig,
  sendNotification,
  adviceMessage,
  checkinMessage,
  reviewMessage,
  markSent,
  wasSent,
} from '../notify/index.mjs';

export function startAdviceScheduler({
  store,
  provider,
  logger = console,
  intervalMs = 60_000,
  schedule = parseSchedule(),
  reviewSchedule = parseReviewSchedule(),
  notify = notifyConfig(),
}) {
  if (!schedule.enabled) {
    logger.log('[advice] 定时生成已关闭（ASSISTANT_ADVICE_AUTO=off）');
    return { stop() {}, tick: async () => {} };
  }

  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;

    try {
      const now = new Date();
      const users = store.all("select id from users where token_hash != ''");

      if (isDue(now, schedule)) {
        await generateForDueUsers({ store, provider, logger, now, users, schedule, notify });
      }

      await remindCheckins({ store, logger, now, users, notify });
      await sendWeeklyReviews({ store, logger, now, users, notify, reviewSchedule });
    } catch (error) {
      logger.warn('[advice] 定时检查出错：', error.message);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.(); // 不要因为它让进程退不出去

  // 启动即补一次：关机错过了周五，开机后仍然会给
  tick();

  logger.log(`[advice] 定时生成：每周 ${schedule.weekday} ${pad(schedule.hour)}:${pad(schedule.minute)}，下次在 ${format(nextRunAt(new Date(), schedule))}`);

  return { stop: () => clearInterval(timer), tick };
}

async function generateForDueUsers({ store, provider, logger, now, users, notify }) {
  const week = weekKey(now);

  for (const user of users) {
    const exists = store.get(
      "select id from advice where user_id = ? and kind = 'run_week' and week_key = ?",
      [user.id, week],
    );
    if (exists) continue;

    try {
      const advice = await generateRunAdvice({ store, userId: user.id, provider, now });
      logger.log(`[advice] 已为 user=${user.id} 自动生成 ${week} 的计划（${advice.slots.length} 张卡）`);

      // 生成成功才发信；发不出去也不影响计划本身
      if (notify.enabled && !wasSent(store, user.id, 'advice_run', String(advice.id))) {
        try {
          await sendNotification(notify, adviceMessage(advice, notify.url));
          markSent(store, user.id, 'advice_run', String(advice.id));
          logger.log(`[notify] 已发送计划提醒给 user=${user.id}`);
        } catch (error) {
          logger.warn(`[notify] 计划提醒发送失败：${error.message}`);
        }
      }
    } catch (error) {
      logger.warn(`[advice] user=${user.id} 自动生成失败：${error.message}`);
    }
  }
}

/** 每天白天提醒一次：上周的计划还没回访。晚上和深夜不发。 */
async function remindCheckins({ store, logger, now, users, notify }) {
  if (!notify.enabled) return;

  const hour = now.getHours();
  if (hour < 8 || hour >= 21) return;

  for (const user of users) {
    const pending = pendingCheckin(store, user.id, now);
    if (!pending) continue;

    // 每份计划只催一次；发成功才记账，发失败下一分钟还会重试
    if (wasSent(store, user.id, 'checkin_remind', String(pending.id))) continue;

    try {
      await sendNotification(notify, checkinMessage(pending, notify.url));
      markSent(store, user.id, 'checkin_remind', String(pending.id));
      logger.log(`[notify] 已发送回访提醒给 user=${user.id}（${pending.week_key}）`);
    } catch (error) {
      logger.warn(`[notify] 回访提醒发送失败：${error.message}`);
    }
  }
}

/** 每周一晚上：把上一周结个账。 */
async function sendWeeklyReviews({ store, logger, now, users, notify, reviewSchedule }) {
  if (!notify.enabled || !reviewSchedule?.enabled) return;
  if (!isDue(now, reviewSchedule)) return;

  for (const user of users) {
    const review = buildWeeklyReview(store, user.id, { now });
    if (!review) continue;
    if (wasSent(store, user.id, 'weekly_review', review.week)) continue;

    try {
      await sendNotification(notify, reviewMessage(review, notify.url));
      markSent(store, user.id, 'weekly_review', review.week);
      logger.log(`[notify] 已发送 ${review.week} 周复盘给 user=${user.id}`);
    } catch (error) {
      logger.warn(`[notify] 周复盘发送失败：${error.message}`);
    }
  }
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function format(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
