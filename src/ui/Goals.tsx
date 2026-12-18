import { ArchivedEnvelopes, ManageEnvelope } from './Manage';
import { useState } from 'react';
import { shortDate } from '../core/dates';
import { evenStages, goalProgress, pointsBalance, stageSegments, stagesFromSteps } from '../core/goals';
import { activeTransactions } from '../core/ledger';
import { depositsOf, readDeposit } from '../core/surplus';
import { AmountInput, Card, ErrorText, Money, parseAmount, Sheet, useAction, useBalances, useLedger, useService } from './common';
import { AddEnvelope, AllocateForm } from './Envelopes';
import { envIcon, IconTile } from './icons';
import { EligibilityCard, PendingSurplus } from './Surplus';
import { TxRow } from './TxRow';

/** 帳務 ③ 儲蓄撲滿：目標進度、無目的撲滿存提、獎勵資格、最近變動。 */
export function SavingsTab({ onToast }: { onToast: (msg: string) => void }) {
  const data = useLedger();
  const bal = useBalances();
  const goals = data.goals.filter((g) => !g.archivedAt);
  const goalEnv = new Set(goals.map((g) => g.envelopeId));
  const piggies = data.envelopes.filter((e) => !e.archivedAt && (e.kind === 'piggy' || (e.kind === 'goal' && !goalEnv.has(e.id))));
  const savingIds = new Set(data.envelopes.filter((e) => e.kind === 'piggy' || e.kind === 'goal').map((e) => e.id));
  const points = pointsBalance(data.rewards);
  const [move, setMove] = useState<{ envelopeId: string; dir: 'in' | 'out' } | null>(null);
  const [manage, setManage] = useState<string | null>(null);
  const last = [...data.settlements].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd)).pop();
  const fromLast = (envelopeId: string) =>
    last
      ? depositsOf(data, last)
          .map((t) => readDeposit(t))
          .filter((d) => d.toEnvelopeId === envelopeId)
          .reduce((a, d) => a + d.amount, 0)
      : 0;
  const recent = activeTransactions(data.transactions)
    .filter((t) => t.postings.some((p) => p.envelopeId && savingIds.has(p.envelopeId)))
    .sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)))
    .slice(0, 8);

  const actions = (envelopeId: string) => (
    <div className="row">
      <button className="secondary grow" onClick={() => setMove({ envelopeId, dir: 'in' })}>
        ＋ 手動存入
      </button>
      <button className="secondary grow" onClick={() => setMove({ envelopeId, dir: 'out' })}>
        提領回待安排
      </button>
      <button className="secondary" onClick={() => setManage(envelopeId)} aria-label={`管理${data.envelopes.find((e) => e.id === envelopeId)?.name ?? ''}`}>
        管理
      </button>
    </div>
  );

  return (
    <>
      <EligibilityCard />
      <PendingSurplus />

      {goals.map((g) => {
        const env = data.envelopes.find((e) => e.id === g.envelopeId);
        const p = goalProgress(data, g, bal.envelope.get(g.envelopeId) ?? 0);
        const justIn = fromLast(g.envelopeId);
        return (
          <section key={g.id} className="card goal-card">
            <div className="budget-head">
              <IconTile icon={envIcon(env)} tone="coral" />
              <span className="grow">
                <strong>{env?.name}</strong>
                <span className="goal-num">
                  <Money value={p.balance} /> / <Money value={g.target} />
                </span>
              </span>
            </div>
            <div className="seg-bar" role="img" aria-label={`${p.reached} 顆星，共 ${g.stages.length} 階段`}>
              {stageSegments(g, p.balance, p.peak).map((seg) => (
                <span key={seg.threshold} className={`seg ${seg.star ? 'starred' : ''}`} title={`${seg.threshold.toLocaleString()}`}>
                  <span className="seg-fill" style={{ width: `${seg.fill * 100}%` }} />
                  {seg.star && (
                    <span className="seg-star" aria-hidden>
                      ★
                    </span>
                  )}
                </span>
              ))}
            </div>
            {/* 格子＝目前已存；星星＝曾達成的階段（真正提領保留，誤記更正重算） */}
            <div className="goal-legend">
              <span>
                <span className="legend-swatch" aria-hidden />
                目前已存 <strong>${p.balance.toLocaleString()}</strong>（{Math.floor((p.balance / g.target) * 100)}%）
              </span>
              <span>
                <span className="legend-star" aria-hidden>
                  ★
                </span>
                曾達成階段 <strong>{p.reached}/{g.stages.length}</strong>
                {p.nextThreshold ? `・下一顆星 ${p.nextThreshold.toLocaleString()}` : '・全部達成'}
              </span>
              {g.deadline && <span className="muted">截止 {shortDate(g.deadline)}</span>}
            </div>
            {justIn > 0 && <small className="ok">本週剛從結算存入 +${justIn.toLocaleString()}！繼續保持</small>}
            {actions(g.envelopeId)}
          </section>
        );
      })}

      {piggies.map((e) => (
        <section key={e.id} className="card goal-card">
          <div className="budget-head">
            <IconTile icon={envIcon(e)} tone="warm" />
            <span className="grow">
              <strong>{e.name}</strong>
              <small className="muted">{e.kind === 'piggy' ? '自由備用金，隨時可調回待安排應急' : '儲蓄用途'}</small>
            </span>
            <Money value={bal.envelope.get(e.id) ?? 0} className="big" />
          </div>
          {fromLast(e.id) > 0 && <small className="ok">本週剛從結算存入 +${fromLast(e.id).toLocaleString()}</small>}
          {actions(e.id)}
        </section>
      ))}

      <Card title="新增" action={null}>
        <div className="row">
          <AddGoal />
          <AddEnvelope kind="piggy" label="＋ 新增無目的撲滿" />
        </div>
        {goals.length === 0 && piggies.length === 0 && <p className="muted">還沒有目標或撲滿。例如「日本旅行基金 10,000，分 5 階段」。</p>}
        <p className="hint">
          手動存入、提領都不影響獎勵資格；只有把每日或每週的預算結餘存到目標才會累積。達成階段會亮星星，不另發積分。{points !== 0 && ` 先前階段獎勵 ${points.toLocaleString()} 點照舊保留。`}
        </p>
      </Card>

      <ArchivedEnvelopes kinds={['piggy', 'goal']} onToast={onToast} />

      <Card title="最近撲滿變動紀錄">
        {recent.length === 0 ? (
          <p className="muted">還沒有存提紀錄。</p>
        ) : (
          <ul className="tx-list">
            {recent.map((t) => (
              <TxRow key={t.id} tx={t} onToast={onToast} />
            ))}
          </ul>
        )}
      </Card>

      {manage && <ManageEnvelope envelopeId={manage} onClose={() => setManage(null)} onToast={onToast} />}
      {move && (
        <Sheet onClose={() => setMove(null)} label={move.dir === 'in' ? '手動存入' : '提領'}>
          <h2 className="sheet-title">
            {move.dir === 'in' ? '手動存入' : '提領回待安排'}・{data.envelopes.find((e) => e.id === move.envelopeId)?.name}
          </h2>
          <p className="hint">
            {move.dir === 'in' ? '從待安排或其他用途移入，不會累積獎勵資格。' : '真正要用錢時提領；已得的獎勵資格會保留，舊週可存額也不會恢復。'}
          </p>
          <AllocateForm
            presetFrom={move.dir === 'out' ? move.envelopeId : undefined}
            presetTo={move.dir === 'in' ? move.envelopeId : '__unassigned__'}
            onDone={(m) => {
              setMove(null);
              onToast(m);
            }}
          />
        </Sheet>
      )}
    </>
  );
}


export function AddGoal() {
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
