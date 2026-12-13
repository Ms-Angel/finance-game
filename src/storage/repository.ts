import type { Account, Envelope, LedgerData, LedgerMeta, Transaction } from '../core/types';

/**
 * 儲存層介面。財務核心與畫面只依賴這個介面，
 * 正式環境用 IndexedDB 實作，測試用記憶體實作。
 */
export interface LedgerRepository {
  /** 讀出整份帳本；若是第一次使用，回傳 null。 */
  load(): Promise<LedgerData | null>;
  /** 以一次交易寫入多筆變更，並更新 meta。全部成功或全部不寫入。 */
  commit(change: {
    meta: LedgerMeta;
    accounts?: Account[];
    envelopes?: Envelope[];
    transactions?: Transaction[];
  }): Promise<void>;
  /** 整份取代（匯入備份用）。全部成功或全部不寫入。 */
  replaceAll(data: LedgerData): Promise<void>;
}

export class MemoryRepository implements LedgerRepository {
  private data: LedgerData | null = null;

  async load(): Promise<LedgerData | null> {
    return this.data ? structuredClone(this.data) : null;
  }

  async commit(change: Parameters<LedgerRepository['commit']>[0]): Promise<void> {
    const d: LedgerData = this.data
      ? structuredClone(this.data)
      : { meta: change.meta, accounts: [], envelopes: [], transactions: [] };
    d.meta = structuredClone(change.meta);
    upsert(d.accounts, change.accounts);
    upsert(d.envelopes, change.envelopes);
    upsert(d.transactions, change.transactions);
    this.data = d;
  }

  async replaceAll(data: LedgerData): Promise<void> {
    this.data = structuredClone(data);
  }
}

function upsert<T extends { id: string }>(list: T[], items?: T[]) {
  for (const item of items ?? []) {
    const i = list.findIndex((x) => x.id === item.id);
    if (i >= 0) list[i] = structuredClone(item);
    else list.push(structuredClone(item));
  }
}
