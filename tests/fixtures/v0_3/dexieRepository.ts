// v0.3（提交 23a1e1e）原始程式，只供升級與相容測試使用，請勿修改。
import Dexie, { type Table } from 'dexie';
import type { Account, Envelope, LedgerData as FullLedgerData, LedgerMeta, Transaction } from '../../../src/core/types';
// v0.3 的帳本只有四類資料
type LedgerData = Pick<FullLedgerData, 'meta' | 'accounts' | 'envelopes' | 'transactions'>;
import type { GameProfile } from '../../../src/game/types';

const byOrder = (a: { order: number; createdAt: string }, b: { order: number; createdAt: string }) =>
  a.order - b.order || a.createdAt.localeCompare(b.createdAt);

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
  }
}

export class DexieRepository {
  private db: FinanceDB;

  constructor(name = 'finance-game') {
    this.db = new FinanceDB(name);
  }

  async load(): Promise<LedgerData | null> {
    const db = this.db;
    return db.transaction('r', [db.meta, db.accounts, db.envelopes, db.transactions], async () => {
      const row = await db.meta.get('ledger');
      if (!row) return null;
      const { key: _key, ...meta } = row;
      return {
        meta,
        // IndexedDB 依主鍵（UUID）排序，這裡還原成使用者建立的順序
        accounts: (await db.accounts.toArray()).sort(byOrder),
        envelopes: (await db.envelopes.toArray()).sort(byOrder),
        transactions: (await db.transactions.toArray()).sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        ),
      };
    });
  }

  async commit(change: { meta: LedgerMeta; accounts?: Account[]; envelopes?: Envelope[]; transactions?: Transaction[] }): Promise<void> {
    const db = this.db;
    await db.transaction('rw', [db.meta, db.accounts, db.envelopes, db.transactions], async () => {
      await db.meta.put({ ...change.meta, key: 'ledger' });
      if (change.accounts?.length) await db.accounts.bulkPut(change.accounts);
      if (change.envelopes?.length) await db.envelopes.bulkPut(change.envelopes);
      if (change.transactions?.length) await db.transactions.bulkPut(change.transactions);
    });
  }

  async replaceAll(data: LedgerData, profile?: GameProfile | null): Promise<void> {
    const db = this.db;
    await db.transaction('rw', [db.meta, db.accounts, db.envelopes, db.transactions, db.profile], async () => {
      await Promise.all([db.meta.clear(), db.accounts.clear(), db.envelopes.clear(), db.transactions.clear()]);
      await db.meta.put({ ...data.meta, key: 'ledger' });
      await db.accounts.bulkPut(data.accounts);
      await db.envelopes.bulkPut(data.envelopes);
      await db.transactions.bulkPut(data.transactions);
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
