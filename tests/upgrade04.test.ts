/**
 * v0.4 升級與備份 v3：v0.3 的資料庫（版本 2）升到版本 3、Week 02 資料一起備份還原、
 * 舊版 App 讀到 v3 備份會要求先更新。
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { BACKUP_SCHEMA_VERSION, inspectBackup } from '../src/core/backup';
import { computeBalances } from '../src/core/ledger';
import { DEFAULT_APPEARANCE } from '../src/game/catalog';
import { DexieRepository } from '../src/storage/dexieRepository';
import { MemoryRepository } from '../src/storage/repository';
import { DexieRepository as DexieRepositoryV03 } from './fixtures/v0_3/dexieRepository';
import { createBackup as createBackupV03, inspectBackup as inspectBackupV03 } from './fixtures/v0_3/backup';

function clockAt(date: string) {
  let t = new Date(`${date}T02:00:00.000Z`).getTime();
  return { now: () => new Date((t += 1000)) };
}

const LOOK = { ...DEFAULT_APPEARANCE, hairId: 'hair_02', skinId: 'skin_04' };

/** v0.3 時期的帳本：期初 1,000、午餐 80，並建立角色。 */
async function v03Ledger() {
  const svc = new LedgerService(new MemoryRepository(), clockAt('2026-12-14'));
  await svc.init();
  const cash = await svc.addAccount({ name: '現金', kind: 'cash', openingBalance: 1_000 });
  await svc.expense({ accountId: cash.id, amount: 80, memo: '午餐' });
  await svc.completeOnboarding({ appearance: LOOK, nickname: 'Wind' });
  const { meta, accounts, envelopes, transactions } = structuredClone(svc.snapshot);
  return { data: { meta: { ...meta, schemaVersion: 1 }, accounts, envelopes, transactions }, profile: svc.profileSnapshot!, cashId: cash.id };
}

describe('升級：v0.3 的 IndexedDB（版本 2）升到 v0.4（版本 3）', () => {
  it('帳本、角色原封不動，新資料表為空；重開後可以設定預算並保留', async () => {
    const dbName = `upgrade04-${crypto.randomUUID()}`;
    const { data, profile, cashId } = await v03Ledger();
    const old = new DexieRepositoryV03(dbName);
    await old.replaceAll(data, profile);

    const app = new LedgerService(new DexieRepository(dbName), clockAt('2026-12-15'));
    await app.init();
    expect(app.snapshot.transactions).toEqual(data.transactions);
    expect(app.snapshot.accounts).toEqual(data.accounts);
    expect(app.snapshot.budgetRules).toEqual([]);
    expect(app.profileSnapshot).toEqual(profile);
    expect(app.needsOnboarding).toBe(false);
    expect(computeBalances(app.snapshot).account.get(cashId)).toBe(920);

    const food = await app.addEnvelope({ name: '餐費' });
    await app.setBudget({ envelopeId: food.id, mode: 'weekly', amount: 2_100 });
    const reopened = new LedgerService(new DexieRepository(dbName), clockAt('2026-12-15'));
    await reopened.init();
    expect(reopened.snapshot.budgetRules).toHaveLength(1);
    expect(reopened.snapshot.meta.schemaVersion).toBe(2);
    expect(computeBalances(reopened.snapshot).account.get(cashId)).toBe(920);
  });
});

describe('備份 v3', () => {
  async function fullLedger() {
    const svc = new LedgerService(new MemoryRepository(), clockAt('2026-12-14'));
    await svc.init();
    const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 20_000 });
    const card = await svc.addAccount({ name: '信用卡', kind: 'credit_card' });
    await svc.setCardDays(card.id, 5, 20);
    const shop = await svc.addEnvelope({ name: '購物' });
    await svc.allocate({ toEnvelopeId: shop.id, amount: 5_000 });
    await svc.setBudget({ envelopeId: shop.id, mode: 'weekly', amount: 2_000 });
    await svc.setWeekStart(4);
    await svc.installmentPurchase({ cardAccountId: card.id, envelopeId: shop.id, total: 3_000, count: 3 });
    const goal = await svc.createGoal({ name: '旅遊基金', target: 3_000, stageCount: 3 });
    await svc.allocate({ toEnvelopeId: goal.envelopeId, amount: 1_000 });
    await svc.expense({ accountId: bank.id, envelopeId: shop.id, amount: 100 });
    await svc.completeOnboarding({ appearance: LOOK, nickname: 'Wind' });
    return svc;
  }

  it('匯出再匯入另一台：預算、週設定、分期、目標、積分全部還原', async () => {
    const src = await fullLedger();
    const backup = await src.exportBackup();
    expect(backup.schemaVersion).toBe(3);
    expect(BACKUP_SCHEMA_VERSION).toBe(3);

    const dbName = `restore04-${crypto.randomUUID()}`;
    const dst = new LedgerService(new DexieRepository(dbName), clockAt('2026-12-14'));
    await dst.init();
    const check = await inspectBackup(JSON.stringify(backup), dst.snapshot, dst.profileSnapshot);
    if (!check.ok) throw new Error(check.errors.join());
    await dst.restore(check.backup);
    const reopened = new LedgerService(new DexieRepository(dbName), clockAt('2026-12-14'));
    await reopened.init();
    const { meta: _a, ...want } = src.snapshot;
    const { meta: _b, ...got } = reopened.snapshot;
    const byId = (xs: { id: string }[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));
    for (const k of Object.keys(want) as (keyof typeof want)[]) expect(byId(got[k])).toEqual(byId(want[k]));
    expect(reopened.snapshot.rewards).toHaveLength(0); // R4：達成階段不發點（歷史紀錄的還原見 week02.test.ts）
    expect(reopened.profileSnapshot?.nickname).toBe('Wind');
  });

  it('v0.3 讀到 v3 備份會拒絕並提示更新，不會只匯入帳本、默默丟掉預算與分期', async () => {
    const src = await fullLedger();
    const backup = await src.exportBackup();
    const { meta, accounts, envelopes, transactions } = src.snapshot;
    const check = await inspectBackupV03(JSON.stringify(backup), { meta, accounts, envelopes, transactions });
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.errors[0]).toContain('請先更新 App');
  });

  it('匯入 v0.3 的 v2 備份：帳本與角色還原，Week 02 資料為空', async () => {
    const { data, profile, cashId } = await v03Ledger();
    const v2 = await createBackupV03(data, profile, { appVersion: '0.3.0', now: '2026-12-14T03:00:00.000Z' });
    const dst = new LedgerService(new MemoryRepository(), clockAt('2026-12-15'));
    await dst.init();
    const check = await inspectBackup(JSON.stringify(v2), dst.snapshot, null);
    if (!check.ok) throw new Error(check.errors.join());
    await dst.restore(check.backup);
    expect(computeBalances(dst.snapshot).account.get(cashId)).toBe(920);
    expect(dst.snapshot.goals).toEqual([]);
    expect(dst.profileSnapshot?.nickname).toBe('Wind');
  });

  it('v3 備份裡的分期計畫指向不存在的交易：整份拒絕', async () => {
    const src = await fullLedger();
    const backup = await src.exportBackup();
    backup.data.installments[0].purchaseTxId = 'missing';
    const { canonicalJSON, sha256Hex } = await import('../src/core/backup');
    backup.checksum = await sha256Hex(canonicalJSON({ data: backup.data, profile: backup.profile }));
    const check = await inspectBackup(JSON.stringify(backup), src.snapshot, null);
    expect(check.ok).toBe(false);
  });
});
