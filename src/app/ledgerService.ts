import { createBackup, type BackupFile } from '../core/backup';
import { compareFacts, restoreFacts, type RestoreReport } from '../core/restoreCheck';

/** 還原的階段：寫入本機 → 整理舊資料 → 重新讀出核對（檢查備份檔在選檔時已完成）。 */
export type RestoreStage = 'write' | 'upgrade' | 'verify';
import {
  dueInstallmentBills,
  makeCardPaymentCovered,
  makeEarlyPayoff,
  makeInstallmentPurchase,
  makeInstallmentRefund,
  makeRefund,
  validateCardDays,
} from '../core/card';
import { evenStages, makeGoal, reconcileGoalRewards } from '../core/goals';
import {
  makeBudgetRule,
  makeSettlement,
  periodFor,
  planWeekStartChange,
  resolveBackfill,
  type Period,
} from '../core/week';
import { isEditableTx, SYSTEM_TX_MESSAGE } from '../core/edit';
import {
  activatePricing,
  checkDepositDeletable,
  isSurplusDeposit,
  makeSurplusDeposit,
  reviseSurplusDeposit,
  type SourceMode,
} from '../core/surplus';
import {
  makeAllocation,
  makeExpense,
  makeIncome,
  makeOpeningBalance,
  makeTransfer,
  type TxBase, makeHoldAssignment } from '../core/ledger';
import { assignHolds, migrateHolds, withTransactions } from '../core/holds';
import { computeBalances, isCashLike } from '../core/ledger';
import { cardReserve, makeReserveTopUp } from '../core/cardHolds';
import { assertInt, FinanceError, taipeiDate } from '../core/money';
import { isDailyDeposit, isPlanTx, makeAdjust, makeArrange, type AdjustSource, type ArrangeInput } from '../core/plan';
import { feeName, paymentFor, reserveStatus, yearlyRef } from '../core/yearly';
import { findOpeningBalance, readTxFields, rebuildTransaction, type TxFields } from '../core/edit';
import {
  SCHEMA_VERSION,
  withDefaults,
  type Account,
  type AccountKind,
  type Envelope,
  type EnvelopeKind,
  type LedgerData,
  type Transaction,
  type Collection,
  ALL_COLLECTIONS,
} from '../core/types';
import {
  archiveAccount,
  archiveEnvelope,
  changeKind,
  deleteAccount,
  deleteEnvelope,
  renameEnvelope,
  unarchiveAccount,
  unarchiveEnvelope,
} from '../core/manage';
import type { LedgerRepository } from '../storage/repository';
import type { Appearance, CompanionKind, GameProfile, TutorialIntro, TutorialTaskId, TutorialTaskMark } from '../game/types';
import { defaultProfile, normalizeNickname, validateProfile } from '../game/profile';
import { companionPrefs } from '../game/companion';

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

const newId = () => crypto.randomUUID();

export function emptyLedger(now: string): LedgerData {
  return withDefaults({
    meta: {
      id: newId(),
      schemaVersion: SCHEMA_VERSION,
      createdAt: now,
      lastModifiedAt: now,
      timezone: 'Asia/Taipei',
    },
    accounts: [],
    envelopes: [],
    transactions: [],
  });
}

type Listener = () => void;

/**
 * 帳本服務：串接財務核心與儲存層。
 * 每個動作先在記憶體中用核心函式驗證，成功後一次寫入儲存層，再通知畫面。
 */
export class LedgerService {
  private data!: LedgerData;
  private profile: GameProfile | null = null;
  private listeners = new Set<Listener>();
  /** 寫入排隊：會互相影響可用額度的動作一筆一筆執行，每筆都用最新資料重新檢查。 */
  private queue: Promise<unknown> = Promise.resolve();
  /** 還原進行中：重按或重送不會再寫一次 */
  private restoring = false;

  constructor(
    private repo: LedgerRepository,
    private clock: Clock = systemClock,
    private appVersion = '0.4.0',
  ) {}

  async init(): Promise<LedgerData> {
    const loaded = await this.repo.load();
    if (loaded) {
      this.data = withDefaults(loaded);
    } else {
      this.data = emptyLedger(this.nowIso());
      await this.repo.commit({ meta: this.data.meta });
    }
    this.profile = await this.repo.loadProfile();
    await this.migrateHolds();
    // 開啟 App 時補上已到期的分期入帳與獎勵
    const extra = this.reconcile(this.data, false);
    if (hasChanges(extra)) await this.apply(extra);
    return this.data;
  }

  get snapshot(): LedgerData {
    return this.data;
  }

  /** 角色存檔；舊版升級或第一次使用時為 null，需先建立角色。 */
  get profileSnapshot(): GameProfile | null {
    return this.profile;
  }

  get needsOnboarding(): boolean {
    return !this.profile?.onboardingDone;
  }

  private notify() {
    this.listeners.forEach((fn) => fn());
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** 新的操作編號（結算畫面打開時取得，重按或重試用同一個編號）。 */
  newOperationId() {
    return newId();
  }

  private nowIso() {
    return this.clock.now().toISOString();
  }

  /**
   * 新預算規則的建立時間：同一用途同一週有多條規則時以建立時間較晚者為準，
   * 所以一定要晚於這個用途既有的規則（時鐘停住或同一毫秒連按時也不會選錯）。
   */
  private ruleNow(envelopeId: string) {
    const now = this.nowIso();
    const last = this.data.budgetRules.filter((r) => r.envelopeId === envelopeId).reduce((m, r) => (r.createdAt > m ? r.createdAt : m), '');
    return now > last ? now : new Date(Date.parse(last) + 1).toISOString();
  }

  today() {
    return taipeiDate(this.clock.now());
  }

  private base(date?: string, memo?: string): TxBase {
    return { id: newId(), date: date ?? this.today(), memo, now: this.nowIso() };
  }

  /**
   * 寫入一組變更。寫入前先在草稿上補做連帶變更（到期的分期入帳、儲蓄階段獎勵），
   * 和原本的變更一起以一次交易寫入，全部成功或全部不寫入。
   * correction＝刪除或修改既有交易（誤記更正），只有這時才會收回已發的階段積分。
   */
  private async apply(change: Change, opts: { correction?: boolean } = {}) {
    const meta = { ...this.data.meta, schemaVersion: SCHEMA_VERSION, lastModifiedAt: this.nowIso() };
    let draft = mergeChange(this.data, change, meta);
    const extra = this.reconcile(draft, !!opts.correction);
    const all = this.withHolds(combine(change, extra));
    draft = mergeChange(this.data, all, meta);
    await this.repo.commit({ meta, ...all });
    this.data = draft;
    this.notify();
  }

  /** 新增或分錄有變動的交易，補上用途的持有帳戶（每戶用途明細）。依序計算，前一筆會影響後一筆。 */
  private withHolds(change: Change): Change {
    if (!change.transactions?.length) return change;
    let d = this.data;
    const out: Transaction[] = [];
    for (const tx of change.transactions) {
      const prev = this.data.transactions.find((t) => t.id === tx.id);
      const changed = !prev || JSON.stringify(prev.postings) !== JSON.stringify(tx.postings);
      const rest = d.transactions.filter((t) => t.id !== tx.id);
      const next = changed ? assignHolds({ ...d, transactions: rest }, tx) : tx;
      out.push(next);
      d = { ...d, transactions: [...rest, next] };
    }
    return { ...change, transactions: out };
  }

  /** 舊資料升級：只有一個現金／銀行帳戶時直接補上持有帳戶；否則保留為「待確認歸屬」。 */
  private async migrateHolds() {
    if (this.data.meta.holdsVersion) return;
    const transactions = migrateHolds(this.data);
    const meta = { ...this.data.meta, holdsVersion: 1 };
    await this.repo.commit({ meta, transactions });
    this.data = mergeChange(this.data, { transactions }, meta);
  }

  private reconcile(draft: LedgerData, correction: boolean): Change {
    const now = this.nowIso();
    const bills = dueInstallmentBills(draft, this.today(), newId, now);
    const withBills = mergeChange(draft, bills, draft.meta);
    const rewards = reconcileGoalRewards(withBills, { now, newId, correction });
    return { ...bills, rewards };
  }

  // ── 角色 ──

  private async writeProfile(next: GameProfile) {
    const p = { ...next, updatedAt: this.nowIso() };
    const errors = validateProfile(p);
    if (errors.length) throw new FinanceError(errors[0]);
    await this.repo.saveProfile(p);
    this.profile = p;
    this.notify();
    return p;
  }

  /** 完成初次角色建立。暱稱可留白。不會改動帳本。 */
  async completeOnboarding(p: { appearance: Appearance; nickname: string }) {
    const base = this.profile ?? defaultProfile(this.nowIso());
    return this.writeProfile({
      ...base,
      onboardingDone: true,
      appearance: { ...p.appearance },
      nickname: normalizeNickname(p.nickname),
    });
  }

  /** 設定 → 角色陪伴。只改角色存檔，不動帳本。 */
  async setCompanion(kind: CompanionKind, on: boolean) {
    const base = this.profile ?? defaultProfile(this.nowIso());
    const c = companionPrefs(base);
    return this.writeProfile({ ...base, companion: { ...c, [kind]: on } });
  }

  /** 新手引導入口的選擇（只寫角色存檔，不動帳本）。 */
  async setTutorialIntro(intro: TutorialIntro) {
    const base = this.profile ?? defaultProfile(this.nowIso());
    return this.writeProfile({ ...base, tutorial: { ...base.tutorial, intro } });
  }

  /** 新手任務：跳過、稍後、看過（undefined＝清除標記，回到待完成）。只寫角色存檔。 */
  async setTutorialTask(id: TutorialTaskId, mark: TutorialTaskMark | undefined) {
    const base = this.profile ?? defaultProfile(this.nowIso());
    const tasks = { ...base.tutorial?.tasks };
    if (mark) tasks[id] = mark;
    else delete tasks[id];
    return this.writeProfile({ ...base, tutorial: { ...base.tutorial, tasks } });
  }

  /** 新手任務清單在首頁顯示（shown）或跳過（skipped）。 */
  async setTutorialList(list: 'shown' | 'skipped') {
    const base = this.profile ?? defaultProfile(this.nowIso());
    return this.writeProfile({ ...base, tutorial: { ...base.tutorial, list } });
  }

  /** 衣櫃「外觀」套用：外觀與暱稱。 */
  async updateAppearance(p: { appearance: Appearance; nickname: string }) {
    if (!this.profile) return this.completeOnboarding(p);
    return this.writeProfile({ ...this.profile, appearance: { ...p.appearance }, nickname: normalizeNickname(p.nickname) });
  }

  // ── 帳戶與分帳 ──

  async addAccount(p: { name: string; kind: AccountKind; openingBalance?: number }) {
    const name = p.name.trim();
    if (!name) throw new FinanceError('請輸入帳戶名稱');
    const now = this.nowIso();
    const account: Account = {
      id: newId(),
      name,
      kind: p.kind,
      order: this.data.accounts.length,
      createdAt: now,
    };
    const envelopes: Envelope[] = [];
    if (p.kind === 'credit_card') {
      envelopes.push({
        id: newId(),
        name: `${name} 待繳卡費`,
        kind: 'card_reserve',
        order: this.data.envelopes.length,
        createdAt: now,
        cardAccountId: account.id,
      });
    }
    const transactions: Transaction[] = [];
    if (p.openingBalance) {
      const draft: LedgerData = {
        ...this.data,
        accounts: [...this.data.accounts, account],
        envelopes: [...this.data.envelopes, ...envelopes],
      };
      transactions.push(
        makeOpeningBalance(draft, this.base(undefined, '期初餘額'), {
          accountId: account.id,
          amount: p.openingBalance,
        }),
      );
    }
    await this.apply({ accounts: [account], envelopes, transactions });
    return account;
  }

  async addEnvelope(p: { name: string; kind?: EnvelopeKind }) {
    const name = p.name.trim();
    if (!name) throw new FinanceError('請輸入用途名稱');
    const kind = p.kind ?? 'spending';
    if (kind === 'card_reserve') throw new FinanceError('已留作卡費會在新增信用卡時自動建立');
    const env: Envelope = {
      id: newId(),
      name,
      kind,
      order: this.data.envelopes.length,
      createdAt: this.nowIso(),
    };
    await this.apply({ envelopes: [env] });
    return env;
  }

  // ── 交易 ──

  async income(p: { accountId: string; amount: number; date?: string; memo?: string }) {
    const tx = makeIncome(this.data, this.base(p.date, p.memo), p);
    await this.apply({ transactions: [tx] });
    return tx;
  }

  async expense(p: {
    accountId: string;
    amount: number;
    envelopeId?: string;
    date?: string;
    memo?: string;
  }) {
    const tx = makeExpense(this.data, this.base(p.date, p.memo), p);
    await this.apply({ transactions: [tx] });
    return tx;
  }

  async transfer(p: {
    fromAccountId: string;
    toAccountId: string;
    amount: number;
    /** 待安排不夠時，這次動用哪個用途（及金額，預設全額） */
    fromEnvelopeId?: string;
    envelopeAmount?: number;
    date?: string;
    memo?: string;
  }) {
    const tx = makeTransfer(this.data, this.base(p.date, p.memo), p);
    await this.apply({ transactions: [tx] });
    return tx;
  }

  async allocate(p: {
    fromEnvelopeId?: string;
    toEnvelopeId?: string;
    amount: number;
    /** 在哪個帳戶裡安排（用途調撥）；不指定時自動用待安排最多的帳戶 */
    accountId?: string;
    date?: string;
    memo?: string;
  }) {
    const tx = makeAllocation(this.data, this.base(p.date, p.memo), p);
    await this.apply({ transactions: [tx] });
    return tx;
  }

  /** 把「待確認歸屬」的用途金額指定到某個帳戶。 */
  async assignHold(p: { envelopeId: string; accountId: string; amount: number }) {
    const tx = makeHoldAssignment(this.data, this.base(undefined, '指定用途歸屬'), p);
    await this.apply({ transactions: [tx] });
    return tx;
  }

  /** 繳卡費。超過待繳卡費準備時，coverFrom 指定補足缺口的分帳或 'unassigned'（D4）。 */
  async payCard(p: {
    fromAccountId: string;
    cardAccountId: string;
    amount: number;
    coverFrom?: string;
    date?: string;
    memo?: string;
    /** 卡費預留還差時，從付款帳戶的待安排（envelopeId 省略）或付款帳戶裡的某個用途補 */
    topUp?: { envelopeId?: string };
  }) {
    const txs = this.cardPaymentTxs(p);
    await this.apply({ transactions: txs });
    return txs[txs.length - 1];
  }

  /** 繳卡費要寫入的交易（需要時先補卡費預留，再繳款）；預覽也用這個。 */
  cardPaymentTxs(
    p: { fromAccountId: string; cardAccountId: string; amount: number; coverFrom?: string; date?: string; memo?: string; topUp?: { envelopeId?: string } },
    data: LedgerData = this.data,
  ): Transaction[] {
    const txs: Transaction[] = [];
    let d = data;
    if (p.topUp) {
      const cr = cardReserve(d, p.cardAccountId);
      const need = Math.min(cr.short, Math.max(0, p.amount - cr.heldTotal));
      if (need > 0) {
        const t = makeReserveTopUp(d, this.base(p.date), { cardAccountId: p.cardAccountId, accountId: p.fromAccountId, envelopeId: p.topUp.envelopeId, amount: need });
        txs.push(t);
        d = withTransactions(d, [t]);
      }
    }
    txs.push(makeCardPaymentCovered(d, this.base(p.date, p.memo), p));
    return txs;
  }

  // ── 編輯 ──

  async renameAccount(id: string, name: string) {
    const a = this.data.accounts.find((x) => x.id === id);
    if (!a) throw new FinanceError('找不到帳戶');
    const trimmed = name.trim();
    if (!trimmed) throw new FinanceError('請輸入帳戶名稱');
    const envelopes = this.data.envelopes
      .filter((e) => e.kind === 'card_reserve' && e.cardAccountId === id)
      .map((e) => ({ ...e, name: `${trimmed} 待繳卡費` }));
    await this.apply({ accounts: [{ ...a, name: trimmed }], envelopes });
  }

  // ── 管理：改名、改類型、封存、安全刪除（一律用 id，不依名稱） ──

  async renameEnvelope(id: string, name: string) {
    await this.apply({ envelopes: [renameEnvelope(this.data, id, name)] });
  }

  /** 日常用途 ↔ 撲滿：只改這一項的類型，交易與金額不動。 */
  async setEnvelopeKind(id: string, kind: 'spending' | 'piggy') {
    await this.apply({ envelopes: [changeKind(this.data, id, kind)] });
  }

  async archiveEnvelope(id: string) {
    await this.apply(archiveEnvelope(this.data, id, this.nowIso()));
  }

  async unarchiveEnvelope(id: string) {
    await this.apply(unarchiveEnvelope(this.data, id));
  }

  async deleteEnvelope(id: string) {
    await this.remove({}, deleteEnvelope(this.data, id));
  }

  async archiveAccount(id: string) {
    await this.apply(archiveAccount(this.data, id, this.nowIso()));
  }

  async unarchiveAccount(id: string) {
    await this.apply(unarchiveAccount(this.data, id));
  }

  async deleteAccount(id: string) {
    const { update, removed } = deleteAccount(this.data, id);
    await this.remove(update, removed);
  }

  /** 真正移除從未被引用的項目（安全刪除）；同一次寫入可附帶修改。 */
  private async remove(update: Change, removed: Partial<Record<Collection, string[]>>) {
    const meta = { ...this.data.meta, schemaVersion: SCHEMA_VERSION, lastModifiedAt: this.nowIso() };
    const next = mergeChange(this.data, update, meta);
    for (const k of ALL_COLLECTIONS) {
      const gone = new Set(removed[k] ?? []);
      if (gone.size) (next as unknown as Record<string, { id: string }[]>)[k] = (next[k] as { id: string }[]).filter((x) => !gone.has(x.id));
    }
    await this.repo.commit({ meta, ...update, removed });
    this.data = next;
    this.notify();
  }

  /** 修改期初餘額：只改那一筆期初交易，其他交易保留，餘額重新加總。 */
  async setOpeningBalance(accountId: string, amount: number) {
    assertInt(amount, '期初餘額');
    if (amount < 0) throw new FinanceError('期初餘額不能為負');
    const existing = findOpeningBalance(this.data, accountId);
    const now = this.nowIso();
    if (!existing) {
      if (amount === 0) return;
      const tx = makeOpeningBalance(this.data, this.base(undefined, '期初餘額'), { accountId, amount });
      await this.apply({ transactions: [tx] });
      return;
    }
    if (amount === 0) {
      await this.apply({ transactions: [{ ...existing, deletedAt: now, updatedAt: now }] });
      return;
    }
    const fields = readTxFields(this.data, existing);
    const tx = rebuildTransaction(this.data, existing, { ...fields, amount }, now);
    await this.apply({ transactions: [tx] });
  }

  /** 修改一筆交易的金額、日期、分類、帳戶或備註。 */
  async editTransaction(id: string, fields: TxFields) {
    const tx = this.data.transactions.find((t) => t.id === id);
    if (!tx) throw new FinanceError('找不到這筆交易');
    if (fields.kind !== tx.kind) throw new FinanceError('不能變更交易類型，請刪除後重記');
    if (isSurplusDeposit(tx)) throw new FinanceError('結餘存入請在儲蓄撲滿的存入紀錄修改');
    if (isPlanTx(tx)) throw new FinanceError('預算調整與結餘安排請刪除後重新安排');
    if (!isEditableTx(tx)) throw new FinanceError(SYSTEM_TX_MESSAGE);
    const next = rebuildTransaction(this.data, tx, { ...fields, memo: fields.memo?.trim() || undefined }, this.nowIso());
    await this.apply({ transactions: [next] }, { correction: true });
    return next;
  }

  /** 刪除交易（軟刪除，保留紀錄）。 */
  deleteTransaction(id: string) {
    return this.serial(() => this.deleteNow(id));
  }

  private async deleteNow(id: string) {
    const tx = this.data.transactions.find((t) => t.id === id);
    if (!tx) throw new FinanceError('找不到這筆交易');
    if (tx.deletedAt) return; // 同一刪除重試：已經刪過，不再動作
    if (isSurplusDeposit(tx) || isDailyDeposit(tx)) checkDepositDeletable(this.data, tx);
    const now = this.nowIso();
    const del = (t: Transaction) => ({ ...t, deletedAt: now, updatedAt: now });
    if (tx.kind === 'installment_purchase') {
      // 刪除分期消費＝整筆分期取消：已入帳的各期與退款一起刪除，預算還回用途分帳。
      const related = this.data.transactions.filter((t) => t.ref === tx.ref && !t.deletedAt);
      await this.apply({ transactions: related.map(del) }, { correction: true });
      return;
    }
    if (tx.kind === 'installment_bill' || (tx.kind === 'refund' && tx.ref)) throw new FinanceError(SYSTEM_TX_MESSAGE);
    await this.apply({ transactions: [del(tx)] }, { correction: true });
  }

  // ── Week 02：週與預算 ──

  currentPeriod(): Period {
    return periodFor(this.data.weekConfigs, this.today());
  }

  /** D2：改週起始日。目前這週照舊，之後先有過渡週，再開始新的完整週。 */
  async setWeekStart(startDay: number) {
    const plan = planWeekStartChange(this.data.weekConfigs, this.today(), startDay, { id: newId(), now: this.nowIso() });
    await this.apply({ weekConfigs: [...plan.cancel, plan.config] });
    return plan;
  }

  /** 設定用途分帳的每週額或每日額，從這週開始生效；過去的週保留原規則。金額 0＝取消預算。 */
  async setBudget(p: {
    envelopeId: string;
    mode: 'weekly' | 'daily' | 'monthly' | 'yearly';
    amount: number;
    anchorDay?: number;
    billing?: 'spread' | 'bill';
    chargeDate?: string;
    reserve?: 'monthly' | 'weekly' | 'due';
    remindOn?: string;
  }) {
    const env = this.data.envelopes.find((e) => e.id === p.envelopeId);
    if (!env) throw new FinanceError('找不到用途');
    const rule = makeBudgetRule(env, { ...p, id: newId(), now: this.ruleNow(p.envelopeId), effectiveFrom: this.currentPeriod().start });
    await this.apply({ budgetRules: [rule] });
    return rule;
  }

  /** 當天調整某分帳的預算；差額從未分配、其他分帳或本週之後幾天來。opId 重送只記一次。 */
  adjustDay(p: { opId: string; envelopeId: string; date?: string; newAmount: number; source: AdjustSource }) {
    return this.serial(async () => {
      const done = this.data.transactions.find((t) => t.id === p.opId);
      if (done) return done;
      const tx = makeAdjust(this.data, { id: p.opId, date: p.date ?? this.today(), now: this.nowIso() }, { ...p, date: p.date ?? this.today() });
      await this.apply({ transactions: [tx] });
      return tx;
    });
  }

  /**
   * 安排某天的結餘：存到撲滿（累積獎勵資格）、挪給其他分帳；沒安排的留在原分帳。
   * 與週結算共用同一份預算紀錄，存過、挪過的錢週末不會再算成結餘。opId 重送只記一次。
   */
  arrangeDay(p: { opId: string } & Omit<ArrangeInput, 'date'> & { date?: string }) {
    return this.serial(async () => {
      const done = this.data.transactions.filter((t) => t.id.startsWith(`${p.opId}-`));
      if (done.length) return done;
      if (p.date && p.date > this.today()) throw new FinanceError('還沒到的日子不能安排結餘');
      const txs = makeArrange(this.data, { id: p.opId, date: p.date ?? this.today(), now: this.nowIso() }, { ...p, date: p.date ?? this.today() });
      await this.apply({ transactions: txs });
      return txs;
    });
  }

  /**
   * 年費：從待安排撥進年費用途。amount 不填＝目前建議的金額；可以只撥一部分，之後按剩餘金額與期數重算建議。
   */
  reserveYearly(envelopeId: string, amount?: number) {
    return this.serial(async () => {
      const st = reserveStatus(this.data, envelopeId, this.today());
      if (!st) throw new FinanceError('這個用途沒有年費設定');
      if (st.decide) throw new FinanceError('今年已經繳了，請先決定明年要不要列入');
      const amt = amount ?? st.pending;
      if (!amt) throw new FinanceError('目前不需要再預留');
      return this.allocate({ toEnvelopeId: envelopeId, amount: amt, memo: `${st.envelope.name}預留` });
    });
  }

  /**
   * 記下這次年費的實際扣款（一筆支出，ref＝yearly:<用途>:<扣款日>）。
   * 已準備的錢不夠時，差額先從待安排撥進年費用途，再記支出；兩筆一起寫入。
   * opId 重送只記一次；這次年費已經記過也不會再記。
   */
  payYearly(p: { opId: string; envelopeId: string; charge: string; accountId: string; amount: number; date?: string }) {
    return this.serial(async () => {
      const done = this.data.transactions.find((t) => t.id === p.opId);
      if (done) return done;
      const st = reserveStatus(this.data, p.envelopeId, this.today());
      if (!st) throw new FinanceError('這個用途沒有年費設定');
      if (st.charge !== p.charge || st.decide || paymentFor(this.data, p.envelopeId, p.charge)) throw new FinanceError('這次年費已經記過了');
      const date = p.date ?? this.today();
      if (date > this.today()) throw new FinanceError('還沒到的日子不能記扣款');
      const name = st.envelope.name;
      const gap = Math.max(0, p.amount - st.reserved);
      const cover = Math.min(gap, Math.max(0, computeBalances(this.data).unassigned));
      const txs: Transaction[] = [];
      let draft = this.data;
      if (cover > 0) {
        const c = makeAllocation(draft, { id: `${p.opId}-cover`, date, memo: `${feeName(name)}不足，從待安排補`, now: this.nowIso() }, { toEnvelopeId: p.envelopeId, amount: cover });
        txs.push(c);
        draft = { ...draft, transactions: [...draft.transactions, c] };
      }
      const e = makeExpense(draft, { id: p.opId, date, memo: feeName(name), now: this.nowIso() }, { accountId: p.accountId, envelopeId: p.envelopeId, amount: p.amount });
      txs.push({ ...e, ref: yearlyRef(p.envelopeId, p.charge) });
      await this.apply({ transactions: txs });
      return txs[txs.length - 1];
    });
  }

  /**
   * 繳完後決定明年：keep＝保留到明年（可修改扣款日、金額、準備方式、提醒）；否則明年不列入（年費結束）。
   * 今年那筆扣款早已存好，這裡只寫預算規則；已決定過就不再動作。
   */
  decideYearly(
    p: { envelopeId: string; paidCharge: string } & (
      | { keep: true; chargeDate: string; amount: number; reserve: 'monthly' | 'weekly' | 'due'; remindOn?: string }
      | { keep: false }
    ),
  ) {
    return this.serial(async () => {
      const st = reserveStatus(this.data, p.envelopeId, this.today());
      if (!st?.decide || st.decide.charge !== p.paidCharge) throw new FinanceError('這筆年費已經決定過了');
      const env = st.envelope;
      const base = { id: newId(), now: this.ruleNow(p.envelopeId), effectiveFrom: this.currentPeriod().start, mode: 'yearly' as const };
      if (!p.keep) {
        const rule = makeBudgetRule(env, { ...base, amount: 0, chargeDate: p.paidCharge, reserve: st.prepare });
        await this.apply({ budgetRules: [rule] });
        return rule;
      }
      if (!(p.chargeDate > p.paidCharge)) throw new FinanceError('下次扣款日要在這次扣款日之後');
      if (!(p.amount > 0)) throw new FinanceError('請輸入年費金額');
      const rule = makeBudgetRule(env, { ...base, amount: p.amount, chargeDate: p.chargeDate, reserve: p.reserve, remindOn: p.remindOn });
      await this.apply({ budgetRules: [rule] });
      return rule;
    });
  }

  /** 續訂提醒：決定繼續訂閱，這一次不再提醒。 */
  confirmYearly(envelopeId: string, charge: string) {
    return this.serial(async () => {
      const st = reserveStatus(this.data, envelopeId, this.today());
      if (!st || st.charge !== charge) throw new FinanceError('找不到這次年費');
      if (st.renewConfirmed) return st.rule;
      const rule = { ...st.rule, remindDoneFor: charge };
      await this.apply({ budgetRules: [rule] });
      return rule;
    });
  }

  /**
   * 不續訂（例如已在平台取消訂閱）：結束這筆年費，不產生支出。
   * returnReserved：把年費用途裡已準備的錢退回待安排。
   */
  endYearly(p: { envelopeId: string; charge: string; returnReserved: boolean }) {
    return this.serial(async () => {
      const st = reserveStatus(this.data, p.envelopeId, this.today());
      if (!st || st.charge !== p.charge) throw new FinanceError('這筆年費已經結束了');
      if (st.decide) throw new FinanceError('這次已經繳了，請改選「明年不列入」');
      const rule = makeBudgetRule(st.envelope, {
        id: newId(),
        now: this.ruleNow(p.envelopeId),
        effectiveFrom: this.currentPeriod().start,
        mode: 'yearly',
        amount: 0,
        chargeDate: st.rule.chargeDate,
        reserve: st.prepare,
      });
      const transactions: Transaction[] = [];
      if (p.returnReserved && st.reserved > 0)
        transactions.push(makeAllocation(this.data, this.base(undefined, `${st.envelope.name}不續訂，退回待安排`), { fromEnvelopeId: p.envelopeId, amount: st.reserved }));
      await this.apply({ budgetRules: [rule], transactions });
      return rule;
    });
  }

  settle(period: Period) {
    return this.serial(async () => {
      const s = makeSettlement(this.data, period, this.today(), { id: newId(), now: this.nowIso() });
      await this.apply({ settlements: [s] });
      return s;
    });
  }

  /**
   * F03／F07a：把結算週的結餘存到目標或撲滿。
   * opId 是這次操作的唯一編號：重按、重試、重開後重送同一編號，只會記一次並回傳同一筆。
   * 不同操作排隊執行，每筆都用最新資料重新檢查可存額。
   */
  depositSurplus(p: { opId: string; settlementId: string; toEnvelopeId: string; amount: number; from?: SourceMode }) {
    return this.serial(async () => {
      const done = this.data.transactions.find((t) => t.id === p.opId);
      if (done) return done;
      const tx = makeSurplusDeposit(this.data, { id: p.opId, date: this.today(), memo: '週結餘存入', now: this.nowIso() }, p);
      await this.apply({ transactions: [tx] });
      return tx;
    });
  }

  /** F07d／F07e：更正一筆結餘存入的金額或目標。 */
  editSurplusDeposit(id: string, p: { amount: number; toEnvelopeId: string }) {
    return this.serial(async () => {
      const tx = this.data.transactions.find((t) => t.id === id);
      if (!tx || !isSurplusDeposit(tx)) throw new FinanceError('找不到這筆結餘存入');
      const next = reviseSurplusDeposit(this.data, tx, p, this.nowIso());
      await this.apply({ transactions: [next] }, { correction: true });
      return next;
    });
  }

  /** 啟用點價版本（Week 03 定價時使用；重複啟用同一版本不會有變動）。 */
  async activatePricing(version: string) {
    const { meta, settlements } = activatePricing(this.data, version, this.nowIso());
    if (!meta && !settlements.length) return;
    if (meta) this.data = { ...this.data, meta };
    await this.apply({ settlements });
  }

  /** D5：補記差額標記為已檢視（已結算週的結果不變）。 */
  async resolveBackfill(settlementId: string, envelopeId: string, delta: number) {
    const s = this.data.settlements.find((x) => x.id === settlementId);
    if (!s) throw new FinanceError('找不到這次結算');
    await this.apply({ settlements: [resolveBackfill(s, envelopeId, delta, this.nowIso())] });
  }

  // ── Week 02：信用卡與分期 ──

  async setCardDays(accountId: string, statementDay?: number, dueDay?: number) {
    const a = this.data.accounts.find((x) => x.id === accountId);
    if (!a || a.kind !== 'credit_card') throw new FinanceError('請選擇信用卡');
    validateCardDays(statementDay, dueDay);
    await this.apply({ accounts: [{ ...a, card: { ...a.card, statementDay, dueDay } }] });
  }

  /** 每張卡的預計繳款帳戶（不指定＝undefined）。 */
  async setCardPayFrom(cardId: string, accountId?: string) {
    const a = this.data.accounts.find((x) => x.id === cardId);
    if (!a || a.kind !== 'credit_card') throw new FinanceError('請選擇信用卡');
    if (accountId) {
      const from = this.data.accounts.find((x) => x.id === accountId && !x.archivedAt);
      if (!from || !isCashLike(from)) throw new FinanceError('請選擇現金或銀行帳戶');
    }
    const card = { ...a.card };
    if (accountId) card.payFromAccountId = accountId;
    else delete card.payFromAccountId;
    await this.apply({ accounts: [{ ...a, card }] });
  }

  /** 補卡費預留：從某帳戶的待安排或用途撥進卡費預留，銀行餘額不變。 */
  async topUpCardReserve(p: { cardAccountId: string; accountId: string; envelopeId?: string; amount: number; date?: string }) {
    const tx = makeReserveTopUp(this.data, this.base(p.date), p);
    await this.apply({ transactions: [tx] });
    return tx;
  }

  async installmentPurchase(p: {
    cardAccountId: string;
    envelopeId: string;
    total: number;
    count: number;
    date?: string;
    memo?: string;
  }) {
    const { tx, plan } = makeInstallmentPurchase(this.data, this.base(p.date, p.memo), { ...p, planId: newId() });
    await this.apply({ transactions: [tx], installments: [plan] });
    return this.data.installments.find((x) => x.id === plan.id)!;
  }

  async earlyPayoff(planId: string) {
    const { tx, plan } = makeEarlyPayoff(this.data, planId, this.base());
    await this.apply({ transactions: [tx], installments: [plan] });
    return tx;
  }

  async installmentRefund(planId: string, amount: number, memo?: string) {
    const { tx, plan } = makeInstallmentRefund(this.data, planId, this.base(undefined, memo), amount);
    await this.apply({ transactions: [tx], installments: [plan] });
    return tx;
  }

  async refund(p: { accountId: string; envelopeId?: string; amount: number; date?: string; memo?: string }) {
    const tx = makeRefund(this.data, this.base(p.date, p.memo), p);
    await this.apply({ transactions: [tx] });
    return tx;
  }

  // ── Week 02：儲蓄目標 ──

  /** 建立儲蓄目標：同時建立一個目標分帳。stages 留空＝不分階段（達成目標算一階段）。 */
  async createGoal(p: { name: string; target: number; stages?: number[]; stageCount?: number; deadline?: string }) {
    const name = p.name.trim();
    if (!name) throw new FinanceError('請輸入目標名稱');
    const now = this.nowIso();
    const env: Envelope = { id: newId(), name, kind: 'goal', order: this.data.envelopes.length, createdAt: now };
    const stages = p.stages ?? evenStages(p.target, p.stageCount ?? 1);
    const goal = makeGoal(env, { id: newId(), now, target: p.target, stages, deadline: p.deadline });
    await this.apply({ envelopes: [env], goals: [goal] });
    return goal;
  }

  // ── 備份 ──

  async exportBackup(): Promise<BackupFile> {
    return createBackup(this.data, this.profile, { appVersion: this.appVersion, now: this.nowIso() });
  }

  /** 以已通過 inspectBackup 檢查的備份整份取代本機資料。 */
  async restore(backup: BackupFile, onStage: (stage: RestoreStage) => void = () => {}): Promise<RestoreReport> {
    if (this.restoring) throw new FinanceError('還原正在進行中，請稍候');
    this.restoring = true;
    try {
      // 備份有角色資料就一起取代；舊版備份（或從未建立角色）則保留本機角色。
      // 備份裡的角色沒有陪伴設定（舊備份）時，沿用這台裝置目前的選擇。
      const profile = backup.profile
        ? backup.profile.companion || !this.profile?.companion
          ? backup.profile
          : { ...backup.profile, companion: structuredClone(this.profile.companion) }
        : undefined;
      const expectedProfile = profile ?? this.profile;
      const expected = restoreFacts(withDefaults(backup.data), expectedProfile);
      onStage('write');
      await this.repo.replaceAll(backup.data, profile);
      this.data = withDefaults(structuredClone(backup.data));
      if (profile) this.profile = structuredClone(profile);
      onStage('upgrade');
      await this.migrateHolds();
      // 核對：從本機儲存重新讀出，不用記憶體裡的副本，確認真的寫進去了
      onStage('verify');
      const stored = await this.repo.load();
      const storedProfile = await this.repo.loadProfile();
      const report = compareFacts(expected, stored ? restoreFacts(withDefaults(stored), storedProfile) : []);
      this.notify();
      return report;
    } finally {
      this.restoring = false;
    }
  }
}

type Change = Partial<Omit<LedgerData, 'meta'>>;

function hasChanges(c: Change): boolean {
  return ALL_COLLECTIONS.some((k) => (c[k]?.length ?? 0) > 0);
}

/** 依 id 合併兩組變更，後者覆蓋前者。 */
function combine(a: Change, b: Change): Change {
  const out: Change = {};
  for (const k of ALL_COLLECTIONS) {
    const map = new Map<string, { id: string }>();
    for (const it of (a[k] ?? []) as { id: string }[]) map.set(it.id, it);
    for (const it of (b[k] ?? []) as { id: string }[]) map.set(it.id, it);
    if (map.size) (out as Record<string, unknown>)[k] = [...map.values()];
  }
  return out;
}

function mergeChange(data: LedgerData, change: Change, meta: LedgerData['meta']): LedgerData {
  const next = { ...data, meta } as LedgerData;
  for (const k of ALL_COLLECTIONS) {
    const items = change[k] as { id: string }[] | undefined;
    if (!items?.length) continue;
    const map = new Map((data[k] as { id: string }[]).map((x) => [x.id, x]));
    for (const it of items) map.set(it.id, it);
    (next as unknown as Record<string, unknown>)[k] = [...map.values()];
  }
  return next;
}
