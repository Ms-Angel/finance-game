/**
 * 第 3 批新手引導第一段：用範例試一次（獨立範例帳本）。數字＝增補（二）A1。
 */
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { PRACTICE_DB, practiceEntryOk, practiceView, seedPractice } from '../src/app/practice';
import { DexieRepository } from '../src/storage/dexieRepository';

function clockAt(date: string) {
  let t = new Date(`${date}T02:00:00.000Z`).getTime();
  return { now: () => new Date((t += 1000)) };
}

describe('用範例試一次', () => {
  it('刷玉山卡 250 買午餐：今天餐費剩 50、已留作玉山卡費 250、生活銀行餘額仍 50,000', async () => {
    await Dexie.delete(PRACTICE_DB);
    const svc = new LedgerService(new DexieRepository(PRACTICE_DB), clockAt('2026-12-18'));
    await svc.init();
    const ids = await seedPractice(svc);
    expect(practiceView(svc.snapshot, ids, svc.today())).toEqual({ foodBudget: 300, foodLeft: 300, cardHeld: 0, bankBalance: 50_000 });
    expect(practiceEntryOk({ amount: 250, accountId: ids.bankId, envelopeId: ids.foodId }, ids)).toBe(false);
    expect(practiceEntryOk({ amount: 250, accountId: ids.cardId, envelopeId: ids.foodId }, ids)).toBe(true);
    await svc.expense({ accountId: ids.cardId, envelopeId: ids.foodId, amount: 250, memo: '午餐' });
    expect(practiceView(svc.snapshot, ids, svc.today())).toEqual({ foodBudget: 300, foodLeft: 50, cardHeld: 250, bankBalance: 50_000 });
  });

  it('範例在另一個資料庫：試完、刪掉範例後，自己的帳本原封不動', async () => {
    const mineName = `mine-${crypto.randomUUID()}`;
    const mine = new LedgerService(new DexieRepository(mineName), clockAt('2026-12-18'));
    await mine.init();
    const cash = await mine.addAccount({ name: '錢包', kind: 'cash', openingBalance: 1_234 });
    await mine.expense({ accountId: cash.id, amount: 34, memo: '飲料' });
    const before = JSON.stringify(mine.snapshot);

    await Dexie.delete(PRACTICE_DB);
    const pr = new LedgerService(new DexieRepository(PRACTICE_DB), clockAt('2026-12-18'));
    await pr.init();
    const ids = await seedPractice(pr);
    await pr.expense({ accountId: ids.cardId, envelopeId: ids.foodId, amount: 250 });
    await Dexie.delete(PRACTICE_DB);

    const reopened = new LedgerService(new DexieRepository(mineName), clockAt('2026-12-18'));
    await reopened.init();
    expect(JSON.stringify(reopened.snapshot)).toBe(before);
    expect(reopened.snapshot.accounts.map((a) => a.name)).toEqual(['錢包']);
    expect(await Dexie.exists(PRACTICE_DB)).toBe(false);
  });
});
