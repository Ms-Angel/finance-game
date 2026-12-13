import { createBackup, type BackupFile } from '../core/backup';
import {
  makeAllocation,
  makeCardPayment,
  makeExpense,
  makeIncome,
  makeOpeningBalance,
  makeTransfer,
  type TxBase,
} from '../core/ledger';
import { assertInt, FinanceError, taipeiDate } from '../core/money';
import { findOpeningBalance, readTxFields, rebuildTransaction, type TxFields } from '../core/edit';
import {
  SCHEMA_VERSION,
  type Account,
  type AccountKind,
  type Envelope,
  type EnvelopeKind,
  type LedgerData,
  type Transaction,
} from '../core/types';
import type { LedgerRepository } from '../storage/repository';
import type { Appearance, GameProfile } from '../game/types';
import { defaultProfile, normalizeNickname, validateProfile } from '../game/profile';

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

const newId = () => crypto.randomUUID();

export function emptyLedger(now: string): LedgerData {
  return {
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
  };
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

  constructor(
    private repo: LedgerRepository,
    private clock: Clock = systemClock,
    private appVersion = '0.3.0',
  ) {}

  async init(): Promise<LedgerData> {
    const loaded = await this.repo.load();
    if (loaded) {
      this.data = loaded;
    } else {
      this.data = emptyLedger(this.nowIso());
      await this.repo.commit({ meta: this.data.meta });
    }
    this.profile = await this.repo.loadProfile();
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

  private nowIso() {
    return this.clock.now().toISOString();
  }

  today() {
    return taipeiDate(this.clock.now());
  }

  private base(date?: string, memo?: string): TxBase {
    return { id: newId(), date: date ?? this.today(), memo, now: this.nowIso() };
  }

  private async apply(change: {
    accounts?: Account[];
    envelopes?: Envelope[];
    transactions?: Transaction[];
  }) {
    const meta = { ...this.data.meta, lastModifiedAt: this.nowIso() };
    await this.repo.commit({ meta, ...change });
    const merge = <T extends { id: string }>(list: T[], items?: T[]) => {
      if (!items?.length) return list;
      const map = new Map(list.map((x) => [x.id, x]));
      for (const it of items) map.set(it.id, it);
      return [...map.values()];
    };
    this.data = {
      meta,
      accounts: merge(this.data.accounts, change.accounts),
      envelopes: merge(this.data.envelopes, change.envelopes),
      transactions: merge(this.data.transactions, change.transactions),
    };
    this.notify();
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
    if (!name) throw new FinanceError('請輸入分帳名稱');
    const kind = p.kind ?? 'spending';
    if (kind === 'card_reserve') throw new FinanceError('待繳卡費準備會在新增信用卡時自動建立');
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
    date?: string;
    memo?: string;
  }) {
    const tx = makeAllocation(this.data, this.base(p.date, p.memo), p);
    await this.apply({ transactions: [tx] });
    return tx;
  }

  async payCard(p: {
    fromAccountId: string;
    cardAccountId: string;
    amount: number;
    date?: string;
    memo?: string;
  }) {
    const tx = makeCardPayment(this.data, this.base(p.date, p.memo), p);
    await this.apply({ transactions: [tx] });
    return tx;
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
    const next = rebuildTransaction(this.data, tx, { ...fields, memo: fields.memo?.trim() || undefined }, this.nowIso());
    await this.apply({ transactions: [next] });
    return next;
  }

  /** 刪除交易（軟刪除，保留紀錄）。 */
  async deleteTransaction(id: string) {
    const tx = this.data.transactions.find((t) => t.id === id);
    if (!tx || tx.deletedAt) throw new FinanceError('找不到這筆交易');
    const now = this.nowIso();
    await this.apply({ transactions: [{ ...tx, deletedAt: now, updatedAt: now }] });
  }

  // ── 備份 ──

  async exportBackup(): Promise<BackupFile> {
    return createBackup(this.data, this.profile, { appVersion: this.appVersion, now: this.nowIso() });
  }

  /** 以已通過 inspectBackup 檢查的備份整份取代本機資料。 */
  async restore(backup: BackupFile) {
    // 備份有角色資料就一起取代；舊版備份（或從未建立角色）則保留本機角色。
    const profile = backup.profile ? backup.profile : undefined;
    await this.repo.replaceAll(backup.data, profile);
    this.data = structuredClone(backup.data);
    if (profile) this.profile = structuredClone(profile);
    this.notify();
  }
}
