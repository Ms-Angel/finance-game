/**
 * Week 02：週起始日、過渡週、每週預算與週結算、補記差額（D1、D2、D5，F03、F06）。
 * 只產生資料與交易草稿，不直接寫入；寫入由 LedgerService 負責。
 */
import { weeklyToDailyAmounts } from './budget';
import { addDays, diffDays, maxDate, weekday } from './dates';
import { activeTransactions, computeBalances, makeAllocation, type TxBase } from './ledger';
import { assertInt, FinanceError, isDateString } from './money';
import type {
  BudgetRule,
  Envelope,
  LedgerData,
  SettlementLine,
  Transaction,
  WeekConfig,
  WeekSettlement,
} from './types';

// ───────────────────────── 週與過渡週 ─────────────────────────

/** 沒有任何設定時：週一起算。 */
export const DEFAULT_WEEK_CONFIG: WeekConfig = {
  id: 'default',
  startDay: 1,
  effectiveFrom: '1970-01-05', // 週一
  createdAt: '1970-01-01T00:00:00.000Z',
};

export interface Period {
  start: string;
  end: string;
  days: number;
  /** 不是 7 天的期間（改週起始日產生的過渡週） */
  transition: boolean;
}

function liveConfigs(configs: WeekConfig[]): WeekConfig[] {
  return [DEFAULT_WEEK_CONFIG, ...configs.filter((c) => !c.cancelledAt)].sort(
    (a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.createdAt.localeCompare(b.createdAt),
  );
}

/** 某天所屬的週（或過渡週）。 */
export function periodFor(configs: WeekConfig[], date: string): Period {
  const all = liveConfigs(configs);
  let cur = all[0];
  for (const c of all) if (c.effectiveFrom <= date) cur = c;
  const back = (weekday(date) - cur.startDay + 7) % 7;
  const weekStart = addDays(date, -back);
  const start = date >= cur.effectiveFrom ? maxDate(weekStart, cur.effectiveFrom) : weekStart;
  let end = addDays(weekStart, 6);
  const next = all.find((c) => c.effectiveFrom > date);
  if (next && next.effectiveFrom <= end) end = addDays(next.effectiveFrom, -1);
  const days = diffDays(start, end) + 1;
  return { start, end, days, transition: days !== 7 };
}

export interface WeekStartChange {
  config: WeekConfig;
  /** 目前這週結束後到新起始日前的過渡週；剛好銜接時為 null */
  transition: Period | null;
  /** 被取代、要標記取消的待生效設定 */
  cancel: WeekConfig[];
}

/**
 * D2：改週起始日。目前這週照舊結束，下一天起到新起始日前一天為過渡週（1–6 天），
 * 之後才是新的完整週。已結算週不會被重切。
 */
export function planWeekStartChange(
  configs: WeekConfig[],
  today: string,
  startDay: number,
  p: { id: string; now: string },
): WeekStartChange {
  if (!Number.isInteger(startDay) || startDay < 0 || startDay > 6) throw new FinanceError('週起始日錯誤');
  const pending = configs.filter((c) => !c.cancelledAt && c.effectiveFrom > today);
  const settled = configs.filter((c) => !c.cancelledAt && c.effectiveFrom <= today);
  const current = periodFor(settled, today);
  const curStart = liveConfigs(settled).filter((c) => c.effectiveFrom <= today).pop()!.startDay;
  if (curStart === startDay && pending.length === 0) throw new FinanceError('週起始日沒有改變');
  let eff = addDays(current.end, 1);
  while (weekday(eff) !== startDay) eff = addDays(eff, 1);
  const tStart = addDays(current.end, 1);
  const transition =
    eff > tStart ? { start: tStart, end: addDays(eff, -1), days: diffDays(tStart, eff), transition: true } : null;
  return {
    config: { id: p.id, startDay, effectiveFrom: eff, createdAt: p.now },
    transition,
    cancel: pending.map((c) => ({ ...c, cancelledAt: p.now })),
  };
}

/** 目前（含待生效）的週起始日 */
export function currentStartDay(configs: WeekConfig[], today: string): { now: number; pending?: WeekConfig } {
  const live = liveConfigs(configs);
  const nowCfg = live.filter((c) => c.effectiveFrom <= today).pop()!;
  const pending = live.filter((c) => c.effectiveFrom > today).pop();
  return { now: nowCfg.startDay, pending };
}

// ───────────────────────── 預算規則 ─────────────────────────

/** 某分帳在某週適用的規則：生效日不晚於週起始日中最新的一條。 */
export function ruleFor(rules: BudgetRule[], envelopeId: string, periodStart: string): BudgetRule | undefined {
  let best: BudgetRule | undefined;
  for (const r of rules) {
    if (r.envelopeId !== envelopeId || r.effectiveFrom > periodStart) continue;
    if (!best || r.effectiveFrom > best.effectiveFrom || (r.effectiveFrom === best.effectiveFrom && r.createdAt > best.createdAt))
      best = r;
  }
  return best && best.amount > 0 ? best : undefined;
}

/**
 * D1：一段期間的預算。
 * - 每週額 W：累計取整法分到每天，N 天取前 N 天加總（完整 7 天剛好是 W）。
 * - 每日額 D：D × N。
 */
export function budgetForPeriod(rule: BudgetRule | undefined, days: number): number {
  if (!rule) return 0;
  return rule.mode === 'daily' ? rule.amount * days : weeklyToDailyAmounts(rule.amount, days).reduce((s, n) => s + n, 0);
}

export function makeBudgetRule(
  envelope: Envelope,
  p: { id: string; now: string; mode: 'weekly' | 'daily'; amount: number; effectiveFrom: string },
): BudgetRule {
  assertInt(p.amount, '預算');
  if (p.amount < 0) throw new FinanceError('預算不能為負');
  if (envelope.kind !== 'spending') throw new FinanceError('只有用途分帳可以設定每週預算');
  if (!isDateString(p.effectiveFrom)) throw new FinanceError('日期格式錯誤');
  return { id: p.id, envelopeId: envelope.id, mode: p.mode, amount: p.amount, effectiveFrom: p.effectiveFrom, createdAt: p.now };
}

// ───────────────────────── 已用與週摘要 ─────────────────────────

/** 會占用用途預算的交易：一般支出、分期入帳、退款（負的占用）。 */
const SPEND_KINDS = new Set<Transaction['kind']>(['expense', 'installment_bill', 'refund']);

/** 某用途分帳在期間內實際占用的預算（退款會扣回）。 */
export function spentIn(data: Pick<LedgerData, 'transactions'>, envelopeId: string, start: string, end: string): number {
  let spent = 0;
  for (const tx of activeTransactions(data.transactions)) {
    if (!SPEND_KINDS.has(tx.kind) || tx.date < start || tx.date > end) continue;
    for (const p of tx.postings) if (p.envelopeId === envelopeId) spent -= p.amount;
  }
  return spent;
}

export interface BudgetLine {
  envelope: Envelope;
  rule: BudgetRule;
  budget: number;
  spent: number;
  remaining: number;
}

export function budgetLines(data: LedgerData, period: Period): BudgetLine[] {
  const out: BudgetLine[] = [];
  for (const e of data.envelopes) {
    if (e.archivedAt || e.kind !== 'spending') continue;
    const rule = ruleFor(data.budgetRules, e.id, period.start);
    if (!rule) continue;
    const budget = budgetForPeriod(rule, period.days);
    const spent = spentIn(data, e.id, period.start, period.end);
    out.push({ envelope: e, rule, budget, spent, remaining: budget - spent });
  }
  return out;
}

// ───────────────────────── 週結算 ─────────────────────────

export function lastSettlement(data: LedgerData): WeekSettlement | undefined {
  return [...data.settlements].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd)).pop();
}

/** 已結束、還沒結算、且有設定預算的期間（由舊到新，最多 max 個）。 */
export function unsettledPeriods(data: LedgerData, today: string, max = 12): Period[] {
  if (!data.budgetRules.some((r) => r.amount > 0)) return [];
  const last = lastSettlement(data);
  const firstRule = data.budgetRules.map((r) => r.effectiveFrom).sort()[0];
  let d = last ? addDays(last.periodEnd, 1) : periodFor(data.weekConfigs, firstRule).start;
  const out: Period[] = [];
  let guard = 0;
  while (guard++ < 520) {
    const p = periodFor(data.weekConfigs, d);
    if (p.end >= today) break;
    if (budgetLines(data, p).length) out.push(p);
    if (out.length >= max) break;
    d = addDays(p.end, 1);
  }
  return out;
}

/** 結算一個已結束的期間：存下當時的預算與已用（快照，之後不重算）。 */
export function makeSettlement(data: LedgerData, period: Period, today: string, p: { id: string; now: string }): WeekSettlement {
  if (period.end >= today) throw new FinanceError('這週還沒結束，不能結算');
  if (data.settlements.some((s) => s.periodStart <= period.end && s.periodEnd >= period.start))
    throw new FinanceError('這週已經結算過了');
  const first = unsettledPeriods(data, today, 1)[0];
  if (first && first.start < period.start) throw new FinanceError('請先結算較早的週');
  const lines: SettlementLine[] = budgetLines(data, period).map((l) => ({
    envelopeId: l.envelope.id,
    budget: l.budget,
    spent: l.spent,
  }));
  return { id: p.id, periodStart: period.start, periodEnd: period.end, days: period.days, settledAt: p.now, lines, reviews: [] };
}

export const settlementRef = (s: WeekSettlement, envelopeId: string) => `settlement:${s.id}:${envelopeId}`;

/** 這週結餘已轉出多少（轉撲滿、轉目標）。 */
export function transferredFrom(data: LedgerData, s: WeekSettlement, envelopeId: string): number {
  const ref = settlementRef(s, envelopeId);
  return activeTransactions(data.transactions)
    .filter((t) => t.ref === ref)
    .reduce((sum, t) => sum + (t.postings.find((p) => p.envelopeId === envelopeId)?.amount ?? 0) * -1, 0);
}

/** 這週結餘還能轉出的金額：結餘 − 已轉出，且不超過分帳目前餘額。 */
export function transferable(data: LedgerData, s: WeekSettlement, envelopeId: string): number {
  const line = s.lines.find((l) => l.envelopeId === envelopeId);
  if (!line) return 0;
  const left = line.budget - line.spent - transferredFrom(data, s, envelopeId);
  const bal = computeBalances(data).envelope.get(envelopeId) ?? 0;
  return Math.max(0, Math.min(left, bal));
}

/**
 * F03：把結算週的結餘轉入撲滿或儲蓄目標。實體現金總額不變；同一筆結餘不能轉兩次。
 */
export function makeSettlementTransfer(
  data: LedgerData,
  base: TxBase,
  p: { settlementId: string; envelopeId: string; toEnvelopeId: string; amount: number },
): Transaction {
  const s = data.settlements.find((x) => x.id === p.settlementId);
  if (!s) throw new FinanceError('找不到這次結算');
  const to = data.envelopes.find((e) => e.id === p.toEnvelopeId);
  if (!to || (to.kind !== 'piggy' && to.kind !== 'goal')) throw new FinanceError('結餘只能轉入撲滿或儲蓄目標');
  const max = transferable(data, s, p.envelopeId);
  if (p.amount > max) throw new FinanceError(max ? `這週結餘最多還能轉 ${max} 元` : '這週結餘已經轉完或沒有結餘');
  const tx = makeAllocation(data, base, { fromEnvelopeId: p.envelopeId, toEnvelopeId: p.toEnvelopeId, amount: p.amount });
  return { ...tx, ref: settlementRef(s, p.envelopeId) };
}

// ───────────────────────── D5：補記已結算週 ─────────────────────────

export interface BackfillItem {
  settlement: WeekSettlement;
  envelopeId: string;
  /** 正數：補記後多花了；負數：少花了（例如刪掉一筆） */
  delta: number;
}

/**
 * 結算後才補記、修改或刪除的交易，會讓已結算週的已用和快照不同。
 * 結算結果不改，差額列成待檢視，由使用者決定怎麼處理。
 */
export function backfillItems(data: LedgerData): BackfillItem[] {
  const out: BackfillItem[] = [];
  for (const s of data.settlements) {
    for (const line of s.lines) {
      const live = spentIn(data, line.envelopeId, s.periodStart, s.periodEnd);
      const reviewed = s.reviews.filter((r) => r.envelopeId === line.envelopeId).reduce((a, r) => a + r.delta, 0);
      const delta = live - line.spent - reviewed;
      if (delta !== 0) out.push({ settlement: s, envelopeId: line.envelopeId, delta });
    }
  }
  return out.sort((a, b) => a.settlement.periodStart.localeCompare(b.settlement.periodStart));
}

/** 標記一筆補記差額為「已檢視」：結算快照不變，只記下這筆差額已處理。 */
export function resolveBackfill(s: WeekSettlement, envelopeId: string, delta: number, now: string): WeekSettlement {
  return { ...s, reviews: [...s.reviews, { envelopeId, delta, resolvedAt: now }] };
}
