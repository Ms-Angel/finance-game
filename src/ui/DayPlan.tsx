import { useMemo, useState } from 'react';
import { addDays, shortDate } from '../core/dates';
import { dayStatus, monthlyBills, planAdjust, planArrange, reserveStatus, yearlyEnvelopes, type AdjustSource, type ReserveStatus } from '../core/plan';
import type { Envelope } from '../core/types';
import { budgetLines, monthCycle, spentIn } from '../core/week';
import { AmountInput, Chip, ErrorText, Money, parseAmount, Sheet, useAction, useBalances, useLedger, useService } from './common';
import { envIcon, IconTile } from './icons';
import { CompanionBubble, useCompanion } from './Companion';
import { COMPANION_TEXT } from '../game/companion';
import { DepositResult, starsBefore } from './Surplus';

/** 月預算：整期（例如 5 號起算）的用量，帳單一次扣款也看得出本月是否在預算內。 */
export function MonthLine({ envelopeId, amount, anchorDay }: { envelopeId: string; amount: number; anchorDay: number }) {
  const data = useLedger();
  const svc = useService();
  const c = monthCycle(svc.today(), anchorDay);
  const spent = spentIn(data, envelopeId, c.start, c.end);
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  return (
    <p className="month-line small">
      本期 {md(c.start)}–{md(c.end)}：已用 <Money value={spent} /> / <Money value={amount} />・{spent <= amount ? `剩 $${(amount - spent).toLocaleString()}` : `超出 $${(spent - amount).toLocaleString()}`}
    </p>
  );
}

/** 預算卡上的「今天」一列：今天剩多少、調整今天、安排這筆結餘。 */
export function TodayLine({ envelope, onToast }: { envelope: Envelope; onToast: (m: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const today = svc.today();
  const st = dayStatus(data, envelope.id, today);
  // 昨天的剩餘：同一套規則（未結算的週、實際可動用的錢），沒安排就留在原分帳
  const yesterday = addDays(today, -1);
  const ys = dayStatus(data, envelope.id, yesterday);
  const [sheet, setSheet] = useState<'adjust' | 'arrange' | 'arrange-y' | null>(null);
  const [later, setLater] = useState(false);
  if (!st) return null;
  return (
    <>
    <div className="today-line">
      <span className="grow">
        今天{envelope.name}
        {st.left >= 0 ? '剩 ' : '超出 '}
        <strong className={st.left < 0 ? 'neg' : ''}>
          <Money value={Math.abs(st.left)} />
        </strong>
        <small className="muted">（今天預算 ${st.budget.toLocaleString()}）</small>
      </span>
      <span className="today-actions">
        <button className="link small" onClick={() => setSheet('adjust')}>
          調整今天
        </button>
        {st.arrangeable > 0 && (
          <button className="chip-btn" onClick={() => setSheet('arrange')}>
            安排這 ${st.arrangeable.toLocaleString()}
          </button>
        )}
      </span>
      {sheet === 'adjust' && <AdjustSheet envelope={envelope} onClose={() => setSheet(null)} onToast={onToast} />}
      {sheet === 'arrange' && <ArrangeSheet envelope={envelope} onClose={() => setSheet(null)} onToast={onToast} />}
      {sheet === 'arrange-y' && <ArrangeSheet envelope={envelope} date={yesterday} onClose={() => setSheet(null)} onToast={onToast} />}
    </div>
    {st.left < 0 && (
      // 超支：金額與兩個去向一律顯示；鼓勵與安慰開啟時再加角色的一句話
      <div className="over-box" role="status" aria-label={`今天${envelope.name}超出`}>
        <CompanionBubble kind="comfort" text={COMPANION_TEXT.overDay(-st.left)} />
        {later ? (
          <p className="small muted">今天{envelope.name}超出 ${(-st.left).toLocaleString()}，先保留，週末結算時再一起決定。</p>
        ) : (
          <div className="over-actions">
            <button className="secondary small" onClick={() => setSheet('adjust')}>
              調整預算
            </button>
            <button className="link small" onClick={() => setLater(true)}>
              稍後處理
            </button>
          </div>
        )}
      </div>
    )}
    {ys && ys.arrangeable > 0 && (
      <div className="today-line yesterday-line">
        <span className="grow">
          昨日剩餘可安排 <strong><Money value={ys.arrangeable} /></strong>
          <small className="muted">（{shortDate(yesterday)} {envelope.name}預算 ${ys.budget.toLocaleString()}，用了 ${ys.spent.toLocaleString()}）</small>
        </span>
        <button className="link small" onClick={() => setSheet('arrange-y')}>
          安排昨日剩餘
        </button>
      </div>
    )}
    </>
  );
}

/** 當天調整預算：儲存前顯示多出的錢從哪裡來，以及受影響的日期與分帳。 */
export function AdjustSheet({ envelope, onClose, onToast }: { envelope: Envelope; onClose: () => void; onToast: (m: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const today = svc.today();
  const st = dayStatus(data, envelope.id, today)!;
  const { error, busy, run } = useAction();
  const [amount, setAmount] = useState(String(st.budget));
  const [kind, setKind] = useState<AdjustSource['kind']>('later');
  const others = budgetLines(data, svc.currentPeriod()).filter((l) => l.envelope.id !== envelope.id);
  const [other, setOther] = useState(others[0]?.envelope.id ?? '');
  const [opId] = useState(() => svc.newOperationId());
  const companion = useCompanion();
  const amt = parseAmount(amount);
  const source: AdjustSource = kind === 'envelope' ? { kind, envelopeId: other } : { kind };
  const plan = useMemo(() => {
    if (amt === st.budget) return null;
    try {
      return planAdjust(data, { envelopeId: envelope.id, date: today, newAmount: amt, source });
    } catch (e) {
      return (e as Error).message;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, amt, kind, other]);
  const up = amt > st.budget;
  return (
    <Sheet onClose={onClose} label="調整今天的預算">
      <h2 className="sheet-title">
        調整今天的{envelope.name}・{shortDate(today)}
      </h2>
      <p className="muted small">
        今天原本 ${st.budget.toLocaleString()}，已用 ${st.spent.toLocaleString()}
      </p>
      <AmountInput value={amount} onChange={setAmount} autoFocus />
      <span className="field-label">{up ? '多出的錢從哪裡來' : '少用的錢放到哪裡'}</span>
      <div className="chips">
        <Chip active={kind === 'later'} onClick={() => setKind('later')}>
          {up ? '本週之後幾天' : '加回本週之後幾天'}
        </Chip>
        {others.length > 0 && (
          <Chip active={kind === 'envelope'} onClick={() => setKind('envelope')}>
            {up ? '其他用途' : '給其他用途'}
          </Chip>
        )}
        <Chip active={kind === 'unassigned'} onClick={() => setKind('unassigned')}>
          {up ? '待安排合計' : '還給待安排'}
        </Chip>
      </div>
      {kind === 'envelope' && (
        <select value={other} onChange={(e) => setOther(e.target.value)} aria-label="來源用途">
          {others.map((l) => (
            <option key={l.envelope.id} value={l.envelope.id}>
              {l.envelope.name}（本週剩 {l.remaining.toLocaleString()}）
            </option>
          ))}
        </select>
      )}
      {plan && typeof plan !== 'string' && (
        <div className="source-line" role="status">
          <strong>{plan.from}</strong>
          <small className="muted">會受影響的日期與用途</small>
          <ul className="impact-list">
            {plan.impacts.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      {typeof plan === 'string' && <p className="error">{plan}</p>}
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy || !plan || typeof plan === 'string'}
        onClick={async () => {
          if (await run(() => svc.adjustDay({ opId, envelopeId: envelope.id, newAmount: amt, source }))) {
            // 調整結果一律顯示；開啟「顯示鼓勵與安慰」時再加一句鼓勵
            const after = dayStatus(svc.snapshot, envelope.id, today);
            const lines = [
              `今天${envelope.name}預算 $${st.budget.toLocaleString()} → $${amt.toLocaleString()}（今天剩 $${(after?.left ?? amt - st.spent).toLocaleString()}）`,
              typeof plan === 'object' && plan ? plan.from : '',
            ];
            if (companion.comfort) lines.push(COMPANION_TEXT.adjusted());
            onToast(lines.filter(Boolean).join('\n'));
            onClose();
          }
        }}
      >
        儲存調整
      </button>
    </Sheet>
  );
}

interface Row {
  type: 'deposit' | 'move';
  to: string;
  amount: string;
}

/** 安排今天的結餘：存到撲滿、挪給其他分帳；沒安排的留作原分帳。 */
export function ArrangeSheet({
  envelope,
  date,
  onClose,
  onToast,
}: {
  envelope: Envelope;
  /** 要安排哪一天的結餘；預設今天 */
  date?: string;
  onClose: () => void;
  onToast: (m: string) => void;
}) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const day = date ?? svc.today();
  const isToday = day === svc.today();
  const dayName = isToday ? '今天' : `昨天（${shortDate(day)}）`;
  const st = dayStatus(data, envelope.id, day)!;
  const { error, busy, run } = useAction();
  const targets = data.envelopes.filter((e) => !e.archivedAt && (e.kind === 'goal' || e.kind === 'piggy'));
  const spend = budgetLines(data, svc.currentPeriod())
    .map((l) => l.envelope)
    .filter((e) => e.id !== envelope.id);
  const [rows, setRows] = useState<Row[]>(() => [
    ...(targets.length ? [{ type: 'deposit' as const, to: targets[0].id, amount: '' }] : []),
    ...(spend.length ? [{ type: 'move' as const, to: spend[0].id, amount: '' }] : []),
  ]);
  const [opId] = useState(() => svc.newOperationId());
  const [done, setDone] = useState<{ deposits: { envelopeId: string; amount: number }[]; stars: Record<string, number> } | null>(null);
  const input = {
    envelopeId: envelope.id,
    date: day,
    deposits: rows.filter((r) => r.type === 'deposit').map((r) => ({ toEnvelopeId: r.to, amount: parseAmount(r.amount) })),
    moves: rows.filter((r) => r.type === 'move').map((r) => ({ toEnvelopeId: r.to, amount: parseAmount(r.amount) })),
  };
  const used = [...input.deposits, ...input.moves].reduce((s, x) => s + x.amount, 0);
  const plan = useMemo(() => {
    if (!used) return null;
    try {
      return planArrange(data, input);
    } catch (e) {
      return (e as Error).message;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, JSON.stringify(rows)]);
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const keep = st.arrangeable - used;
  if (done)
    return (
      <Sheet onClose={onClose} label={`安排${isToday ? '今天' : '昨天'}的結餘`}>
        <div className="settle-done">
          <DepositResult deposits={done.deposits} stars={done.stars} />
          <button className="primary block" onClick={onClose}>
            完成
          </button>
        </div>
      </Sheet>
    );
  return (
    <Sheet onClose={onClose} label={`安排${isToday ? '今天' : '昨天'}的結餘`}>
      <h2 className="sheet-title">
        安排{dayName}{envelope.name}的 ${st.arrangeable.toLocaleString()}
      </h2>
      <p className="muted small">沒有安排的部分會留作{envelope.name}，之後仍可以再安排。已存入、已挪走的錢不會再算進週結餘。</p>
      {rows.map((r, i) => (
        <div key={i} className="arrange-row">
          <span className="arrange-label">{r.type === 'deposit' ? '存到' : '挪給'}</span>
          <select value={r.to} onChange={(e) => set(i, { to: e.target.value })} aria-label={r.type === 'deposit' ? '存到哪個撲滿' : '挪給哪個用途'}>
            {(r.type === 'deposit' ? targets : spend).map((e) => (
              <option key={e.id} value={e.id}>
                {envIcon(e)} {e.name}
                {r.type === 'deposit' ? `（目前 ${(bal.envelope.get(e.id) ?? 0).toLocaleString()}）` : ''}
              </option>
            ))}
          </select>
          <AmountInput value={r.amount} onChange={(v) => set(i, { amount: v })} />
        </div>
      ))}
      <div className="row">
        {targets.length > 0 && (
          <button className="link small" onClick={() => setRows([...rows, { type: 'deposit', to: targets[0].id, amount: '' }])}>
            ＋ 再存一個撲滿
          </button>
        )}
        {spend.length > 0 && (
          <button className="link small" onClick={() => setRows([...rows, { type: 'move', to: spend[0].id, amount: '' }])}>
            ＋ 再挪一個用途
          </button>
        )}
      </div>
      <div className="keep-line">
        留作{envelope.name}：<strong>${Math.max(0, keep).toLocaleString()}</strong>
      </div>
      {plan && typeof plan !== 'string' && (
        <div className="source-line" role="status">
          <small className="muted">這 ${st.arrangeable.toLocaleString()} 會這樣安排</small>
          <ul className="impact-list">
            {plan.lines.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      {typeof plan === 'string' && <p className="error">{plan}</p>}
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy || !plan || typeof plan === 'string'}
        onClick={async () => {
          const dep = input.deposits.filter((d) => d.amount);
          const stars = starsBefore(data, dep.map((d) => d.toEnvelopeId));
          if (await run(() => svc.arrangeDay({ opId, envelopeId: envelope.id, date: day, deposits: input.deposits, moves: input.moves }))) {
            if (dep.length) {
              // 有存入：留在這裡顯示存入結果與目標進度，按「完成」才關
              setDone({ deposits: dep.map((d) => ({ envelopeId: d.toEnvelopeId, amount: d.amount })), stars });
              return;
            }
            onToast(`已安排${isToday ? '今天' : '昨天'}的結餘`);
            onClose();
          }
        }}
      >
        確認安排
      </button>
    </Sheet>
  );
}

/** 月繳帳單卡（帳單一次扣）：本期扣了沒、分帳的錢夠不夠；不算進每週可用。 */
export function BillCards({ onToast }: { onToast: (m: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const list = monthlyBills(data, svc.today());
  const { error, run } = useAction();
  if (!list.length) return null;
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  return (
    <>
      {list.map((b) => {
        const paid = b.spent >= b.rule.amount;
        return (
          <section key={b.envelope.id} className="card budget-card bill-card">
            <div className="budget-head">
              <IconTile icon={envIcon(b.envelope)} tone="blue" />
              <span className="grow">
                <strong>{b.envelope.name}（月繳帳單）</strong>
                <small className="muted">
                  本期 {md(b.start)}–{md(b.end)}・每月 ${b.rule.amount.toLocaleString()}
                </small>
              </span>
              <span className={`budget-left ${paid ? 'paid' : ''}`}>{paid ? '本期已扣' : '本期未扣'}</span>
            </div>
            <p className="month-line small">
              本期已扣 <Money value={b.spent} /> / <Money value={b.rule.amount} />・用途裡有 <Money value={b.money} />
              ・不算進每週可用
            </p>
            {b.pending > 0 && (
              <button
                className="secondary block"
                onClick={() =>
                  run(async () => {
                    await svc.allocate({ toEnvelopeId: b.envelope.id, amount: b.pending, memo: `${b.envelope.name}預留` });
                    onToast(`${b.envelope.name}已預留 ${b.pending.toLocaleString()}`);
                  })
                }
              >
                從待安排預留 ${b.pending.toLocaleString()}
              </button>
            )}
          </section>
        );
      })}
      <ErrorText error={error} />
    </>
  );
}

/** 年費預留卡：已預留多少、下次扣款日、本期該預留多少。 */
export function YearlyCards({ onToast }: { onToast: (m: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const list = yearlyEnvelopes(data, svc.today());
  const [charge, setCharge] = useState<ReserveStatus | null>(null);
  const { error, run } = useAction();
  if (!list.length) return null;
  return (
    <>
      {list.map((st) => (
        <section key={st.envelope.id} className="card budget-card yearly-card">
          <div className="budget-head">
            <IconTile icon={envIcon(st.envelope)} tone="blue" />
            <span className="grow">
              <strong>{st.envelope.name}（年費）</strong>
              <small className="muted">
                扣款日 {st.charge.slice(0, 4)}/{shortDate(st.charge)}・{st.rule.reserve === 'weekly' ? '每週' : '每月'}預留約 ${st.per.toLocaleString()}
              </small>
            </span>
            <span className="budget-left">
              <Money value={st.reserved} />
            </span>
          </div>
          <div className="bar" aria-hidden>
            <span style={{ width: `${Math.min(100, (st.reserved / st.rule.amount) * 100)}%` }} />
          </div>
          <div className="budget-foot">
            <small className="muted">
              已預留 ${st.reserved.toLocaleString()} / ${st.rule.amount.toLocaleString()}・到今天應預留 ${st.due.toLocaleString()}・跨週跨月保留，不算日常預算
            </small>
          </div>
          {st.pending > 0 && (
            <button
              className="secondary block"
              onClick={() => run(async () => {
                await svc.reserveYearly(st.envelope.id);
                onToast(`${st.envelope.name}已預留 $${st.pending.toLocaleString()}`);
              })}
            >
              從待安排預留 ${st.pending.toLocaleString()}
            </button>
          )}
          {st.chargeDue && (
            <button className="primary block" onClick={() => setCharge(st)}>
              今天扣款：記這筆 ${st.rule.amount.toLocaleString()} 支出
            </button>
          )}
        </section>
      ))}
      <ErrorText error={error} />
      {charge && <ChargeSheet st={charge} onClose={() => setCharge(null)} onToast={onToast} />}
    </>
  );
}

function ChargeSheet({ st, onClose, onToast }: { st: ReserveStatus; onClose: () => void; onToast: (m: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const accounts = data.accounts.filter((a) => !a.archivedAt);
  const [acc, setAcc] = useState(accounts[0]?.id ?? '');
  const [amount, setAmount] = useState(String(st.rule.amount));
  return (
    <Sheet onClose={onClose} label="記錄年費扣款">
      <h2 className="sheet-title">{st.envelope.name} 扣款</h2>
      <AmountInput value={amount} onChange={setAmount} />
      <span className="field-label">付款帳戶</span>
      <div className="chips">
        {accounts.map((a) => (
          <Chip key={a.id} active={acc === a.id} onClick={() => setAcc(a.id)}>
            {a.name}
          </Chip>
        ))}
      </div>
      <p className="hint">實際扣款時才記支出，從已預留的 ${st.reserved.toLocaleString()} 扣。</p>
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy}
        onClick={async () => {
          if (await run(() => svc.expense({ accountId: acc, envelopeId: st.envelope.id, amount: parseAmount(amount), memo: `${st.envelope.name}年費` }))) {
            onToast(`已記下${st.envelope.name}年費`);
            onClose();
          }
        }}
      >
        記下扣款
      </button>
    </Sheet>
  );
}

export { reserveStatus };
