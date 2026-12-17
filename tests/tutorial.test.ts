/**
 * 第 3 批新手引導：七項新手任務。完成從帳本推算；跳過、稍後、清單顯示只寫角色存檔，不動帳本。所有資料皆為虛構。
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { DEFAULT_APPEARANCE } from '../src/game/catalog';
import { validateProfile } from '../src/game/profile';
import { nextTask, showTutorialCard, tutorialStatus } from '../src/game/tutorial';
import { DexieRepository } from '../src/storage/dexieRepository';

const clock = () => {
  let t = new Date('2026-12-18T02:00:00.000Z').getTime();
  return { now: () => new Date((t += 1000)) };
};

async function fresh() {
  const svc = new LedgerService(new DexieRepository(`tutorial-${crypto.randomUUID()}`), clock());
  await svc.init();
  await svc.completeOnboarding({ appearance: DEFAULT_APPEARANCE, nickname: '小明' });
  return svc;
}
const states = (svc: LedgerService) => Object.fromEntries(tutorialStatus(svc.snapshot, svc.profileSnapshot).map((t) => [t.id, t.state]));

describe('七項新手任務', () => {
  it('全新帳本：只有建立角色完成，下一步是建立帳戶；沒選開始方式時首頁不顯示任務卡', async () => {
    const svc = await fresh();
    expect(states(svc)).toEqual({ character: 'done', account: 'todo', allocate: 'todo', available: 'todo', first: 'todo', piggy: 'todo', yearly: 'todo' });
    const list = tutorialStatus(svc.snapshot, svc.profileSnapshot);
    expect(nextTask(list)?.id).toBe('account');
    expect(showTutorialCard(svc.profileSnapshot, list)).toBe(false);
  });

  it('已記過早餐：建立帳戶、記我的第一筆都顯示完成', async () => {
    const svc = await fresh();
    const cash = await svc.addAccount({ name: '錢包', kind: 'cash', openingBalance: 1_000 });
    await svc.expense({ accountId: cash.id, amount: 60, memo: '早餐' });
    const s = states(svc);
    expect(s.account).toBe('done');
    expect(s.first).toBe('done');
  });

  it('設定一筆年費預算：分月預留、每週預留、到期當月再安排都算完成', async () => {
    for (const reserve of ['monthly', 'weekly', 'due'] as const) {
      const svc = await fresh();
      await svc.addAccount({ name: '生活', kind: 'bank', openingBalance: 50_000 });
      const fee = await svc.addEnvelope({ name: '翻轉天下' });
      expect(states(svc).yearly).toBe('todo');
      await svc.setBudget({ envelopeId: fee.id, mode: 'yearly', amount: 365, chargeDate: '2027-01-01', reserve });
      expect(states(svc).yearly, reserve).toBe('done');
    }
  });

  it('分配用途、撲滿、年費預算都從帳本推算', async () => {
    const svc = await fresh();
    await svc.addAccount({ name: '生活', kind: 'bank', openingBalance: 50_000 });
    const food = await svc.addEnvelope({ name: '餐費' });
    expect(states(svc).allocate).toBe('todo');
    await svc.setBudget({ envelopeId: food.id, mode: 'daily', amount: 300 });
    expect(states(svc).allocate).toBe('done');
    await svc.addEnvelope({ name: '旅行撲滿', kind: 'piggy' });
    expect(states(svc).piggy).toBe('done');
    const fee = await svc.addEnvelope({ name: '機車保險' });
    expect(states(svc).yearly).toBe('todo');
    await svc.setBudget({ envelopeId: fee.id, mode: 'yearly', amount: 6_000, chargeDate: '2027-06-01', reserve: 'monthly' });
    expect(states(svc).yearly).toBe('done');
  });

  it('跳過、稍後、看過可以設定與恢復；只寫角色存檔，帳本不變', async () => {
    const svc = await fresh();
    await svc.addAccount({ name: '錢包', kind: 'cash', openingBalance: 1_000 });
    const before = JSON.stringify(svc.snapshot);
    await svc.setTutorialTask('allocate', 'later');
    await svc.setTutorialTask('piggy', 'skipped');
    await svc.setTutorialTask('available', 'done');
    let s = states(svc);
    expect([s.allocate, s.piggy, s.available]).toEqual(['later', 'skipped', 'done']);
    // 稍後的排在還沒做的後面
    expect(nextTask(tutorialStatus(svc.snapshot, svc.profileSnapshot))?.id).toBe('first');
    await svc.setTutorialTask('piggy', undefined);
    s = states(svc);
    expect(s.piggy).toBe('todo');
    expect(JSON.stringify(svc.snapshot)).toBe(before);
    expect(validateProfile(svc.profileSnapshot)).toEqual([]);
  });

  it('首頁任務卡：記自己的或試過範例後顯示；跳過清單後不顯示，從設定放回首頁再顯示', async () => {
    const svc = await fresh();
    const show = () => showTutorialCard(svc.profileSnapshot, tutorialStatus(svc.snapshot, svc.profileSnapshot));
    await svc.setTutorialIntro('practice');
    expect(show()).toBe(true);
    await svc.setTutorialList('skipped');
    expect(show()).toBe(false);
    await svc.setTutorialList('shown');
    expect(show()).toBe(true);
    // 老玩家（沒選過開始方式）不主動顯示，從設定放回首頁才顯示
    const old = await fresh();
    expect(showTutorialCard(old.profileSnapshot, tutorialStatus(old.snapshot, old.profileSnapshot))).toBe(false);
  });

  it('格式檢查：未知任務或標記會被拒絕', () => {
    const base = { profileVersion: 1, createdAt: 'x', updatedAt: 'x', onboardingDone: true, nickname: '', appearance: { hairId: 'a', skinId: 'a', eyesId: 'a', noseId: 'a', mouthId: 'a' }, worn: { outfitId: 'o', accessories: {} }, room: {}, owned: [] };
    expect(validateProfile({ ...base, tutorial: { tasks: { first: 'later' }, list: 'shown' } }).some((e) => e.includes('新手引導'))).toBe(false);
    expect(validateProfile({ ...base, tutorial: { tasks: { fly: 'done' } } }).some((e) => e.includes('新手引導'))).toBe(true);
    expect(validateProfile({ ...base, tutorial: { tasks: { first: 'maybe' } } }).some((e) => e.includes('新手引導'))).toBe(true);
    expect(validateProfile({ ...base, tutorial: { list: 'gone' } }).some((e) => e.includes('新手引導'))).toBe(true);
  });
});
