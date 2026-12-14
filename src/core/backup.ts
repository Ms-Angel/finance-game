import { computeBalances, validateLedger, activeTransactions } from './ledger';
import { withDefaults, type LedgerData } from './types';
import type { GameProfile } from '../game/types';
import { summarizeProfile, validateProfile, type ProfileSummary } from '../game/profile';

export const BACKUP_FORMAT = 'finance-game-backup';

/**
 * 備份檔格式版本（與帳本 meta.schemaVersion 分開計算）。
 * v1：只有帳本（v0.1／v0.2）。v2：帳本＋角色存檔 profile（v0.3）。
 * v3：帳本加入預算、週結算、分期、儲蓄目標與獎勵（v0.4 起）；校驗方式同 v2。
 * 版本號一定要升：v0.3 讀到 v3 會要求先更新 App，不會把新資料默默丟掉。
 */
export const BACKUP_SCHEMA_VERSION = 3;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  appVersion: string;
  ledgerId: string;
  exportedAt: string;
  lastModifiedAt: string;
  counts: { accounts: number; envelopes: number; transactions: number; ownedItems?: number };
  data: LedgerData;
  /** v2 起：角色存檔；從未建立角色時為 null。v1 備份沒有這個欄位。 */
  profile?: GameProfile | null;
  /** v1：canonicalJSON(data)；v2：canonicalJSON({ data, profile }) 的 SHA-256。 */
  checksum: string;
}

/** 依備份版本計算校驗碼的內容。 */
function checksumPayload(schemaVersion: number, data: unknown, profile: unknown): unknown {
  return schemaVersion >= 2 ? { data, profile: profile ?? null } : data;
}

/** 以固定鍵順序序列化，確保 checksum 可重現。 */
export function canonicalJSON(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJSON(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createBackup(
  data: LedgerData,
  profile: GameProfile | null,
  opts: { appVersion: string; now: string },
): Promise<BackupFile> {
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: opts.appVersion,
    ledgerId: data.meta.id,
    exportedAt: opts.now,
    lastModifiedAt: data.meta.lastModifiedAt,
    counts: {
      accounts: data.accounts.length,
      envelopes: data.envelopes.length,
      transactions: activeTransactions(data.transactions).length,
      ownedItems: profile?.owned.length ?? 0,
    },
    data,
    profile,
    checksum: await sha256Hex(canonicalJSON(checksumPayload(BACKUP_SCHEMA_VERSION, data, profile))),
  };
}

export function backupFileName(exportedAt: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const d = exportedAt;
  return `finance-game-backup-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
}

export interface LedgerSummary {
  accounts: number;
  envelopes: number;
  transactions: number;
  /** 儲蓄目標與撲滿分帳數 */
  savings: number;
  settlements: number;
  cashTotal: number;
  unassigned: number;
  cardDebt: number;
  lastModifiedAt?: string;
  latestTx?: { date: string; memo?: string };
}

export function summarize(data: LedgerData): LedgerSummary {
  const bal = computeBalances(data);
  const txs = activeTransactions(data.transactions);
  const latest = [...txs].sort((a, b) =>
    a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date),
  )[0];
  return {
    accounts: data.accounts.length,
    envelopes: data.envelopes.length,
    transactions: txs.length,
    savings: data.envelopes.filter((e) => e.kind === 'piggy' || e.kind === 'goal').length,
    settlements: (data.settlements ?? []).length,
    cashTotal: bal.cashTotal,
    unassigned: bal.unassigned,
    cardDebt: bal.cardDebt,
    lastModifiedAt: data.meta.lastModifiedAt,
    latestTx: latest ? { date: latest.date, memo: latest.memo } : undefined,
  };
}

export type ImportCheck =
  | { ok: false; errors: string[] }
  | {
      ok: true;
      backup: BackupFile;
      incoming: LedgerSummary;
      current: LedgerSummary;
      /** 備份裡的角色；v1 備份或從未建立角色時為 null。 */
      incomingProfile: ProfileSummary | null;
      /** 還原時是否會保留本機目前的角色（備份沒有角色資料）。 */
      keepsLocalProfile: boolean;
      warnings: string[];
    };

/**
 * 匯入前檢查：格式、版本、checksum、資料一致性，並產生預覽與警告。
 * 不寫入任何資料；確認後由呼叫端整批覆蓋。
 */
export async function inspectBackup(
  text: string,
  current: LedgerData,
  currentProfile: GameProfile | null = null,
): Promise<ImportCheck> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['檔案不是有效的 JSON'] };
  }
  const b = raw as Partial<BackupFile>;
  if (!b || typeof b !== 'object' || b.format !== BACKUP_FORMAT) {
    return { ok: false, errors: ['這不是本 App 的備份檔'] };
  }
  if (typeof b.schemaVersion !== 'number') return { ok: false, errors: ['備份檔缺少版本號'] };
  if (b.schemaVersion > BACKUP_SCHEMA_VERSION) {
    return { ok: false, errors: [`備份檔版本 v${b.schemaVersion} 比 App 新，請先更新 App`] };
  }
  const d = b.data;
  if (
    !d ||
    !d.meta ||
    !Array.isArray(d.accounts) ||
    !Array.isArray(d.envelopes) ||
    !Array.isArray(d.transactions)
  ) {
    return { ok: false, errors: ['備份檔內容不完整'] };
  }
  const isV2 = b.schemaVersion >= 2;
  if (isV2 && b.profile === undefined) return { ok: false, errors: ['備份檔內容不完整（缺少角色資料欄位）'] };
  const checksum = await sha256Hex(canonicalJSON(checksumPayload(b.schemaVersion, d, b.profile)));
  if (checksum !== b.checksum) return { ok: false, errors: ['備份檔內容與校驗碼不符，檔案可能損壞或被修改'] };
  const full = withDefaults(d);
  const errors = validateLedger(full);
  if (isV2 && b.profile !== null) errors.push(...validateProfile(b.profile));
  if (errors.length) return { ok: false, errors };
  const incomingProfile = isV2 && b.profile ? b.profile : null;

  const warnings: string[] = [];
  const hasLocalData = current.transactions.length > 0 || current.accounts.length > 0;
  if (hasLocalData && d.meta.id !== current.meta.id) {
    warnings.push('這份備份來自不同的帳本，匯入後目前帳本會整份被取代。');
  }
  if (hasLocalData && d.meta.lastModifiedAt < current.meta.lastModifiedAt) {
    warnings.push('備份的最後修改時間比本機資料舊，匯入會遺失之後的紀錄。');
  }
  const keepsLocalProfile = !incomingProfile;
  if (keepsLocalProfile && currentProfile) {
    warnings.push('這份備份沒有角色資料，還原後會保留目前的角色。');
  }
  return {
    ok: true,
    backup: { ...(b as BackupFile), data: full },
    incoming: summarize(full),
    current: summarize(current),
    incomingProfile: incomingProfile ? summarizeProfile(incomingProfile) : null,
    keepsLocalProfile,
    warnings,
  };
}
