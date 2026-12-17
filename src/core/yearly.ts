/**
 * 年費：準備方式、續訂提醒、扣款與「明年要不要列入」。
 *
 * 準備方式（BudgetRule.reserve）
 * - due：到期當月再安排。平常月份不撥錢；扣款日所在月份開始顯示「待安排 $X」。
 * - monthly／weekly：分月（分週）預留。建議額＝（年費 − 這期開始前已預留）÷ 剩下的期數，
 *   這期少撥，之後按剩餘金額與期數重算。
 *
 * 一次年費＝一個週期（扣款日 charge）。週期的狀態全部從資料推得：
 * - 已繳：有一筆 ref＝`yearly:<用途>:<扣款日>` 的支出（舊資料：扣款日前 20 天起、該用途的一般支出）。
 * - 待決定明年：用 ref 記的扣款已存好，但規則還停在這個扣款日（還沒選「保留到明年」或「明年不列入」）。
 * - 提醒：到了提醒日、還沒繳、也還沒按「繼續訂閱」（rule.remindDoneFor＝扣款日）。錯過當天之後開 App 仍會看到。
 * - 不續訂：寫一筆金額 0 的規則，年費結束，不產生支出。
 */
import { addDays, diffDays, maxDate, monthDay, ym } from './dates';
import { activeTransactions, computeBalances } from './ledger';
import type { BudgetRule, Envelope, LedgerData, Transaction } from './types';
import { ruleFor } from './week';

/** 「翻轉天下」→「翻轉天下年費」；名稱已含「年費」就不重複。 */
export const feeName = (name: string) => (name.endsWith('年費') ? name : `${name}年費`);

export type YearlyPrepare = NonNullable<BudgetRule['reserve']>;

export const PREPARE_LABEL: Record<YearlyPrepare, string> = {
  due: '到期當月再安排',
  monthly: '分月預留',
  weekly: '每週預留',
};

export const prepareOf = (rule: Pick<BudgetRule, 'reserve'>): YearlyPrepare => rule.reserve ?? 'monthly';

export function addYears(d: string, n: number) {
  const [y, m] = ym(d);
  return monthDay(y + n, m, Number(d.slice(8, 10)));
}

/** 今天以後（含今天）的下一次扣款日；不早於設定的第一次扣款日。 */
export function nextCharge(chargeDate: string, today: string): string {
  let d = chargeDate;
  while (d < today) d = addYears(d, 1);
  return d;
}

/** 這個週期的提醒日：與規則設定的「提醒日－扣款日」相同間隔。沒有設定提醒時為 undefined。 */
export function remindFor(rule: Pick<BudgetRule, 'remindOn' | 'chargeDate'>, charge: string): string | undefined {
  if (!rule.remindOn || !rule.chargeDate) return undefined;
  return addDays(charge, diffDays(rule.chargeDate, rule.remindOn));
}

/** 從 start 到扣款日前一天，共有幾次預留（每月同日或每 7 天一次；一整年最多 12 或 52 次）。 */
export function reserveSlots(reserve: BudgetRule['reserve'], start: string, charge: string): number {
  return Math.max(1, reserveElapsed(reserve, start, addDays(charge, -1)));
}

/** 從 start 到 today 已經過了幾次預留（含 start 當次）。 */
function reserveElapsed(reserve: BudgetRule['reserve'], start: string, today: string): number {
  if (today < start) return 0;
  if (reserve === 'weekly') return Math.min(52, Math.floor(diffDays(start, today) / 7) + 1);
  const [y0, m0] = ym(start);
  const [y1, m1] = ym(today);
  return Math.min(12, (y1 - y0) * 12 + (m1 - m0) - (Number(today.slice(8, 10)) < Number(start.slice(8, 10)) ? 1 : 0) + 1);
}

/** 第 k 次預留（0 起算）的開始日。 */
function slotStart(reserve: BudgetRule['reserve'], start: string, k: number): string {
  if (reserve === 'weekly') return addDays(start, 7 * k);
  const [y, m] = ym(start);
  return monthDay(y, m + k, Number(start.slice(8, 10)));
}

export const yearlyRef = (envelopeId: string, charge: string) => `yearly:${envelopeId}:${charge}`;

/** 這次年費（扣款日 charge）的扣款紀錄。 */
export function paymentFor(data: LedgerData, envelopeId: string, charge: string): { tx: Transaction; viaRef: boolean } | undefined {
  const txs = activeTransactions(data.transactions);
  const ref = yearlyRef(envelopeId, charge);
  const byRef = txs.find((t) => t.ref === ref);
  if (byRef) return { tx: byRef, viaRef: true };
  // 舊資料或一般記帳：扣款日前 20 天起到下一輪前，這個用途的一般支出
  const from = addDays(charge, -20);
  const to = addDays(addYears(charge, 1), -21);
  const plain = txs.find(
    (t) =>
      t.kind === 'expense' &&
      !t.ref?.startsWith('yearly:') &&
      t.date >= from &&
      t.date <= to &&
      t.postings.some((x) => x.envelopeId === envelopeId && x.amount < 0),
  );
  return plain ? { tx: plain, viaRef: false } : undefined;
}

export interface ReserveStatus {
  envelope: Envelope;
  rule: BudgetRule;
  prepare: YearlyPrepare;
  /** 這次年費的扣款日 */
  charge: string;
  cycleStart: string;
  /** 這次的提醒日（沒設定為 undefined） */
  remindOn?: string;
  /** 到了提醒日、還沒繳、還沒決定續訂 */
  reminding: boolean;
  /** 已按「繼續訂閱」 */
  renewConfirmed: boolean;
  /** 扣款日到了（或已過）還沒記扣款 */
  chargeDue: boolean;
  /** 今年已繳、等你決定明年 */
  decide?: { tx: Transaction; charge: string; amount: number };
  /** 年費用途裡已準備的錢 */
  reserved: number;
  /** 分月／分週：共幾次、這是第幾次（0 起算）、這期已撥多少 */
  slots: number;
  slotIndex: number;
  slotIn: number;
  /** 這期建議撥入的金額（按剩餘金額與期數重算） */
  per: number;
  /** 這期之後的建議（每次） */
  nextPer: number;
  /** 到這期結束應準備到的金額 */
  due: number;
  /** 現在建議再撥入的金額（分月：這期還差；到期當月：還差多少） */
  pending: number;
  /** 到期當月再安排：今天已在扣款月份（或之後） */
  inChargeMonth: boolean;
}

const inMonthOf = (today: string, charge: string) => today >= charge || today.slice(0, 7) === charge.slice(0, 7);

export function reserveStatus(data: LedgerData, envelopeId: string, today: string): ReserveStatus | undefined {
  const env = data.envelopes.find((e) => e.id === envelopeId);
  const rule = env && ruleFor(data.budgetRules, envelopeId, today);
  if (!env || !rule || rule.mode !== 'yearly' || !rule.chargeDate) return undefined;
  const d0 = rule.chargeDate;
  let charge = nextCharge(d0, today);
  let decide: ReserveStatus['decide'];
  let overdue = false;
  const prev = addYears(charge, -1);
  if (prev >= d0) {
    const pp = paymentFor(data, envelopeId, prev);
    if (!pp) {
      charge = prev; // 扣款日已過還沒記：停在這一輪，直到記下扣款或結束
      overdue = true;
    } else if (pp.viaRef) {
      charge = prev;
      decide = { tx: pp.tx, charge: prev, amount: paidAmount(pp.tx, envelopeId) };
    }
  }
  if (!overdue && !decide) {
    const pc = paymentFor(data, envelopeId, charge);
    if (pc?.viaRef) decide = { tx: pc.tx, charge, amount: paidAmount(pc.tx, envelopeId) };
    else if (pc) charge = addYears(charge, 1); // 一般記帳的扣款：照舊直接進入下一輪
  }
  const prepare = prepareOf(rule);
  const reserved = Math.max(0, computeBalances(data).envelope.get(envelopeId) ?? 0);
  const cycleStart = maxDate(addYears(charge, -1), rule.effectiveFrom);
  const remindOn = remindFor(rule, charge);
  const paid = !!decide;
  const chargeDue = !paid && today >= charge;
  const renewConfirmed = rule.remindDoneFor === charge;
  const reminding = !paid && !!remindOn && today >= remindOn && !renewConfirmed;
  const inChargeMonth = inMonthOf(today, charge);
  const left = Math.max(0, rule.amount - reserved);

  let slots = 1;
  let slotIndex = 0;
  let slotIn = 0;
  let per = 0;
  let nextPer = 0;
  let due = 0;
  let pending = 0;
  if (paid) {
    // 今年已繳：不再要求準備
  } else if (prepare === 'due') {
    per = rule.amount;
    due = inChargeMonth ? rule.amount : 0;
    pending = inChargeMonth ? left : 0;
  } else {
    slots = reserveSlots(prepare, cycleStart, charge);
    slotIndex = Math.max(0, Math.min(slots - 1, reserveElapsed(prepare, cycleStart, today) - 1));
    const from = slotStart(prepare, cycleStart, slotIndex);
    // 只算這期撥進、仍留在用途裡的錢（上一輪扣款時補進又扣掉的不算）
    slotIn = Math.max(0, Math.min(reserved, allocatedIn(data, envelopeId, from, today)));
    const before = Math.max(0, reserved - slotIn);
    const remainingSlots = slots - slotIndex;
    per = Math.ceil(Math.max(0, rule.amount - before) / remainingSlots);
    nextPer = remainingSlots > 1 ? Math.ceil(left / (remainingSlots - 1)) : 0;
    due = chargeDue ? rule.amount : Math.min(rule.amount, before + per);
    pending = chargeDue ? left : Math.max(0, Math.min(per - slotIn, left));
  }
  return {
    envelope: env,
    rule,
    prepare,
    charge,
    cycleStart,
    remindOn,
    reminding,
    renewConfirmed,
    chargeDue,
    decide,
    reserved,
    slots,
    slotIndex,
    slotIn,
    per,
    nextPer,
    due,
    pending,
    inChargeMonth,
  };
}

function paidAmount(tx: Transaction, envelopeId: string) {
  const own = tx.postings.find((p) => p.envelopeId === envelopeId && p.amount < 0);
  const acc = tx.postings.find((p) => p.accountId);
  return Math.abs(own?.amount ?? acc?.amount ?? 0);
}

/** from～to 之間撥進（減掉撥出）這個用途的金額。 */
function allocatedIn(data: LedgerData, envelopeId: string, from: string, to: string) {
  let s = 0;
  for (const t of activeTransactions(data.transactions)) {
    if (t.kind !== 'allocate' || t.date < from || t.date > to) continue;
    for (const p of t.postings) if (p.envelopeId === envelopeId) s += p.amount;
  }
  return s;
}

export function yearlyEnvelopes(data: LedgerData, today: string): ReserveStatus[] {
  return data.envelopes
    .filter((e) => !e.archivedAt && e.kind === 'spending')
    .map((e) => reserveStatus(data, e.id, today))
    .filter((x): x is ReserveStatus => !!x);
}

/** 需要你處理的年費：提醒、扣款日到了、待決定明年。 */
export function yearlyTodos(data: LedgerData, today: string): ReserveStatus[] {
  return yearlyEnvelopes(data, today).filter((s) => s.reminding || s.chargeDue || s.decide);
}

const ymd = (d: string) => `${Number(d.slice(0, 4))}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
export const mdText = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 設定畫面的說明文字。 */
export function yearlyPreview(rule: Pick<BudgetRule, 'amount' | 'chargeDate' | 'reserve' | 'remindOn'>, today: string): string {
  const a = rule.amount;
  if (!rule.chargeDate) return '請設定扣款日';
  const charge = nextCharge(rule.chargeDate, today);
  const prepare = prepareOf(rule);
  const tail = rule.remindOn ? `・${mdText(remindFor(rule, charge)!)} 提醒你決定要不要續訂` : '';
  if (prepare === 'due') {
    return `平常月份不用撥錢，${ymd(charge)} 扣款，${charge.slice(0, 4)} 年 ${Number(charge.slice(5, 7))} 月再安排 ${a.toLocaleString()} 元・實際繳費後才記支出${tail}`;
  }
  const start = maxDate(addYears(charge, -1), today);
  const slots = reserveSlots(prepare, start, charge);
  const per = Math.ceil(a / slots);
  const unit = prepare === 'weekly' ? '週' : '月';
  return `還有 ${slots} 次${unit}預算可以準備，建議每${unit} ${per.toLocaleString()} 元，扣款日 ${ymd(charge)} 前存滿 ${a.toLocaleString()} 元・實際繳費後才記支出${tail}`;
}
