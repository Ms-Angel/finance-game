import { useEffect, useState } from 'react';
import type { LedgerService } from '../app/ledgerService';
import { ServiceContext, useLedger, useProfile, useService } from './common';
import { FirstAccountSheet, Practice } from './Practice';
import { CharacterCreator } from './Character';
import { Home } from './Home';
import { QuickEntry } from './QuickEntry';
import { Finance, type FinanceTab } from './Finance';
import { History } from './History';
import { Settings } from './Settings';
import { LineIcon } from './icons';

/** 底部固定五鍵：首頁｜明細｜＋記一筆｜帳務｜設定 */
export type Tab = 'home' | 'history' | 'finance' | 'settings';
export type Navigate = (tab: Tab, sub?: FinanceTab) => void;

const NAV: { tab: Tab; icon: string; label: string }[] = [
  { tab: 'home', icon: 'home', label: '首頁' },
  { tab: 'history', icon: 'list', label: '明細' },
  { tab: 'finance', icon: 'wallet', label: '帳務' },
  { tab: 'settings', icon: 'gear', label: '設定' },
];

export function App({ service }: { service: LedgerService }) {
  return (
    <ServiceContext.Provider value={service}>
      <Shell />
    </ServiceContext.Provider>
  );
}

function Shell() {
  const [tab, setTab] = useState<Tab>('home');
  const [financeTab, setFinanceTab] = useState<FinanceTab>('budget');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [practice, setPractice] = useState(false);
  // 記我的第一筆：account＝先建立帳戶；entry＝打開記一筆（預選帳戶）
  const [first, setFirst] = useState<null | 'account' | 'entry'>(null);
  const [presetAccount, setPresetAccount] = useState<string | undefined>(undefined);
  // 「稍後再說」：這次開啟先不顯示入口，下次開 App 再問
  const [introLater, setIntroLater] = useState(false);
  const service = useService();
  const profile = useProfile();
  // 升級前就有帳本的玩家（帳戶或紀錄已存在），開場文字不同
  const data = useLedger();
  const [upgraded] = useState(() => data.accounts.length > 0 || data.transactions.length > 0);

  useEffect(() => {
    if (!toast) return;
    // 多行的調整結果停久一點，仍不擋操作
    const t = setTimeout(() => setToast(null), toast.includes('\n') ? 5000 : 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const go: Navigate = (t, sub) => {
    if (sub) setFinanceTab(sub);
    setTab(t);
    window.scrollTo(0, 0);
  };

  if (!profile?.onboardingDone) {
    return (
      <div className="app">
        <main className="page">
          <CharacterCreator upgraded={upgraded} />
        </main>
      </div>
    );
  }
  if (practice) {
    return (
      <div className="app">
        <main className="page">
          <Practice
            onExit={async (finished) => {
              if (finished && !profile.tutorial?.intro) await service.setTutorialIntro('practice');
              setPractice(false);
              setToast('已離開範例，你的帳本沒有任何變動');
              window.scrollTo(0, 0);
            }}
          />
        </main>
      </div>
    );
  }
  return (
    <div className="app">
      <main className="page">
        {tab === 'home' && (
          <Home
            onNavigate={go}
            onQuickAdd={() => setSheetOpen(true)}
            onToast={setToast}
            onPractice={() => setPractice(true)}
            introLater={introLater}
            onIntroLater={() => setIntroLater(true)}
            onFirstEntry={() => {
              const acc = data.accounts.find((a) => !a.archivedAt);
              setPresetAccount(acc?.id);
              setFirst(acc ? 'entry' : 'account');
            }}
          />
        )}
        {tab === 'history' && <History onToast={setToast} />}
        {tab === 'finance' && <Finance tab={financeTab} onTab={setFinanceTab} onToast={setToast} />}
        {tab === 'settings' && <Settings onNavigate={go} onToast={setToast} onPractice={() => setPractice(true)} />}
      </main>

      {toast && (
        <div className={toast.includes('\n') ? 'toast toast-multi' : 'toast'} role="status">
          {toast}
        </div>
      )}

      <nav className="bottom-nav">
        {NAV.slice(0, 2).map((n) => (
          <NavButton key={n.tab} {...n} active={tab === n.tab} onClick={() => go(n.tab)} />
        ))}
        <button className="fab-wrap" aria-label="記一筆" onClick={() => setSheetOpen(true)}>
          <span className="fab" aria-hidden>
            ＋
          </span>
          <small>記一筆</small>
        </button>
        {NAV.slice(2).map((n) => (
          <NavButton key={n.tab} {...n} active={tab === n.tab} onClick={() => go(n.tab)} />
        ))}
      </nav>

      {first === 'account' && (
        <FirstAccountSheet
          onClose={() => setFirst(null)}
          onAdded={(id) => {
            setPresetAccount(id);
            setFirst('entry');
          }}
        />
      )}
      {first === 'entry' && (
        <QuickEntry
          guided
          presetAccountId={presetAccount}
          onClose={() => setFirst(null)}
          onSaved={(msg) => {
            setFirst(null);
            setToast(msg);
          }}
          onViewHistory={() => {
            setFirst(null);
            go('history');
          }}
        />
      )}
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
  );
}

function NavButton({ icon, label, active, onClick }: { icon: string; label: string; active: boolean; onClick: () => void }) {
  return (
    <button className={`nav-btn ${active ? 'active' : ''}`} aria-label={label} aria-current={active ? 'page' : undefined} onClick={onClick}>
      <span className="nav-icon">
        <LineIcon name={icon} />
      </span>
      <small>{label}</small>
    </button>
  );
}
