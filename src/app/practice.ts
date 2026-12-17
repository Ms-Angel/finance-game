/**
 * 新手引導「用範例試一次」：獨立的範例帳本（另一個 IndexedDB 資料庫），不進備份、不碰自己的帳本。
 * 情境＝增補（二）A1：生活銀行 50,000、今天餐費預算 300、刷玉山卡 250 買午餐。
 * 結果全部用正式的財務核心計算：今天餐費剩 50、已留作玉山卡費 250、生活銀行餘額仍為 50,000。
 */
import { computeBalances } from '../core/ledger';
import { dayStatus } from '../core/plan';
import type { LedgerData } from '../core/types';
import type { LedgerService } from './ledgerService';

export const PRACTICE_DB = 'finance-game-practice';

export const PRACTICE = { bank: '生活', card: '玉山卡', food: '餐費', opening: 50_000, daily: 300, lunch: 250 } as const;

export interface PracticeIds {
  bankId: string;
  cardId: string;
  foodId: string;
}

/** 建立範例帳本的起始狀態（還沒記午餐）。 */
export async function seedPractice(svc: LedgerService): Promise<PracticeIds> {
  const bank = await svc.addAccount({ name: PRACTICE.bank, kind: 'bank', openingBalance: PRACTICE.opening });
  const card = await svc.addAccount({ name: PRACTICE.card, kind: 'credit_card' });
  await svc.setCardPayFrom(card.id, bank.id);
  const food = await svc.addEnvelope({ name: PRACTICE.food });
  await svc.allocate({ toEnvelopeId: food.id, amount: PRACTICE.daily * 7, accountId: bank.id, memo: '範例：本週餐費' });
  await svc.setBudget({ envelopeId: food.id, mode: 'daily', amount: PRACTICE.daily });
  return { bankId: bank.id, cardId: card.id, foodId: food.id };
}

/** 範例要記的那一筆是否填對（金額 250、玉山卡、餐費）。 */
export function practiceEntryOk(p: { amount: number; accountId: string; envelopeId: string }, ids: PracticeIds) {
  return p.amount === PRACTICE.lunch && p.accountId === ids.cardId && p.envelopeId === ids.foodId;
}

export interface PracticeView {
  foodBudget: number;
  foodLeft: number;
  cardHeld: number;
  bankBalance: number;
}

export function practiceView(data: LedgerData, ids: PracticeIds, today: string): PracticeView {
  const bal = computeBalances(data);
  const reserve = data.envelopes.find((e) => e.kind === 'card_reserve' && e.cardAccountId === ids.cardId);
  const day = dayStatus(data, ids.foodId, today);
  return {
    foodBudget: day?.budget ?? 0,
    foodLeft: day?.left ?? 0,
    cardHeld: reserve ? (bal.envelope.get(reserve.id) ?? 0) : 0,
    bankBalance: bal.account.get(ids.bankId) ?? 0,
  };
}
