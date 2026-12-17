/**
 * 年費畫面：準備方式與續訂提醒的欄位、用途與預算裡的年費卡、首頁待確認事項、
 * 記下扣款與「明年也要把這筆年費列入預算嗎？」。
 */
import { useState, type ReactNode } from 'react';
import { addDays } from '../core/dates';
import { addYears, feeName, mdText, PREPARE_LABEL, remindFor, yearlyEnvelopes, yearlyTodos, type ReserveStatus, type YearlyPrepare } from '../core/yearly';
import { AmountInput, Card, Chip, ErrorText, Money, parseAmount, Sheet, useAction, useBalances, useLedger, useService } from './common';
import { envIcon, IconTile } from './icons';
import { googleCalendarUrl, icsText, renewalEvent, SYNC_CALENDAR_HINT } from '../core/calendar';
import { BudgetEditor } from './Week';

const ymd = (d: string) => `${Number(d.slice(0, 4))}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const money = (n: number) => `$${n.toLocaleString()}`;

/** 準備方式＋續訂提醒（設定年費、修改明年設定共用）。 */
export function YearlyFields({
  charge,
  prepare,
  onPrepare,
  remindOn,
  onRemind,
}: {
  charge: string;
  prepare: YearlyPrepare;
  onPrepare: (p: YearlyPrepare) => void;
  remindOn: string | undefined;
  onRemind: (d: string | undefined) => void;
}) {
  return (
    <>
      <span className="field-label">準備方式</span>
      <div className="chips" role="group" aria-label="準備方式">
        {(['due', 'monthly', 'weekly'] as const).map((p) => (
          <Chip key={p} active={prepare === p} onClick={() => onPrepare(p)}>
            {PREPARE_LABEL[p]}
          </Chip>
        ))}
      </div>
      <span className="field-label">續訂提醒</span>
      <div className="chips" role="group" aria-label="續訂提醒">
        <Chip active={!remindOn} onClick={() => onRemind(undefined)}>
          不提醒
        </Chip>
        <Chip active={!!remindOn} onClick={() => onRemind(remindOn ?? (charge ? addDays(charge, -7) : undefined))}>
          提醒我決定要不要續訂
        </Chip>
      </div>
      {remindOn !== undefined && (
        <label>
          <span className="field-label">提醒日期（到了這天，App 會列在待確認事項，直到你決定）</span>
          <input type="date" aria-label="提醒日期" value={remindOn} max={charge || undefined} onChange={(e) => onRemind(e.target.value || undefined)} />
        </label>
      )}
    </>
  );
}

function prepareLine(st: ReserveStatus) {
  if (st.prepare === 'due') return `扣款日 ${ymd(st.charge)}・到期當月再安排`;
  const unit = st.prepare === 'weekly' ? '週' : '月';
  return `扣款日 ${ymd(st.charge)}・${PREPARE_LABEL[st.prepare]}，建議每${unit} ${money(st.per)}`;
}

/** 用途與預算：每筆年費一張卡。 */
export function YearlyCards({ onToast }: { onToast: (m: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const list = yearlyEnvelopes(data, svc.today());
  const [edit, setEdit] = useState<ReserveStatus | null>(null);
  const [cal, setCal] = useState<ReserveStatus | null>(null);
  const today = svc.today();
  if (!list.length) return null;
  return (
    <>
      {list.map((st) => (
        <section key={st.envelope.id} className="card budget-card yearly-card" aria-label={`${st.envelope.name}年費`}>
          <div className="budget-head">
            <IconTile icon={envIcon(st.envelope)} tone="blue" />
            <span className="grow">
              <strong>
                {st.envelope.name}（年費 {money(st.rule.amount)}）
              </strong>
              <small className="muted">{prepareLine(st)}</small>
            </span>
            <span className="budget-left">
              <Money value={st.reserved} />
            </span>
          </div>
          {!st.decide && st.prepare !== 'due' && (
            <div className="bar" aria-hidden>
              <span style={{ width: `${Math.min(100, (st.reserved / st.rule.amount) * 100)}%` }} />
            </div>
          )}
          {!st.decide && <PrepareText st={st} />}
          <YearlyActions st={st} onToast={onToast} />
          {st.remindOn && !st.decide && !st.renewConfirmed && today <= st.remindOn && (
            <div className="cal-row">
              <small className="muted">放進手機行事曆，沒開 App 也會在 {ymd(st.remindOn)} 通知你</small>
              <button className="secondary" onClick={() => setCal(st)}>
                📅 加入行事曆
              </button>
            </div>
          )}
          <div className="budget-foot">
            <small className="muted">
              {st.remindOn ? `續訂提醒：${ymd(st.remindOn)}${st.renewConfirmed ? '（已決定繼續）' : ''}` : '不提醒續訂'}・不算日常預算
            </small>
            <button className="link small" onClick={() => setEdit(st)}>
              年費設定 ›
            </button>
          </div>
        </section>
      ))}
      {edit && <BudgetEditor envelope={edit.envelope} onClose={() => setEdit(null)} />}
      {cal && <CalendarSheet st={cal} onClose={() => setCal(null)} />}
    </>
  );
}

function PrepareText({ st }: { st: ReserveStatus }) {
  if (st.prepare === 'due') {
    if (!st.inChargeMonth)
      return (
        <p className="yearly-line muted small">
          平常月份不用撥錢・{st.charge.slice(0, 4)} 年 {Number(st.charge.slice(5, 7))} 月再安排 {money(st.rule.amount)}
        </p>
      );
    return st.pending > 0 ? (
      <p className="yearly-line due">
        <strong>
          {feeName(st.envelope.name)} {money(st.rule.amount)}，待安排
        </strong>
        <small>
          {ymd(st.charge)} 扣款{st.reserved > 0 ? `・已安排 ${money(st.reserved)}，還差 ${money(st.pending)}` : ''}
        </small>
      </p>
    ) : (
      <p className="yearly-line muted small">已安排 {money(st.reserved)}，等 {ymd(st.charge)} 扣款後記下支出</p>
    );
  }
  const unit = st.prepare === 'weekly' ? '週' : '月';
  const thisUnit = st.prepare === 'weekly' ? '這週' : '本月';
  return (
    <p className="yearly-line muted small">
      已預留 {money(st.reserved)} / {money(st.rule.amount)}
      {st.chargeDue
        ? ''
        : `・第 ${st.slotIndex + 1}/${st.slots} 次・${thisUnit}建議 ${money(st.per)}${st.slotIn > 0 ? `，${thisUnit}已撥入 ${money(st.slotIn)}` : ''}${st.pending > 0 ? `，還差 ${money(st.pending)}` : ''}`}
      {!st.chargeDue && st.slots - st.slotIndex > 1 && st.reserved < st.rule.amount ? `・下個${unit === '週' ? '週' : '月'}起建議每${unit} ${money(st.nextPer)}` : ''}
    </p>
  );
}

/** 年費需要處理的動作：決定明年、續訂提醒、扣款日、預留／安排。 */
export function YearlyActions({ st, onToast, compact }: { st: ReserveStatus; onToast: (m: string) => void; compact?: boolean }) {
  const svc = useService();
  const [sheet, setSheet] = useState<null | 'pay' | 'end' | 'reserve'>(null);
  const { error, busy, run } = useAction();
  let body: ReactNode = null;
  if (st.decide) {
    body = <DecidePanel st={st} onToast={onToast} />;
  } else if (st.reminding && !st.chargeDue) {
    body = (
      <div className="yearly-todo" role="group" aria-label={`${st.envelope.name}續訂提醒`}>
        <strong>
          {ymd(st.charge)} 要扣 {st.envelope.name} {money(st.rule.amount)}，要繼續訂閱嗎？
        </strong>
        <small className="muted">提醒日 {ymd(st.remindOn!)}・決定之前會一直列在這裡</small>
        <div className="row-btns">
          <button
            className="primary"
            disabled={busy}
            onClick={() => run(async () => {
              await svc.confirmYearly(st.envelope.id, st.charge);
              onToast(`${st.envelope.name}：繼續訂閱，${ymd(st.charge)} 扣款`);
            })}
          >
            繼續訂閱
          </button>
          <button className="secondary" onClick={() => setSheet('end')}>
            不續訂了
          </button>
        </div>
      </div>
    );
  } else if (st.chargeDue) {
    body = (
      <div className="yearly-todo" role="group" aria-label={`${st.envelope.name}扣款`}>
        <strong>
          {ymd(st.charge)} 扣款日到了：{st.envelope.name} {money(st.rule.amount)}
        </strong>
        <small className="muted">實際扣款後再記下支出；沒有扣款（已在平台取消）就結束這筆。</small>
        <div className="row-btns">
          <button className="primary" onClick={() => setSheet('pay')}>
            記下扣款
          </button>
          <button className="secondary" onClick={() => setSheet('end')}>
            沒有扣款，結束這筆
          </button>
        </div>
      </div>
    );
  } else if (!compact && st.pending > 0) {
    body = (
      <button className="secondary block" onClick={() => setSheet('reserve')}>
        {st.prepare === 'due' ? `從待安排撥入 ${money(st.pending)}` : `預留${st.prepare === 'weekly' ? '這週' : '本月'}建議 ${money(st.pending)}`}
      </button>
    );
  }
  return (
    <>
      {body}
      <ErrorText error={error} />
      {sheet === 'pay' && <ChargeSheet st={st} onClose={() => setSheet(null)} onToast={onToast} />}
      {sheet === 'end' && <EndSheet st={st} onClose={() => setSheet(null)} onToast={onToast} />}
      {sheet === 'reserve' && <ReserveSheet st={st} onClose={() => setSheet(null)} onToast={onToast} />}
    </>
  );
}

/** 首頁：年費待確認事項（提醒、扣款日、待決定明年）。錯過提醒日之後開 App 也會看到。 */
export function YearlyTodo({ onToast }: { onToast: (m: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const list = yearlyTodos(data, svc.today());
  if (!list.length) return null;
  return (
    <Card title="待確認事項">
      {list.map((st) => (
        <div key={st.envelope.id} className="todo-item">
          <YearlyActions st={st} onToast={onToast} compact />
        </div>
      ))}
    </Card>
  );
}

function ReserveSheet({ st, onClose, onToast }: { st: ReserveStatus; onClose: () => void; onToast: (m: string) => void }) {
  const svc = useService();
  const bal = useBalances();
  const [amount, setAmount] = useState(String(st.pending));
  const { error, busy, run } = useAction();
  const amt = parseAmount(amount);
  return (
    <Sheet onClose={onClose} label="年費預留">
      <h2 className="sheet-title">{st.envelope.name} {st.prepare === 'due' ? '安排' : '預留'}</h2>
      <span className="field-label">這次實際撥入（建議 {money(st.pending)}）</span>
      <AmountInput value={amount} onChange={setAmount} autoFocus />
      <p className="hint">
        從待安排合計（目前 {money(bal.unassigned)}）撥進「{st.envelope.name}」。只記你確認撥入的金額
        {st.prepare === 'due' ? '。' : '，之後按剩餘金額與期數重算建議。'}
      </p>
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy || amt <= 0}
        onClick={async () => {
          if (await run(() => svc.reserveYearly(st.envelope.id, amt))) {
            onToast(`${st.envelope.name}已${st.prepare === 'due' ? '安排' : '預留'} ${money(amt)}`);
            onClose();
          }
        }}
      >
        確認撥入 {money(amt)}
      </button>
    </Sheet>
  );
}

function EndSheet({ st, onClose, onToast }: { st: ReserveStatus; onClose: () => void; onToast: (m: string) => void }) {
  const svc = useService();
  const [back, setBack] = useState(true);
  const { error, busy, run } = useAction();
  return (
    <Sheet onClose={onClose} label="結束這筆年費">
      <h2 className="sheet-title">不續訂 {st.envelope.name}</h2>
      <p>結束這次待辦，不產生支出。之後不再提醒，也不再列入預算；「{st.envelope.name}」用途會保留，需要時可以重新設定年費。</p>
      {st.remindOn && <p className="sync-hint" role="note">{SYNC_CALENDAR_HINT}</p>}
      {st.reserved > 0 && (
        <label className="check-row">
          <input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} />
          已準備的 {money(st.reserved)} 退回待安排
        </label>
      )}
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy}
        onClick={async () => {
          if (await run(() => svc.endYearly({ envelopeId: st.envelope.id, charge: st.charge, returnReserved: back }))) {
            onToast(`已結束${feeName(st.envelope.name)}，沒有記支出${st.remindOn ? `\n${SYNC_CALENDAR_HINT}` : ''}`);
            onClose();
          }
        }}
      >
        確認不續訂
      </button>
    </Sheet>
  );
}

/** 記下扣款；記好之後直接問明年要不要列入。關掉也沒關係，卡片會留在年費與待確認事項。 */
function ChargeSheet({ st, onClose, onToast }: { st: ReserveStatus; onClose: () => void; onToast: (m: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const bal = useBalances();
  const { error, busy, run } = useAction();
  const accounts = data.accounts.filter((a) => !a.archivedAt);
  const [acc, setAcc] = useState(accounts[0]?.id ?? '');
  const [amount, setAmount] = useState(String(st.rule.amount));
  const [date, setDate] = useState(st.charge <= svc.today() ? st.charge : svc.today());
  const [opId] = useState(() => svc.newOperationId());
  const [paidCharge, setPaidCharge] = useState<string | null>(null);
  const amt = parseAmount(amount);
  const gap = Math.max(0, amt - st.reserved);
  if (paidCharge) {
    const now = yearlyEnvelopes(svc.snapshot, svc.today()).find((x) => x.envelope.id === st.envelope.id);
    return (
      <Sheet onClose={onClose} label="明年也要列入預算嗎">
        <h2 className="sheet-title">已記下{feeName(st.envelope.name)}</h2>
        <p className="muted small">今年這筆已存好，只有一筆支出。現在決定或稍後再決定都可以。</p>
        {now?.decide ? (
          <DecidePanel st={now} onToast={onToast} onDone={onClose} />
        ) : (
          <button className="primary block" onClick={onClose}>
            完成
          </button>
        )}
      </Sheet>
    );
  }
  return (
    <Sheet onClose={onClose} label="記錄年費扣款">
      <h2 className="sheet-title">{feeName(st.envelope.name)} 扣款</h2>
      <AmountInput value={amount} onChange={setAmount} />
      <label>
        <span className="field-label">扣款日期</span>
        <input type="date" value={date} max={svc.today()} onChange={(e) => setDate(e.target.value)} />
      </label>
      <span className="field-label">付款帳戶</span>
      <div className="chips">
        {accounts.map((a) => (
          <Chip key={a.id} active={acc === a.id} onClick={() => setAcc(a.id)}>
            {a.name}
          </Chip>
        ))}
      </div>
      <p className="hint">
        實際繳費才記支出。已準備 {money(st.reserved)}
        {gap > 0 ? `，不足的 ${money(gap)} 從待安排（目前 ${money(bal.unassigned)}）補上。` : '，足夠支付。'}
      </p>
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy || amt <= 0 || !acc}
        onClick={async () => {
          if (await run(() => svc.payYearly({ opId, envelopeId: st.envelope.id, charge: st.charge, accountId: acc, amount: amt, date }))) {
            onToast(`已記下${feeName(st.envelope.name)} ${money(amt)}`);
            setPaidCharge(st.charge);
          }
        }}
      >
        記下扣款 {money(amt)}
      </button>
    </Sheet>
  );
}

/** 「明年也要把這筆年費列入預算嗎？」：一鍵保留、修改後保留、明年不列入。 */
export function DecidePanel({ st, onToast, onDone }: { st: ReserveStatus; onToast: (m: string) => void; onDone?: () => void }) {
  const svc = useService();
  const d = st.decide!;
  const [editing, setEditing] = useState(false);
  const [charge, setCharge] = useState(addYears(d.charge, 1));
  const [amount, setAmount] = useState(String(st.rule.amount));
  const [prepare, setPrepare] = useState<YearlyPrepare>(st.prepare);
  const [remindOn, setRemind] = useState<string | undefined>(remindFor(st.rule, addYears(d.charge, 1)));
  const { error, busy, run } = useAction();
  const keep = async (p: { chargeDate: string; amount: number; reserve: YearlyPrepare; remindOn?: string }) => {
    if (await run(() => svc.decideYearly({ envelopeId: st.envelope.id, paidCharge: d.charge, keep: true, ...p }))) {
      onToast(`${st.envelope.name}：已保留到明年（${ymd(p.chargeDate)} 扣款）${p.remindOn ? `\n可以在年費卡把 ${ymd(p.remindOn)} 的提醒加入行事曆` : ''}`);
      onDone?.();
    }
  };
  const defaults = { chargeDate: addYears(d.charge, 1), amount: st.rule.amount, reserve: st.prepare, remindOn: remindFor(st.rule, addYears(d.charge, 1)) };
  return (
    <div className="decide-box" role="group" aria-label="明年也要把這筆年費列入預算嗎">
      <strong>明年也要把這筆年費列入預算嗎？</strong>
      <small className="muted">
        今年 {ymd(d.tx.date)} 已繳 {money(d.amount)}（已記帳）
      </small>
      {!editing ? (
        <dl className="decide-sum">
          <dt>下次扣款日</dt>
          <dd>{ymd(defaults.chargeDate)}</dd>
          <dt>金額</dt>
          <dd>{money(defaults.amount)}</dd>
          <dt>準備方式</dt>
          <dd>{PREPARE_LABEL[defaults.reserve]}</dd>
          <dt>續訂提醒</dt>
          <dd>{defaults.remindOn ? `${ymd(defaults.remindOn)}（${mdText(defaults.chargeDate)} 前 ${Math.round((Date.parse(defaults.chargeDate) - Date.parse(defaults.remindOn)) / 86_400_000)} 天）` : '不提醒'}</dd>
        </dl>
      ) : (
        <div className="decide-edit">
          <label>
            <span className="field-label">下次扣款日</span>
            <input type="date" aria-label="下次扣款日" value={charge} onChange={(e) => setCharge(e.target.value)} />
          </label>
          <span className="field-label">金額</span>
          <AmountInput value={amount} onChange={setAmount} />
          <YearlyFields charge={charge} prepare={prepare} onPrepare={setPrepare} remindOn={remindOn} onRemind={setRemind} />
        </div>
      )}
      <ErrorText error={error} />
      {!editing ? (
        <div className="decide-btns">
          <button className="primary block" disabled={busy} onClick={() => keep(defaults)}>
            保留到明年
          </button>
          <button className="secondary block" disabled={busy} onClick={() => setEditing(true)}>
            修改後保留
          </button>
        </div>
      ) : (
        <button
          className="primary block"
          disabled={busy}
          onClick={() => keep({ chargeDate: charge, amount: parseAmount(amount), reserve: prepare, remindOn })}
        >
          儲存並保留到明年
        </button>
      )}
      <button
        className="link block"
        disabled={busy}
        onClick={async () => {
          if (await run(() => svc.decideYearly({ envelopeId: st.envelope.id, paidCharge: d.charge, keep: false }))) {
            onToast(`${st.envelope.name}：明年不列入預算`);
            onDone?.();
          }
        }}
      >
        明年不列入
      </button>
    </div>
  );
}

/** 加入行事曆：先確認日期與時間，再開 Google 日曆（Android 會開日曆 App 或網頁，按儲存才加入）。 */
function CalendarSheet({ st, onClose }: { st: ReserveStatus; onClose: () => void }) {
  const svc = useService();
  const [time, setTime] = useState('09:00');
  const ev = renewalEvent({ name: st.envelope.name, envelopeId: st.envelope.id, charge: st.charge, remindOn: st.remindOn!, time: time || '09:00' });
  const download = () => {
    const blob = new Blob([icsText(ev, new Date().toISOString())], { type: 'text/calendar;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `續訂提醒_${st.envelope.name}_${ev.date}.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  void svc;
  return (
    <Sheet onClose={onClose} label="加入行事曆">
      <h2 className="sheet-title">加入行事曆</h2>
      <dl className="decide-sum" aria-label="行事曆事件">
        <dt>標題</dt>
        <dd>{ev.title}</dd>
        <dt>日期</dt>
        <dd>{ymd(ev.date)}</dd>
        <dt>說明</dt>
        <dd>{ev.details}</dd>
      </dl>
      <label>
        <span className="field-label">活動開始時間</span>
        <input type="time" aria-label="活動開始時間" value={time} onChange={(e) => setTime(e.target.value)} />
      </label>
      <small className="muted">通知時間可在 Google 日曆中調整</small>
      <p className="hint">
        會開啟 Google 日曆並帶入這筆事件，確認無誤後按「儲存」。只加入這一年的提醒；繳完並選「保留到明年」後，再回來加入下一年。要改日期請到「年費設定」。
      </p>
      <a className="primary block btn-link" href={googleCalendarUrl(ev)} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(onClose, 300)}>
        用 Google 日曆加入
      </a>
      <button className="link block" onClick={download}>
        改用行事曆檔（.ics，其他行事曆 App）
      </button>
    </Sheet>
  );
}
