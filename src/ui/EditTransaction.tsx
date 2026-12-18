import { envelopeLabel } from '../core/manage';
import { useState } from 'react';
import { isEditableTx, readTxFields, SYSTEM_TX_MESSAGE, type TxFields } from '../core/edit';
import type { Transaction } from '../core/types';
import {
  ACCOUNT_ICON,
  AmountInput,
  Chip,
  ErrorText,
  parseAmount,
  Sheet,
  useAction,
  useLedger,
  useService,
} from './common';

export const KIND_LABEL: Record<Transaction['kind'], string> = {
  income: '收入',
  expense: '支出',
  transfer: '轉帳',
  allocate: '分配',
  card_payment: '繳卡費',
  opening_balance: '期初餘額',
  budget_adjust: '預算調整',
  installment_purchase: '分期消費',
  installment_bill: '分期入帳',
  refund: '退款',
};

const UNASSIGNED = '';

/** 編輯單筆交易。分期與分期退款由系統產生，只顯示說明（分期消費可整筆取消）。 */
export function EditTransaction(props: { tx: Transaction; onClose: () => void; onDone: (msg: string) => void }) {
  return isEditableTx(props.tx) ? <EditableTransaction {...props} /> : <SystemTransaction {...props} />;
}

function SystemTransaction({ tx, onClose, onDone }: { tx: Transaction; onClose: () => void; onDone: (msg: string) => void }) {
  const svc = useService();
  const { error, busy, run } = useAction();
  const [confirm, setConfirm] = useState(false);
  const canDelete = tx.kind === 'installment_purchase' || (tx.kind === 'refund' && !tx.ref);
  return (
    <Sheet onClose={onClose} label={KIND_LABEL[tx.kind]}>
      <h2 className="sheet-title">{KIND_LABEL[tx.kind]}</h2>
      <p>
        {tx.date}
        {tx.memo ? `・${tx.memo}` : ''}
      </p>
      <p className="hint">
        {tx.kind === 'installment_purchase'
          ? '分期消費只記卡債總額，每期在帳單入帳那週才占用預算。要修改金額或期數，請取消後重記。'
          : tx.kind === 'refund' && !tx.ref
            ? '退款紀錄不能修改，記錯了可以刪除後重記。'
            : SYSTEM_TX_MESSAGE}
      </p>
      <ErrorText error={error} />
      {canDelete &&
        (!confirm ? (
          <button className="link danger" onClick={() => setConfirm(true)}>
            {tx.kind === 'installment_purchase' ? '取消這筆分期' : '刪除這筆退款'}
          </button>
        ) : (
          <div className="confirm-box">
            <p>
              {tx.kind === 'installment_purchase'
                ? '取消後，已入帳的各期與退款會一起刪除，預算還回原用途。'
                : '確定要刪除這筆退款嗎？餘額會重新計算。'}
            </p>
            <div className="row">
              <button className="secondary" onClick={() => setConfirm(false)}>
                取消
              </button>
              <button className="danger-btn" disabled={busy} onClick={async () => (await run(() => svc.deleteTransaction(tx.id))) && onDone('已刪除')}>
                確定
              </button>
            </div>
          </div>
        ))}
    </Sheet>
  );
}

function EditableTransaction({ tx, onClose, onDone }: { tx: Transaction; onClose: () => void; onDone: (msg: string) => void }) {
  const data = useLedger();
  const svc = useService();
  const { error, busy, run } = useAction();
  const [f, setF] = useState<TxFields>(() => readTxFields(data, tx));
  const [amount, setAmount] = useState(String(readTxFields(data, tx).amount));
  const [confirmDelete, setConfirmDelete] = useState(false);

  const accounts = data.accounts.filter((a) => !a.archivedAt);
  const cashLike = accounts.filter((a) => a.kind !== 'credit_card');
  const cards = accounts.filter((a) => a.kind === 'credit_card');
  const envs = data.envelopes.filter((e) => !e.archivedAt && e.kind !== 'card_reserve');
  const set = (patch: Partial<TxFields>) => setF((prev) => ({ ...prev, ...patch }));

  const accountChips = (list: typeof accounts, value: string | undefined, onPick: (id: string) => void) => (
    <div className="chips">
      {list.map((a) => (
        <Chip key={a.id} active={value === a.id} onClick={() => onPick(a.id)}>
          {ACCOUNT_ICON[a.kind]} {a.name}
        </Chip>
      ))}
    </div>
  );

  const envSelect = (value: string | undefined, onPick: (id: string | undefined) => void, exclude?: string) => (
    <select value={value ?? UNASSIGNED} onChange={(e) => onPick(e.target.value || undefined)}>
      <option value={UNASSIGNED}>待安排</option>
      {envs
        .filter((e) => e.id !== exclude)
        .map((e) => (
          <option key={e.id} value={e.id}>
            {envelopeLabel(e, data.envelopes)}
          </option>
        ))}
    </select>
  );

  const isOpening = tx.kind === 'opening_balance';

  return (
    <Sheet onClose={onClose} label="修改紀錄">
      <h2 className="sheet-title">修改{KIND_LABEL[tx.kind]}</h2>

      <label className="field-label">金額</label>
      <AmountInput value={amount} onChange={setAmount} />

      {(tx.kind === 'expense' || tx.kind === 'income') && (
        <>
          <div className="field-label">{tx.kind === 'expense' ? '付款帳戶' : '存入帳戶'}</div>
          {accountChips(tx.kind === 'expense' ? accounts : cashLike, f.accountId, (id) => set({ accountId: id }))}
        </>
      )}
      {tx.kind === 'expense' && (
        <label className="grow">
          <span className="field-label">支出用途</span>
          {envSelect(f.envelopeId, (id) => set({ envelopeId: id }))}
        </label>
      )}
      {(tx.kind === 'transfer' || tx.kind === 'card_payment') && (
        <>
          <div className="field-label">從</div>
          {accountChips(cashLike, f.accountId, (id) => set({ accountId: id }))}
          <div className="field-label">{tx.kind === 'transfer' ? '轉入' : '繳交哪張卡'}</div>
          {accountChips(
            tx.kind === 'transfer' ? cashLike.filter((a) => a.id !== f.accountId) : cards,
            f.toAccountId,
            (id) => set({ toAccountId: id }),
          )}
        </>
      )}
      {tx.kind === 'allocate' && (
        <div className="row">
          <label className="grow">
            <span className="field-label">從</span>
            {envSelect(f.fromEnvelopeId, (id) => set({ fromEnvelopeId: id }), f.envelopeId)}
          </label>
          <label className="grow">
            <span className="field-label">到</span>
            {envSelect(f.envelopeId, (id) => set({ envelopeId: id }), f.fromEnvelopeId)}
          </label>
        </div>
      )}
      {isOpening && <p className="hint">期初餘額也可以在「帳戶與卡費」頁點帳戶修改。其他紀錄不受影響。</p>}

      <div className="row">
        <label className="grow">
          <span className="field-label">日期</span>
          <input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
        <label className="grow">
          <span className="field-label">備註</span>
          <input value={f.memo ?? ''} onChange={(e) => set({ memo: e.target.value })} placeholder="選填" maxLength={60} />
        </label>
      </div>

      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy || parseAmount(amount) <= 0}
        onClick={async () => {
          if (await run(() => svc.editTransaction(tx.id, { ...f, amount: parseAmount(amount) }))) onDone('已更新，餘額已重新計算');
        }}
      >
        儲存修改
      </button>

      {!confirmDelete ? (
        <button className="link danger" onClick={() => setConfirmDelete(true)}>
          刪除這筆紀錄
        </button>
      ) : (
        <div className="confirm-box">
          <p>
            {isOpening
              ? '刪除期初餘額後，這個帳戶之後的收支仍會保留，餘額可能變成負數。若只是金額打錯，建議直接修改金額。'
              : '確定要刪除這筆紀錄嗎？餘額會重新計算。'}
          </p>
          <div className="row">
            <button className="secondary" onClick={() => setConfirmDelete(false)}>
              取消
            </button>
            <button
              className="danger-btn"
              disabled={busy}
              onClick={async () => {
                if (await run(() => svc.deleteTransaction(tx.id))) onDone('已刪除');
              }}
            >
              確定刪除
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
