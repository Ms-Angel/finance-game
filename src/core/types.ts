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
  | 'opening_balance';

export interface Transaction {
  id: string;
  date: string;
  kind: TransactionKind;
  memo?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  postings: Posting[];
}

export interface LedgerMeta {
  id: string;
  schemaVersion: number;
  createdAt: string;
  lastModifiedAt: string;
  timezone: 'Asia/Taipei';
}

export interface LedgerData {
  meta: LedgerMeta;
  accounts: Account[];
  envelopes: Envelope[];
  transactions: Transaction[];
}

export const SCHEMA_VERSION = 1;
