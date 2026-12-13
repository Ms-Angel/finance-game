/**
 * V0.3 核心驗收案例 F01–F08 中「規則已確定」的部分。
 * 規則未確定的部分以 it.todo 標示，待規則確認後補上。
 * 所有金額皆為虛構測試資料。
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { inspectBackup } from '../src/core/backup';
import { cumulativeDailyDiff, periodBudget, weeklyToDailyAmounts } from '../src/core/budget';
import { computeBalances } from '../src/core/ledger';
import { MemoryRepository, type LedgerRepository } from '../src/storage/repository';
import { DexieRepository } from '../src/storage/dexieRepository';

function fixedClock(iso = '2026-12-14T02:00:00.000Z') {
  let t = new Date(iso).getTime();
  return { now: () => new Date((t += 1000)) };
}

async function newLedger(repo: LedgerRepository = new MemoryRepository()) {
  const svc = new LedgerService(repo, fixedClock());
  await svc.init();
  return svc;
}

const bal = (svc: LedgerService) => computeBalances(svc.snapshot);

describe('F01 對帳：現金與銀行合計 ＝ 所有分帳（含待繳卡費）＋ 未分配', () => {
  it('現金銀行 10,000；分配 6,000、卡費準備 1,000 → 未分配 3,000，卡債另列', async () => {
    const svc = await newLedger();
    await svc.addAccount({ name: '現金', kind: 'cash', openingBalance: 2_000 });
    await svc.addAccount({ name: '薪轉', kind: 'bank', openingBalance: 8_000 });
    // 卡上已有 1,000 欠款：期初時從未分配移入待繳卡費準備
    await svc.addAccount({ name: '測試卡', kind: 'credit_card', openingBalance: 1_000 });
    const food = await svc.addEnvelope({ name: '餐費' });
    const daily = await svc.addEnvelope({ name: '日用' });
    await svc.allocate({ toEnvelopeId: food.id, amount: 4_000 });
    await svc.allocate({ toEnvelopeId: daily.id, amount: 2_000 });

    const b = bal(svc);
    expect(b.cashTotal).toBe(10_000);
    expect(b.cardReserveTotal).toBe(1_000);
    expect(b.envelopeTotal - b.cardReserveTotal).toBe(6_000);
    expect(b.unassigned).toBe(3_000);
    expect(b.cardDebt).toBe(1_000);
    expect(b.cashTotal).toBe(b.envelopeTotal + b.unassigned);
  });
});

describe('F02 每日餐費 300 的累計差額（觀察值）', () => {
  it('第一日花 270 → +30；第二日花 350 → −20', () => {
    expect(cumulativeDailyDiff(300, [270, 350])).toEqual([30, -20]);
  });

  it('差額不產生或消滅現金：記帳後現金只減少實支', async () => {
    const svc = await newLedger();
    const cash = await svc.addAccount({ name: '現金', kind: 'cash', openingBalance: 1_000 });
    const food = await svc.addEnvelope({ name: '餐費' });
    await svc.allocate({ toEnvelopeId: food.id, amount: 600 });
    await svc.expense({ accountId: cash.id, envelopeId: food.id, amount: 270 });
    await svc.expense({ accountId: cash.id, envelopeId: food.id, amount: 350 });
    const b = bal(svc);
    expect(b.cashTotal).toBe(1_000 - 620);
    expect(b.envelope.get(food.id)).toBe(600 - 620);
    expect(b.cashTotal).toBe(b.envelopeTotal + b.unassigned);
  });
});

describe('F03 結餘轉無目的撲滿', () => {
  it('餐費剩 100 轉撲滿：撲滿 +100、餐費 −100、現金不變；不能再轉出同一筆', async () => {
    const svc = await newLedger();
    const bank = await svc.addAccount({ name: '薪轉', kind: 'bank', openingBalance: 5_000 });
    const food = await svc.addEnvelope({ name: '餐費' });
    const piggy = await svc.addEnvelope({ name: '無目的撲滿', kind: 'piggy' });
    await svc.allocate({ toEnvelopeId: food.id, amount: 2_100 });
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 2_000 });
    const before = bal(svc).cashTotal;

    await svc.allocate({ fromEnvelopeId: food.id, toEnvelopeId: piggy.id, amount: 100 });
    const b = bal(svc);
    expect(b.envelope.get(piggy.id)).toBe(100);
    expect(b.envelope.get(food.id)).toBe(0);
    expect(b.cashTotal).toBe(before);

    await expect(
      svc.allocate({ fromEnvelopeId: food.id, toEnvelopeId: piggy.id, amount: 100 }),
    ).rejects.toThrow(/可動用/);
    expect(bal(svc).envelope.get(piggy.id)).toBe(100);
  });

  it('從未分配轉入撲滿時，未分配必須足夠', async () => {
    const svc = await newLedger();
    await svc.addAccount({ name: '現金', kind: 'cash', openingBalance: 50 });
    const piggy = await svc.addEnvelope({ name: '撲滿', kind: 'piggy' });
    await expect(svc.allocate({ toEnvelopeId: piggy.id, amount: 100 })).rejects.toThrow(/未分配/);
  });
});

describe('F04 一般信用卡：刷卡占用預算、繳卡費是清償', () => {
  it('刷 500 選購物 → 購物 −500、卡債 +500；繳 500 → 銀行 −500、卡債 −500，消費只記一次', async () => {
    const svc = await newLedger();
    const bank = await svc.addAccount({ name: '薪轉', kind: 'bank', openingBalance: 10_000 });
    const card = await svc.addAccount({ name: '測試卡', kind: 'credit_card' });
    const shop = await svc.addEnvelope({ name: '購物' });
    await svc.allocate({ toEnvelopeId: shop.id, amount: 1_000 });

    await svc.expense({ accountId: card.id, envelopeId: shop.id, amount: 500 });
    let b = bal(svc);
    expect(b.envelope.get(shop.id)).toBe(500);
    expect(b.cardDebt).toBe(500);
    expect(b.cardReserveTotal).toBe(500);
    expect(b.cashTotal).toBe(10_000);
    expect(b.cashTotal).toBe(b.envelopeTotal + b.unassigned);

    await svc.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 500 });
    b = bal(svc);
    expect(b.cashTotal).toBe(9_500);
    expect(b.cardDebt).toBe(0);
    expect(b.cardReserveTotal).toBe(0);
    expect(b.envelope.get(shop.id)).toBe(500); // 繳費不再扣一次購物預算
    expect(b.cashTotal).toBe(b.envelopeTotal + b.unassigned);

    const expenses = svc.snapshot.transactions.filter((t) => t.kind === 'expense');
    expect(expenses).toHaveLength(1);
  });

  it('用途預算不足時，缺口顯示為該分帳負數', async () => {
    const svc = await newLedger();
    await svc.addAccount({ name: '薪轉', kind: 'bank', openingBalance: 10_000 });
    const card = await svc.addAccount({ name: '測試卡', kind: 'credit_card' });
    const shop = await svc.addEnvelope({ name: '購物' });
    await svc.allocate({ toEnvelopeId: shop.id, amount: 200 });
    await svc.expense({ accountId: card.id, envelopeId: shop.id, amount: 500 });
    expect(bal(svc).envelope.get(shop.id)).toBe(-300);
  });

  it('繳款超過準備時拒絕並回報缺口', async () => {
    const svc = await newLedger();
    const bank = await svc.addAccount({ name: '薪轉', kind: 'bank', openingBalance: 10_000 });
    const card = await svc.addAccount({ name: '測試卡', kind: 'credit_card' });
    await svc.expense({ accountId: card.id, amount: 300 });
    await expect(
      svc.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 500 }),
    ).rejects.toThrow(/只欠 300/);
  });
});

describe('F05 分期（方案 B）', () => {
  it.todo('12,000 分六期：本期占用 2,000、本期待繳 2,000、未來五期 10,000、總未清償 12,000（待分期規則確認）');
});

describe('F06 過渡週（草案規則，待使用者確認）', () => {
  it('每週 2,100 → 3 天過渡週 900、10 天 3,000', () => {
    expect(periodBudget(2_100, 3)).toBe(900);
    expect(periodBudget(2_100, 10)).toBe(3_000);
  });

  it('不整除時任意完整 7 天加總等於週額', () => {
    const days = weeklyToDailyAmounts(2_000, 7);
    expect(days).toEqual([285, 286, 286, 285, 286, 286, 286]);
    expect(days.reduce((s, n) => s + n, 0)).toBe(2_000);
  });

  it.todo('週一改週四後，舊已結算週不變（待週結算實作）');
});

describe('F07 儲蓄目標積分', () => {
  it.todo('同一目標同一階段只授予一次積分（待積分回調規則確認）');
});

describe('F08 JSON 匯出、預覽、匯入', () => {
  async function seeded() {
    const svc = await newLedger();
    const bank = await svc.addAccount({ name: '薪轉', kind: 'bank', openingBalance: 10_000 });
    const card = await svc.addAccount({ name: '測試卡', kind: 'credit_card' });
    const food = await svc.addEnvelope({ name: '餐費' });
    await svc.allocate({ toEnvelopeId: food.id, amount: 3_000 });
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 150, memo: '晚餐' });
    await svc.expense({ accountId: card.id, envelopeId: food.id, amount: 400 });
    return svc;
  }

  it('匯出後在另一裝置（另一個 IndexedDB）預覽並還原，各類金額一致', async () => {
    const src = await seeded();
    const backup = await src.exportBackup();
    const text = JSON.stringify(backup);

    const otherRepo = new DexieRepository(`test-device-${crypto.randomUUID()}`);
    const dst = await newLedger(otherRepo);
    const check = await inspectBackup(text, dst.snapshot);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.incoming.accounts).toBe(2);
    expect(check.incoming.transactions).toBe(4);
    expect(check.backup.exportedAt).toBe(backup.exportedAt);
    expect(check.current.transactions).toBe(0);

    await dst.restore(check.backup);
    // 模擬關閉重開：用同一個資料庫重新載入
    const reopened = new LedgerService(otherRepo, fixedClock());
    await reopened.init();
    const a = computeBalances(src.snapshot);
    const b = computeBalances(reopened.snapshot);
    expect(b.cashTotal).toBe(a.cashTotal);
    expect(b.unassigned).toBe(a.unassigned);
    expect(b.cardDebt).toBe(a.cardDebt);
    expect(b.cardReserveTotal).toBe(a.cardReserveTotal);
    expect(Object.fromEntries(b.envelope)).toEqual(Object.fromEntries(a.envelope));
    expect(Object.fromEntries(b.account)).toEqual(Object.fromEntries(a.account));
    expect(reopened.snapshot.envelopes.map((e) => e.name)).toEqual(src.snapshot.envelopes.map((e) => e.name));
    expect(reopened.snapshot.meta.id).toBe(src.snapshot.meta.id);
  });

  it('無效或被修改的備份不得匯入', async () => {
    const src = await seeded();
    const dst = await newLedger();
    const backup = await src.exportBackup();

    expect((await inspectBackup('not json', dst.snapshot)).ok).toBe(false);
    expect((await inspectBackup('{"format":"other"}', dst.snapshot)).ok).toBe(false);

    const tampered = structuredClone(backup);
    tampered.data.transactions[1].postings[0].amount = 999_999;
    const r = await inspectBackup(JSON.stringify(tampered), dst.snapshot);
    expect(r.ok).toBe(false);

    const future = { ...backup, schemaVersion: 99 };
    expect((await inspectBackup(JSON.stringify(future), dst.snapshot)).ok).toBe(false);
  });

  it('較舊或不同帳本的備份會產生警告，不會靜默覆蓋', async () => {
    const svc = await seeded();
    const old = await svc.exportBackup();
    await svc.expense({ accountId: svc.snapshot.accounts[0].id, amount: 10 });
    const r1 = await inspectBackup(JSON.stringify(old), svc.snapshot);
    expect(r1.ok && r1.warnings.some((w) => w.includes('舊'))).toBe(true);

    const other = await seeded();
    const r2 = await inspectBackup(JSON.stringify(await other.exportBackup()), svc.snapshot);
    expect(r2.ok && r2.warnings.some((w) => w.includes('不同的帳本'))).toBe(true);
  });
});

describe('基本記帳規則', () => {
  it('金額必須是正整數元', async () => {
    const svc = await newLedger();
    const cash = await svc.addAccount({ name: '現金', kind: 'cash' });
    await expect(svc.income({ accountId: cash.id, amount: 10.5 })).rejects.toThrow(/整數/);
    await expect(svc.income({ accountId: cash.id, amount: -1 })).rejects.toThrow(/大於 0/);
  });

  it('轉帳不影響未分配；刪除交易後餘額回復', async () => {
    const svc = await newLedger();
    const cash = await svc.addAccount({ name: '現金', kind: 'cash' });
    const bank = await svc.addAccount({ name: '薪轉', kind: 'bank' });
    await svc.income({ accountId: bank.id, amount: 3_000 });
    const t = await svc.transfer({ fromAccountId: bank.id, toAccountId: cash.id, amount: 1_000 });
    let b = bal(svc);
    expect(b.account.get(cash.id)).toBe(1_000);
    expect(b.unassigned).toBe(3_000);
    await svc.deleteTransaction(t.id);
    b = bal(svc);
    expect(b.account.get(cash.id)).toBe(0);
    expect(b.account.get(bank.id)).toBe(3_000);
  });
});
