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
import { TutorialSheet } from './Tutorial';
import { derivedDone } from '../game/tutorial';
import type { TutorialTaskId } from '../game/types';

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
  // 新手任務清單：打開完整清單；「稍後繼續」＝這次開啟先不在首頁顯示
  const [tasksOpen, setTasksOpen] = useState(false);
  const [tasksLater, setTasksLater] = useState(false);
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

  const startFirstEntry = () => {
    const acc = data.accounts.find((a) => !a.archivedAt);
    setPresetAccount(acc?.id);
    setFirst(acc ? 'entry' : 'account');
  };
  const goTask = async (id: TutorialTaskId) => {
    setTasksOpen(false);
    const done = derivedDone(data, profile);
    if (id === 'character') {
      go('home');
      setToast('點小屋裡的「衣櫃」可以換裝；暱稱在「設定 → 角色暱稱與外觀」');
    } else if (id === 'account') {
      if (done.account) go('finance', 'accounts');
      else startFirstEntry();
    } else if (id === 'allocate' || id === 'reserve') {
      go('finance', 'budget');
      if (id === 'reserve') setToast('點用途的「設定預算」，週期選「每年」，準備方式選「分月預留」');
    } else if (id === 'available') {
      await service.setTutorialTask('available', 'done');
      go('home');
      setToast('「本週還可用」和「今天還有」就是還能花的錢');
    } else if (id === 'first') {
      if (done.first) go('history');
      else startFirstEntry();
    } else if (id === 'piggy') {
      go('finance', 'savings');
    }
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
            onFirstEntry={startFirstEntry}
            tasksLater={tasksLater}
            onTasksLater={() => {
              setTasksLater(true);
              setToast('好的，任務清單隨時可以在「設定 → 新手教學」打開');
            }}
            onTaskGo={goTask}
            onTasksOpen={() => setTasksOpen(true)}
          />
        )}
        {tab === 'history' && <History onToast={setToast} />}
        {tab === 'finance' && <Finance tab={financeTab} onTab={setFinanceTab} onToast={setToast} />}
        {tab === 'settings' && <Settings onNavigate={go} onToast={setToast} onPractice={() => setPractice(true)} onTasks={() => setTasksOpen(true)} />}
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

      {tasksOpen && (
        <TutorialSheet
          onClose={() => setTasksOpen(false)}
          onGo={goTask}
          onLater={() => {
            setTasksOpen(false);
            setTasksLater(true);
            setToast('好的，任務清單隨時可以在「設定 → 新手教學」打開');
          }}
          onCompanion={() => {
            setTasksOpen(false);
            go('settings');
          }}
        />
      )}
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
