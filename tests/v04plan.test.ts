/**
 * V0.4 預算擴充驗收（使用者 12/16 指定案例）：
 * 每日／每月（發薪日起算）預算、年費預留、當天調整、每日結餘安排，與週結算共用紀錄。所有金額皆為虛構測試資料。
 */
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { computeBalances } from '../src/core/ledger';
import { dayStatus, monthCycle, planAdjust, planArrange, reserveStatus, ruleDayAmount, rulePreview } from '../src/core/plan';
import { depositable, eligibilityByWeek, totalEligible, weekSurplus } from '../src/core/surplus';
import { budgetLines, dailySummary, periodFor, remainingFor } from '../src/core/week';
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

/** 12/16（三）：週一起算，本週 12/14–12/20。 */
async function setup(date = '2026-12-16') {
  const clock = clockAt(date);
  const repo = new MemoryRepository();
  const svc = new LedgerService(repo, clock);
  await svc.init();
  const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 50_000 });
  const food = await svc.addEnvelope({ name: '餐費' });
  const bus = await svc.addEnvelope({ name: '交通' });
  const ai = await svc.addEnvelope({ name: 'AI 訂閱' });
  const pc = await svc.addEnvelope({ name: 'AI 電腦', kind: 'goal' });
  await svc.allocate({ toEnvelopeId: food.id, amount: 3_000 });
  await svc.allocate({ toEnvelopeId: bus.id, amount: 1_000 });
  await svc.setBudget({ envelopeId: food.id, mode: 'daily', amount: 300 });
  await svc.setBudget({ envelopeId: bus.id, mode: 'weekly', amount: 700 });
  const reopen = async (d: string) => {
    clock.set(d);
    const next = new LedgerService(repo, clock);
    await next.init();
    return next;
  };
  return { svc, clock, repo, bank, food, bus, ai, pc, reopen };
}

const money = (svc: LedgerService, id: string) => computeBalances(svc.snapshot).envelope.get(id) ?? 0;
const week = (svc: LedgerService) => periodFor(svc.snapshot.weekConfigs, svc.today());
const line = (svc: LedgerService, id: string) => budgetLines(svc.snapshot, week(svc)).find((l) => l.envelope.id === id)!;

describe('多週期預算', () => {
  it('餐費每天固定 300：12 月 31 天總額 9,300；本週 2,100；每天 300', async () => {
    const { svc, food } = await setup();
    const rule = svc.snapshot.budgetRules.find((r) => r.envelopeId === food.id)!;
    expect(rulePreview(rule, '2026-12-16')).toBe('每天 300 元・12 月有 31 天，本月總額 9,300 元');
    expect(line(svc, food.id).budget).toBe(2_100);
    expect(dayStatus(svc.snapshot, food.id, '2026-12-16')!.budget).toBe(300);
  });

  it('餐費每月固定 9,000、5 號發薪日起算：12/5–1/4 共 31 天，每日參考 290～291，整期剛好 9,000', async () => {
    const { svc, food } = await setup();
    await svc.setBudget({ envelopeId: food.id, mode: 'monthly', amount: 9_000, anchorDay: 5 });
    const rule = svc.snapshot.budgetRules.filter((r) => r.envelopeId === food.id).pop()!;
    expect(monthCycle('2026-12-16', 5)).toEqual({ start: '2026-12-05', end: '2027-01-04', days: 31 });
    expect(monthCycle('2026-12-03', 5)).toEqual({ start: '2026-11-05', end: '2026-12-04', days: 30 });
    expect(rulePreview(rule, '2026-12-16')).toBe('本期 12/5–1/4 共 31 天，每日參考 290～291 元');
    const p = week(svc);
    let sum = 0;
    for (let i = 0; i < 31; i++) {
      const d = new Date(Date.UTC(2026, 11, 5 + i)).toISOString().slice(0, 10);
      const v = ruleDayAmount(rule, d, p);
      expect([290, 291]).toContain(v);
      sum += v;
    }
    expect(sum).toBe(9_000);
    // 本週 7 天依每日額加總，與首頁、帳務同一個計算
    const lineFood = line(svc, food.id);
    expect(lineFood.budget).toBeGreaterThanOrEqual(2_030);
    expect(lineFood.budget).toBeLessThanOrEqual(2_037);
    expect(dailySummary(svc.snapshot, p).budget).toBe(lineFood.budget + 700);
  });
});

describe('年費預留：AI 訂閱 6,000，每月預留 500', () => {
  it('預留款跨週跨月保留，不算日常預算；扣款日才記支出', async () => {
    const { svc, ai, food, reopen } = await setup();
    await svc.setBudget({ envelopeId: ai.id, mode: 'yearly', amount: 6_000, chargeDate: '2027-12-16', reserve: 'monthly' });
    let st = reserveStatus(svc.snapshot, ai.id, svc.today())!;
    expect([st.per, st.due, st.pending, st.charge]).toEqual([500, 500, 500, '2027-12-16']);
    // 不是日常預算：首頁與帳務的本週合計不含年費
    expect(budgetLines(svc.snapshot, week(svc)).map((l) => l.envelope.name)).toEqual(['餐費', '交通']);
    await svc.reserveYearly(ai.id);
    expect(money(svc, ai.id)).toBe(500);
    await expect(svc.reserveYearly(ai.id)).rejects.toThrow('目前不需要再預留');
    // 下個月：應預留 1,000，前一個月的 500 還在
    const jan = await reopen('2027-01-20');
    st = reserveStatus(jan.snapshot, ai.id, jan.today())!;
    expect([st.reserved, st.due, st.pending]).toEqual([500, 1_000, 500]);
    await jan.reserveYearly(ai.id);
    expect(money(jan, ai.id)).toBe(1_000);
    // 年費的錢不能拿來安排每日結餘：餐費的可安排額只看餐費分帳
    expect(dayStatus(jan.snapshot, food.id, jan.today())!.arrangeable).toBeLessThanOrEqual(money(jan, food.id));
    // 扣款日：存滿 6,000，提醒記扣款；記了支出後歸零，開始下一輪
    const day = await reopen('2027-12-16');
    st = reserveStatus(day.snapshot, ai.id, day.today())!;
    expect([st.chargeDue, st.due, st.pending]).toEqual([true, 6_000, 5_000]);
    await day.reserveYearly(ai.id);
    const bank = day.snapshot.accounts[0];
    await day.expense({ accountId: bank.id, envelopeId: ai.id, amount: 6_000, memo: 'AI 訂閱年費' });
    expect(money(day, ai.id)).toBe(0);
    st = reserveStatus(day.snapshot, ai.id, day.today())!;
    expect([st.chargeDue, st.charge]).toEqual([false, '2028-12-16']);
  });
});

describe('當天調整：今天聚餐，餐費 300 → 400', () => {
  it('從本週之後幾天挪：今天 400，12/17–12/20 每天少 25，本週總額不變', async () => {
    const { svc, food } = await setup();
    const plan = planAdjust(svc.snapshot, { envelopeId: food.id, date: '2026-12-16', newAmount: 400, source: { kind: 'later' } });
    expect(plan.from).toBe('多出的 100 元從「本週之後 4 天的餐費」來');
    expect(plan.impacts).toEqual(['12/16 餐費：300 → 400 元', '12/17–12/20 餐費：每天少 25 元（共 100 元）']);
    await svc.adjustDay({ opId: 'adj-1', envelopeId: food.id, newAmount: 400, source: { kind: 'later' } });
    await svc.adjustDay({ opId: 'adj-1', envelopeId: food.id, newAmount: 400, source: { kind: 'later' } }); // 重送
    expect(dayStatus(svc.snapshot, food.id, '2026-12-16')!.budget).toBe(400);
    expect(dayStatus(svc.snapshot, food.id, '2026-12-17')!.budget).toBe(275);
    expect(line(svc, food.id).budget).toBe(2_100);
  });

  it('從交通挪：交通本週預算 700 → 600，錢一起移；從未分配：本週總額 +100', async () => {
    const { svc, food, bus } = await setup();
    const plan = planAdjust(svc.snapshot, { envelopeId: food.id, date: '2026-12-16', newAmount: 400, source: { kind: 'envelope', envelopeId: bus.id } });
    expect(plan.impacts[1]).toBe('交通 本週預算：700 → 600 元，用途的錢移出 100 元');
    await svc.adjustDay({ opId: 'a', envelopeId: food.id, newAmount: 400, source: { kind: 'envelope', envelopeId: bus.id } });
    expect([line(svc, food.id).budget, line(svc, bus.id).budget, money(svc, food.id), money(svc, bus.id)]).toEqual([2_200, 600, 3_100, 900]);
    const before = dailySummary(svc.snapshot, week(svc)).budget;
    await svc.adjustDay({ opId: 'b', envelopeId: food.id, newAmount: 500, source: { kind: 'unassigned' } });
    expect(dailySummary(svc.snapshot, week(svc)).budget).toBe(before + 100);
    expect(money(svc, food.id)).toBe(3_200);
  });
});

describe('每日結餘安排：今天餐費花 200，還有 100', () => {
  it('留 30、存 50 到 AI 電腦、挪 20 給交通；週末結算不重複存、不重複發獎', async () => {
    const { svc, food, bus, pc, bank, reopen } = await setup();
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 200, memo: '午餐' });
    let st = dayStatus(svc.snapshot, food.id, svc.today())!;
    expect([st.left, st.arrangeable]).toEqual([100, 100]);
    const input = { envelopeId: food.id, deposits: [{ toEnvelopeId: pc.id, amount: 50 }], moves: [{ toEnvelopeId: bus.id, amount: 20 }] };
    expect(planArrange(svc.snapshot, { ...input, date: svc.today() }).lines).toEqual([
      '存 50 元到「AI 電腦」（累積 50 元獎勵資格）',
      '挪 20 元給交通（本週預算與用途的錢一起移）',
      '留 30 元繼續當餐費',
    ]);
    const busBudget = line(svc, bus.id).budget;
    await Promise.all([svc.arrangeDay({ opId: 'op-1', ...input }), svc.arrangeDay({ opId: 'op-1', ...input })]);
    expect(svc.snapshot.transactions.filter((t) => t.id.startsWith('op-1-'))).toHaveLength(2);
    // 撲滿立即更新、累積 50 元獎勵資格；今天餐費剩 30；交通本週預算 +20
    expect(money(svc, pc.id)).toBe(50);
    expect(totalEligible(svc.snapshot)).toBe(50);
    st = dayStatus(svc.snapshot, food.id, svc.today())!;
    expect([st.budget, st.left, st.arrangeable]).toEqual([230, 30, 30]);
    expect(line(svc, bus.id).budget).toBe(busBudget + 20);
    // 首頁與帳務同一個計算：剩餘合計＝各分帳剩餘相加
    const sum = dailySummary(svc.snapshot, week(svc));
    expect(sum.remaining).toBe(sum.lines.reduce((a, l) => a + l.remaining, 0));
    expect(remainingFor(svc.snapshot, week(svc), food.id)).toBe(line(svc, food.id).remaining);
    // 已安排的錢不能再安排
    await expect(svc.arrangeDay({ opId: 'op-2', envelopeId: food.id, deposits: [{ toEnvelopeId: pc.id, amount: 31 }], moves: [] })).rejects.toThrow(
      '最多可以安排 30 元',
    );
    // 週末結算：餐費結餘不含已存的 50、已挪的 20；交通多了 20 預算
    const next = await reopen('2026-12-21');
    const s = await next.settle(periodFor(next.snapshot.weekConfigs, '2026-12-20'));
    const food2 = s.lines.find((l) => l.envelopeId === food.id)!;
    expect([food2.budget, food2.spent]).toEqual([2_030, 200]);
    expect(weekSurplus(s)).toBe(2_030 - 200 + 720);
    expect(depositable(next.snapshot, s)).toBe(weekSurplus(s));
    // 獎勵資格：這週 50（每日存入），只算一次
    expect(eligibilityByWeek(next.snapshot)[0].deposited).toBe(50);
    expect(totalEligible(next.snapshot)).toBe(50);
    // 已結算的那天不能再安排
    await expect(next.arrangeDay({ opId: 'op-3', envelopeId: food.id, date: '2026-12-16', deposits: [{ toEnvelopeId: pc.id, amount: 1 }], moves: [] })).rejects.toThrow(
      '已結算',
    );
  });

  it('沒有安排：結餘預設留作餐費，之後仍可安排；刪除存入會還原預算、錢與資格', async () => {
    const { svc, food, pc, bank } = await setup();
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 200 });
    expect(dayStatus(svc.snapshot, food.id, svc.today())!.left).toBe(100);
    expect(line(svc, food.id).remaining).toBe(1_900);
    const [tx] = await svc.arrangeDay({ opId: 'x', envelopeId: food.id, deposits: [{ toEnvelopeId: pc.id, amount: 50 }], moves: [] });
    expect(line(svc, food.id).remaining).toBe(1_850);
    await svc.deleteTransaction(tx.id);
    expect([line(svc, food.id).remaining, money(svc, pc.id), totalEligible(svc.snapshot)]).toEqual([1_900, 0, 0]);
  });
});
