import { useState } from 'react';
import type { Envelope, EnvelopeKind } from '../core/types';
import { AmountInput, Card, ErrorText, Money, parseAmount, useAction, useBalances, useLedger, useService } from './common';
import { GoalsCard } from './Goals';
import { BudgetEditor, budgetText } from './Week';

const KIND_LABEL: Record<EnvelopeKind, string> = {
  spending: '用途',
  piggy: '撲滿',
  goal: '儲蓄目標',
  card_reserve: '待繳卡費',
};

const UNASSIGNED = '__unassigned__';

export function Envelopes() {
  const data = useLedger();
  const bal = useBalances();
  const envs = data.envelopes.filter((e) => !e.archivedAt);
  // 有儲蓄目標設定的分帳顯示在「儲蓄目標」卡片；舊版建立、沒有目標設定的目標分帳仍列在這裡
  const goalEnvIds = new Set(data.goals.filter((g) => !g.archivedAt).map((g) => g.envelopeId));
  const normal = envs.filter((e) => e.kind !== 'card_reserve' && !goalEnvIds.has(e.id));
  const svc = useService();
  const period = svc.currentPeriod();
  const [budgetFor, setBudgetFor] = useState<Envelope | null>(null);
  const { error: fixError, run: runFix } = useAction();
  const reserves = envs.filter((e) => e.kind === 'card_reserve');

  return (
    <>
      <h1 className="page-title">分帳預算</h1>

      <Card title="對帳">
        <div className="recon">
          <span>現金與銀行</span>
          <Money value={bal.cashTotal} />
          <span>＝ 分帳合計</span>
          <Money value={bal.envelopeTotal - bal.cardReserveTotal} />
          <span>＋ 待繳卡費準備</span>
          <Money value={bal.cardReserveTotal} />
          <span>＋ 未分配</span>
          <Money value={bal.unassigned} />
        </div>
      </Card>

      <AllocateForm />

      <Card title="分帳" action={<AddEnvelope />}>
        {normal.length === 0 && <p className="muted">還沒有分帳。新增「餐費」「日用」等用途吧。</p>}
        <ul className="list">
          {normal.map((e) => {
            const v = bal.envelope.get(e.id) ?? 0;
            const bt = budgetText(data.budgetRules, e.id, period.start);
            return (
              <li key={e.id} className="env-row">
                <span>
                  {e.name} <small className="tag">{KIND_LABEL[e.kind]}</small>
                  {e.kind === 'spending' && (
                    <button className="link small" onClick={() => setBudgetFor(e)}>
                      {bt || '設定預算'}
                    </button>
                  )}
                </span>
                <span className="env-right">
                  <Money value={v} />
                  {v < 0 && (
                    <button
                      className="link small"
                      onClick={() => runFix(() => svc.allocate({ toEnvelopeId: e.id, amount: -v, memo: '補足缺口' }))}
                    >
                      從未分配補足
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        <ErrorText error={fixError} />
      </Card>

      <GoalsCard />
      {budgetFor && <BudgetEditor envelope={budgetFor} onClose={() => setBudgetFor(null)} />}

      {reserves.length > 0 && (
        <Card title="待繳卡費準備（刷卡時自動移入）">
          <ul className="list">
            {reserves.map((e) => (
              <li key={e.id}>
                <span>{e.name}</span>
                <Money value={bal.envelope.get(e.id) ?? 0} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

function AllocateForm() {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const { error, busy, run } = useAction();
  const envs = data.envelopes.filter((e) => !e.archivedAt && e.kind !== 'card_reserve');
  const [from, setFrom] = useState(UNASSIGNED);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [done, setDone] = useState<string | null>(null);

  if (envs.length === 0) return null;

  const opt = (id: string) => {
    if (id === UNASSIGNED) return `未分配（${bal.unassigned.toLocaleString()}）`;
    const e = envs.find((x) => x.id === id)!;
    return `${e.name}（${(bal.envelope.get(e.id) ?? 0).toLocaleString()}）`;
  };
  const ids = [UNASSIGNED, ...envs.map((e) => e.id)];

  return (
    <Card title="分配／調撥">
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
      <AmountInput value={amount} onChange={setAmount} />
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
            }),
          );
          if (ok) {
            setAmount('');
            setDone(`已移動 $${amt.toLocaleString()}`);
          }
        }}
      >
        確認移動
      </button>
    </Card>
  );
}

function AddEnvelope() {
  const svc = useService();
  const { error, busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<EnvelopeKind>('spending');

  if (!open) {
    return (
      <button className="link" onClick={() => setOpen(true)}>
        ＋ 新增
      </button>
    );
  }
  return (
    <div className="inline-form">
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="名稱，例如：餐費" autoFocus />
      <select value={kind} onChange={(e) => setKind(e.target.value as EnvelopeKind)}>
        <option value="spending">用途</option>
        <option value="piggy">無目的撲滿</option>
      </select>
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
