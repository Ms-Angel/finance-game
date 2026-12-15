/**
 * 逐戶對帳（使用者 12/16 案例，金額虛構）：帳戶名稱與數量由使用者自訂，這裡用五個帳戶示範。
 * 薪水 40,000 進薪轉，再轉到生活 20,000、旅遊 5,000、願望清單 5,000、固定存款 8,000。
 */
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { computeBalances } from '../src/core/ledger';
import { accountFlows, accountTotals, isBankFlow } from '../src/core/reconcile';
import { MemoryRepository } from '../src/storage/repository';

function clockAt(date: string) {
  let t = new Date(`${date}T02:00:00.000Z`).getTime();
  return { now: () => new Date((t += 1000)) };
}

async function setup() {
  const svc = new LedgerService(new MemoryRepository(), clockAt('2026-12-16'));
  await svc.init();
  const names = ['薪轉', '生活', '旅遊', '願望清單', '固定存款'];
  const acc: Record<string, string> = {};
  for (const n of names) acc[n] = (await svc.addAccount({ name: n, kind: 'bank' })).id;
  await svc.income({ accountId: acc['薪轉'], amount: 40_000, memo: '薪資' });
  for (const [to, amt] of [['生活', 20_000], ['旅遊', 5_000], ['願望清單', 5_000], ['固定存款', 8_000]] as const)
    await svc.transfer({ fromAccountId: acc['薪轉'], toAccountId: acc[to], amount: amt });
  return { svc, acc };
}

describe('逐戶對帳', () => {
  it('五個帳戶各自的餘額對得上，合計仍是 40,000；轉帳不是收入或支出', async () => {
    const { svc, acc } = await setup();
    const bal = computeBalances(svc.snapshot);
    expect(['薪轉', '生活', '旅遊', '願望清單', '固定存款'].map((n) => bal.account.get(acc[n]))).toEqual([2_000, 20_000, 5_000, 5_000, 8_000]);
    expect(bal.cashTotal).toBe(40_000);
    const txs = svc.snapshot.transactions;
    expect(txs.filter((t) => t.kind === 'income').reduce((s, t) => s + t.postings[0].amount, 0)).toBe(40_000);
    expect(txs.filter((t) => t.kind === 'expense')).toHaveLength(0);
  });

  it('薪轉帳戶的流水：收入 40,000，4 筆轉出，每筆之後的餘額遞減到 2,000', async () => {
    const { svc, acc } = await setup();
    const f = accountFlows(svc.snapshot, acc['薪轉']);
    expect([...f.values()].map((x) => [x.direction, x.delta, x.balanceAfter])).toEqual([
      ['in', 40_000, 40_000],
      ['out', -20_000, 20_000],
      ['out', -5_000, 15_000],
      ['out', -5_000, 10_000],
      ['out', -8_000, 2_000],
    ]);
    expect(accountTotals(f, svc.snapshot.transactions)).toEqual({ in: 40_000, out: 38_000 });
  });

  it('同一筆轉帳：在生活帳戶顯示「從薪轉轉入」；用途調撥不出現在帳戶流水；付午餐 200 後生活剩 19,800', async () => {
    const { svc, acc } = await setup();
    const food = await svc.addEnvelope({ name: '餐費' });
    const alloc = await svc.allocate({ toEnvelopeId: food.id, amount: 9_000 });
    expect(isBankFlow(alloc)).toBe(false);
    await svc.expense({ accountId: acc['生活'], envelopeId: food.id, amount: 200, memo: '午餐' });
    const f = accountFlows(svc.snapshot, acc['生活']);
    const first = [...f.values()][0];
    expect([first.direction, first.delta, first.counterpartId]).toEqual(['in', 20_000, acc['薪轉']]);
    expect(f.has(alloc.id)).toBe(false);
    expect([...f.values()].at(-1)!.balanceAfter).toBe(19_800);
    expect(computeBalances(svc.snapshot).envelope.get(food.id)).toBe(8_800);
  });
});
