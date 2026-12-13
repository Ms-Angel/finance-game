import { useEffect, useState } from 'react';
import type { LedgerService } from '../app/ledgerService';
import { ServiceContext } from './common';
import { Home } from './Home';
import { QuickEntry } from './QuickEntry';
import { Envelopes } from './Envelopes';
import { Accounts } from './Accounts';
import { Settings } from './Settings';

export type Tab = 'home' | 'envelopes' | 'accounts' | 'settings';

const NAV: { tab: Tab; icon: string; label: string }[] = [
  { tab: 'home', icon: '🏠', label: '小屋' },
  { tab: 'envelopes', icon: '🗂️', label: '分帳' },
  { tab: 'accounts', icon: '💳', label: '帳戶卡費' },
  { tab: 'settings', icon: '⚙️', label: '設定' },
];

export function App({ service }: { service: LedgerService }) {
  const [tab, setTab] = useState<Tab>('home');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <ServiceContext.Provider value={service}>
      <div className="app">
        <main className="page">
          {tab === 'home' && <Home onNavigate={setTab} onQuickAdd={() => setSheetOpen(true)} onToast={setToast} />}
          {tab === 'envelopes' && <Envelopes />}
          {tab === 'accounts' && <Accounts />}
          {tab === 'settings' && <Settings />}
        </main>

        {toast && <div className="toast" role="status">{toast}</div>}

        <nav className="bottom-nav">
          {NAV.slice(0, 2).map((n) => (
            <NavButton key={n.tab} {...n} active={tab === n.tab} onClick={() => setTab(n.tab)} />
          ))}
          <button className="fab" aria-label="快速記帳" onClick={() => setSheetOpen(true)}>
            ＋
          </button>
          {NAV.slice(2).map((n) => (
            <NavButton key={n.tab} {...n} active={tab === n.tab} onClick={() => setTab(n.tab)} />
          ))}
        </nav>

        {sheetOpen && (
          <QuickEntry
            onClose={() => setSheetOpen(false)}
            onSaved={(msg) => {
              setSheetOpen(false);
              setToast(msg);
            }}
          />
        )}
      </div>
    </ServiceContext.Provider>
  );
}

function NavButton({
  icon,
  label,
  active,
  onClick,
}: {
  icon: string;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`nav-btn ${active ? 'active' : ''}`}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <span aria-hidden>{icon}</span>
      <small>{label}</small>
    </button>
  );
}
