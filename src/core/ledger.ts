import { assertPositiveInt, assertInt, FinanceError, isDateString } from './money';
import { computeHolds, heldIn } from './holds';
import type {
  Account,
  Envelope,
  LedgerData,
  Posting,
  Transaction,
  TransactionKind,
} from './types';

// ───────────────────────── 餘額計算 ─────────────────────────

export interface Balances {
  /** 每個帳戶的餘額；信用卡為負數代表欠款 */
  account: Map<string, number>;
  /** 每個分帳的餘額（含待繳卡費準備） */
  envelope: Map<string, number>;
  /** 現金與銀行帳戶合計 */
  cashTotal: number;
  /** 所有分帳合計（含待繳卡費準備） */
  envelopeTotal: number;
  /** 待繳卡費準備合計 */
  cardReserveTotal: number;
  /** 未分配 ＝ 現金與銀行合計 − 所有分帳合計 */
  unassigned: number;
  /** 信用卡負債合計（正數表示欠多少） */
  cardDebt: number;
}

export function isCashLike(a: Account): boolean {
  return a.kind === 'cash' || a.kind === 'bank';
}

export function activeTransactions(txs: Transaction[]): Transaction[] {
  return txs.filter((t) => !t.deletedAt);
}

export function computeBalances(
  data: Pick<LedgerData, 'accounts' | 'envelopes' | 'transactions'>,
): Balances {
  const account = new Map<string, number>();
  const envelope = new Map<string, number>();
  for (const a of data.accounts) account.set(a.id, 0);
  for (const e of data.envelopes) envelope.set(e.id, 0);

  for (const tx of activeTransactions(data.transactions)) {
    for (const p of tx.postings) {
      if (p.accountId) account.set(p.accountId, (account.get(p.accountId) ?? 0) + p.amount);
      if (p.envelopeId) envelope.set(p.envelopeId, (envelope.get(p.envelopeId) ?? 0) + p.amount);
    }
  }

  let cashTotal = 0;
  let cardDebt = 0;
  for (const a of data.accounts) {
    const bal = account.get(a.id) ?? 0;
    if (isCashLike(a)) cashTotal += bal;
    else if (a.kind === 'credit_card') cardDebt += -bal;
  }
  let envelopeTotal = 0;
  let cardReserveTotal = 0;
  for (const e of data.envelopes) {
    const bal = envelope.get(e.id) ?? 0;
    envelopeTotal += bal;
    if (e.kind === 'card_reserve') cardReserveTotal += bal;
  }
  return {
    account,
    envelope,
    cashTotal,
    envelopeTotal,
    cardReserveTotal,
    unassigned: cashTotal - envelopeTotal,
    cardDebt,
  };
}

// ───────────────────────── 交易建立 ─────────────────────────

export interface TxBase {
  id: string;
  date: string;
  memo?: string;
  now: string;
}

export function findAccount(data: LedgerData, id: string): Account {
  const a = data.accounts.find((x) => x.id === id);
  if (!a) throw new FinanceError('找不到帳戶');
  if (a.archivedAt) throw new FinanceError(`帳戶「${a.name}」已封存`);
  return a;
}

function findEnvelope(data: LedgerData, id: string): Envelope {
  const e = data.envelopes.find((x) => x.id === id);
  if (!e) throw new FinanceError('找不到用途');
  if (e.archivedAt) throw new FinanceError(`用途「${e.name}」已封存`);
  return e;
}

export function reserveEnvelopeFor(data: LedgerData, cardAccountId: string): Envelope {
  const e = data.envelopes.find((x) => x.kind === 'card_reserve' && x.cardAccountId === cardAccountId);
  if (!e) throw new FinanceError('找不到這張卡的已留作卡費');
  return e;
}

function makeTx(base: TxBase, kind: TransactionKind, postings: Posting[]): Transaction {
  if (!isDateString(base.date)) throw new FinanceError('日期格式錯誤');
  const tx: Transaction = {
    id: base.id,
    date: base.date,
    kind,
    createdAt: base.now,
    updatedAt: base.now,
    postings: postings.filter((p) => p.amount !== 0),
  };
  if (base.memo?.trim()) tx.memo = base.memo.trim();
  validateTransaction(tx);
  return tx;
}

/** 收入：進入現金或銀行帳戶，成為未分配。 */
export function makeIncome(
  data: LedgerData,
  base: TxBase,
  p: { accountId: string; amount: number },
): Transaction {
  assertPositiveInt(p.amount);
  const a = findAccount(data, p.accountId);
  if (!isCashLike(a)) throw new FinanceError('收入只能存入現金或銀行帳戶');
  return makeTx(base, 'income', [{ accountId: a.id, amount: p.amount }]);
}

/**
 * 支出。
 * - 現金／銀行：帳戶減少；有選分帳則分帳減少，否則由未分配支付。
 * - 信用卡：卡債增加；用途分帳（或未分配）減少，同額移入該卡的待繳卡費準備。
 *   刷卡當下即占用用途預算，之後繳卡費不再算一次支出。
 */
export function makeExpense(
  data: LedgerData,
  base: TxBase,
  p: { accountId: string; amount: number; envelopeId?: string },
): Transaction {
  assertPositiveInt(p.amount);
  const a = findAccount(data, p.accountId);
  const postings: Posting[] = [{ accountId: a.id, amount: -p.amount }];
  if (p.envelopeId) {
    const e = findEnvelope(data, p.envelopeId);
    if (e.kind === 'card_reserve') throw new FinanceError('不能直接從已留作卡費支出');
    postings.push({ envelopeId: e.id, amount: -p.amount });
  }
  if (a.kind === 'credit_card') {
    const reserve = reserveEnvelopeFor(data, a.id);
    postings.push({ envelopeId: reserve.id, amount: p.amount });
  }
  return makeTx(base, 'expense', postings);
}

/** 帳戶間轉帳（現金、銀行之間）。不影響分帳與未分配。 */
export function makeTransfer(
  data: LedgerData,
  base: TxBase,
  p: { fromAccountId: string; toAccountId: string; amount: number; fromEnvelopeId?: string; envelopeAmount?: number },
): Transaction {
  assertPositiveInt(p.amount);
  if (p.fromAccountId === p.toAccountId) throw new FinanceError('轉出與轉入帳戶不能相同');
  const from = findAccount(data, p.fromAccountId);
  const to = findAccount(data, p.toAccountId);
  if (!isCashLike(from) || !isCashLike(to)) {
    throw new FinanceError('轉帳只限現金與銀行帳戶；繳卡費請用「繳卡費」');
  }
  // 預設從轉出帳戶的「待安排」轉出；不夠時要指定這次動用哪個用途。轉入的錢在對方帳戶成為待安排。
  const view = computeHolds(data);
  const envPart = p.fromEnvelopeId ? (p.envelopeAmount ?? p.amount) : 0;
  if (envPart < 0 || envPart > p.amount) throw new FinanceError('動用用途的金額不正確');
  const freePart = p.amount - envPart;
  const free = view.free.get(from.id) ?? 0;
  if (freePart > free) {
    throw new FinanceError(`「${from.name}」的待安排只有 ${Math.max(0, free)} 元，還差 ${freePart - Math.max(0, free)} 元，請選這次動用哪個用途`);
  }
  const postings: Posting[] = [
    { accountId: from.id, amount: -p.amount },
    { accountId: to.id, amount: p.amount },
  ];
  if (envPart) {
    const env = findEnvelope(data, p.fromEnvelopeId!);
    if (env.kind === 'card_reserve') throw new FinanceError('已留作卡費只能用於繳卡費');
    const inAcc = heldIn(view, from.id, env.id);
    if (envPart > inAcc) throw new FinanceError(`「${from.name}」裡的${env.name}只有 ${Math.max(0, inAcc)} 元`);
    postings.push({ envelopeId: env.id, amount: -envPart, holdAccountId: from.id });
  }
  const tx = makeTx(base, 'transfer', postings);
  tx.holdsFixed = true;
  return tx;
}

/**
 * 分配／調撥：未分配 → 分帳、分帳 → 分帳、分帳 → 未分配。
 * fromEnvelopeId 或 toEnvelopeId 留空代表「未分配」。
 * 來源必須有足夠可動用資金（F03）。
 */
/** 在某個帳戶裡安排用途：錢不離開這個帳戶，只改變它的用途明細與待安排。 */
function makeAccountAllocation(
  data: LedgerData,
  base: TxBase,
  p: { fromEnvelopeId?: string; toEnvelopeId?: string; amount: number; accountId: string },
): Transaction {
  const acc = findAccount(data, p.accountId);
  if (!isCashLike(acc)) throw new FinanceError('請選擇現金或銀行帳戶');
  const view = computeHolds(data);
  const postings: Posting[] = [];
  if (p.fromEnvelopeId) {
    const from = findEnvelope(data, p.fromEnvelopeId);
    if (from.kind === 'card_reserve') throw new FinanceError('已留作卡費只能用於繳卡費');
    const avail = heldIn(view, acc.id, from.id);
    if (avail < p.amount) throw new FinanceError(`「${acc.name}」裡的${from.name}只有 ${Math.max(0, avail)} 元`);
    postings.push({ envelopeId: from.id, amount: -p.amount, holdAccountId: acc.id });
  } else {
    const free = view.free.get(acc.id) ?? 0;
    if (free < p.amount) throw new FinanceError(`「${acc.name}」的待安排只有 ${Math.max(0, free)} 元`);
  }
  if (p.toEnvelopeId) {
    const to = findEnvelope(data, p.toEnvelopeId);
    if (to.kind === 'card_reserve') throw new FinanceError('已留作卡費由刷卡自動移入，不能手動分配');
    postings.push({ envelopeId: to.id, amount: p.amount, holdAccountId: acc.id });
  }
  const tx = makeTx(base, 'allocate', postings);
  tx.holdsFixed = true;
  return tx;
}

/** 把「待確認歸屬」的用途金額指定到某個帳戶（舊資料升級後由使用者處理）。 */
export function makeHoldAssignment(
  data: LedgerData,
  base: TxBase,
  p: { envelopeId: string; accountId: string; amount: number },
): Transaction {
  assertPositiveInt(p.amount);
  const acc = findAccount(data, p.accountId);
  if (!isCashLike(acc)) throw new FinanceError('請選擇現金或銀行帳戶');
  const env = findEnvelope(data, p.envelopeId);
  const view = computeHolds(data);
  const loose = view.unheld.get(env.id) ?? 0;
  if (p.amount > loose) throw new FinanceError(`${env.name}待確認歸屬只有 ${loose} 元`);
  const free = view.free.get(acc.id) ?? 0;
  if (p.amount > free) throw new FinanceError(`「${acc.name}」的待安排只有 ${Math.max(0, free)} 元，放不下 ${p.amount} 元；請先確認這筆錢實際在哪個帳戶`);
  const tx = makeTx(base, 'allocate', [
    { envelopeId: env.id, amount: -p.amount },
    { envelopeId: env.id, amount: p.amount, holdAccountId: acc.id },
  ]);
  tx.holdsFixed = true;
  tx.ref = 'hold:assign';
  return tx;
}

export function makeAllocation(
  data: LedgerData,
  base: TxBase,
  p: { fromEnvelopeId?: string; toEnvelopeId?: string; amount: number; accountId?: string },
): Transaction {
  assertPositiveInt(p.amount);
  if (!p.fromEnvelopeId && !p.toEnvelopeId) throw new FinanceError('請選擇用途');
  if (p.fromEnvelopeId === p.toEnvelopeId) throw new FinanceError('來源與目標不能相同');
  if (p.accountId) return makeAccountAllocation(data, base, { ...p, accountId: p.accountId });
  const bal = computeBalances(data);
  const postings: Posting[] = [];
  if (p.fromEnvelopeId) {
    const from = findEnvelope(data, p.fromEnvelopeId);
    if (from.kind === 'card_reserve') {
      throw new FinanceError('已留作卡費只能用於繳卡費');
    }
    const avail = bal.envelope.get(from.id) ?? 0;
    if (avail < p.amount) throw new FinanceError(`「${from.name}」可動用只有 ${avail} 元`);
    postings.push({ envelopeId: from.id, amount: -p.amount });
  } else if (bal.unassigned < p.amount) {
    throw new FinanceError(`待安排合計只有 ${bal.unassigned} 元`);
  }
  if (p.toEnvelopeId) {
    const to = findEnvelope(data, p.toEnvelopeId);
    if (to.kind === 'card_reserve') {
      throw new FinanceError('已留作卡費由刷卡自動移入，不能手動分配');
    }
    postings.push({ envelopeId: to.id, amount: p.amount });
  }
  return makeTx(base, 'allocate', postings);
}

/**
 * 繳卡費：銀行／現金減少、卡債減少、待繳卡費準備減少。清償，不算支出。
 * 準備不足時（Week 01）拒絕並回報缺口；不足時的補足方式待規則確認。
 */
export function makeCardPayment(
  data: LedgerData,
  base: TxBase,
  p: { fromAccountId: string; cardAccountId: string; amount: number },
): Transaction {
  assertPositiveInt(p.amount);
  const from = findAccount(data, p.fromAccountId);
  const card = findAccount(data, p.cardAccountId);
  if (!isCashLike(from)) throw new FinanceError('請從現金或銀行帳戶繳款');
  if (card.kind !== 'credit_card') throw new FinanceError('請選擇信用卡');
  const bal = computeBalances(data);
  const debt = -(bal.account.get(card.id) ?? 0);
  if (p.amount > debt) throw new FinanceError(`這張卡目前只欠 ${debt} 元`);
  const reserve = reserveEnvelopeFor(data, card.id);
  const reserveBal = bal.envelope.get(reserve.id) ?? 0;
  if (reserveBal < p.amount) {
    throw new FinanceError(`已留作卡費只有 ${reserveBal} 元，缺口 ${p.amount - reserveBal} 元`);
  }
  return makeTx(base, 'card_payment', [
    { accountId: from.id, amount: -p.amount },
    { accountId: card.id, amount: p.amount },
    { envelopeId: reserve.id, amount: -p.amount },
  ]);
}

/**
 * 期初餘額。
 * - 現金／銀行：帳戶增加，成為未分配。
 * - 信用卡（已有欠款）：卡債增加，並從未分配移入待繳卡費準備。
 */
export function makeOpeningBalance(
  data: LedgerData,
  base: TxBase,
  p: { accountId: string; amount: number },
): Transaction {
  assertPositiveInt(p.amount);
  const a = findAccount(data, p.accountId);
  if (isCashLike(a)) {
    return makeTx(base, 'opening_balance', [{ accountId: a.id, amount: p.amount }]);
  }
  const reserve = reserveEnvelopeFor(data, a.id);
  return makeTx(base, 'opening_balance', [
    { accountId: a.id, amount: -p.amount },
    { envelopeId: reserve.id, amount: p.amount },
  ]);
}

// ───────────────────────── 驗證 ─────────────────────────

export function validateTransaction(tx: Transaction): void {
  if (!tx.postings.length && !(tx.kind === 'budget_adjust' && tx.budgetMoves?.length)) throw new FinanceError('交易沒有任何分錄');
  for (const m of tx.budgetMoves ?? []) {
    assertInt(m.delta);
    if (!isDateString(m.date) || !m.envelopeId) throw new FinanceError('預算增減格式錯誤');
  }
  for (const p of tx.postings) {
    assertInt(p.amount);
    if (!!p.accountId === !!p.envelopeId) {
      throw new FinanceError('每條分錄只能指定帳戶或用途其中之一');
    }
    if (p.holdAccountId && !p.envelopeId) throw new FinanceError('只有用途分錄可以指定持有帳戶');
  }
}

/** 檢查整份帳本的引用與金額是否有效，回傳錯誤訊息清單（空陣列代表通過）。 */
export function validateLedger(
  data: Pick<LedgerData, 'accounts' | 'envelopes' | 'transactions'> & Partial<LedgerData>,
): string[] {
  const errors: string[] = [];
  const accIds = new Set(data.accounts.map((a) => a.id));
  const envIds = new Set(data.envelopes.map((e) => e.id));
  if (accIds.size !== data.accounts.length) errors.push('帳戶 ID 重複');
  if (envIds.size !== data.envelopes.length) errors.push('用途 ID 重複');
  const txIds = new Set<string>();
  for (const tx of data.transactions) {
    if (txIds.has(tx.id)) errors.push(`交易 ID 重複：${tx.id}`);
    txIds.add(tx.id);
    if (!isDateString(tx.date)) errors.push(`交易 ${tx.id} 日期格式錯誤`);
    try {
      validateTransaction(tx);
    } catch (e) {
      errors.push(`交易 ${tx.id}：${(e as Error).message}`);
    }
    for (const p of tx.postings ?? []) {
      if (p.accountId && !accIds.has(p.accountId)) errors.push(`交易 ${tx.id} 指向不存在的帳戶`);
      if (p.envelopeId && !envIds.has(p.envelopeId)) errors.push(`交易 ${tx.id} 指向不存在的用途`);
      if (p.holdAccountId && !accIds.has(p.holdAccountId)) errors.push(`交易 ${tx.id} 的用途指向不存在的帳戶`);
    }
  }
  for (const e of data.envelopes) {
    if (e.kind === 'card_reserve' && (!e.cardAccountId || !accIds.has(e.cardAccountId))) {
      errors.push(`已留作卡費「${e.name}」沒有對應的信用卡`);
    }
  }
  // Week 02 資料
  const isInt = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n);
  for (const c of data.weekConfigs ?? []) {
    if (!isDateString(c.effectiveFrom) || !Number.isInteger(c.startDay) || c.startDay < 0 || c.startDay > 6)
      errors.push('週起始日設定格式錯誤');
  }
  for (const r of data.budgetRules ?? []) {
    if (!envIds.has(r.envelopeId)) errors.push('預算規則指向不存在的用途');
    if (!isInt(r.amount) || r.amount < 0 || !isDateString(r.effectiveFrom) || !['weekly', 'daily', 'monthly', 'yearly'].includes(r.mode))
      errors.push('預算規則格式錯誤');
    else if (r.mode === 'yearly' && ((r.reserve !== undefined && !['monthly', 'weekly', 'due'].includes(r.reserve)) || (r.remindOn !== undefined && !isDateString(r.remindOn))))
      errors.push('年費設定格式錯誤');
  }
  for (const st of data.settlements ?? []) {
    if (!isDateString(st.periodStart) || !isDateString(st.periodEnd) || !Array.isArray(st.lines) || !Array.isArray(st.reviews))
      errors.push('週結算格式錯誤');
    else if (st.lines.some((l) => !envIds.has(l.envelopeId) || !isInt(l.budget) || !isInt(l.spent)))
      errors.push('週結算內容錯誤');
  }
  for (const pl of data.installments ?? []) {
    if (!accIds.has(pl.cardAccountId) || !envIds.has(pl.envelopeId) || !txIds.has(pl.purchaseTxId))
      errors.push('分期計畫指向不存在的資料');
    else if (!Array.isArray(pl.schedule) || pl.schedule.some((x) => !isInt(x.amount) || x.amount < 0 || !isDateString(x.billDate)))
      errors.push('分期計畫格式錯誤');
  }
  for (const g of data.goals ?? []) {
    if (!envIds.has(g.envelopeId)) errors.push('儲蓄目標指向不存在的用途');
    else if (!isInt(g.target) || !Array.isArray(g.stages) || !g.stages.every(isInt)) errors.push('儲蓄目標格式錯誤');
  }
  for (const r of data.rewards ?? []) {
    if (!isInt(r.amount) || typeof r.sourceKey !== 'string') errors.push('獎勵紀錄格式錯誤');
  }
  return [...new Set(errors)];
}
