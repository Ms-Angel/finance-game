import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ACCOUNT_ICON,
  AmountInput,
  Chip,
  ErrorText,
  Money,
  parseAmount,
  useAction,
  useBalances,
  useLedger,
  useService,
} from './common';

type Mode = 'expense' | 'income' | 'transfer';
const LAST_ACCOUNT_KEY = 'fg.lastExpenseAccount';
const DEV = new URLSearchParams(location.search).has('dev');

/** 快速記帳抽屜：支出／收入／轉帳。 */
export function QuickEntry({ onClose, onSaved }: { onClose: () => void; onSaved: (msg: string) => void }) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const { error, busy, run } = useAction();

  const accounts = data.accounts.filter((a) => !a.archivedAt);
  const cashLike = accounts.filter((a) => a.kind !== 'credit_card');
  const spendEnvs = data.envelopes.filter((e) => !e.archivedAt && e.kind !== 'card_reserve');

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

  if (accounts.length === 0) {
    return (
      <Sheet onClose={onClose}>
        <p>請先到「帳戶卡費」新增帳戶。</p>
      </Sheet>
    );
  }

  async function save() {
    const memoOrUndef = memo.trim() || undefined;
    const ok = await run(async () => {
      if (!accountId) throw new Error('請選擇帳戶');
      if (mode === 'expense') {
        await svc.expense({ accountId, envelopeId, amount: amt, date, memo: memoOrUndef });
        localStorage.setItem(LAST_ACCOUNT_KEY, accountId);
      } else if (mode === 'income') {
        await svc.income({ accountId, amount: amt, date, memo: memoOrUndef });
      } else {
        if (!toAccountId) throw new Error('請選擇轉入帳戶');
        await svc.transfer({ fromAccountId: accountId, toAccountId, amount: amt, date, memo: memoOrUndef });
      }
    });
    if (!ok) return;
    if (DEV) {
      const secs = ((performance.now() - openedAt.current) / 1000).toFixed(1);
      console.info(`[quick-entry] ${secs}s, ${clicks.current} taps`);
    }
    const label = mode === 'expense' ? `已記下${envName} $${amt.toLocaleString()}` : mode === 'income' ? `收入 $${amt.toLocaleString()} 已入帳` : `已轉帳 $${amt.toLocaleString()}`;
    onSaved(DEV ? `${label}（${((performance.now() - openedAt.current) / 1000).toFixed(1)}s／${clicks.current} 次點擊）` : label);
  }

  const accountChoices = mode === 'expense' ? accounts : cashLike;

  return (
    <Sheet onClose={onClose}>
      <div className="segmented">
        {(
          [
            ['expense', '支出'],
            ['income', '收入'],
            ['transfer', '轉帳'],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            className={mode === m ? 'active' : ''}
            onClick={() => {
              setMode(m);
              if (m !== 'expense' && account?.kind === 'credit_card') setAccountId(cashLike[0]?.id);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <label className="field-label" htmlFor="qe-amount">金額</label>
      <AmountInput id="qe-amount" value={amount} onChange={setAmount} autoFocus />

      {mode === 'expense' && (
        <>
          <div className="field-label">支出用途</div>
          <div className="chips">
            {spendEnvs.map((e) => (
              <Chip key={e.id} active={envelopeId === e.id} onClick={() => setEnvelopeId(e.id)}>
                {e.name} <Money value={bal.envelope.get(e.id) ?? 0} className="chip-num" />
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
        </>
      )}

      {mode === 'expense' && account?.kind === 'credit_card' && (
        <p className="hint">
          刷卡當下會占用【{envName}】預算 ${amt.toLocaleString()}，並移入【{account.name}】待繳卡費準備。之後繳卡費不會再扣一次預算。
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
        儲存這筆{mode === 'expense' ? '支出' : mode === 'income' ? '收入' : '轉帳'}
      </button>
    </Sheet>
  );
}

function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label="快速記帳" onClick={(e) => e.stopPropagation()}>
        <button className="sheet-handle" aria-label="關閉" onClick={onClose} />
        {children}
      </div>
    </div>
  );
}
