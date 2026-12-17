/**
 * Week 02：週起始日、過渡週、每週預算與週結算、補記差額（D1、D2、D5，F03、F06）。
 * 只產生資料與交易草稿，不直接寫入；寫入由 LedgerService 負責。
 */
import { weeklyToDailyAmounts } from './budget';
import { addDays, diffDays, maxDate, monthDay, weekday, ym } from './dates';
import { activeTransactions } from './ledger';
import { txIndex } from './txIndex';
import { assertInt, FinanceError, isDateString } from './money';
import type {
  BudgetRule,
  Envelope,
  LedgerData,
  SettlementLine,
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
  if (!rule || rule.mode === 'yearly' || rule.mode === 'monthly') return 0;
  return rule.mode === 'daily' ? rule.amount * days : weeklyToDailyAmounts(rule.amount, days).reduce((s, n) => s + n, 0);
}

export function makeBudgetRule(
  envelope: Envelope,
  p: {
    id: string;
    now: string;
    mode: BudgetRule['mode'];
    amount: number;
    effectiveFrom: string;
    anchorDay?: number;
    billing?: 'spread' | 'bill';
    chargeDate?: string;
    reserve?: 'monthly' | 'weekly' | 'due';
    remindOn?: string;
  },
): BudgetRule {
  if (!['daily', 'weekly', 'monthly', 'yearly'].includes(p.mode)) throw new FinanceError('預算週期錯誤');
  if (p.mode === 'monthly' && p.anchorDay !== undefined && (!Number.isInteger(p.anchorDay) || p.anchorDay < 1 || p.anchorDay > 31))
    throw new FinanceError('起算日請填 1～31');
  if (p.mode === 'yearly' && (!p.chargeDate || !isDateString(p.chargeDate))) throw new FinanceError('請設定扣款日');
  if (p.mode === 'yearly' && p.reserve !== undefined && !['monthly', 'weekly', 'due'].includes(p.reserve)) throw new FinanceError('請選擇準備方式');
  if (p.mode === 'yearly' && p.remindOn !== undefined) {
    if (!isDateString(p.remindOn)) throw new FinanceError('提醒日期格式錯誤');
    if (p.remindOn > p.chargeDate!) throw new FinanceError('提醒日要在扣款日當天或之前');
    if (p.remindOn < addDays(p.chargeDate!, -364)) throw new FinanceError('提醒日要在扣款日前一年內');
  }
  assertInt(p.amount, '預算');
  if (p.amount < 0) throw new FinanceError('預算不能為負');
  if (envelope.kind !== 'spending') throw new FinanceError('只有用途可以設定每週預算');
  if (!isDateString(p.effectiveFrom)) throw new FinanceError('日期格式錯誤');
  const rule: BudgetRule = { id: p.id, envelopeId: envelope.id, mode: p.mode, amount: p.amount, effectiveFrom: p.effectiveFrom, createdAt: p.now };
  if (p.mode === 'monthly') {
    rule.anchorDay = p.anchorDay ?? 1;
    rule.billing = p.billing === 'bill' ? 'bill' : 'spread';
  }
  if (p.mode === 'yearly') {
    rule.chargeDate = p.chargeDate;
    rule.reserve = p.reserve ?? 'monthly';
    if (p.remindOn) rule.remindOn = p.remindOn;
  }
  return rule;
}

// ───────────────────────── 月週期（可自訂起算日，例如發薪日） ─────────────────────────

export interface Cycle {
  start: string;
  end: string;
  days: number;
}

/** 含 date 的月週期：從每月 anchorDay 號起算（該月沒有那天就取月底）。 */
export function monthCycle(date: string, anchorDay = 1): Cycle {
  const [y, m] = ym(date);
  let start = monthDay(y, m, anchorDay);
  if (start > date) start = monthDay(y, m - 1, anchorDay);
  const [sy, sm] = ym(start);
  const end = addDays(monthDay(sy, sm + 1, anchorDay), -1);
  return { start, end, days: diffDays(start, end) + 1 };
}

/** 把 total 用累計取整分成 n 份，第 i 份（0 起算）。n 份加總剛好是 total。 */
export const share = (total: number, n: number, i: number) => Math.floor((total * (i + 1)) / n) - Math.floor((total * i) / n);

/** 規則分到某一天的預算額度（年費不算日常預算，回傳 0）。 */
export function ruleDayAmount(rule: BudgetRule | undefined, date: string, period: Period): number {
  if (!rule) return 0;
  switch (rule.mode) {
    case 'daily':
      return rule.amount;
    case 'weekly':
      return weeklyToDailyAmounts(rule.amount, diffDays(period.start, date) + 1).pop() ?? 0;
    case 'monthly': {
      const c = monthCycle(date, rule.anchorDay ?? 1);
      return share(rule.amount, c.days, diffDays(c.start, date));
    }
    default:
      return 0;
  }
}

/** 不算日常預算的規則：年費預留、帳單一次扣的月繳。 */
export const isFixedCharge = (rule: BudgetRule | undefined) => !!rule && (rule.mode === 'yearly' || (rule.mode === 'monthly' && rule.billing === 'bill'));

/** 一段期間的規則預算（每週規則沿用原本的累計取整，其他逐日加總）。 */
export function ruleRangeAmount(rule: BudgetRule | undefined, period: Period): number {
  if (!rule || isFixedCharge(rule)) return 0;
  if (rule.mode === 'weekly') return weeklyToDailyAmounts(rule.amount, period.days).reduce((s, n) => s + n, 0);
  if (rule.mode === 'daily') return rule.amount * period.days;
  let sum = 0;
  for (let d = period.start; d <= period.end; d = addDays(d, 1)) sum += ruleDayAmount(rule, d, period);
  return sum;
}


export const movesOf = (data: LedgerData) => activeTransactions(data.transactions).flatMap((t) => t.budgetMoves ?? []);

/** 某分帳在期間內的預算增減合計。 */
export function movesIn(data: LedgerData, envelopeId: string, start: string, end: string): number {
  return txIndex(data.transactions).moves(envelopeId, start, end);
}


// ───────────────────────── 已用與週摘要 ─────────────────────────

/**
 * 某用途分帳在期間內實際占用的預算（一般支出、分期入帳；退款會扣回）。
 * 用交易索引取區間合計，多年帳本也不必逐筆掃。
 */
export function spentIn(data: Pick<LedgerData, 'transactions'>, envelopeId: string, start: string, end: string): number {
  return txIndex(data.transactions).spent(envelopeId, start, end);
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
    // 年費與帳單一次扣不是日常預算：錢跨週保留，不算進本週可用與週結餘
    if (!rule || isFixedCharge(rule)) continue;
    const budget = ruleRangeAmount(rule, period) + movesIn(data, e.id, period.start, period.end);
    const spent = spentIn(data, e.id, period.start, period.end);
    out.push({ envelope: e, rule, budget, spent, remaining: budget - spent });
  }
  return out;
}

/**
 * UI-02：本週日常預算還可用＝所有設了預算的用途「預算 − 已用」合計（超支的用途也算進去）。
 * 首頁、帳務 → 分帳預算都用這個函式，數字一定一致。
 */
export function dailySummary(data: LedgerData, period: Period) {
  const lines = budgetLines(data, period);
  const budget = lines.reduce((a, l) => a + l.budget, 0);
  const spent = lines.reduce((a, l) => a + l.spent, 0);
  return { lines, budget, spent, remaining: budget - spent };
}

/** 某用途本週還剩多少預算；沒設預算時為 undefined。 */
export function remainingFor(data: LedgerData, period: Period, envelopeId: string): number | undefined {
  return budgetLines(data, period).find((l) => l.envelope.id === envelopeId)?.remaining;
}

// ───────────────────────── 週結算 ─────────────────────────

export function lastSettlement(data: LedgerData): WeekSettlement | undefined {
  return [...data.settlements].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd)).pop();
}

/** 已結束、還沒結算、且有設定預算的期間（由舊到新，最多 max 個）。 */
export function unsettledPeriods(data: LedgerData, today: string, max = 12): Period[] {
  if (!data.budgetRules.some((r) => r.amount > 0 && !isFixedCharge(r))) return [];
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
  const s: WeekSettlement = { id: p.id, periodStart: period.start, periodEnd: period.end, days: period.days, settledAt: p.now, lines, reviews: [] };
  if (data.meta.pricingVersion) s.pricingVersion = data.meta.pricingVersion;
  return s;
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
