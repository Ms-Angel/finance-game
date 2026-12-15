/**
 * 每個實際帳戶的用途明細：用途（分帳）裡的錢，放在哪一個現金／銀行帳戶。
 *
 * 分帳分錄可以帶 holdAccountId，代表這筆用途的錢實際放在哪個帳戶。
 * - 某帳戶的用途明細＝持有在這個帳戶的各分帳合計（待繳卡費準備會顯示成「已留作某卡費」）。
 * - 某帳戶的待安排＝帳戶餘額 − 持有在這個帳戶的用途合計。兩者相加一定等於帳戶餘額。
 * - 沒有 holdAccountId 的分帳分錄（舊資料無法判定）列為「待確認歸屬」，原金額保留，由使用者指定帳戶。
 *
 * 新交易在寫入前由 assignHolds 補上持有帳戶：
 * - 用現金／銀行帳戶付款或退款：用途的錢就在那個帳戶增減。
 * - 繳卡費：待繳卡費準備優先從付款帳戶扣，不夠再從其他帳戶的準備扣。
 * - 分帳之間移動（刷卡、分期入帳、結餘存入…）：錢跟著原本放的帳戶走。
 * - 從未分配撥進用途：優先用指定帳戶，否則用待安排最多的帳戶。
 * 使用者明確指定帳戶的交易（用途調撥、轉帳動用用途、指定歸屬）設 holdsFixed，不再自動改。
 */
import { activeTransactions, computeBalances, isCashLike } from './ledger';
import type { Account, LedgerData, Posting, Transaction } from './types';

export interface HoldView {
  /** 帳戶 → 分帳 → 金額 */
  byAccount: Map<string, Map<string, number>>;
  /** 分帳 → 待確認歸屬的金額 */
  unheld: Map<string, number>;
  /** 帳戶 → 待安排 */
  free: Map<string, number>;
}

export function computeHolds(data: Pick<LedgerData, 'accounts' | 'envelopes' | 'transactions'>): HoldView {
  const byAccount = new Map<string, Map<string, number>>();
  const unheld = new Map<string, number>();
  const cash = data.accounts.filter(isCashLike);
  for (const a of cash) byAccount.set(a.id, new Map());
  for (const tx of activeTransactions(data.transactions)) {
    for (const p of tx.postings) {
      if (!p.envelopeId) continue;
      if (p.holdAccountId) {
        let m = byAccount.get(p.holdAccountId);
        if (!m) byAccount.set(p.holdAccountId, (m = new Map()));
        m.set(p.envelopeId, (m.get(p.envelopeId) ?? 0) + p.amount);
      } else unheld.set(p.envelopeId, (unheld.get(p.envelopeId) ?? 0) + p.amount);
    }
  }
  const bal = computeBalances(data);
  const free = new Map<string, number>();
  for (const a of cash) {
    const held = [...(byAccount.get(a.id)?.values() ?? [])].reduce((s, n) => s + n, 0);
    free.set(a.id, (bal.account.get(a.id) ?? 0) - held);
  }
  return { byAccount, unheld, free };
}

/** 某分帳在某帳戶裡的金額。 */
export function heldIn(view: HoldView, accountId: string, envelopeId: string): number {
  return view.byAccount.get(accountId)?.get(envelopeId) ?? 0;
}

type Piece = [account: string | undefined, amount: number];

function sortByPrefer(entries: [string, number][], prefer?: string): [string, number][] {
  return entries.filter(([, n]) => n > 0).sort((a, b) => (a[0] === prefer ? -1 : b[0] === prefer ? 1 : b[1] - a[1]));
}

/**
 * 補上交易中分帳分錄的持有帳戶（已有的不動）。
 * data 不含這筆交易本身。
 */
export function assignHolds(data: LedgerData, tx: Transaction): Transaction {
  if (tx.holdsFixed || tx.deletedAt) return tx;
  const lacking = tx.postings.filter((p) => p.envelopeId && !p.holdAccountId);
  if (!lacking.length) return tx;
  const acc = (id?: string) => data.accounts.find((a) => a.id === id);
  const cashAcc = tx.postings.find((p) => p.accountId && isCashLikeSafe(acc(p.accountId)))?.accountId;
  const cashAccounts = data.accounts.filter(isCashLike);
  const fallback = cashAccounts.length === 1 ? cashAccounts[0].id : undefined;
  const view = computeHolds(data);
  // 刷卡（含分期入帳、刷卡退款）：卡費預留優先留在預計繳款帳戶；用途的錢不夠時，不足的部分不歸任何帳戶，顯示為「還差」
  const card = tx.postings.map((p) => acc(p.accountId)).find((a) => a?.kind === 'credit_card');
  const planned = acc(card?.card?.payFromAccountId);
  const prefer = cashAcc ?? (planned && !planned.archivedAt && isCashLike(planned) ? planned.id : undefined);
  const shortMode = !!card && !cashAcc;
  const out: Posting[] = tx.postings.filter((p) => !(p.envelopeId && !p.holdAccountId));

  if (cashAcc && tx.kind !== 'card_payment') {
    // 用這個帳戶付款或退款：用途的錢就在這個帳戶增減
    for (const p of lacking) out.push({ ...p, holdAccountId: cashAcc });
    return { ...tx, postings: merge(out) };
  }

  // 從分帳的持有帳戶扣（先扣偏好帳戶，再扣最多的，最後才扣待確認歸屬）
  const drawEnvelope = (envelopeId: string, amount: number, prefer?: string): Piece[] => {
    const held = [...view.byAccount.entries()].map(([a, m]) => [a, m.get(envelopeId) ?? 0] as [string, number]);
    const pieces: Piece[] = [];
    let left = amount;
    for (const [a, n] of sortByPrefer(held, prefer)) {
      if (!left) break;
      const take = Math.min(n, left);
      pieces.push([a, take]);
      view.byAccount.get(a)!.set(envelopeId, n - take);
      left -= take;
    }
    const loose = view.unheld.get(envelopeId) ?? 0;
    if (left && loose > 0) {
      const take = Math.min(loose, left);
      pieces.push([undefined, take]);
      view.unheld.set(envelopeId, loose - take);
      left -= take;
    }
    if (left) pieces.push([shortMode ? undefined : (prefer ?? sortByPrefer(held)[0]?.[0] ?? fallback), left]);
    return pieces;
  };
  // 從各帳戶的待安排撥出
  const drawFree = (amount: number, prefer?: string): Piece[] => {
    const pieces: Piece[] = [];
    let left = amount;
    for (const [a, n] of sortByPrefer([...view.free.entries()], prefer)) {
      if (!left) break;
      const take = Math.min(n, left);
      pieces.push([a, take]);
      view.free.set(a, n - take);
      left -= take;
    }
    if (left) pieces.push([shortMode ? undefined : (prefer ?? fallback ?? cashAccounts[0]?.id), left]);
    return pieces;
  };

  const pool: Piece[] = [];
  for (const p of lacking.filter((x) => x.amount < 0)) {
    for (const [a, n] of drawEnvelope(p.envelopeId!, -p.amount, prefer)) {
      out.push(hold(p.envelopeId!, -n, a));
      pool.push([a, n]);
    }
  }
  for (const p of lacking.filter((x) => x.amount > 0)) {
    let left = p.amount;
    while (left && pool.length) {
      const [a, n] = pool[0];
      const take = Math.min(n, left);
      out.push(hold(p.envelopeId!, take, a));
      left -= take;
      if (take === n) pool.shift();
      else pool[0] = [a, n - take];
    }
    if (left) for (const [a, n] of drawFree(left, prefer)) out.push(hold(p.envelopeId!, n, a));
  }
  return { ...tx, postings: merge(out) };
}

function isCashLikeSafe(a?: Account) {
  return !!a && isCashLike(a);
}

function hold(envelopeId: string, amount: number, account?: string): Posting {
  const p: Posting = { envelopeId, amount };
  if (account) p.holdAccountId = account;
  return p;
}

/** 合併同一分帳、同一持有帳戶的分錄，去掉 0。 */
function merge(postings: Posting[]): Posting[] {
  const out: Posting[] = [];
  for (const p of postings) {
    if (!p.envelopeId) {
      out.push(p);
      continue;
    }
    const same = out.find((q) => q.envelopeId === p.envelopeId && (q.holdAccountId ?? '') === (p.holdAccountId ?? '') && Math.sign(q.amount) === Math.sign(p.amount));
    if (same) same.amount += p.amount;
    else out.push({ ...p });
  }
  return out.filter((p) => p.amount !== 0);
}

/**
 * 舊資料升級：只有一個現金／銀行帳戶時，所有用途的錢一定在那個帳戶，直接補上。
 * 有多個帳戶時無法判定，保留原金額，列為「待確認歸屬」。
 */
export function migrateHolds(data: LedgerData): Transaction[] {
  const cash = data.accounts.filter(isCashLike);
  if (cash.length !== 1) return [];
  const id = cash[0].id;
  return data.transactions
    .filter((t) => t.postings.some((p) => p.envelopeId && !p.holdAccountId))
    .map((t) => ({ ...t, postings: t.postings.map((p) => (p.envelopeId && !p.holdAccountId ? { ...p, holdAccountId: id } : p)) }));
}

/** 依序補上持有帳戶後，把交易加入資料（預覽與寫入用同一套規則）。 */
export function withTransactions(data: LedgerData, txs: Transaction[]): LedgerData {
  let d = data;
  for (const tx of txs) {
    const rest = d.transactions.filter((t) => t.id !== tx.id);
    const t = assignHolds({ ...d, transactions: rest }, tx);
    d = { ...d, transactions: [...rest, t] };
  }
  return d;
}

export interface AccountChange {
  accountId: string;
  balance: [number, number];
  free: [number, number];
  items: { envelopeId: string; before: number; after: number }[];
}

/** 比較兩份資料各帳戶的餘額、用途與待安排，只列出有變動的帳戶。 */
export function holdsDiff(before: LedgerData, after: LedgerData): AccountChange[] {
  const vb = computeHolds(before);
  const va = computeHolds(after);
  const bb = computeBalances(before);
  const ba = computeBalances(after);
  const out: AccountChange[] = [];
  for (const a of after.accounts.filter(isCashLike)) {
    const envs = new Set([...(vb.byAccount.get(a.id)?.keys() ?? []), ...(va.byAccount.get(a.id)?.keys() ?? [])]);
    const items = [...envs]
      .map((e) => ({ envelopeId: e, before: heldIn(vb, a.id, e), after: heldIn(va, a.id, e) }))
      .filter((x) => x.before !== x.after);
    const balance: [number, number] = [bb.account.get(a.id) ?? 0, ba.account.get(a.id) ?? 0];
    const free: [number, number] = [vb.free.get(a.id) ?? 0, va.free.get(a.id) ?? 0];
    if (items.length || balance[0] !== balance[1] || free[0] !== free[1]) out.push({ accountId: a.id, balance, free, items });
  }
  return out;
}
