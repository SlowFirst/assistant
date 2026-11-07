// 周中调整：计划已经定了，但现实变了。
// 规则很朴素——没空就换天，不舒服就减量，不重新生成（换一份是另一回事）。

const REASONS = {
  busy: { label: '今天没空', nextDay: true },
  unwell: { label: '身体不舒服', nextDay: false },
};

const NEXT_DAY = { 周六: '周日', 周日: '周六' };

export function parseAdjustReason(reason) {
  const key = String(reason ?? '').trim();
  if (!REASONS[key]) throw Object.assign(new Error('未知的调整原因'), { status: 400 });
  return key;
}

/**
 * 返回新的 payload（不改原对象）和一句给人看的说明。
 * 只动主课那张卡：时长、强度、日期，其余卡片保持原样。
 */
export function applyAdjustment(payload, reason, now = new Date()) {
  const key = parseAdjustReason(reason);
  const slots = (payload?.slots ?? []).map((slot) => ({ ...slot }));

  const main = slots.find((slot) => slot.id === 'main') ?? slots[0];
  if (!main) throw Object.assign(new Error('这份计划没有可调整的动作'), { status: 400 });

  let note;

  if (key === 'busy') {
    main.when = NEXT_DAY[main.when] ?? '周日';
    main.why = `临时没空，这次挪到${main.when}，量不变。`;
    note = `今天没空 → 主课挪到${main.when}`;
  } else {
    const before = Number(main.minutes) || 30;
    main.minutes = Math.max(15, Math.round(before * 0.6));
    main.intensity = '轻，能不喘地说话';
    main.title = main.title.replace('（不舒服版）', '') + '（不舒服版）';
    main.why = `身体不舒服就减到 ${main.minutes} 分钟，走完就行，不用出汗。`;
    main.alternative = '如果有疼痛或发烧，直接休息，不要硬撑。';
    note = `身体不舒服 → 主课从 ${before} 分钟减到 ${main.minutes} 分钟`;
  }

  const adjustments = [...(payload?.adjustments ?? []), { reason: key, at: now.toISOString(), note }].slice(-5);

  return {
    payload: {
      ...payload,
      slots,
      adjustments,
      // 调整过的计划不算"新计划"，回访时仍然只问完成情况
      adjustedAt: now.toISOString(),
    },
    note,
  };
}
