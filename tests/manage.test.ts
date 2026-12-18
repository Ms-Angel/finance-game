/**
 * 手機回報第 1 輪：同名「餐費」日常用途與撲滿的區分、改類型、封存、安全刪除（金額全部虛構）。
 * 一律用 id 操作，不依名稱。
 */
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { computeBalances } from '../src/core/ledger';
import { envelopeLabel, kindChangeBlock } from '../src/core/manage';
import { validateLedger } from '../src/core/ledger';
import { MemoryRepository } from '../src/storage/repository';

function clockAt(date: string) {
  let t = new Date(`${date}T02:00:00.000Z`).getTime();
  return { now: () => new Date((t += 1000)) };
}

async function setup() {
  const repo = new MemoryRepository();
  const svc = new LedgerService(repo, clockAt('2026-12-18'));
  await svc.init();
  const bank = await svc.addAccount({ name: '生活', kind: 'bank', openingBalance: 30_000 });
  const pig = await svc.addEnvelope({ name: '撲滿', kind: 'piggy' });
  // v0.3 的新增表單會沿用上一次選的類型：建好撲滿後再建「餐費」，餐費就被存成撲滿
  const foodPig = await svc.addEnvelope({ name: '餐費', kind: 'piggy' });
  await svc.allocate({ toEnvelopeId: foodPig.id, amount: 5_000, accountId: bank.id });
  await svc.allocate({ toEnvelopeId: pig.id, amount: 1_000, accountId: bank.id });
  return { repo, svc, bank, pig, foodPig };
}

const snapshot = (svc: LedgerService) => JSON.stringify(svc.snapshot.transactions);

describe('同名餐費：日常用途與撲滿', () => {
  it('兩個「餐費」各自有 id 與類型，標籤可區分；金額不互相影響', async () => {
    const { svc, bank, foodPig } = await setup();
    const foodSpend = await svc.addEnvelope({ name: '餐費' });
    await svc.allocate({ toEnvelopeId: foodSpend.id, amount: 2_100, accountId: bank.id });
    await svc.expense({ accountId: bank.id, envelopeId: foodSpend.id, amount: 180, memo: '午餐' });
    const b = computeBalances(svc.snapshot);
    expect(b.envelope.get(foodSpend.id)).toBe(1_920);
    expect(b.envelope.get(foodPig.id)).toBe(5_000);
    const [a, c] = [foodPig, foodSpend].map((id) => svc.snapshot.envelopes.find((e) => e.id === id.id)!);
    expect(envelopeLabel(a)).toBe('餐費（撲滿）');
    expect(envelopeLabel(c)).toBe('餐費');
  });

  it('把被存成撲滿的餐費改成日常用途：只改這一項，交易、金額、其他同名項目不動', async () => {
    const { svc, bank, foodPig, pig } = await setup();
    await svc.expense({ accountId: bank.id, envelopeId: foodPig.id, amount: 250, memo: 'v0.3 記的午餐' });
    const before = snapshot(svc);
    const balBefore = computeBalances(svc.snapshot);
    await svc.setEnvelopeKind(foodPig.id, 'spending');
    expect(snapshot(svc)).toBe(before);
    const balAfter = computeBalances(svc.snapshot);
    expect([...balAfter.envelope]).toEqual([...balBefore.envelope]);
    expect([...balAfter.account]).toEqual([...balBefore.account]);
    expect(svc.snapshot.envelopes.find((e) => e.id === foodPig.id)!.kind).toBe('spending');
    expect(svc.snapshot.envelopes.find((e) => e.id === pig.id)!.kind).toBe('piggy');
    // 改好後就能設定預算
    await svc.setBudget({ envelopeId: foodPig.id, mode: 'daily', amount: 300 });
    expect(validateLedger(svc.snapshot)).toEqual([]);
  });

  it('手機案例：撲滿類型的餐費有兩筆 $100 調撥，改回日常用途後兩筆原樣保留', async () => {
    const { svc, bank } = await setup();
    const meal = await svc.addEnvelope({ name: '餐費', kind: 'piggy' });
    const a = await svc.allocate({ toEnvelopeId: meal.id, amount: 100, accountId: bank.id });
    const b = await svc.allocate({ toEnvelopeId: meal.id, amount: 100, accountId: bank.id });
    const before = [a.id, b.id].map((id) => JSON.stringify(svc.snapshot.transactions.find((t) => t.id === id)));
    await svc.setEnvelopeKind(meal.id, 'spending');
    expect([a.id, b.id].map((id) => JSON.stringify(svc.snapshot.transactions.find((t) => t.id === id)))).toEqual(before);
    expect(computeBalances(svc.snapshot).envelope.get(meal.id)).toBe(200);
  });

  it('有結餘存入紀錄或儲蓄目標的不能改類型；設過預算的用途不能改成撲滿', async () => {
    const { svc } = await setup();
    const goal = await svc.createGoal({ name: '餐費', target: 10_000, stageCount: 5 });
    expect(kindChangeBlock(svc.snapshot, goal.envelopeId, 'spending')).toMatch(/儲蓄目標/);
    const food = await svc.addEnvelope({ name: '餐費' });
    await svc.setBudget({ envelopeId: food.id, mode: 'daily', amount: 300 });
    expect(kindChangeBlock(svc.snapshot, food.id, 'piggy')).toMatch(/預算/);
    await expect(svc.setEnvelopeKind(food.id, 'piggy')).rejects.toThrow();
  });
});

describe('封存與安全刪除', () => {
  it('有錢的用途不能封存；移走後可封存、取消封存，交易不變', async () => {
    const { svc, foodPig } = await setup();
    await expect(svc.archiveEnvelope(foodPig.id)).rejects.toThrow(/還有 \$5,000/);
    await svc.allocate({ fromEnvelopeId: foodPig.id, amount: 5_000 });
    const before = snapshot(svc);
    await svc.archiveEnvelope(foodPig.id);
    expect(svc.snapshot.envelopes.find((e) => e.id === foodPig.id)!.archivedAt).toBeTruthy();
    expect(snapshot(svc)).toBe(before);
    await svc.unarchiveEnvelope(foodPig.id);
    expect(svc.snapshot.envelopes.find((e) => e.id === foodPig.id)!.archivedAt).toBeUndefined();
  });

  it('用過的用途不能刪除，只能封存；從未用過的可以刪除，重開後也不見', async () => {
    const { svc, repo, foodPig } = await setup();
    await expect(svc.deleteEnvelope(foodPig.id)).rejects.toThrow(/只能封存/);
    const unused = await svc.addEnvelope({ name: '打錯的用途' });
    await svc.deleteEnvelope(unused.id);
    expect(svc.snapshot.envelopes.some((e) => e.id === unused.id)).toBe(false);
    const again = new LedgerService(repo, clockAt('2026-12-18'));
    await again.init();
    expect(again.snapshot.envelopes.some((e) => e.id === unused.id)).toBe(false);
    expect(validateLedger(again.snapshot)).toEqual([]);
  });

  it('預算還在的用途要先設為 0 才能封存', async () => {
    const { svc } = await setup();
    const food = await svc.addEnvelope({ name: '餐費' });
    await svc.setBudget({ envelopeId: food.id, mode: 'daily', amount: 300 });
    await expect(svc.archiveEnvelope(food.id)).rejects.toThrow(/預算設為 0/);
    await svc.setBudget({ envelopeId: food.id, mode: 'daily', amount: 0 });
    await svc.archiveEnvelope(food.id);
  });

  it('帳戶：有餘額不能封存；未用過的卡可刪除（連同已留作卡費）；用過的帳戶不能刪', async () => {
    const { svc, bank } = await setup();
    await expect(svc.archiveAccount(bank.id)).rejects.toThrow(/餘額還有/);
    await expect(svc.deleteAccount(bank.id)).rejects.toThrow(/只能封存/);
    const card = await svc.addAccount({ name: '測試卡', kind: 'credit_card' });
    const reserve = svc.snapshot.envelopes.find((e) => e.cardAccountId === card.id)!;
    await svc.deleteAccount(card.id);
    expect(svc.snapshot.accounts.some((a) => a.id === card.id)).toBe(false);
    expect(svc.snapshot.envelopes.some((e) => e.id === reserve.id)).toBe(false);
    const empty = await svc.addAccount({ name: '舊錢包', kind: 'cash', openingBalance: 500 });
    await svc.transfer({ fromAccountId: empty.id, toAccountId: bank.id, amount: 500 });
    await svc.archiveAccount(empty.id);
    expect(svc.snapshot.accounts.find((a) => a.id === empty.id)!.archivedAt).toBeTruthy();
    await svc.unarchiveAccount(empty.id);
    expect(svc.snapshot.accounts.find((a) => a.id === empty.id)!.archivedAt).toBeUndefined();
    expect(validateLedger(svc.snapshot)).toEqual([]);
  });

  it('封存信用卡：卡債繳清後連同已留作卡費一起封存；以它為繳款帳戶的設定清掉', async () => {
    const { svc, bank } = await setup();
    const card = await svc.addAccount({ name: '測試卡', kind: 'credit_card' });
    const food = await svc.addEnvelope({ name: '餐費' });
    await svc.allocate({ toEnvelopeId: food.id, amount: 1_000, accountId: bank.id });
    await svc.expense({ accountId: card.id, envelopeId: food.id, amount: 300 });
    await expect(svc.archiveAccount(card.id)).rejects.toThrow(/卡債/);
    await svc.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 300 });
    await svc.archiveAccount(card.id);
    const reserve = svc.snapshot.envelopes.find((e) => e.cardAccountId === card.id)!;
    expect(reserve.archivedAt).toBeTruthy();
  });
});
