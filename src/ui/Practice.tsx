/**
 * 新手引導第一段：入口卡（記我的第一筆／用範例試一次／稍後／跳過）與範例練習畫面。
 * 範例帳本是另一個資料庫（finance-game-practice），離開時整個刪除；自己的帳本完全不動。
 */
import Dexie from 'dexie';
import { useEffect, useState } from 'react';
import { LedgerService } from '../app/ledgerService';
import { PRACTICE, PRACTICE_DB, practiceEntryOk, practiceView, seedPractice, type PracticeIds } from '../app/practice';
import { DexieRepository } from '../storage/dexieRepository';
import { AmountInput, Chip, ErrorText, Money, parseAmount, Sheet, useAction } from './common';
import { AccountForm } from './Accounts';
import { COMPANION_OFF_HINT } from './Tutorial';

/** 首頁入口：第一次使用（沒有帳戶、還沒選過）時顯示。 */
export function IntroCard({
  onMine,
  onPractice,
  onLater,
  onSkip,
  accountName,
}: {
  onMine: () => void;
  onPractice: () => void;
  onLater: () => void;
  onSkip: () => void;
  /** 已有帳戶時，記我的第一筆直接用這個帳戶記帳 */
  accountName?: string;
}) {
  return (
    <section className="card intro-card" aria-label="第一次使用">
      <h2>第一次使用？選一個開始方式</h2>
      <p className="muted small">兩種都可以，之後也能在「設定 → 新手教學」再試一次範例。</p>
      <button className="primary block intro-choice" onClick={onPractice}>
        <strong>用範例試一次</strong>
        <small>用一本範例帳本記一筆刷卡午餐，約 1 分鐘。不會動到你的帳本。</small>
      </button>
      <button className="secondary block intro-choice" onClick={onMine}>
        <strong>記我的第一筆</strong>
        <small>{accountName ? `用「${accountName}」記下第一筆支出。` : '先建立自己的帳戶，接著記第一筆支出。'}</small>
      </button>
      <p className="muted small">{COMPANION_OFF_HINT}</p>
      <div className="intro-later">
        <button className="link small" onClick={onLater}>
          稍後再說
        </button>
        <button className="link small" onClick={onSkip}>
          跳過，不再顯示
        </button>
      </div>
    </section>
  );
}

type Step = 'intro' | 'record' | 'result';

/** 範例練習：全螢幕，隨時可以離開。onExit(finished)＝有沒有看到結果。 */
export function Practice({ onExit }: { onExit: (finished: boolean) => void }) {
  const [svc, setSvc] = useState<LedgerService | null>(null);
  const [ids, setIds] = useState<PracticeIds | null>(null);
  const [step, setStep] = useState<Step>('intro');
  const [, setVersion] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const start = async () => {
    await Dexie.delete(PRACTICE_DB);
    const s = new LedgerService(new DexieRepository(PRACTICE_DB));
    await s.init();
    const i = await seedPractice(s);
    s.subscribe(() => setVersion((v) => v + 1));
    setSvc(s);
    setIds(i);
    setStep('intro');
  };

  useEffect(() => {
    start().catch((e) => setLoadError((e as Error).message));
    // 不論怎麼離開（含切換頁面），範例帳本都刪掉
    return () => {
      void Dexie.delete(PRACTICE_DB);
    };
  }, []);

  const exit = async (finished: boolean) => {
    await Dexie.delete(PRACTICE_DB);
    onExit(finished);
  };

  const view = svc && ids ? practiceView(svc.snapshot, ids, svc.today()) : null;

  return (
    <div className="practice" role="dialog" aria-label="範例練習">
      <header className="practice-bar">
        <span>
          <strong>範例帳本</strong>
          <small>不會動到你的帳本</small>
        </span>
        <button className="secondary" onClick={() => exit(step === 'result')}>
          離開範例
        </button>
      </header>
      <ol className="practice-steps" aria-label="步驟">
        {(['intro', 'record', 'result'] as const).map((s, i) => (
          <li key={s} className={s === step ? 'now' : ''}>
            {i + 1}. {s === 'intro' ? '看情境' : s === 'record' ? '記午餐' : '看結果'}
          </li>
        ))}
      </ol>
      {loadError && <p className="error">{loadError}</p>}
      {!view || !svc || !ids ? (
        !loadError && <p className="muted">準備範例帳本中…</p>
      ) : step === 'intro' ? (
        <section className="card practice-card">
          <h2>情境</h2>
          <dl className="decide-sum">
            <dt>生活（銀行）</dt>
            <dd>
              <Money value={view.bankBalance} />
            </dd>
            <dt>今天餐費預算</dt>
            <dd>
              <Money value={view.foodBudget} />
            </dd>
            <dt>信用卡</dt>
            <dd>玉山卡（從生活帳戶繳卡費）</dd>
          </dl>
          <p>中午用玉山卡刷了 $250 吃午餐。請你自己記下這一筆，看看帳本會怎麼變。</p>
          <button className="primary block" onClick={() => setStep('record')}>
            開始記午餐
          </button>
        </section>
      ) : step === 'record' ? (
        <RecordLunch svc={svc} ids={ids} onDone={() => setStep('result')} />
      ) : (
        <Result view={view} onAgain={() => start()} onExit={() => exit(true)} />
      )}
    </div>
  );
}

function RecordLunch({ svc, ids, onDone }: { svc: LedgerService; ids: PracticeIds; onDone: () => void }) {
  const [amount, setAmount] = useState('');
  const [acc, setAcc] = useState('');
  const [env, setEnv] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const { error, busy, run } = useAction();
  const amt = parseAmount(amount);
  return (
    <section className="card practice-card" aria-label="記午餐">
      <h2>記一筆：午餐</h2>
      <p className="practice-task">今天中午用玉山卡刷 $250 吃午餐</p>
      <span className="field-label">① 金額</span>
      <AmountInput value={amount} onChange={(v) => { setAmount(v); setHint(null); }} />
      <span className="field-label">② 用什麼付</span>
      <div className="chips" role="group" aria-label="用什麼付">
        <Chip active={acc === ids.bankId} onClick={() => { setAcc(ids.bankId); setHint(null); }}>
          🏦 {PRACTICE.bank}（銀行）
        </Chip>
        <Chip active={acc === ids.cardId} onClick={() => { setAcc(ids.cardId); setHint(null); }}>
          💳 {PRACTICE.card}
        </Chip>
      </div>
      <span className="field-label">③ 用途</span>
      <div className="chips" role="group" aria-label="用途">
        <Chip active={env === ids.foodId} onClick={() => setEnv(ids.foodId)}>
          🍱 {PRACTICE.food}
        </Chip>
      </div>
      {hint && <p className="hint">{hint}</p>}
      <ErrorText error={error} />
      <button
        className="primary block"
        disabled={busy || !amt || !acc || !env}
        onClick={async () => {
          if (!practiceEntryOk({ amount: amt, accountId: acc, envelopeId: env }, ids)) {
            setHint('這次範例要記的是：金額 250、用玉山卡付、用途選餐費。');
            return;
          }
          setHint(null);
          if (await run(() => svc.expense({ accountId: acc, envelopeId: env, amount: amt, memo: '午餐' }))) onDone();
        }}
      >
        記下這筆
      </button>
    </section>
  );
}

function Result({ view, onAgain, onExit }: { view: ReturnType<typeof practiceView>; onAgain: () => void; onExit: () => void }) {
  return (
    <section className="card practice-card" aria-label="看結果">
      <h2>記好了！帳本這樣變</h2>
      <div className="practice-result first">
        <small>① 今天餐費</small>
        <strong>
          剩 <Money value={view.foodLeft} />
        </strong>
        <small className="muted">預算 ${view.foodBudget.toLocaleString()}，刷卡吃了 $250。刷卡當下就算花掉今天的餐費。</small>
      </div>
      <div className="practice-result">
        <small>② 已留作玉山卡費</small>
        <strong>
          <Money value={view.cardHeld} />
        </strong>
        <small className="muted">這 $250 留在生活帳戶裡，等繳卡費用，不能再拿來花。</small>
      </div>
      <div className="practice-result">
        <small>③ 生活帳戶的銀行餘額</small>
        <strong>
          仍是 <Money value={view.bankBalance} />
        </strong>
        <small className="muted">銀行還沒扣錢，其中 $250 已留給卡費；繳卡費那天才會真的扣款。</small>
      </div>
      <button className="primary block" onClick={onExit}>
        離開範例，回到我的帳本
      </button>
      <button className="link block" onClick={onAgain}>
        再試一次
      </button>
    </section>
  );
}

/** 記我的第一筆：還沒有帳戶時，先建立第一個帳戶（沿用新增帳戶表單）。 */
export function FirstAccountSheet({ onClose, onAdded }: { onClose: () => void; onAdded: (accountId: string) => void }) {
  return (
    <Sheet onClose={onClose} label="建立第一個帳戶">
      <h2 className="sheet-title">先建立第一個帳戶</h2>
      <p className="muted small">這筆錢從哪裡付，就建哪個帳戶，例如錢包（現金）或銀行帳戶。</p>
      <AccountForm guide onCancel={onClose} onAdded={(a) => onAdded(a.id)} />
    </Sheet>
  );
}
