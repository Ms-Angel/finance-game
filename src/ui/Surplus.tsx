import { useMemo, useState } from 'react';
import {
  depositable,
  eligibilityByWeek,
  planSources,
  readDeposit,
  settlementOf,
  totalEligible, dailyDepositedIn,
  type SourceMode,
} from '../core/surplus';
import type { LedgerData, Transaction, WeekSettlement } from '../core/types';
import { AmountInput, Chip, ErrorText, Money, parseAmount, Sheet, useAction, useBalances, useLedger, useService } from './common';
import { envIcon } from './icons';
import { periodLabel } from './Week';
import { CompanionBubble } from './Companion';
import { COMPANION_TEXT } from '../game/companion';
import { goalProgress } from '../core/goals';
import { computeBalances } from '../core/ledger';

/** 可以存結餘的地方：儲蓄目標與無目的撲滿。 */
export function savingTargets(data: LedgerData) {
  const goalEnv = new Set(data.goals.filter((g) => !g.archivedAt).map((g) => g.envelopeId));
  return data.envelopes
    .filter((e) => !e.archivedAt && (e.kind === 'piggy' || e.kind === 'goal'))
    .sort((a, b) => Number(goalEnv.has(b.id)) - Number(goalEnv.has(a.id)) || a.order - b.order);
}

const nameOf = (data: LedgerData, id?: string) => (id ? (data.envelopes.find((e) => e.id === id)?.name ?? '?') : '待安排');

/** 「餐飲 150 元＋交通 50 元 → 旅行基金 200 元」 */
export function sourceText(data: LedgerData, sources: { envelopeId?: string; amount: number }[], to: string, amount: number) {
  return `${sources.map((s) => `${nameOf(data, s.envelopeId)} ${s.amount.toLocaleString()} 元`).join('＋')} → ${nameOf(data, to)} ${amount.toLocaleString()} 元`;
}

/**
 * 週結餘「存到目標」：選目標或撲滿、自填金額、確認前顯示錢從哪裡來，單一主按鈕「存到目標」。
 * 打開時取得一個操作編號，重按或重試都用同一個編號，只會記一次。
 */
export function DepositPanel({ settlement, onFinish }: { settlement: WeekSettlement; onFinish: () => void }) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const { error, busy, run } = useAction();
  const s = data.settlements.find((x) => x.id === settlement.id) ?? settlement;
  const max = depositable(data, s);
  const targets = savingTargets(data);
  const [to, setTo] = useState(targets[0]?.id);
  const [amount, setAmount] = useState(String(max || ''));
  const [mode, setMode] = useState<SourceMode>('auto');
  const [opId, setOpId] = useState(() => svc.newOperationId());
  const [done, setDone] = useState<{ name: string; to: string; amount: number; left: number; stars: Record<string, number> } | null>(null);
  const [more, setMore] = useState(false);
  const amt = parseAmount(amount);

  const preview = useMemo(() => {
    if (!to || amt <= 0) return { text: '', error: '' };
    if (amt > max) return { text: '', error: max ? `這週最多還能存 $${max.toLocaleString()}` : '這週沒有可存的結餘' };
    try {
      return { text: sourceText(data, planSources(data, s, amt, mode), to, amt), error: '' };
    } catch (e) {
      return { text: '', error: (e as Error).message };
    }
  }, [data, s, amt, max, mode, to]);

  const toName = nameOf(data, to);

  return (
    <div className="deposit">
      {done && !more && (
        <div className="settle-done" role="status">
          <DepositResult deposits={[{ envelopeId: done.to, amount: done.amount }]} stars={done.stars} />
          <p className="done-line">
            {done.left > 0 ? `本週還有 $${done.left.toLocaleString()} 可以稍後安排` : '這週結餘已全部安排'}
          </p>
          <button className="primary block" onClick={onFinish}>
            完成
          </button>
          {done.left > 0 && (
            <button className="link" onClick={() => setMore(true)}>
              繼續安排 ${done.left.toLocaleString()}
            </button>
          )}
        </div>
      )}
      {done && !more ? null : max <= 0 ? (
        !done && <p className="muted">這週沒有可存的結餘。</p>
      ) : targets.length === 0 ? (
        <p className="muted">先到「帳務 → 儲蓄撲滿」新增目標或撲滿，就能把結餘存進去。</p>
      ) : (
        <>
          <p className="muted small">選擇想存的目標撲滿與金額，存進去就會累積獎勵資格。也可以先留著之後安排。</p>
          <div className="target-grid">
            {targets.map((e) => (
              <button key={e.id} className={`target ${to === e.id ? 'active' : ''}`} onClick={() => setTo(e.id)}>
                <span className="target-icon" aria-hidden>
                  {envIcon(e)}
                </span>
                <span>
                  <strong>
                    {e.name}
                    {to === e.id ? ' ✓' : ''}
                  </strong>
                  <small className="muted">
                    {e.kind === 'piggy' ? '自由備用金' : '目前'} <Money value={bal.envelope.get(e.id) ?? 0} />
                  </small>
                </span>
              </button>
            ))}
          </div>
          <label className="field-label">想存入的金額（最多 ${max.toLocaleString()}）</label>
          <AmountInput value={amount} onChange={setAmount} />
          {amt > 0 && amt < max && <p className="hint">剩餘 ${(max - amt).toLocaleString()} 留後安排。</p>}
          <div className="chips">
            <Chip active={mode === 'auto'} onClick={() => setMode('auto')}>
              從本週預算結餘
            </Chip>
            <Chip active={mode === 'unassigned'} onClick={() => setMode('unassigned')}>
              從待安排存
            </Chip>
          </div>
          {preview.text && (
            <p className="source-line">
              <span className="muted small">這筆錢從哪裡來</span>
              <br />
              {preview.text}
            </p>
          )}
          <ErrorText error={preview.error || error} />
          <button
            className="primary block"
            disabled={busy || !to || amt <= 0 || !!preview.error}
            onClick={() =>
              run(async () => {
                const stars = starsBefore(svc.snapshot, [to!]);
                await svc.depositSurplus({ opId, settlementId: s.id, toEnvelopeId: to!, amount: amt, from: mode });
                const left = depositable(svc.snapshot, svc.snapshot.settlements.find((x) => x.id === s.id)!);
                setDone({ name: toName, to: to!, amount: amt, left, stars });
                setMore(false);
                setAmount(String(left || ''));
                setOpId(svc.newOperationId());
              })
            }
          >
            存到目標（{toName} ＋${amt.toLocaleString()}）
          </button>
        </>
      )}
      {(!done || more) && (
        <button className="secondary block" onClick={onFinish}>
          {more ? '完成' : '先不存，完成'}
        </button>
      )}
    </div>
  );
}

/** 已結算、還有結餘沒安排的週。 */
export function PendingSurplus() {
  const data = useLedger();
  const [open, setOpen] = useState<WeekSettlement | null>(null);
  const weeks = eligibilityByWeek(data).filter((w) => w.remaining > 0);
  if (!weeks.length) return null;
  return (
    <div className="pending-surplus">
      {weeks.map((w) => (
        <button key={w.settlement.id} className="pill-warning" onClick={() => setOpen(w.settlement)}>
          {periodLabel({ start: w.settlement.periodStart, end: w.settlement.periodEnd, days: 0, transition: false })} 還有結餘 $
          {w.remaining.toLocaleString()} 待安排，點此存到目標
        </button>
      ))}
      {open && (
        <Sheet onClose={() => setOpen(null)} label="存到目標">
          <h2 className="sheet-title">
            存到目標｜{periodLabel({ start: open.periodStart, end: open.periodEnd, days: 0, transition: false })}
          </h2>
          <DepositPanel settlement={open} onFinish={() => setOpen(null)} />
        </Sheet>
      )}
    </div>
  );
}

/** 獎勵資格：從帳本即時計算，不另存數字。點數在 Week 03 定價後換算。 */
export function EligibilityCard() {
  const data = useLedger();
  const weeks = eligibilityByWeek(data);
  const last = weeks[weeks.length - 1];
  const total = totalEligible(data);
  // 本週還沒結算：每日結餘存入已經算進本週的獎勵資格
  const svc = useService();
  const cur = svc.currentPeriod();
  const open = dailyDepositedIn(data, cur.start, cur.end);
  const curSettled = data.settlements.some((s) => s.periodStart === cur.start);
  const label = open > 0 && !curSettled ? { amt: open, p: cur, tag: '本週' } : last ? { amt: last.deposited, p: { start: last.settlement.periodStart, end: last.settlement.periodEnd }, tag: '結算週' } : null;
  return (
    <div className="eligibility">
      <span className="target-icon" aria-hidden>
        ⭐
      </span>
      <span>
        <strong>
          {label ? `本週已累積 ${label.amt.toLocaleString()} 元獎勵資格` : '還沒有獎勵資格'}
        </strong>
        <small className="muted">
          {label ? `（${periodLabel({ start: label.p.start, end: label.p.end, days: 0, transition: false })} ${label.tag}）` : ''}
          累計 {total.toLocaleString()} 元。把每日或每週結餘存到目標就會累積，點數在 Week 03 定價後換算。
        </small>
      </span>
    </div>
  );
}

/** 更正一筆結餘存入：改金額、換目標或刪除（誤記）。 */
export function SurplusEditSheet({ tx, onClose, onDone }: { tx: Transaction; onClose: () => void; onDone: (msg: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const d = readDeposit(tx);
  const s = settlementOf(data, tx);
  const [amount, setAmount] = useState(String(d.amount));
  const [to, setTo] = useState(d.toEnvelopeId);
  const [confirm, setConfirm] = useState(false);
  const targets = savingTargets(data);
  const amt = parseAmount(amount);
  return (
    <Sheet onClose={onClose} label="結餘存入">
      <h2 className="sheet-title">週結餘存入</h2>
      <p className="small">
        {s ? `${periodLabel({ start: s.periodStart, end: s.periodEnd, days: 0, transition: false })} 結算週・` : ''}
        {sourceText(data, d.sources, d.toEnvelopeId, d.amount)}
      </p>
      <p className="hint">記錯了才在這裡更正：獎勵資格會跟著更正後的金額調整。真正要用錢請用「提領」，已得的資格會保留。</p>
      <label className="field-label">金額</label>
      <AmountInput value={amount} onChange={setAmount} />
      <div className="field-label">存到</div>
      <div className="chips">
        {targets.map((e) => (
          <Chip key={e.id} active={to === e.id} onClick={() => setTo(e.id)}>
            {envIcon(e)} {e.name}
          </Chip>
        ))}
      </div>
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy || amt <= 0 || (amt === d.amount && to === d.toEnvelopeId)}
        onClick={async () => {
          if (await run(() => svc.editSurplusDeposit(tx.id, { amount: amt, toEnvelopeId: to }))) onDone('已更正結餘存入');
        }}
      >
        儲存更正
      </button>
      {!confirm ? (
        <button className="link danger" onClick={() => setConfirm(true)}>
          刪除這筆（記錯了）
        </button>
      ) : (
        <div className="confirm-box">
          <p>刪除後錢回到原本的用途，這週可存額與獎勵資格也一起收回。</p>
          <div className="row">
            <button className="secondary" onClick={() => setConfirm(false)}>
              取消
            </button>
            <button className="danger-btn" disabled={busy} onClick={async () => (await run(() => svc.deleteTransaction(tx.id))) && onDone('已刪除結餘存入')}>
              確定刪除
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

/** 存入前記下每個目標已亮幾顆星，存完才知道有沒有新的一顆。 */
export function starsBefore(data: LedgerData, envelopeIds: string[]): Record<string, number> {
  const bal = computeBalances(data);
  const out: Record<string, number> = {};
  for (const id of envelopeIds) {
    const g = data.goals.find((x) => !x.archivedAt && x.envelopeId === id);
    if (g) out[id] = goalProgress(data, g, bal.envelope.get(id) ?? 0).reached;
  }
  return out;
}

/**
 * 存入結果：金額、目標進度、積分資格一律顯示（不受角色陪伴開關影響）；
 * 慶祝開啟時，另外加角色的一句話與小動畫。
 */
export function DepositResult({ deposits, stars }: { deposits: { envelopeId: string; amount: number }[]; stars: Record<string, number> }) {
  const data = useLedger();
  const bal = useBalances();
  const list = deposits.filter((d) => d.amount > 0);
  if (!list.length) return null;
  let newStar = 0;
  const rows = list.map((d) => {
    const env = data.envelopes.find((e) => e.id === d.envelopeId);
    const g = data.goals.find((x) => !x.archivedAt && x.envelopeId === d.envelopeId);
    const now = bal.envelope.get(d.envelopeId) ?? 0;
    const p = g ? goalProgress(data, g, now) : null;
    if (p && p.reached > (stars[d.envelopeId] ?? p.reached)) newStar = Math.max(newStar, p.reached);
    return { d, env, g, now, p };
  });
  const first = rows[0];
  const total = list.reduce((s, d) => s + d.amount, 0);
  return (
    <div className="deposit-result" role="status">
      {rows.map(({ d, env, g, now, p }) => (
        <div key={d.envelopeId} className="deposit-result-item">
          <p className="done-amount">
            {env?.name}存進了 ${d.amount.toLocaleString()}
          </p>
          <p className="done-line done-progress">
            {g && p
              ? `目標進度：$${now.toLocaleString()} / $${g.target.toLocaleString()}（${Math.floor((now / g.target) * 100)}%）・星星 ${p.reached}/${g.stages.length}`
              : `${env?.name}目前 $${now.toLocaleString()}`}
          </p>
        </div>
      ))}
      <p className="done-line">這筆存款已列入積分計算（累積 {total.toLocaleString()} 元獎勵資格）</p>
      <CompanionBubble
        kind="celebrate"
        text={
          newStar
            ? COMPANION_TEXT.stage(newStar)
            : first.g
              ? COMPANION_TEXT.deposit(first.env?.name ?? '', first.d.amount)
              : COMPANION_TEXT.depositPiggy(first.env?.name ?? '', first.d.amount)
        }
      />
    </div>
  );
}
