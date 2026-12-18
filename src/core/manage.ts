/**
 * 帳戶、用途、撲滿的管理規則：改名、改類型、封存、安全刪除。
 *
 * 一律用 id 指定要改的那一項，不依名稱比對（同名的用途和撲滿是兩個不同項目）。
 * - 安全刪除：只有從未被任何紀錄（含已刪除的交易、預算規則、週結算、分期、儲蓄目標、獎勵）引用的項目才能真正移除。
 * - 封存：用過的項目只能封存。封存不改任何交易，歷史明細照常顯示，之後可取消封存。
 *   封存前錢要先移走（餘額 0），避免把錢藏起來；預算要先設為 0，免得封存後還在占每週預算。
 * - 改類型：只在「日常用途」與「撲滿」之間切換；只改這一項的類型，交易、金額、歷史都不動。
 */
import { computeHolds } from './holds';
import { activeTransactions, computeBalances, isCashLike } from './ledger';
import { FinanceError } from './money';
import { isSurplusDeposit } from './surplus';
import type { Account, Envelope, EnvelopeKind, LedgerData, Transaction } from './types';

export const KIND_WORD: Record<EnvelopeKind, string> = {
  spending: '日常用途',
  piggy: '撲滿',
  goal: '儲蓄目標',
  card_reserve: '已留作卡費',
};

/** 短識別碼：id 的前 8 碼，方便和本機資料核對。 */
export const shortId = (id: string) => id.slice(0, 8);

const baseLabel = (e: Pick<Envelope, 'name' | 'kind'>) =>
  e.kind === 'spending' || e.kind === 'card_reserve' ? e.name : `${e.name}（${KIND_WORD[e.kind]}）`;

/**
 * 畫面上分辨同名項目用：「餐費（撲滿）」；日常用途只寫名稱。
 * 給了全部用途時，連類型都相同的同名項目再加上識別碼前 4 碼：「餐費 #1a2b」。
 */
export function envelopeLabel(e: Pick<Envelope, 'id' | 'name' | 'kind'>, all?: Pick<Envelope, 'id' | 'name' | 'kind' | 'archivedAt'>[]): string {
  const label = baseLabel(e);
  if (all?.some((x) => x.id !== e.id && !x.archivedAt && baseLabel(x) === label)) return `${label} #${e.id.slice(0, 4)}`;
  return label;
}

const touches = (tx: Transaction, envelopeId: string) =>
  tx.postings.some((p) => p.envelopeId === envelopeId) || (tx.budgetMoves ?? []).some((m) => m.envelopeId === envelopeId);

export interface EnvelopeUsage {
  /** 引用這個用途的交易數（含已刪除） */
  txAll: number;
  txLive: number;
  balance: number;
  /** 尚未指定帳戶的金額 */
  unheld: number;
  rules: number;
  /** 目前或之後仍有預算 */
  activeBudget: boolean;
  settlements: number;
  openInstallments: number;
  installments: number;
  goal?: { id: string; archived: boolean };
  rewards: number;
  /** 結餘存入（每週／每日）到這個用途的有效筆數 */
  surplusDeposits: number;
}

export function envelopeUsage(data: LedgerData, envelopeId: string): EnvelopeUsage {
  const all = data.transactions.filter((t) => touches(t, envelopeId));
  const live = activeTransactions(all);
  const bal = computeBalances(data);
  const view = computeHolds(data);
  const rules = data.budgetRules.filter((r) => r.envelopeId === envelopeId);
  const latest = [...rules].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.createdAt.localeCompare(b.createdAt)).pop();
  const goal = data.goals.find((g) => g.envelopeId === envelopeId);
  const plans = data.installments.filter((p) => p.envelopeId === envelopeId);
  return {
    txAll: all.length,
    txLive: live.length,
    balance: bal.envelope.get(envelopeId) ?? 0,
    unheld: view.unheld.get(envelopeId) ?? 0,
    rules: rules.length,
    activeBudget: !!latest && latest.amount > 0,
    settlements: data.settlements.filter((s) => s.lines.some((l) => l.envelopeId === envelopeId) || s.reviews.some((r) => r.envelopeId === envelopeId)).length,
    installments: plans.length,
    openInstallments: plans.filter((p) => !p.closedAt && p.schedule.some((x) => !x.billedTxId)).length,
    goal: goal && { id: goal.id, archived: !!goal.archivedAt },
    rewards: goal ? data.rewards.filter((r) => r.sourceKey.includes(goal.id)).length : 0,
    surplusDeposits: live.filter(
      (t) => (isSurplusDeposit(t) || (t.kind === 'allocate' && !!t.ref?.startsWith('daily:'))) && t.postings.some((p) => p.envelopeId === envelopeId && p.amount > 0),
    ).length,
  };
}

function findEnv(data: LedgerData, id: string): Envelope {
  const e = data.envelopes.find((x) => x.id === id);
  if (!e) throw new FinanceError('找不到這個項目');
  if (e.kind === 'card_reserve') throw new FinanceError('已留作卡費跟著信用卡管理，請到信用卡修改');
  return e;
}

/** 可以改成哪個類型；不能改時回傳原因。 */
export function kindChangeBlock(data: LedgerData, id: string, to: 'spending' | 'piggy'): string | null {
  const e = findEnv(data, id);
  if (e.kind === to) return `已經是${KIND_WORD[to]}`;
  const u = envelopeUsage(data, id);
  if (u.goal) return '這是儲蓄目標（有目標金額與階段），不能直接改類型。';
  if (to === 'spending' && u.surplusDeposits > 0)
    return `這個撲滿有 ${u.surplusDeposits} 筆結餘存入紀錄（關係到獎勵資格），不能改成日常用途。可以新增一個日常用途，用「調撥」把錢移過去。`;
  if (to === 'piggy' && (u.rules > 0 || u.settlements > 0)) return '這個用途設過預算或已有週結算紀錄，不能改成撲滿。請先把預算設為 0，再新增撲滿並用「調撥」移錢。';
  if (to === 'piggy' && u.installments > 0) return '這個用途有分期付款紀錄，不能改成撲滿。';
  return null;
}

export function changeKind(data: LedgerData, id: string, to: 'spending' | 'piggy'): Envelope {
  const why = kindChangeBlock(data, id, to);
  if (why) throw new FinanceError(why);
  return { ...findEnv(data, id), kind: to };
}

export function renameEnvelope(data: LedgerData, id: string, name: string): Envelope {
  const e = findEnv(data, id);
  const trimmed = name.trim();
  if (!trimmed) throw new FinanceError('請輸入名稱');
  return { ...e, name: trimmed };
}

export function envelopeArchiveBlock(data: LedgerData, id: string): string | null {
  const e = findEnv(data, id);
  if (e.archivedAt) return '已經封存';
  const u = envelopeUsage(data, id);
  if (u.balance > 0) return `裡面還有 $${u.balance.toLocaleString()}，請先用「調撥」移到待安排或其他用途，再封存。`;
  if (u.balance < 0) return `目前有缺口 $${(-u.balance).toLocaleString()}，請先用「調撥」補足到 0，再封存。`;
  if (u.unheld !== 0) return '還有「待確認歸屬」的金額，請先到帳戶與卡費指定歸屬。';
  if (u.activeBudget) return '這個用途還有預算，請先把預算設為 0，再封存。';
  if (u.openInstallments > 0) return '還有未入帳完的分期，入帳完才能封存。';
  return null;
}

/** 封存用途（含儲蓄目標本身）。回傳要寫入的變更。 */
export function archiveEnvelope(data: LedgerData, id: string, now: string) {
  const why = envelopeArchiveBlock(data, id);
  if (why) throw new FinanceError(why);
  const e = findEnv(data, id);
  const goals = data.goals.filter((g) => g.envelopeId === id && !g.archivedAt).map((g) => ({ ...g, archivedAt: now }));
  return { envelopes: [{ ...e, archivedAt: now }], goals };
}

export function unarchiveEnvelope(data: LedgerData, id: string) {
  const e = findEnv(data, id);
  if (!e.archivedAt) throw new FinanceError('這個項目沒有封存');
  const { archivedAt: _a, ...rest } = e;
  // 一起封存的儲蓄目標一起恢復
  const goals = data.goals
    .filter((g) => g.envelopeId === id && g.archivedAt === e.archivedAt)
    .map((g) => {
      const { archivedAt: _g, ...gr } = g;
      return gr;
    });
  return { envelopes: [rest as Envelope], goals };
}

export function envelopeDeleteBlock(data: LedgerData, id: string): string | null {
  findEnv(data, id);
  const u = envelopeUsage(data, id);
  const used: string[] = [];
  if (u.txAll) used.push(`${u.txAll} 筆交易`);
  if (u.rules) used.push('預算設定');
  if (u.settlements) used.push('週結算');
  if (u.installments) used.push('分期');
  if (u.rewards) used.push('獎勵紀錄');
  return used.length ? `已有 ${used.join("、")} 引用，只能封存，不能刪除（刪除會讓歷史紀錄對不起來）。` : null;
}

/** 安全刪除：只移除從未被引用的用途（和它沒用過的儲蓄目標）。 */
export function deleteEnvelope(data: LedgerData, id: string) {
  const why = envelopeDeleteBlock(data, id);
  if (why) throw new FinanceError(why);
  return { envelopes: [id], goals: data.goals.filter((g) => g.envelopeId === id).map((g) => g.id) };
}

// ───────────── 帳戶 ─────────────

const reserveOf = (data: LedgerData, cardId: string) => data.envelopes.find((e) => e.kind === 'card_reserve' && e.cardAccountId === cardId);

function findAcc(data: LedgerData, id: string): Account {
  const a = data.accounts.find((x) => x.id === id);
  if (!a) throw new FinanceError('找不到帳戶');
  return a;
}

export function accountArchiveBlock(data: LedgerData, id: string): string | null {
  const a = findAcc(data, id);
  if (a.archivedAt) return '已經封存';
  const bal = computeBalances(data);
  const v = bal.account.get(id) ?? 0;
  if (a.kind === 'credit_card') {
    if (v !== 0) return `這張卡還有卡債 $${(-v).toLocaleString()}，繳清後才能封存。`;
    if (data.installments.some((p) => p.cardAccountId === id && !p.closedAt && p.schedule.some((x) => !x.billedTxId))) return '這張卡還有分期沒入帳完，不能封存。';
    const r = reserveOf(data, id);
    if (r && (bal.envelope.get(r.id) ?? 0) !== 0) return '已留作這張卡的卡費還有錢，請先移回待安排。';
    return null;
  }
  if (v !== 0) return `${a.kind === 'cash' ? '現金' : '銀行'}餘額還有 $${v.toLocaleString()}，請先轉到其他帳戶，再封存。`;
  if (isCashLike(a)) {
    const held = [...(computeHolds(data).byAccount.get(id)?.values() ?? [])].some((n) => n !== 0);
    if (held) return '這個帳戶裡還有分給用途的錢，請先把用途的錢調到其他帳戶。';
  }
  return null;
}

/** 封存帳戶：信用卡連同「已留作卡費」一起封存；以它為預計繳款帳戶的卡改回未指定。 */
export function archiveAccount(data: LedgerData, id: string, now: string) {
  const why = accountArchiveBlock(data, id);
  if (why) throw new FinanceError(why);
  const a = findAcc(data, id);
  const accounts: Account[] = [{ ...a, archivedAt: now }];
  for (const c of data.accounts) {
    if (c.card?.payFromAccountId === id) {
      const { payFromAccountId: _p, ...card } = c.card;
      accounts.push({ ...c, card });
    }
  }
  const r = a.kind === 'credit_card' ? reserveOf(data, id) : undefined;
  return { accounts, envelopes: r ? [{ ...r, archivedAt: now }] : [] };
}

export function unarchiveAccount(data: LedgerData, id: string) {
  const a = findAcc(data, id);
  if (!a.archivedAt) throw new FinanceError('這個帳戶沒有封存');
  const { archivedAt: _a, ...rest } = a;
  const r = a.kind === 'credit_card' ? reserveOf(data, id) : undefined;
  let env: Envelope | undefined;
  if (r?.archivedAt) {
    const { archivedAt: _r, ...er } = r;
    env = er as Envelope;
  }
  return { accounts: [rest as Account], envelopes: env ? [env] : [] };
}

export function accountDeleteBlock(data: LedgerData, id: string): string | null {
  findAcc(data, id);
  const r = reserveOf(data, id);
  const n = data.transactions.filter((t) => t.postings.some((p) => p.accountId === id || p.holdAccountId === id || (r && p.envelopeId === r.id))).length;
  const used: string[] = [];
  if (n) used.push(`${n} 筆交易`);
  if (data.installments.some((p) => p.cardAccountId === id)) used.push('分期');
  if (r && (data.budgetRules.some((x) => x.envelopeId === r.id) || data.settlements.some((s) => s.lines.some((l) => l.envelopeId === r.id))))
    used.push('預算紀錄');
  return used.length ? `已有 ${used.join("、")} 引用，只能封存，不能刪除（刪除會讓歷史紀錄對不起來）。` : null;
}

/** 安全刪除帳戶：只移除從未被引用的帳戶（信用卡連同它沒用過的「已留作卡費」）。 */
export function deleteAccount(data: LedgerData, id: string) {
  const why = accountDeleteBlock(data, id);
  if (why) throw new FinanceError(why);
  const r = reserveOf(data, id);
  const accounts: Account[] = [];
  for (const c of data.accounts) {
    if (c.id !== id && c.card?.payFromAccountId === id) {
      const { payFromAccountId: _p, ...card } = c.card;
      accounts.push({ ...c, card });
    }
  }
  return { update: { accounts }, removed: { accounts: [id], envelopes: r ? [r.id] : [] } };
}
