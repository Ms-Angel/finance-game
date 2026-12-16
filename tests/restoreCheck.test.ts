/**
 * 還原進度與還原後核對（第 1 批）：階段依序回報、重按不會寫兩次、逐項比對與差異列出，
 * 以及不縮排與縮排的備份都能完整還原。所有金額皆為虛構測試資料。
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LedgerService, type RestoreStage } from '../src/app/ledgerService';
import { inspectBackup } from '../src/core/backup';
import { compareFacts, restoreFacts } from '../src/core/restoreCheck';
import { DEFAULT_APPEARANCE } from '../src/game/catalog';
import { DexieRepository } from '../src/storage/dexieRepository';
import { MemoryRepository, type LedgerRepository } from '../src/storage/repository';
import type { LedgerData } from '../src/core/types';

function clockAt(date: string) {
  let t = new Date(`${date}T02:00:00.000Z`).getTime();
  return { now: () => new Date((t += 1000)) };
}

/** 生活 50,000、玉山卡刷午餐 250、三期分期 3,000、旅行基金存 2,000、角色「小明」 */
async function sample() {
  const svc = new LedgerService(new MemoryRepository(), clockAt('2026-12-16'));
  await svc.init();
  await svc.completeOnboarding({ appearance: DEFAULT_APPEARANCE, nickname: '小明' });
  const life = await svc.addAccount({ name: '生活', kind: 'bank', openingBalance: 50_000 });
  const cash = await svc.addAccount({ name: '錢包', kind: 'cash', openingBalance: 1_000 });
  const card = await svc.addAccount({ name: '玉山卡', kind: 'credit_card' });
  await svc.setCardDays(card.id, 5, 20);
  await svc.setCardPayFrom(card.id, life.id);
  const food = await svc.addEnvelope({ name: '餐費' });
  await svc.allocate({ toEnvelopeId: food.id, amount: 9_300, accountId: life.id });
  await svc.expense({ accountId: card.id, envelopeId: food.id, amount: 250, memo: '午餐' });
  await svc.installmentPurchase({ cardAccountId: card.id, envelopeId: food.id, total: 3_000, count: 3, memo: '電鍋' });
  const goal = await svc.createGoal({ name: '旅行基金', target: 10_000 });
  await svc.allocate({ toEnvelopeId: goal.envelopeId, amount: 2_000, accountId: life.id });
  await svc.expense({ accountId: cash.id, amount: 80, memo: '公車' });
  return { svc, backup: await svc.exportBackup(), cash };
}

describe('還原後核對', () => {
  it('依序回報寫入、整理、核對三個階段，結果全部相符，數字用白話列出', async () => {
    const { backup } = await sample();
    const target = new LedgerService(new DexieRepository(`restore-${crypto.randomUUID()}`), clockAt('2026-12-16'));
    await target.init();
    const stages: RestoreStage[] = [];
    const report = await target.restore(backup, (s) => stages.push(s));
    expect(stages).toEqual(['write', 'upgrade', 'verify']);
    expect(report.ok).toBe(true);
    expect(report.groups.map((g) => g.group)).toEqual(['帳戶餘額', '用途與撲滿', '卡費與分期', '紀錄筆數', '角色與積分']);
    const v = (label: string) => report.facts.find((f) => f.label === label)?.value;
    expect(v('生活銀行餘額')).toBe('$50,000');
    expect(v('錢包現金餘額')).toBe('$920');
    expect(v('現金與銀行合計')).toBe('$50,920');
    expect(v('旅行基金已存')).toBe('$2,000');
    expect(v('玉山卡目前卡債')).toBe('$3,250');
    expect(v('已留作玉山卡費')).toBe('$250');
    expect(v('玉山卡未入帳分期')).toBe('1 筆・$3,000');
    expect(v('角色暱稱')).toBe('小明');
  });

  it('重按還原（上一個還沒完成）不會再寫一次', async () => {
    const { backup } = await sample();
    const target = new LedgerService(new MemoryRepository(), clockAt('2026-12-16'));
    await target.init();
    const first = target.restore(backup);
    await expect(target.restore(backup)).rejects.toThrow('還原正在進行中');
    expect((await first).ok).toBe(true);
  });

  it('本機讀出的資料和備份不同時，列出是哪一項、備份與本機各是多少', async () => {
    const { backup, cash } = await sample();
    // 模擬寫入後讀出時少了一筆公車 80（例如儲存空間出錯）
    class LossyRepo extends MemoryRepository {
      async load(): Promise<LedgerData | null> {
        const d = await super.load();
        if (d) d.transactions = d.transactions.filter((t) => t.memo !== '公車');
        return d;
      }
    }
    const repo: LedgerRepository = new LossyRepo();
    const target = new LedgerService(repo, clockAt('2026-12-16'));
    await target.init();
    const report = await target.restore(backup);
    expect(report.ok).toBe(false);
    const diffs = report.groups.flatMap((g) => g.diffs);
    expect(diffs).toContainEqual({ group: '帳戶餘額', label: '錢包現金餘額', expected: '$920', actual: '$1,000' });
    expect(diffs.find((d) => d.label === '記帳紀錄')).toBeTruthy();
    expect(cash.name).toBe('錢包');
  });

  it('compareFacts：多出或少了的項目也會列出', () => {
    const a = [{ key: 'acc:1', group: '帳戶餘額' as const, label: '生活銀行餘額', value: '$1' }];
    const r = compareFacts(a, []);
    expect(r.ok).toBe(false);
    expect(r.groups[0].diffs[0]).toEqual({ group: '帳戶餘額', label: '生活銀行餘額', expected: '$1', actual: '（本機沒有）' });
  });
});

describe('匯出不縮排', () => {
  it('不縮排和縮排的備份檔都通過檢查，還原後逐項相同；不縮排的檔案比較小', async () => {
    const { backup } = await sample();
    const compact = JSON.stringify(backup);
    const pretty = JSON.stringify(backup, null, 2);
    expect(compact.length).toBeLessThan(pretty.length);
    const results = [];
    for (const text of [compact, pretty]) {
      const target = new LedgerService(new MemoryRepository(), clockAt('2026-12-16'));
      await target.init();
      const check = await inspectBackup(text, target.snapshot, target.profileSnapshot);
      expect(check.ok).toBe(true);
      if (!check.ok) return;
      const report = await target.restore(check.backup);
      expect(report.ok).toBe(true);
      results.push(restoreFacts(target.snapshot, target.profileSnapshot));
    }
    expect(results[0]).toEqual(results[1]);
  });
});
