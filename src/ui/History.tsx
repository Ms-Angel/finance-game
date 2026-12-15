import { useMemo, useState } from 'react';
import { shortDate } from '../core/dates';
import { activeTransactions, computeBalances } from '../core/ledger';
import { accountFlows, accountTotals } from '../core/reconcile';
import { ACCOUNT_ICON, Chip, Money, useLedger, useService } from './common';
import { describeTx, TxRow } from './TxRow';

function shiftMonth(ym: string, n: number) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** 明細：切月份、篩帳戶、搜尋關鍵字，點一筆就能修改或刪除。 */
export function History({ onToast }: { onToast: (msg: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const [month, setMonth] = useState(svc.today().slice(0, 7));
  const [account, setAccount] = useState('');
  const [q, setQ] = useState('');
  const [showMoves, setShowMoves] = useState(false);

  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    return activeTransactions(data.transactions)
      .filter((t) => t.date.startsWith(month))
      .filter((t) => !account || t.postings.some((p) => p.accountId === account))
      // 分帳之間的分配／調撥與期初餘額不是收支，預設不列出（結餘存入仍列出）
      .filter((t) => showMoves || !((t.kind === 'allocate' && !t.ref) || t.kind === 'opening_balance'))
      .map((t) => ({ t, v: describeTx(data, t) }))
      .filter(({ t, v }) => !query || `${v.title} ${v.sub} ${t.memo ?? ''} ${Math.abs(v.amount)}`.toLowerCase().includes(query))
      .sort((a, b) => (a.t.date === b.t.date ? b.t.createdAt.localeCompare(a.t.createdAt) : b.t.date.localeCompare(a.t.date)));
  }, [data, month, account, q, showMoves]);

  const acc = data.accounts.find((a) => a.id === account);
  const flows = useMemo(() => (account ? accountFlows(data, account) : undefined), [data, account]);
  const totals = flows ? accountTotals(flows, rows.map((r) => r.t)) : undefined;
  const accBal = acc ? (computeBalances(data).account.get(acc.id) ?? 0) : 0;
  const isCard = acc?.kind === 'credit_card';
  const spend = rows.filter(({ t }) => t.kind === 'expense' || t.kind === 'installment_bill' || t.kind === 'refund').reduce((s, { v }) => s - v.amount, 0);
  const income = rows.filter(({ t }) => t.kind === 'income').reduce((s, { v }) => s + v.amount, 0);
  const days = [...new Set(rows.map((r) => r.t.date))];
  const [y, m] = month.split('-');

  return (
    <>
      <header className="page-head">
        <h1 className="page-title">收支明細</h1>
        <span className="month-switch">
          <button aria-label="上個月" onClick={() => setMonth(shiftMonth(month, -1))}>
            ‹
          </button>
          <span>
            {y} / {m}
          </span>
          <button aria-label="下個月" onClick={() => setMonth(shiftMonth(month, 1))}>
            ›
          </button>
        </span>
      </header>
      <div className="row">
        <input className="grow" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 搜尋備註、分類或金額…" aria-label="搜尋" />
        <select className="filter" value={account} onChange={(e) => setAccount(e.target.value)} aria-label="帳戶篩選">
          <option value="">全部帳戶</option>
          {data.accounts
            .filter((a) => !a.archivedAt)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {ACCOUNT_ICON[a.kind]} {a.name}
              </option>
            ))}
        </select>
      </div>
      {acc && totals && (
        <div className="recon-box">
          <strong>
            {acc.name}{isCard ? '目前卡債' : '目前餘額'} <Money value={isCard ? -accBal : accBal} />
          </strong>
          <small className="muted">
            可以和銀行 App 的餘額直接對照。本月{isCard ? '還款' : '轉入／收入'} <Money value={totals.in} />・{isCard ? '刷卡' : '轉出／付款'}{' '}
            <Money value={totals.out} />；每筆右下是那筆之後的{isCard ? '卡債' : '餘額'}。
          </small>
        </div>
      )}
      <div className="month-total">
        <span>
          本月支出 <Money value={spend} />
        </span>
        <span>
          本月收入 <Money value={income} />
        </span>
      </div>
      <div className="toggle-row">
        <Chip active={showMoves} onClick={() => setShowMoves(!showMoves)}>
          {showMoves ? '✓ ' : ''}顯示用途調撥與期初
        </Chip>
      </div>
      {rows.length === 0 && <p className="muted center">這個月沒有符合的紀錄。</p>}
      {days.map((d) => {
        const list = rows.filter((r) => r.t.date === d);
        // 篩選帳戶時，當日小計＝這個帳戶當天的增減，可對銀行流水
        const sub = flows
          ? list.reduce((s, r) => s + (flows.get(r.t.id)?.delta ?? 0), 0)
          : list.filter((r) => r.v.signed).reduce((s, r) => s + r.v.amount, 0);
        return (
          <section key={d} className="day-group">
            <header className="day-head">
              <span>{shortDate(d)}</span>
              <span className="muted small">
                {flows ? '當日增減' : '當日小計'} <Money value={sub} signed />
              </span>
            </header>
            <ul className="tx-list">
              {list.map(({ t }) => (
                <TxRow key={t.id} tx={t} onToast={onToast} account={flows?.get(t.id) && { ...flows.get(t.id)!, isCard }} />
              ))}
            </ul>
          </section>
        );
      })}
      <p className="hint center">點任一筆交易可以修改金額、分類或刪除（刪除會保留紀錄，不會真的消失）。</p>
    </>
  );
}
