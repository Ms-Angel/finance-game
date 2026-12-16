/** Android 實機驗收問題 01：帳戶與交易編輯。金額皆為虛構測試資料。 */
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { openingBalanceOf, readTxFields } from '../src/core/edit';
import { computeBalances } from '../src/core/ledger';
import { MemoryRepository } from '../src/storage/repository';

function fixedClock() {
  let t = new Date('2026-12-14T02:00:00.000Z').getTime();
  return { now: () => new Date((t += 1000)) };
}
async function newLedger() {
  const svc = new LedgerService(new MemoryRepository(), fixedClock());
  await svc.init();
  return svc;
}
const bal = (svc: LedgerService) => computeBalances(svc.snapshot);
const active = (svc: LedgerService) => svc.snapshot.transactions.filter((t) => !t.deletedAt);

describe('驗收問題 01：更正期初餘額', () => {
  it('期初 10,000、午餐 80，更正期初為 1,000 → 帳戶與未分配皆 920，午餐保留', async () => {
    const svc = await newLedger();
    const bank = await svc.addAccount({ name: '測試銀行', kind: 'bank', openingBalance: 10_000 });
    const lunch = await svc.expense({ accountId: bank.id, amount: 80, memo: '午餐' });
    expect(bal(svc).account.get(bank.id)).toBe(9_920);

    await svc.setOpeningBalance(bank.id, 1_000);

    const b = bal(svc);
    expect(b.account.get(bank.id)).toBe(920);
    expect(b.unassigned).toBe(920);
    expect(openingBalanceOf(svc.snapshot, bank.id)).toBe(1_000);
    expect(active(svc).find((t) => t.id === lunch.id)?.memo).toBe('午餐');
    expect(active(svc).filter((t) => t.kind === 'opening_balance')).toHaveLength(1);
  });

  it('沒有期初交易的帳戶可補設期初；設為 0 則移除期初', async () => {
    const svc = await newLedger();
    const cash = await svc.addAccount({ name: '現金', kind: 'cash' });
    await svc.setOpeningBalance(cash.id, 500);
    expect(bal(svc).account.get(cash.id)).toBe(500);
    await svc.setOpeningBalance(cash.id, 0);
    expect(bal(svc).account.get(cash.id)).toBe(0);
  });

  it('信用卡期初欠款可更正，待繳卡費準備同步調整', async () => {
    const svc = await newLedger();
    await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 5_000 });
    const card = await svc.addAccount({ name: '測試卡', kind: 'credit_card', openingBalance: 3_000 });
    await svc.setOpeningBalance(card.id, 300);
    const b = bal(svc);
    expect(b.cardDebt).toBe(300);
    expect(b.cardReserveTotal).toBe(300);
    expect(b.unassigned).toBe(4_700);
  });
});

describe('修改帳戶名稱', () => {
  it('信用卡改名時，待繳卡費準備名稱一起更新', async () => {
    const svc = await newLedger();
    const card = await svc.addAccount({ name: '舊卡名', kind: 'credit_card' });
    await svc.renameAccount(card.id, '新卡名');
    expect(svc.snapshot.accounts[0].name).toBe('新卡名');
    expect(svc.snapshot.envelopes[0].name).toBe('新卡名 待繳卡費');
  });
});

describe('修改交易', () => {
  it('修改支出金額、日期、分類、備註：重新計算，不重複計入', async () => {
    const svc = await newLedger();
    const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 2_000 });
    const food = await svc.addEnvelope({ name: '餐費' });
    const fun = await svc.addEnvelope({ name: '享樂' });
    await svc.allocate({ toEnvelopeId: food.id, amount: 500 });
    await svc.allocate({ toEnvelopeId: fun.id, amount: 500 });
    const tx = await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 300, memo: '晚餐' });

    const fields = readTxFields(svc.snapshot, tx);
    await svc.editTransaction(tx.id, { ...fields, amount: 120, envelopeId: fun.id, date: '2026-12-10', memo: '電影' });

    const b = bal(svc);
    expect(b.account.get(bank.id)).toBe(1_880);
    expect(b.envelope.get(food.id)).toBe(500);
    expect(b.envelope.get(fun.id)).toBe(380);
    const edited = active(svc).find((t) => t.id === tx.id)!;
    expect(edited.date).toBe('2026-12-10');
    expect(edited.memo).toBe('電影');
    expect(edited.createdAt).toBe(tx.createdAt);
    expect(active(svc).filter((t) => t.kind === 'expense')).toHaveLength(1);
  });

  it('現金支出改成刷卡：卡債與待繳卡費準備正確', async () => {
    const svc = await newLedger();
    const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 1_000 });
    const card = await svc.addAccount({ name: '測試卡', kind: 'credit_card' });
    const tx = await svc.expense({ accountId: bank.id, amount: 200 });
    await svc.editTransaction(tx.id, { ...readTxFields(svc.snapshot, tx), accountId: card.id });
    const b = bal(svc);
    expect(b.cashTotal).toBe(1_000);
    expect(b.cardDebt).toBe(200);
    expect(b.cardReserveTotal).toBe(200);
    expect(b.unassigned).toBe(800);
  });

  it('把分配改小時不會被自己的舊金額卡住；超出可動用金額則拒絕', async () => {
    const svc = await newLedger();
    await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 1_000 });
    const food = await svc.addEnvelope({ name: '餐費' });
    const tx = await svc.allocate({ toEnvelopeId: food.id, amount: 1_000 });
    await svc.editTransaction(tx.id, { ...readTxFields(svc.snapshot, tx), amount: 600 });
    expect(bal(svc).envelope.get(food.id)).toBe(600);
    const again = svc.snapshot.transactions.find((t) => t.id === tx.id)!;
    await expect(
      svc.editTransaction(tx.id, { ...readTxFields(svc.snapshot, again), amount: 1_500 }),
    ).rejects.toThrow(/待安排合計/);
    expect(bal(svc).envelope.get(food.id)).toBe(600);
  });

  it('修改轉帳與繳卡費', async () => {
    const svc = await newLedger();
    const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 5_000 });
    const cash = await svc.addAccount({ name: '現金', kind: 'cash' });
    const card = await svc.addAccount({ name: '測試卡', kind: 'credit_card' });
    const tr = await svc.transfer({ fromAccountId: bank.id, toAccountId: cash.id, amount: 1_000 });
    await svc.editTransaction(tr.id, { ...readTxFields(svc.snapshot, tr), amount: 700 });
    expect(bal(svc).account.get(cash.id)).toBe(700);

    await svc.expense({ accountId: card.id, amount: 400 });
    const pay = await svc.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 400 });
    await svc.editTransaction(pay.id, { ...readTxFields(svc.snapshot, pay), amount: 250 });
    const b = bal(svc);
    expect(b.cardDebt).toBe(150);
    expect(b.cardReserveTotal).toBe(150);
    expect(b.account.get(bank.id)).toBe(5_000 - 700 - 250);
  });

  it('不能修改已刪除的交易，也不能變更交易類型', async () => {
    const svc = await newLedger();
    const bank = await svc.addAccount({ name: '銀行', kind: 'bank' });
    const tx = await svc.income({ accountId: bank.id, amount: 100 });
    await expect(
      svc.editTransaction(tx.id, { ...readTxFields(svc.snapshot, tx), kind: 'expense' }),
    ).rejects.toThrow(/類型/);
    await svc.deleteTransaction(tx.id);
    const deleted = svc.snapshot.transactions.find((t) => t.id === tx.id)!;
    await expect(
      svc.editTransaction(tx.id, { ...readTxFields(svc.snapshot, deleted), amount: 50 }),
    ).rejects.toThrow(/已刪除/);
  });
});
