/**
 * v0.3 角色存檔、升級與備份還原驗收。
 * 升級案例依使用者手機上的虛構帳本：期初 1,000、午餐 80、餘額 920。
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { BACKUP_SCHEMA_VERSION, canonicalJSON, inspectBackup, sha256Hex } from '../src/core/backup';
import { computeBalances } from '../src/core/ledger';
import { DEFAULT_APPEARANCE } from '../src/game/catalog';
import { greeting, normalizeNickname, resolveAppearance, resolveOutfit, resolveRoom } from '../src/game/profile';
import type { GameProfile } from '../src/game/types';
import { DexieRepository } from '../src/storage/dexieRepository';
import { MemoryRepository } from '../src/storage/repository';
import { DexieRepository as DexieRepositoryV02 } from './fixtures/v0_2/dexieRepository';
import { inspectBackup as inspectBackupV02 } from './fixtures/v0_2/backup';

function fixedClock(iso = '2026-12-14T02:00:00.000Z') {
  let t = new Date(iso).getTime();
  return { now: () => new Date((t += 1000)) };
}

/** 依使用者的手機案例建立帳本：期初 1,000、午餐 80。 */
async function phoneCaseLedger() {
  const svc = new LedgerService(new MemoryRepository(), fixedClock());
  await svc.init();
  const cash = await svc.addAccount({ name: '現金', kind: 'cash', openingBalance: 1_000 });
  await svc.expense({ accountId: cash.id, amount: 80, memo: '午餐' });
  return { data: structuredClone(svc.snapshot), cashId: cash.id };
}

const MY_LOOK = { hairId: 'hair_03', skinId: 'skin_04', eyesId: 'eyes_02', noseId: 'nose_03', mouthId: 'mouth_02' };

describe('升級：v0.2 的 IndexedDB 帳本升到 v0.3', () => {
  it('期初 1,000、午餐 80、餘額 920：建立角色並重開後直接進小屋，兩筆紀錄與餘額都保留', async () => {
    const dbName = `upgrade-${crypto.randomUUID()}`;
    const { data, cashId } = await phoneCaseLedger();

    // 1. 用 v0.2 原始程式寫入（資料庫版本 1）
    await new DexieRepositoryV02(dbName).replaceAll(data);

    // 2. v0.3 第一次開啟：資料庫升到版本 2，帳本原封不動，需要建立角色
    const first = new LedgerService(new DexieRepository(dbName), fixedClock());
    await first.init();
    expect(first.snapshot).toEqual(data);
    expect(first.profileSnapshot).toBeNull();
    expect(first.needsOnboarding).toBe(true);

    // 3. 直接接受預設造型、略過暱稱
    await first.completeOnboarding({ appearance: { ...DEFAULT_APPEARANCE }, nickname: '   ' });
    expect(first.snapshot.meta.lastModifiedAt).toBe(data.meta.lastModifiedAt);

    // 4. 重開 App
    const reopened = new LedgerService(new DexieRepository(dbName), fixedClock());
    await reopened.init();
    expect(reopened.needsOnboarding).toBe(false);
    expect(greeting(reopened.profileSnapshot!.nickname)).toBe('歡迎回家');
    expect(reopened.snapshot).toEqual(data);
    const txs = reopened.snapshot.transactions.filter((t) => !t.deletedAt);
    expect(txs.map((t) => t.kind).sort()).toEqual(['expense', 'opening_balance']);
    expect(computeBalances(reopened.snapshot).account.get(cashId)).toBe(920);
  });

  it('沒有角色時也能正常記帳，建立角色不影響帳本', async () => {
    const svc = new LedgerService(new MemoryRepository(), fixedClock());
    await svc.init();
    const cash = await svc.addAccount({ name: '現金', kind: 'cash', openingBalance: 500 });
    const before = structuredClone(svc.snapshot);
    await svc.completeOnboarding({ appearance: MY_LOOK, nickname: 'Wind' });
    expect(svc.snapshot).toEqual(before);
    expect(computeBalances(svc.snapshot).account.get(cash.id)).toBe(500);
    expect(greeting(svc.profileSnapshot!.nickname)).toBe('Wind，歡迎回家');
  });
});

describe('暱稱', () => {
  it('留白顯示「歡迎回家」，填 Wind 顯示「Wind，歡迎回家」', () => {
    expect(greeting('')).toBe('歡迎回家');
    expect(greeting('Wind')).toBe('Wind，歡迎回家');
  });

  it('去掉前後空白；最多 10 個字，emoji 算 1 個；不可換行', () => {
    expect(normalizeNickname('  Wind  ')).toBe('Wind');
    expect(normalizeNickname('小風🌱小風🌱小風🌱小')).toBe('小風🌱小風🌱小風🌱小');
    expect(() => normalizeNickname('一二三四五六七八九十十')).toThrow(/10/);
    expect(() => normalizeNickname('Wi\nnd')).toThrow(/換行/);
  });
});

describe('外觀修改', () => {
  it('之後可從衣櫃修改外觀與暱稱，帳本不變', async () => {
    const svc = new LedgerService(new MemoryRepository(), fixedClock());
    await svc.init();
    await svc.completeOnboarding({ appearance: { ...DEFAULT_APPEARANCE }, nickname: '' });
    const ledgerBefore = structuredClone(svc.snapshot);
    await svc.updateAppearance({ appearance: MY_LOOK, nickname: 'Wind' });
    expect(svc.profileSnapshot!.appearance).toEqual(MY_LOOK);
    expect(svc.profileSnapshot!.nickname).toBe('Wind');
    expect(svc.snapshot).toEqual(ledgerBefore);
  });

  it('存檔有未知或未擁有的 ID 時，顯示改用預設款且不報錯', async () => {
    const svc = new LedgerService(new MemoryRepository(), fixedClock());
    await svc.init();
    const p = await svc.completeOnboarding({ appearance: { ...MY_LOOK, hairId: 'hair_99' }, nickname: '' });
    const weird: GameProfile = {
      ...p,
      worn: { outfitId: 'outfit_future', accessories: {} },
      room: { bookshelf: 'furn_bookshelf_white', bed: 'furn_desk_wood' },
    };
    expect(resolveAppearance(weird.appearance).hairId).toBe(DEFAULT_APPEARANCE.hairId);
    expect(resolveAppearance(weird.appearance).skinId).toBe('skin_04');
    expect(resolveOutfit(weird)).toBe('outfit_default');
    expect(resolveRoom(weird).bookshelf).toBe('furn_bookshelf_wood');
    expect(resolveRoom(weird).bed).toBe('furn_bed_plaid');
  });
});

describe('備份 v2：帳本＋角色一起備份與還原', () => {
  async function seeded() {
    const svc = new LedgerService(new MemoryRepository(), fixedClock());
    await svc.init();
    const cash = await svc.addAccount({ name: '現金', kind: 'cash', openingBalance: 1_000 });
    await svc.expense({ accountId: cash.id, amount: 80, memo: '午餐' });
    await svc.completeOnboarding({ appearance: MY_LOOK, nickname: 'Wind' });
    return svc;
  }

  it('匯出再匯入另一台裝置：帳本與角色完全還原，重開後直接進小屋', async () => {
    const src = await seeded();
    const backup = await src.exportBackup();
    expect(backup.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(backup.profile).toEqual(src.profileSnapshot);

    const repo = new DexieRepository(`restore-${crypto.randomUUID()}`);
    const dst = new LedgerService(repo, fixedClock());
    await dst.init();
    const check = await inspectBackup(JSON.stringify(backup), dst.snapshot, dst.profileSnapshot);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.incomingProfile?.nickname).toBe('Wind');
    expect(check.keepsLocalProfile).toBe(false);
    await dst.restore(check.backup);

    const reopened = new LedgerService(repo, fixedClock());
    await reopened.init();
    expect(reopened.snapshot).toEqual(src.snapshot);
    expect(reopened.profileSnapshot).toEqual(src.profileSnapshot);
    expect(reopened.needsOnboarding).toBe(false);
  });

  it('角色資料被修改任一字元，整份拒絕', async () => {
    const backup = await (await seeded()).exportBackup();
    const tampered = structuredClone(backup);
    tampered.profile!.nickname = 'Wine';
    const r = await inspectBackup(JSON.stringify(tampered), (await seeded()).snapshot);
    expect(r.ok).toBe(false);
  });

  it('v2 檔案少了 profile 欄位，整份拒絕', async () => {
    const backup = await (await seeded()).exportBackup();
    const { profile: _p, ...rest } = backup;
    const r = await inspectBackup(JSON.stringify(rest), (await seeded()).snapshot);
    expect(r.ok).toBe(false);
  });

  it('舊版 v0.2 讀到 v2 備份會拒絕並提示更新，不會只匯入一半', async () => {
    const backup = await (await seeded()).exportBackup();
    const r = await inspectBackupV02(JSON.stringify(backup), (await seeded()).snapshot);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/請先更新 App/);
  });

  it('匯入 v0.2 的 v1 備份：帳本取代，保留本機角色，並提示', async () => {
    const { data, cashId } = await phoneCaseLedger();
    const v1 = {
      format: 'finance-game-backup',
      schemaVersion: 1,
      appVersion: '0.2.0',
      ledgerId: data.meta.id,
      exportedAt: '2026-12-14T03:00:00.000Z',
      lastModifiedAt: data.meta.lastModifiedAt,
      counts: { accounts: 1, envelopes: 0, transactions: 2 },
      data,
      checksum: await sha256Hex(canonicalJSON(data)),
    };
    // 舊版本身也接受這份檔案（確認測試用的 v1 檔正確）
    expect((await inspectBackupV02(JSON.stringify(v1), data)).ok).toBe(true);

    const repo = new DexieRepository(`v1-${crypto.randomUUID()}`);
    const dst = new LedgerService(repo, fixedClock());
    await dst.init();
    await dst.completeOnboarding({ appearance: MY_LOOK, nickname: 'Wind' });
    const myProfile = structuredClone(dst.profileSnapshot);

    const check = await inspectBackup(JSON.stringify(v1), dst.snapshot, dst.profileSnapshot);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.keepsLocalProfile).toBe(true);
    expect(check.warnings.some((w) => w.includes('保留目前的角色'))).toBe(true);
    await dst.restore(check.backup);

    const reopened = new LedgerService(repo, fixedClock());
    await reopened.init();
    expect(reopened.snapshot).toEqual(data);
    expect(computeBalances(reopened.snapshot).account.get(cashId)).toBe(920);
    expect(reopened.profileSnapshot).toEqual(myProfile);
  });

  it('角色資料格式錯誤時拒絕匯入', async () => {
    const src = await seeded();
    const backup = await src.exportBackup();
    const bad = structuredClone(backup);
    (bad.profile as unknown as { owned: unknown }).owned = 'x';
    bad.checksum = await sha256Hex(canonicalJSON({ data: bad.data, profile: bad.profile }));
    const r = await inspectBackup(JSON.stringify(bad), src.snapshot);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain('收藏清單格式不正確');
  });
});
