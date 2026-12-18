/**
 * Week 02 財務核心驗收：週與過渡週（D1、D2）、週結算（F03、F06）、信用卡與分期（D3、D4、F05）、
 * 補記已結算週（D5）、儲蓄目標里程碑（D6、F07；R4 起階段不發點）。所有金額皆為虛構測試資料。
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { buildSchedule, cardStatus, statementOnOrAfter } from '../src/core/card';
import { goalProgress, pointsBalance } from '../src/core/goals';
import { inspectBackup } from '../src/core/backup';
import { DexieRepository } from '../src/storage/dexieRepository';
import beforeR4 from './fixtures/d6_before_r4/fictional_export_3b8e226.json';
import { computeBalances } from '../src/core/ledger';
import { depositable } from '../src/core/surplus';
import { backfillItems, budgetLines, periodFor, spentIn, unsettledPeriods } from '../src/core/week';
import { MemoryRepository } from '../src/storage/repository';

/** 可調整日期的時鐘：時間設在台灣上午 10 點。 */
function clockAt(date: string) {
  let t = new Date(`${date}T02:00:00.000Z`).getTime();
  return {
    now: () => new Date((t += 1000)),
    set(d: string) {
      t = new Date(`${d}T02:00:00.000Z`).getTime();
    },
  };
}

async function setup(date = '2026-12-14') {
  const clock = clockAt(date);
  const repo = new MemoryRepository();
  const svc = new LedgerService(repo, clock);
  await svc.init();
  const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 30_000 });
  const card = await svc.addAccount({ name: '信用卡', kind: 'credit_card' });
  const food = await svc.addEnvelope({ name: '餐費' });
  const shop = await svc.addEnvelope({ name: '購物' });
  const piggy = await svc.addEnvelope({ name: '撲滿', kind: 'piggy' });
  await svc.allocate({ toEnvelopeId: food.id, amount: 5_000 });
  await svc.allocate({ toEnvelopeId: shop.id, amount: 10_000 });
  /** 模擬「過了幾天再打開 App」 */
  const reopen = async (d: string) => {
    clock.set(d);
    const next = new LedgerService(repo, clock);
    await next.init();
    return next;
  };
  return { svc, clock, repo, bank, card, food, shop, piggy, reopen };
}

const env = (svc: LedgerService, id: string) => computeBalances(svc.snapshot).envelope.get(id) ?? 0;

describe('D2 週起始日與過渡週（F06）', () => {
  it('預設週一起算：12/14（一）–12/20（日）', () => {
    expect(periodFor([], '2026-12-14')).toEqual({ start: '2026-12-14', end: '2026-12-20', days: 7, transition: false });
    expect(periodFor([], '2026-12-20').start).toBe('2026-12-14');
  });

  it('週一改週四：本週照舊，12/21–12/23 為 3 天過渡週，12/24（四）起新週；每日 300 → 過渡週 900', async () => {
    const { svc, food } = await setup('2026-12-16');
    await svc.setBudget({ envelopeId: food.id, mode: 'daily', amount: 300 });
    const plan = await svc.setWeekStart(4);
    expect(plan.transition).toEqual({ start: '2026-12-21', end: '2026-12-23', days: 3, transition: true });
    const cfg = svc.snapshot.weekConfigs;
    expect(periodFor(cfg, '2026-12-16')).toMatchObject({ start: '2026-12-14', end: '2026-12-20', days: 7 });
    const t = periodFor(cfg, '2026-12-22');
    expect(t).toMatchObject({ start: '2026-12-21', end: '2026-12-23', days: 3, transition: true });
    expect(budgetLines(svc.snapshot, t)[0].budget).toBe(900);
    expect(periodFor(cfg, '2026-12-24')).toMatchObject({ start: '2026-12-24', end: '2026-12-30', days: 7 });
  });

  it('D1 每週 2,000 的 3 天過渡週取前 3 天：285＋286＋286＝857；完整週剛好 2,000', async () => {
    const { svc, food } = await setup('2026-12-16');
    await svc.setBudget({ envelopeId: food.id, mode: 'weekly', amount: 2_000 });
    await svc.setWeekStart(4);
    const cfg = svc.snapshot.weekConfigs;
    expect(budgetLines(svc.snapshot, periodFor(cfg, '2026-12-22'))[0].budget).toBe(857);
    expect(budgetLines(svc.snapshot, periodFor(cfg, '2026-12-25'))[0].budget).toBe(2_000);
    expect(budgetLines(svc.snapshot, periodFor(cfg, '2026-12-15'))[0].budget).toBe(2_000);
  });

  it('週一改週四後，舊已結算週不變', async () => {
    const { svc, food, bank, reopen } = await setup('2026-12-08');
    await svc.setBudget({ envelopeId: food.id, mode: 'weekly', amount: 2_100 });
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 2_000 });
    const later = await reopen('2026-12-16');
    const [p] = unsettledPeriods(later.snapshot, later.today());
    expect(p).toMatchObject({ start: '2026-12-07', end: '2026-12-13' });
    const s = await later.settle(p);
    await later.setWeekStart(4);
    expect(later.snapshot.settlements[0]).toEqual(s);
    expect(periodFor(later.snapshot.weekConfigs, '2026-12-10')).toMatchObject({ start: '2026-12-07', end: '2026-12-13' });
  });

  it('改了還沒生效又改一次：取消前一個待生效設定', async () => {
    const { svc } = await setup('2026-12-16');
    await svc.setWeekStart(4);
    await svc.setWeekStart(0);
    const live = svc.snapshot.weekConfigs.filter((c) => !c.cancelledAt);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ startDay: 0, effectiveFrom: '2026-12-27' });
  });
});

describe('F03 週結算與結餘轉撲滿', () => {
  it('餐費每週 2,100、實支 2,000，結算後轉 100 進撲滿；現金不變、同一筆不能再轉', async () => {
    const { svc, bank, food, piggy, reopen } = await setup('2026-12-14');
    await svc.setBudget({ envelopeId: food.id, mode: 'weekly', amount: 2_100 });
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 2_000 });
    const next = await reopen('2026-12-21');
    const [p] = unsettledPeriods(next.snapshot, next.today());
    const s = await next.settle(p);
    expect(s.lines).toEqual([{ envelopeId: food.id, budget: 2_100, spent: 2_000 }]);
    const cash = computeBalances(next.snapshot).cashTotal;
    await next.depositSurplus({ opId: 'op-1', settlementId: s.id, toEnvelopeId: piggy.id, amount: 100 });
    expect(env(next, piggy.id)).toBe(100);
    expect(env(next, food.id)).toBe(5_000 - 2_000 - 100);
    expect(computeBalances(next.snapshot).cashTotal).toBe(cash);
    expect(depositable(next.snapshot, s)).toBe(0);
    await expect(
      next.depositSurplus({ opId: 'op-2', settlementId: s.id, toEnvelopeId: piggy.id, amount: 1 }),
    ).rejects.toThrow('沒有可存的結餘');
  });

  it('這週還沒結束不能結算；要從最舊的週開始結算', async () => {
    const { svc, food, reopen } = await setup('2026-12-01');
    await svc.setBudget({ envelopeId: food.id, mode: 'weekly', amount: 700 });
    await expect(svc.settle(svc.currentPeriod())).rejects.toThrow('還沒結束');
    const later = await reopen('2026-12-16');
    const ps = unsettledPeriods(later.snapshot, later.today());
    expect(ps.map((p) => p.start)).toEqual(['2026-11-30', '2026-12-07']);
    await expect(later.settle(ps[1])).rejects.toThrow('較早');
  });
});

describe('D3＋D4 分三期的消費（使用者指定驗證）', () => {
  it('3,000 分三期：每期只在入帳那週占用一次預算，購買當下與繳卡費都不重複扣', async () => {
    const { svc, bank, card, shop, reopen } = await setup('2026-12-14');
    await svc.setCardDays(card.id, 5, 20);
    await svc.setBudget({ envelopeId: shop.id, mode: 'weekly', amount: 5_000 });
    const shopBefore = env(svc, shop.id);

    // 購買當下：卡債 3,000，但預算與用途分帳都不動
    const plan = await svc.installmentPurchase({ cardAccountId: card.id, envelopeId: shop.id, total: 3_000, count: 3, memo: '耳機' });
    expect(plan.schedule.map((s) => [s.billDate, s.amount])).toEqual([
      ['2027-01-05', 1_000],
      ['2027-02-05', 1_000],
      ['2027-03-05', 1_000],
    ]);
    expect(env(svc, shop.id)).toBe(shopBefore);
    expect(spentIn(svc.snapshot, shop.id, '2026-12-14', '2026-12-20')).toBe(0);
    expect(cardStatus(svc.snapshot, card.id, svc.today())).toMatchObject({ debt: 3_000, billedDue: 0, futureInstallments: 3_000 });

    let app = svc;
    const weeks = [
      ['2027-01-06', '2027-01-04', '2027-01-10', '2027-01-15'],
      ['2027-02-06', '2027-02-01', '2027-02-07', '2027-02-15'],
      ['2027-03-06', '2027-03-01', '2027-03-07', '2027-03-15'],
    ];
    for (const [i, [open, wStart, wEnd, payDay]] of weeks.entries()) {
      app = await reopen(open);
      // 入帳那週占用 1,000，只占用一次
      const week = periodFor(app.snapshot.weekConfigs, open);
      expect(week).toMatchObject({ start: wStart, end: wEnd });
      expect(spentIn(app.snapshot, shop.id, week.start, week.end)).toBe(1_000);
      expect(env(app, shop.id)).toBe(shopBefore - 1_000 * (i + 1));
      expect(cardStatus(app.snapshot, card.id, app.today())).toMatchObject({ billedDue: 1_000, futureInstallments: 2_000 - 1_000 * i });
      // 再打開一次不會重複入帳
      app = await reopen(open);
      expect(app.snapshot.transactions.filter((t) => t.kind === 'installment_bill')).toHaveLength(i + 1);
      // 繳卡費：只動銀行、卡債、準備，用途分帳與這週已用都不變
      app = await reopen(payDay);
      await app.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 1_000 });
      expect(env(app, shop.id)).toBe(shopBefore - 1_000 * (i + 1));
      expect(spentIn(app.snapshot, shop.id, week.start, week.end)).toBe(1_000);
    }
    // 全部期間合計只占用 3,000；卡債清零、準備歸零
    expect(spentIn(app.snapshot, shop.id, '2026-12-01', '2027-03-31')).toBe(3_000);
    const st = cardStatus(app.snapshot, card.id, app.today());
    expect(st).toMatchObject({ debt: 0, billedDue: 0, futureInstallments: 0, reserve: 0 });
    expect(app.snapshot.installments[0].closedAt).toBeTruthy();
  });

  it('不整除時餘數放第一期：10,000 ÷ 3 ＝ 3,334／3,333／3,333；結帳日當天購買算當期', () => {
    expect(buildSchedule(10_000, 3, '2026-12-05', 5).map((s) => s.amount)).toEqual([3_334, 3_333, 3_333]);
    expect(statementOnOrAfter(5, '2026-12-05')).toBe('2026-12-05');
    expect(statementOnOrAfter(31, '2027-02-10')).toBe('2027-02-28');
  });

  it('F05：12,000 分六期，第一期已入帳未繳 → 本期占用 2,000、本期待繳 2,000、未來 10,000、總未清償 12,000', async () => {
    const { svc, bank, card, shop, reopen } = await setup('2026-12-14');
    await svc.setCardDays(card.id, 5, 20);
    await svc.installmentPurchase({ cardAccountId: card.id, envelopeId: shop.id, total: 12_000, count: 6 });
    const app = await reopen('2027-01-06');
    const week = app.currentPeriod();
    expect(spentIn(app.snapshot, shop.id, week.start, week.end)).toBe(2_000);
    expect(cardStatus(app.snapshot, card.id, app.today())).toMatchObject({
      billedDue: 2_000,
      futureInstallments: 10_000,
      debt: 12_000,
    });
    await app.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 2_000 });
    expect(cardStatus(app.snapshot, card.id, app.today()).debt).toBe(10_000);
    // 一般繳費不能繳到未來分期
    await expect(app.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 1 })).rejects.toThrow('提前清償');
  });

  it('提前清償：剩下的各期今天一次轉成本期待繳，當週一次占用', async () => {
    const { svc, card, shop, reopen } = await setup('2026-12-14');
    await svc.setCardDays(card.id, 5, 20);
    const plan = await svc.installmentPurchase({ cardAccountId: card.id, envelopeId: shop.id, total: 3_000, count: 3 });
    const app = await reopen('2027-01-12');
    await app.earlyPayoff(plan.id);
    const w = app.currentPeriod();
    expect(spentIn(app.snapshot, shop.id, w.start, w.end)).toBe(2_000);
    expect(cardStatus(app.snapshot, card.id, app.today())).toMatchObject({ billedDue: 3_000, futureInstallments: 0 });
    const later = await reopen('2027-03-06');
    expect(later.snapshot.transactions.filter((t) => t.kind === 'installment_bill')).toHaveLength(2);
  });

  it('退款先沖未入帳的期數，再沖已入帳的期數（預算還回用途分帳）', async () => {
    const { svc, card, shop, reopen } = await setup('2026-12-14');
    await svc.setCardDays(card.id, 5, 20);
    const plan = await svc.installmentPurchase({ cardAccountId: card.id, envelopeId: shop.id, total: 3_000, count: 3 });
    const app = await reopen('2027-01-06');
    const shopAfterBill = env(app, shop.id);
    await app.installmentRefund(plan.id, 1_500);
    expect(app.snapshot.installments[0].schedule.map((s) => s.amount)).toEqual([1_000, 500, 0]);
    expect(env(app, shop.id)).toBe(shopAfterBill);
    await app.installmentRefund(plan.id, 1_000);
    expect(env(app, shop.id)).toBe(shopAfterBill + 500);
    expect(cardStatus(app.snapshot, card.id, app.today())).toMatchObject({ debt: 500, billedDue: 500, futureInstallments: 0, reserve: 500 });
    await expect(app.installmentRefund(plan.id, 501)).rejects.toThrow('最多還能退 500');
  });

  it('刪除分期消費＝整筆取消：已入帳的各期一起刪除，預算還回', async () => {
    const { svc, card, shop, reopen } = await setup('2026-12-14');
    await svc.setCardDays(card.id, 5, 20);
    const before = env(svc, shop.id);
    const plan = await svc.installmentPurchase({ cardAccountId: card.id, envelopeId: shop.id, total: 3_000, count: 3 });
    const app = await reopen('2027-01-06');
    await app.deleteTransaction(plan.purchaseTxId);
    expect(env(app, shop.id)).toBe(before);
    expect(cardStatus(app.snapshot, card.id, app.today()).debt).toBe(0);
    const later = await reopen('2027-02-06');
    expect(later.snapshot.transactions.filter((t) => t.kind === 'installment_bill' && !t.deletedAt)).toHaveLength(0);
  });

  it('D4：一般刷卡在刷卡當下占用；繳費超過準備時要指定從哪裡補，準備不會變負', async () => {
    const { svc, bank, card, food } = await setup('2026-12-14');
    await svc.setCardDays(card.id, 5, 20);
    await svc.expense({ accountId: card.id, envelopeId: food.id, amount: 600 });
    expect(env(svc, food.id)).toBe(4_400);
    const st = cardStatus(svc.snapshot, card.id, svc.today());
    expect(st.reserve).toBe(600);
    await svc.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 400 });
    expect(env(svc, food.id)).toBe(4_400);
    // 退款 300 到信用卡：準備只剩 200，最多移出 200，其餘留在卡上抵用
    await svc.refund({ accountId: card.id, envelopeId: food.id, amount: 300 });
    expect(cardStatus(svc.snapshot, card.id, svc.today())).toMatchObject({ debt: -100, reserve: 0 });
    expect(env(svc, food.id)).toBe(4_600);
  });

  it('D4：準備不足時，缺口從指定分帳或未分配補足', async () => {
    const { svc, bank, card, food } = await setup('2026-12-14');
    await svc.expense({ accountId: card.id, envelopeId: food.id, amount: 500 });
    const reserveId = svc.snapshot.envelopes.find((e) => e.kind === 'card_reserve' && e.cardAccountId === card.id)!.id;
    expect(env(svc, reserveId)).toBe(500);
    await expect(svc.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 600 })).rejects.toThrow('只欠 500');
    // 準備少於卡債的情況（例如舊資料）：直接在帳本草稿加一筆沒有移入準備的卡債
    const { makeCardPaymentCovered } = await import('../src/core/card');
    const data = structuredClone(svc.snapshot);
    data.transactions.push({
      id: 'x',
      date: '2026-12-14',
      kind: 'expense',
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
      postings: [{ accountId: card.id, amount: -300 }, { envelopeId: food.id, amount: -300 }],
    });
    const base = { id: 'p', date: '2026-12-14', now: '2026-12-14T00:00:00.000Z' };
    expect(() => makeCardPaymentCovered(data, base, { fromAccountId: bank.id, cardAccountId: card.id, amount: 800 })).toThrow('缺口 300');
    const tx = makeCardPaymentCovered(data, base, { fromAccountId: bank.id, cardAccountId: card.id, amount: 800, coverFrom: food.id });
    data.transactions.push(tx);
    const b = computeBalances(data);
    expect(b.envelope.get(reserveId)).toBe(0);
    expect(b.account.get(card.id)).toBe(0);
    expect(b.cashTotal).toBe(b.envelopeTotal + b.unassigned);
  });
});

describe('D5 補記已結算週', () => {
  it('結算後補記上週的支出：結算結果不改，出現補記差額；標記已檢視後消失，撲滿不被拉回', async () => {
    const { svc, bank, food, piggy, reopen } = await setup('2026-12-14');
    await svc.setBudget({ envelopeId: food.id, mode: 'weekly', amount: 2_100 });
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 2_000 });
    const app = await reopen('2026-12-22');
    const s = await app.settle(unsettledPeriods(app.snapshot, app.today())[0]);
    await app.depositSurplus({ opId: 'op-1', settlementId: s.id, toEnvelopeId: piggy.id, amount: 100 });
    await app.expense({ accountId: bank.id, envelopeId: food.id, amount: 150, date: '2026-12-18', memo: '補記晚餐' });
    expect(app.snapshot.settlements[0].lines[0].spent).toBe(2_000);
    const items = backfillItems(app.snapshot);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ envelopeId: food.id, delta: 150 });
    expect(env(app, piggy.id)).toBe(100);
    await app.resolveBackfill(s.id, food.id, 150);
    expect(backfillItems(app.snapshot)).toHaveLength(0);
    expect(env(app, piggy.id)).toBe(100);
    // 之後又刪掉那筆補記：出現 −150 的差額待檢視
    const late = app.snapshot.transactions.find((t) => t.memo === '補記晚餐')!;
    await app.deleteTransaction(late.id);
    expect(backfillItems(app.snapshot)[0]).toMatchObject({ delta: -150 });
  });
});

describe('D6 儲蓄目標里程碑（F07；R4：新達成的階段只給星星）', () => {
  it('首階段 1,000：存入、提領、再存入都不發積分，星星照亮', async () => {
    const { svc } = await setup();
    const goal = await svc.createGoal({ name: '機車輪胎基金', target: 5_000, stageCount: 5 });
    expect(goal.stages).toEqual([1_000, 2_000, 3_000, 4_000, 5_000]);
    await svc.allocate({ toEnvelopeId: goal.envelopeId, amount: 1_000 });
    expect(goalProgress(svc.snapshot, goal, 1_000).reached).toBe(1);
    await svc.allocate({ fromEnvelopeId: goal.envelopeId, amount: 1_000 }); // 真正提領
    await svc.allocate({ toEnvelopeId: goal.envelopeId, amount: 5_000 }); // 全部階段達成
    expect(goalProgress(svc.snapshot, goal, 5_000).reached).toBe(5);
    expect(svc.snapshot.rewards).toHaveLength(0);
    expect(pointsBalance(svc.snapshot.rewards)).toBe(0);
  });

  it('達標後重開 App 不補發階段點數', async () => {
    const { svc, reopen } = await setup();
    const goal = await svc.createGoal({ name: '旅遊基金', target: 2_000, stages: [1_000, 2_000] });
    await svc.allocate({ toEnvelopeId: goal.envelopeId, amount: 2_000 });
    const again = await reopen('2026-12-15');
    await again.allocate({ toEnvelopeId: goal.envelopeId, amount: 1 }); // 重開後第一次寫入會跑一次獎勵核對
    const third = await reopen('2026-12-16');
    expect(third.snapshot.rewards).toHaveLength(0);
  });
});

describe('R4：還原 R4 之前（3b8e226）的備份', () => {
  // 3b8e226 產生的虛構備份：第 1 階段已發 100 點；第 2 階段因重複輸入發了又收回；最高餘額 1,000
  async function restored() {
    const dbName = `r4-${crypto.randomUUID()}`;
    const svc = new LedgerService(new DexieRepository(dbName), clockAt('2026-12-18'));
    await svc.init();
    const check = await inspectBackup(JSON.stringify(beforeR4), svc.snapshot, svc.profileSnapshot);
    if (!check.ok) throw new Error(check.errors.join());
    await svc.restore(check.backup);
    const reopen = async () => {
      const next = new LedgerService(new DexieRepository(dbName), clockAt('2026-12-18'));
      await next.init();
      return next;
    };
    return { svc, reopen, goal: svc.snapshot.goals[0] };
  }

  it('既有合法點數與紀錄原樣保留', async () => {
    const { svc, reopen } = await restored();
    expect(svc.snapshot.rewards).toEqual(beforeR4.data.rewards);
    expect(pointsBalance(svc.snapshot.rewards)).toBe(100);
    const again = await reopen();
    expect(again.snapshot.rewards).toEqual(beforeR4.data.rewards);
  });

  it('還原後再達成第 2、3 階段：只亮星星，不補發', async () => {
    const { svc, reopen, goal } = await restored();
    await svc.allocate({ toEnvelopeId: goal.envelopeId, amount: 2_000 });
    expect(goalProgress(svc.snapshot, goal, 3_000).reached).toBe(3);
    expect(svc.snapshot.rewards).toHaveLength(3);
    expect(pointsBalance(svc.snapshot.rewards)).toBe(100);
    const again = await reopen();
    await again.allocate({ toEnvelopeId: goal.envelopeId, amount: 1 });
    expect(again.snapshot.rewards).toHaveLength(3);
    expect(pointsBalance(again.snapshot.rewards)).toBe(100);
  });

  it('誤記更正後其實沒達成的舊點數照規則收回，之後真的存到也不再發', async () => {
    const { svc, goal } = await restored();
    const first = svc.snapshot.transactions.find((t) => t.memo === '第一階段' && !t.deletedAt)!;
    await svc.deleteTransaction(first.id);
    expect(pointsBalance(svc.snapshot.rewards)).toBe(0);
    await svc.allocate({ toEnvelopeId: goal.envelopeId, amount: 1_000 });
    expect(pointsBalance(svc.snapshot.rewards)).toBe(0);
    expect(svc.snapshot.rewards.filter((r) => r.amount > 0)).toHaveLength(2); // 只有歷史授予
  });

  it('沒有誤記時，提領或刪除無關交易不會動到舊點數', async () => {
    const { svc, goal } = await restored();
    await svc.allocate({ fromEnvelopeId: goal.envelopeId, amount: 1_000 });
    const typo = await svc.allocate({ toEnvelopeId: goal.envelopeId, amount: 10 });
    await svc.deleteTransaction(typo.id);
    expect(pointsBalance(svc.snapshot.rewards)).toBe(100);
  });
});
