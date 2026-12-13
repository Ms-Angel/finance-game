import { useState } from 'react';
import { activeTransactions } from '../core/ledger';
import type { Transaction } from '../core/types';
import type { Tab } from './App';
import { Card, ErrorText, Money, useAction, useBalances, useLedger, useService } from './common';

const KIND_LABEL: Record<Transaction['kind'], string> = {
  income: '收入',
  expense: '支出',
  transfer: '轉帳',
  allocate: '分配',
  card_payment: '繳卡費',
  opening_balance: '期初',
};

export function Home({ onNavigate, onQuickAdd }: { onNavigate: (t: Tab) => void; onQuickAdd: () => void }) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const today = svc.today();
  const hasAccounts = data.accounts.length > 0;
  const negatives = data.envelopes.filter((e) => (bal.envelope.get(e.id) ?? 0) < 0);

  return (
    <>
      <header className="top-bar">
        <span>{formatToday(today)}</span>
        <span className="badge">本機帳本</span>
      </header>

      <section className="summary">
        <div>
          <small>現金與銀行</small>
          <Money value={bal.cashTotal} className="big" />
        </div>
        <button className="summary-cell" onClick={() => onNavigate('envelopes')}>
          <small>未分配</small>
          <Money value={bal.unassigned} className="big" />
        </button>
        <div>
          <small>待繳卡費準備</small>
          <Money value={bal.cardReserveTotal} />
        </div>
        <button className="summary-cell" onClick={() => onNavigate('accounts')}>
          <small>信用卡欠款</small>
          <Money value={bal.cardDebt} className="debt" />
        </button>
      </section>

      {(bal.unassigned > 0 || negatives.length > 0) && (
        <button className="pill-warning" onClick={() => onNavigate('envelopes')}>
          {negatives.length > 0
            ? `${negatives.map((e) => e.name).join('、')} 有缺口，點此調撥`
            : `還有 $${bal.unassigned.toLocaleString()} 未分配，點此分配`}
        </button>
      )}

      <div className="stage" aria-label="角色小屋（美術素材待交付）">
        <div className="stage-placeholder">
          <span className="char" aria-hidden>
            🧑‍🌾
          </span>
          <p>{hasAccounts ? '今天也一起顧好荷包吧！' : '先建立第一個帳戶，我們就開始囉。'}</p>
        </div>
      </div>

      {!hasAccounts ? (
        <Card title="開始使用">
          <p>先到「帳戶卡費」新增現金、銀行或信用卡帳戶，並輸入目前餘額。</p>
          <button className="primary" onClick={() => onNavigate('accounts')}>
            新增帳戶
          </button>
        </Card>
      ) : (
        <RecentTransactions onQuickAdd={onQuickAdd} />
      )}
    </>
  );
}

function RecentTransactions({ onQuickAdd }: { onQuickAdd: () => void }) {
  const data = useLedger();
  const svc = useService();
  const { error, run } = useAction();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const names = new Map<string, string>([
    ...data.accounts.map((a) => [a.id, a.name] as [string, string]),
    ...data.envelopes.map((e) => [e.id, e.name] as [string, string]),
  ]);
  const txs = activeTransactions(data.transactions)
    .sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)))
    .slice(0, 30);

  return (
    <Card title="最近紀錄" action={<button className="link" onClick={onQuickAdd}>＋ 記一筆</button>}>
      <ErrorText error={error} />
      {txs.length === 0 && <p className="muted">還沒有紀錄。</p>}
      <ul className="tx-list">
        {txs.map((t) => {
          const acc = t.postings.filter((p) => p.accountId);
          const env = t.postings.filter((p) => p.envelopeId);
          const main = acc[0] ?? env[0];
          const detail = [...acc, ...env]
            .map((p) => `${names.get((p.accountId ?? p.envelopeId)!) ?? '?'} ${p.amount > 0 ? '+' : ''}${p.amount}`)
            .join('、');
          return (
            <li key={t.id}>
              <div>
                <strong>
                  {KIND_LABEL[t.kind]}
                  {t.memo ? `・${t.memo}` : ''}
                </strong>
                <small className="muted">
                  {t.date.slice(5)}｜{detail}
                </small>
              </div>
              <div className="tx-right">
                <Money value={t.kind === 'expense' ? -Math.abs(main.amount) : Math.abs(main.amount)} />
                {confirmId === t.id ? (
                  <button
                    className="link danger"
                    onClick={() => run(() => svc.deleteTransaction(t.id)).then(() => setConfirmId(null))}
                  >
                    確認刪除
                  </button>
                ) : (
                  <button className="link" onClick={() => setConfirmId(t.id)}>
                    刪除
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function formatToday(date: string) {
  const w = '日一二三四五六'[new Date(`${date}T12:00:00Z`).getUTCDay()];
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8))}（${w}）`;
}
