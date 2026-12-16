/**
 * V0.4 預算擴充：每日／每週／每月（自訂起算日）／每年預算、當天調整、每日結餘安排、年費預留。
 *
 * 共用紀錄：預算的增減都記在交易的 budgetMoves 上（調整、挪給其他分帳、存到撲滿）。
 * - 某天的預算＝規則分到這天的額度＋這天的 budgetMoves。
 * - 週結算快照用同一份資料，所以每天已存入、已挪走的錢，週末不會再算成結餘，不會重複存或重複發獎。
 * - 刪除那筆交易，預算與錢一起還原。
 */
import { addDays, daysInMonth, diffDays, maxDate, monthDay, ym } from './dates';
import { activeTransactions, computeBalances, type TxBase } from './ledger';
import { assertPositiveInt, FinanceError, isDateString, taipeiDate } from './money';
import type { BudgetMove, BudgetRule, Envelope, LedgerData, Posting, Transaction } from './types';
import { budgetLines, monthCycle, movesIn, periodFor, ruleDayAmount, ruleFor, share, spentIn } from './week';
export { monthCycle, movesIn, ruleDayAmount, ruleRangeAmount } from './week';

export const MODE_LABEL: Record<BudgetRule['mode'], string> = { daily: '每日', weekly: '每週', monthly: '每月', yearly: '每年' };

/** 預算設定畫面的說明：每天固定 → 當月總額；每月固定 → 當月每日參考額。 */
export function rulePreview(rule: Pick<BudgetRule, 'mode' | 'amount' | 'anchorDay' | 'billing' | 'chargeDate' | 'reserve'>, today: string): string {
  const a = rule.amount;
  if (rule.mode === 'daily') {
    const [y, m] = ym(today);
    const n = daysInMonth(y, m);
    return `每天 ${a.toLocaleString()} 元・${m} 月有 ${n} 天，本月總額 ${(a * n).toLocaleString()} 元`;
  }
  if (rule.mode === 'monthly' && rule.billing === 'bill') {
    const c = monthCycle(today, rule.anchorDay ?? 1);
    return `本期 ${md(c.start)}–${md(c.end)} 扣一次 ${a.toLocaleString()} 元・不平均到每天，也不算進每週可用`;
  }
  if (rule.mode === 'monthly') {
    const c = monthCycle(today, rule.anchorDay ?? 1);
    const lo = Math.floor(a / c.days);
    const ref = a % c.days === 0 ? `${lo}` : `${lo}～${lo + 1}`;
    return `本期 ${md(c.start)}–${md(c.end)} 共 ${c.days} 天，每日參考 ${ref} 元`;
  }
  if (rule.mode === 'weekly') return `每週 ${a.toLocaleString()} 元，平均每天約 ${Math.round(a / 7)} 元`;
  if (!rule.chargeDate) return '請設定扣款日';
  const charge = nextCharge(rule.chargeDate, today);
  const start = maxDate(addYears(charge, -1), today);
  const slots = reserveSlots(rule.reserve, start, charge);
  const per = Math.round(a / slots);
  return `每${rule.reserve === 'weekly' ? '週' : '月'}預留約 ${per.toLocaleString()} 元（共 ${slots} 次），扣款日 ${charge.replaceAll('-', '/')} 前存滿 ${a.toLocaleString()} 元・實際扣款時才記支出`;
}

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

// ───────────────────────── 預算增減紀錄（共用） ─────────────────────────

export interface DayStatus {
  envelope: Envelope;
  rule: BudgetRule;
  date: string;
  /** 規則分到這天的額度 */
  base: number;
  /** 這天的預算（含調整、挪出、存出） */
  budget: number;
  spent: number;
  /** 這天還有多少（可能為負） */
  left: number;
  /** 實際可以安排的金額：這天剩餘、本週剩餘、分帳裡的錢三者取小 */
  arrangeable: number;
  /** 這天所在的週已結算 */
  settled: boolean;
  /** 這天在第一次設定預算之前 */
  beforeSetup: boolean;
}

export function dayStatus(data: LedgerData, envelopeId: string, date: string): DayStatus | undefined {
  const period = periodFor(data.weekConfigs, date);
  const line = budgetLines(data, period).find((l) => l.envelope.id === envelopeId);
  if (!line) return undefined;
  const base = ruleDayAmount(line.rule, date, period);
  const budget = base + movesIn(data, envelopeId, date, date);
  const spent = spentIn(data, envelopeId, date, date);
  const left = budget - spent;
  const money = computeBalances(data).envelope.get(envelopeId) ?? 0;
  const settled = data.settlements.some((s) => s.periodStart <= date && s.periodEnd >= date);
  // 第一次設定預算之前的日子沒有真正的預算，不能拿來安排結餘（避免憑空多出可存的錢）
  const firstSet = data.budgetRules
    .filter((r) => r.envelopeId === envelopeId)
    .reduce((m, r) => (r.createdAt < m ? r.createdAt : m), '9999');
  const beforeSetup = firstSet !== '9999' && date < taipeiDate(new Date(firstSet));
  const arrangeable = settled || beforeSetup ? 0 : Math.max(0, Math.min(left, line.remaining, money));
  return { envelope: line.envelope, rule: line.rule, date, base, budget, spent, left, arrangeable, settled, beforeSetup };
}

function checkOpenDay(data: LedgerData, date: string) {
  if (!isDateString(date)) throw new FinanceError('日期格式錯誤');
  if (data.settlements.some((s) => s.periodStart <= date && s.periodEnd >= date)) throw new FinanceError('這天所在的週已結算，請到結算紀錄處理');
}

const envName = (data: LedgerData, id?: string) => (id ? data.envelopes.find((e) => e.id === id)?.name ?? '用途' : '待安排');

// ───────────────────────── 當天調整預算 ─────────────────────────

export type AdjustSource = { kind: 'unassigned' } | { kind: 'envelope'; envelopeId: string } | { kind: 'later' };

export interface AdjustPlan {
  delta: number;
  moves: BudgetMove[];
  postings: Posting[];
  /** 給使用者看的影響說明，一行一項 */
  impacts: string[];
  /** 多出的錢從哪裡來 */
  from: string;
}

/**
 * 把某天某分帳的預算改成 newAmount。
 * - 調高：差額從「未分配」「其他分帳本週預算」或「本週之後幾天」來。
 * - 調低：差額留在這個分帳（之後幾天平均加回）或還給未分配。
 * 錢的來源與預算一起移動；從之後幾天挪只改預算、不動錢。
 */
export function planAdjust(data: LedgerData, p: { envelopeId: string; date: string; newAmount: number; source: AdjustSource }): AdjustPlan {
  checkOpenDay(data, p.date);
  if (!Number.isSafeInteger(p.newAmount) || p.newAmount < 0) throw new FinanceError('請輸入 0 以上的整數金額');
  const st = dayStatus(data, p.envelopeId, p.date);
  if (!st) throw new FinanceError('這個用途這週沒有預算');
  const delta = p.newAmount - st.budget;
  if (!delta) throw new FinanceError('金額沒有改變');
  const name = st.envelope.name;
  const moves: BudgetMove[] = [{ envelopeId: p.envelopeId, date: p.date, delta }];
  const postings: Posting[] = [];
  const impacts = [`${md(p.date)} ${name}：${st.budget.toLocaleString()} → ${p.newAmount.toLocaleString()} 元`];
  const amt = Math.abs(delta);
  let from: string;
  if (p.source.kind === 'later') {
    const period = periodFor(data.weekConfigs, p.date);
    const days: string[] = [];
    for (let d = addDays(p.date, 1); d <= period.end; d = addDays(d, 1)) days.push(d);
    if (!days.length) throw new FinanceError('這週已經沒有之後的日子，請改從待安排或其他用途');
    const parts = days.map((_, i) => share(amt, days.length, i));
    days.forEach((d, i) => {
      if (parts[i]) moves.push({ envelopeId: p.envelopeId, date: d, delta: delta > 0 ? -parts[i] : parts[i] });
    });
    if (delta > 0) {
      const later = days.reduce((s, d) => s + (dayStatus(data, p.envelopeId, d)?.budget ?? 0), 0);
      if (later < amt) throw new FinanceError(`這週之後幾天的${name}預算只剩 ${later} 元`);
    }
    const lo = Math.min(...parts), hi = Math.max(...parts);
    const each = lo === hi ? `${lo}` : `${lo}～${hi}`;
    impacts.push(`${md(days[0])}–${md(days[days.length - 1])} ${name}：每天${delta > 0 ? '少' : '多'} ${each} 元（共 ${amt.toLocaleString()} 元）`);
    from = delta > 0 ? `本週之後 ${days.length} 天的${name}` : `本週之後 ${days.length} 天的${name}`;
  } else if (p.source.kind === 'envelope') {
    const other = p.source.envelopeId;
    if (other === p.envelopeId) throw new FinanceError('來源不能是同一個用途');
    const period = periodFor(data.weekConfigs, p.date);
    const line = budgetLines(data, period).find((l) => l.envelope.id === other);
    if (!line) throw new FinanceError('來源用途這週沒有預算');
    const oname = line.envelope.name;
    if (delta > 0) {
      if (line.remaining < amt) throw new FinanceError(`${oname}本週預算只剩 ${Math.max(0, line.remaining)} 元`);
      const money = computeBalances(data).envelope.get(other) ?? 0;
      if (money < amt) throw new FinanceError(`${oname}用途裡只有 ${money} 元`);
    } else {
      const money = computeBalances(data).envelope.get(p.envelopeId) ?? 0;
      if (money < amt) throw new FinanceError(`${name}用途裡只有 ${money} 元`);
    }
    moves.push({ envelopeId: other, date: p.date, delta: -delta });
    postings.push({ envelopeId: other, amount: -delta }, { envelopeId: p.envelopeId, amount: delta });
    impacts.push(`${oname} 本週預算：${line.budget.toLocaleString()} → ${(line.budget - delta).toLocaleString()} 元，用途的錢${delta > 0 ? '移出' : '移入'} ${amt.toLocaleString()} 元`);
    from = oname;
  } else {
    const bal = computeBalances(data);
    if (delta > 0 && bal.unassigned < amt) throw new FinanceError(`待安排合計只有 ${Math.max(0, bal.unassigned)} 元`);
    if (delta < 0 && (bal.envelope.get(p.envelopeId) ?? 0) < amt) throw new FinanceError(`${name}用途裡的錢不夠退回`);
    postings.push({ envelopeId: p.envelopeId, amount: delta });
    impacts.push(`待安排合計：${delta > 0 ? '−' : '＋'}${amt.toLocaleString()} 元（本週日常預算總額${delta > 0 ? '增加' : '減少'} ${amt.toLocaleString()} 元）`);
    from = '待安排';
  }
  return { delta, moves, postings, impacts, from: delta > 0 ? `多出的 ${amt.toLocaleString()} 元從「${from}」來` : `少用的 ${amt.toLocaleString()} 元回到「${from}」` };
}

export function makeAdjust(data: LedgerData, base: TxBase, p: Parameters<typeof planAdjust>[1]): Transaction {
  const plan = planAdjust(data, p);
  return {
    id: base.id,
    date: p.date,
    kind: plan.postings.length ? 'allocate' : 'budget_adjust',
    memo: `調整${envName(data, p.envelopeId)}預算`,
    createdAt: base.now,
    updatedAt: base.now,
    postings: plan.postings,
    budgetMoves: plan.moves,
    ref: `adjust:${p.date}`,
  };
}

// ───────────────────────── 每日結餘安排 ─────────────────────────

export interface ArrangeInput {
  envelopeId: string;
  date: string;
  /** 存到撲滿／儲蓄目標（累積獎勵資格） */
  deposits: { toEnvelopeId: string; amount: number }[];
  /** 挪給其他分帳（預算與錢一起移） */
  moves: { toEnvelopeId: string; amount: number }[];
}

export interface ArrangePlan {
  available: number;
  used: number;
  /** 沒有安排的部分，預設留作原分帳 */
  keep: number;
  lines: string[];
}

export function planArrange(data: LedgerData, p: ArrangeInput): ArrangePlan {
  checkOpenDay(data, p.date);
  const st = dayStatus(data, p.envelopeId, p.date);
  if (!st) throw new FinanceError('這個用途這週沒有預算');
  const all = [...p.deposits, ...p.moves].filter((x) => x.amount);
  for (const x of all) {
    if (!Number.isSafeInteger(x.amount) || x.amount < 0) throw new FinanceError('請輸入 0 以上的整數金額');
    if (x.toEnvelopeId === p.envelopeId) throw new FinanceError('不能安排到同一個用途');
  }
  for (const d of p.deposits.filter((x) => x.amount)) {
    const to = data.envelopes.find((e) => e.id === d.toEnvelopeId);
    if (!to || to.archivedAt || (to.kind !== 'goal' && to.kind !== 'piggy')) throw new FinanceError('結餘只能存進撲滿或儲蓄目標');
  }
  for (const m of p.moves.filter((x) => x.amount)) {
    const to = data.envelopes.find((e) => e.id === m.toEnvelopeId);
    if (!to || to.archivedAt || to.kind !== 'spending') throw new FinanceError('只能挪給其他用途');
  }
  const used = all.reduce((s, x) => s + x.amount, 0);
  if (!used) throw new FinanceError('請至少安排一筆金額');
  if (st.beforeSetup) throw new FinanceError('這天還沒有設定預算，沒有可安排的結餘');
  const when = p.date === taipeiDate() ? '今天' : md(p.date) + ' ';
  if (!st.arrangeable) throw new FinanceError(`${when}${st.envelope.name}沒有可以安排的結餘`);
  if (used > st.arrangeable) throw new FinanceError(`${when}${st.envelope.name}最多可以安排 ${st.arrangeable} 元`);
  const name = st.envelope.name;
  const lines = [
    ...p.deposits.filter((x) => x.amount).map((x) => `存 ${x.amount} 元到「${envName(data, x.toEnvelopeId)}」（累積 ${x.amount} 元獎勵資格）`),
    ...p.moves.filter((x) => x.amount).map((x) => `挪 ${x.amount} 元給${envName(data, x.toEnvelopeId)}（本週預算與用途的錢一起移）`),
  ];
  const keep = st.left - used;
  if (keep > 0) lines.push(`留 ${keep} 元繼續當${name}`);
  return { available: st.arrangeable, used, keep, lines };
}

/** 安排今天的結餘：每一個去處一筆交易，id＝opId-序號（重送同一 opId 不會重記）。 */
export function makeArrange(data: LedgerData, base: TxBase, p: ArrangeInput): Transaction[] {
  planArrange(data, p);
  const out: Transaction[] = [];
  const src = p.envelopeId;
  let i = 0;
  for (const d of p.deposits.filter((x) => x.amount)) {
    out.push({
      id: `${base.id}-${i++}`,
      date: p.date,
      kind: 'allocate',
      memo: `${Number(p.date.slice(5, 7))}/${Number(p.date.slice(8))} ${envName(data, src)}結餘存入`,
      createdAt: base.now,
      updatedAt: base.now,
      postings: [
        { envelopeId: src, amount: -d.amount },
        { envelopeId: d.toEnvelopeId, amount: d.amount },
      ],
      budgetMoves: [{ envelopeId: src, date: p.date, delta: -d.amount }],
      ref: `daily:${p.date}`,
    });
  }
  for (const m of p.moves.filter((x) => x.amount)) {
    out.push({
      id: `${base.id}-${i++}`,
      date: p.date,
      kind: 'allocate',
      memo: `${Number(p.date.slice(5, 7))}/${Number(p.date.slice(8))} ${envName(data, src)}結餘挪給${envName(data, m.toEnvelopeId)}`,
      createdAt: base.now,
      updatedAt: base.now,
      postings: [
        { envelopeId: src, amount: -m.amount },
        { envelopeId: m.toEnvelopeId, amount: m.amount },
      ],
      budgetMoves: [
        { envelopeId: src, date: p.date, delta: -m.amount },
        { envelopeId: m.toEnvelopeId, date: p.date, delta: m.amount },
      ],
      ref: `daymove:${p.date}`,
    });
  }
  return out;
}

export const isDailyDeposit = (tx: Transaction) => tx.kind === 'allocate' && !!tx.ref?.startsWith('daily:');
/** 有預算紀錄、不能用一般編輯修改的交易（請刪除後重做）。 */
export const isPlanTx = (tx: Transaction) => !!tx.budgetMoves?.length || tx.kind === 'budget_adjust';

// ───────────────────────── 年費預留 ─────────────────────────

function addYears(d: string, n: number) {
  const [y, m] = ym(d);
  return monthDay(y + n, m, Number(d.slice(8, 10)));
}

/** 今天以後（含今天）的下一次扣款日；不早於設定的第一次扣款日。 */
export function nextCharge(chargeDate: string, today: string): string {
  let d = chargeDate;
  while (d < today) d = addYears(d, 1);
  return d;
}

export interface ReserveStatus {
  envelope: Envelope;
  rule: BudgetRule;
  charge: string;
  cycleStart: string;
  /** 到今天應該預留的金額 */
  due: number;
  reserved: number;
  /** 還要從未分配撥進來的金額 */
  pending: number;
  /** 每期預留額（約） */
  per: number;
  /** 今天是扣款日（或已過還沒記扣款） */
  chargeDue: boolean;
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

/**
 * 年費：從上一個扣款日（或開始設定的那天，取較晚者）起，每月（或每週）累計預留，扣款日前存滿年費。
 * 例如 12/16 才設定、2/6 要包的紅包，只剩 2 次預留，每次約一半。
 * 預留的錢放在這個分帳，跨週、跨月保留，不算日常預算，也不會變成週結餘。
 */
export function reserveStatus(data: LedgerData, envelopeId: string, today: string): ReserveStatus | undefined {
  const env = data.envelopes.find((e) => e.id === envelopeId);
  const rule = env && ruleFor(data.budgetRules, envelopeId, today);
  if (!env || !rule || rule.mode !== 'yearly' || !rule.chargeDate) return undefined;
  const charged = (charge: string) =>
    activeTransactions(data.transactions).some(
      (t) => t.kind === 'expense' && t.date >= addDays(charge, -20) && t.postings.some((x) => x.envelopeId === envelopeId),
    );
  let charge = nextCharge(rule.chargeDate, today);
  if (charge === today && charged(charge)) charge = addYears(charge, 1); // 今天已記扣款，進入下一輪
  let chargeDue = charge === today && !charged(charge);
  const prev = addYears(charge, -1);
  // 扣款日已過幾天還沒記扣款：停在這一輪，提醒記錄
  if (!chargeDue && prev >= rule.chargeDate && diffDays(prev, today) <= 20 && !charged(prev)) {
    charge = prev;
    chargeDue = true;
  }
  const cycleStart = maxDate(addYears(charge, -1), rule.effectiveFrom);
  const slots = reserveSlots(rule.reserve, cycleStart, charge);
  const elapsed = Math.max(1, Math.min(slots, reserveElapsed(rule.reserve, cycleStart, today)));
  const due = chargeDue ? rule.amount : Math.floor((rule.amount * elapsed) / slots);
  const reserved = Math.max(0, computeBalances(data).envelope.get(envelopeId) ?? 0);
  return {
    envelope: env,
    rule,
    charge,
    cycleStart,
    due,
    reserved,
    pending: Math.max(0, due - reserved),
    per: Math.round(rule.amount / slots),
    chargeDue,
  };
}

export function yearlyEnvelopes(data: LedgerData, today: string): ReserveStatus[] {
  return data.envelopes
    .filter((e) => !e.archivedAt && e.kind === 'spending')
    .map((e) => reserveStatus(data, e.id, today))
    .filter((x): x is ReserveStatus => !!x);
}

export function checkAmount(n: number) {
  assertPositiveInt(n);
}

// ───────────────────────── 月繳帳單（一次扣款） ─────────────────────────

export interface BillStatus {
  envelope: Envelope;
  rule: BudgetRule;
  start: string;
  end: string;
  /** 本期已扣（這個分帳的支出） */
  spent: number;
  /** 分帳裡的錢 */
  money: number;
  /** 本期還沒扣、但分帳裡的錢不夠的差額 */
  pending: number;
}

/** 帳單一次扣的月繳：本期（例如 5 號起算）扣了沒、分帳的錢夠不夠。 */
export function billStatus(data: LedgerData, envelopeId: string, today: string): BillStatus | undefined {
  const env = data.envelopes.find((e) => e.id === envelopeId);
  const rule = env && ruleFor(data.budgetRules, envelopeId, today);
  if (!env || !rule || rule.mode !== 'monthly' || rule.billing !== 'bill' || !rule.amount) return undefined;
  const c = monthCycle(today, rule.anchorDay ?? 1);
  const spent = spentIn(data, envelopeId, c.start, c.end);
  const money = Math.max(0, computeBalances(data).envelope.get(envelopeId) ?? 0);
  const need = Math.max(0, rule.amount - spent);
  return { envelope: env, rule, start: c.start, end: c.end, spent, money, pending: Math.max(0, need - money) };
}

export function monthlyBills(data: LedgerData, today: string): BillStatus[] {
  return data.envelopes
    .filter((e) => !e.archivedAt && e.kind === 'spending')
    .map((e) => billStatus(data, e.id, today))
    .filter((x): x is BillStatus => !!x);
}
