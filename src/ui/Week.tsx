import { useMemo, useState } from 'react';
import { shortDate, weekdayLabel } from '../core/dates';
import type { BudgetRule, Envelope } from '../core/types';
import { MODE_LABEL, rulePreview } from '../core/plan';
import { weekSurplus } from '../core/surplus';
import {
  backfillItems,
  budgetLines,
  currentStartDay,
  dailySummary,
  ruleFor,
  unsettledPeriods,
  type Period,
} from '../core/week';
import { envIcon } from './icons';
import { DepositPanel } from './Surplus';
import { YearlyFields } from './Yearly';
import { SYNC_CALENDAR_HINT } from '../core/calendar';
import { CompanionBubble } from './Companion';
import { COMPANION_TEXT } from '../game/companion';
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

/**
 * 首頁主卡：本週日常預算還可用（UI-02）。
 * 數字來自 dailySummary，和「帳務 → 用途與預算」的剩餘合計是同一個計算。
 */
export function DailyBudgetCard({ onOpenBudget }: { onOpenBudget: () => void }) {
  const data = useLedger();
  const svc = useService();
  const period = svc.currentPeriod();
  const sum = useMemo(() => dailySummary(data, period), [data, period]);
  if (!sum.lines.length) {
    return (
      <section className="card hero-card">
        <p className="hero-label">本週日常預算還可用</p>
        <p className="muted">還沒有設定每週預算。</p>
        <button className="primary" onClick={onOpenBudget}>
          設定預算
        </button>
      </section>
    );
  }
  const names = sum.lines.map((l) => l.envelope.name).join('／');
  return (
    <button className="card hero-card" onClick={onOpenBudget} aria-label="本週日常預算還可用：本週各項日常用途剩下的預算合計，點此看用途與預算">
      <span className="hero-row">
        <span className="hero-label">{period.transition ? `過渡週（${period.days} 天）` : '本週'}日常預算還可用</span>
        <Money value={sum.remaining} className="hero-num" />
      </span>
      <small className="hero-hint">這是本週各項日常用途剩下的預算合計</small>
      <Bar used={sum.spent} total={sum.budget} />
      <small className="muted">
        預算 <Money value={sum.budget} />・已用 <Money value={sum.spent} />（含{names}）
      </small>
    </button>
  );
}

/** 待結算的週：首頁與帳務都會顯示，點了開啟結算。 */
export function SettlePrompt() {
  const data = useLedger();
  const svc = useService();
  const today = svc.today();
  const pending = useMemo(() => unsettledPeriods(data, today), [data, today]);
  const [settling, setSettling] = useState<Period | null>(null);
  return (
    <>
      {pending.length > 0 && (
        <button className="pill-warning" onClick={() => setSettling(pending[0])}>
          {periodLabel(pending[0])} 還沒結算，點此結算{pending.length > 1 ? `（共 ${pending.length} 週）` : ''}
        </button>
      )}
      {settling && <SettleSheet period={settling} onClose={() => setSettling(null)} />}
    </>
  );
}

/**
 * 週末結算：① 看見成果（這週你留下了 $X！）② 存到目標 ③ 存入成功回饋。
 * 結算後這週的數字固定成快照；結餘可以分次存，沒存的留著之後安排。
 */
export function SettleSheet({ period, onClose }: { period: Period; onClose: () => void }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const [settledId, setSettledId] = useState<string | null>(null);
  const lines = budgetLines(data, period);
  const settlement = data.settlements.find((s) => s.id === settledId);
  const leftover = lines.reduce((a, l) => a + l.remaining, 0);

  return (
    <Sheet onClose={onClose} label="週結算">
      <h2 className="sheet-title">
        {period.transition ? `過渡週（${period.days} 天）` : '週結算'}｜{periodLabel(period)}
      </h2>
      {!settlement ? (
        <>
          <p className="celebrate">
            {leftover > 0
              ? `這週你留下了 $${leftover.toLocaleString()}！`
              : leftover === 0
                ? '這週剛好用完預算！'
                : `這週超出預算 $${(-leftover).toLocaleString()}`}
          </p>
          {leftover < 0 ? (
            <CompanionBubble kind="comfort" text={COMPANION_TEXT.overWeek()} />
          ) : (
            <CompanionBubble kind="celebrate" text={leftover > 0 ? COMPANION_TEXT.weekLeft() : COMPANION_TEXT.weekEven()} />
          )}
          <ul className="list">
            {lines.map((l) => (
              <li key={l.envelope.id}>
                <span>
                  {envIcon(l.envelope)} {l.envelope.name}
                </span>
                <span className="small">
                  預算 <Money value={l.budget} />・已用 <Money value={l.spent} />・{l.remaining >= 0 ? '結餘 ' : '超出 '}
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
          <p className="celebrate">
            {weekSurplus(settlement) > 0 ? `這週你留下了 $${weekSurplus(settlement).toLocaleString()}！` : '已結算，這週沒有結餘。'}
          </p>
          <DepositPanel settlement={settlement} onFinish={onClose} />
        </>
      )}
    </Sheet>
  );
}

/** D5：補記差額待檢視。 */
export function BackfillList() {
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
      <p className="hint">已結算的週不會重算。若要補回差額，請到「用途與預算」調撥；撲滿裡的錢不會被自動拉回。</p>
      <ErrorText error={error} />
    </div>
  );
}

/** 用途分帳的預算設定：每日／每週／每月（可自訂起算日）／每年（年費預留）。 */
export function BudgetEditor({ envelope, onClose }: { envelope: Envelope; onClose: () => void }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const period = svc.currentPeriod();
  const rule = ruleFor(data.budgetRules, envelope.id, period.start);
  const [mode, setMode] = useState<BudgetRule['mode']>(rule?.mode ?? 'weekly');
  const [amount, setAmount] = useState(rule ? String(rule.amount) : '');
  const [anchor, setAnchor] = useState(String(rule?.anchorDay ?? 1));
  const [billing, setBilling] = useState<'spread' | 'bill'>(rule?.billing ?? 'spread');
  const [charge, setCharge] = useState(rule?.chargeDate ?? '');
  const [reserve, setReserve] = useState<'monthly' | 'weekly' | 'due'>(rule?.reserve ?? 'monthly');
  const [remindOn, setRemindOn] = useState<string | undefined>(rule?.mode === 'yearly' ? rule.remindOn : undefined);
  const amt = parseAmount(amount);
  const anchorDay = Math.min(31, Math.max(1, Number.parseInt(anchor, 10) || 1));
  // 已有續訂提醒時，改提醒日、扣款日或取消年費，要提醒同步行事曆
  const calendarAffected =
    rule?.mode === 'yearly' && !!rule.remindOn && (mode !== 'yearly' || amt === 0 || remindOn !== rule.remindOn || charge !== rule.chargeDate);
  const preview = amt > 0 ? rulePreview({ mode, amount: amt, anchorDay, billing, chargeDate: charge || undefined, reserve, remindOn }, svc.today()) : '';
  return (
    <Sheet onClose={onClose} label="設定預算">
      <h2 className="sheet-title">{envelope.name} 的預算</h2>
      <div className="segmented">
        {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((m) => (
          <button key={m} className={mode === m ? 'active' : ''} onClick={() => setMode(m)}>
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>
      <span className="field-label">
        {mode === 'daily' ? '每天固定' : mode === 'weekly' ? '每週固定' : mode === 'monthly' ? '每月固定' : '年費金額'}
      </span>
      <AmountInput value={amount} onChange={setAmount} autoFocus />
      {mode === 'monthly' && (
        <div className="chips">
          <Chip active={billing === 'spread'} onClick={() => setBilling('spread')}>
            平均到每天（像餐費）
          </Chip>
          <Chip active={billing === 'bill'} onClick={() => setBilling('bill')}>
            帳單一次扣（像手機費）
          </Chip>
        </div>
      )}
      {mode === 'monthly' && (
        <label>
          <span className="field-label">{billing === 'bill' ? '每月幾號起算（例如帳單扣款日）' : '每月幾號起算（例如發薪日）'}</span>
          <input inputMode="numeric" value={anchor} onChange={(e) => setAnchor(e.target.value.replace(/\D/g, '').slice(0, 2))} />
        </label>
      )}
      {mode === 'yearly' && (
        <>
          <label>
            <span className="field-label">下次扣款日</span>
            <input type="date" value={charge} onChange={(e) => setCharge(e.target.value)} />
          </label>
          <YearlyFields charge={charge} prepare={reserve} onPrepare={setReserve} remindOn={remindOn} onRemind={setRemindOn} />
        </>
      )}
      {preview && <p className="source-line">{preview}</p>}
      {calendarAffected && (
        <p className="sync-hint" role="note">
          {SYNC_CALENDAR_HINT}
        </p>
      )}
      <p className="hint">
        從這週（{periodLabel(period)}）開始生效，過去的週保留原本的預算。
        {mode === 'yearly' ? ' 年費不算日常預算，準備的錢跨週、跨月保留；實際繳費後才記支出。' : ''}
        設為 0 即取消預算。
      </p>
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy}
        onClick={async () => {
          if (
            await run(() =>
              svc.setBudget({
                envelopeId: envelope.id,
                mode,
                amount: amt,
                anchorDay: mode === 'monthly' ? anchorDay : undefined,
                billing: mode === 'monthly' ? billing : undefined,
                chargeDate: mode === 'yearly' ? charge : undefined,
                reserve: mode === 'yearly' ? reserve : undefined,
                remindOn: mode === 'yearly' ? remindOn : undefined,
              }),
            )
          )
            onClose();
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
  if (!r) return '';
  const extra = r.mode === 'monthly' ? `${r.billing === 'bill' ? '帳單' : ''}${(r.anchorDay ?? 1) !== 1 ? `（${r.anchorDay} 號起）` : ''}` : '';
  return `${MODE_LABEL[r.mode]} ${r.amount.toLocaleString()}${extra}`;
}
