import { createContext, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { LedgerService } from '../app/ledgerService';
import { computeBalances } from '../core/ledger';
import { formatMoney } from '../core/money';
import type { LedgerData } from '../core/types';
import type { GameProfile } from '../game/types';

export const ServiceContext = createContext<LedgerService | null>(null);

export function useService(): LedgerService {
  const s = useContext(ServiceContext);
  if (!s) throw new Error('LedgerService not provided');
  return s;
}

export function useLedger(): LedgerData {
  const svc = useService();
  return useSyncExternalStore(
    (cb) => svc.subscribe(cb),
    () => svc.snapshot,
  );
}

export function useProfile(): GameProfile | null {
  const svc = useService();
  return useSyncExternalStore(
    (cb) => svc.subscribe(cb),
    () => svc.profileSnapshot,
  );
}

export function useBalances() {
  const data = useLedger();
  return useMemo(() => computeBalances(data), [data]);
}

export function Money({ value, className = '', signed }: { value: number; className?: string; signed?: boolean }) {
  return (
    <span className={`num ${value < 0 ? 'neg' : ''} ${className}`}>
      {signed && value > 0 ? '+' : ''}
      {formatMoney(value)}
    </span>
  );
}

/** 金額輸入：只接受整數元。 */
export function AmountInput({
  value,
  onChange,
  autoFocus,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  id?: string;
}) {
  return (
    <div className="amount-input">
      <span>NT$</span>
      <input
        id={id}
        inputMode="numeric"
        pattern="[0-9]*"
        autoFocus={autoFocus}
        value={value}
        placeholder="0"
        onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, ''))}
      />
    </div>
  );
}

export function parseAmount(s: string): number {
  return s ? Number.parseInt(s, 10) : 0;
}

export function Chip({
  active,
  onClick,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className={`chip ${active ? 'active' : ''}`} onClick={onClick}>
      {children}
    </button>
  );
}

export function Card({ title, children, action }: { title?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="card">
      {(title || action) && (
        <header className="card-head">
          {title && <h2>{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

/** 執行非同步動作並把錯誤訊息顯示出來。 */
export function useAction() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { error, busy, run, setError };
}

export function ErrorText({ error }: { error: string | null }) {
  return error ? <p className="error">{error}</p> : null;
}

export function Sheet({
  onClose,
  label = '面板',
  children,
}: {
  onClose: () => void;
  label?: string;
  children: ReactNode;
}) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={label} onClick={(e) => e.stopPropagation()}>
        <button className="sheet-handle" aria-label="關閉" onClick={onClose} />
        {children}
      </div>
    </div>
  );
}

export const ACCOUNT_ICON: Record<string, string> = { cash: '💵', bank: '🏦', credit_card: '💳' };
