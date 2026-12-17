/**
 * 每日達標回顧（第 2 批角色陪伴）：隔天回頭看某一天的日常預算。
 *
 * 規則（Wind 12/17）：
 * - 用交易日期歸屬支出。實際支出 ≤ 當日預算就算達標，剛好花完也算。
 * - 那天沒有支出紀錄：顯示「沒有支出紀錄」，不發徽記。
 * - 那天沒有設定預算，或還沒開始使用（第一筆紀錄之前、第一次設定預算之前）：略過，不判定。
 * - 結果每次都從交易重算：補記或修改那天的交易後自動更新；不發積分，所以也不會扣積分。
 *
 * 多個日常用途時，以「當天各用途預算合計」對「當天各用途實際支出合計」判定，並列出每個用途。
 */
import { dayStatus } from './plan';
import { activeTransactions } from './ledger';
import { periodFor, budgetLines } from './week';
import type { LedgerData } from './types';

export interface DayReviewLine {
  envelopeId: string;
  name: string;
  budget: number;
  spent: number;
}

export type DayReview =
  | { kind: 'skip'; date: string; reason: 'no-budget' | 'not-started' }
  | { kind: 'no-spending'; date: string; budget: number; lines: DayReviewLine[] }
  | { kind: 'result'; date: string; budget: number; spent: number; achieved: boolean; over: number; lines: DayReviewLine[] };

const SPENDING = new Set(['expense', 'installment_bill']);

export function dayReview(data: LedgerData, date: string): DayReview {
  const txs = activeTransactions(data.transactions);
  const first = txs.reduce((m, t) => (t.date < m ? t.date : m), '9999-99-99');
  if (first === '9999-99-99' || date < first) return { kind: 'skip', date, reason: 'not-started' };

  const period = periodFor(data.weekConfigs, date);
  const lines: DayReviewLine[] = [];
  for (const l of budgetLines(data, period)) {
    const st = dayStatus(data, l.envelope.id, date);
    if (!st || st.beforeSetup || st.budget <= 0) continue;
    lines.push({ envelopeId: l.envelope.id, name: l.envelope.name, budget: st.budget, spent: st.spent });
  }
  if (!lines.length) return { kind: 'skip', date, reason: 'no-budget' };

  const ids = new Set(lines.map((x) => x.envelopeId));
  const hasSpending = txs.some((t) => t.date === date && SPENDING.has(t.kind) && t.postings.some((p) => p.envelopeId && ids.has(p.envelopeId)));
  const budget = lines.reduce((s, x) => s + x.budget, 0);
  if (!hasSpending) return { kind: 'no-spending', date, budget, lines };
  const spent = lines.reduce((s, x) => s + x.spent, 0);
  return { kind: 'result', date, budget, spent, achieved: spent <= budget, over: Math.max(0, spent - budget), lines };
}
