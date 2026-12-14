/**
 * V0.4 驗收：五鍵導覽資料口徑（UI-02）、週結餘「存到目標」（F03a–c）、獎勵資格（F07a–f）、
 * 信用卡三區加總。依 01_專案管理\V0.4_五鍵導覽與結餘存入積分_規則及驗收_20261215.md。
 * 所有金額皆為虛構測試資料；點數用測試點價 TEST_PRICING（每 10 元 1 點），正式點價 Week 03 定。
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { inspectBackup } from '../src/core/backup';
import { cardStatus } from '../src/core/card';
import { activeTransactions, computeBalances } from '../src/core/ledger';
import {
  depositable,
  depositedIn,
  earnedPoints,
  readDeposit,
  TEST_PRICING,
  totalEligible,
  type PointPricing,
} from '../src/core/surplus';
import { budgetLines, dailySummary, unsettledPeriods } from '../src/core/week';
import { DexieRepository } from '../src/storage/dexieRepository';
import { MemoryRepository } from '../src/storage/repository';

function clockAt(date: string) {
  let t = new Date(`${date}T02:00:00.000Z`).getTime();
  return {
    now: () => new Date((t += 1000)),
    set(d: string) {
      t = new Date(`${d}T02:00:00.000Z`).getTime();
    },
  };
}

/**
 * 標準情境：12/14 那週日常預算 2,000（餐飲 1,000／日用 600／交通 400），已用 1,700（880／520／300），
 * 結餘 300（120＋80＋100）。12/21 打開 App 結算上週。
 */
async function scenario(repo: MemoryRepository | DexieRepository = new MemoryRepository()) {
  const clock = clockAt('2026-12-14');
  const svc = new LedgerService(repo, clock);
  await svc.init();
  const bank = await svc.addAccount({ name: '薪轉銀行', kind: 'bank', openingBalance: 30_000 });
  const food = await svc.addEnvelope({ name: '餐飲' });
  const daily = await svc.addEnvelope({ name: '日用' });
  const bus = await svc.addEnvelope({ name: '交通' });
  const piggy = await svc.addEnvelope({ name: '無目的撲滿', kind: 'piggy' });
  const trip = await svc.createGoal({ name: '旅行基金', target: 10_000, stageCount: 5 });
  const camera = await svc.createGoal({ name: '相機', target: 20_000 });
  for (const [e, a] of [[food, 3_000], [daily, 1_500], [bus, 1_000]] as const) await svc.allocate({ toEnvelopeId: e.id, amount: a });
  for (const [e, b] of [[food, 1_000], [daily, 600], [bus, 400]] as const)
    await svc.setBudget({ envelopeId: e.id, mode: 'weekly', amount: b });
  for (const [e, x] of [[food, 880], [daily, 520], [bus, 300]] as const)
    await svc.expense({ accountId: bank.id, envelopeId: e.id, amount: x });
  clock.set('2026-12-21');
  const app = new LedgerService(repo, clock);
  await app.init();
  const s = await app.settle(unsettledPeriods(app.snapshot, app.today())[0]);
  return { app, repo, clock, s, bank, food, daily, bus, piggy, tripEnv: trip.envelopeId, cameraEnv: camera.envelopeId };
}

const bal = (svc: LedgerService, id: string) => computeBalances(svc.snapshot).envelope.get(id) ?? 0;
const txCount = (svc: LedgerService) => activeTransactions(svc.snapshot.transactions).length;
const flows = (svc: LedgerService) =>
  activeTransactions(svc.snapshot.transactions).filter((t) => t.kind === 'expense' || t.kind === 'income').length;
const sNow = (svc: LedgerService, id: string) => svc.snapshot.settlements.find((x) => x.id === id)!;

describe('UI-02 首頁與帳務的日常剩餘合計一致', () => {
  it('合計 300 → 記 80 → 改 60 → 刪除：220、240、300；重開後仍一致', async () => {
    const repo = new MemoryRepository();
    const clock = clockAt('2026-12-14');
    const svc = new LedgerService(repo, clock);
    await svc.init();
    const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 10_000 });
    const food = await svc.addEnvelope({ name: '餐飲' });
    const bus = await svc.addEnvelope({ name: '交通' });
    await svc.allocate({ toEnvelopeId: food.id, amount: 3_000 });
    await svc.allocate({ toEnvelopeId: bus.id, amount: 1_000 });
    await svc.setBudget({ envelopeId: food.id, mode: 'weekly', amount: 1_000 });
    await svc.setBudget({ envelopeId: bus.id, mode: 'weekly', amount: 400 });
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 1_100 }); // 餐飲超支 100
    const home = () => dailySummary(svc.snapshot, svc.currentPeriod()).remaining;
    const finance = () => budgetLines(svc.snapshot, svc.currentPeriod()).reduce((a, l) => a + l.remaining, 0);
    expect(home()).toBe(300); // −100 ＋ 400：超支分類也算進合計
    expect(finance()).toBe(300);
    const tx = await svc.expense({ accountId: bank.id, envelopeId: bus.id, amount: 80 });
    expect([home(), finance()]).toEqual([220, 220]);
    await svc.editTransaction(tx.id, { kind: 'expense', amount: 60, date: tx.date, accountId: bank.id, envelopeId: bus.id });
    expect([home(), finance()]).toEqual([240, 240]);
    await svc.deleteTransaction(tx.id);
    expect([home(), finance()]).toEqual([300, 300]);
    const again = new LedgerService(repo, clock);
    await again.init();
    expect(dailySummary(again.snapshot, again.currentPeriod()).remaining).toBe(300);
  });
});

describe('F03 週結餘存到目標', () => {
  it('F03a 餐費 2,100、實支 2,000，存 100 到無目的撲滿：來源 −100、撲滿 ＋100、實體總額不變、可存 0、資格一筆', async () => {
    const clock = clockAt('2026-12-14');
    const repo = new MemoryRepository();
    const svc = new LedgerService(repo, clock);
    await svc.init();
    const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 30_000 });
    const food = await svc.addEnvelope({ name: '餐費' });
    const piggy = await svc.addEnvelope({ name: '無目的撲滿', kind: 'piggy' });
    await svc.allocate({ toEnvelopeId: food.id, amount: 5_000 });
    await svc.setBudget({ envelopeId: food.id, mode: 'weekly', amount: 2_100 });
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 2_000 });
    clock.set('2026-12-21');
    const app = new LedgerService(repo, clock);
    await app.init();
    const s = await app.settle(unsettledPeriods(app.snapshot, app.today())[0]);
    const cash = computeBalances(app.snapshot).cashTotal;
    await app.depositSurplus({ opId: 'a', settlementId: s.id, toEnvelopeId: piggy.id, amount: 100 });
    expect(bal(app, food.id)).toBe(2_900);
    expect(bal(app, piggy.id)).toBe(100);
    expect(computeBalances(app.snapshot).cashTotal).toBe(cash);
    expect(depositable(app.snapshot, s)).toBe(0);
    expect(app.snapshot.transactions.filter((t) => t.ref?.startsWith('surplus:'))).toHaveLength(1);
    expect(totalEligible(app.snapshot)).toBe(100);
  });

  it('F03b 結餘 300 存 200 到旅行基金：來源依清單順序（餐飲 120＋日用 80），待安排 100，收支不變；未達階段仍有資格', async () => {
    const { app, s, food, daily, bus, tripEnv } = await scenario();
    const before = flows(app);
    const cash = computeBalances(app.snapshot).cashTotal;
    const tx = await app.depositSurplus({ opId: 'b', settlementId: s.id, toEnvelopeId: tripEnv, amount: 200 });
    expect(readDeposit(tx).sources).toEqual([
      { envelopeId: food.id, amount: 120 },
      { envelopeId: daily.id, amount: 80 },
    ]);
    expect(bal(app, tripEnv)).toBe(200);
    expect([bal(app, food.id), bal(app, daily.id), bal(app, bus.id)]).toEqual([3_000 - 880 - 120, 1_500 - 520 - 80, 1_000 - 300]);
    expect(depositable(app.snapshot, s)).toBe(100);
    expect(flows(app)).toBe(before);
    expect(computeBalances(app.snapshot).cashTotal).toBe(cash);
    expect(totalEligible(app.snapshot)).toBe(200); // 旅行基金第一階段是 2,000，未達也有資格
  });

  it('F03b 從未分配存：一樣占用這週可存額', async () => {
    const { app, s, food, piggy } = await scenario();
    const un = computeBalances(app.snapshot).unassigned;
    await app.depositSurplus({ opId: 'u', settlementId: s.id, toEnvelopeId: piggy.id, amount: 150, from: 'unassigned' });
    expect(computeBalances(app.snapshot).unassigned).toBe(un - 150);
    expect(bal(app, food.id)).toBe(3_000 - 880);
    expect(depositable(app.snapshot, s)).toBe(150);
  });

  it('F03c 輸入 0、負數、301；可動用只有 80 卻存 100；結餘為零：都不轉帳也沒有資格', async () => {
    const { app, s, food, daily, bus, piggy } = await scenario();
    const n = txCount(app);
    const dep = (amount: number, opId: string) => app.depositSurplus({ opId, settlementId: s.id, toEnvelopeId: piggy.id, amount });
    await expect(dep(0, 'z')).rejects.toThrow('大於 0');
    await expect(dep(-5, 'n')).rejects.toThrow('大於 0');
    await expect(dep(301, 'o')).rejects.toThrow('最多還能存 300 元');
    // 把用途裡的錢移回未分配，只留 80 可動用
    await app.allocate({ fromEnvelopeId: food.id, amount: bal(app, food.id) - 80 });
    await app.allocate({ fromEnvelopeId: daily.id, amount: bal(app, daily.id) });
    await app.allocate({ fromEnvelopeId: bus.id, amount: bal(app, bus.id) });
    const m = txCount(app);
    await expect(dep(100, 'p')).rejects.toThrow('只有 80 元可以存');
    expect(txCount(app)).toBe(m);
    expect(txCount(app)).toBe(n + 3);
    expect(totalEligible(app.snapshot)).toBe(0);

    // 結餘為零的週
    const clock = clockAt('2026-12-14');
    const repo = new MemoryRepository();
    const z = new LedgerService(repo, clock);
    await z.init();
    const bank = await z.addAccount({ name: '銀行', kind: 'bank', openingBalance: 5_000 });
    const e = await z.addEnvelope({ name: '餐飲' });
    const pg = await z.addEnvelope({ name: '撲滿', kind: 'piggy' });
    await z.allocate({ toEnvelopeId: e.id, amount: 2_000 });
    await z.setBudget({ envelopeId: e.id, mode: 'weekly', amount: 1_000 });
    await z.expense({ accountId: bank.id, envelopeId: e.id, amount: 1_000 });
    clock.set('2026-12-22');
    const z2 = new LedgerService(repo, clock);
    await z2.init();
    const zs = await z2.settle(unsettledPeriods(z2.snapshot, z2.today())[0]);
    await expect(z2.depositSurplus({ opId: 'q', settlementId: zs.id, toEnvelopeId: pg.id, amount: 1 })).rejects.toThrow(
      '沒有可存的結餘',
    );
  });
});

describe('F07 獎勵資格防重複', () => {
  it('F07a 同一個 200 元請求重按、重試、重開：只扣入一次、占用 200、資格一筆', async () => {
    const repo = new DexieRepository(`v04-${crypto.randomUUID()}`);
    const { app, s, tripEnv, clock } = await scenario(repo);
    const req = { opId: 'same-op', settlementId: s.id, toEnvelopeId: tripEnv, amount: 200 };
    const [a, b] = await Promise.all([app.depositSurplus(req), app.depositSurplus(req)]); // 連按兩下
    const c = await app.depositSurplus(req); // 重試
    const reopened = new LedgerService(repo, clock); // 離線重開後重播
    await reopened.init();
    const d = await reopened.depositSurplus(req);
    expect(new Set([a.id, b.id, c.id, d.id])).toEqual(new Set(['same-op']));
    expect(reopened.snapshot.transactions.filter((t) => t.ref?.startsWith('surplus:'))).toHaveLength(1);
    expect(bal(reopened, tripEnv)).toBe(200);
    expect(depositedIn(reopened.snapshot, sNow(reopened, s.id))).toBe(200);
    expect(totalEligible(reopened.snapshot)).toBe(200);
  });

  it('F07a 兩個不同請求同時各存 200：最多一筆成功，不透支 300', async () => {
    const { app, s, tripEnv, cameraEnv } = await scenario();
    const r = await Promise.allSettled([
      app.depositSurplus({ opId: 'x1', settlementId: s.id, toEnvelopeId: tripEnv, amount: 200 }),
      app.depositSurplus({ opId: 'x2', settlementId: s.id, toEnvelopeId: cameraEnv, amount: 200 }),
    ]);
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.message).toContain('最多還能存 100 元');
    expect(totalEligible(app.snapshot)).toBe(200);
    expect(bal(app, tripEnv) + bal(app, cameraEnv)).toBe(200);
  });

  it('F07b 一次存 300 與分存 200＋100 到不同目標：待安排都是 0，點數相同', async () => {
    const one = await scenario();
    await one.app.depositSurplus({ opId: 'o', settlementId: one.s.id, toEnvelopeId: one.tripEnv, amount: 300 });
    const two = await scenario();
    await two.app.depositSurplus({ opId: 't1', settlementId: two.s.id, toEnvelopeId: two.tripEnv, amount: 200 });
    await two.app.depositSurplus({ opId: 't2', settlementId: two.s.id, toEnvelopeId: two.piggy.id, amount: 100 });
    // 以週合計套公式：用一個「逐筆計算會不同」的點價驗證（每 250 元 1 點）
    const coarse: PointPricing = { version: 'coarse', points: (a) => Math.floor(a / 250) };
    for (const x of [one, two]) {
      expect(depositable(x.app.snapshot, sNow(x.app, x.s.id))).toBe(0);
      await x.app.activatePricing('coarse');
    }
    expect(earnedPoints(one.app.snapshot, [coarse])).toBe(1);
    expect(earnedPoints(two.app.snapshot, [coarse])).toBe(1); // 逐筆算會是 0＋0
    await one.app.activatePricing(TEST_PRICING.version); // 已綁定的週不改版本
    expect(sNow(one.app, one.s.id).pricingVersion).toBe('coarse');
  });

  it('F07c 存 200、真正提領 80、再手動存回 80：撲滿 200→120→200，資格保持 200，舊週可存仍是 100', async () => {
    const { app, s, tripEnv } = await scenario();
    await app.depositSurplus({ opId: 'c', settlementId: s.id, toEnvelopeId: tripEnv, amount: 200 });
    expect(bal(app, tripEnv)).toBe(200);
    await app.allocate({ fromEnvelopeId: tripEnv, amount: 80, memo: '提領' });
    expect(bal(app, tripEnv)).toBe(120);
    expect(totalEligible(app.snapshot)).toBe(200);
    await app.allocate({ toEnvelopeId: tripEnv, amount: 80, memo: '手動存回' });
    expect(bal(app, tripEnv)).toBe(200);
    expect(totalEligible(app.snapshot)).toBe(200);
    expect(depositable(app.snapshot, sNow(app, s.id))).toBe(100);
  });

  it('F07d 誤存 200 → 改 120 → 刪除 → 重試刪除：待安排 100、180、300；資格 200、120、0；只沖回一次', async () => {
    const { app, s, tripEnv, food, daily } = await scenario();
    await app.activatePricing(TEST_PRICING.version);
    const foodStart = bal(app, food.id);
    const dailyStart = bal(app, daily.id);
    const tx = await app.depositSurplus({ opId: 'd', settlementId: s.id, toEnvelopeId: tripEnv, amount: 200 });
    const state = () => [
      depositable(app.snapshot, sNow(app, s.id)),
      totalEligible(app.snapshot),
      earnedPoints(app.snapshot, [TEST_PRICING]),
      bal(app, tripEnv),
    ];
    expect(state()).toEqual([100, 200, 20, 200]);
    await app.editSurplusDeposit(tx.id, { amount: 120, toEnvelopeId: tripEnv });
    expect(state()).toEqual([180, 120, 12, 120]);
    expect(bal(app, food.id)).toBe(foodStart - 120); // 調低先退清單後面的日用
    expect(bal(app, daily.id)).toBe(dailyStart);
    await app.deleteTransaction(tx.id);
    await app.deleteTransaction(tx.id); // 重試
    expect(state()).toEqual([300, 0, 0, 0]);
    expect([bal(app, food.id), bal(app, daily.id)]).toEqual([foodStart, dailyStart]);
  });

  it('F07d 撲滿的錢已提領：更正無法完整沖回時提示差額，資料不變', async () => {
    const { app, s, tripEnv } = await scenario();
    const tx = await app.depositSurplus({ opId: 'w', settlementId: s.id, toEnvelopeId: tripEnv, amount: 200 });
    await app.allocate({ fromEnvelopeId: tripEnv, amount: 150 });
    const before = app.snapshot;
    await expect(app.deleteTransaction(tx.id)).rejects.toThrow('請先存回 150 元');
    await expect(app.editSurplusDeposit(tx.id, { amount: 20, toEnvelopeId: tripEnv })).rejects.toThrow('請先存回 130 元');
    expect(app.snapshot).toBe(before);
  });

  it('F07e 旅行基金的 200 更正到相機；匯出、還原、重開：資格與點數不重發', async () => {
    const { app, s, tripEnv, cameraEnv, clock } = await scenario();
    await app.activatePricing(TEST_PRICING.version);
    const tx = await app.depositSurplus({ opId: 'e', settlementId: s.id, toEnvelopeId: tripEnv, amount: 200 });
    await app.editSurplusDeposit(tx.id, { amount: 200, toEnvelopeId: cameraEnv });
    expect([bal(app, tripEnv), bal(app, cameraEnv)]).toEqual([0, 200]);
    expect(depositable(app.snapshot, sNow(app, s.id))).toBe(100);
    expect([totalEligible(app.snapshot), earnedPoints(app.snapshot, [TEST_PRICING])]).toEqual([200, 20]);

    const backup = await app.exportBackup();
    const dbName = `v04-restore-${crypto.randomUUID()}`;
    const dst = new LedgerService(new DexieRepository(dbName), clock);
    await dst.init();
    const check = await inspectBackup(JSON.stringify(backup), dst.snapshot, dst.profileSnapshot);
    if (!check.ok) throw new Error(check.errors.join());
    await dst.restore(check.backup);
    const reopened = new LedgerService(new DexieRepository(dbName), clock);
    await reopened.init();
    expect([bal(reopened, tripEnv), bal(reopened, cameraEnv)]).toEqual([0, 200]);
    expect(depositable(reopened.snapshot, sNow(reopened, s.id))).toBe(100);
    expect([totalEligible(reopened.snapshot), earnedPoints(reopened.snapshot, [TEST_PRICING])]).toEqual([200, 20]);
    expect(sNow(reopened, s.id).pricingVersion).toBe('test-1');
  });

  it('F07f 定價前存 200、更正為 120，再啟用同一版點價兩次：只以有效 120 計一次', async () => {
    const { app, s, tripEnv } = await scenario();
    const tx = await app.depositSurplus({ opId: 'f', settlementId: s.id, toEnvelopeId: tripEnv, amount: 200 });
    expect(earnedPoints(app.snapshot, [TEST_PRICING])).toBe(0); // 定價前沒有可花用的點數
    expect(totalEligible(app.snapshot)).toBe(200); // 只有資格
    await app.editSurplusDeposit(tx.id, { amount: 120, toEnvelopeId: tripEnv });
    await app.activatePricing(TEST_PRICING.version);
    const after1 = app.snapshot;
    await app.activatePricing(TEST_PRICING.version);
    expect(app.snapshot).toBe(after1); // 第二次啟用不改任何資料
    expect(sNow(app, s.id).pricingVersion).toBe('test-1');
    expect(app.snapshot.meta.pricingVersion).toBe('test-1');
    expect(earnedPoints(app.snapshot, [TEST_PRICING])).toBe(12);
    // 報告：版本 test-1，有效資格 120 元 → 12 點；原本 200 元的差額 80 元（8 點）未計入
    console.info('[F07f] 點價版本 test-1：有效資格 120 元 → 12 點；更正差額 −80 元（−8 點）');
  });
});

describe('信用卡三區加總＝總未清償（三期消費回歸）', () => {
  it('刷卡、出帳、繳款每一步：本期待繳＋未出帳刷卡＋未來分期＝總未清償，每筆只算一次', async () => {
    const clock = clockAt('2026-12-14');
    const repo = new MemoryRepository();
    const svc = new LedgerService(repo, clock);
    await svc.init();
    const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 30_000 });
    const card = await svc.addAccount({ name: '信用卡', kind: 'credit_card' });
    const shop = await svc.addEnvelope({ name: '購物' });
    const food = await svc.addEnvelope({ name: '餐費' });
    await svc.allocate({ toEnvelopeId: shop.id, amount: 10_000 });
    await svc.allocate({ toEnvelopeId: food.id, amount: 5_000 });
    await svc.setBudget({ envelopeId: shop.id, mode: 'weekly', amount: 5_000 });
    await svc.setCardDays(card.id, 5, 20);
    let app = svc;
    const check = (expectParts: [number, number, number]) => {
      const st = cardStatus(app.snapshot, card.id, app.today());
      expect([st.billedDue, st.newCharges, st.futureInstallments]).toEqual(expectParts);
      expect(st.billedDue + st.newCharges + st.futureInstallments).toBe(st.debt);
    };
    await app.installmentPurchase({ cardAccountId: card.id, envelopeId: shop.id, total: 3_000, count: 3 });
    check([0, 0, 3_000]); // 刷卡當下：全部是未來分期
    await app.expense({ accountId: card.id, envelopeId: food.id, amount: 500 });
    check([0, 500, 3_000]);
    const reopen = async (d: string) => {
      clock.set(d);
      app = new LedgerService(repo, clock);
      await app.init();
    };
    await reopen('2027-01-06'); // 1/5 出帳：第一期＋12 月刷卡
    check([1_500, 0, 2_000]);
    await app.expense({ accountId: card.id, envelopeId: food.id, amount: 200 });
    check([1_500, 200, 2_000]);
    await app.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 1_500 });
    check([0, 200, 2_000]);
    await app.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 200, coverFrom: food.id }); // 先繳未出帳
    check([0, 0, 2_000]);
    await reopen('2027-03-06');
    check([2_000, 0, 0]);
    await app.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 2_000 });
    check([0, 0, 0]);
  });
});
