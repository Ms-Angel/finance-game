import { useMemo, useState } from 'react';
import { shortDate } from '../core/dates';
import { activeTransactions, computeBalances } from '../core/ledger';
import { accountFlows, accountTotals } from '../core/reconcile';
import type { LedgerData, Transaction } from '../core/types';
import { ACCOUNT_ICON, Chip, Money, useLedger, useService } from './common';
import { describeTx, TxRow, type TxView } from './TxRow';

function shiftMonth(ym: string, n: number) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** 搜尋範圍：本月＝目前瀏覽的月份；全部期間＝從第一筆到今天的所有紀錄。 */
type Scope = 'month' | 'all';

/** 全部期間一次先列這麼多筆，避免十年資料一次畫出上萬列。 */
const PAGE = 200;

type Row = { t: Transaction; v: TxView };

/** 符合篩選（帳戶、是否顯示用途調撥）的交易，新到舊。 */
function listRows(data: LedgerData, inRange: (t: Transaction) => boolean, account: string, showMoves: boolean): Row[] {
  return activeTransactions(data.transactions)
    .filter(inRange)
    .filter((t) => !account || t.postings.some((p) => p.accountId === account))
    // 分帳之間的分配／調撥與期初餘額不是收支，預設不列出（結餘存入仍列出）
    .filter((t) => showMoves || !((t.kind === 'allocate' && !t.ref) || t.kind === 'opening_balance'))
    .map((t) => ({ t, v: describeTx(data, t) }))
    .sort((a, b) => (a.t.date === b.t.date ? b.t.createdAt.localeCompare(a.t.createdAt) : b.t.date.localeCompare(a.t.date)));
}

/** 搜尋比對的文字：名稱、說明（含付款帳戶與用途）、備註、金額、日期。 */
const matches = (query: string) => ({ t, v }: Row) =>
  `${v.title} ${v.sub} ${t.memo ?? ''} ${Math.abs(v.amount)} ${t.date}`.toLowerCase().includes(query);

/** 明細：當月瀏覽；搜尋可選「本月」或「全部期間」。點一筆就能核對、修改或刪除。 */
export function History({ onToast }: { onToast: (msg: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const [month, setMonth] = useState(svc.today().slice(0, 7));
  const [account, setAccount] = useState('');
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<Scope>('month');
  const [showMoves, setShowMoves] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const query = q.trim().toLowerCase();
  const all = scope === 'all';

  const monthRows = useMemo(
    () => (all ? [] : listRows(data, (t) => t.date.startsWith(month), account, showMoves)),
    [data, all, month, account, showMoves],
  );
  // 全部期間：只在有關鍵字時整理一次，打字時只重新比對文字
  const searching = all && query !== '';
  const allRows = useMemo(() => (searching ? listRows(data, () => true, account, showMoves) : []), [data, searching, account, showMoves]);
  const rows = useMemo(() => {
    const base = all ? allRows : monthRows;
    return query ? base.filter(matches(query)) : base;
  }, [all, allRows, monthRows, query]);
  const shown = all ? rows.slice(0, limit) : rows;

  const acc = data.accounts.find((a) => a.id === account);
  const flows = useMemo(() => (account ? accountFlows(data, account) : undefined), [data, account]);
  const totals = flows ? accountTotals(flows, rows.map((r) => r.t)) : undefined;
  const accBal = acc ? (computeBalances(data).account.get(acc.id) ?? 0) : 0;
  const isCard = acc?.kind === 'credit_card';
  const spend = rows.filter(({ t }) => t.kind === 'expense' || t.kind === 'installment_bill' || t.kind === 'refund').reduce((s, { v }) => s - v.amount, 0);
  const income = rows.filter(({ t }) => t.kind === 'income').reduce((s, { v }) => s + v.amount, 0);
  const days = [...new Set(shown.map((r) => r.t.date))];
  const [y, m] = month.split('-');
  const firstYear = useMemo(() => activeTransactions(data.transactions).reduce((min, t) => (t.date < min ? t.date : min), svc.today()).slice(0, 4), [data, svc]);
  const periodWord = all ? '全部期間' : '本月';

  const changeScope = (s: Scope) => {
    setScope(s);
    setLimit(PAGE);
  };

  return (
    <>
      <header className="page-head">
        <h1 className="page-title">收支明細</h1>
        {all ? (
          <span className="month-switch scope-label">全部期間</span>
        ) : (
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
        )}
      </header>
      <div className="row">
        <input className="grow" type="search" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} placeholder="🔍 搜尋備註、分類、帳戶或金額…" aria-label="搜尋" />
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
      <div className="scope-row" role="group" aria-label="查詢期間">
        <span className="muted small">搜尋範圍</span>
        <Chip active={!all} onClick={() => changeScope('month')}>
          {!all ? '✓ ' : ''}
          {month === svc.today().slice(0, 7) ? `本月（${Number(m)} 月）` : `${y} 年 ${Number(m)} 月`}
        </Chip>
        <Chip active={all} onClick={() => changeScope('all')}>
          {all ? '✓ ' : ''}全部期間
        </Chip>
      </div>
      {acc && totals && (all ? searching : true) && (
        <div className="recon-box">
          <strong>
            {acc.name}{isCard ? '目前卡債' : '目前餘額'} <Money value={isCard ? -accBal : accBal} />
          </strong>
          <small className="muted">
            可以和銀行 App 的餘額直接對照。{all ? '符合的紀錄' : '本月'}{isCard ? '還款' : '轉入／收入'} <Money value={totals.in} />・{isCard ? '刷卡' : '轉出／付款'}{' '}
            <Money value={totals.out} />；每筆右下是那筆之後的{isCard ? '卡債' : '餘額'}。
          </small>
        </div>
      )}
      {all && !searching ? (
        <p className="muted center scope-hint">
          輸入關鍵字，在 {firstYear} 年到今天的所有紀錄裡找。
          <br />
          例如「稅金」，會列出每一筆的日期、金額和付款帳戶。
        </p>
      ) : (
        <>
          <div className="month-total">
            <span>
              {all ? `找到 ${rows.length.toLocaleString()} 筆・支出 ` : '本月支出 '}
              <Money value={spend} />
            </span>
            <span>
              {all ? '收入 ' : '本月收入 '}
              <Money value={income} />
            </span>
          </div>
          <div className="toggle-row">
            <Chip active={showMoves} onClick={() => setShowMoves(!showMoves)}>
              {showMoves ? '✓ ' : ''}顯示用途調撥與期初
            </Chip>
          </div>
          {rows.length === 0 && (
            <p className="muted center">
              {periodWord === '本月' ? '這個月沒有符合的紀錄。' : '全部期間都沒有符合的紀錄。'}
              {!all && query && (
                <>
                  <br />
                  <button className="link" onClick={() => changeScope('all')}>
                    改搜尋全部期間
                  </button>
                </>
              )}
            </p>
          )}
          {days.map((d) => {
            const list = shown.filter((r) => r.t.date === d);
            // 篩選帳戶時，當日小計＝這個帳戶當天的增減，可對銀行流水
            const sub = flows
              ? list.reduce((s, r) => s + (flows.get(r.t.id)?.delta ?? 0), 0)
              : list.filter((r) => r.v.signed).reduce((s, r) => s + r.v.amount, 0);
            return (
              <section key={d} className="day-group">
                <header className="day-head">
                  <span>{all ? `${d.slice(0, 4)}/${shortDate(d)}` : shortDate(d)}</span>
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
          {all && rows.length > shown.length && (
            <button className="secondary block" onClick={() => setLimit(limit + PAGE)}>
              再顯示 {Math.min(PAGE, rows.length - shown.length)} 筆（共 {rows.length.toLocaleString()} 筆）
            </button>
          )}
        </>
      )}
      <p className="hint center">點任一筆交易可以核對原始紀錄、修改金額、分類或刪除（刪除會保留紀錄，不會真的消失）。</p>
    </>
  );
}
