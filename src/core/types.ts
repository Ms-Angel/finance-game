/**
 * 財務核心資料型別。
 * - 金額一律為整數元（number，須為安全整數）。
 * - 日期為台灣當地日期字串 'YYYY-MM-DD'；時間戳為 ISO 字串。
 * - 餘額不另存，一律由交易分錄即時加總。
 */

export type AccountKind = 'cash' | 'bank' | 'credit_card';

export interface Account {
  id: string;
  name: string;
  kind: AccountKind;
  order: number;
  createdAt: string;
  archivedAt?: string;
  /** 信用卡專用：結帳日、繳款日（每月幾號）。Week 02 才使用。 */
  card?: { statementDay?: number; dueDay?: number };
}

export type EnvelopeKind = 'spending' | 'card_reserve' | 'goal' | 'piggy';

export interface Envelope {
  id: string;
  name: string;
  kind: EnvelopeKind;
  order: number;
  createdAt: string;
  archivedAt?: string;
  /** card_reserve 專用：對應的信用卡帳戶 */
  cardAccountId?: string;
}

/** 一條分錄只能填 accountId 或 envelopeId 其中之一。正數增加、負數減少。 */
export interface Posting {
  accountId?: string;
  envelopeId?: string;
  amount: number;
}

export type TransactionKind =
  | 'income'
  | 'expense'
  | 'transfer'
  | 'allocate'
  | 'card_payment'
  | 'opening_balance'
  /** 分期消費：只記卡債總額，不占用預算（方案 B）。 */
  | 'installment_purchase'
  /** 分期入帳：該期金額從用途分帳移入待繳卡費準備，只在入帳那週占用一次。 */
  | 'installment_bill'
  /** 退款：現金／銀行或信用卡退回，並把預算還給用途分帳。 */
  | 'refund';

export interface Transaction {
  id: string;
  date: string;
  kind: TransactionKind;
  memo?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  postings: Posting[];
  /** 系統產生的交易所屬來源，例如 'installment:<id>'、'settlement:<id>:<envelopeId>'。 */
  ref?: string;
}

export interface LedgerMeta {
  id: string;
  schemaVersion: number;
  createdAt: string;
  lastModifiedAt: string;
  timezone: 'Asia/Taipei';
  /** 目前啟用的點價版本；新結算的週會綁定這個版本。尚未定價時為空。 */
  pricingVersion?: string;
}

// ───────────── Week 02：預算、週結算、分期、儲蓄目標、獎勵 ─────────────

/** 週起始日設定。effectiveFrom 是新設定第一個完整週的第一天；之前到舊週結束之間是過渡週。 */
export interface WeekConfig {
  id: string;
  /** 0＝週日、1＝週一 … 6＝週六 */
  startDay: number;
  effectiveFrom: string;
  createdAt: string;
  /** 尚未生效前又改了一次時，舊的待生效設定標記取消 */
  cancelledAt?: string;
}

/** 用途分帳的預算規則。每週額或每日額，自 effectiveFrom 所在的週起生效。 */
export interface BudgetRule {
  id: string;
  envelopeId: string;
  mode: 'weekly' | 'daily';
  amount: number;
  effectiveFrom: string;
  createdAt: string;
}

export interface SettlementLine {
  envelopeId: string;
  budget: number;
  spent: number;
}

/** 補記差額的處理紀錄（D5）：使用者確認過的差額。 */
export interface SettlementReview {
  envelopeId: string;
  delta: number;
  resolvedAt: string;
}

/** 週結算快照。結算後不重算；之後補記的交易以 reviews 處理。 */
export interface WeekSettlement {
  id: string;
  periodStart: string;
  periodEnd: string;
  days: number;
  settledAt: string;
  lines: SettlementLine[];
  reviews: SettlementReview[];
  /** 點價版本（Week 03 起）：這週的獎勵資格用哪一版點價換算。之後改價也沿用原版本。 */
  pricingVersion?: string;
}

export interface InstallmentPeriod {
  seq: number;
  billDate: string;
  amount: number;
  /** 已入帳時，對應的 installment_bill 交易 */
  billedTxId?: string;
}

/** 信用卡分期（方案 B）。 */
export interface InstallmentPlan {
  id: string;
  cardAccountId: string;
  envelopeId: string;
  purchaseTxId: string;
  purchaseDate: string;
  total: number;
  count: number;
  memo?: string;
  createdAt: string;
  schedule: InstallmentPeriod[];
  /** 退款紀錄（交易 ID） */
  refundTxIds: string[];
  closedAt?: string;
}

/** 儲蓄目標：掛在一個 goal 分帳上，stages 是累計門檻（遞增，最後一個等於 target）。 */
export interface SavingGoal {
  id: string;
  envelopeId: string;
  target: number;
  deadline?: string;
  stages: number[];
  createdAt: string;
  archivedAt?: string;
}

/** 獎勵事件。同一 sourceKey 只會有一筆有效授予；收回用反向事件（reversesId）。 */
export interface RewardEvent {
  id: string;
  kind: 'points' | 'exp';
  amount: number;
  sourceKey: string;
  reason: string;
  createdAt: string;
  reversesId?: string;
}

export interface LedgerData {
  meta: LedgerMeta;
  accounts: Account[];
  envelopes: Envelope[];
  transactions: Transaction[];
  weekConfigs: WeekConfig[];
  budgetRules: BudgetRule[];
  settlements: WeekSettlement[];
  installments: InstallmentPlan[];
  goals: SavingGoal[];
  rewards: RewardEvent[];
}

/** Week 02 新增的資料集合；舊資料沒有時視為空陣列。 */
export const EXTRA_COLLECTIONS = ['weekConfigs', 'budgetRules', 'settlements', 'installments', 'goals', 'rewards'] as const;
export type ExtraCollection = (typeof EXTRA_COLLECTIONS)[number];
export const ALL_COLLECTIONS = ['accounts', 'envelopes', 'transactions', ...EXTRA_COLLECTIONS] as const;
export type Collection = (typeof ALL_COLLECTIONS)[number];

/** 帳本資料版本：1＝v0.1–v0.3；2＝v0.4 起加入 Week 02 資料。 */
export const SCHEMA_VERSION = 2;

/** 補齊舊版帳本缺少的 Week 02 集合（不改動其他內容）。 */
export function withDefaults(d: Omit<LedgerData, ExtraCollection> & Partial<Pick<LedgerData, ExtraCollection>>): LedgerData {
  const out = { ...d } as LedgerData;
  for (const k of EXTRA_COLLECTIONS) if (!Array.isArray(out[k])) (out as unknown as Record<string, unknown[]>)[k] = [];
  return out;
}
