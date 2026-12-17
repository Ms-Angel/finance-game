/**
 * 七項新手任務（Wind 12/16 需求）：建立角色、建立帳戶、分配用途、查看可用金額、記第一筆消費、建立撲滿、準備專款。
 * 完成與否盡量從帳本與角色存檔推算（例如已記過早餐，「記我的第一筆」就算完成），
 * 只有「查看可用金額」需要使用者按過才記成完成。跳過、稍後只記在角色存檔，不動帳本。
 */
import { activeTransactions } from '../core/ledger';
import type { LedgerData } from '../core/types';
import { TUTORIAL_TASK_IDS, type GameProfile, type TutorialTaskId, type TutorialTaskMark } from './types';

export interface TutorialTaskDef {
  id: TutorialTaskId;
  title: string;
  /** 一句話說明這一步在做什麼 */
  desc: string;
  /** 前往按鈕文字 */
  go: string;
}

export const TUTORIAL_TASKS: TutorialTaskDef[] = [
  { id: 'character', title: '建立角色', desc: '取暱稱、選外觀，角色會在小屋陪你記帳。之後可以到小屋的「衣櫃」換裝。', go: '去小屋看看' },
  { id: 'account', title: '建立帳戶', desc: '把錢包、銀行帳戶或信用卡加進來，填目前的餘額。', go: '建立帳戶' },
  { id: 'allocate', title: '分配用途', desc: '到「用途與預算」幫餐費等日常用途設定預算，錢就知道要花在哪裡。', go: '去分配用途' },
  {
    id: 'available',
    title: '查看可用金額',
    desc: '首頁的「本週還可用」和「今天還有」才是還能花的錢；銀行餘額裡可能還包含已留作卡費和待安排的錢。',
    go: '我看懂了，去首頁看',
  },
  { id: 'first', title: '記我的第一筆', desc: '記下一筆真實的支出，例如今天的早餐。', go: '記我的第一筆' },
  { id: 'piggy', title: '建立撲滿', desc: '到「撲滿」建立一個撲滿或儲蓄目標，把每週省下的錢存進去。', go: '去建立撲滿' },
  {
    // 第七項先用年費流程練習（Wind 12/18）。將來的專款教學用新代號，依專款資料判定，不沿用這一項的紀錄。
    id: 'yearly',
    title: '設定一筆年費預算',
    desc: '選一筆年費，填好金額和扣款日，再決定要提前預留，或到期當月再安排。',
    go: '去設定年費預算',
  },
];

export type TutorialTaskState = 'done' | 'todo' | 'later' | 'skipped';

/** 從帳本與存檔推算的完成狀態（不看使用者標記）。 */
export function derivedDone(data: LedgerData, profile: GameProfile | null | undefined): Record<TutorialTaskId, boolean> {
  const txs = activeTransactions(data.transactions);
  const envs = data.envelopes.filter((e) => !e.archivedAt);
  const spending = new Set(envs.filter((e) => e.kind === 'spending').map((e) => e.id));
  const allocated =
    txs.some((t) => t.kind === 'allocate' && t.postings.some((p) => p.envelopeId && spending.has(p.envelopeId) && p.amount > 0)) ||
    data.budgetRules.some((r) => spending.has(r.envelopeId) && r.amount > 0);
  return {
    character: !!profile?.onboardingDone,
    account: data.accounts.some((a) => !a.archivedAt),
    allocate: allocated,
    available: false,
    first: txs.some((t) => t.kind === 'expense' || t.kind === 'installment_purchase'),
    piggy: envs.some((e) => e.kind === 'piggy' || e.kind === 'goal'),
    // 任何準備方式（分月預留、每週預留、到期當月再安排）都算完成
    yearly: data.budgetRules.some((r) => r.mode === 'yearly' && r.amount > 0 && spending.has(r.envelopeId)),
  };
}

export interface TutorialTaskStatus extends TutorialTaskDef {
  state: TutorialTaskState;
}

export function tutorialStatus(data: LedgerData, profile: GameProfile | null | undefined): TutorialTaskStatus[] {
  const done = derivedDone(data, profile);
  const marks: Partial<Record<TutorialTaskId, TutorialTaskMark>> = profile?.tutorial?.tasks ?? {};
  return TUTORIAL_TASKS.map((t) => {
    const m = marks[t.id];
    const state: TutorialTaskState = done[t.id] || m === 'done' ? 'done' : m === 'skipped' ? 'skipped' : m === 'later' ? 'later' : 'todo';
    return { ...t, state };
  });
}

/** 下一步：先找還沒做的，再找按過「稍後」的。 */
export function nextTask(list: TutorialTaskStatus[]): TutorialTaskStatus | undefined {
  return list.find((t) => t.state === 'todo') ?? list.find((t) => t.state === 'later');
}

/** 首頁要不要顯示任務卡：選過開始方式（記自己的或試過範例）或從設定放回首頁，且沒有跳過清單、還有沒處理的任務。 */
export function showTutorialCard(profile: GameProfile | null | undefined, list: TutorialTaskStatus[]): boolean {
  const tut = profile?.tutorial;
  if (!tut || tut.list === 'skipped') return false;
  if (!(tut.intro === 'mine' || tut.intro === 'practice' || tut.list === 'shown')) return false;
  return !!nextTask(list);
}

export { TUTORIAL_TASK_IDS };
