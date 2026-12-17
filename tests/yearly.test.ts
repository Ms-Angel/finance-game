/**
 * 年費：準備方式（到期當月再安排／分月預留／每週預留）、續訂提醒、扣款後決定明年。
 * Wind 12/17 指定的兩個驗收情境，所有金額皆為虛構測試資料。
 */
import 'fake-indexeddb/auto';
// 17b90b6 舊程式產生的虛構備份（檔名避開 .gitignore 的真實備份規則；內容全是測試資料）
import oldBackup from './fixtures/old_yearly/fictional_export_17b90b6.json';
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { inspectBackup } from '../src/core/backup';
import { activeTransactions, computeBalances } from '../src/core/ledger';
import { rulePreview } from '../src/core/plan';
import { budgetLines, periodFor } from '../src/core/week';
import { reserveStatus, yearlyTodos } from '../src/core/yearly';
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

async function setup(date = '2026-12-17') {
  const clock = clockAt(date);
  const repo = new MemoryRepository();
  const svc = new LedgerService(repo, clock);
  await svc.init();
  const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 50_000 });
  const food = await svc.addEnvelope({ name: '餐費' });
  await svc.allocate({ toEnvelopeId: food.id, amount: 3_000 });
  await svc.setBudget({ envelopeId: food.id, mode: 'daily', amount: 300 });
  const reopen = async (d: string) => {
    clock.set(d);
    const next = new LedgerService(repo, clock);
    await next.init();
    return next;
  };
  return { svc, repo, bank, food, reopen };
}

const money = (svc: LedgerService, id: string) => computeBalances(svc.snapshot).envelope.get(id) ?? 0;
const expensesOf = (svc: LedgerService, id: string) =>
  activeTransactions(svc.snapshot.transactions).filter((t) => t.kind === 'expense' && t.postings.some((p) => p.envelopeId === id));
const st = (svc: LedgerService, id: string) => reserveStatus(svc.snapshot, id, svc.today());

describe('情境一：翻轉天下 $365，到期當月再安排，12/20 提醒、1/1 扣款', () => {
  async function flip() {
    const s = await setup();
    const mag = await s.svc.addEnvelope({ name: '翻轉天下' });
    await s.svc.setBudget({ envelopeId: mag.id, mode: 'yearly', amount: 365, chargeDate: '2027-01-01', reserve: 'due', remindOn: '2026-12-20' });
    return { ...s, mag };
  }

  it('設定畫面說明；平常月份沒有預留、不算日常預算', async () => {
    const { svc, mag } = await flip();
    const rule = svc.snapshot.budgetRules.at(-1)!;
    expect(rule).toMatchObject({ reserve: 'due', remindOn: '2026-12-20', chargeDate: '2027-01-01' });
    expect(rulePreview(rule, '2026-12-17')).toBe('平常月份不用撥錢，2027/1/1 扣款，2027 年 1 月再安排 365 元・實際繳費後才記支出・12/20 提醒你決定要不要續訂');
    const s0 = st(svc, mag.id)!;
    expect([s0.pending, s0.inChargeMonth, s0.reminding, s0.chargeDue]).toEqual([0, false, false, false]);
    expect(money(svc, mag.id)).toBe(0);
    expect(budgetLines(svc.snapshot, periodFor(svc.snapshot.weekConfigs, svc.today())).map((l) => l.envelope.name)).toEqual(['餐費']);
    expect(yearlyTodos(svc.snapshot, svc.today())).toEqual([]);
    await expect(svc.reserveYearly(mag.id)).rejects.toThrow('目前不需要再預留');
  });

  it('12/20 提醒；錯過當天、12/28 才開 App 仍看得到；按「繼續訂閱」後不再提醒', async () => {
    const { mag, reopen } = await flip();
    expect(st(await reopen('2026-12-19'), mag.id)!.reminding).toBe(false);
    expect(st(await reopen('2026-12-20'), mag.id)!.reminding).toBe(true);
    const late = await reopen('2026-12-28');
    expect(yearlyTodos(late.snapshot, late.today()).map((x) => x.envelope.name)).toEqual(['翻轉天下']);
    await late.confirmYearly(mag.id, '2027-01-01');
    const again = await reopen('2026-12-30');
    expect(st(again, mag.id)!.reminding).toBe(false);
    expect(yearlyTodos(again.snapshot, again.today())).toEqual([]);
  });

  it('1 月預算看得到「翻轉天下年費 $365，待安排」；繳費才記一筆支出，重送不重複', async () => {
    const { mag, bank, reopen } = await flip();
    const jan = await reopen('2027-01-01');
    let s = st(jan, mag.id)!;
    expect([s.inChargeMonth, s.pending, s.chargeDue]).toEqual([true, 365, true]);
    await jan.reserveYearly(mag.id);
    expect(money(jan, mag.id)).toBe(365);
    expect(st(jan, mag.id)!.pending).toBe(0);
    await jan.payYearly({ opId: 'pay-mag', envelopeId: mag.id, charge: '2027-01-01', accountId: bank.id, amount: 365 });
    await jan.payYearly({ opId: 'pay-mag', envelopeId: mag.id, charge: '2027-01-01', accountId: bank.id, amount: 365 }); // 重送
    await expect(jan.payYearly({ opId: 'pay-other', envelopeId: mag.id, charge: '2027-01-01', accountId: bank.id, amount: 365 })).rejects.toThrow('已經記過');
    expect(expensesOf(jan, mag.id)).toHaveLength(1);
    expect(money(jan, mag.id)).toBe(0);
    s = st(jan, mag.id)!;
    expect(s.decide?.charge).toBe('2027-01-01');
  });

  it('在平台取消訂閱：12/20 選「不續訂」，結束這次待辦，不產生支出', async () => {
    const { mag, reopen } = await flip();
    const d = await reopen('2026-12-20');
    await d.endYearly({ envelopeId: mag.id, charge: '2027-01-01', returnReserved: true });
    expect(st(d, mag.id)).toBeUndefined();
    const jan = await reopen('2027-01-05');
    expect(st(jan, mag.id)).toBeUndefined();
    expect(yearlyTodos(jan.snapshot, jan.today())).toEqual([]);
    expect(expensesOf(jan, mag.id)).toHaveLength(0);
  });

  it('扣款日已過還沒記：不會悄悄跳到下一年，留在待確認直到記下或結束', async () => {
    const { mag, reopen } = await flip();
    const feb = await reopen('2027-02-20');
    const s = st(feb, mag.id)!;
    expect([s.charge, s.chargeDue]).toEqual(['2027-01-01', true]);
    await feb.endYearly({ envelopeId: mag.id, charge: '2027-01-01', returnReserved: true });
    expect(expensesOf(feb, mag.id)).toHaveLength(0);
  });
});

describe('情境二：App 年費 $6,000，今年一次付清，繳完保留到明年改分月預留', () => {
  async function app() {
    const s = await setup();
    const fee = await s.svc.addEnvelope({ name: 'App 年費' });
    await s.svc.setBudget({ envelopeId: fee.id, mode: 'yearly', amount: 6_000, chargeDate: '2026-12-17', reserve: 'due' });
    return { ...s, fee };
  }

  it('記下扣款：不足從待安排補，今年只有一筆支出；關掉畫面重開仍要決定，不會重複記', async () => {
    const { svc, bank, fee, reopen } = await app();
    const before = computeBalances(svc.snapshot).unassigned;
    await svc.payYearly({ opId: 'pay-app', envelopeId: fee.id, charge: '2026-12-17', accountId: bank.id, amount: 6_000 });
    expect(expensesOf(svc, fee.id)).toHaveLength(1);
    expect(money(svc, fee.id)).toBe(0);
    expect(computeBalances(svc.snapshot).unassigned).toBe(before - 6_000);
    // 關掉畫面、稍後再開
    const later = await reopen('2026-12-18');
    expect(st(later, fee.id)!.decide?.amount).toBe(6_000);
    expect(yearlyTodos(later.snapshot, later.today()).map((x) => x.envelope.name)).toEqual(['App 年費']);
    await later.payYearly({ opId: 'pay-app', envelopeId: fee.id, charge: '2026-12-17', accountId: bank.id, amount: 6_000 });
    expect(expensesOf(later, fee.id)).toHaveLength(1);
  });

  it('保留到明年、改分月預留：明年 12 次，建議每月 $500；本月只撥 $300，之後按剩餘重算', async () => {
    const { svc, bank, fee, reopen } = await app();
    await svc.payYearly({ opId: 'pay-app', envelopeId: fee.id, charge: '2026-12-17', accountId: bank.id, amount: 6_000 });
    await svc.decideYearly({ envelopeId: fee.id, paidCharge: '2026-12-17', keep: true, chargeDate: '2027-12-17', amount: 6_000, reserve: 'monthly' });
    await expect(svc.decideYearly({ envelopeId: fee.id, paidCharge: '2026-12-17', keep: false })).rejects.toThrow('已經決定過');
    let s = st(svc, fee.id)!;
    expect([s.charge, s.decide, s.reserved, s.slots, s.per, s.pending]).toEqual(['2027-12-17', undefined, 0, 12, 500, 500]);
    expect(rulePreview(svc.snapshot.budgetRules.at(-1)!, svc.today())).toContain('還有 12 次月預算可以準備，建議每月 500 元');
    await svc.reserveYearly(fee.id, 300);
    s = st(svc, fee.id)!;
    expect([s.reserved, s.slotIn, s.per, s.pending, s.nextPer]).toEqual([300, 300, 500, 200, 519]);
    expect(expensesOf(svc, fee.id)).toHaveLength(1); // 今年只有一筆支出
    const jan = await reopen('2027-01-17');
    s = st(jan, fee.id)!;
    expect([s.slotIndex, s.reserved, s.per, s.pending]).toEqual([1, 300, 519, 519]);
    expect(yearlyTodos(jan.snapshot, jan.today())).toEqual([]);
  });

  it('修改後保留：換扣款日與提醒；明年不列入：年費結束，不再出現', async () => {
    const a = await app();
    await a.svc.payYearly({ opId: 'p1', envelopeId: a.fee.id, charge: '2026-12-17', accountId: a.bank.id, amount: 6_000 });
    await expect(
      a.svc.decideYearly({ envelopeId: a.fee.id, paidCharge: '2026-12-17', keep: true, chargeDate: '2026-12-01', amount: 6_000, reserve: 'monthly' }),
    ).rejects.toThrow('下次扣款日要在這次扣款日之後');
    await a.svc.decideYearly({ envelopeId: a.fee.id, paidCharge: '2026-12-17', keep: true, chargeDate: '2028-01-10', amount: 6_600, reserve: 'weekly', remindOn: '2027-12-31' });
    expect(st(a.svc, a.fee.id)).toMatchObject({ charge: '2028-01-10', prepare: 'weekly', remindOn: '2027-12-31' });

    const b = await app();
    await b.svc.payYearly({ opId: 'p2', envelopeId: b.fee.id, charge: '2026-12-17', accountId: b.bank.id, amount: 6_000 });
    await b.svc.decideYearly({ envelopeId: b.fee.id, paidCharge: '2026-12-17', keep: false });
    expect(st(b.svc, b.fee.id)).toBeUndefined();
    expect(expensesOf(b.svc, b.fee.id)).toHaveLength(1);
  });
});

describe('既有預留方式', () => {
  it('每週預留仍可使用：5,200 一年 52 次，建議每週 $100', async () => {
    const { svc } = await setup('2026-12-02');
    const gift = await svc.addEnvelope({ name: '紅包' });
    await svc.setBudget({ envelopeId: gift.id, mode: 'weekly', amount: 0 });
    await svc.setBudget({ envelopeId: gift.id, mode: 'yearly', amount: 5_200, chargeDate: '2027-12-02', reserve: 'weekly' });
    const s = st(svc, gift.id)!;
    expect([s.slots, s.per, s.pending]).toEqual([52, 100, 100]);
    await svc.reserveYearly(gift.id);
    expect(money(svc, gift.id)).toBe(100);
  });

  it('提醒日不能晚於扣款日', async () => {
    const { svc } = await setup();
    const x = await svc.addEnvelope({ name: '雲端空間' });
    await expect(
      svc.setBudget({ envelopeId: x.id, mode: 'yearly', amount: 990, chargeDate: '2027-03-01', reserve: 'due', remindOn: '2027-03-02' }),
    ).rejects.toThrow('提醒日要在扣款日當天或之前');
  });
});

describe('舊備份（17b90b6 匯出）還原', () => {
  it('原有年費設定（每月、每週預留）照常還原與計算', async () => {
    const text = JSON.stringify(oldBackup);
    const dbName = `yearly-old-${crypto.randomUUID()}`;
    const dst = new LedgerService(new DexieRepository(dbName), clockAt('2026-12-17'));
    await dst.init();
    const check = await inspectBackup(text, dst.snapshot, dst.profileSnapshot);
    if (!check.ok) throw new Error(check.errors.join());
    const report = await dst.restore(check.backup);
    expect(report.ok).toBe(true);
    const re = new LedgerService(new DexieRepository(dbName), clockAt('2026-12-17'));
    await re.init();
    const [ai, red] = re.snapshot.envelopes.filter((e) => e.name === 'AI 訂閱' || e.name === '過年紅包');
    const a = reserveStatus(re.snapshot, ai.id, re.today())!;
    expect([a.prepare, a.reserved, a.slots, a.per, a.pending, a.remindOn, a.reminding]).toEqual(['monthly', 500, 12, 500, 0, undefined, false]);
    const r = reserveStatus(re.snapshot, red.id, re.today())!;
    // 舊版這週撥了 101（5,200÷51 次取整）；新版建議改無條件進位 102，這週只差 1 元
    expect([r.prepare, r.reserved, r.per, r.pending]).toEqual(['weekly', 101, 102, 1]);
    expect(yearlyTodos(re.snapshot, re.today())).toEqual([]);
  });
});
