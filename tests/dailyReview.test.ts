/**
 * 每日達標與隔日回顧（第 2 批，Wind 12/17 規則）。所有金額皆為虛構測試資料。
 */
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { dayReview } from '../src/core/dailyReview';
import { readTxFields } from '../src/core/edit';
import { pointsBalance } from '../src/core/goals';
import { totalEligible } from '../src/core/surplus';
import { MemoryRepository } from '../src/storage/repository';

function clockAt(date: string) {
  let t = new Date(`${date}T02:00:00.000Z`).getTime();
  return {
    now: () => new Date((t += 1000)),
    set(d: string) {
      t = new Date(`${d}T02:00:00.000Z`).getTime();
    },
  };
}

/** 12/16 開始使用：生活 50,000、餐費每天 300。 */
async function setup() {
  const clock = clockAt('2026-12-16');
  const repo = new MemoryRepository();
  const svc = new LedgerService(repo, clock);
  await svc.init();
  const bank = await svc.addAccount({ name: '生活', kind: 'bank', openingBalance: 50_000 });
  const food = await svc.addEnvelope({ name: '餐費' });
  await svc.allocate({ toEnvelopeId: food.id, amount: 2_100 });
  await svc.setBudget({ envelopeId: food.id, mode: 'daily', amount: 300 });
  const nextDay = async () => {
    clock.set('2026-12-17');
    const next = new LedgerService(repo, clock);
    await next.init();
    return next;
  };
  return { svc, bank, food, nextDay };
}

describe('隔日回顧', () => {
  it('昨天預算 300、記 250：達標；今天補記一筆昨天的 100 → 超出 50，不動積分與獎勵資格', async () => {
    const { svc, bank, food, nextDay } = await setup();
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 250, memo: '午餐' });
    const today = await nextDay();
    expect(today.today()).toBe('2026-12-17');
    const r1 = dayReview(today.snapshot, '2026-12-16');
    expect(r1).toMatchObject({ kind: 'result', budget: 300, spent: 250, achieved: true, over: 0 });

    const points = pointsBalance(today.snapshot.rewards);
    const eligible = totalEligible(today.snapshot);
    const rewards = today.snapshot.rewards.length;
    await today.expense({ accountId: bank.id, envelopeId: food.id, amount: 100, date: '2026-12-16', memo: '補記晚餐' });
    const r2 = dayReview(today.snapshot, '2026-12-16');
    expect(r2).toMatchObject({ kind: 'result', budget: 300, spent: 350, achieved: false, over: 50 });
    expect(pointsBalance(today.snapshot.rewards)).toBe(points);
    expect(totalEligible(today.snapshot)).toBe(eligible);
    expect(today.snapshot.rewards.length).toBe(rewards);
  });

  it('剛好花完 300 也算達標', async () => {
    const { svc, bank, food, nextDay } = await setup();
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 300 });
    const today = await nextDay();
    expect(dayReview(today.snapshot, '2026-12-16')).toMatchObject({ kind: 'result', achieved: true, spent: 300, budget: 300 });
  });

  it('修改昨天那筆的金額，結果跟著更新', async () => {
    const { svc, bank, food, nextDay } = await setup();
    const tx = await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 250 });
    const today = await nextDay();
    await today.editTransaction(tx.id, { ...readTxFields(today.snapshot, tx), amount: 320 });
    expect(dayReview(today.snapshot, '2026-12-16')).toMatchObject({ kind: 'result', achieved: false, over: 20 });
  });

  it('昨天沒有支出紀錄：顯示沒有支出紀錄，不判定達標', async () => {
    const { nextDay } = await setup();
    const today = await nextDay();
    expect(dayReview(today.snapshot, '2026-12-16')).toMatchObject({ kind: 'no-spending', budget: 300 });
  });

  it('尚未開始使用的日子、沒有設定預算的日子都略過', async () => {
    const { nextDay } = await setup();
    const today = await nextDay();
    expect(dayReview(today.snapshot, '2026-12-15')).toEqual({ kind: 'skip', date: '2026-12-15', reason: 'not-started' });

    const clock = clockAt('2026-12-16');
    const plain = new LedgerService(new MemoryRepository(), clock);
    await plain.init();
    const bank = await plain.addAccount({ name: '生活', kind: 'bank', openingBalance: 1_000 });
    await plain.expense({ accountId: bank.id, amount: 80 });
    expect(dayReview(plain.snapshot, '2026-12-16')).toEqual({ kind: 'skip', date: '2026-12-16', reason: 'no-budget' });
  });
});
