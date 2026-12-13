import { useState } from 'react';
import { shortDate } from '../core/dates';
import { evenStages, goalProgress, pointsBalance, stagesFromSteps } from '../core/goals';
import { AmountInput, Card, ErrorText, Money, parseAmount, useAction, useBalances, useLedger, useService } from './common';
import { Bar } from './Week';

/** 儲蓄目標：進度、階段、積分；新增目標。 */
export function GoalsCard() {
  const data = useLedger();
  const bal = useBalances();
  const goals = data.goals.filter((g) => !g.archivedAt);
  const points = pointsBalance(data.rewards);
  return (
    <Card title="儲蓄目標" action={<AddGoal />}>
      <p className="muted small">
        積分 <strong className={points < 0 ? 'neg' : ''}>{points.toLocaleString()}</strong>（每達成一個階段 +100，Week 03 開放商城使用）
      </p>
      {goals.length === 0 && <p className="muted">還沒有目標。例如「機車輪胎基金 5,000，分 5 階段」。</p>}
      <ul className="list">
        {goals.map((g) => {
          const env = data.envelopes.find((e) => e.id === g.envelopeId);
          const p = goalProgress(data, g, bal.envelope.get(g.envelopeId) ?? 0);
          return (
            <li key={g.id} className="week-line">
              <div className="week-line-head">
                <span>🎯 {env?.name}</span>
                <span className="small">
                  <Money value={p.balance} /> ／ <Money value={g.target} />
                </span>
              </div>
              <Bar used={p.balance} total={g.target} />
              <small className="muted">
                階段 {p.reached}/{g.stages.length}
                {p.nextThreshold ? `・下一階段 $${p.nextThreshold.toLocaleString()}` : '・已完成'}
                {g.deadline ? `・截止 ${shortDate(g.deadline)}` : ''}
                {p.balance < p.peak ? `・曾存到 $${p.peak.toLocaleString()}` : ''}
              </small>
            </li>
          );
        })}
      </ul>
      <p className="hint">存錢請用上方「分配／調撥」移入目標分帳。真正提領不會收回已得積分；誤記刪除時才會收回。</p>
    </Card>
  );
}

function AddGoal() {
  const svc = useService();
  const { error, busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [count, setCount] = useState('5');
  const [steps, setSteps] = useState('');
  const [deadline, setDeadline] = useState('');
  const t = parseAmount(target);

  let preview = '';
  try {
    const stages = steps.trim()
      ? stagesFromSteps(steps.split(/[,，、\s]+/).filter(Boolean).map((x) => Number.parseInt(x, 10)))
      : t > 0
        ? evenStages(t, Number.parseInt(count, 10) || 1)
        : [];
    preview = stages.map((v) => v.toLocaleString()).join('、');
  } catch (e) {
    preview = (e as Error).message;
  }

  if (!open) {
    return (
      <button className="link" onClick={() => setOpen(true)}>
        ＋ 新增目標
      </button>
    );
  }
  return (
    <div className="inline-form">
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="名稱，例如：機車輪胎基金" autoFocus />
      <span className="field-label">目標金額</span>
      <AmountInput value={target} onChange={setTarget} />
      <div className="row">
        <label className="grow">
          <span className="field-label">平均分幾階段</span>
          <input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 2))} />
        </label>
        <label className="grow">
          <span className="field-label">截止日（選填）</span>
          <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </label>
      </div>
      <label>
        <span className="field-label">或自訂每階段金額（選填，用逗號分隔）</span>
        <input value={steps} onChange={(e) => setSteps(e.target.value)} placeholder="例：6000,6000,6000,6000,6000,6000,4000" />
      </label>
      {preview && <p className="hint">累計門檻：{preview}</p>}
      <ErrorText error={error} />
      <div className="row">
        <button className="secondary" onClick={() => setOpen(false)}>
          取消
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            const ok = await run(() => {
              const custom = steps.trim()
                ? stagesFromSteps(steps.split(/[,，、\s]+/).filter(Boolean).map((x) => Number.parseInt(x, 10)))
                : undefined;
              return svc.createGoal({
                name,
                target: custom ? custom[custom.length - 1] : t,
                stages: custom,
                stageCount: Number.parseInt(count, 10) || 1,
                deadline: deadline || undefined,
              });
            });
            if (ok) {
              setName('');
              setTarget('');
              setSteps('');
              setOpen(false);
            }
          }}
        >
          新增
        </button>
      </div>
    </div>
  );
}
