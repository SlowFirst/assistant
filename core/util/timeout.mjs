// 给模型调用加个上限：超时就当作没写成，用规则给的默认文案。
// 交互比措辞重要——用户在手机上不会为了一句 why 等十几秒。

export function withTimeout(promise, ms, label = 'llm') {
  let timer = null;

  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[${label}] 模型超过 ${ms}ms，改用默认文案`);
      resolve(null);
    }, ms);
    timer.unref?.();
  });

  const guarded = Promise.resolve(promise).catch((error) => {
    console.warn(`[${label}] 模型调用失败：${error.message}`);
    return null;
  });

  return Promise.race([guarded, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
