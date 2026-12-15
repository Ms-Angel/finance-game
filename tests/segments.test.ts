import { describe, expect, it } from 'vitest';
import { evenStages, stageSegments } from '../src/core/goals';
import type { SavingGoal } from '../src/core/types';

const goal: SavingGoal = { id: 'g', envelopeId: 'e', target: 100000, stages: evenStages(100000, 10), createdAt: '2026-12-15' };
const view = (bal: number, peak = bal) => stageSegments(goal, bal, peak).map((s) => `${s.fill}${s.star ? '★' : ''}`).slice(0, 4).join(' ');

describe('儲蓄目標分段進度（AI 電腦 100,000、10 階段）', () => {
  it('0、5,000、10,000、15,000、一次 30,000', () => {
    expect(view(0)).toBe('0 0 0 0');
    expect(view(5000)).toBe('0.5 0 0 0');
    expect(view(10000)).toBe('1★ 0 0 0');
    expect(view(15000)).toBe('1★ 0.5 0 0');
    expect(view(30000)).toBe('1★ 1★ 1★ 0');
  });
  it('真正提領後：格子依目前餘額，已亮的星保留', () => {
    expect(view(8000, 15000)).toBe('0.8★ 0 0 0');
  });
  it('不平均的自訂階段也逐格計算', () => {
    const g = { ...goal, target: 10000, stages: [6000, 10000] };
    expect(stageSegments(g, 8000, 8000).map((s) => [s.fill, s.star])).toEqual([[1, true], [0.5, false]]);
  });
});
