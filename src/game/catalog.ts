import type { AppearancePart, FurnitureSlot } from './types';

/**
 * 商品與外觀目錄。
 * ID 一經發布就不改名、不重用；名稱、顏色可以隨美術定稿調整。
 * 正式圖層的對應在 characterArt.ts。
 */

export interface AppearanceOption {
  id: string;
  label: string;
  /** 膚色專用：選項上的色票圓點。實際換色依 skinPalette.json。 */
  color?: string;
}

/**
 * 首版目標 4 髮／4 膚／3 眼／3 鼻／3 嘴。
 * 目前只列出已有正式圖層的款式（第六輪小樣），新款到位後依序補上 hair_03、eyes_03…。
 */
export const APPEARANCE: Record<AppearancePart, AppearanceOption[]> = {
  hair: [
    { id: 'hair_01', label: '蓬鬆短髮' },
    { id: 'hair_02', label: '及肩捲髮' },
  ],
  skin: [
    { id: 'skin_01', label: '暖白', color: '#FADAC2' },
    { id: 'skin_03', label: '自然', color: '#E8B894' },
    { id: 'skin_02', label: '小麥', color: '#CC9670' },
    { id: 'skin_04', label: '可可', color: '#8E5B3E' },
  ],
  eyes: [
    { id: 'eyes_01', label: '圓眼' },
    { id: 'eyes_02', label: '杏眼' },
  ],
  nose: [
    { id: 'nose_01', label: '小點鼻' },
    { id: 'nose_02', label: '小巧鼻' },
  ],
  mouth: [
    { id: 'mouth_01', label: '微笑' },
    { id: 'mouth_02', label: '貓咪嘴' },
  ],
};

export const PART_LABEL: Record<AppearancePart, string> = {
  hair: '髮型',
  skin: '膚色',
  eyes: '眼型',
  nose: '鼻型',
  mouth: '嘴型',
};

export const DEFAULT_APPEARANCE = {
  hairId: 'hair_01',
  skinId: 'skin_03',
  eyesId: 'eyes_01',
  noseId: 'nose_01',
  mouthId: 'mouth_01',
} as const;

export interface CatalogItem {
  id: string;
  label: string;
  kind: 'outfit' | 'accessory' | 'furniture';
  slot?: FurnitureSlot;
  isDefault?: boolean;
}

/** 首版商品目錄（商城內容待美術定稿再補）。 */
export const ITEMS: CatalogItem[] = [
  { id: 'outfit_default', label: '珊瑚針織衫', kind: 'outfit', isDefault: true },
  { id: 'furn_bookshelf_wood', label: '原木大書櫃', kind: 'furniture', slot: 'bookshelf', isDefault: true },
  { id: 'furn_curtain_linen', label: '亞麻窗簾', kind: 'furniture', slot: 'curtain', isDefault: true },
  { id: 'furn_bed_plaid', label: '格紋床組', kind: 'furniture', slot: 'bed', isDefault: true },
  { id: 'furn_desk_wood', label: '原木書桌', kind: 'furniture', slot: 'desk', isDefault: true },
  { id: 'furn_rug_round', label: '圓形地毯', kind: 'furniture', slot: 'rug', isDefault: true },
  { id: 'furn_plant_small', label: '小盆栽', kind: 'furniture', slot: 'plant', isDefault: true },
];

export const DEFAULT_OUTFIT = 'outfit_default';

export const DEFAULT_ROOM: Record<FurnitureSlot, string> = {
  bookshelf: 'furn_bookshelf_wood',
  curtain: 'furn_curtain_linen',
  bed: 'furn_bed_plaid',
  desk: 'furn_desk_wood',
  rug: 'furn_rug_round',
  plant: 'furn_plant_small',
};

/** 舊 ID → 新 ID。日後改名時在這裡登記，存檔不用轉換。 */
export const ALIASES: Record<string, string> = {};

export function findOption(part: AppearancePart, id: string): AppearanceOption | undefined {
  const real = ALIASES[id] ?? id;
  return APPEARANCE[part].find((o) => o.id === real);
}

export function findItem(id: string): CatalogItem | undefined {
  const real = ALIASES[id] ?? id;
  return ITEMS.find((i) => i.id === real);
}
