/**
 * 每個帳戶的用途明細（使用者 12/17 驗收案例，金額虛構）。帳戶與用途名稱由使用者自訂。
 * 生活帳戶 20,000 元＝餐費 9,000＋電話費 1,400＋待安排 9,600。
 */
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { computeHolds, heldIn } from '../src/core/holds';
import { computeBalances } from '../src/core/ledger';
import type { LedgerData } from '../src/core/types';
import { MemoryRepository } from '../src/storage/repository';

function clockAt(date: string) {
  let t = new Date(`${date}T02:00:00.000Z`).getTime();
  return { now: () => new Date((t += 1000)) };
}

async function setup() {
  const repo = new MemoryRepository();
  const svc = new LedgerService(repo, clockAt('2026-12-17'));
  await svc.init();
  const pay = await svc.addAccount({ name: '薪轉', kind: 'bank' });
  const life = await svc.addAccount({ name: '生活', kind: 'bank' });
  const trip = await svc.addAccount({ name: '旅遊', kind: 'bank' });
  const food = await svc.addEnvelope({ name: '餐費' });
  const phone = await svc.addEnvelope({ name: '電話費' });
  await svc.income({ accountId: pay.id, amount: 40_000, memo: '薪資' });
  await svc.transfer({ fromAccountId: pay.id, toAccountId: life.id, amount: 20_000 });
  await svc.allocate({ toEnvelopeId: food.id, amount: 9_000, accountId: life.id });
  await svc.allocate({ toEnvelopeId: phone.id, amount: 1_400, accountId: life.id });
  return { repo, svc, pay, life, trip, food, phone };
}

const view = (svc: LedgerService) => computeHolds(svc.snapshot);
const bal = (svc: LedgerService, id: string) => computeBalances(svc.snapshot).account.get(id) ?? 0;

describe('每個帳戶的用途明細', () => {
  it('生活 20,000＝餐費 9,000＋電話費 1,400＋待安排 9,600；薪轉 20,000 全是待安排', async () => {
    const { svc, pay, life, food, phone } = await setup();
    const v = view(svc);
    expect([bal(svc, life.id), heldIn(v, life.id, food.id), heldIn(v, life.id, phone.id), v.free.get(life.id)]).toEqual([20_000, 9_000, 1_400, 9_600]);
    expect([bal(svc, pay.id), v.free.get(pay.id)]).toEqual([20_000, 20_000]);
  });

  it('從生活的待安排轉 2,000 到旅遊：生活 18,000、待安排 7,600；旅遊待安排 +2,000；用途不變', async () => {
    const { svc, life, trip, food, phone } = await setup();
    await svc.transfer({ fromAccountId: life.id, toAccountId: trip.id, amount: 2_000 });
    const v = view(svc);
    expect([bal(svc, life.id), v.free.get(life.id), heldIn(v, life.id, food.id), heldIn(v, life.id, phone.id)]).toEqual([18_000, 7_600, 9_000, 1_400]);
    expect([bal(svc, trip.id), v.free.get(trip.id)]).toEqual([2_000, 2_000]);
  });

  it('待安排不足：要指定動用哪個用途；指定餐費補差額後，對方帳戶收到的是待安排', async () => {
    const { svc, life, trip, food } = await setup();
    await expect(svc.transfer({ fromAccountId: life.id, toAccountId: trip.id, amount: 10_000 })).rejects.toThrow(
      '「生活」的待安排只有 9600 元，還差 400 元，請選這次動用哪個用途',
    );
    await expect(
      svc.transfer({ fromAccountId: life.id, toAccountId: trip.id, amount: 10_000, fromEnvelopeId: food.id, envelopeAmount: 9_500 }),
    ).rejects.toThrow('「生活」裡的餐費只有 9000 元');
    await svc.transfer({ fromAccountId: life.id, toAccountId: trip.id, amount: 10_000, fromEnvelopeId: food.id, envelopeAmount: 400 });
    const v = view(svc);
    expect([bal(svc, life.id), v.free.get(life.id), heldIn(v, life.id, food.id)]).toEqual([10_000, 0, 8_600]);
    expect(v.free.get(trip.id)).toBe(10_000);
    // 轉帳不算收支
    expect(svc.snapshot.transactions.filter((t) => t.kind === 'expense')).toHaveLength(0);
  });

  it('用生活帳戶付午餐 200：生活 19,800、餐費 8,800、待安排不變；帳戶內調撥不改銀行餘額', async () => {
    const { svc, life, food, phone } = await setup();
    await svc.expense({ accountId: life.id, envelopeId: food.id, amount: 200, memo: '午餐' });
    let v = view(svc);
    expect([bal(svc, life.id), heldIn(v, life.id, food.id), v.free.get(life.id)]).toEqual([19_800, 8_800, 9_600]);
    await svc.allocate({ fromEnvelopeId: food.id, toEnvelopeId: phone.id, amount: 100, accountId: life.id });
    v = view(svc);
    expect([bal(svc, life.id), heldIn(v, life.id, food.id), heldIn(v, life.id, phone.id), v.free.get(life.id)]).toEqual([19_800, 8_700, 1_500, 9_600]);
    await expect(svc.allocate({ toEnvelopeId: phone.id, amount: 9_601, accountId: life.id })).rejects.toThrow('「生活」的待安排只有 9600 元');
  });

  it('刷卡：用途的錢留在原帳戶，轉成待繳卡費準備；從生活繳卡費後準備歸零、銀行才減少', async () => {
    const { svc, life, phone } = await setup();
    const card = await svc.addAccount({ name: '玉山卡', kind: 'credit_card' });
    await svc.expense({ accountId: card.id, envelopeId: phone.id, amount: 1_399, memo: '電話費' });
    const reserve = svc.snapshot.envelopes.find((e) => e.kind === 'card_reserve' && e.cardAccountId === card.id)!;
    let v = view(svc);
    expect([bal(svc, life.id), heldIn(v, life.id, phone.id), heldIn(v, life.id, reserve.id), v.free.get(life.id)]).toEqual([20_000, 1, 1_399, 9_600]);
    await svc.payCard({ fromAccountId: life.id, cardAccountId: card.id, amount: 1_399 });
    v = view(svc);
    expect([bal(svc, life.id), heldIn(v, life.id, reserve.id), v.free.get(life.id)]).toEqual([18_601, 0, 9_600]);
  });

  it('每個帳戶：用途＋待安排＝銀行餘額；各帳戶待安排合計＝未分配', async () => {
    const { svc, life, trip, food } = await setup();
    await svc.transfer({ fromAccountId: life.id, toAccountId: trip.id, amount: 3_000 });
    await svc.expense({ accountId: life.id, envelopeId: food.id, amount: 450 });
    const v = view(svc);
    for (const a of svc.snapshot.accounts) {
      const held = [...(v.byAccount.get(a.id)?.values() ?? [])].reduce((s, n) => s + n, 0);
      expect(held + (v.free.get(a.id) ?? 0)).toBe(bal(svc, a.id));
    }
    expect([...v.free.values()].reduce((s, n) => s + n, 0)).toBe(computeBalances(svc.snapshot).unassigned);
  });
});

/** 把資料改回舊版樣子：拿掉持有帳戶與升級標記，模擬舊版備份。 */
function asOldBackup(data: LedgerData): LedgerData {
  const d = structuredClone(data);
  delete d.meta.holdsVersion;
  for (const t of d.transactions) {
    delete t.holdsFixed;
    t.postings = t.postings.map(({ holdAccountId: _h, ...p }) => p);
  }
  return d;
}

describe('舊資料升級', () => {
  it('多個帳戶：用途金額保留、列為待確認歸屬；帳戶餘額、用途總額、轉帳紀錄前後一致；可自行指定帳戶', async () => {
    const { svc, life, food, phone } = await setup();
    const old = asOldBackup(svc.snapshot);
    const before = computeBalances(old);
    const backup = await svc.exportBackup();
    await svc.restore({ ...backup, data: old });
    const after = computeBalances(svc.snapshot);
    expect([...after.account.entries()]).toEqual([...before.account.entries()]);
    expect([...after.envelope.entries()]).toEqual([...before.envelope.entries()]);
    expect(svc.snapshot.transactions.filter((t) => t.kind === 'transfer').map((t) => t.postings)).toEqual(
      old.transactions.filter((t) => t.kind === 'transfer').map((t) => t.postings),
    );
    let v = view(svc);
    expect([v.unheld.get(food.id), v.unheld.get(phone.id), heldIn(v, life.id, food.id), v.free.get(life.id)]).toEqual([9_000, 1_400, 0, 20_000]);
    // 使用者指定：餐費 9,000、電話費 1,400 在生活帳戶
    await svc.assignHold({ envelopeId: food.id, accountId: life.id, amount: 9_000 });
    await svc.assignHold({ envelopeId: phone.id, accountId: life.id, amount: 1_400 });
    v = view(svc);
    expect([v.unheld.get(food.id), heldIn(v, life.id, food.id), heldIn(v, life.id, phone.id), v.free.get(life.id)]).toEqual([0, 9_000, 1_400, 9_600]);
    expect([...computeBalances(svc.snapshot).envelope.entries()]).toEqual([...before.envelope.entries()]);
    await expect(svc.assignHold({ envelopeId: food.id, accountId: life.id, amount: 1 })).rejects.toThrow('待確認歸屬只有 0 元');
  });

  it('只有一個銀行帳戶：用途一定在那個帳戶，升級時直接補上', async () => {
    const repo = new MemoryRepository();
    const svc = new LedgerService(repo, clockAt('2026-12-17'));
    await svc.init();
    const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 30_000 });
    const food = await svc.addEnvelope({ name: '餐費' });
    await svc.allocate({ toEnvelopeId: food.id, amount: 5_000 });
    const old = asOldBackup(svc.snapshot);
    const backup = await svc.exportBackup();
    await svc.restore({ ...backup, data: old });
    const v = view(svc);
    expect([heldIn(v, bank.id, food.id), v.free.get(bank.id), v.unheld.get(food.id) ?? 0, svc.snapshot.meta.holdsVersion]).toEqual([5_000, 25_000, 0, 1]);
  });
});
