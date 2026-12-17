/**
 * V0.4 繳卡費日期與金流（使用者 12/16 指定案例），以及昨日剩餘、月繳與年度預留。所有金額皆為虛構測試資料。
 * 卡片每月 5 號結帳、20 號繳款；12/10 電話費 1,399 在 12/5 結帳後，所以 12/16 本期待繳 0、未出帳 1,399。
 */
import { describe, expect, it } from 'vitest';
import { LedgerService } from '../src/app/ledgerService';
import { cardStatus, payableOn } from '../src/core/card';
import { computeBalances } from '../src/core/ledger';
import { billStatus, dayStatus, reserveStatus, rulePreview } from '../src/core/plan';
import { budgetLines, periodFor } from '../src/core/week';
import { eligibilityByWeek, totalEligible } from '../src/core/surplus';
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

async function setup(date = '2026-12-16') {
  const clock = clockAt(date);
  const repo = new MemoryRepository();
  const svc = new LedgerService(repo, clock);
  await svc.init();
  const bank = await svc.addAccount({ name: '銀行', kind: 'bank', openingBalance: 50_000 });
  const card = await svc.addAccount({ name: '信用卡', kind: 'credit_card' });
  await svc.setCardDays(card.id, 5, 20);
  const phone = await svc.addEnvelope({ name: '手機費' });
  const food = await svc.addEnvelope({ name: '餐費' });
  const red = await svc.addEnvelope({ name: '過年紅包' });
  const pc = await svc.addEnvelope({ name: 'AI 電腦', kind: 'goal' });
  await svc.allocate({ toEnvelopeId: phone.id, amount: 1_399 });
  await svc.allocate({ toEnvelopeId: food.id, amount: 3_000 });
  await svc.expense({ accountId: card.id, envelopeId: phone.id, amount: 1_399, date: '2026-12-10', memo: '電話費' });
  const reopen = async (d: string) => {
    clock.set(d);
    const next = new LedgerService(repo, clock);
    await next.init();
    return next;
  };
  return { svc, bank, card, phone, food, red, pc, reopen };
}

const bal = (svc: LedgerService) => computeBalances(svc.snapshot);

describe('繳卡費：依日期計算可繳額，區分本期繳款與提前還款', () => {
  it('12/16 本期待繳 0、未出帳 1,399：只能提前還款，銀行與卡債前後差額一致', async () => {
    const { svc, bank, card } = await setup();
    expect(cardStatus(svc.snapshot, card.id, '2026-12-16')).toMatchObject({ billedDue: 0, newCharges: 1_399, debt: 1_399, payable: 1_399 });
    expect(payableOn(svc.snapshot, card.id, '2026-12-16')).toEqual({ billed: 0, early: 1_399, total: 1_399 });
    const tx = await svc.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 1_399 });
    expect(tx.memo).toBe('提前還款');
    expect([bal(svc).account.get(bank.id), 0 - (bal(svc).account.get(card.id) ?? 0)]).toEqual([50_000 - 1_399, 0]);
  });

  it('12/16 還清後，12/17 刷 300：不能算進 12/16 的可繳額，12/17 才能繳', async () => {
    const { svc, bank, card, food, reopen } = await setup();
    await svc.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 1_399 });
    const d17 = await reopen('2026-12-17');
    await d17.expense({ accountId: card.id, envelopeId: food.id, amount: 300, memo: '晚餐' });
    expect(payableOn(d17.snapshot, card.id, '2026-12-16').total).toBe(0);
    expect(cardStatus(d17.snapshot, card.id, '2026-12-16')).toMatchObject({ debt: 0, newCharges: 0 });
    expect(cardStatus(d17.snapshot, card.id, '2026-12-17')).toMatchObject({ debt: 300, newCharges: 300, billedDue: 0 });
    await expect(
      d17.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 300, date: '2026-12-16' }),
    ).rejects.toThrow('12/16 這張卡最多可繳 0 元；之後才刷的卡不能算進這天');
    const tx = await d17.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 300 });
    expect([tx.date, tx.memo]).toEqual(['2026-12-17', '提前還款']);
  });

  it('沒在 12/16 繳、12/17 補記 12/16 的繳款：最多 1,399，不含 12/17 的 300', async () => {
    const { svc, bank, card, food, reopen } = await setup();
    const d17 = await reopen('2026-12-17');
    await d17.expense({ accountId: card.id, envelopeId: food.id, amount: 300 });
    expect(payableOn(d17.snapshot, card.id, '2026-12-16').total).toBe(1_399);
    await expect(
      d17.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 1_699, date: '2026-12-16' }),
    ).rejects.toThrow('最多可繳 1399 元');
    await d17.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 1_399, date: '2026-12-16' });
    expect(cardStatus(d17.snapshot, card.id, '2026-12-17')).toMatchObject({ debt: 300, newCharges: 300 });
    void svc;
  });

  it('1/5 結帳後 1,399 變成本期待繳；多繳的部分標成提前還款', async () => {
    const { bank, card, food, reopen } = await setup();
    const jan = await reopen('2027-01-08');
    await jan.expense({ accountId: card.id, envelopeId: food.id, amount: 200, date: '2027-01-07' });
    expect(payableOn(jan.snapshot, card.id, '2027-01-08')).toEqual({ billed: 1_399, early: 200, total: 1_599 });
    const a = await jan.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 1_399 });
    expect(a.memo).toBe('本期繳款');
    const b = await jan.payCard({ fromAccountId: bank.id, cardAccountId: card.id, amount: 200 });
    expect(b.memo).toBe('提前還款');
    expect(cardStatus(jan.snapshot, card.id, '2027-01-08').debt).toBe(0);
  });
});

describe('昨日剩餘可安排：沿用每日存入的獎勵資格規則', () => {
  it('12/16 餐費 300 只花 120，12/17 可把昨天剩的 180 存進撲滿；獎勵資格算在存入日所在的週', async () => {
    const { svc, bank, food, pc, reopen } = await setup();
    await svc.setBudget({ envelopeId: food.id, mode: 'daily', amount: 300 });
    await svc.expense({ accountId: bank.id, envelopeId: food.id, amount: 120 });
    const d17 = await reopen('2026-12-17');
    const y = dayStatus(d17.snapshot, food.id, '2026-12-16')!;
    expect([y.left, y.arrangeable]).toEqual([180, 180]);
    const [tx] = await d17.arrangeDay({ opId: 'y1', envelopeId: food.id, date: '2026-12-16', deposits: [{ toEnvelopeId: pc.id, amount: 180 }], moves: [] });
    expect([tx.date, tx.memo]).toEqual(['2026-12-16', '12/16 餐費結餘存入']);
    expect(bal(d17).envelope.get(pc.id)).toBe(180);
    expect(totalEligible(d17.snapshot)).toBe(180);
    expect(dayStatus(d17.snapshot, food.id, '2026-12-16')!.arrangeable).toBe(0);
    // 今天的額度不受影響
    expect(dayStatus(d17.snapshot, food.id, '2026-12-17')!.budget).toBe(300);
    await expect(
      d17.arrangeDay({ opId: 'f', envelopeId: food.id, date: '2026-12-18', deposits: [{ toEnvelopeId: pc.id, amount: 1 }], moves: [] }),
    ).rejects.toThrow('還沒到的日子');
    // 週一結算 12/14–12/20：資格 180 只算一次
    const mon = await reopen('2026-12-21');
    await mon.settle({ start: '2026-12-14', end: '2026-12-20', days: 7, transition: false });
    expect(eligibilityByWeek(mon.snapshot)[0].deposited).toBe(180);
    expect(totalEligible(mon.snapshot)).toBe(180);
  });
});

describe('今天才設定預算', () => {
  it('昨天沒有真正的預算：不顯示可安排，也不能存入撲滿換資格', async () => {
    const { svc, food, pc } = await setup();
    await svc.setBudget({ envelopeId: food.id, mode: 'daily', amount: 300 });
    const y = dayStatus(svc.snapshot, food.id, '2026-12-15')!;
    expect([y.left, y.arrangeable, y.beforeSetup]).toEqual([300, 0, true]);
    await expect(
      svc.arrangeDay({ opId: 'b', envelopeId: food.id, date: '2026-12-15', deposits: [{ toEnvelopeId: pc.id, amount: 300 }], moves: [] }),
    ).rejects.toThrow('這天還沒有設定預算');
    expect(totalEligible(svc.snapshot)).toBe(0);
  });
});

describe('月繳手機費與年度紅包', () => {
  it('手機費每月 1,399、5 號起算；過年紅包 12,000 在 2/6，12/16 才開始只剩 2 次預留', async () => {
    const { svc, phone, red } = await setup();
    await svc.setBudget({ envelopeId: phone.id, mode: 'monthly', amount: 1_399, anchorDay: 5 });
    expect(rulePreview(svc.snapshot.budgetRules.at(-1)!, '2026-12-16')).toBe('本期 12/5–1/4 共 31 天，每日參考 45～46 元');
    // 改成帳單一次扣：不平均到每天、不算進每週可用；本期 12/10 已扣 1,399
    await svc.setBudget({ envelopeId: phone.id, mode: 'monthly', amount: 1_399, anchorDay: 5, billing: 'bill' });
    expect(rulePreview(svc.snapshot.budgetRules.at(-1)!, '2026-12-16')).toBe('本期 12/5–1/4 扣一次 1,399 元・不平均到每天，也不算進每週可用');
    expect(budgetLines(svc.snapshot, periodFor(svc.snapshot.weekConfigs, '2026-12-16')).map((l) => l.envelope.name)).not.toContain('手機費');
    expect(billStatus(svc.snapshot, phone.id, '2026-12-16')).toMatchObject({ start: '2026-12-05', end: '2027-01-04', spent: 1_399, pending: 0 });
    // 下一期 1/5 起還沒扣、分帳沒錢：要預留 1,399
    expect(billStatus(svc.snapshot, phone.id, '2027-01-06')).toMatchObject({ spent: 0, pending: 1_399 });
    await svc.setBudget({ envelopeId: red.id, mode: 'yearly', amount: 12_000, chargeDate: '2027-02-06', reserve: 'monthly' });
    expect(rulePreview(svc.snapshot.budgetRules.at(-1)!, '2026-12-16')).toBe(
      '還有 2 次月預算可以準備，建議每月 6,000 元，扣款日 2027/2/6 前存滿 12,000 元・實際繳費後才記支出',
    );
    const st = reserveStatus(svc.snapshot, red.id, svc.today())!;
    expect([st.per, st.due, st.pending]).toEqual([6_000, 6_000, 6_000]);
  });
});
