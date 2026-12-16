import { Accounts } from './Accounts';
import { BudgetTab } from './Envelopes';
import { SavingsTab } from './Goals';

export type FinanceTab = 'budget' | 'accounts' | 'savings';

const TABS: [FinanceTab, string][] = [
  ['budget', '用途與預算'],
  ['accounts', '帳戶與卡費'],
  ['savings', '儲蓄撲滿'],
];

/** 帳務：用途與預算｜帳戶與卡費｜儲蓄撲滿 三頁籤。 */
export function Finance({ tab, onTab, onToast }: { tab: FinanceTab; onTab: (t: FinanceTab) => void; onToast: (m: string) => void }) {
  return (
    <>
      <h1 className="page-title">帳務管理</h1>
      <div className="segmented tabs" role="tablist">
        {TABS.map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => onTab(t)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'budget' && <BudgetTab onToast={onToast} />}
      {tab === 'accounts' && <Accounts />}
      {tab === 'savings' && <SavingsTab onToast={onToast} />}
    </>
  );
}
