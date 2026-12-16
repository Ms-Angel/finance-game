import { companionSummary } from '../game/companion';
import { isLivePlan, unbilledOf } from './card';
import { pointsBalance } from './goals';
import { activeTransactions, computeBalances, isCashLike } from './ledger';
import { totalEligible } from './surplus';
import type { LedgerData } from './types';
import type { GameProfile } from '../game/types';
import { summarizeProfile } from '../game/profile';

/**
 * 還原後核對：把「備份檔裡的帳本」和「寫入本機後重新讀出來的帳本」各整理成一張白話清單，逐項比對。
 * 只讀不寫；數字都由交易即時計算，和畫面上看到的一致。
 */

export type FactGroup = '帳戶餘額' | '用途與撲滿' | '卡費與分期' | '紀錄筆數' | '角色與積分';
export const FACT_GROUPS: FactGroup[] = ['帳戶餘額', '用途與撲滿', '卡費與分期', '紀錄筆數', '角色與積分'];

export interface Fact {
  /** 比對用的固定鍵（用 ID，不用名稱，名稱相同也分得開） */
  key: string;
  group: FactGroup;
  label: string;
  value: string;
}

const money = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US')}`;

export function restoreFacts(data: LedgerData, profile: GameProfile | null): Fact[] {
  const out: Fact[] = [];
  const add = (group: FactGroup, key: string, label: string, value: string) => out.push({ group, key, label, value });
  const bal = computeBalances(data);
  const live = (a: { archivedAt?: string }) => !a.archivedAt;

  for (const a of data.accounts.filter(live)) {
    const v = bal.account.get(a.id) ?? 0;
    // 「現金」帳戶不寫成「現金現金餘額」
    const word = a.kind === 'cash' ? '現金餘額' : '銀行餘額';
    if (isCashLike(a)) add('帳戶餘額', `acc:${a.id}`, a.name.endsWith(word.slice(0, 2)) ? `${a.name}餘額` : `${a.name}${word}`, money(v));
  }
  add('帳戶餘額', 'cashTotal', '現金與銀行合計', money(bal.cashTotal));
  add('帳戶餘額', 'unassigned', '待安排合計', money(bal.unassigned));

  for (const e of data.envelopes.filter(live)) {
    if (e.kind === 'card_reserve') continue;
    const word = e.kind === 'goal' || e.kind === 'piggy' ? '已存' : '剩';
    add('用途與撲滿', `env:${e.id}`, `${e.name}${word}`, money(bal.envelope.get(e.id) ?? 0));
  }

  for (const c of data.accounts.filter((a) => live(a) && a.kind === 'credit_card')) {
    const reserve = data.envelopes.find((e) => e.kind === 'card_reserve' && e.cardAccountId === c.id);
    const plans = data.installments.filter((p) => p.cardAccountId === c.id && isLivePlan(data, p) && unbilledOf(p) > 0);
    add('卡費與分期', `debt:${c.id}`, `${c.name}目前卡債`, money(-(bal.account.get(c.id) ?? 0)));
    add('卡費與分期', `held:${c.id}`, `已留作${c.name.endsWith('卡') ? c.name : `${c.name}卡`}費`, money(reserve ? (bal.envelope.get(reserve.id) ?? 0) : 0));
    add('卡費與分期', `inst:${c.id}`, `${c.name}未入帳分期`, `${plans.length} 筆・${money(plans.reduce((s, p) => s + unbilledOf(p), 0))}`);
  }

  add('紀錄筆數', 'tx', '記帳紀錄', `${activeTransactions(data.transactions).length.toLocaleString('en-US')} 筆`);
  add('紀錄筆數', 'settlements', '週結算', `${data.settlements.length} 週`);
  add('紀錄筆數', 'goals', '儲蓄目標', `${data.goals.length} 個`);

  if (profile) {
    const s = summarizeProfile(profile);
    add('角色與積分', 'nickname', '角色暱稱', s.nickname || '（未取暱稱）');
    add('角色與積分', 'look', '角色外觀', `${s.hair}・${s.skin}`);
    add('角色與積分', 'owned', '收藏', `${s.owned} 件`);
    add('角色與積分', 'companion', '角色陪伴', companionSummary(profile));
  } else add('角色與積分', 'nickname', '角色', '尚未建立');
  add('角色與積分', 'points', '積分', `${pointsBalance(data.rewards).toLocaleString('en-US')} 點`);
  add('角色與積分', 'eligible', '合資格存入累計', money(totalEligible(data)));
  return out;
}

export interface FactDiff {
  group: FactGroup;
  label: string;
  expected: string;
  actual: string;
}

export interface RestoreReport {
  ok: boolean;
  groups: { group: FactGroup; count: number; diffs: FactDiff[] }[];
  /** 本機讀出的清單（給畫面列出實際數字） */
  facts: Fact[];
}

export function compareFacts(expected: Fact[], actual: Fact[]): RestoreReport {
  const got = new Map(actual.map((f) => [f.key, f]));
  const want = new Map(expected.map((f) => [f.key, f]));
  const groups = FACT_GROUPS.map((group) => {
    const diffs: FactDiff[] = [];
    const keys = new Set([...expected, ...actual].filter((f) => f.group === group).map((f) => f.key));
    for (const k of keys) {
      const e = want.get(k);
      const a = got.get(k);
      if (e?.value !== a?.value) diffs.push({ group, label: (e ?? a)!.label, expected: e?.value ?? '（備份沒有）', actual: a?.value ?? '（本機沒有）' });
    }
    return { group, count: keys.size, diffs };
  }).filter((g) => g.count > 0);
  return { ok: groups.every((g) => g.diffs.length === 0), groups, facts: actual };
}
