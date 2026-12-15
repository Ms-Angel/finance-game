/**
 * 已留作繳卡費（使用者 12/17 驗收案例，金額虛構）：玉山卡刷電話費 1,399，預計由生活帳戶繳款。
 */
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { cardReserve } from '../src/core/cardHolds';
import { computeHolds, heldIn } from '../src/core/holds';
import { computeBalances } from '../src/core/ledger';
import { MemoryRepository } from '../src/storage/repository';

function clockAt(date: string) {
  let t = new Date(`${date}T02:00:00.000Z`).getTime();
  return { now: () => new Date((t += 1000)) };
}

async function setup(phoneBudget: number) {
  const svc = new LedgerService(new MemoryRepository(), clockAt('2026-12-17'));
  await svc.init();
  const pay = await svc.addAccount({ name: '薪轉', kind: 'bank' });
  const life = await svc.addAccount({ name: '生活', kind: 'bank' });
  const card = await svc.addAccount({ name: '玉山卡', kind: 'credit_card' });
  const food = await svc.addEnvelope({ name: '餐費' });
  const phone = await svc.addEnvelope({ name: '電話費' });
  await svc.income({ accountId: pay.id, amount: 40_000 });
  await svc.transfer({ fromAccountId: pay.id, toAccountId: life.id, amount: 20_000 });
  await svc.allocate({ toEnvelopeId: food.id, amount: 9_000, accountId: life.id });
  await svc.allocate({ toEnvelopeId: phone.id, amount: phoneBudget, accountId: life.id });
  await svc.setCardPayFrom(card.id, life.id);
  return { svc, pay, life, card, food, phone };
}

const v = (svc: LedgerService) => computeHolds(svc.snapshot);
const bal = (svc: LedgerService, id: string) => computeBalances(svc.snapshot).account.get(id) ?? 0;
const expenses = (svc: LedgerService) => svc.snapshot.transactions.filter((t) => t.kind === 'expense' && !t.deletedAt);

describe('已留作繳卡費', () => {
  it('刷電話費 1,399：記一筆支出；生活仍 20,000＝餐費 9,000＋電話費 1＋已留作玉山卡費 1,399＋待安排 9,600', async () => {
    const { svc, life, card, food, phone } = await setup(1_400);
    await svc.expense({ accountId: card.id, envelopeId: phone.id, amount: 1_399, memo: '電話費' });
    const cr = cardReserve(svc.snapshot, card.id);
    const h = v(svc);
    expect(expenses(svc)).toHaveLength(1);
    expect([bal(svc, life.id), heldIn(h, life.id, food.id), heldIn(h, life.id, phone.id), heldIn(h, life.id, cr.reserveId), h.free.get(life.id)]).toEqual([
      20_000, 9_000, 1, 1_399, 9_600,
    ]);
    expect([cr.heldTotal, cr.short, cr.need]).toEqual([1_399, 0, 1_399]);
  });

  it('實際從生活繳款後：銀行才降為 18,601，卡費預留歸零，電話費支出仍只有一筆', async () => {
    const { svc, life, card } = await setup(1_400);
    await svc.expense({ accountId: card.id, envelopeId: (await svc.snapshot.envelopes.find((e) => e.name === '電話費'))!.id, amount: 1_399 });
    await svc.payCard({ fromAccountId: life.id, cardAccountId: card.id, amount: 1_399 });
    const cr = cardReserve(svc.snapshot, card.id);
    expect([bal(svc, life.id), bal(svc, card.id), cr.heldTotal, cr.short, v(svc).free.get(life.id)]).toEqual([18_601, 0, 0, 0, 9_600]);
    expect(expenses(svc)).toHaveLength(1);
  });

  it('電話費只安排 1,000：已留 1,000、還差 399；從生活待安排補 399 後已留 1,399', async () => {
    const { svc, life, card, phone } = await setup(1_000);
    await svc.expense({ accountId: card.id, envelopeId: phone.id, amount: 1_399 });
    let cr = cardReserve(svc.snapshot, card.id);
    let h = v(svc);
    expect([cr.heldTotal, cr.short, heldIn(h, life.id, cr.reserveId), heldIn(h, life.id, phone.id), h.free.get(life.id), bal(svc, life.id)]).toEqual([
      1_000, 399, 1_000, 0, 10_000, 20_000,
    ]);
    await svc.topUpCardReserve({ cardAccountId: card.id, accountId: life.id, amount: 399 });
    cr = cardReserve(svc.snapshot, card.id);
    h = v(svc);
    expect([cr.heldTotal, cr.short, h.free.get(life.id), bal(svc, life.id)]).toEqual([1_399, 0, 9_601, 20_000]);
    // 各帳戶待安排合計＝未分配（補足後沒有留下未歸屬的金額）
    expect([...h.free.values()].reduce((s, n) => s + n, 0)).toBe(computeBalances(svc.snapshot).unassigned);
    await expect(svc.topUpCardReserve({ cardAccountId: card.id, accountId: life.id, amount: 1 })).rejects.toThrow('玉山卡卡費還差 0 元');
  });

  it('還差 399 也可以從生活的餐費補；用途總額跟著減少、待安排不變', async () => {
    const { svc, life, card, food, phone } = await setup(1_000);
    await svc.expense({ accountId: card.id, envelopeId: phone.id, amount: 1_399 });
    await expect(svc.topUpCardReserve({ cardAccountId: card.id, accountId: life.id, envelopeId: food.id, amount: 9_001 })).rejects.toThrow('還差 399 元');
    await svc.topUpCardReserve({ cardAccountId: card.id, accountId: life.id, envelopeId: food.id, amount: 399 });
    const h = v(svc);
    expect([heldIn(h, life.id, food.id), h.free.get(life.id), cardReserve(svc.snapshot, card.id).heldTotal]).toEqual([8_601, 10_000, 1_399]);
  });

  it('繳款時才補：從付款帳戶（生活）的待安排補 399，一次寫入', async () => {
    const { svc, pay, life, card, phone } = await setup(1_000);
    await svc.expense({ accountId: card.id, envelopeId: phone.id, amount: 1_399 });
    await svc.payCard({ fromAccountId: life.id, cardAccountId: card.id, amount: 1_399, topUp: {} });
    const h = v(svc);
    const cr = cardReserve(svc.snapshot, card.id);
    expect([bal(svc, life.id), bal(svc, card.id), cr.heldTotal, cr.short, h.free.get(life.id), h.free.get(pay.id)]).toEqual([18_601, 0, 0, 0, 9_601, 20_000]);
    expect(expenses(svc)).toHaveLength(1);
  });

  it('沒設預計繳款帳戶時，卡費預留跟著用途原本放的帳戶；繳款時可改選其他帳戶付', async () => {
    const svc = new LedgerService(new MemoryRepository(), clockAt('2026-12-17'));
    await svc.init();
    const a = await svc.addAccount({ name: 'A', kind: 'bank', openingBalance: 5_000 });
    const b = await svc.addAccount({ name: 'B', kind: 'bank', openingBalance: 5_000 });
    const card = await svc.addAccount({ name: '卡', kind: 'credit_card' });
    const food = await svc.addEnvelope({ name: '餐費' });
    await svc.allocate({ toEnvelopeId: food.id, amount: 500, accountId: b.id });
    await svc.expense({ accountId: card.id, envelopeId: food.id, amount: 300 });
    let cr = cardReserve(svc.snapshot, card.id);
    expect(cr.held).toEqual([{ accountId: b.id, amount: 300 }]);
    await svc.payCard({ fromAccountId: a.id, cardAccountId: card.id, amount: 300 });
    const h = v(svc);
    cr = cardReserve(svc.snapshot, card.id);
    expect([bal(svc, a.id), h.free.get(a.id), h.free.get(b.id), cr.heldTotal]).toEqual([4_700, 4_700, 4_800, 0]);
  });

  it('預計繳款帳戶可清除；改結帳日不會清掉預計繳款帳戶', async () => {
    const { svc, life, card } = await setup(1_400);
    await svc.setCardDays(card.id, 5, 20);
    expect(svc.snapshot.accounts.find((x) => x.id === card.id)!.card).toEqual({ payFromAccountId: life.id, statementDay: 5, dueDay: 20 });
    await svc.setCardPayFrom(card.id, undefined);
    expect(svc.snapshot.accounts.find((x) => x.id === card.id)!.card?.payFromAccountId).toBeUndefined();
  });
});
