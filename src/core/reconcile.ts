/**
 * 逐戶對帳：每個實際帳戶自己的流水（轉入／轉出／付款／收入）與每筆之後的餘額，
 * 讓使用者拿 App 的數字一筆一筆跟銀行的交易明細核對。
 * 用途調撥（分帳之間）不動任何帳戶，不會出現在帳戶流水裡。
 */
import { activeTransactions } from './ledger';
import type { LedgerData, Transaction } from './types';

export interface AccountFlow {
  /** 這筆讓帳戶增加（正）或減少（負）多少 */
  delta: number;
  /** 這筆之後的帳戶餘額 */
  balanceAfter: number;
  /** 轉帳、繳卡費的對應帳戶 */
  counterpartId?: string;
  direction: 'in' | 'out';
}

/** 依日期、建立時間排序，算出每筆之後的餘額（txId → 流水資訊）。 */
export function accountFlows(data: Pick<LedgerData, 'transactions'>, accountId: string): Map<string, AccountFlow> {
  const txs = activeTransactions(data.transactions)
    .filter((t) => t.postings.some((p) => p.accountId === accountId))
    .sort((a, b) => (a.date === b.date ? a.createdAt.localeCompare(b.createdAt) : a.date.localeCompare(b.date)));
  const out = new Map<string, AccountFlow>();
  let bal = 0;
  for (const t of txs) {
    const delta = t.postings.filter((p) => p.accountId === accountId).reduce((s, p) => s + p.amount, 0);
    bal += delta;
    out.set(t.id, { delta, balanceAfter: bal, counterpartId: counterpart(t, accountId), direction: delta >= 0 ? 'in' : 'out' });
  }
  return out;
}

function counterpart(t: Transaction, accountId: string): string | undefined {
  return t.postings.find((p) => p.accountId && p.accountId !== accountId)?.accountId;
}

/** 一段期間內，這個帳戶的轉入合計與轉出合計（含收入、付款）。 */
export function accountTotals(flows: Map<string, AccountFlow>, txs: Transaction[]): { in: number; out: number } {
  let i = 0;
  let o = 0;
  for (const t of txs) {
    const f = flows.get(t.id);
    if (!f) continue;
    if (f.delta >= 0) i += f.delta;
    else o -= f.delta;
  }
  return { in: i, out: o };
}

/** 交易是否會出現在銀行流水上（動到實際帳戶）；用途調撥、預算調整只在 App 裡。 */
export const isBankFlow = (t: Transaction) => t.postings.some((p) => p.accountId);
