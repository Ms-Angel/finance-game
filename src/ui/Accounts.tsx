import { useState } from 'react';
import { openingBalanceOf } from '../core/edit';
import { reserveEnvelopeFor } from '../core/ledger';
import type { AccountKind } from '../core/types';
import {
  ACCOUNT_ICON,
  AmountInput,
  Card,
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

const KIND_LABEL: Record<AccountKind, string> = { cash: '現金', bank: '銀行', credit_card: '信用卡' };

export function Accounts() {
  const data = useLedger();
  const bal = useBalances();
  const accounts = data.accounts.filter((a) => !a.archivedAt);
  const cards = accounts.filter((a) => a.kind === 'credit_card');
  const cashLike = accounts.filter((a) => a.kind !== 'credit_card');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <>
      <h1 className="page-title">帳戶與卡費</h1>
      {notice && <p className="ok">{notice}</p>}
      {editingId && (
        <EditAccount
          accountId={editingId}
          onClose={() => setEditingId(null)}
          onDone={(msg) => {
            setEditingId(null);
            setNotice(msg);
          }}
        />
      )}

      <Card title="現金與銀行" action={<AddAccount />}>
        {cashLike.length === 0 && <p className="muted">尚未新增。</p>}
        <ul className="list">
          {cashLike.map((a) => (
            <li key={a.id}>
              <button className="tx-row" onClick={() => setEditingId(a.id)}>
                <span>
                  {ACCOUNT_ICON[a.kind]} {a.name} <small className="link-text">修改</small>
                </span>
                <Money value={bal.account.get(a.id) ?? 0} />
              </button>
            </li>
          ))}
          {cashLike.length > 0 && (
            <li className="total">
              <span>合計</span>
              <Money value={bal.cashTotal} />
            </li>
          )}
        </ul>
      </Card>

      <Card title="信用卡">
        {cards.length === 0 && <p className="muted">尚未新增信用卡。</p>}
        {cards.map((c) => {
          const debt = -(bal.account.get(c.id) ?? 0);
          const reserve = bal.envelope.get(reserveEnvelopeFor(data, c.id).id) ?? 0;
          return (
            <div key={c.id} className="card-block">
              <div className="card-head">
                <h3>💳 {c.name}</h3>
                <button className="link" onClick={() => setEditingId(c.id)}>
                  修改
                </button>
              </div>
              <div className="debt-grid">
                <span>目前欠款</span>
                <Money value={debt} className="debt" />
                <span>待繳卡費準備</span>
                <Money value={reserve} />
              </div>
              <p className="muted small">本期待繳、分期與未來應付將在 Week 02 依結帳日規則加入。</p>
              {debt > 0 && <PayCard cardId={c.id} debt={debt} reserve={reserve} />}
            </div>
          );
        })}
      </Card>
    </>
  );
}

function PayCard({ cardId, debt, reserve }: { cardId: string; debt: number; reserve: number }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const cashLike = data.accounts.filter((a) => !a.archivedAt && a.kind !== 'credit_card');
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(cashLike.find((a) => a.kind === 'bank')?.id ?? cashLike[0]?.id);
  const [amount, setAmount] = useState(String(Math.min(debt, reserve) || debt));
  const card = data.accounts.find((a) => a.id === cardId)!;
  const fromName = cashLike.find((a) => a.id === from)?.name ?? '';

  if (!open) {
    return (
      <button className="primary block" onClick={() => setOpen(true)}>
        繳交卡費（清償欠款）
      </button>
    );
  }
  return (
    <div className="inline-form">
      <div className="chips">
        {cashLike.map((a) => (
          <Chip key={a.id} active={from === a.id} onClick={() => setFrom(a.id)}>
            {ACCOUNT_ICON[a.kind]} {a.name}
          </Chip>
        ))}
      </div>
      <AmountInput value={amount} onChange={setAmount} />
      <p className="hint">
        從【{fromName}】轉出 ${parseAmount(amount).toLocaleString()} 清償【{card.name}】，這筆<strong>不會</strong>重複扣除用途預算。
      </p>
      <ErrorText error={error} />
      <div className="row">
        <button className="secondary" onClick={() => setOpen(false)}>
          取消
        </button>
        <button
          className="primary"
          disabled={busy || !from || parseAmount(amount) <= 0}
          onClick={async () => {
            if (await run(() => svc.payCard({ fromAccountId: from!, cardAccountId: cardId, amount: parseAmount(amount) })))
              setOpen(false);
          }}
        >
          確認繳款
        </button>
      </div>
    </div>
  );
}

/** 修改帳戶名稱與期初餘額。期初餘額只改那一筆期初紀錄，其他收支保留。 */
function EditAccount({ accountId, onClose, onDone }: { accountId: string; onClose: () => void; onDone: (msg: string) => void }) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const { error, busy, run } = useAction();
  const account = data.accounts.find((a) => a.id === accountId)!;
  const [name, setName] = useState(account.name);
  const originalOpening = openingBalanceOf(data, accountId);
  const [opening, setOpening] = useState(String(originalOpening || ''));
  const isCard = account.kind === 'credit_card';
  const current = isCard ? -(bal.account.get(accountId) ?? 0) : (bal.account.get(accountId) ?? 0);
  const newOpening = parseAmount(opening);
  const preview = current + (newOpening - originalOpening);

  return (
    <Sheet onClose={onClose} label="修改帳戶">
      <h2 className="sheet-title">修改帳戶</h2>
      <label className="field-label">名稱</label>
      <input value={name} onChange={(e) => setName(e.target.value)} />
      <span className="field-label">{isCard ? '期初欠款' : '期初餘額'}</span>
      <AmountInput value={opening} onChange={setOpening} />
      <p className="hint">
        只更正期初金額，之後的收支紀錄都會保留。{isCard ? '目前欠款' : '目前餘額'}會從 ${current.toLocaleString()} 變成{' '}
        <strong>${preview.toLocaleString()}</strong>。
      </p>
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy}
        onClick={async () => {
          const ok = await run(async () => {
            if (name.trim() !== account.name) await svc.renameAccount(accountId, name);
            if (newOpening !== originalOpening) await svc.setOpeningBalance(accountId, newOpening);
          });
          if (ok) onDone(`已更新「${name.trim()}」`);
        }}
      >
        儲存修改
      </button>
    </Sheet>
  );
}

function AddAccount() {
  const svc = useService();
  const { error, busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<AccountKind>('bank');
  const [opening, setOpening] = useState('');

  if (!open) {
    return (
      <button className="link" onClick={() => setOpen(true)}>
        ＋ 新增帳戶
      </button>
    );
  }
  return (
    <div className="inline-form">
      <div className="chips">
        {(Object.keys(KIND_LABEL) as AccountKind[]).map((k) => (
          <Chip key={k} active={kind === k} onClick={() => setKind(k)}>
            {ACCOUNT_ICON[k]} {KIND_LABEL[k]}
          </Chip>
        ))}
      </div>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="名稱，例如：薪轉帳戶" />
      <span className="field-label">{kind === 'credit_card' ? '目前已刷未繳金額（可留空）' : '目前餘額'}</span>
      <AmountInput value={opening} onChange={setOpening} />
      {kind === 'credit_card' && (
        <p className="hint">已有的卡費會從「未分配」移入這張卡的待繳卡費準備，避免把要繳的錢當成可花的錢。</p>
      )}
      <ErrorText error={error} />
      <div className="row">
        <button className="secondary" onClick={() => setOpen(false)}>
          取消
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            if (await run(() => svc.addAccount({ name, kind, openingBalance: parseAmount(opening) || undefined }))) {
              setName('');
              setOpening('');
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
