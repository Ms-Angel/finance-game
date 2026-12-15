/**
 * V0.4：週結餘「存到目標」與獎勵資格（F03a–c、F07a–f）。
 *
 * - 一個結算週的結餘＝快照中各用途「預算 − 已用」的合計（超支的用途會抵掉其他用途的結餘）。
 * - 結餘可以分次存，存入是一筆 allocate 交易，ref＝'surplus:<結算 ID>'：
 *   來源用途（或未分配）減少、目標或撲滿增加，實體帳戶總額不變。
 * - 獎勵資格不另存數字：每次都從帳本中「仍有效的結餘存入」重新加總。
 *   因此修改、刪除、換目標、還原備份、重開 App 都不會重複發，也不會漏扣。
 * - 點數＝每個結算週以「該週有效存入合計」套用該週綁定的點價版本，不是逐筆計算，
 *   所以一次存完和分次存，得到的點數相同。
 */
import { activeTransactions, computeBalances, type TxBase } from './ledger';
import { assertPositiveInt, FinanceError, isDateString } from './money';
import type { LedgerData, Posting, Transaction, WeekSettlement } from './types';

export const surplusRef = (s: Pick<WeekSettlement, 'id'>) => `surplus:${s.id}`;
export const isSurplusDeposit = (tx: Transaction) => tx.kind === 'allocate' && !!tx.ref?.startsWith('surplus:');

/** 結餘存入的來源。envelopeId 為空＝從未分配存。 */
export interface SourcePart {
  envelopeId?: string;
  amount: number;
}

export interface DepositInfo {
  tx: Transaction;
  toEnvelopeId: string;
  amount: number;
  sources: SourcePart[];
}

export function settlementOf(data: LedgerData, tx: Transaction): WeekSettlement | undefined {
  if (!isSurplusDeposit(tx)) return undefined;
  const id = tx.ref!.slice('surplus:'.length);
  return data.settlements.find((s) => s.id === id);
}

/** 拆解一筆結餘存入：目標、金額、各來源（來源順序：用途分帳在前，未分配在後）。 */
export function readDeposit(tx: Transaction): DepositInfo {
  const target = tx.postings.find((p) => p.amount > 0 && p.envelopeId);
  if (!target) throw new FinanceError('結餘存入資料錯誤');
  const sources: SourcePart[] = tx.postings
    .filter((p) => p.amount < 0 && p.envelopeId)
    .map((p) => ({ envelopeId: p.envelopeId, amount: -p.amount }));
  const fromEnvelopes = sources.reduce((s, p) => s + p.amount, 0);
  if (target.amount > fromEnvelopes) sources.push({ amount: target.amount - fromEnvelopes });
  return { tx, toEnvelopeId: target.envelopeId!, amount: target.amount, sources };
}

/** 某結算週仍有效的結餘存入。 */
export function depositsOf(data: LedgerData, s: WeekSettlement): Transaction[] {
  const ref = surplusRef(s);
  return activeTransactions(data.transactions).filter((t) => t.ref === ref);
}

/** 結算週的結餘（含超支抵減，最低 0）。 */
export function weekSurplus(s: WeekSettlement): number {
  return Math.max(0, s.lines.reduce((sum, l) => sum + l.budget - l.spent, 0));
}

/** 這週已有效存入的金額（＝獎勵資格基數）。 */
export function depositedIn(data: LedgerData, s: WeekSettlement): number {
  return depositsOf(data, s).reduce((sum, t) => sum + readDeposit(t).amount, 0);
}

/** 這週還能存的金額（同一筆結餘不能存兩次）。 */
export function depositable(data: LedgerData, s: WeekSettlement): number {
  return Math.max(0, weekSurplus(s) - depositedIn(data, s));
}

/** 各用途還能當來源的金額：min(該用途剩餘結餘, 目前可動用)，依結算清單順序。 */
export function sourceCaps(data: LedgerData, s: WeekSettlement): { envelopeId: string; cap: number }[] {
  const bal = computeBalances(data);
  const used = new Map<string, number>();
  for (const t of depositsOf(data, s))
    for (const p of t.postings) if (p.amount < 0 && p.envelopeId) used.set(p.envelopeId, (used.get(p.envelopeId) ?? 0) - p.amount);
  return s.lines
    .filter((l) => data.envelopes.some((e) => e.id === l.envelopeId && !e.archivedAt))
    .map((l) => {
      const left = l.budget - l.spent - (used.get(l.envelopeId) ?? 0);
      const avail = bal.envelope.get(l.envelopeId) ?? 0;
      return { envelopeId: l.envelopeId, cap: Math.max(0, Math.min(left, avail)) };
    })
    .filter((x) => x.cap > 0);
}

export type SourceMode = 'auto' | 'unassigned';

/**
 * 決定這筆存入的錢從哪裡來。
 * auto：依清單順序從有結餘的用途扣，每類最多扣到「剩餘結餘」與「可動用」的較低者。
 * unassigned：從未分配存，同樣占用這週的可存額。
 */
export function planSources(data: LedgerData, s: WeekSettlement, amount: number, mode: SourceMode): SourcePart[] {
  if (mode === 'unassigned') {
    const un = computeBalances(data).unassigned;
    if (un < amount) throw new FinanceError(`未分配只有 ${Math.max(0, un)} 元`);
    return [{ amount }];
  }
  const out: SourcePart[] = [];
  let need = amount;
  for (const c of sourceCaps(data, s)) {
    if (!need) break;
    const take = Math.min(c.cap, need);
    out.push({ envelopeId: c.envelopeId, amount: take });
    need -= take;
  }
  if (need > 0) {
    const have = amount - need;
    throw new FinanceError(`用途分帳裡的結餘目前只有 ${have} 元可以存，可以改成「從未分配存」`);
  }
  return out;
}

function checkTarget(data: LedgerData, toEnvelopeId: string) {
  const to = data.envelopes.find((e) => e.id === toEnvelopeId);
  if (!to || to.archivedAt || (to.kind !== 'piggy' && to.kind !== 'goal')) throw new FinanceError('結餘只能存進撲滿或儲蓄目標');
  return to;
}

function checkAmount(data: LedgerData, s: WeekSettlement, amount: number) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new FinanceError('請輸入大於 0 的整數金額');
  assertPositiveInt(amount);
  const max = depositable(data, s);
  if (!max) throw new FinanceError('這週沒有可存的結餘');
  if (amount > max) throw new FinanceError(`這週最多還能存 ${max} 元`);
}

function buildPostings(sources: SourcePart[], toEnvelopeId: string): Posting[] {
  const total = sources.reduce((a, p) => a + p.amount, 0);
  return [
    ...sources.filter((p) => p.envelopeId && p.amount).map((p) => ({ envelopeId: p.envelopeId, amount: -p.amount })),
    { envelopeId: toEnvelopeId, amount: total },
  ];
}

/** F03：把結算週的結餘存到目標或撲滿。base.id 就是這次操作的唯一編號。 */
export function makeSurplusDeposit(
  data: LedgerData,
  base: TxBase,
  p: { settlementId: string; toEnvelopeId: string; amount: number; from?: SourceMode },
): Transaction {
  const s = data.settlements.find((x) => x.id === p.settlementId);
  if (!s) throw new FinanceError('找不到這次結算');
  checkTarget(data, p.toEnvelopeId);
  checkAmount(data, s, p.amount);
  const sources = planSources(data, s, p.amount, p.from ?? 'auto');
  if (!isDateString(base.date)) throw new FinanceError('日期格式錯誤');
  const tx: Transaction = {
    id: base.id,
    date: base.date,
    kind: 'allocate',
    createdAt: base.now,
    updatedAt: base.now,
    postings: buildPostings(sources, p.toEnvelopeId),
    ref: surplusRef(s),
  };
  if (base.memo?.trim()) tx.memo = base.memo.trim();
  return tx;
}

function without(data: LedgerData, txId: string): LedgerData {
  return { ...data, transactions: data.transactions.filter((t) => t.id !== txId) };
}

/** 撲滿裡的錢若已被提領，就無法完整沖回，提示要先存回的差額。 */
function checkReversible(data: LedgerData, envelopeId: string, reduce: number) {
  if (reduce <= 0) return;
  const env = data.envelopes.find((e) => e.id === envelopeId);
  const bal = computeBalances(data).envelope.get(envelopeId) ?? 0;
  if (bal < reduce)
    throw new FinanceError(`「${env?.name ?? '撲滿'}」目前只剩 ${bal} 元，已提領的部分請先存回 ${reduce - bal} 元再更正`);
}

/**
 * F07d／F07e 誤記更正：改金額或換目標。
 * - 調低：來源從後面開始退回（先退未分配，再退清單後面的用途）。
 * - 調高：重新檢查這週可存額與來源可動用。
 * - 只換目標：來源不變，只調整兩個撲滿。
 */
export function reviseSurplusDeposit(
  data: LedgerData,
  tx: Transaction,
  p: { amount: number; toEnvelopeId: string },
  now: string,
): Transaction {
  const s = settlementOf(data, tx);
  if (!s || tx.deletedAt) throw new FinanceError('找不到這筆結餘存入');
  const old = readDeposit(tx);
  checkTarget(data, p.toEnvelopeId);
  const rest = without(data, tx.id);
  checkAmount(rest, s, p.amount);
  let sources: SourcePart[];
  if (p.amount <= old.amount) {
    sources = old.sources.map((x) => ({ ...x }));
    let cut = old.amount - p.amount;
    for (let i = sources.length - 1; i >= 0 && cut > 0; i--) {
      const c = Math.min(cut, sources[i].amount);
      sources[i].amount -= c;
      cut -= c;
    }
    sources = sources.filter((x) => x.amount > 0);
  } else {
    const usedUnassigned = old.sources.some((x) => !x.envelopeId);
    sources = planSources(rest, s, p.amount, usedUnassigned && old.sources.length === 1 ? 'unassigned' : 'auto');
  }
  // 原目標要能沖回：同目標只沖回差額，換目標要整筆沖回。
  checkReversible(data, old.toEnvelopeId, old.toEnvelopeId === p.toEnvelopeId ? old.amount - p.amount : old.amount);
  return { ...tx, postings: buildPostings(sources, p.toEnvelopeId), updatedAt: now };
}

/** 刪除一筆結餘存入前檢查撲滿的錢還在。 */
export function checkDepositDeletable(data: LedgerData, tx: Transaction) {
  const d = readDeposit(tx);
  checkReversible(data, d.toEnvelopeId, d.amount);
}

// ───────────────────────── 獎勵資格與點數 ─────────────────────────

/** 點價版本（Week 03 定案）。points 以「一週有效存入合計」計算。 */
export interface PointPricing {
  version: string;
  points: (weeklyDeposit: number) => number;
}

/** 測試用點價：每 10 元 1 點（無條件捨去）。正式點價 Week 03 定。 */
export const TEST_PRICING: PointPricing = { version: 'test-1', points: (a) => Math.floor(a / 10) };

/** 每日結餘存入（ref＝'daily:<日期>'）：在這週裡存的，算這週的獎勵資格。 */
export function dailyDepositedIn(data: LedgerData, start: string, end: string): number {
  return activeTransactions(data.transactions)
    .filter((t) => t.kind === 'allocate' && t.ref?.startsWith('daily:') && t.date >= start && t.date <= end)
    .reduce((sum, t) => sum + readDeposit(t).amount, 0);
}

export interface WeekEligibility {
  settlement: WeekSettlement;
  surplus: number;
  deposited: number;
  remaining: number;
}

export function eligibilityByWeek(data: LedgerData): WeekEligibility[] {
  return [...data.settlements]
    .sort((a, b) => a.periodStart.localeCompare(b.periodStart))
    .map((s) => {
      const weekly = depositedIn(data, s);
      const deposited = weekly + dailyDepositedIn(data, s.periodStart, s.periodEnd);
      const surplus = weekSurplus(s);
      // 每日存入已在當天扣掉預算，不占週結餘的可存額
      return { settlement: s, surplus, deposited, remaining: Math.max(0, surplus - weekly) };
    });
}

/** 全部累積的獎勵資格（元）。 */
export function totalEligible(data: LedgerData): number {
  const settled = eligibilityByWeek(data).reduce((a, w) => a + w.deposited, 0);
  const inSettled = (d: string) => data.settlements.some((s) => s.periodStart <= d && s.periodEnd >= d);
  const open = activeTransactions(data.transactions)
    .filter((t) => t.kind === 'allocate' && t.ref?.startsWith('daily:') && !inSettled(t.date))
    .reduce((sum, t) => sum + readDeposit(t).amount, 0);
  return settled + open;
}

/**
 * 已賺點數：每個結算週用它綁定的點價版本計算；沒有綁定（尚未定價）的週不產生點數。
 * 可用點數＝已賺點數 − 商城購買紀錄的扣點（Week 03 加入購買紀錄）。
 */
export function earnedPoints(data: LedgerData, pricings: PointPricing[]): number {
  const byVersion = new Map(pricings.map((p) => [p.version, p]));
  let total = 0;
  for (const w of eligibilityByWeek(data)) {
    const pricing = w.settlement.pricingVersion ? byVersion.get(w.settlement.pricingVersion) : undefined;
    if (pricing) total += pricing.points(w.deposited);
  }
  return total;
}

/**
 * 啟用點價版本：之後結算的週綁定這個版本；尚未綁定的舊週也綁上。已綁定的週保持原版本。
 * 重複啟用同一版本不會有任何變動。
 */
export function activatePricing(data: LedgerData, version: string, now: string) {
  const settlements = data.settlements.filter((s) => !s.pricingVersion).map((s) => ({ ...s, pricingVersion: version }));
  const meta = data.meta.pricingVersion === version ? undefined : { ...data.meta, pricingVersion: version, lastModifiedAt: now };
  return { meta, settlements };
}
