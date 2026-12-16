/**
 * 多年帳本：交易索引的區間合計要和逐筆計算完全相同（含刪除、退款、預算增減、每日存入），
 * 而且帳本換成新陣列或原陣列多了一筆時，不能拿到舊結果。所有金額皆為虛構測試資料。
 */
import { describe, expect, it } from 'vitest';
import { SPEND_KINDS, txIndex } from '../src/core/txIndex';
import type { Transaction } from '../src/core/types';

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const day = (n: number) => new Date(Date.UTC(2024, 0, 1) + n * 864e5).toISOString().slice(0, 10);
const ENVS = ['food', 'bus', 'fun'];

function ledger(n: number, seed = 1): Transaction[] {
  const r = rng(seed);
  const kinds: Transaction['kind'][] = ['expense', 'refund', 'installment_bill', 'allocate', 'income', 'budget_adjust'];
  const out: Transaction[] = [];
  for (let i = 0; i < n; i++) {
    const kind = kinds[Math.floor(r() * kinds.length)];
    const env = ENVS[Math.floor(r() * ENVS.length)];
    const date = day(Math.floor(r() * 900));
    const amt = 1 + Math.floor(r() * 500);
    const tx: Transaction = {
      id: `t${i}`,
      date,
      kind,
      createdAt: `${date}T00:00:00Z`,
      updatedAt: `${date}T00:00:00Z`,
      postings: kind === 'refund' ? [{ envelopeId: env, amount: amt }] : [{ envelopeId: env, amount: -amt }],
    };
    if (kind === 'allocate' && r() < 0.5) {
      tx.ref = r() < 0.5 ? `daily:${date}` : `surplus:s${i % 7}`;
      tx.postings = [{ envelopeId: env, amount: -amt }, { envelopeId: 'goal', amount: amt }];
    }
    if (r() < 0.3) tx.budgetMoves = [{ envelopeId: env, date: day(Math.floor(r() * 900)), delta: Math.floor(r() * 200) - 100 }];
    if (r() < 0.1) tx.deletedAt = `${date}T01:00:00Z`;
    out.push(tx);
  }
  return out;
}

const live = (txs: Transaction[]) => txs.filter((t) => !t.deletedAt);
const naiveSpent = (txs: Transaction[], env: string, s: string, e: string) =>
  live(txs)
    .filter((t) => SPEND_KINDS.has(t.kind) && t.date >= s && t.date <= e)
    .flatMap((t) => t.postings)
    .filter((p) => p.envelopeId === env)
    .reduce((a, p) => a - p.amount, 0);
const naiveMoves = (txs: Transaction[], env: string, s: string, e: string) =>
  live(txs)
    .flatMap((t) => t.budgetMoves ?? [])
    .filter((m) => m.envelopeId === env && m.date >= s && m.date <= e)
    .reduce((a, m) => a + m.delta, 0);
const naiveDaily = (txs: Transaction[], s: string, e: string) =>
  live(txs)
    .filter((t) => t.kind === 'allocate' && t.ref?.startsWith('daily:') && t.date >= s && t.date <= e)
    .reduce((a, t) => a + (t.postings.find((p) => p.amount > 0)?.amount ?? 0), 0);

describe('交易索引（多年帳本）', () => {
  const txs = ledger(3000);
  const idx = txIndex(txs);
  const r = rng(99);
  const ranges = Array.from({ length: 300 }, () => {
    const a = Math.floor(r() * 950) - 20;
    const b = a + Math.floor(r() * 60) - 5; // 也測結束早於開始
    return [day(a), day(b)] as const;
  });

  it('已用、預算增減、每日存入的區間合計與逐筆計算相同', () => {
    for (const [s, e] of ranges) {
      for (const env of [...ENVS, 'none']) {
        expect(idx.spent(env, s, e)).toBe(naiveSpent(txs, env, s, e));
        expect(idx.moves(env, s, e)).toBe(naiveMoves(txs, env, s, e));
      }
      expect(idx.dailyDeposited(s, e)).toBe(naiveDaily(txs, s, e));
    }
  });

  it('單日區間（開始＝結束）包含當天', () => {
    const t = live(txs).find((x) => x.kind === 'expense')!;
    const env = t.postings[0].envelopeId!;
    expect(idx.spent(env, t.date, t.date)).toBe(naiveSpent(txs, env, t.date, t.date));
    expect(idx.spent(env, t.date, t.date)).toBeGreaterThan(0);
  });

  it('依 ref 取出有效交易，順序和原陣列相同，不含已刪除', () => {
    for (let k = 0; k < 7; k++) {
      const ref = `surplus:s${k}`;
      expect(idx.byRef(ref).map((t) => t.id)).toEqual(live(txs).filter((t) => t.ref === ref).map((t) => t.id));
    }
    expect(idx.byRef('surplus:none')).toEqual([]);
  });

  it('帳本換成新陣列或原陣列多一筆時重新整理，不會用到舊結果', () => {
    const extra: Transaction = { id: 'x', date: day(10), kind: 'expense', createdAt: '', updatedAt: '', postings: [{ envelopeId: 'food', amount: -1234 }] };
    const before = txIndex(txs).spent('food', day(10), day(10));
    const next = [...txs, extra];
    expect(txIndex(next).spent('food', day(10), day(10))).toBe(before + 1234);
    const mutated = ledger(50, 7);
    const b2 = txIndex(mutated).spent('food', day(0), day(900));
    mutated.push({ ...extra, id: 'y' });
    expect(txIndex(mutated).spent('food', day(0), day(900))).toBe(b2 + 1234);
    expect(txIndex(txs)).toBe(idx); // 同一陣列沒變就重用
  });
});
