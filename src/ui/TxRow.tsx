import { useState } from 'react';
import { isSurplusDeposit, readDeposit } from '../core/surplus';
import type { AccountFlow } from '../core/reconcile';
import type { LedgerData, Transaction } from '../core/types';
import { Money, useLedger } from './common';
import { EditTransaction, KIND_LABEL } from './EditTransaction';
import { envIcon, IconTile } from './icons';
import { SurplusEditSheet } from './Surplus';
import { envelopeLabel } from '../core/manage';

export interface TxView {
  icon: string;
  tone: 'warm' | 'green' | 'blue' | 'coral';
  title: string;
  sub: string;
  /** 顯示金額：支出為負、收入為正、內部移動為正數不帶號 */
  amount: number;
  signed: boolean;
}

/** 把一筆交易整理成清單上的一行文字（明細與首頁共用）。 */
export function describeTx(data: LedgerData, tx: Transaction): TxView {
  const acc = (id?: string) => data.accounts.find((a) => a.id === id)?.name ?? '?';
  const envOf = (id?: string) => data.envelopes.find((e) => e.id === id);
  const envName = (id?: string) => {
    const e = envOf(id);
    return e ? envelopeLabel(e, data.envelopes) : '待安排';
  };
  const isCard = (id?: string) => data.accounts.find((a) => a.id === id)?.kind === 'credit_card';
  const accP = tx.postings.filter((p) => p.accountId);
  const envP = tx.postings.filter((p) => p.envelopeId);
  const memo = tx.memo && tx.memo !== KIND_LABEL[tx.kind] ? tx.memo : '';
  switch (tx.kind) {
    case 'expense': {
      const e = envP[0]?.envelopeId;
      return {
        icon: envIcon(envOf(e)),
        tone: 'warm',
        title: memo || envName(e),
        sub: isCard(accP[0]?.accountId)
          ? `刷 ${acc(accP[0]?.accountId)}（卡債增加）・${envName(e)}`
          : `${acc(accP[0]?.accountId)} 付出・${envName(e)}`,
        amount: -Math.abs(accP[0]?.amount ?? 0),
        signed: true,
      };
    }
    case 'income':
      return { icon: '💰', tone: 'green', title: memo || '收入', sub: `${acc(accP[0]?.accountId)}・待安排`, amount: Math.abs(accP[0]?.amount ?? 0), signed: true };
    case 'refund': {
      const e = envP.find((p) => p.amount > 0)?.envelopeId;
      return { icon: '↩️', tone: 'green', title: memo || '退款', sub: `${acc(accP[0]?.accountId)}・還回${envName(e)}`, amount: Math.abs(accP[0]?.amount ?? 0), signed: true };
    }
    case 'transfer': {
      const from = accP.find((p) => p.amount < 0);
      const to = accP.find((p) => p.amount > 0);
      return { icon: '🔁', tone: 'blue', title: memo || '轉帳', sub: `${acc(from?.accountId)} → ${acc(to?.accountId)}`, amount: Math.abs(to?.amount ?? 0), signed: false };
    }
    case 'card_payment': {
      const from = accP.find((p) => p.amount < 0);
      const to = accP.find((p) => p.amount > 0);
      return { icon: '💳', tone: 'blue', title: memo || '繳卡費', sub: `${acc(from?.accountId)} → ${acc(to?.accountId)}・卡債減少`, amount: Math.abs(to?.amount ?? 0), signed: false };
    }
    case 'opening_balance':
      return { icon: '🏦', tone: 'blue', title: '期初餘額', sub: acc(accP[0]?.accountId), amount: Math.abs(accP[0]?.amount ?? 0), signed: false };
    case 'installment_purchase': {
      const plan = data.installments.find((p) => p.purchaseTxId === tx.id);
      return {
        icon: '💳',
        tone: 'blue',
        title: `${memo || '分期消費'}（${plan?.count ?? '?'} 期）`,
        sub: `${acc(accP[0]?.accountId)}・每期入帳那週才占預算`,
        amount: Math.abs(accP[0]?.amount ?? 0),
        signed: false,
      };
    }
    case 'installment_bill': {
      const plan = data.installments.find((p) => tx.ref === `installment:${p.id}`);
      const seq = plan?.schedule.find((s) => s.billedTxId === tx.id)?.seq;
      const e = envP.find((p) => p.amount < 0);
      return {
        icon: envIcon(envOf(e?.envelopeId)),
        tone: 'warm',
        title: `${plan?.memo ?? memo ?? '分期'}（分期 ${seq ?? '?'}/${plan?.count ?? '?'}）`,
        sub: `${acc(plan?.cardAccountId)}・占本期${envName(e?.envelopeId)}`,
        amount: -Math.abs(e?.amount ?? 0),
        signed: true,
      };
    }
    case 'allocate': {
      if (isSurplusDeposit(tx)) {
        const d = readDeposit(tx);
        const src = d.sources.map((s) => `${envName(s.envelopeId)} ${s.amount.toLocaleString()}`).join('＋');
        return { icon: envIcon(envOf(d.toEnvelopeId)), tone: 'coral', title: `週結餘存入${envName(d.toEnvelopeId)}`, sub: `${src} → ${envName(d.toEnvelopeId)}`, amount: d.amount, signed: false };
      }
      const from = envP.find((p) => p.amount < 0)?.envelopeId;
      const to = envP.find((p) => p.amount > 0)?.envelopeId;
      const amount = Math.abs(envP[0]?.amount ?? 0);
      return { icon: '🔀', tone: 'blue', title: memo || '用途調撥', sub: `${envName(from)} → ${envName(to)}・不動銀行餘額`, amount, signed: false };
    }
    case 'budget_adjust': {
      const m = tx.budgetMoves?.find((x) => x.date === tx.date) ?? tx.budgetMoves?.[0];
      return { icon: '📅', tone: 'blue', title: memo || '預算調整', sub: `${envName(m?.envelopeId)} 今天 ${m && m.delta > 0 ? '+' : ''}${m?.delta ?? 0}（本週之後幾天補回，不動錢）`, amount: Math.abs(m?.delta ?? 0), signed: false };
    }
    default:
      return { icon: '•', tone: 'warm', title: KIND_LABEL[tx.kind] ?? '紀錄', sub: '', amount: 0, signed: false };
  }
}

/** 金流方向標籤：支出、收入、調撥、還款等，明細與首頁共用。 */
export function flowOf(tx: Transaction): { label: string; cls: 'out' | 'in' | 'move' | 'pay' } {
  const ref = tx.ref ?? '';
  switch (tx.kind) {
    case 'expense':
    case 'installment_bill':
      return { label: '支出', cls: 'out' };
    case 'installment_purchase':
      return { label: '分期刷卡', cls: 'out' };
    case 'income':
      return { label: '收入', cls: 'in' };
    case 'refund':
      return { label: '退款', cls: 'in' };
    case 'card_payment':
      return { label: '還款', cls: 'pay' };
    case 'transfer':
      return { label: '轉帳', cls: 'move' };
    case 'opening_balance':
      return { label: '期初', cls: 'move' };
    case 'budget_adjust':
      return { label: '預算', cls: 'move' };
    case 'allocate':
      return ref.startsWith('surplus:') || ref.startsWith('daily:') ? { label: '存入', cls: 'in' } : { label: '用途調撥', cls: 'move' };
    default:
      return { label: '紀錄', cls: 'move' };
  }
}

/** 一行交易；點一下開啟修改。 */
export function TxRow({ tx, onToast, account }: { tx: Transaction; onToast: (msg: string) => void; account?: AccountFlow & { isCard: boolean } }) {
  const data = useLedger();
  const [editing, setEditing] = useState(false);
  const v = describeTx(data, tx);
  let flow = flowOf(tx);
  let sub = v.sub;
  // 篩選單一帳戶：轉帳與繳卡費標示轉入或轉出、對應帳戶，金額改成這個帳戶的增減
  if (account && (tx.kind === 'transfer' || tx.kind === 'card_payment')) {
    const other = data.accounts.find((a) => a.id === account.counterpartId)?.name ?? '?';
    const pay = tx.kind === 'card_payment';
    flow = account.direction === 'out' ? { label: pay ? '還款轉出' : '轉出', cls: 'out' } : { label: pay ? '還款轉入' : '轉入', cls: 'in' };
    sub = account.direction === 'out' ? `轉出到 ${other}` : `從 ${other} 轉入`;
  }
  return (
    <li>
      <button className="tx-item" onClick={() => setEditing(true)}>
        <IconTile icon={v.icon} tone={v.tone} />
        <span className="tx-text">
          <strong>{v.title}</strong>
          <small className="muted">
            <span className={`flow-tag ${flow.cls}`}>{flow.label}</span>
            {sub}
          </small>
        </span>
        {account ? (
          <span className="tx-amount">
            <Money value={account.delta} className={account.delta > 0 ? 'pos' : ''} signed />
            <small className="muted">
              {account.isCard ? '卡債' : '餘額'} <Money value={account.isCard ? -account.balanceAfter : account.balanceAfter} />
            </small>
          </span>
        ) : v.signed ? (
          <Money value={v.amount} className={v.amount > 0 ? 'pos' : ''} signed />
        ) : (
          <Money value={v.amount} />
        )}
      </button>
      {editing && <TxEditor tx={tx} onClose={() => setEditing(false)} onDone={(m) => (setEditing(false), onToast(m))} />}
    </li>
  );
}

export function TxEditor(props: { tx: Transaction; onClose: () => void; onDone: (msg: string) => void }) {
  return isSurplusDeposit(props.tx) ? <SurplusEditSheet {...props} /> : <EditTransaction {...props} />;
}
