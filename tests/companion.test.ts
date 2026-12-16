/**
 * 角色陪伴（第 2 批）：兩個開關預設開啟、各自獨立、跟著角色存檔保存與備份；
 * 舊備份沒有這項設定時沿用這台裝置的選擇。所有資料皆為虛構。
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { inspectBackup } from '../src/core/backup';
import { companionPrefs, companionSummary } from '../src/game/companion';
import { DEFAULT_APPEARANCE } from '../src/game/catalog';
import { validateProfile } from '../src/game/profile';
import { DexieRepository } from '../src/storage/dexieRepository';

const clock = () => {
  let t = new Date('2026-12-17T02:00:00.000Z').getTime();
  return { now: () => new Date((t += 1000)) };
};

async function fresh(name = `companion-${crypto.randomUUID()}`) {
  const svc = new LedgerService(new DexieRepository(name), clock());
  await svc.init();
  await svc.completeOnboarding({ appearance: DEFAULT_APPEARANCE, nickname: '小明' });
  return { svc, name };
}

describe('角色陪伴開關', () => {
  it('沒有設定過：慶祝與安慰都開啟，也還沒出現過第一次', async () => {
    const { svc } = await fresh();
    expect(svc.profileSnapshot?.companion).toBeUndefined();
    expect(companionPrefs(svc.profileSnapshot)).toEqual({ celebrate: true, comfort: true, seen: {} });
    expect(companionSummary(svc.profileSnapshot)).toBe('慶祝 開／安慰 開');
  });

  it('只關安慰：慶祝維持開啟，重開 App 後仍是同樣的選擇，帳本不受影響', async () => {
    const { svc, name } = await fresh();
    await svc.addAccount({ name: '生活', kind: 'bank', openingBalance: 50_000 });
    const before = JSON.stringify(svc.snapshot.transactions);
    await svc.setCompanion('comfort', false);
    expect(JSON.stringify(svc.snapshot.transactions)).toBe(before);
    const again = new LedgerService(new DexieRepository(name), clock());
    await again.init();
    const c = companionPrefs(again.profileSnapshot);
    expect(c.celebrate).toBe(true);
    expect(c.comfort).toBe(false);
    expect(companionSummary(again.profileSnapshot)).toBe('慶祝 開／安慰 關');
  });

  it('第一次出現後記為已看過；可以從設定重新開啟', async () => {
    const { svc } = await fresh();
    await svc.markCompanionSeen('celebrate');
    expect(companionPrefs(svc.profileSnapshot).seen).toEqual({ celebrate: true });
    await svc.setCompanion('celebrate', false);
    await svc.setCompanion('celebrate', true);
    expect(companionPrefs(svc.profileSnapshot)).toMatchObject({ celebrate: true, comfort: true });
  });

  it('格式檢查：沒有這個欄位可以；格式不對會擋下', async () => {
    const { svc } = await fresh();
    const p = svc.profileSnapshot!;
    expect(validateProfile(p)).toEqual([]);
    expect(validateProfile({ ...p, companion: { celebrate: 'yes', comfort: true } })).toContain('角色陪伴設定格式不正確');
    expect(validateProfile({ ...p, companion: { celebrate: true, comfort: false, seen: { celebrate: 1 } } })).toContain('角色陪伴設定格式不正確');
  });
});

describe('角色陪伴與備份還原', () => {
  it('備份有設定：還原後跟著回來，核對畫面也列出「角色陪伴」', async () => {
    const { svc } = await fresh();
    await svc.setCompanion('celebrate', false);
    const backup = await svc.exportBackup();
    expect((await inspectBackup(JSON.stringify(backup), svc.snapshot)).ok).toBe(true);

    const { svc: other } = await fresh();
    const report = await other.restore(backup);
    expect(report.ok).toBe(true);
    expect(report.facts.find((f) => f.label === '角色陪伴')?.value).toBe('慶祝 關／安慰 開');
    expect(companionSummary(other.profileSnapshot)).toBe('慶祝 關／安慰 開');
  });

  it('舊備份沒有這項設定：沿用這台裝置目前的選擇', async () => {
    const { svc } = await fresh();
    const old = await svc.exportBackup(); // 沒設定過＝沒有 companion 欄位
    expect(old.profile && 'companion' in old.profile).toBe(false);

    const { svc: device } = await fresh();
    await device.setCompanion('comfort', false);
    const report = await device.restore(old);
    expect(report.ok).toBe(true);
    expect(companionSummary(device.profileSnapshot)).toBe('慶祝 開／安慰 關');
    expect(report.facts.find((f) => f.label === '角色陪伴')?.value).toBe('慶祝 開／安慰 關');
  });
});
