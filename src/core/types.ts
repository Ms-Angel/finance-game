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
  card?: {
    statementDay?: number;
    dueDay?: number;
    /** 預計繳款帳戶：刷卡時卡費預留優先留在這個帳戶；實際繳款時仍可改選 */
    payFromAccountId?: string;
  };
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
  /** 分帳分錄：這筆用途的錢實際放在哪個現金／銀行帳戶；沒有＝待確認歸屬 */
  holdAccountId?: string;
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
  | 'refund'
  /** 只調整預算、不動錢（例如從本週之後幾天挪預算給今天）。沒有分錄。 */
  | 'budget_adjust';

/** 預算增減：某分帳某天的預算 ± delta。調整、挪給其他分帳、存到撲滿都記在這裡，日結與週結共用。 */
export interface BudgetMove {
  envelopeId: string;
  date: string;
  delta: number;
}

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
  /** 這筆交易帶來的預算增減（V0.4 每日安排與當天調整） */
  budgetMoves?: BudgetMove[];
  /** 使用者明確指定了持有帳戶，寫入時不再自動分配 */
  holdsFixed?: boolean;
}

export interface LedgerMeta {
  id: string;
  schemaVersion: number;
  createdAt: string;
  lastModifiedAt: string;
  timezone: 'Asia/Taipei';
  /** 目前啟用的點價版本；新結算的週會綁定這個版本。尚未定價時為空。 */
  pricingVersion?: string;
  /** 每戶用途明細的資料版本；1＝已升級（新交易會記錄持有帳戶） */
  holdsVersion?: number;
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

/**
 * 用途分帳的預算規則，自 effectiveFrom 所在的週起生效。
 * daily 每天固定、weekly 每週、monthly 每月（anchorDay 起算，例如發薪日）、yearly 年費（chargeDate 扣款，reserve 預留方式）。
 */
export interface BudgetRule {
  id: string;
  envelopeId: string;
  mode: 'weekly' | 'daily' | 'monthly' | 'yearly';
  anchorDay?: number;
  /** 月預算：spread＝平均到每天（像餐費）；bill＝帳單一次扣（像手機費），不算日常預算 */
  billing?: 'spread' | 'bill';
  chargeDate?: string;
  /** 年費準備方式：monthly 分月預留、weekly 每週預留、due 到期當月再安排（平常不撥錢） */
  reserve?: 'monthly' | 'weekly' | 'due';
  /** 年費續訂提醒日（對應 chargeDate；之後每年同樣提前幾天）。沒有＝不提醒 */
  remindOn?: string;
  /** 已按「繼續訂閱」的那次扣款日（不再提醒這一次） */
  remindDoneFor?: string;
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
