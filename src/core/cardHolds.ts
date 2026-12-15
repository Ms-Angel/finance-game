/**
 * 已留作繳卡費：刷卡後，用途的錢留在原帳戶（優先預計繳款帳戶），轉成這張卡的卡費預留。
 * - 已留＝各帳戶裡這張卡的卡費預留合計。
 * - 要準備＝目前卡債扣掉未來分期（本期待繳＋未出帳）。
 * - 還差＝要準備 − 已留。用途的錢不夠時刷卡會產生還差，使用者選從哪個帳戶的待安排或用途補。
 */
import { cardStatus } from './card';
import { computeHolds, heldIn, type HoldView } from './holds';
import { findAccount, isCashLike, reserveEnvelopeFor, validateTransaction, type TxBase } from './ledger';
import { assertPositiveInt, FinanceError, isDateString } from './money';
import type { LedgerData, Posting, Transaction } from './types';

export interface CardReserve {
  reserveId: string;
  /** 各帳戶已留的金額（大於 0 的） */
  held: { accountId: string; amount: number }[];
  heldTotal: number;
  need: number;
  short: number;
  payFromAccountId?: string;
}

export function cardReserve(data: LedgerData, cardId: string, view: HoldView = computeHolds(data)): CardReserve {
  const card = findAccount(data, cardId);
  const reserve = data.envelopes.find((e) => e.kind === 'card_reserve' && e.cardAccountId === cardId);
  const held = data.accounts
    .filter(isCashLike)
    .map((a) => ({ accountId: a.id, amount: reserve ? heldIn(view, a.id, reserve.id) : 0 }))
    .filter((x) => x.amount > 0);
  const heldTotal = held.reduce((s, x) => s + x.amount, 0);
  const st = cardStatus(data, cardId, '9999-12-31');
  const need = Math.max(0, st.debt - st.futureInstallments);
  const plan = data.accounts.find((a) => a.id === card.card?.payFromAccountId && !a.archivedAt);
  return { reserveId: reserve?.id ?? '', held, heldTotal, need, short: Math.max(0, need - heldTotal), payFromAccountId: plan?.id };
}

/** 補卡費預留：從某帳戶的待安排（或該帳戶裡的某個用途）撥進這張卡的卡費預留。銀行餘額不變。 */
export function makeReserveTopUp(
  data: LedgerData,
  base: TxBase,
  p: { cardAccountId: string; accountId: string; envelopeId?: string; amount: number },
): Transaction {
  assertPositiveInt(p.amount);
  if (!isDateString(base.date)) throw new FinanceError('日期格式錯誤');
  const card = findAccount(data, p.cardAccountId);
  if (card.kind !== 'credit_card') throw new FinanceError('請選擇信用卡');
  const acc = findAccount(data, p.accountId);
  if (!isCashLike(acc)) throw new FinanceError('請選擇現金或銀行帳戶');
  const view = computeHolds(data);
  const cr = cardReserve(data, card.id, view);
  if (p.amount > cr.short) throw new FinanceError(`${card.name}卡費還差 ${cr.short} 元`);
  const reserve = reserveEnvelopeFor(data, card.id);
  const postings: Posting[] = [{ envelopeId: reserve.id, amount: p.amount, holdAccountId: acc.id }];
  if (p.envelopeId) {
    const env = data.envelopes.find((e) => e.id === p.envelopeId && !e.archivedAt);
    if (!env || env.kind === 'card_reserve') throw new FinanceError('請選擇用途');
    const avail = heldIn(view, acc.id, env.id);
    if (avail < p.amount) throw new FinanceError(`「${acc.name}」裡的${env.name}只有 ${Math.max(0, avail)} 元`);
    postings.push({ envelopeId: env.id, amount: -p.amount, holdAccountId: acc.id });
  } else {
    const free = view.free.get(acc.id) ?? 0;
    if (free < p.amount) throw new FinanceError(`「${acc.name}」的待安排只有 ${Math.max(0, free)} 元`);
  }
  // 刷卡時用途不夠的部分（卡費預留與用途超支各留一筆未歸屬）：補足後兩筆一起抵銷
  const loose = Math.min(p.amount, Math.max(0, view.unheld.get(reserve.id) ?? 0));
  if (loose) {
    postings.push({ envelopeId: reserve.id, amount: -loose });
    let left = loose;
    const over = data.envelopes
      .filter((e) => e.kind !== 'card_reserve' && (view.unheld.get(e.id) ?? 0) < 0)
      .sort((a, b) => (view.unheld.get(a.id) ?? 0) - (view.unheld.get(b.id) ?? 0));
    for (const e of over) {
      if (!left) break;
      const c = Math.min(left, -(view.unheld.get(e.id) ?? 0));
      postings.push({ envelopeId: e.id, amount: c });
      left -= c;
    }
  }
  const tx: Transaction = {
    id: base.id,
    date: base.date,
    kind: 'allocate',
    createdAt: base.now,
    updatedAt: base.now,
    postings,
    memo: base.memo?.trim() || `補${card.name}卡費預留`,
    ref: 'reserve:topup',
    holdsFixed: true,
  };
  validateTransaction(tx);
  return tx;
}
