import type { CompanionKind, CompanionPrefs, GameProfile } from './types';

/**
 * 角色陪伴的共用判斷：首頁、記帳、結算都讀這一份，不各自判斷。
 * 兩類預設都開啟。關閉只影響角色文案與動畫；
 * 存入結果、目標進度、超支金額、卡費缺口與存檔失敗由各畫面一律顯示，不經過這裡。
 */
export const DEFAULT_COMPANION: CompanionPrefs = { celebrate: true, comfort: true };

export const COMPANION_LABEL: Record<CompanionKind, string> = {
  celebrate: '顯示達標與獎勵慶祝',
  comfort: '顯示鼓勵與安慰',
};

export function companionPrefs(p: GameProfile | null | undefined): Required<Pick<CompanionPrefs, 'celebrate' | 'comfort'>> & { seen: Partial<Record<CompanionKind, boolean>> } {
  const c = p?.companion;
  return { celebrate: c?.celebrate ?? true, comfort: c?.comfort ?? true, seen: { ...(c?.seen ?? {}) } };
}

/** 「慶祝 開／安慰 關」 */
export function companionSummary(p: GameProfile | null | undefined): string {
  const c = companionPrefs(p);
  return `慶祝 ${c.celebrate ? '開' : '關'}／安慰 ${c.comfort ? '開' : '關'}`;
}

/** 陪伴文案表（增補二 D 段的正向提示也寫在這裡）。 */
export const COMPANION_TEXT = {
  deposit: (name: string, amount: number) => `存進${name} ${amount.toLocaleString()} 元，離目標又近了一步！`,
  depositPiggy: (name: string, amount: number) => `${name}多了 ${amount.toLocaleString()} 元，留給未來的自己。`,
  stage: (reached: number) => `第 ${reached} 顆星亮了，一點一點存起來的努力都看得見！`,
  weekLeft: () => '這週有好好照顧預算，做得很棒！',
  weekEven: () => '這週剛好用完預算，抓得很準！',
  overDay: (amount: number) => `今天比預計多花了 ${amount.toLocaleString()} 元，這週還有調整的空間。`,
  overWeek: () => '這週比預計多花了一些，下週可以重新安排，生活本來就會有變化。',
  later: () => '先放著也沒關係，週末再一起決定。',
} as const;

/** 驗證選填欄位：沒有就略過；有就要是正確格式。 */
export function validateCompanion(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['角色陪伴設定格式不正確'];
  const c = raw as Record<string, unknown>;
  if (typeof c.celebrate !== 'boolean' || typeof c.comfort !== 'boolean') return ['角色陪伴設定格式不正確'];
  if (c.seen !== undefined && (!c.seen || typeof c.seen !== 'object' || !Object.values(c.seen).every((v) => typeof v === 'boolean')))
    return ['角色陪伴設定格式不正確'];
  return [];
}
