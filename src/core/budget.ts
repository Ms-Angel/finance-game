import { assertInt, FinanceError } from './money';

/**
 * F02：每日預算的累計差額（觀察值，不移動任何資金）。
 * 回傳每一天結束後的累計差額。
 */
export function cumulativeDailyDiff(dailyBudget: number, spentPerDay: number[]): number[] {
  assertInt(dailyBudget, '每日預算');
  let acc = 0;
  return spentPerDay.map((spent) => {
    assertInt(spent, '實支');
    acc += dailyBudget - spent;
    return acc;
  });
}

/**
 * 【草案，待使用者確認】把每週額 W 以整數元分到每一天的「累計取整法」。
 * 第 i 天（從 1 起算）額度 ＝ floor(W×i÷7) − floor(W×(i−1)÷7)，第 8 天起循環。
 * 任意完整 7 天加總剛好等於 W；過渡週 N 天取前 N 天加總。
 */
export function weeklyToDailyAmounts(weekly: number, days: number): number[] {
  assertInt(weekly, '每週預算');
  if (weekly < 0) throw new FinanceError('每週預算不能為負');
  if (!Number.isInteger(days) || days < 1) throw new FinanceError('天數必須是正整數');
  const out: number[] = [];
  for (let d = 0; d < days; d++) {
    const i = (d % 7) + 1;
    out.push(Math.floor((weekly * i) / 7) - Math.floor((weekly * (i - 1)) / 7));
  }
  return out;
}

export function periodBudget(weekly: number, days: number): number {
  return weeklyToDailyAmounts(weekly, days).reduce((s, n) => s + n, 0);
}
