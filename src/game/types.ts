/**
 * 角色與小屋存檔。與帳本分開存放，但一起備份。
 * 存檔只記 ID；名稱、圖檔、價格放在商品目錄（catalog.ts）。
 */

export const PROFILE_VERSION = 1;

export type AppearancePart = 'hair' | 'skin' | 'eyes' | 'nose' | 'mouth';

export interface Appearance {
  hairId: string;
  skinId: string;
  eyesId: string;
  noseId: string;
  mouthId: string;
}

export type AccessorySlot = 'head' | 'face' | 'neck' | 'back';
export type FurnitureSlot = 'bookshelf' | 'curtain' | 'bed' | 'desk' | 'rug' | 'plant';

export interface OwnedItem {
  itemId: string;
  acquiredAt: string;
  source: 'shop' | 'reward';
  /** 遊戲積分價格（不影響帳本）。 */
  cost?: { amount: number; unit: 'points' };
}

export interface GameProfile {
  profileVersion: number;
  createdAt: string;
  updatedAt: string;
  /** 已完成初次角色建立。 */
  onboardingDone: boolean;
  /** 暱稱。空字串＝略過，問候語顯示「歡迎回家」。 */
  nickname: string;
  /** 玩家選的外觀，固定不隨表情改變（表情不存檔）。 */
  appearance: Appearance;
  /** 目前穿戴：服裝一套，配件依部位各一件。 */
  worn: {
    outfitId: string;
    accessories: Partial<Record<AccessorySlot, string>>;
  };
  /** 每個家具位置目前的款式；沒有列出的位置用預設款。 */
  room: Partial<Record<FurnitureSlot, string>>;
  /** 玩家取得的物品（不含預設款）。 */
  owned: OwnedItem[];
  /** 角色陪伴提示（選填；舊資料沒有時兩類都當作開啟）。 */
  companion?: CompanionPrefs;
  /** 新手引導（選填；沒有＝還沒選過）。intro：mine 記自己的第一筆、practice 試過範例、skipped 跳過 */
  tutorial?: TutorialProgress;
}

export type TutorialIntro = 'mine' | 'practice' | 'skipped';

/** 七項新手任務（順序即畫面順序） */
export const TUTORIAL_TASK_IDS = ['character', 'account', 'allocate', 'available', 'first', 'piggy', 'reserve'] as const;
export type TutorialTaskId = (typeof TUTORIAL_TASK_IDS)[number];
/** 使用者對單項任務的標記：done 只用在「查看可用金額」這類無法從帳本推算的任務 */
export type TutorialTaskMark = 'done' | 'skipped' | 'later';

export interface TutorialProgress {
  intro?: TutorialIntro;
  /** 各任務的跳過／稍後／看過 */
  tasks?: Partial<Record<TutorialTaskId, TutorialTaskMark>>;
  /** 任務清單：skipped＝不在首頁顯示；shown＝從設定放回首頁 */
  list?: 'shown' | 'skipped';
}

/** 角色陪伴：慶祝（存入、達標）與鼓勵與安慰（超支、調整）。關閉只影響角色文案與動畫。 */
export type CompanionKind = 'celebrate' | 'comfort';
export interface CompanionPrefs {
  celebrate: boolean;
  comfort: boolean;
}
