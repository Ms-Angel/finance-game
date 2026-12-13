import {
  isCashLike,
  makeAllocation,
  makeCardPayment,
  makeExpense,
  makeIncome,
  makeOpeningBalance,
  makeTransfer,
  type TxBase,
} from './ledger';
import { FinanceError } from './money';
import type { LedgerData, Transaction, TransactionKind } from './types';

/** 從交易分錄還原出「使用者輸入的欄位」，供編輯畫面使用。 */
export interface TxFields {
  kind: TransactionKind;
  amount: number;
  date: string;
  memo?: string;
  accountId?: string; // 收入、支出、期初、轉帳轉出、繳卡費轉出
  toAccountId?: string; // 轉帳轉入、繳卡費的信用卡
  envelopeId?: string; // 支出用途、分配目標
  fromEnvelopeId?: string; // 分配來源
}

export function readTxFields(data: LedgerData, tx: Transaction): TxFields {
  const envKind = (id?: string) => data.envelopes.find((e) => e.id === id)?.kind;
  const acc = tx.postings.filter((p) => p.accountId);
  const env = tx.postings.filter((p) => p.envelopeId);
  const base = { kind: tx.kind, date: tx.date, memo: tx.memo };
  switch (tx.kind) {
    case 'income':
    case 'opening_balance':
      return { ...base, accountId: acc[0].accountId, amount: Math.abs(acc[0].amount) };
    case 'expense': {
      const spend = env.find((p) => p.amount < 0 && envKind(p.envelopeId) !== 'card_reserve');
      return { ...base, accountId: acc[0].accountId, amount: -acc[0].amount, envelopeId: spend?.envelopeId };
    }
    case 'transfer':
    case 'card_payment': {
      const from = acc.find((p) => p.amount < 0)!;
      const to = acc.find((p) => p.amount > 0)!;
      return { ...base, accountId: from.accountId, toAccountId: to.accountId, amount: to.amount };
    }
    case 'allocate': {
      const from = env.find((p) => p.amount < 0);
      const to = env.find((p) => p.amount > 0);
      return {
        ...base,
        fromEnvelopeId: from?.envelopeId,
        envelopeId: to?.envelopeId,
        amount: Math.abs((to ?? from)!.amount),
      };
    }
  }
}

/**
 * 以新欄位重建一筆交易：保留原 ID 與建立時間，其他交易不動。
 * 驗證時把原交易排除在外，所以「改小一筆分配」不會被自己卡住。
 * 修改後所有餘額由交易重新加總，不會重複計入。
 */
export function rebuildTransaction(
  data: LedgerData,
  original: Transaction,
  fields: TxFields,
  now: string,
): Transaction {
  if (original.deletedAt) throw new FinanceError('這筆交易已刪除');
  const without: LedgerData = { ...data, transactions: data.transactions.filter((t) => t.id !== original.id) };
  const base: TxBase = { id: original.id, date: fields.date, memo: fields.memo, now };
  const need = (v: string | undefined, label: string) => {
    if (!v) throw new FinanceError(`請選擇${label}`);
    return v;
  };
  let tx: Transaction;
  switch (fields.kind) {
    case 'income':
      tx = makeIncome(without, base, { accountId: need(fields.accountId, '帳戶'), amount: fields.amount });
      break;
    case 'opening_balance':
      tx = makeOpeningBalance(without, base, { accountId: need(fields.accountId, '帳戶'), amount: fields.amount });
      break;
    case 'expense':
      tx = makeExpense(without, base, {
        accountId: need(fields.accountId, '帳戶'),
        envelopeId: fields.envelopeId,
        amount: fields.amount,
      });
      break;
    case 'transfer':
      tx = makeTransfer(without, base, {
        fromAccountId: need(fields.accountId, '轉出帳戶'),
        toAccountId: need(fields.toAccountId, '轉入帳戶'),
        amount: fields.amount,
      });
      break;
    case 'card_payment':
      tx = makeCardPayment(without, base, {
        fromAccountId: need(fields.accountId, '繳款帳戶'),
        cardAccountId: need(fields.toAccountId, '信用卡'),
        amount: fields.amount,
      });
      break;
    case 'allocate':
      tx = makeAllocation(without, base, {
        fromEnvelopeId: fields.fromEnvelopeId,
        toEnvelopeId: fields.envelopeId,
        amount: fields.amount,
      });
      break;
  }
  return { ...tx, createdAt: original.createdAt, updatedAt: now };
}

/** 找出帳戶的期初餘額交易（未刪除）。 */
export function findOpeningBalance(data: LedgerData, accountId: string): Transaction | undefined {
  return data.transactions.find(
    (t) => !t.deletedAt && t.kind === 'opening_balance' && t.postings.some((p) => p.accountId === accountId),
  );
}

export function openingBalanceOf(data: LedgerData, accountId: string): number {
  const tx = findOpeningBalance(data, accountId);
  if (!tx) return 0;
  const p = tx.postings.find((x) => x.accountId === accountId)!;
  const acc = data.accounts.find((a) => a.id === accountId);
  return acc && isCashLike(acc) ? p.amount : -p.amount;
}
