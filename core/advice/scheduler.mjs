// 定时器：每周到点给每个用户生成一份计划。启动时先补一次（服务停过也不怕）。
import { generateRunAdvice } from './run.mjs';
import { weekKey } from './store.mjs';
import { isDue, nextRunAt, parseSchedule } from './schedule.mjs';

export function startAdviceScheduler({ store, provider, logger = console, intervalMs = 60_000, schedule = parseSchedule() }) {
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
      if (!isDue(now, schedule)) return;

      const week = weekKey(now);
      const users = store.all("select id from users where token_hash != ''");

      for (const user of users) {
        const exists = store.get(
          "select id from advice where user_id = ? and kind = 'run_week' and week_key = ?",
          [user.id, week],
        );
        if (exists) continue;

        try {
          const advice = await generateRunAdvice({ store, userId: user.id, provider, now });
          logger.log(`[advice] 已为 user=${user.id} 自动生成 ${week} 的计划（${advice.slots.length} 张卡）`);
        } catch (error) {
          logger.warn(`[advice] user=${user.id} 自动生成失败：${error.message}`);
        }
      }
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

function pad(value) {
  return String(value).padStart(2, '0');
}

function format(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
