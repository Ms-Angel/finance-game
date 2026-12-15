import { useEffect, useRef, useState } from 'react';
import { cardReserve } from '../core/cardHolds';
import { withTransactions } from '../core/holds';
import { makeExpense } from '../core/ledger';
import type { LedgerData } from '../core/types';
import { cardFeeLabel, HoldsChange, TransferSource, transferEnvelope, useHolds } from './AccountHolds';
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
import { remainingFor } from '../core/week';
import { envIcon } from './icons';

type Mode = 'expense' | 'income' | 'transfer' | 'refund';
const LAST_ACCOUNT_KEY = 'fg.lastExpenseAccount';
const DEV = new URLSearchParams(location.search).has('dev');

/** 快速記帳抽屜：支出（含信用卡分期）／收入／轉帳／退款。 */
function CardSwipePreview({ cardId, envelopeId, amount, date }: { cardId: string; envelopeId?: string; amount: number; date: string }) {
  const data = useLedger();
  if (amount <= 0) return null;
  let after: LedgerData;
  try {
    const tx = makeExpense(data, { id: 'preview', date, now: new Date().toISOString() }, { accountId: cardId, envelopeId, amount });
    after = withTransactions(data, [tx]);
  } catch {
    return null;
  }
  const cr = cardReserve(after, cardId);
  return (
    <div className="source-line small" role="status">
      <strong>刷卡後</strong>
      <HoldsChange before={data} after={after} />
      <span>
        已留 ${cr.heldTotal.toLocaleString()}
        {cr.short > 0 ? `、還差 $${cr.short.toLocaleString()}（存檔後可在「帳務 → 帳戶與卡費」選從哪裡補）` : '，卡費都備妥了'}
      </span>
    </div>
  );
}

export function QuickEntry({ onClose, onSaved }: { onClose: () => void; onSaved: (msg: string) => void }) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const { error, busy, run } = useAction();

  const accounts = data.accounts.filter((a) => !a.archivedAt);
  const cashLike = accounts.filter((a) => a.kind !== 'credit_card');
  // 支出、退款只列消費分帳；撲滿與儲蓄目標不出現在一般支出選單
  const spendEnvs = data.envelopes.filter((e) => !e.archivedAt && e.kind === 'spending').sort((a, b) => a.order - b.order);
  const period = svc.currentPeriod();

  const [mode, setMode] = useState<Mode>('expense');
  const [amount, setAmount] = useState('');
  const [envelopeId, setEnvelopeId] = useState<string | undefined>(undefined);
  const [accountId, setAccountId] = useState<string | undefined>(() => {
    const last = localStorage.getItem(LAST_ACCOUNT_KEY);
    return accounts.find((a) => a.id === last)?.id ?? accounts[0]?.id;
  });
  const [toAccountId, setToAccountId] = useState<string | undefined>(cashLike[1]?.id);
  const [date, setDate] = useState(svc.today());
  const [memo, setMemo] = useState('');
  const [installments, setInstallments] = useState(false);
  const [sourceEnv, setSourceEnv] = useState<string | undefined>(undefined);
  const view = useHolds();
  const [count, setCount] = useState('3');

  // 開發模式：記錄從開啟到送出的秒數與點擊次數
  const openedAt = useRef(performance.now());
  const clicks = useRef(0);
  useEffect(() => {
    if (!DEV) return;
    const h = () => (clicks.current += 1);
    window.addEventListener('pointerdown', h);
    return () => window.removeEventListener('pointerdown', h);
  }, []);

  const account = accounts.find((a) => a.id === accountId);
  const envName = spendEnvs.find((e) => e.id === envelopeId)?.name ?? '未分配';
  const amt = parseAmount(amount);
  const n = Number.parseInt(count, 10) || 0;
  const isInstallment = mode === 'expense' && installments && account?.kind === 'credit_card';

  if (accounts.length === 0) {
    return (
      <Sheet onClose={onClose}>
        <p>請先到「帳務 → 帳戶與卡費」新增帳戶。</p>
      </Sheet>
    );
  }

  async function save() {
    const memoOrUndef = memo.trim() || undefined;
    const ok = await run(async () => {
      if (!accountId) throw new Error('請選擇帳戶');
      if (mode === 'expense' && isInstallment) {
        if (!envelopeId) throw new Error('分期消費請選擇用途分帳');
        await svc.installmentPurchase({ cardAccountId: accountId, envelopeId, total: amt, count: n, date, memo: memoOrUndef });
        localStorage.setItem(LAST_ACCOUNT_KEY, accountId);
      } else if (mode === 'expense') {
        await svc.expense({ accountId, envelopeId, amount: amt, date, memo: memoOrUndef });
        localStorage.setItem(LAST_ACCOUNT_KEY, accountId);
      } else if (mode === 'refund') {
        await svc.refund({ accountId, envelopeId, amount: amt, date, memo: memoOrUndef });
      } else if (mode === 'income') {
        await svc.income({ accountId, amount: amt, date, memo: memoOrUndef });
      } else {
        if (!toAccountId) throw new Error('請選擇轉入帳戶');
        await svc.transfer({ fromAccountId: accountId, toAccountId, amount: amt, date, memo: memoOrUndef, ...transferEnvelope(view, accountId, amt, sourceEnv) });
      }
    });
    if (!ok) return;
    if (DEV) {
      const secs = ((performance.now() - openedAt.current) / 1000).toFixed(1);
      console.info(`[quick-entry] ${secs}s, ${clicks.current} taps`);
    }
    const label = isInstallment
      ? `已記下分期 ${amt.toLocaleString()}（${n} 期），每期入帳時才占用${envName}預算`
      : mode === 'refund'
        ? `退款 ${amt.toLocaleString()} 已入帳`
        : mode === 'expense' ? `已記下${envName} ${amt.toLocaleString()}` : mode === 'income' ? `收入 $${amt.toLocaleString()} 已入帳` : `已轉帳 $${amt.toLocaleString()}`;
    onSaved(DEV ? `${label}（${((performance.now() - openedAt.current) / 1000).toFixed(1)}s／${clicks.current} 次點擊）` : label);
  }

  const accountChoices = mode === 'expense' || mode === 'refund' ? accounts : cashLike;

  return (
    <Sheet onClose={onClose}>
      <div className="segmented">
        {(
          [
            ['expense', '支出'],
            ['income', '收入'],
            ['transfer', '轉帳'],
            ['refund', '退款'],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            className={mode === m ? 'active' : ''}
            onClick={() => {
              setMode(m);
              if (m !== 'expense' && m !== 'refund' && account?.kind === 'credit_card') setAccountId(cashLike[0]?.id);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <label className="field-label" htmlFor="qe-amount">金額</label>
      <AmountInput id="qe-amount" value={amount} onChange={setAmount} autoFocus />

      {(mode === 'expense' || mode === 'refund') && (
        <>
          <div className="field-label">{mode === 'refund' ? '退回哪個日常預算' : '花在哪個日常預算（支出只列消費分帳）'}</div>
          <div className="chips">
            {spendEnvs.map((e) => (
              <Chip key={e.id} active={envelopeId === e.id} onClick={() => setEnvelopeId(e.id)}>
                <span className="chip-icon" aria-hidden>{envIcon(e)}</span> {e.name}{' '}
                {(() => {
                  const left = remainingFor(data, period, e.id);
                  return left === undefined ? (
                    <Money value={bal.envelope.get(e.id) ?? 0} className="chip-num" />
                  ) : (
                    <span className={`chip-left ${left < 0 ? 'neg' : ''}`}>{left < 0 ? '超出' : '剩'}${Math.abs(left).toLocaleString()}</span>
                  );
                })()}
              </Chip>
            ))}
            <Chip active={!envelopeId} onClick={() => setEnvelopeId(undefined)}>
              未分配 <Money value={bal.unassigned} className="chip-num" />
            </Chip>
          </div>
        </>
      )}

      <div className="field-label">{mode === 'transfer' ? '從' : mode === 'income' ? '存入' : '付款帳戶'}</div>
      <div className="chips">
        {accountChoices.map((a) => (
          <Chip key={a.id} active={accountId === a.id} onClick={() => setAccountId(a.id)}>
            {ACCOUNT_ICON[a.kind]} {a.name}
          </Chip>
        ))}
      </div>

      {mode === 'transfer' && (
        <>
          <div className="field-label">轉入</div>
          <div className="chips">
            {cashLike
              .filter((a) => a.id !== accountId)
              .map((a) => (
                <Chip key={a.id} active={toAccountId === a.id} onClick={() => setToAccountId(a.id)}>
                  {ACCOUNT_ICON[a.kind]} {a.name}
                </Chip>
              ))}
          </div>
          <TransferSource fromAccountId={accountId} toAccountId={toAccountId} amount={amt} envelopeId={sourceEnv} onEnvelope={setSourceEnv} />
        </>
      )}

      {mode === 'expense' && account?.kind === 'credit_card' && (
        <>
          <div className="chips">
            <Chip active={!installments} onClick={() => setInstallments(false)}>
              一次付清
            </Chip>
            <Chip active={installments} onClick={() => setInstallments(true)}>
              分期
            </Chip>
            {installments && (
              <label className="inline-count">
                <input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/[^0-9]/g, '').slice(0, 2))} /> 期
              </label>
            )}
          </div>
          {isInstallment ? (
            <p className="hint">
              每期約 ${Math.floor(amt / Math.max(n, 1)).toLocaleString()}，在每期帳單入帳那週才占用【{envName}】預算；購買當下和之後繳卡費都不會再扣。
              {!account.card?.statementDay && ' 請先到「帳務 → 帳戶與卡費」設定這張卡的結帳日。'}
            </p>
          ) : (
            <>
              <p className="hint">
                刷卡當下記一筆【{envName}】支出 ${amt.toLocaleString()}；銀行餘額不變，用途的錢轉成「{cardFeeLabel(account.name)}」。之後繳卡費不會再記一次支出。
              </p>
              <CardSwipePreview cardId={account.id} envelopeId={envelopeId} amount={amt} date={date} />
            </>
          )}
        </>
      )}
      {mode === 'refund' && (
        <p className="hint">
          {account?.kind === 'credit_card'
            ? `卡債減少 ${amt.toLocaleString()}，預算還回【${envName}】。分期消費的退款請到「帳務 → 帳戶與卡費」的分期項目處理。`
            : `退款存入【${account?.name ?? ''}】，預算還回【${envName}】。`}
        </p>
      )}

      <div className="row">
        <label className="grow">
          <span className="field-label">日期</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="grow">
          <span className="field-label">備註</span>
          <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="選填" maxLength={60} />
        </label>
      </div>

      <ErrorText error={error} />
      <button className="primary block" disabled={busy || amt <= 0} onClick={save}>
        ✓ 儲存這筆{mode === 'expense' ? (isInstallment ? '分期' : '支出') : mode === 'income' ? '收入' : mode === 'refund' ? '退款' : '轉帳'}（回到小屋）
      </button>
    </Sheet>
  );
}
