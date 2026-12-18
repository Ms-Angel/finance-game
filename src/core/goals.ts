/**
 * Week 02：儲蓄目標、階段里程碑與回調（D6，F07；R4 起階段不再發點）。
 *
 * - R4 之前：每個「目標＋階段」只發一次積分（sourceKey 防重複）；這些歷史紀錄保留。
 * - R4 之後：達成階段只亮星星（stageSegments），不新增積分事件。
 * - 判斷是否達成用「歷史最高餘額」：真正提領會讓餘額下降，但最高餘額不變，所以積分保留、
 *   再存回去也不會重複發放。
 * - 誤記刪除或修改後，若重算的最高餘額達不到門檻，表示這個階段其實沒達成過，用反向事件收回。
 *   積分餘額可暫時為負；不收回已買的東西、不懲罰角色。
 */
import { activeTransactions } from './ledger';
import { assertPositiveInt, FinanceError, isDateString } from './money';
import type { Envelope, LedgerData, RewardEvent, SavingGoal } from './types';

/**
 * 規則 R4（2026-12-18 定案）：新達成的儲蓄階段只亮星星，不再發積分。
 * 積分只來自「把預算結餘存入」（core/surplus.ts），避免把既有存款轉進目標就拿到點數、
 * 也避免同一筆結餘存入被算兩次。R4 之前已發的階段積分照舊有效、紀錄保留。
 */
export const STAGE_POINTS_ENABLED = false;

/** 把目標金額平均分成 n 階段（累計門檻）；不整除時餘數放最後一階段。 */
export function evenStages(target: number, n: number): number[] {
  assertPositiveInt(target, '目標金額');
  if (!Number.isInteger(n) || n < 1 || n > 20) throw new FinanceError('階段數要在 1–20 之間');
  const step = Math.floor(target / n);
  if (step < 1) throw new FinanceError('每階段至少 1 元');
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? target : step * (i + 1)));
}

/** 由每階段金額（例：6000×6、4000）換成累計門檻。 */
export function stagesFromSteps(steps: number[]): number[] {
  let acc = 0;
  return steps.map((s) => {
    assertPositiveInt(s, '階段金額');
    return (acc += s);
  });
}

export function makeGoal(
  envelope: Envelope,
  p: { id: string; now: string; target: number; stages: number[]; deadline?: string },
): SavingGoal {
  if (envelope.kind !== 'goal') throw new FinanceError('儲蓄目標要掛在目標用途上');
  assertPositiveInt(p.target, '目標金額');
  const s = p.stages;
  if (!s.length || s.some((v, i) => !Number.isSafeInteger(v) || v <= 0 || (i > 0 && v <= s[i - 1])))
    throw new FinanceError('階段金額要由小到大');
  if (s[s.length - 1] !== p.target) throw new FinanceError('最後一個階段要等於目標金額');
  if (p.deadline && !isDateString(p.deadline)) throw new FinanceError('截止日格式錯誤');
  const g: SavingGoal = { id: p.id, envelopeId: envelope.id, target: p.target, stages: [...s], createdAt: p.now };
  if (p.deadline) g.deadline = p.deadline;
  return g;
}

/** 依時間順序重播分帳餘額，取最高值。 */
export function peakBalance(data: Pick<LedgerData, 'transactions'>, envelopeId: string): number {
  const txs = activeTransactions(data.transactions)
    .filter((t) => t.postings.some((p) => p.envelopeId === envelopeId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  let bal = 0;
  let peak = 0;
  for (const t of txs) {
    for (const p of t.postings) if (p.envelopeId === envelopeId) bal += p.amount;
    peak = Math.max(peak, bal);
  }
  return peak;
}

export const stageKey = (goal: SavingGoal, index: number) => `goal:${goal.id}:stage:${index + 1}`;

/** 某 sourceKey 目前有效（沒被收回）的授予事件。 */
export function activeAward(rewards: RewardEvent[], key: string): RewardEvent | undefined {
  const reversed = new Set(rewards.filter((r) => r.reversesId).map((r) => r.reversesId));
  return rewards.find((r) => r.sourceKey === key && !r.reversesId && !reversed.has(r.id));
}

export interface GoalProgress {
  goal: SavingGoal;
  balance: number;
  peak: number;
  /** 已達成的階段數（依最高餘額） */
  reached: number;
  nextThreshold?: number;
}

export function goalProgress(data: LedgerData, goal: SavingGoal, balance: number): GoalProgress {
  const peak = peakBalance(data, goal.envelopeId);
  const reached = goal.stages.filter((t) => peak >= t).length;
  return { goal, balance, peak, reached, nextThreshold: goal.stages[reached] };
}

export interface StageSegment {
  /** 這一格的累計門檻 */
  threshold: number;
  /** 這一格目前存到幾成（0～1），依目前餘額 */
  fill: number;
  /** 星星：曾經存到這個門檻就亮（存款里程碑，與商城積分無關） */
  star: boolean;
}

/**
 * 儲蓄目標的分段進度：每個階段一格。
 * 格子依目前餘額填色；星星依曾達到的最高餘額（真正提領後星星保留，誤記更正會跟著重算）。
 * 手動存入、分帳調撥、週結餘存入都是同一個分帳的餘額，所以都會反映在這裡。
 */
export function stageSegments(goal: SavingGoal, balance: number, peak: number): StageSegment[] {
  return goal.stages.map((threshold, i) => {
    const prev = i === 0 ? 0 : goal.stages[i - 1];
    const fill = Math.min(1, Math.max(0, (balance - prev) / (threshold - prev)));
    return { threshold, fill, star: peak >= threshold };
  });
}

/**
 * 比對目前帳本與獎勵事件，產生要新增的收回事件（R4 起不再新增授予）。
 * R4 之前發出的階段積分：若誤記更正後重算最高餘額達不到門檻（表示其實沒達成過），用反向事件收回；
 * 真正達成過的照舊保留。correction＝這次變更是刪除或修改既有交易；只有更正才會收回。
 */
export function reconcileGoalRewards(
  data: LedgerData,
  p: { now: string; newId: () => string; correction: boolean },
): RewardEvent[] {
  const out: RewardEvent[] = [];
  const all = [...data.rewards];
  for (const goal of data.goals) {
    if (goal.archivedAt) continue;
    const env = data.envelopes.find((e) => e.id === goal.envelopeId);
    const name = env?.name ?? '儲蓄目標';
    const peak = peakBalance(data, goal.envelopeId);
    goal.stages.forEach((threshold, i) => {
      const key = stageKey(goal, i);
      const award = activeAward(all, key);
      if (STAGE_POINTS_ENABLED && peak >= threshold && !award) {
        const ev: RewardEvent = {
          id: p.newId(),
          kind: 'points',
          amount: 100,
          sourceKey: key,
          reason: `${name} 第 ${i + 1} 階段達成`,
          createdAt: p.now,
        };
        out.push(ev);
        all.push(ev);
      } else if (peak < threshold && award && p.correction) {
        const ev: RewardEvent = {
          id: p.newId(),
          kind: award.kind,
          amount: -award.amount,
          sourceKey: key,
          reason: `${name} 第 ${i + 1} 階段更正，收回積分`,
          createdAt: p.now,
          reversesId: award.id,
        };
        out.push(ev);
        all.push(ev);
      }
    });
  }
  return out;
}

export function pointsBalance(rewards: RewardEvent[]): number {
  return rewards.filter((r) => r.kind === 'points').reduce((s, r) => s + r.amount, 0);
}
