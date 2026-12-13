import { useEffect, useState } from 'react';
import { activeTransactions } from '../core/ledger';
import type { Transaction } from '../core/types';
import type { Tab } from './App';
import { Card, Money, useBalances, useLedger, useProfile, useService } from './common';
import { Avatar } from './Avatar';
import { Wardrobe } from './Character';
import { greeting } from '../game/profile';
import { DEFAULT_APPEARANCE } from '../game/catalog';
import { EditTransaction, KIND_LABEL } from './EditTransaction';
import { WeekCard } from './Week';

export function Home({
  onNavigate,
  onQuickAdd,
  onToast,
}: {
  onNavigate: (t: Tab) => void;
  onQuickAdd: () => void;
  onToast: (msg: string) => void;
}) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const today = svc.today();
  const hasAccounts = data.accounts.length > 0;
  const negatives = data.envelopes.filter((e) => (bal.envelope.get(e.id) ?? 0) < 0);
  const profile = useProfile();
  const [wardrobe, setWardrobe] = useState(false);
  const [happy, setHappy] = useState(false);
  useEffect(() => {
    if (!happy) return;
    const t = setTimeout(() => setHappy(false), 1500);
    return () => clearTimeout(t);
  }, [happy]);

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
          <p className="greeting">{greeting(profile?.nickname ?? '')}</p>
          <button className="avatar-btn" aria-label="摸摸角色" onClick={() => setHappy(true)}>
            <Avatar
              appearance={profile?.appearance ?? DEFAULT_APPEARANCE}
              expr={happy ? 'happy' : 'normal'}
              className="stage-avatar"
              title="我的角色"
            />
          </button>
          <p>{hasAccounts ? '今天也一起顧好荷包吧！' : '先建立第一個帳戶，我們就開始囉。'}</p>
        </div>
        <div className="stage-actions">
          <button className="stage-btn" onClick={() => setWardrobe(true)}>
            <span aria-hidden>👕</span>
            <small>衣櫃</small>
          </button>
        </div>
      </div>
      {wardrobe && <Wardrobe onClose={() => setWardrobe(false)} onToast={onToast} />}

      {!hasAccounts ? (
        <Card title="開始使用">
          <p>先到「帳戶卡費」新增現金、銀行或信用卡帳戶，並輸入目前餘額。</p>
          <button className="primary" onClick={() => onNavigate('accounts')}>
            新增帳戶
          </button>
        </Card>
      ) : (
        <>
          <WeekCard onNavigate={() => onNavigate('envelopes')} />
          <RecentTransactions onQuickAdd={onQuickAdd} onToast={onToast} />
        </>
      )}
    </>
  );
}

function RecentTransactions({ onQuickAdd, onToast }: { onQuickAdd: () => void; onToast: (msg: string) => void }) {
  const data = useLedger();
  const [editing, setEditing] = useState<Transaction | null>(null);
  const names = new Map<string, string>([
    ...data.accounts.map((a) => [a.id, a.name] as [string, string]),
    ...data.envelopes.map((e) => [e.id, e.name] as [string, string]),
  ]);
  const txs = activeTransactions(data.transactions)
    .sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)))
    .slice(0, 30);

  return (
    <Card title="最近紀錄（點一下可修改）" action={<button className="link" onClick={onQuickAdd}>＋ 記一筆</button>}>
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
              <button className="tx-row" onClick={() => setEditing(t)}>
                <div>
                  <strong>
                    {KIND_LABEL[t.kind]}
                    {t.memo && t.memo !== KIND_LABEL[t.kind] ? `・${t.memo}` : ''}
                  </strong>
                  <small className="muted">
                    {t.date.slice(5)}｜{detail}
                  </small>
                </div>
                <Money value={OUTFLOW.has(t.kind) ? -Math.abs(main.amount) : Math.abs(main.amount)} />
              </button>
            </li>
          );
        })}
      </ul>
      {editing && (
        <EditTransaction
          tx={editing}
          onClose={() => setEditing(null)}
          onDone={(msg) => {
            setEditing(null);
            onToast(msg);
          }}
        />
      )}
    </Card>
  );
}

const OUTFLOW = new Set<Transaction['kind']>(['expense', 'installment_purchase', 'installment_bill']);

function formatToday(date: string) {
  const w = '日一二三四五六'[new Date(`${date}T12:00:00Z`).getUTCDay()];
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8))}（${w}）`;
}
