import type { LedgerData, LedgerMeta } from '../core/types';
import { ALL_COLLECTIONS, withDefaults, type Collection } from '../core/types';
import type { GameProfile } from '../game/types';

/** 一次寫入的變更：meta 加上任何集合的新增或修改（依 id 覆蓋）。 */
export type LedgerChange = { meta: LedgerMeta } & Partial<Omit<LedgerData, 'meta'>> & {
  /** 真正移除的項目（只用於從未被任何紀錄引用的帳戶或用途：安全刪除） */
  removed?: Partial<Record<Collection, string[]>>;
};

/**
 * 儲存層介面。財務核心與畫面只依賴這個介面，
 * 正式環境用 IndexedDB 實作，測試用記憶體實作。
 */
export interface LedgerRepository {
  /** 讀出整份帳本；若是第一次使用，回傳 null。 */
  load(): Promise<LedgerData | null>;
  /** 以一次交易寫入多筆變更，並更新 meta。全部成功或全部不寫入。 */
  commit(change: LedgerChange): Promise<void>;
  /**
   * 整份取代（匯入備份用）。全部成功或全部不寫入。
   * profile 為 undefined 時保留本機角色（舊版備份沒有角色資料）。
   */
  replaceAll(data: LedgerData, profile?: GameProfile | null): Promise<void>;
  /** 讀出角色存檔；尚未建立角色時回傳 null。 */
  loadProfile(): Promise<GameProfile | null>;
  /** 寫入角色存檔，不影響帳本。 */
  saveProfile(profile: GameProfile): Promise<void>;
}

export class MemoryRepository implements LedgerRepository {
  private data: LedgerData | null = null;
  private profile: GameProfile | null = null;

  async load(): Promise<LedgerData | null> {
    return this.data ? structuredClone(this.data) : null;
  }

  async commit(change: LedgerChange): Promise<void> {
    const d: LedgerData = this.data
      ? structuredClone(this.data)
      : withDefaults({ meta: change.meta, accounts: [], envelopes: [], transactions: [] });
    d.meta = structuredClone(change.meta);
    for (const k of ALL_COLLECTIONS) {
      upsert(d[k] as { id: string }[], change[k] as { id: string }[] | undefined);
      const gone = new Set(change.removed?.[k] ?? []);
      if (gone.size) (d as unknown as Record<string, { id: string }[]>)[k] = (d[k] as { id: string }[]).filter((x) => !gone.has(x.id));
    }
    this.data = d;
  }

  async replaceAll(data: LedgerData, profile?: GameProfile | null): Promise<void> {
    this.data = structuredClone(withDefaults(data));
    if (profile !== undefined) this.profile = profile ? structuredClone(profile) : null;
  }

  async loadProfile(): Promise<GameProfile | null> {
    return this.profile ? structuredClone(this.profile) : null;
  }

  async saveProfile(profile: GameProfile): Promise<void> {
    this.profile = structuredClone(profile);
  }
}

function upsert<T extends { id: string }>(list: T[], items?: T[]) {
  for (const item of items ?? []) {
    const i = list.findIndex((x) => x.id === item.id);
    if (i >= 0) list[i] = structuredClone(item);
    else list.push(structuredClone(item));
  }
}
