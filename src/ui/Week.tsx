import { useMemo, useState } from 'react';
import { shortDate, weekdayLabel } from '../core/dates';
import type { Envelope } from '../core/types';
import {
  backfillItems,
  budgetLines,
  currentStartDay,
  ruleFor,
  transferable,
  unsettledPeriods,
  type Period,
} from '../core/week';
import { AmountInput, Card, Chip, ErrorText, Money, parseAmount, Sheet, useAction, useLedger, useService } from './common';

export function periodLabel(p: Period) {
  return `${shortDate(p.start)}–${shortDate(p.end)}`;
}

export function Bar({ used, total }: { used: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : used > 0 ? 100 : 0;
  return (
    <div className={`bar ${used > total ? 'over' : ''}`} aria-hidden>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

/** 首頁「本週」卡片：預算、已用、剩餘；待結算與補記提醒。 */
export function WeekCard({ onNavigate }: { onNavigate: () => void }) {
  const data = useLedger();
  const svc = useService();
  const today = svc.today();
  const period = svc.currentPeriod();
  const lines = useMemo(() => budgetLines(data, period), [data, period]);
  const pending = useMemo(() => unsettledPeriods(data, today), [data, today]);
  const backfill = useMemo(() => backfillItems(data), [data]);
  const [settling, setSettling] = useState<Period | null>(null);
  const total = lines.reduce((s, l) => s + l.budget, 0);
  const used = lines.reduce((s, l) => s + l.spent, 0);

  return (
    <Card title={`${period.transition ? `過渡週（${period.days} 天）` : '本週'}｜${periodLabel(period)}`}>
      {pending.length > 0 && (
        <button className="pill-warning" onClick={() => setSettling(pending[0])}>
          {periodLabel(pending[0])} 還沒結算，點此結算{pending.length > 1 ? `（共 ${pending.length} 週）` : ''}
        </button>
      )}
      {backfill.length > 0 && <BackfillList />}
      {lines.length === 0 ? (
        <p className="muted">
          還沒有設定每週預算。<button className="link" onClick={onNavigate}>到分帳設定</button>
        </p>
      ) : (
        <>
          <div className="week-total">
            <span>
              已用 <Money value={used} /> ／ 預算 <Money value={total} />
            </span>
            <span>
              剩 <Money value={total - used} />
            </span>
          </div>
          <ul className="list">
            {lines.map((l) => (
              <li key={l.envelope.id} className="week-line">
                <div className="week-line-head">
                  <span>{l.envelope.name}</span>
                  <span className="muted small">
                    <Money value={l.spent} /> ／ <Money value={l.budget} />
                  </span>
                </div>
                <Bar used={l.spent} total={l.budget} />
                {l.remaining < 0 && <small className="error">超出 ${(-l.remaining).toLocaleString()}</small>}
              </li>
            ))}
          </ul>
        </>
      )}
      {settling && <SettleSheet period={settling} onClose={() => setSettling(null)} />}
    </Card>
  );
}

/** 結算一週：先看預算與已用，確認後存成快照；之後可把結餘轉撲滿或儲蓄目標。 */
function SettleSheet({ period, onClose }: { period: Period; onClose: () => void }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const [settledId, setSettledId] = useState<string | null>(null);
  const lines = budgetLines(data, period);
  const settlement = data.settlements.find((s) => s.id === settledId);
  const name = (id: string) => data.envelopes.find((e) => e.id === id)?.name ?? '?';

  return (
    <Sheet onClose={onClose} label="週結算">
      <h2 className="sheet-title">
        {period.transition ? `過渡週（${period.days} 天）` : '週結算'}｜{periodLabel(period)}
      </h2>
      {!settlement ? (
        <>
          <ul className="list">
            {lines.map((l) => (
              <li key={l.envelope.id}>
                <span>{l.envelope.name}</span>
                <span className="small">
                  預算 <Money value={l.budget} />・已用 <Money value={l.spent} />・
                  {l.remaining >= 0 ? '結餘 ' : '超出 '}
                  <Money value={Math.abs(l.remaining)} />
                </span>
              </li>
            ))}
          </ul>
          <p className="hint">結算後這週的數字會固定下來。之後補記這週的交易，不會改動結算結果，會另外提醒你處理差額。</p>
          <ErrorText error={error} />
          <button
            className="primary block"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const s = await svc.settle(period);
                setSettledId(s.id);
              })
            }
          >
            確認結算
          </button>
        </>
      ) : (
        <>
          <p className="ok">已結算。結餘可以轉進撲滿或儲蓄目標，也可以留在原分帳。</p>
          {settlement.lines
            .filter((l) => transferable(data, settlement, l.envelopeId) > 0)
            .map((l) => (
              <SurplusTransfer key={l.envelopeId} settlementId={settlement.id} envelopeId={l.envelopeId} name={name(l.envelopeId)} />
            ))}
          <button className="secondary block" onClick={onClose}>
            完成
          </button>
        </>
      )}
    </Sheet>
  );
}

function SurplusTransfer({ settlementId, envelopeId, name }: { settlementId: string; envelopeId: string; name: string }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const s = data.settlements.find((x) => x.id === settlementId)!;
  const max = transferable(data, s, envelopeId);
  const targets = data.envelopes.filter((e) => !e.archivedAt && (e.kind === 'piggy' || e.kind === 'goal'));
  const [to, setTo] = useState(targets[0]?.id);
  const [amount, setAmount] = useState(String(max));
  if (max <= 0) return <p className="muted small">{name}：結餘已處理</p>;
  if (!targets.length) return <p className="muted small">{name} 結餘 ${max.toLocaleString()}：先到分帳新增「撲滿」或「儲蓄目標」才能轉存。</p>;
  return (
    <div className="inline-form">
      <strong>
        {name} 結餘 <Money value={max} />
      </strong>
      <div className="chips">
        {targets.map((e) => (
          <Chip key={e.id} active={to === e.id} onClick={() => setTo(e.id)}>
            {e.kind === 'piggy' ? '🐷' : '🎯'} {e.name}
          </Chip>
        ))}
      </div>
      <AmountInput value={amount} onChange={setAmount} />
      <ErrorText error={error} />
      <button
        className="primary"
        disabled={busy || !to || parseAmount(amount) <= 0}
        onClick={() => run(() => svc.transferSurplus({ settlementId, envelopeId, toEnvelopeId: to!, amount: parseAmount(amount) }))}
      >
        轉存
      </button>
    </div>
  );
}

/** D5：補記差額待檢視。 */
function BackfillList() {
  const data = useLedger();
  const svc = useService();
  const { error, run } = useAction();
  const items = backfillItems(data);
  const name = (id: string) => data.envelopes.find((e) => e.id === id)?.name ?? '?';
  return (
    <div className="backfill">
      <strong>補記差額待檢視</strong>
      <ul className="list">
        {items.map((it) => (
          <li key={`${it.settlement.id}:${it.envelopeId}`}>
            <span className="small">
              {periodLabel({ start: it.settlement.periodStart, end: it.settlement.periodEnd, days: 0, transition: false })}{' '}
              {name(it.envelopeId)} {it.delta > 0 ? '多花了' : '少花了'} ${Math.abs(it.delta).toLocaleString()}
            </span>
            <button className="link" onClick={() => run(() => svc.resolveBackfill(it.settlement.id, it.envelopeId, it.delta))}>
              已檢視
            </button>
          </li>
        ))}
      </ul>
      <p className="hint">已結算的週不會重算。若要補回差額，請到「分帳」調撥；撲滿裡的錢不會被自動拉回。</p>
      <ErrorText error={error} />
    </div>
  );
}

/** 用途分帳的預算設定（每週額或每日額）。 */
export function BudgetEditor({ envelope, onClose }: { envelope: Envelope; onClose: () => void }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const period = svc.currentPeriod();
  const rule = ruleFor(data.budgetRules, envelope.id, period.start);
  const [mode, setMode] = useState<'weekly' | 'daily'>(rule?.mode ?? 'weekly');
  const [amount, setAmount] = useState(rule ? String(rule.amount) : '');
  const amt = parseAmount(amount);
  return (
    <Sheet onClose={onClose} label="設定預算">
      <h2 className="sheet-title">{envelope.name} 的預算</h2>
      <div className="segmented">
        <button className={mode === 'weekly' ? 'active' : ''} onClick={() => setMode('weekly')}>
          每週
        </button>
        <button className={mode === 'daily' ? 'active' : ''} onClick={() => setMode('daily')}>
          每日
        </button>
      </div>
      <AmountInput value={amount} onChange={setAmount} autoFocus />
      <p className="hint">
        從這週（{periodLabel(period)}）開始生效，過去的週保留原本的預算。
        {mode === 'weekly'
          ? ' 遇到不是 7 天的過渡週，依天數按比例計算（整數元）。'
          : ` 一週 7 天＝$${(amt * 7).toLocaleString()}。`}
        設為 0 即取消預算。
      </p>
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy}
        onClick={async () => {
          if (await run(() => svc.setBudget({ envelopeId: envelope.id, mode, amount: amt }))) onClose();
        }}
      >
        儲存
      </button>
    </Sheet>
  );
}

/** 設定頁：週起始日（D2）。 */
export function WeekStartSetting() {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const [msg, setMsg] = useState<string | null>(null);
  const { now, pending } = currentStartDay(data.weekConfigs, svc.today());
  const shown = pending?.startDay ?? now;
  return (
    <Card title="每週從哪天開始">
      <div className="chips">
        {[1, 2, 3, 4, 5, 6, 0].map((d) => (
          <Chip
            key={d}
            active={shown === d}
            onClick={() => {
              if (busy || d === shown) return;
              void run(async () => {
                const plan = await svc.setWeekStart(d);
                setMsg(
                  plan.transition
                    ? `這週照舊。${periodLabel(plan.transition)} 是 ${plan.transition.days} 天的過渡週，${shortDate(plan.config.effectiveFrom)} 起每週從${weekdayLabel(d)}開始。`
                    : `這週照舊，${shortDate(plan.config.effectiveFrom)} 起每週從${weekdayLabel(d)}開始。`,
                );
              });
            }}
          >
            {weekdayLabel(d)}
          </Chip>
        ))}
      </div>
      {pending && !msg && (
        <p className="hint">
          {shortDate(pending.effectiveFrom)} 起改為從{weekdayLabel(pending.startDay)}開始（目前仍是{weekdayLabel(now)}）。
        </p>
      )}
      {msg && <p className="ok">{msg}</p>}
      <p className="hint">改了之後這週照舊結束，已結算的週不會重切。</p>
      <ErrorText error={error} />
    </Card>
  );
}

/** 分帳列表上顯示的預算文字，例如「每週 $2,100」。 */
export function budgetText(rules: Parameters<typeof ruleFor>[0], envelopeId: string, periodStart: string): string {
  const r = ruleFor(rules, envelopeId, periodStart);
  return r ? `${r.mode === 'weekly' ? '每週' : '每日'} $${r.amount.toLocaleString()}` : '';
}
