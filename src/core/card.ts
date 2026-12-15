/**
 * Week 02：信用卡結帳週期、分期（方案 B）、提前清償、退款與繳費缺口（D3、D4，F04、F05）。
 *
 * 分錄設計（餘額仍一律由分錄加總）：
 * - 分期消費 installment_purchase：信用卡 −總額。不動任何分帳，不占用預算。
 * - 分期入帳 installment_bill（每期在帳單日）：用途分帳 −該期、待繳卡費準備 +該期。
 *   每期只在入帳那週占用一次預算。
 * - 繳卡費 card_payment：銀行 −x、信用卡 +x、準備 −x。不再扣用途預算。
 */
import { addDays, monthDay, ym } from './dates';
import { activeTransactions, computeBalances, isCashLike, reserveEnvelopeFor, type TxBase } from './ledger';
import { assertPositiveInt, FinanceError, isDateString } from './money';
import type { Account, InstallmentPeriod, InstallmentPlan, LedgerData, Posting, Transaction } from './types';

// ───────────────────────── 結帳日與繳款日 ─────────────────────────

function cardDays(card: Account) {
  const sd = card.card?.statementDay;
  return sd ? { statementDay: sd, dueDay: card.card?.dueDay } : null;
}

export function validateCardDays(statementDay?: number, dueDay?: number) {
  for (const [v, label] of [
    [statementDay, '結帳日'],
    [dueDay, '繳款日'],
  ] as const) {
    if (v !== undefined && (!Number.isInteger(v) || v < 1 || v > 31)) throw new FinanceError(`${label}要在 1–31 號之間`);
  }
}

/** 某日當天或之後的第一個結帳日（月份沒有那天時取月底）。 */
export function statementOnOrAfter(statementDay: number, date: string): string {
  const [y, m] = ym(date);
  const here = monthDay(y, m, statementDay);
  return here >= date ? here : monthDay(y, m + 1, statementDay);
}

/** 某日當天或之前的最後一個結帳日。 */
export function statementOnOrBefore(statementDay: number, date: string): string {
  const [y, m] = ym(date);
  const here = monthDay(y, m, statementDay);
  return here <= date ? here : monthDay(y, m - 1, statementDay);
}

/** 結帳日對應的繳款日：結帳日之後第一個「每月 dueDay 號」。 */
export function dueDateFor(statementDate: string, dueDay: number): string {
  const [y, m] = ym(statementDate);
  const here = monthDay(y, m, dueDay);
  return here > statementDate ? here : monthDay(y, m + 1, dueDay);
}

// ───────────────────────── 分期計畫 ─────────────────────────

/**
 * D3：第一期是購買日（含）之後的第一個結帳日，之後每月一期。
 * 不整除時餘數放第一期：10,000 ÷ 3 ＝ 3,334／3,333／3,333。
 */
export function buildSchedule(total: number, count: number, purchaseDate: string, statementDay: number): InstallmentPeriod[] {
  const base = Math.floor(total / count);
  const first = statementOnOrAfter(statementDay, purchaseDate);
  const [y, m] = ym(first);
  return Array.from({ length: count }, (_, i) => ({
    seq: i + 1,
    billDate: i === 0 ? first : monthDay(y, m + i, statementDay),
    amount: i === 0 ? total - base * (count - 1) : base,
  }));
}

export const installmentRef = (planId: string) => `installment:${planId}`;

export function unbilledOf(plan: InstallmentPlan): number {
  return plan.schedule.filter((s) => !s.billedTxId).reduce((a, s) => a + s.amount, 0);
}

export function billedOf(plan: InstallmentPlan): number {
  return plan.schedule.filter((s) => s.billedTxId).reduce((a, s) => a + s.amount, 0);
}

function findCard(data: LedgerData, id: string): Account {
  const a = data.accounts.find((x) => x.id === id);
  if (!a || a.kind !== 'credit_card') throw new FinanceError('請選擇信用卡');
  if (a.archivedAt) throw new FinanceError(`「${a.name}」已封存`);
  return a;
}

/** 建立分期消費：一筆只記卡債總額的交易＋分期計畫。 */
export function makeInstallmentPurchase(
  data: LedgerData,
  base: TxBase,
  p: { planId: string; cardAccountId: string; envelopeId: string; total: number; count: number },
): { tx: Transaction; plan: InstallmentPlan } {
  assertPositiveInt(p.total);
  if (!Number.isInteger(p.count) || p.count < 2 || p.count > 60) throw new FinanceError('分期期數要在 2–60 期之間');
  if (p.total < p.count) throw new FinanceError('每期至少 1 元');
  const card = findCard(data, p.cardAccountId);
  const days = cardDays(card);
  if (!days) throw new FinanceError(`請先設定「${card.name}」的結帳日`);
  const env = data.envelopes.find((e) => e.id === p.envelopeId);
  if (!env || env.archivedAt || env.kind === 'card_reserve') throw new FinanceError('請選擇用途分帳');
  reserveEnvelopeFor(data, card.id);
  if (!isDateString(base.date)) throw new FinanceError('日期格式錯誤');
  const tx: Transaction = {
    id: base.id,
    date: base.date,
    kind: 'installment_purchase',
    createdAt: base.now,
    updatedAt: base.now,
    postings: [{ accountId: card.id, amount: -p.total }],
    ref: installmentRef(p.planId),
  };
  if (base.memo?.trim()) tx.memo = base.memo.trim();
  const plan: InstallmentPlan = {
    id: p.planId,
    cardAccountId: card.id,
    envelopeId: env.id,
    purchaseTxId: tx.id,
    purchaseDate: base.date,
    total: p.total,
    count: p.count,
    createdAt: base.now,
    schedule: buildSchedule(p.total, p.count, base.date, days.statementDay),
    refundTxIds: [],
  };
  if (tx.memo) plan.memo = tx.memo;
  return { tx, plan };
}

function billTx(data: LedgerData, plan: InstallmentPlan, p: { id: string; date: string; amount: number; now: string; memo: string }): Transaction {
  const reserve = reserveEnvelopeFor(data, plan.cardAccountId);
  return {
    id: p.id,
    date: p.date,
    kind: 'installment_bill',
    memo: p.memo,
    createdAt: p.now,
    updatedAt: p.now,
    postings: [
      { envelopeId: plan.envelopeId, amount: -p.amount },
      { envelopeId: reserve.id, amount: p.amount },
    ],
    ref: installmentRef(plan.id),
  };
}

const planLabel = (plan: InstallmentPlan) => plan.memo ?? '分期';

/**
 * 到期的分期入帳：帳單日已到、還沒入帳的各期，各產生一筆入帳交易（日期＝帳單日）。
 * App 開啟或每次記帳後自動執行；已入帳的不會重複產生。
 */
export function dueInstallmentBills(
  data: LedgerData,
  today: string,
  newId: () => string,
  now: string,
): { transactions: Transaction[]; installments: InstallmentPlan[] } {
  const transactions: Transaction[] = [];
  const installments: InstallmentPlan[] = [];
  for (const plan of data.installments) {
    if (plan.closedAt || !isLivePlan(data, plan)) continue;
    let changed = false;
    const schedule = plan.schedule.map((s) => {
      if (s.billedTxId || s.billDate > today || s.amount === 0) return s;
      const tx = billTx(data, plan, {
        id: newId(),
        date: s.billDate,
        amount: s.amount,
        now,
        memo: `${planLabel(plan)} 第 ${s.seq}/${plan.count} 期`,
      });
      transactions.push(tx);
      changed = true;
      return { ...s, billedTxId: tx.id };
    });
    if (changed) installments.push(closeIfDone({ ...plan, schedule }, now));
  }
  return { transactions, installments };
}

/** 分期消費那筆交易被刪除時，計畫視為取消（不再入帳）。 */
export function isLivePlan(data: LedgerData, plan: InstallmentPlan): boolean {
  const tx = data.transactions.find((t) => t.id === plan.purchaseTxId);
  return !!tx && !tx.deletedAt;
}

function closeIfDone(plan: InstallmentPlan, now: string): InstallmentPlan {
  return unbilledOf(plan) === 0 && !plan.closedAt ? { ...plan, closedAt: now } : plan;
}

/** D3 提前清償：剩下還沒入帳的各期，今天一次轉成本期待繳，當週一次占用預算。 */
export function makeEarlyPayoff(
  data: LedgerData,
  planId: string,
  base: TxBase,
): { tx: Transaction; plan: InstallmentPlan } {
  const plan = data.installments.find((x) => x.id === planId);
  if (!plan || plan.closedAt || !isLivePlan(data, plan)) throw new FinanceError('找不到進行中的分期');
  const left = unbilledOf(plan);
  if (!left) throw new FinanceError('這筆分期已經全部入帳');
  const tx = billTx(data, plan, {
    id: base.id,
    date: base.date,
    amount: left,
    now: base.now,
    memo: `${planLabel(plan)} 提前清償`,
  });
  const schedule = plan.schedule.map((s) => (s.billedTxId ? s : { ...s, billedTxId: tx.id }));
  return { tx, plan: closeIfDone({ ...plan, schedule }, base.now) };
}

/**
 * D3 分期退款：先沖還沒入帳的期數（從最後一期往前減），再沖已入帳的期數。
 * - 未入帳部分：只減少卡債與未來應付，不動預算。
 * - 已入帳部分：把預算還給用途分帳，並從待繳卡費準備移出（準備不會變負，超過的部分留在卡上抵用）。
 */
export function makeInstallmentRefund(
  data: LedgerData,
  planId: string,
  base: TxBase,
  amount: number,
): { tx: Transaction; plan: InstallmentPlan } {
  assertPositiveInt(amount);
  const plan = data.installments.find((x) => x.id === planId);
  if (!plan || !isLivePlan(data, plan)) throw new FinanceError('找不到這筆分期');
  const refunded = refundedOf(data, plan);
  const max = plan.total - refunded;
  if (amount > max) throw new FinanceError(`這筆分期最多還能退 ${max} 元`);
  let fromUnbilled = Math.min(amount, unbilledOf(plan));
  const fromBilled = amount - fromUnbilled;
  const schedule = [...plan.schedule].map((s) => ({ ...s }));
  for (let i = schedule.length - 1; i >= 0 && fromUnbilled > 0; i--) {
    const s = schedule[i];
    if (s.billedTxId) continue;
    const cut = Math.min(s.amount, fromUnbilled);
    s.amount -= cut;
    fromUnbilled -= cut;
  }
  const reserve = reserveEnvelopeFor(data, plan.cardAccountId);
  const released = Math.min(fromBilled, Math.max(0, computeBalances(data).envelope.get(reserve.id) ?? 0));
  const postings: Posting[] = [{ accountId: plan.cardAccountId, amount }];
  if (released) postings.push({ envelopeId: plan.envelopeId, amount: released }, { envelopeId: reserve.id, amount: -released });
  const tx: Transaction = {
    id: base.id,
    date: base.date,
    kind: 'refund',
    memo: base.memo?.trim() || `${planLabel(plan)} 退款`,
    createdAt: base.now,
    updatedAt: base.now,
    postings,
    ref: installmentRef(plan.id),
  };
  const next = closeIfDone({ ...plan, schedule, refundTxIds: [...plan.refundTxIds, tx.id] }, base.now);
  return { tx, plan: next };
}

export function refundedOf(data: LedgerData, plan: InstallmentPlan): number {
  return plan.refundTxIds.reduce((sum, id) => {
    const t = data.transactions.find((x) => x.id === id && !x.deletedAt);
    return sum + (t?.postings.find((p) => p.accountId === plan.cardAccountId)?.amount ?? 0);
  }, 0);
}

/**
 * 一般退款（非分期）：
 * - 現金／銀行：帳戶 +x，預算還給用途分帳 +x。
 * - 信用卡：卡債 −x，用途分帳 +x 並從待繳卡費準備移出（準備不足時只還能移出的部分）。
 */
export function makeRefund(
  data: LedgerData,
  base: TxBase,
  p: { accountId: string; envelopeId?: string; amount: number },
): Transaction {
  assertPositiveInt(p.amount);
  const a = data.accounts.find((x) => x.id === p.accountId && !x.archivedAt);
  if (!a) throw new FinanceError('找不到帳戶');
  const env = p.envelopeId ? data.envelopes.find((e) => e.id === p.envelopeId && !e.archivedAt) : undefined;
  if (p.envelopeId && (!env || env.kind === 'card_reserve')) throw new FinanceError('請選擇用途分帳');
  const postings: Posting[] = [{ accountId: a.id, amount: p.amount }];
  if (isCashLike(a)) {
    if (env) postings.push({ envelopeId: env.id, amount: p.amount });
  } else {
    const reserve = reserveEnvelopeFor(data, a.id);
    const released = Math.min(p.amount, Math.max(0, computeBalances(data).envelope.get(reserve.id) ?? 0));
    if (released) {
      if (env) postings.push({ envelopeId: env.id, amount: released });
      postings.push({ envelopeId: reserve.id, amount: -released });
    }
  }
  if (!isDateString(base.date)) throw new FinanceError('日期格式錯誤');
  const tx: Transaction = { id: base.id, date: base.date, kind: 'refund', createdAt: base.now, updatedAt: base.now, postings };
  if (base.memo?.trim()) tx.memo = base.memo.trim();
  return tx;
}

// ───────────────────────── 卡片狀態 ─────────────────────────

export interface CardStatus {
  /** 總未清償（含未來分期） */
  debt: number;
  /** 本期待繳：已出帳、還沒繳的金額 */
  billedDue: number;
  /** 上次結帳日後的一般消費（下次帳單才會出現） */
  newCharges: number;
  /** 未來分期：還沒入帳的各期合計 */
  futureInstallments: number;
  /** 待繳卡費準備 */
  reserve: number;
  lastStatement?: string;
  dueDate?: string;
  nextStatement?: string;
  /** 本期待繳超過準備的缺口（繳費時要從其他分帳補） */
  shortfall: number;
  /** 可繳總額＝本期待繳＋未出帳（未來分期請用提前清償） */
  payable: number;
}

/**
 * 某日最多可繳：取「那天當時」與「目前」兩者較小的值。
 * 前者排除那天之後才刷的卡，後者排除之後已經繳掉的部分，避免溢繳。
 * billed＝其中屬於本期待繳的部分，early＝提前還款（未出帳）的部分。
 */
export function payableOn(data: LedgerData, cardId: string, date: string): { billed: number; early: number; total: number } {
  const then = cardStatus(data, cardId, date);
  const now = cardStatus(data, cardId, '9999-12-31');
  const total = Math.max(0, Math.min(then.payable, now.payable));
  const billed = Math.min(then.billedDue, total);
  return { billed, early: total - billed, total };
}

const AUTO_PAYMENT_MEMO = ['本期繳款', '提前還款', '本期繳款＋提前還款'];

/** 這筆繳款怎麼分：先抵本期待繳，其餘是提前還款。 */
export function paymentKind(billed: number, amount: number): string {
  if (billed <= 0) return '提前還款';
  return amount <= billed ? '本期繳款' : '本期繳款＋提前還款';
}

/** 只看某日（含）以前的交易：繳款日期之後才發生的刷卡不能算進那天的可繳額。 */
export function ledgerAsOf(data: LedgerData, date: string): LedgerData {
  return { ...data, transactions: data.transactions.filter((t) => t.date <= date) };
}

/** 某日當時還沒入帳的分期：入帳交易在那天之後，或還沒入帳。 */
function unbilledAsOf(data: LedgerData, plan: InstallmentPlan, date: string): number {
  if (plan.purchaseDate > date) return 0;
  return plan.schedule
    .filter((s) => {
      const t = s.billedTxId ? data.transactions.find((x) => x.id === s.billedTxId && !x.deletedAt) : undefined;
      return !(t && t.date <= date);
    })
    .reduce((a, s) => a + s.amount, 0);
}

/** 卡片在某一天的狀態（只看那天以前的交易）。 */
export function cardStatus(full: LedgerData, cardId: string, today: string): CardStatus {
  const card = full.accounts.find((a) => a.id === cardId);
  if (!card || card.kind !== 'credit_card') throw new FinanceError('請選擇信用卡');
  const data = ledgerAsOf(full, today);
  const bal = computeBalances(data);
  const debt = 0 - (bal.account.get(cardId) ?? 0);
  const futureInstallments = full.installments
    .filter((p) => p.cardAccountId === cardId && isLivePlan(full, p))
    .reduce((s, p) => s + unbilledAsOf(full, p, today), 0);
  const reserve = bal.envelope.get(reserveEnvelopeFor(data, cardId).id) ?? 0;
  const days = cardDays(card);
  let newCharges = 0;
  let lastStatement: string | undefined;
  let dueDate: string | undefined;
  let nextStatement: string | undefined;
  if (days) {
    lastStatement = statementOnOrBefore(days.statementDay, today);
    nextStatement = statementOnOrAfter(days.statementDay, addDays(today, 1));
    if (days.dueDay) dueDate = dueDateFor(lastStatement, days.dueDay);
    for (const tx of activeTransactions(data.transactions)) {
      if (tx.date <= lastStatement || (tx.kind !== 'expense' && tx.kind !== 'refund')) continue;
      for (const p of tx.postings) if (p.accountId === cardId) newCharges -= p.amount;
    }
    newCharges = Math.max(0, newCharges);
  }
  // 三區加總必須等於總未清償：先付掉的部分從未出帳扣，每筆只算一次。
  newCharges = Math.min(newCharges, Math.max(0, debt - futureInstallments));
  const billedDue = Math.max(0, debt - futureInstallments - newCharges);
  return {
    debt,
    billedDue,
    newCharges,
    futureInstallments,
    reserve,
    lastStatement,
    dueDate,
    nextStatement,
    shortfall: Math.max(0, billedDue - reserve),
    payable: Math.max(0, debt - futureInstallments),
  };
}

/**
 * D4 繳卡費。最多可繳「總未清償 − 未來分期」（未來分期請用提前清償）。
 * 繳費超過待繳卡費準備時，差額要指定從哪個分帳或未分配補（coverFrom：分帳 ID 或 'unassigned'）。
 */
export function makeCardPaymentCovered(
  data: LedgerData,
  base: TxBase,
  p: { fromAccountId: string; cardAccountId: string; amount: number; coverFrom?: string },
): Transaction {
  assertPositiveInt(p.amount);
  const from = data.accounts.find((a) => a.id === p.fromAccountId && !a.archivedAt);
  if (!from || !isCashLike(from)) throw new FinanceError('請從現金或銀行帳戶繳款');
  const card = findCard(data, p.cardAccountId);
  const bal = computeBalances(data);
  if (!isDateString(base.date)) throw new FinanceError('日期格式錯誤');
  const debt = 0 - (bal.account.get(card.id) ?? 0);
  const future = data.installments
    .filter((x) => x.cardAccountId === card.id && isLivePlan(data, x))
    .reduce((s, x) => s + unbilledOf(x), 0);
  const on = payableOn(data, card.id, base.date);
  if (p.amount > on.total) {
    const laterCharges = on.total < debt - future;
    throw new FinanceError(
      laterCharges
        ? `${Number(base.date.slice(5, 7))}/${Number(base.date.slice(8))} 這張卡最多可繳 ${on.total} 元；之後才刷的卡不能算進這天`
        : future
          ? `這張卡目前最多可繳 ${Math.max(0, on.total)} 元；未來分期請用「提前清償」`
          : `這張卡目前只欠 ${debt} 元`,
    );
  }
  const reserve = reserveEnvelopeFor(data, card.id);
  const reserveBal = Math.max(0, bal.envelope.get(reserve.id) ?? 0);
  const short = Math.max(0, p.amount - reserveBal);
  const postings: Posting[] = [
    { accountId: from.id, amount: -p.amount },
    { accountId: card.id, amount: p.amount },
    { envelopeId: reserve.id, amount: -(p.amount - short) },
  ];
  if (short) {
    if (!p.coverFrom) throw new FinanceError(`待繳卡費準備只有 ${reserveBal} 元，缺口 ${short} 元，請選擇從哪裡補`);
    if (p.coverFrom === 'unassigned') {
      // 未分配 ＝ 現金 − 分帳；銀行減少 x、準備只減少 x − 缺口，未分配自然減少缺口。
      if (bal.unassigned < short) throw new FinanceError(`未分配只有 ${bal.unassigned} 元`);
    } else {
      const env = data.envelopes.find((e) => e.id === p.coverFrom && !e.archivedAt);
      if (!env || env.kind === 'card_reserve') throw new FinanceError('請選擇補足缺口的分帳');
      const avail = bal.envelope.get(env.id) ?? 0;
      if (avail < short) throw new FinanceError(`「${env.name}」可動用只有 ${avail} 元`);
      postings.push({ envelopeId: env.id, amount: -short });
    }
  }
  if (!isDateString(base.date)) throw new FinanceError('日期格式錯誤');
  const tx: Transaction = {
    id: base.id,
    date: base.date,
    kind: 'card_payment',
    createdAt: base.now,
    updatedAt: base.now,
    postings: postings.filter((x) => x.amount !== 0),
  };
  // 自動產生的說明（本期繳款／提前還款）在修改金額或日期時重新判斷
  const memo = base.memo?.trim();
  tx.memo = memo && !AUTO_PAYMENT_MEMO.includes(memo) ? memo : paymentKind(on.billed, p.amount);
  return tx;
}
