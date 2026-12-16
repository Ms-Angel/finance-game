import type { Transaction } from './types';

/**
 * 交易索引：多年帳本（十年約三萬筆）時，首頁要對每個結算週查「已用」「預算增減」「存入」，
 * 逐週掃全部交易會變成 O(週數×交易數)。這裡對同一份交易陣列只整理一次，之後用二分搜尋取區間合計。
 *
 * 帳本每次寫入都會產生新的 transactions 陣列，所以用陣列本身當快取鍵；
 * 另外比對長度，避免有人在原陣列上 push 後拿到舊索引。只是計算快取，不存檔、不改資料格式。
 */

/** 依日期排序的金額序列，附前綴和，可在 O(log n) 取任一日期區間的合計。 */
class DateSums {
  private dates: string[] = [];
  private prefix: number[] = [0];

  constructor(items: { date: string; amount: number }[]) {
    items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    let s = 0;
    for (const it of items) {
      this.dates.push(it.date);
      s += it.amount;
      this.prefix.push(s);
    }
  }

  /** 第一個 ≥ date（after=false）或 > date（after=true）的位置 */
  private bound(date: string, after: boolean): number {
    let lo = 0;
    let hi = this.dates.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const d = this.dates[mid];
      if (d < date || (after && d === date)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  sum(start: string, end: string): number {
    if (end < start) return 0;
    return this.prefix[this.bound(end, true)] - this.prefix[this.bound(start, false)];
  }
}

const EMPTY = new DateSums([]);

/** 會占用用途預算的交易：一般支出、分期入帳、退款（負的占用）。 */
export const SPEND_KINDS = new Set<Transaction['kind']>(['expense', 'installment_bill', 'refund']);

export interface TxIndex {
  /** 某用途在期間內實際占用的預算（退款會扣回） */
  spent(envelopeId: string, start: string, end: string): number;
  /** 某用途在期間內的預算增減（budgetMoves） */
  moves(envelopeId: string, start: string, end: string): number;
  /** 某 ref 的有效交易（例如 surplus:<結算 id>），依原陣列順序 */
  byRef(ref: string): Transaction[];
  /** 期間內每日結餘存入（ref＝daily:…）的金額合計 */
  dailyDeposited(start: string, end: string): number;
}

type Entry = { length: number; index: TxIndex };
const cache = new WeakMap<Transaction[], Entry>();

/** 結餘存入的金額＝存到目標那一條正分錄（與 readDeposit 相同的判斷）。 */
function depositAmount(tx: Transaction): number {
  return tx.postings.find((p) => p.amount > 0 && p.envelopeId)?.amount ?? 0;
}

function build(txs: Transaction[]): TxIndex {
  const spend = new Map<string, { date: string; amount: number }[]>();
  const moves = new Map<string, { date: string; amount: number }[]>();
  const refs = new Map<string, Transaction[]>();
  const daily: { date: string; amount: number }[] = [];
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };
  for (const tx of txs) {
    if (tx.deletedAt) continue;
    if (SPEND_KINDS.has(tx.kind)) {
      for (const p of tx.postings) if (p.envelopeId) push(spend, p.envelopeId, { date: tx.date, amount: -p.amount });
    }
    for (const m of tx.budgetMoves ?? []) push(moves, m.envelopeId, { date: m.date, amount: m.delta });
    if (tx.ref) {
      push(refs, tx.ref, tx);
      if (tx.kind === 'allocate' && tx.ref.startsWith('daily:')) daily.push({ date: tx.date, amount: depositAmount(tx) });
    }
  }
  const sums = (m: Map<string, { date: string; amount: number }[]>) => new Map([...m].map(([k, v]) => [k, new DateSums(v)]));
  const spendSums = sums(spend);
  const moveSums = sums(moves);
  const dailySums = new DateSums(daily);
  return {
    spent: (id, s, e) => (spendSums.get(id) ?? EMPTY).sum(s, e),
    moves: (id, s, e) => (moveSums.get(id) ?? EMPTY).sum(s, e),
    byRef: (ref) => refs.get(ref) ?? [],
    dailyDeposited: (s, e) => dailySums.sum(s, e),
  };
}

export function txIndex(txs: Transaction[]): TxIndex {
  const hit = cache.get(txs);
  if (hit && hit.length === txs.length) return hit.index;
  const index = build(txs);
  cache.set(txs, { length: txs.length, index });
  return index;
}
