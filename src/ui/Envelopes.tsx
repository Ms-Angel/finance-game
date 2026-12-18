import { ArchivedEnvelopes, ManageEnvelope } from './Manage';
import { useMemo, useState } from 'react';
import { heldIn } from '../core/holds';
import { isCashLike } from '../core/ledger';
import { holdName, useHolds } from './AccountHolds';
import type { Envelope, EnvelopeKind } from '../core/types';
import { backfillItems, dailySummary } from '../core/week';
import { AmountInput, Card, ErrorText, Money, parseAmount, Sheet, useAction, useBalances, useLedger, useService, ACCOUNT_ICON, Chip } from './common';
import { envIcon, IconTile } from './icons';
import { PendingSurplus } from './Surplus';
import { BillCards, MonthLine, TodayLine } from './DayPlan';
import { YearlyCards } from './Yearly';
import { monthlyBills, yearlyEnvelopes } from '../core/plan';
import { BackfillList, Bar, BudgetEditor, budgetText, SettlePrompt } from './Week';
import { envelopeLabel } from '../core/manage';

const UNASSIGNED = '__unassigned__';

/** 帳務 ① 用途與預算、調撥。剩餘合計與首頁「本週還可用」是同一個計算。 */
export function BudgetTab({ onToast }: { onToast: (m: string) => void }) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const period = svc.currentPeriod();
  const sum = useMemo(() => dailySummary(data, period), [data, period]);
  const budgeted = new Set(sum.lines.map((l) => l.envelope.id));
  const yearly = new Set([...yearlyEnvelopes(data, svc.today()), ...monthlyBills(data, svc.today())].map((y) => y.envelope.id));
  const others = data.envelopes.filter((e) => !e.archivedAt && e.kind === 'spending' && !budgeted.has(e.id) && !yearly.has(e.id));
  const [budgetFor, setBudgetFor] = useState<Envelope | null>(null);
  const [manage, setManage] = useState<string | null>(null);
  const [allocate, setAllocate] = useState(false);
  const { error: fixError, run: runFix } = useAction();
  const reserves = data.envelopes.filter((e) => !e.archivedAt && e.kind === 'card_reserve');
  const backfill = backfillItems(data).length > 0;

  const fix = (e: Envelope, v: number) =>
    v < 0 && (
      <button className="link small" onClick={() => runFix(() => svc.allocate({ toEnvelopeId: e.id, amount: -v, memo: '補足缺口' }))}>
        從待安排補足
      </button>
    );

  return (
    <>
      <SettlePrompt />
      <PendingSurplus />
      {sum.lines.length > 0 && (
        <div className="sync-box">
          <strong>
            日常預算剩餘合計：<Money value={sum.remaining} />
          </strong>
          <small>＝ 首頁顯示的「本週還可用 {sum.remaining < 0 ? '−' : ''}${Math.abs(sum.remaining).toLocaleString()}」（預算 ${sum.budget.toLocaleString()}・已用 ${sum.spent.toLocaleString()}）</small>
        </div>
      )}
      {backfill && (
        <Card>
          <BackfillList />
        </Card>
      )}

      {sum.lines.map((l) => {
        const v = bal.envelope.get(l.envelope.id) ?? 0;
        return (
          <section key={l.envelope.id} className="card budget-card">
            <div className="budget-head">
              <IconTile icon={envIcon(l.envelope)} />
              <span className="grow">
                <strong>{envelopeLabel(l.envelope, data.envelopes)}</strong>
                <small className="muted">
                  已用 <Money value={l.spent} /> / <Money value={l.budget} />
                </small>
              </span>
              <span className={`budget-left ${l.remaining < 0 ? 'over' : ''}`}>
                {l.remaining < 0 ? '超出 ' : '剩 '}
                <Money value={Math.abs(l.remaining)} />
              </span>
            </div>
            <Bar used={l.spent} total={l.budget} />
            {l.rule?.mode === 'monthly' && <MonthLine envelopeId={l.envelope.id} amount={l.rule.amount} anchorDay={l.rule.anchorDay ?? 1} />}
            <TodayLine envelope={l.envelope} onToast={onToast} />
            <div className="budget-foot">
              <small className="muted">
                用途裡實際有 <Money value={v} />
              </small>
              {fix(l.envelope, v)}
              <button className="link small" onClick={() => setBudgetFor(l.envelope)}>
                {budgetText(data.budgetRules, l.envelope.id, period.start)} ›
              </button>
              <button className="link small" onClick={() => setManage(l.envelope.id)} aria-label={`管理${l.envelope.name}`}>
                管理
              </button>
            </div>
          </section>
        );
      })}

      <BillCards onToast={onToast} />
      <YearlyCards onToast={onToast} />

      <section className="card unassigned-card">
        <IconTile icon="💰" tone="coral" />
        <span className="grow">
          <strong>
            待安排合計：<Money value={bal.unassigned} />
          </strong>
          <small className="muted">還沒安排用途的錢，可隨時調撥給用途或存入撲滿</small>
        </span>
        <button className="primary" onClick={() => setAllocate(true)}>
          調撥
        </button>
      </section>

      <Card title={sum.lines.length ? '其他用途' : '用途'} action={<AddEnvelope />}>
        {others.length === 0 && sum.lines.length === 0 && <p className="muted">還沒有用途。新增「餐飲」「日用」「交通」等用途，再設定每週預算吧。</p>}
        {others.length === 0 && sum.lines.length > 0 && <p className="muted small">所有用途都設了預算。</p>}
        <ul className="list">
          {others.map((e) => {
            const v = bal.envelope.get(e.id) ?? 0;
            return (
              <li key={e.id} className="env-row">
                <span>
                  {envIcon(e)} {envelopeLabel(e, data.envelopes)}
                  <button className="link small" onClick={() => setBudgetFor(e)}>
                    設定預算
                  </button>
                  <button className="link small" onClick={() => setManage(e.id)} aria-label={`管理${e.name}`}>
                    管理
                  </button>
                </span>
                <span className="env-right">
                  <Money value={v} />
                  {fix(e, v)}
                </span>
              </li>
            );
          })}
        </ul>
        <ErrorText error={fixError} />
      </Card>

      <ArchivedEnvelopes kinds={['spending']} onToast={onToast} />

      <Card title="對帳">
        <div className="recon">
          <span>現金與銀行合計</span>
          <Money value={bal.cashTotal} />
          <span>＝ 用途合計（含撲滿）</span>
          <Money value={bal.envelopeTotal - bal.cardReserveTotal} />
          <span>＋ 已留作卡費</span>
          <Money value={bal.cardReserveTotal} />
          <span>＋ 待安排合計</span>
          <Money value={bal.unassigned} />
        </div>
        {reserves.length > 0 && (
          <ul className="list">
            {reserves.map((e) => (
              <li key={e.id}>
                <span className="small">{holdName(data, e)}（刷卡時自動移入）</span>
                <Money value={bal.envelope.get(e.id) ?? 0} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="hint center">貼心規則：只有實際支出會扣用途，繳卡費與轉帳不重複扣。</p>

      {manage && <ManageEnvelope envelopeId={manage} onClose={() => setManage(null)} onToast={onToast} />}
      {budgetFor && <BudgetEditor envelope={budgetFor} onClose={() => setBudgetFor(null)} />}
      {allocate && (
        <Sheet onClose={() => setAllocate(false)} label="分配與調撥">
          <h2 className="sheet-title">分配／調撥</h2>
          <AllocateForm />
        </Sheet>
      )}
    </>
  );
}

/** 用途之間移動錢；from/to 可預設（例如撲滿的手動存入、提領）。 */
export function AllocateForm({ presetFrom, presetTo, onDone }: { presetFrom?: string; presetTo?: string; onDone?: (msg: string) => void }) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const { error, busy, run } = useAction();
  const envs = data.envelopes.filter((e) => !e.archivedAt && e.kind !== 'card_reserve');
  const [from, setFrom] = useState(presetFrom ?? UNASSIGNED);
  const [to, setTo] = useState(presetTo ?? '');
  const [amount, setAmount] = useState('');
  const [done, setDone] = useState<string | null>(null);
  // 用途調撥在某個帳戶裡進行：錢不離開帳戶，只改變它的用途明細
  const view = useHolds();
  const cash = data.accounts.filter((a) => !a.archivedAt && isCashLike(a));
  const availIn = (accId: string, id: string) => (id === UNASSIGNED ? (view.free.get(accId) ?? 0) : heldIn(view, accId, id));
  const [acc, setAcc] = useState(() => [...cash].sort((a, b) => availIn(b.id, presetFrom ?? UNASSIGNED) - availIn(a.id, presetFrom ?? UNASSIGNED))[0]?.id ?? '');

  if (envs.length === 0) return <p className="muted">先新增用途。</p>;

  const opt = (id: string) => {
    if (acc) return id === UNASSIGNED ? `待安排（${availIn(acc, id).toLocaleString()}）` : `${envelopeLabel(envs.find((x) => x.id === id)!)}（${availIn(acc, id).toLocaleString()}）`;
    if (id === UNASSIGNED) return `待安排合計（${bal.unassigned.toLocaleString()}）`;
    const e = envs.find((x) => x.id === id)!;
    return `${envelopeLabel(e, data.envelopes)}（${(bal.envelope.get(e.id) ?? 0).toLocaleString()}）`;
  };
  const ids = [UNASSIGNED, ...envs.map((e) => e.id)];

  return (
    <div className="inline-form">
      {cash.length > 0 && (
        <>
          <span className="field-label">在哪個帳戶裡安排（銀行餘額不變）</span>
          <div className="chips">
            {cash.map((a) => (
              <Chip key={a.id} active={acc === a.id} onClick={() => setAcc(a.id)}>
                {ACCOUNT_ICON[a.kind]} {a.name}
              </Chip>
            ))}
          </div>
        </>
      )}
      <div className="row">
        <label className="grow">
          <span className="field-label">從</span>
          <select value={from} onChange={(e) => setFrom(e.target.value)}>
            {ids.map((id) => (
              <option key={id} value={id}>
                {opt(id)}
              </option>
            ))}
          </select>
        </label>
        <label className="grow">
          <span className="field-label">到</span>
          <select value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">請選擇</option>
            {ids
              .filter((id) => id !== from)
              .map((id) => (
                <option key={id} value={id}>
                  {opt(id)}
                </option>
              ))}
          </select>
        </label>
      </div>
      <AmountInput value={amount} onChange={setAmount} autoFocus />
      <ErrorText error={error} />
      {done && <p className="ok">{done}</p>}
      <button
        className="primary block"
        disabled={busy || !to || parseAmount(amount) <= 0}
        onClick={async () => {
          const amt = parseAmount(amount);
          const ok = await run(() =>
            svc.allocate({
              fromEnvelopeId: from === UNASSIGNED ? undefined : from,
              toEnvelopeId: to === UNASSIGNED ? undefined : to,
              amount: amt,
              accountId: acc || undefined,
            }),
          );
          if (ok) {
            setAmount('');
            const msg = `已移動 $${amt.toLocaleString()}`;
            setDone(msg);
            onDone?.(msg);
          }
        }}
      >
        確認調撥
      </button>
    </div>
  );
}

export function AddEnvelope({ kind: fixedKind, label = '＋ 新增' }: { kind?: EnvelopeKind; label?: string }) {
  const svc = useService();
  const { error, busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const kind = fixedKind ?? 'spending';

  if (!open) {
    return (
      <button className="link" onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  }
  return (
    <div className="inline-form">
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'piggy' ? '名稱，例如：無目的撲滿' : '名稱，例如：餐飲'} autoFocus />
      <ErrorText error={error} />
      <div className="row">
        <button className="secondary" onClick={() => setOpen(false)}>
          取消
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            if (await run(() => svc.addEnvelope({ name, kind }))) {
              setName('');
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
