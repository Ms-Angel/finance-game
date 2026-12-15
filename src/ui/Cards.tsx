import { useState } from 'react';
import { billedOf, cardStatus, isLivePlan, payableOn, paymentKind, refundedOf, unbilledOf } from '../core/card';
import { addDays, shortDate } from '../core/dates';
import type { Account, InstallmentPlan } from '../core/types';
import {
  ACCOUNT_ICON,
  AmountInput,
  Chip,
  ErrorText,
  Money,
  parseAmount,
  Sheet,
  useAction,
  useBalances,
  useLedger,
  useService,
} from './common';

/** 帳戶頁的信用卡區塊：本期待繳／未來待付分期／總未清償三區分離，另列未出帳刷卡。 */
export function CardPanel({ card, onEdit }: { card: Account; onEdit: () => void }) {
  const data = useLedger();
  const svc = useService();
  const st = cardStatus(data, card.id, svc.today());
  const plans = data.installments.filter((p) => p.cardAccountId === card.id && isLivePlan(data, p) && !p.closedAt);
  const [daysOpen, setDaysOpen] = useState(false);

  return (
    <div className="credit">
      <div className="credit-head">
        <span>💳 {card.name}</span>
        <span className="small">
          {card.card?.dueDay ? `${card.card.dueDay} 日繳款` : ''}
          <button className="link light" onClick={onEdit}>
            修改
          </button>
        </span>
      </div>
      <div className="credit-body">
        <p className="muted small">
          {card.card?.statementDay ? (
            <>每月 {card.card.statementDay} 號結帳{card.card.dueDay ? `、${card.card.dueDay} 號繳款` : ''}・</>
          ) : (
            '還沒設定結帳日・'
          )}
          <button className="link" onClick={() => setDaysOpen(true)}>
            設定
          </button>
        </p>
        <div className="debt-tiles">
          <div className="tile due">
            <small>1. 本期待繳{st.dueDate ? `（${shortDate(st.dueDate)} 前）` : ''}</small>
            <Money value={st.billedDue} className="tile-num" />
          </div>
          <div className="tile future">
            <small>2. 未來待付分期</small>
            <Money value={st.futureInstallments} className="tile-num" />
          </div>
        </div>
        {st.newCharges > 0 && (
          <p className="unbilled small">
            另有未出帳刷卡 <Money value={st.newCharges} />（下期帳單才出現）
          </p>
        )}
        <div className="debt-total">
          <span>3. 總未清償卡債（1＋{st.newCharges > 0 ? '未出帳＋' : ''}2）</span>
          <Money value={st.debt} />
        </div>
        <p className="muted small">
          待繳卡費準備 <Money value={st.reserve} />（刷卡時自動從用途移入）
        </p>
        {st.shortfall > 0 && <p className="error small">本期待繳比準備多 ${st.shortfall.toLocaleString()}，繳費時要選擇從哪裡補。</p>}
        {plans.length > 0 && (
          <ul className="list">
            {plans.map((p) => (
              <PlanRow key={p.id} plan={p} />
            ))}
          </ul>
        )}
        {st.payable > 0 && <PayCard cardId={card.id} />}
        <p className="hint center">繳卡費只清償卡債，不會重複扣除各分帳預算。</p>
      </div>
      {daysOpen && <CardDays card={card} onClose={() => setDaysOpen(false)} />}
    </div>
  );
}

function CardDays({ card, onClose }: { card: Account; onClose: () => void }) {
  const svc = useService();
  const { error, busy, run } = useAction();
  const [sd, setSd] = useState(String(card.card?.statementDay ?? ''));
  const [dd, setDd] = useState(String(card.card?.dueDay ?? ''));
  const num = (v: string) => (v ? Number.parseInt(v, 10) : undefined);
  return (
    <Sheet onClose={onClose} label="結帳日">
      <h2 className="sheet-title">{card.name} 的結帳日與繳款日</h2>
      <div className="row">
        <label className="grow">
          <span className="field-label">每月結帳日</span>
          <input inputMode="numeric" value={sd} onChange={(e) => setSd(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="例：5" />
        </label>
        <label className="grow">
          <span className="field-label">每月繳款日</span>
          <input inputMode="numeric" value={dd} onChange={(e) => setDd(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="例：20" />
        </label>
      </div>
      <p className="hint">月份沒有那天時（例如 31 號）以月底計算。設定結帳日後才能使用分期。</p>
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy}
        onClick={async () => {
          if (await run(() => svc.setCardDays(card.id, num(sd), num(dd)))) onClose();
        }}
      >
        儲存
      </button>
    </Sheet>
  );
}

function PlanRow({ plan }: { plan: InstallmentPlan }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const [open, setOpen] = useState<null | 'menu' | 'refund' | 'payoff'>(null);
  const [amount, setAmount] = useState('');
  const billedCount = plan.schedule.filter((s) => s.billedTxId).length;
  const next = plan.schedule.find((s) => !s.billedTxId && s.amount > 0);
  const env = data.envelopes.find((e) => e.id === plan.envelopeId)?.name ?? '?';
  const left = unbilledOf(plan);
  const refundMax = plan.total - refundedOf(data, plan);
  return (
    <li className="plan-row">
      <button className="tx-row" onClick={() => setOpen(open ? null : 'menu')}>
        <span>
          分期項目：{plan.memo ?? '分期'}（已入帳 {billedCount}/{plan.count} 期）・{env}
          <small className="muted">
            <br />
            每期約 ${Math.round(plan.total / plan.count).toLocaleString()}（已入帳 <Money value={billedOf(plan)} />・待付{' '}
            {plan.schedule.filter((x) => !x.billedTxId && x.amount > 0).length} 期，逐期入帳）
            {next ? `・下期 ${shortDate(next.billDate)} ${next.amount.toLocaleString()}` : ''}
          </small>
        </span>
        <Money value={left} />
      </button>
      {open === 'menu' && (
        <div className="row">
          <button className="secondary" onClick={() => setOpen('payoff')}>
            提前清償
          </button>
          <button className="secondary" onClick={() => setOpen('refund')}>
            退款
          </button>
        </div>
      )}
      {open === 'payoff' && (
        <div className="confirm-box">
          <p>
            剩下 ${left.toLocaleString()} 今天一次轉成本期待繳，這週會一次占用【{env}】預算 ${left.toLocaleString()}。
          </p>
          <ErrorText error={error} />
          <div className="row">
            <button className="secondary" onClick={() => setOpen(null)}>
              取消
            </button>
            <button className="primary" disabled={busy} onClick={async () => (await run(() => svc.earlyPayoff(plan.id))) && setOpen(null)}>
              確認清償
            </button>
          </div>
        </div>
      )}
      {open === 'refund' && (
        <div className="inline-form">
          <AmountInput value={amount} onChange={setAmount} autoFocus />
          <p className="hint">
            最多 ${refundMax.toLocaleString()}。先抵掉還沒入帳的期數，超過的部分把預算還給【{env}】。
          </p>
          <ErrorText error={error} />
          <div className="row">
            <button className="secondary" onClick={() => setOpen(null)}>
              取消
            </button>
            <button
              className="primary"
              disabled={busy || parseAmount(amount) <= 0}
              onClick={async () => (await run(() => svc.installmentRefund(plan.id, parseAmount(amount)))) && setOpen(null)}
            >
              確認退款
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

const UNASSIGNED = 'unassigned';

/**
 * 繳卡費：分成「本期繳款」與「提前還款」兩個入口。
 * 可繳額依繳款日期計算（那天之後才刷的卡不算），選好付款帳戶後預覽銀行餘額與卡債的前後差額。
 * 超過待繳卡費準備時要選擇從哪個分帳或未分配補足（D4）。
 */
function PayCard({ cardId }: { cardId: string }) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const today = svc.today();
  const { error, busy, run } = useAction();
  const cashLike = data.accounts.filter((a) => !a.archivedAt && a.kind !== 'credit_card');
  const envs = data.envelopes.filter((e) => !e.archivedAt && e.kind !== 'card_reserve');
  const [mode, setMode] = useState<null | 'billed' | 'early'>(null);
  const [date, setDate] = useState(today);
  const [from, setFrom] = useState(cashLike.find((a) => a.kind === 'bank')?.id ?? cashLike[0]?.id);
  const [amount, setAmount] = useState('');
  const [cover, setCover] = useState(UNASSIGNED);
  const card = data.accounts.find((a) => a.id === cardId)!;
  const now = payableOn(data, cardId, today);
  const on = payableOn(data, cardId, date);
  const st = cardStatus(data, cardId, '9999-12-31');
  const amt = parseAmount(amount);
  const reserve = Math.max(0, st.reserve);
  const short = Math.max(0, amt - reserve);
  const fromBal = from ? (bal.account.get(from) ?? 0) : 0;
  const debt = st.debt;
  const fromName = cashLike.find((a) => a.id === from)?.name ?? '';
  const open = (m: 'billed' | 'early') => {
    setMode(m);
    setDate(today);
    setAmount(String(m === 'billed' ? now.billed : now.total));
  };

  if (!mode) {
    return (
      <div className="pay-choices">
        <button className="primary block card-pay" disabled={now.billed <= 0} onClick={() => open('billed')}>
          {now.billed > 0 ? `本期繳款 $${now.billed.toLocaleString()}` : '本期待繳 $0，不用繳'}
        </button>
        {now.early > 0 && (
          <button className="secondary block" onClick={() => open('early')}>
            提前還款（未出帳 ${now.early.toLocaleString()}）
          </button>
        )}
      </div>
    );
  }
  const max = mode === 'billed' ? on.total : on.total;
  const kind = paymentKind(on.billed, amt);
  const over = amt > max;
  return (
    <div className="inline-form pay-form">
      <strong>{mode === 'billed' ? '本期繳款' : '提前還款'}・{card.name}</strong>
      <label>
        <span className="field-label">繳款日期</span>
        <input type="date" value={date} max={today} min={addDays(today, -60)} onChange={(e) => e.target.value && setDate(e.target.value)} />
      </label>
      <p className="muted small">
        {shortDate(date)} 當天：本期待繳 ${on.billed.toLocaleString()}・未出帳 ${on.early.toLocaleString()}
        {date < today ? '（之後才刷的卡不算進這天）' : ''}
      </p>
      <span className="field-label">付款帳戶</span>
      <div className="chips">
        {cashLike.map((a) => (
          <Chip key={a.id} active={from === a.id} onClick={() => setFrom(a.id)}>
            {ACCOUNT_ICON[a.kind]} {a.name}
          </Chip>
        ))}
      </div>
      <AmountInput value={amount} onChange={setAmount} />
      {amt > 0 && !over && from && (
        <div className="pay-preview" role="status">
          <small className="muted">
            這筆是「{kind}」：{fromName} → {card.name}
          </small>
          <div className="pay-line">
            <span>{fromName}餘額</span>
            <span>
              ${fromBal.toLocaleString()} → <strong>${(fromBal - amt).toLocaleString()}</strong>
            </span>
            <span className="neg">−${amt.toLocaleString()}</span>
          </div>
          <div className="pay-line">
            <span>{card.name}卡債</span>
            <span>
              ${debt.toLocaleString()} → <strong>${(debt - amt).toLocaleString()}</strong>
            </span>
            <span className="good">−${amt.toLocaleString()}</span>
          </div>
          <small className="muted">
            待繳卡費準備用掉 ${Math.min(amt, reserve).toLocaleString()}
            {short > 0 ? `，其餘 $${short.toLocaleString()} 從下面選的地方補` : ''}，不會重複扣用途預算。
          </small>
        </div>
      )}
      {over && <p className="error">{shortDate(date)} 最多可繳 ${max.toLocaleString()}</p>}
      {short > 0 && !over && (
        <label>
          <span className="field-label">準備只有 ${reserve.toLocaleString()}，缺口 ${short.toLocaleString()} 從哪裡補</span>
          <select value={cover} onChange={(e) => setCover(e.target.value)}>
            <option value={UNASSIGNED}>未分配（{bal.unassigned.toLocaleString()}）</option>
            {envs.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}（{(bal.envelope.get(e.id) ?? 0).toLocaleString()}）
              </option>
            ))}
          </select>
        </label>
      )}
      <ErrorText error={error} />
      <div className="row">
        <button className="secondary" onClick={() => setMode(null)}>
          取消
        </button>
        <button
          className="primary"
          disabled={busy || !from || amt <= 0 || over}
          onClick={async () => {
            if (await run(() => svc.payCard({ fromAccountId: from!, cardAccountId: cardId, amount: amt, date, coverFrom: short ? cover : undefined })))
              setMode(null);
          }}
        >
          確認{kind}
        </button>
      </div>
    </div>
  );
}
