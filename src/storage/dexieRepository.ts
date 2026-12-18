import Dexie, { type Table } from 'dexie';
import {
  ALL_COLLECTIONS,
  EXTRA_COLLECTIONS,
  withDefaults,
  type Account,
  type Collection,
  type Envelope,
  type LedgerData,
  type LedgerMeta,
  type Transaction,
} from '../core/types';
import type { GameProfile } from '../game/types';
import type { LedgerChange, LedgerRepository } from './repository';

const byOrder = (a: { order: number; createdAt: string }, b: { order: number; createdAt: string }) =>
  a.order - b.order || a.createdAt.localeCompare(b.createdAt);
const byCreated = (a: { createdAt?: string }, b: { createdAt?: string }) =>
  (a.createdAt ?? '').localeCompare(b.createdAt ?? '');

class FinanceDB extends Dexie {
  meta!: Table<LedgerMeta & { key: 'ledger' }, string>;
  accounts!: Table<Account, string>;
  envelopes!: Table<Envelope, string>;
  transactions!: Table<Transaction, string>;
  profile!: Table<GameProfile & { key: 'profile' }, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      meta: 'key',
      accounts: 'id',
      envelopes: 'id',
      transactions: 'id, date',
    });
    // v0.3：只新增角色存檔表，帳本各表不動、不轉換資料。
    this.version(2).stores({
      profile: 'key',
    });
    // v0.4：新增 Week 02 六張表，舊資料不轉換（缺的集合視為空）。
    this.version(3).stores(Object.fromEntries(EXTRA_COLLECTIONS.map((k) => [k, 'id'])));
  }

  coll(k: Collection): Table<{ id: string }, string> {
    return this.table(k);
  }

  get ledgerTables() {
    return [this.meta, ...ALL_COLLECTIONS.map((k) => this.coll(k))];
  }
}

export class DexieRepository implements LedgerRepository {
  private db: FinanceDB;

  constructor(name = 'finance-game') {
    this.db = new FinanceDB(name);
  }

  async load(): Promise<LedgerData | null> {
    const db = this.db;
    return db.transaction('r', db.ledgerTables, async () => {
      const row = await db.meta.get('ledger');
      if (!row) return null;
      const { key: _key, ...meta } = row;
      const out: Record<string, unknown> = { meta };
      for (const k of ALL_COLLECTIONS) {
        const rows = (await db.coll(k).toArray()) as never[];
        // IndexedDB 依主鍵（UUID）排序，這裡還原成使用者建立的順序
        out[k] = k === 'accounts' || k === 'envelopes' ? rows.sort(byOrder) : rows.sort(byCreated);
      }
      return withDefaults(out as unknown as LedgerData);
    });
  }

  async commit(change: LedgerChange): Promise<void> {
    const db = this.db;
    await db.transaction('rw', db.ledgerTables, async () => {
      await db.meta.put({ ...change.meta, key: 'ledger' });
      for (const k of ALL_COLLECTIONS) {
        const items = change[k] as { id: string }[] | undefined;
        if (items?.length) await db.coll(k).bulkPut(items);
        const gone = change.removed?.[k];
        if (gone?.length) await db.coll(k).bulkDelete(gone);
      }
    });
  }

  async replaceAll(data: LedgerData, profile?: GameProfile | null): Promise<void> {
    const db = this.db;
    const full = withDefaults(data);
    await db.transaction('rw', [...db.ledgerTables, db.profile], async () => {
      await db.meta.clear();
      for (const k of ALL_COLLECTIONS) await db.coll(k).clear();
      await db.meta.put({ ...full.meta, key: 'ledger' });
      for (const k of ALL_COLLECTIONS) await db.coll(k).bulkPut(full[k] as { id: string }[]);
      if (profile === null) await db.profile.clear();
      else if (profile) await db.profile.put({ ...profile, key: 'profile' });
    });
  }

  async loadProfile(): Promise<GameProfile | null> {
    const row = await this.db.profile.get('profile');
    if (!row) return null;
    const { key: _key, ...profile } = row;
    return profile;
  }

  async saveProfile(profile: GameProfile): Promise<void> {
    await this.db.profile.put({ ...profile, key: 'profile' });
  }
}

export interface PersistStatus {
  supported: boolean;
  persisted: boolean;
  usageBytes?: number;
  quotaBytes?: number;
}

/** 申請持久儲存（降低瀏覽器自動清除資料的機率），並回報狀態。 */
export async function requestPersistentStorage(): Promise<PersistStatus> {
  const sm = navigator.storage;
  if (!sm?.persist) return { supported: false, persisted: false };
  let persisted = await sm.persisted();
  if (!persisted) persisted = await sm.persist();
  const est = await sm.estimate?.();
  return { supported: true, persisted, usageBytes: est?.usage, quotaBytes: est?.quota };
}
