import { useMemo, useState } from 'react';
import { addDays, shortDate } from '../core/dates';
import { activeTransactions, computeBalances } from '../core/ledger';
import { accountFlows, accountTotals } from '../core/reconcile';
import { periodFor } from '../core/week';
import type { LedgerData, Transaction } from '../core/types';
import { ACCOUNT_ICON, Chip, Money, useLedger, useService } from './common';
import { describeTx, TxRow, type TxView } from './TxRow';
import { balanceLabel } from './AccountHolds';

function shiftMonth(ym: string, n: number) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
const monthEnd = (ym: string) => addDays(`${shiftMonth(ym, 1)}-01`, -1);
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 逐層查看：全部年份 → 某年 → 某月 → 某週 → 某天 → 原交易。預設停在本月。 */
type Level = 'years' | 'year' | 'month' | 'week' | 'day';
/** 搜尋範圍：range＝目前這一層（本月、某年…）；all＝全部期間。 */
type Scope = 'range' | 'all';
type Range = { start: string; end: string };
const ALL: Range = { start: '0000-01-01', end: '9999-12-31' };

/** 範圍大於一個月時一次先列這麼多筆，避免十年資料一次畫出上萬列。 */
const PAGE = 200;

type Row = { t: Transaction; v: TxView };
type Sum = { spend: number; income: number; count: number };

/** 符合篩選（帳戶、是否顯示用途調撥）的交易，新到舊。 */
function listRows(data: LedgerData, r: Range, account: string, showMoves: boolean): Row[] {
  return activeTransactions(data.transactions)
    .filter((t) => t.date >= r.start && t.date <= r.end)
    .filter((t) => !account || t.postings.some((p) => p.accountId === account))
    // 分帳之間的分配／調撥與期初餘額不是收支，預設不列出（結餘存入仍列出）
    .filter((t) => showMoves || !((t.kind === 'allocate' && !t.ref) || t.kind === 'opening_balance'))
    .map((t) => ({ t, v: describeTx(data, t) }))
    .sort((a, b) => (a.t.date === b.t.date ? b.t.createdAt.localeCompare(a.t.createdAt) : b.t.date.localeCompare(a.t.date)));
}

const isSpend = (t: Transaction) => t.kind === 'expense' || t.kind === 'installment_bill' || t.kind === 'refund';
function sumOf(rows: Row[]): Sum {
  let spend = 0;
  let income = 0;
  for (const { t, v } of rows) {
    if (isSpend(t)) spend -= v.amount;
    else if (t.kind === 'income') income += v.amount;
  }
  return { spend, income, count: rows.length };
}
/** 依 key（年、月、日…）分組加總 */
function groupSums(rows: Row[], key: (t: Transaction) => string): Map<string, Row[]> {
  const m = new Map<string, Row[]>();
  for (const r of rows) {
    const k = key(r.t);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

/** 搜尋比對的文字：名稱、說明（含付款帳戶與用途）、備註、金額、日期。 */
const matches = (query: string) => ({ t, v }: Row) =>
  `${v.title} ${v.sub} ${t.memo ?? ''} ${Math.abs(v.amount)} ${t.date}`.toLowerCase().includes(query);

/** 明細：當月瀏覽，可往上看年、往下看週和日；搜尋可選目前範圍或全部期間。點一筆就能核對、修改或刪除。 */
export function History({ onToast }: { onToast: (msg: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const today = svc.today();
  const [level, setLevel] = useState<Level>('month');
  const [year, setYear] = useState(today.slice(0, 4));
  const [month, setMonth] = useState(today.slice(0, 7));
  const [week, setWeek] = useState(today);
  const [day, setDay] = useState(today);
  const [account, setAccount] = useState('');
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<Scope>('range');
  const [showMoves, setShowMoves] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const query = q.trim().toLowerCase();
  const all = scope === 'all';

  const firstDate = useMemo(() => activeTransactions(data.transactions).reduce((min, t) => (t.date < min ? t.date : min), today), [data, today]);
  const weekPeriod = periodFor(data.weekConfigs, week);
  const range: Range =
    level === 'years'
      ? ALL
      : level === 'year'
        ? { start: `${year}-01-01`, end: `${year}-12-31` }
        : level === 'month'
          ? { start: `${month}-01`, end: monthEnd(month) }
          : level === 'week'
            ? { start: weekPeriod.start, end: weekPeriod.end }
            : { start: day, end: day };
  const rangeLabel =
    level === 'years'
      ? '全部年份'
      : level === 'year'
        ? `${year} 年`
        : level === 'month'
          ? month === today.slice(0, 7)
            ? `本月（${Number(month.slice(5))} 月）`
            : `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月`
          : level === 'week'
            ? `${md(weekPeriod.start)}–${md(weekPeriod.end)} 這週`
            : `${md(day)} 這天`;

  // 全部期間沒輸入關鍵字時不列資料（十年資料太多），只提示怎麼搜尋
  const idle = all && !query;
  const effective = all ? ALL : range;
  const base = useMemo(
    () => (idle ? [] : listRows(data, { start: effective.start, end: effective.end }, account, showMoves)),
    [data, idle, effective.start, effective.end, account, showMoves],
  );
  const rows = useMemo(() => (query ? base.filter(matches(query)) : base), [base, query]);
  // 搜尋時一律列出交易；沒有搜尋時，年和全部年份列出摘要，月、週、日列出交易
  const summaryMode = !query && !all && (level === 'years' || level === 'year');
  const paged = all || level === 'years' || level === 'year';
  const shown = paged ? rows.slice(0, limit) : rows;
  const total = sumOf(rows);

  const acc = data.accounts.find((a) => a.id === account);
  const flows = useMemo(() => (account ? accountFlows(data, account) : undefined), [data, account]);
  const totals = flows ? accountTotals(flows, rows.map((r) => r.t)) : undefined;
  const accBal = acc ? (computeBalances(data).account.get(acc.id) ?? 0) : 0;
  const isCard = acc?.kind === 'credit_card';
  const days = [...new Set(shown.map((r) => r.t.date))];

  // ── 移動：往下一層時把上層也對齊，往上一層時保留原本的年、月、週 ──
  const reset = () => setLimit(PAGE);
  const goYear = (y: string) => {
    setYear(y);
    setLevel('year');
    reset();
  };
  const goMonth = (m: string) => {
    setMonth(m);
    setYear(m.slice(0, 4));
    setLevel('month');
    reset();
  };
  const goWeek = (d: string) => {
    setWeek(d);
    const p = periodFor(data.weekConfigs, d);
    if (!(p.start <= monthEnd(month) && p.end >= `${month}-01`)) {
      setMonth(d.slice(0, 7));
      setYear(d.slice(0, 4));
    }
    setLevel('week');
    reset();
  };
  const goDay = (d: string) => {
    setDay(d);
    setWeek(d);
    setMonth(d.slice(0, 7));
    setYear(d.slice(0, 4));
    setLevel('day');
    reset();
  };
  const shift = (n: number) => {
    if (level === 'year') setYear(String(Number(year) + n));
    else if (level === 'month') goMonth(shiftMonth(month, n));
    else if (level === 'week') goWeek(n < 0 ? addDays(weekPeriod.start, -1) : addDays(weekPeriod.end, 1));
    else if (level === 'day') goDay(addDays(day, n));
  };
  const arrows = {
    years: ['', ''],
    year: ['上一年', '下一年'],
    month: ['上個月', '下個月'],
    week: ['上一週', '下一週'],
    day: ['前一天', '後一天'],
  }[level];

  // 年、月、週摘要
  const years = useMemo(() => {
    if (!summaryMode || level !== 'years') return [];
    const g = groupSums(rows, (t) => t.date.slice(0, 4));
    const out: { y: string; s: Sum }[] = [];
    for (let y = Number(today.slice(0, 4)); y >= Number(firstDate.slice(0, 4)); y--) out.push({ y: String(y), s: sumOf(g.get(String(y)) ?? []) });
    return out;
  }, [summaryMode, level, rows, today, firstDate]);
  const months = useMemo(() => {
    if (!summaryMode || level !== 'year') return [];
    const g = groupSums(rows, (t) => t.date.slice(0, 7));
    const out: { m: string; s: Sum }[] = [];
    for (let i = 12; i >= 1; i--) {
      const m = `${year}-${String(i).padStart(2, '0')}`;
      if (m > today.slice(0, 7)) continue;
      out.push({ m, s: sumOf(g.get(m) ?? []) });
    }
    return out;
  }, [summaryMode, level, rows, year, today]);
  const weeks = useMemo(() => {
    if (query || all || level !== 'month') return [];
    const out: { start: string; end: string; s: Sum }[] = [];
    for (let d = `${month}-01`; d <= monthEnd(month) && d <= today; ) {
      const p = periodFor(data.weekConfigs, d);
      out.push({ start: p.start, end: p.end, s: sumOf(rows.filter((r) => r.t.date >= p.start && r.t.date <= p.end)) });
      d = addDays(p.end, 1);
    }
    return out.reverse();
  }, [query, all, level, month, today, data.weekConfigs, rows]);

  const crumbs: { label: string; to: () => void; here: boolean }[] = [
    { label: '全部年份', to: () => (setLevel('years'), reset()), here: level === 'years' },
    ...(level !== 'years' ? [{ label: `${year} 年`, to: () => goYear(year), here: level === 'year' }] : []),
    ...(level === 'month' || level === 'week' || level === 'day' ? [{ label: `${Number(month.slice(5))} 月`, to: () => goMonth(month), here: level === 'month' }] : []),
    ...(level === 'week' || level === 'day' ? [{ label: `${md(weekPeriod.start)}–${md(weekPeriod.end)}`, to: () => goWeek(week), here: level === 'week' }] : []),
    ...(level === 'day' ? [{ label: shortDate(day), to: () => goDay(day), here: true }] : []),
  ];

  return (
    <>
      <header className="page-head">
        <h1 className="page-title">收支明細</h1>
        {all ? (
          <span className="month-switch scope-label">全部期間</span>
        ) : level === 'years' ? (
          <span className="month-switch scope-label">全部年份</span>
        ) : (
          <span className="month-switch">
            <button aria-label={arrows[0]} onClick={() => shift(-1)}>
              ‹
            </button>
            <span>
              {level === 'year' ? `${year} 年` : level === 'month' ? `${month.slice(0, 4)} / ${month.slice(5)}` : level === 'week' ? `${md(weekPeriod.start)}–${md(weekPeriod.end)}` : md(day)}
            </span>
            <button aria-label={arrows[1]} onClick={() => shift(1)}>
              ›
            </button>
          </span>
        )}
      </header>
      {!all && (
        <nav className="crumbs" aria-label="明細層級">
          {crumbs.map((c, i) => (
            <span key={c.label}>
              {i > 0 && <span className="crumb-sep">›</span>}
              {c.here ? (
                <strong aria-current="page">{c.label}</strong>
              ) : (
                <button className="link" onClick={c.to}>
                  {c.label}
                </button>
              )}
            </span>
          ))}
        </nav>
      )}
      <div className="row">
        <input
          className="grow"
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            reset();
          }}
          placeholder="🔍 搜尋備註、分類、帳戶或金額…"
          aria-label="搜尋"
        />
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
        <Chip
          active={!all}
          onClick={() => {
            setScope('range');
            reset();
          }}
        >
          {!all ? '✓ ' : ''}
          {rangeLabel}
        </Chip>
        <Chip
          active={all}
          onClick={() => {
            setScope('all');
            reset();
          }}
        >
          {all ? '✓ ' : ''}全部期間
        </Chip>
      </div>
      {acc && totals && !idle && (
        <div className="recon-box">
          <strong>
            {isCard ? `${acc.name}目前卡債` : balanceLabel(acc)} <Money value={isCard ? -accBal : accBal} />
          </strong>
          <small className="muted">
            可以和銀行 App 的餘額直接對照。{query || all ? '符合的紀錄' : rangeLabel}
            {isCard ? '還款' : '轉入／收入'} <Money value={totals.in} />・{isCard ? '刷卡' : '轉出／付款'} <Money value={totals.out} />
            ；每筆右下是那筆之後的{isCard ? '卡債' : '餘額'}。
          </small>
        </div>
      )}
      {idle ? (
        <p className="muted center scope-hint">
          輸入關鍵字，在 {firstDate.slice(0, 4)} 年到今天的所有紀錄裡找。
          <br />
          例如「稅金」，會列出每一筆的日期、金額和付款帳戶。
        </p>
      ) : (
        <>
          <div className="month-total">
            <span>
              {query || all ? `找到 ${total.count.toLocaleString()} 筆・支出 ` : `${rangeLabel.replace(/（.*）/, '')}支出 `}
              <Money value={total.spend} />
            </span>
            <span>
              {query || all ? '收入 ' : `${rangeLabel.replace(/（.*）/, '')}收入 `}
              <Money value={total.income} />
            </span>
          </div>
          <div className="toggle-row">
            <Chip active={showMoves} onClick={() => setShowMoves(!showMoves)}>
              {showMoves ? '✓ ' : ''}顯示用途調撥與期初
            </Chip>
          </div>

          {summaryMode && level === 'years' && (
            <ul className="period-list card">
              {years.map(({ y, s }) => (
                <PeriodRow key={y} label={`${y} 年`} sum={s} onClick={() => goYear(y)} />
              ))}
            </ul>
          )}
          {summaryMode && level === 'year' && (
            <ul className="period-list card">
              {months.map(({ m, s }) => (
                <PeriodRow key={m} label={`${Number(m.slice(5))} 月`} sum={s} onClick={() => goMonth(m)} />
              ))}
            </ul>
          )}
          {weeks.length > 0 && (
            <>
              <h2 className="section-label">各週</h2>
              <ul className="period-list card">
                {weeks.map((w) => (
                  <PeriodRow key={w.start} label={`${md(w.start)}–${md(w.end)}`} sum={w.s} onClick={() => goWeek(w.start)} />
                ))}
              </ul>
              <h2 className="section-label">每日明細</h2>
            </>
          )}

          {!summaryMode && (
            <>
              {rows.length === 0 && (
                <p className="muted center">
                  {all ? '全部期間都沒有符合的紀錄。' : `${rangeLabel}沒有符合的紀錄。`}
                  {!all && query && (
                    <>
                      <br />
                      <button className="link" onClick={() => setScope('all')}>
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
                const label = all || paged ? `${d.slice(0, 4)}/${shortDate(d)}` : shortDate(d);
                return (
                  <section key={d} className="day-group">
                    <header className="day-head">
                      {level === 'day' && !all ? (
                        <span>{label}</span>
                      ) : (
                        <button className="link day-link" onClick={() => goDay(d)} aria-label={`看 ${label} 這天`}>
                          {label} ›
                        </button>
                      )}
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
              {paged && rows.length > shown.length && (
                <button className="secondary block" onClick={() => setLimit(limit + PAGE)}>
                  再顯示 {Math.min(PAGE, rows.length - shown.length)} 筆（共 {rows.length.toLocaleString()} 筆）
                </button>
              )}
            </>
          )}
        </>
      )}
      <p className="hint center">點任一筆交易可以核對原始紀錄、修改金額、分類或刪除（刪除會保留紀錄，不會真的消失）。</p>
    </>
  );
}

function PeriodRow({ label, sum, onClick }: { label: string; sum: Sum; onClick: () => void }) {
  return (
    <li>
      <button className="period-row" onClick={onClick} aria-label={`看${label}`}>
        <span className="period-name">{label}</span>
        <span className="period-nums">
          <span>
            支出 <Money value={sum.spend} />
          </span>
          <span className="muted small">
            收入 <Money value={sum.income} />・{sum.count} 筆
          </span>
        </span>
        <span className="muted">›</span>
      </button>
    </li>
  );
}
