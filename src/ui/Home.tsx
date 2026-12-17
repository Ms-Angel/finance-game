import { DailyReviewCard } from './DailyReview';
import { useEffect, useState } from 'react';
import { diffDays } from '../core/dates';
import { activeTransactions } from '../core/ledger';
import { backfillItems } from '../core/week';
import type { Navigate } from './App';
import { Card, useBalances, useLedger, useProfile, useService } from './common';
import { Avatar } from './Avatar';
import { Room } from './Room';
import { LineIcon } from './icons';
import { Wardrobe } from './Character';
import { greeting } from '../game/profile';
import { DEFAULT_APPEARANCE } from '../game/catalog';
import { TxRow } from './TxRow';
import { DailyBudgetCard, SettlePrompt } from './Week';
import { PendingSurplus } from './Surplus';
import { YearlyTodo } from './Yearly';
import { IntroCard } from './Practice';
import { TutorialCard } from './Tutorial';
import { showTutorialCard, tutorialStatus } from '../game/tutorial';
import type { TutorialTaskId } from '../game/types';

/** 首頁：小屋陪伴＋本週日常預算還可用＋最近兩筆。記帳優先，小屋是旁邊的陪伴獎勵。 */
export function Home({
  onNavigate,
  onQuickAdd,
  onToast,
  onPractice,
  introLater,
  onIntroLater,
  onFirstEntry,
  tasksLater,
  onTasksLater,
  onTaskGo,
  onTasksOpen,
}: {
  onNavigate: Navigate;
  onQuickAdd: () => void;
  onToast: (msg: string) => void;
  onPractice: () => void;
  introLater: boolean;
  onIntroLater: () => void;
  onFirstEntry: () => void;
  tasksLater: boolean;
  onTasksLater: () => void;
  onTaskGo: (id: TutorialTaskId) => void;
  onTasksOpen: () => void;
}) {
  const data = useLedger();
  const bal = useBalances();
  const svc = useService();
  const today = svc.today();
  const period = svc.currentPeriod();
  const hasAccounts = data.accounts.length > 0;
  const negatives = data.envelopes.filter((e) => !e.archivedAt && e.kind !== 'card_reserve' && (bal.envelope.get(e.id) ?? 0) < 0);
  const backfill = backfillItems(data).length;
  const profile = useProfile();
  const [wardrobe, setWardrobe] = useState(false);
  // 第一次使用入口：還沒選過、還沒記過任何支出（建好帳戶中途離開，回來仍可接著記）
  const firstAccount = data.accounts.find((a) => !a.archivedAt);
  const showIntro =
    !profile?.tutorial?.intro && !introLater && !activeTransactions(data.transactions).some((t) => t.kind === 'expense');
  const introCard = (
    <IntroCard
      accountName={firstAccount?.name}
      onPractice={onPractice}
      onMine={onFirstEntry}
      onLater={() => {
        onIntroLater();
        onToast('好的，之後可以在「設定 → 新手教學」試範例');
      }}
      onSkip={async () => {
        await svc.setTutorialIntro('skipped');
        onToast('已跳過。想試範例時，到「設定 → 新手教學」');
      }}
    />
  );
  const showTasks = !showIntro && !tasksLater && showTutorialCard(profile, tutorialStatus(data, profile));
  const tasksCard = <TutorialCard onGo={onTaskGo} onOpen={onTasksOpen} onLater={onTasksLater} />;
  const [happy, setHappy] = useState(false);
  useEffect(() => {
    if (!happy) return;
    const t = setTimeout(() => setHappy(false), 1500);
    return () => clearTimeout(t);
  }, [happy]);

  // 和明細一樣，期初餘額與分帳之間的分配不是收支，不列在最近紀錄
  const recent = activeTransactions(data.transactions)
    .filter((t) => !((t.kind === 'allocate' && !t.ref) || t.kind === 'opening_balance'))
    .sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)))
    .slice(0, 2);

  return (
    <>
      <header className="top-bar">
        <span>
          {formatToday(today)}・{period.transition ? '過渡週' : '本週'}第 {diffDays(period.start, today) + 1} 天
        </span>
        <span className="badge">🛡️ 本機儲存</span>
      </header>

      <div className="stage home-stage" aria-label="角色小屋">
        <Room onWardrobe={() => setWardrobe(true)} onPiggy={() => onNavigate('finance', 'savings')}>
          <button className="avatar-btn" aria-label="摸摸角色" onClick={() => setHappy(true)}>
            <Avatar appearance={profile?.appearance ?? DEFAULT_APPEARANCE} expr={happy ? 'happy' : 'normal'} className="room-avatar" title="我的角色" />
          </button>
        </Room>
        <p className="greeting room-greeting">{showIntro ? '想先試記一筆午餐嗎？我陪你。' : hasAccounts ? greeting(profile?.nickname ?? '') : '先建立第一個帳戶，我們就開始囉。'}</p>
        <button className="capsule cap-wardrobe" onClick={() => setWardrobe(true)}>
          <span className="cap-icon">
            <LineIcon name="hanger" size={18} />
          </span>
          衣櫃
        </button>
        <button className="capsule cap-piggy" onClick={() => onNavigate('finance', 'savings')}>
          <span className="cap-icon">
            <LineIcon name="piggy" size={18} />
          </span>
          撲滿
        </button>
        <button className="capsule cap-shop" onClick={() => onToast('布置與商城在 Week 03 開放，先把結餘存進目標累積資格吧！')}>
          <span className="cap-icon mint">
            <LineIcon name="sofa" size={16} />
          </span>
          布置・商城
        </button>
      </div>
      {wardrobe && <Wardrobe onClose={() => setWardrobe(false)} onToast={onToast} />}

      {!hasAccounts && showIntro ? (
        introCard
      ) : !hasAccounts && showTasks ? (
        tasksCard
      ) : !hasAccounts ? (
        <Card title="開始使用">
          <p>先到「帳務 → 帳戶與卡費」新增現金、銀行或信用卡帳戶，並輸入目前餘額。</p>
          <button className="primary" onClick={() => onNavigate('finance', 'accounts')}>
            新增帳戶
          </button>
        </Card>
      ) : (
        <>
          {showIntro && introCard}
          {showTasks && tasksCard}
          <SettlePrompt />
          <PendingSurplus />
          <YearlyTodo onToast={onToast} />
          <DailyReviewCard />
          <DailyBudgetCard onOpenBudget={() => onNavigate('finance', 'budget')} />
          {(negatives.length > 0 || backfill > 0) && (
            <button className="pill-warning" onClick={() => onNavigate('finance', 'budget')}>
              {negatives.length > 0 ? `${negatives.map((e) => e.name).join('、')} 有缺口，點此調撥` : `有 ${backfill} 筆補記差額待檢視`}
            </button>
          )}
          <Card
            title="最近紀錄（點一筆可修改）"
            action={
              <button className="link" onClick={() => onNavigate('history')}>
                全部明細 ›
              </button>
            }
          >
            {recent.length === 0 ? (
              <p className="muted">
                還沒有紀錄。<button className="link" onClick={onQuickAdd}>記第一筆</button>
              </p>
            ) : (
              <ul className="tx-list">
                {recent.map((t) => (
                  <TxRow key={t.id} tx={t} onToast={onToast} />
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}

function formatToday(date: string) {
  const w = '日一二三四五六'[new Date(`${date}T12:00:00Z`).getUTCDay()];
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8))}（${w}）`;
}
