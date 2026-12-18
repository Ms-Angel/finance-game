import { useMemo, useState } from 'react';
import { computeHolds, heldIn, holdsDiff, type HoldView } from '../core/holds';
import { isCashLike } from '../core/ledger';
import type { Envelope, LedgerData } from '../core/types';
import { ACCOUNT_ICON, AmountInput, Chip, ErrorText, Money, parseAmount, Sheet, useAction, useBalances, useLedger, useService } from './common';
import { envIcon } from './icons';
import { envelopeLabel } from '../core/manage';

export function useHolds(): HoldView {
  const data = useLedger();
  return useMemo(() => computeHolds(data), [data]);
}

/** 「已留作玉山卡費」：卡名已經以「卡」結尾就不重複。 */
export function cardFeeLabel(cardName: string) {
  return `已留作${cardName.endsWith('卡') ? cardName : cardName + '卡'}費`;
}

/** 用途名稱；待繳卡費準備顯示成「已留作某卡費」。 */
export function holdName(data: LedgerData, e: Envelope): string {
  if (e.kind !== 'card_reserve') return envelopeLabel(e, data.envelopes);
  const card = data.accounts.find((a) => a.id === e.cardAccountId);
  return cardFeeLabel(card?.name ?? '信用卡');
}

const fmt = (n: number) => n.toLocaleString();

/** 現金帳戶說「現金餘額」，銀行帳戶說「銀行餘額」。 */
export const balanceWord = (a?: { kind: string }) => (a?.kind === 'cash' ? '現金餘額' : '銀行餘額');
/** 「生活銀行餘額」「錢包現金餘額」；名稱已以現金／銀行結尾就不重複。 */
export function balanceLabel(a: { name: string; kind: string }) {
  const w = balanceWord(a);
  return a.name.endsWith(w.slice(0, 2)) ? `${a.name}餘額` : a.name + w;
}

/** 某帳戶的用途明細：各用途＋待安排＝銀行餘額。 */
export function accountBreakdown(data: LedgerData, view: HoldView, accountId: string) {
  const m = view.byAccount.get(accountId) ?? new Map<string, number>();
  const items = data.envelopes
    .map((e) => ({ envelope: e, amount: m.get(e.id) ?? 0 }))
    .filter((x) => x.amount !== 0)
    .sort((a, b) => (a.envelope.kind === 'card_reserve' ? 1 : 0) - (b.envelope.kind === 'card_reserve' ? 1 : 0) || a.envelope.order - b.envelope.order);
  return { items, free: view.free.get(accountId) ?? 0 };
}

/** 帳戶明細：用途怎麼分、待安排多少，並可以在這個帳戶裡安排用途。 */
export function AccountDetail({ accountId, onClose, onEdit }: { accountId: string; onClose: () => void; onEdit: () => void }) {
  const data = useLedger();
  const bal = useBalances();
  const view = useHolds();
  const account = data.accounts.find((a) => a.id === accountId)!;
  const total = bal.account.get(accountId) ?? 0;
  const { items, free } = accountBreakdown(data, view, accountId);
  const equation = [...items.map((x) => `${holdName(data, x.envelope)} ${fmt(x.amount)}`), `待安排 ${fmt(free)}`].join('＋');
  return (
    <Sheet onClose={onClose} label={`${account.name}的用途明細`}>
      <h2 className="sheet-title">
        {ACCOUNT_ICON[account.kind]} {account.name}
      </h2>
      <div className="hold-total">
        <span>{balanceWord(account)}</span>
        <Money value={total} className="hero-num green" />
      </div>
      <p className="hold-equation">
        {equation}＝<strong>{fmt(total)}</strong> 元
      </p>
      <ul className="list hold-list">
        {items.map((x) => (
          <li key={x.envelope.id} className={x.envelope.kind === 'card_reserve' ? 'reserve' : ''}>
            <span>
              {x.envelope.kind === 'card_reserve' ? '💳' : envIcon(x.envelope)} {holdName(data, x.envelope)}
              {x.amount < 0 && <small className="error"> 超出這個帳戶裡的金額，可從待安排補</small>}
            </span>
            <Money value={x.amount} />
          </li>
        ))}
        <li className="free">
          <span>待安排</span>
          <Money value={free} />
        </li>
      </ul>
      <p className="hint">調整用途只改變這個帳戶裡的分法，{balanceWord(account)}不變；實際付款或轉帳才會改變{balanceWord(account)}。</p>
      <ArrangeInAccount accountId={accountId} />
      <button className="link" onClick={onEdit}>
        修改、封存或刪除帳戶
      </button>
    </Sheet>
  );
}

const FREE = '';

/** 在某個帳戶裡安排用途：從待安排或某個用途，移到另一個用途（或回到待安排）。 */
export function ArrangeInAccount({ accountId, onDone }: { accountId: string; onDone?: (msg: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const view = useHolds();
  const { error, busy, run } = useAction();
  const account = data.accounts.find((a) => a.id === accountId)!;
  const envs = data.envelopes.filter((e) => !e.archivedAt && e.kind !== 'card_reserve').sort((a, b) => a.order - b.order);
  const [from, setFrom] = useState(FREE);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const amt = parseAmount(amount);
  const avail = (id: string) => (id === FREE ? (view.free.get(accountId) ?? 0) : heldIn(view, accountId, id));
  const label = (id: string) => (id === FREE ? '待安排' : envs.find((e) => e.id === id)?.name ?? '');
  const ok = to !== '' && to !== from && amt > 0;
  return (
    <div className="inline-form">
      <strong>在{account.name}裡安排用途</strong>
      <div className="row">
        <label className="grow">
          <span className="field-label">從</span>
          <select value={from} onChange={(e) => setFrom(e.target.value)} aria-label="從哪裡移出">
            <option value={FREE}>待安排（{fmt(avail(FREE))}）</option>
            {envs
              .filter((e) => avail(e.id) > 0)
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {envelopeLabel(e, data.envelopes)}（{fmt(avail(e.id))}）
                </option>
              ))}
          </select>
        </label>
        <label className="grow">
          <span className="field-label">到</span>
          <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="移到哪個用途">
            <option value="">請選擇</option>
            {from !== FREE && <option value={FREE}>待安排</option>}
            {envs
              .filter((e) => e.id !== from)
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {envelopeLabel(e, data.envelopes)}（{fmt(avail(e.id))}）
                </option>
              ))}
          </select>
        </label>
      </div>
      <AmountInput value={amount} onChange={setAmount} />
      {ok && (
        <p className="source-line small" role="status">
          {account.name}：{label(from)} {fmt(avail(from))} → {fmt(avail(from) - amt)}、{label(to)} {fmt(avail(to))} → {fmt(avail(to) + amt)}
          ・銀行餘額不變
        </p>
      )}
      <ErrorText error={error} />
      {done && <p className="ok">{done}</p>}
      <button
        className="primary block"
        disabled={busy || !ok}
        onClick={async () => {
          const success = await run(() =>
            svc.allocate({ accountId, fromEnvelopeId: from || undefined, toEnvelopeId: to || undefined, amount: amt }),
          );
          if (success) {
            const msg = `已在${account.name}把 $${fmt(amt)} 從${label(from)}移到${label(to)}`;
            setAmount('');
            setDone(msg);
            onDone?.(msg);
          }
        }}
      >
        確認安排
      </button>
    </div>
  );
}

/** 舊資料升級後，無法判定放在哪個帳戶的用途金額：原金額保留，由使用者指定。 */
export function UnheldCard() {
  const data = useLedger();
  const view = useHolds();
  // 卡費預留未歸屬的部分在信用卡區塊顯示為「還差」；刷卡超出用途的部分與它成對，補足時一起抵銷
  const rows = data.envelopes.filter((e) => e.kind !== 'card_reserve' && (view.unheld.get(e.id) ?? 0) > 0);
  const [open, setOpen] = useState<string | null>(null);
  if (!rows.length) return null;
  return (
    <section className="card unheld-card">
      <strong>待確認歸屬</strong>
      <p className="muted small">
        這些用途的錢是升級前記的，App 無法判定放在哪個帳戶。金額都保留著，請指定實際在哪個帳戶，各帳戶的用途明細才會完整。
      </p>
      <ul className="list">
        {rows.map((e) => (
          <li key={e.id}>
            <span className="grow">
              {e.kind === 'card_reserve' ? '💳' : envIcon(e)} {holdName(data, e)}
            </span>
            <Money value={view.unheld.get(e.id) ?? 0} />
            {(view.unheld.get(e.id) ?? 0) > 0 && (
              <button className="link small" onClick={() => setOpen(open === e.id ? null : e.id)}>
                指定帳戶
              </button>
            )}
            {open === e.id && <AssignHold envelope={e} onDone={() => setOpen(null)} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function AssignHold({ envelope, onDone }: { envelope: Envelope; onDone: () => void }) {
  const data = useLedger();
  const svc = useService();
  const view = useHolds();
  const { error, busy, run } = useAction();
  const cash = data.accounts.filter((a) => !a.archivedAt && isCashLike(a));
  const loose = view.unheld.get(envelope.id) ?? 0;
  const [acc, setAcc] = useState(cash[0]?.id ?? '');
  const [amount, setAmount] = useState(String(loose));
  const amt = parseAmount(amount);
  const free = view.free.get(acc) ?? 0;
  const name = cash.find((a) => a.id === acc)?.name ?? '';
  return (
    <div className="inline-form assign-form">
      <span className="field-label">{holdName(data, envelope)}放在哪個帳戶</span>
      <div className="chips">
        {cash.map((a) => (
          <Chip key={a.id} active={acc === a.id} onClick={() => setAcc(a.id)}>
            {ACCOUNT_ICON[a.kind]} {a.name}（待安排 {fmt(view.free.get(a.id) ?? 0)}）
          </Chip>
        ))}
      </div>
      <AmountInput value={amount} onChange={setAmount} />
      {amt > 0 && (
        <p className="source-line small" role="status">
          待確認 {fmt(loose)} → {fmt(loose - amt)}；{name}：{holdName(data, envelope)} {fmt(heldIn(view, acc, envelope.id))} →{' '}
          {fmt(heldIn(view, acc, envelope.id) + amt)}、待安排 {fmt(free)} → {fmt(free - amt)}・銀行餘額不變
        </p>
      )}
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy || amt <= 0 || !acc}
        onClick={async () => (await run(() => svc.assignHold({ envelopeId: envelope.id, accountId: acc, amount: amt }))) && onDone()}
      >
        確認指定
      </button>
    </div>
  );
}

/**
 * 轉帳的來源：預設從轉出帳戶的「待安排」。不夠時要選這次動用哪個用途，並在確認前顯示來源與去向。
 * 回傳要送出的 fromEnvelopeId／envelopeAmount（不需要時為 undefined）。
 */
export function TransferSource({
  fromAccountId,
  toAccountId,
  amount,
  envelopeId,
  onEnvelope,
}: {
  fromAccountId?: string;
  toAccountId?: string;
  amount: number;
  envelopeId?: string;
  onEnvelope: (id: string | undefined) => void;
}) {
  const data = useLedger();
  const bal = useBalances();
  const view = useHolds();
  if (!fromAccountId) return null;
  const from = data.accounts.find((a) => a.id === fromAccountId);
  const to = data.accounts.find((a) => a.id === toAccountId);
  if (!from) return null;
  const free = Math.max(0, view.free.get(fromAccountId) ?? 0);
  const short = Math.max(0, amount - free);
  const envs = data.envelopes.filter((e) => !e.archivedAt && e.kind !== 'card_reserve' && heldIn(view, fromAccountId, e.id) > 0);
  const env = envs.find((e) => e.id === envelopeId);
  const fromBal = bal.account.get(from.id) ?? 0;
  const toBal = to ? (bal.account.get(to.id) ?? 0) : 0;
  return (
    <div className="transfer-source">
      <p className="muted small">
        從【{from.name}】的待安排轉出（目前 ${fmt(free)}）
      </p>
      {short > 0 && (
        <>
          <p className="error small">
            待安排只有 ${fmt(free)}，還差 ${fmt(short)}，請選這次動用哪個用途
          </p>
          <div className="chips">
            {envs.map((e) => (
              <Chip key={e.id} active={envelopeId === e.id} onClick={() => onEnvelope(e.id)}>
                {envIcon(e)} {envelopeLabel(e, data.envelopes)} <Money value={heldIn(view, fromAccountId, e.id)} className="chip-num" />
              </Chip>
            ))}
            {envs.length === 0 && <span className="muted small">這個帳戶裡沒有可動用的用途。</span>}
          </div>
        </>
      )}
      {amount > 0 && to && (short === 0 || env) && (
        <div className="source-line small" role="status">
          <strong>確認來源與去向</strong>
          <ul className="impact-list">
            <li>
              {from.name}：{short > 0 ? `待安排 −${fmt(free)}、${env!.name} −${fmt(short)}` : `待安排 −${fmt(amount)}`}（{balanceWord(from)} {fmt(fromBal)} → {fmt(fromBal - amount)}）
            </li>
            <li>
              {to.name}：待安排 +{fmt(amount)}（{balanceWord(to)} {fmt(toBal)} → {fmt(toBal + amount)}）
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}

/** 轉帳要送出的用途來源（待安排夠用時不用）。 */
export function transferEnvelope(view: HoldView, fromAccountId: string | undefined, amount: number, envelopeId?: string) {
  if (!fromAccountId) return {};
  const short = Math.max(0, amount - Math.max(0, view.free.get(fromAccountId) ?? 0));
  return short > 0 && envelopeId ? { fromEnvelopeId: envelopeId, envelopeAmount: short } : {};
}

/** 交易寫入前後，各帳戶的銀行餘額、用途與待安排怎麼變（只列有變動的帳戶）。 */
export function HoldsChange({ before, after }: { before: LedgerData; after: LedgerData }) {
  const changes = holdsDiff(before, after);
  if (!changes.length) return null;
  const name = (id: string) => after.accounts.find((a) => a.id === id)?.name ?? '';
  const env = (id: string) => {
    const e = after.envelopes.find((x) => x.id === id);
    return e ? holdName(after, e) : '';
  };
  return (
    <ul className="impact-list holds-change">
      {changes.map((c) => (
        <li key={c.accountId}>
          <b className="acc-name">{name(c.accountId)}</b>：{balanceWord(after.accounts.find((a) => a.id === c.accountId))}{' '}
          {c.balance[0] === c.balance[1] ? `${fmt(c.balance[0])} 不變` : `${fmt(c.balance[0])} → ${fmt(c.balance[1])}`}
          {c.items.map((x) => (
            <span key={x.envelopeId}>
              ・{env(x.envelopeId)} {fmt(x.before)} → {fmt(x.after)}
            </span>
          ))}
          {c.free[0] !== c.free[1] && (
            <span>
              ・待安排 {fmt(c.free[0])} → {fmt(c.free[1])}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
