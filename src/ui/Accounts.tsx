import { AccountManage, ArchivedAccounts } from './Manage';
import { useState } from 'react';
import { openingBalanceOf } from '../core/edit';
import { CardPanel } from './Cards';
import { AccountDetail, balanceWord, UnheldCard, useHolds } from './AccountHolds';
import type { Account, AccountKind } from '../core/types';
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
  const [detailId, setDetailId] = useState<string | null>(null);
  const view = useHolds();
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <>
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

      <section className="card total-card">
        <span className="grow">
          <strong>現金與銀行合計</strong>
          <small className="muted">{cashLike.map((a) => `${a.name} ${(bal.account.get(a.id) ?? 0).toLocaleString()}`).join("・") || "尚未新增帳戶"}</small>
        </span>
        <Money value={bal.cashTotal} className="hero-num green" />
      </section>

      {detailId && (
        <AccountDetail
          accountId={detailId}
          onClose={() => setDetailId(null)}
          onEdit={() => {
            setEditingId(detailId);
            setDetailId(null);
          }}
        />
      )}
      <UnheldCard />

      <Card title="現金與銀行" action={<AddAccount />}>
        <p className="hint">點帳戶看裡面的錢分給哪些用途、還有多少待安排。</p>
        {cashLike.length === 0 && <p className="muted">尚未新增。</p>}
        <ul className="list">
          {cashLike.map((a) => (
            <li key={a.id}>
              <button className="tx-row" onClick={() => setDetailId(a.id)} aria-label={`${a.name}的用途明細`}>
                <span>
                  {ACCOUNT_ICON[a.kind]} {a.name}
                  <small className="muted acc-free">待安排 {(view.free.get(a.id) ?? 0).toLocaleString()}・用途明細 ›</small>
                </span>
                <Money value={bal.account.get(a.id) ?? 0} />
              </button>
            </li>
          ))}
          {cashLike.length > 0 && (
            <li className="total">
              <span>現金與銀行合計</span>
              <Money value={bal.cashTotal} />
            </li>
          )}
        </ul>
      </Card>

      <ArchivedAccounts onEdit={setEditingId} />

      <Card title="信用卡">
        {cards.length === 0 && <p className="muted">尚未新增信用卡。</p>}
        {cards.map((c) => (
          <CardPanel key={c.id} card={c} onEdit={() => setEditingId(c.id)} />
        ))}
      </Card>
    </>
  );
}

/** 修改帳戶名稱與期初餘額。期初餘額只改那一筆期初紀錄，其他收支保留。 */
function EditAccount({ accountId, onClose, onDone }: { accountId: string; onClose: () => void; onDone: (msg: string) => void }) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const { error, busy, run } = useAction();
  const found = data.accounts.find((a) => a.id === accountId);
  const [name, setName] = useState(found?.name ?? '');
  const originalOpening = openingBalanceOf(data, accountId);
  const [opening, setOpening] = useState(String(originalOpening || ''));
  // 安全刪除後這個帳戶已不存在：關閉面板
  if (!found) return null;
  const account = found;
  const isCard = account.kind === 'credit_card';
  const current = isCard ? -(bal.account.get(accountId) ?? 0) : (bal.account.get(accountId) ?? 0);
  const newOpening = parseAmount(opening);
  const preview = current + (newOpening - originalOpening);

  return (
    <Sheet onClose={onClose} label="修改帳戶">
      <h2 className="sheet-title">修改帳戶{account.archivedAt && <small className="tag">已封存</small>}</h2>
      <label className="field-label">名稱</label>
      <input value={name} onChange={(e) => setName(e.target.value)} />
      <span className="field-label">{isCard ? '期初欠款' : '期初餘額'}</span>
      <AmountInput value={opening} onChange={setOpening} />
      <p className="hint">
        只更正期初金額，之後的收支紀錄都會保留。{isCard ? '目前卡債' : `目前${balanceWord(account)}`}會從 ${current.toLocaleString()} 變成{' '}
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
      <AccountManage account={account} onDone={onDone} />
    </Sheet>
  );
}

function AddAccount() {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button className="link" onClick={() => setOpen(true)}>
        ＋ 新增帳戶
      </button>
    );
  }
  return (
    <div className="inline-form">
      <AccountForm onCancel={() => setOpen(false)} onAdded={() => setOpen(false)} />
    </div>
  );
}

/** 新增帳戶表單（帳戶與卡費、記我的第一筆共用）。guide＝第一次記帳：預設現金，並說明期初餘額填哪個數字。 */
export function AccountForm({ onCancel, onAdded, guide }: { onCancel: () => void; onAdded: (account: Account) => void; guide?: boolean }) {
  const svc = useService();
  const { error, busy, run } = useAction();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<AccountKind>(guide ? 'cash' : 'bank');
  const [opening, setOpening] = useState('');
  return (
    <>
      <div className="chips">
        {(Object.keys(KIND_LABEL) as AccountKind[]).map((k) => (
          <Chip key={k} active={kind === k} onClick={() => setKind(k)}>
            {ACCOUNT_ICON[k]} {KIND_LABEL[k]}
          </Chip>
        ))}
      </div>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder={guide ? '名稱，例如：錢包' : '名稱，例如：薪轉帳戶'} aria-label="帳戶名稱" />
      <span className="field-label">{kind === 'credit_card' ? '目前已刷未繳金額（可留空）' : `目前${balanceWord({ kind })}`}</span>
      <AmountInput value={opening} onChange={setOpening} />
      {guide && kind !== 'credit_card' && (
        <p className="hint guide-hint" role="note">
          填「付這筆錢之前」帳戶裡有多少：例如錢包原有 $1,000，買早餐後剩 $940，要補記這筆早餐就填 $1,000，早餐才不會被扣兩次。
        </p>
      )}
      {kind === 'credit_card' && (
        <p className="hint">已刷的金額會從「待安排」移到「已留作這張卡的卡費」，避免把要繳的錢當成還能用的預算。</p>
      )}
      <ErrorText error={error} />
      <div className="row">
        <button className="secondary" onClick={onCancel}>
          取消
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            let added: Account | undefined;
            if (await run(async () => {
              added = await svc.addAccount({ name, kind, openingBalance: parseAmount(opening) || undefined });
            })) {
              setName('');
              setOpening('');
              onAdded(added!);
            }
          }}
        >
          {guide ? '建立帳戶，接著記一筆' : '新增'}
        </button>
      </div>
    </>
  );
}
