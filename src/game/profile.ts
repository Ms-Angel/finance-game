import { validateCompanion } from './companion';
import { FinanceError } from '../core/money';
import {
  APPEARANCE,
  DEFAULT_APPEARANCE,
  DEFAULT_OUTFIT,
  DEFAULT_ROOM,
  findItem,
  findOption,
} from './catalog';
import {
  PROFILE_VERSION,
  type Appearance,
  type AppearancePart,
  type FurnitureSlot,
  type GameProfile,
  TUTORIAL_TASK_IDS,
} from './types';

export const NICKNAME_MAX = 10;

const CONTROL_CHARS = new RegExp('[\u0000-\u001f\u007f\u2028\u2029]');

export function defaultProfile(now: string): GameProfile {
  return {
    profileVersion: PROFILE_VERSION,
    createdAt: now,
    updatedAt: now,
    onboardingDone: false,
    nickname: '',
    appearance: { ...DEFAULT_APPEARANCE },
    worn: { outfitId: DEFAULT_OUTFIT, accessories: {} },
    room: {},
    owned: [],
  };
}

const graphemes = (s: string) => {
  const Seg = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  return Seg ? [...new Seg('zh-Hant', { granularity: 'grapheme' }).segment(s)].length : [...s].length;
};

/** 暱稱：去掉前後空白；不可含換行與控制字元；最多 10 個字（emoji 算 1 個）。 */
export function normalizeNickname(raw: string): string {
  const s = raw.trim();
  if (CONTROL_CHARS.test(s)) throw new FinanceError('暱稱不能包含換行或特殊控制字元');
  if (graphemes(s) > NICKNAME_MAX) throw new FinanceError(`暱稱最多 ${NICKNAME_MAX} 個字`);
  return s;
}

export function nicknameLength(raw: string): number {
  return graphemes(raw.trim());
}

/** 小屋問候語。 */
export function greeting(nickname: string): string {
  const n = nickname.trim();
  return n ? `${n}，歡迎回家` : '歡迎回家';
}

const PART_KEY: Record<AppearancePart, keyof Appearance> = {
  hair: 'hairId',
  skin: 'skinId',
  eyes: 'eyesId',
  nose: 'noseId',
  mouth: 'mouthId',
};

export function partKey(part: AppearancePart): keyof Appearance {
  return PART_KEY[part];
}

/** 顯示用外觀：不在目錄的 ID 改用預設款，存檔內原值不動。 */
export function resolveAppearance(a: Appearance): Appearance {
  const out = { ...a };
  for (const part of Object.keys(PART_KEY) as AppearancePart[]) {
    const k = PART_KEY[part];
    const opt = findOption(part, a[k]);
    out[k] = opt ? opt.id : DEFAULT_APPEARANCE[k];
  }
  return out;
}

export function ownsItem(p: GameProfile, itemId: string): boolean {
  const item = findItem(itemId);
  if (!item) return false;
  return !!item.isDefault || p.owned.some((o) => (findItem(o.itemId)?.id ?? o.itemId) === item.id);
}

/** 顯示用服裝：不在目錄或未擁有時用預設款。 */
export function resolveOutfit(p: GameProfile): string {
  const id = p.worn.outfitId;
  const item = findItem(id);
  return item && item.kind === 'outfit' && ownsItem(p, id) ? item.id : DEFAULT_OUTFIT;
}

/** 顯示用房間：每個位置都給一個可用款式。 */
export function resolveRoom(p: GameProfile): Record<FurnitureSlot, string> {
  const out = { ...DEFAULT_ROOM };
  for (const slot of Object.keys(DEFAULT_ROOM) as FurnitureSlot[]) {
    const id = p.room[slot];
    if (!id) continue;
    const item = findItem(id);
    if (item && item.kind === 'furniture' && item.slot === slot && ownsItem(p, id)) out[slot] = item.id;
  }
  return out;
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** 結構檢查（匯入備份用）。未知 ID 不算錯，顯示時會改用預設款。 */
export function validateProfile(raw: unknown): string[] {
  const errors: string[] = [];
  if (!isObj(raw)) return ['角色資料格式不正確'];
  const p = raw as Partial<GameProfile>;
  if (typeof p.profileVersion !== 'number') errors.push('角色資料缺少版本號');
  else if (p.profileVersion > PROFILE_VERSION) errors.push('角色資料版本比 App 新，請先更新 App');
  if (!isStr(p.createdAt) || !isStr(p.updatedAt)) errors.push('角色資料缺少時間');
  if (typeof p.onboardingDone !== 'boolean') errors.push('角色資料缺少建立狀態');
  if (!isStr(p.nickname)) errors.push('角色暱稱格式不正確');
  else {
    try {
      normalizeNickname(p.nickname);
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  if (!isObj(p.appearance) || !Object.values(PART_KEY).every((k) => isStr((p.appearance as unknown as Record<string, unknown>)[k])))
    errors.push('角色外觀資料不完整');
  if (!isObj(p.worn) || !isStr(p.worn.outfitId) || !isObj(p.worn.accessories)) errors.push('角色穿戴資料不完整');
  else if (!Object.values(p.worn.accessories).every(isStr)) errors.push('角色配件資料格式不正確');
  if (!isObj(p.room) || !Object.values(p.room).every(isStr)) errors.push('小屋擺設資料格式不正確');
  if (
    !Array.isArray(p.owned) ||
    !p.owned.every((o) => isObj(o) && isStr(o.itemId) && isStr(o.acquiredAt) && (o.source === 'shop' || o.source === 'reward'))
  )
    errors.push('收藏清單格式不正確');
  errors.push(...validateCompanion(p.companion));
  if (p.tutorial !== undefined && !validTutorial(p.tutorial)) errors.push('新手引導資料格式不正確');
  return errors;
}

export interface ProfileSummary {
  nickname: string;
  hair: string;
  skin: string;
  owned: number;
}

export function summarizeProfile(p: GameProfile): ProfileSummary {
  const a = resolveAppearance(p.appearance);
  return {
    nickname: p.nickname,
    hair: APPEARANCE.hair.find((o) => o.id === a.hairId)?.label ?? '',
    skin: APPEARANCE.skin.find((o) => o.id === a.skinId)?.label ?? '',
    owned: p.owned.length,
  };
}

function validTutorial(t: unknown): boolean {
  if (!isObj(t)) return false;
  const o = t as Record<string, unknown>;
  if (o.intro !== undefined && !['mine', 'practice', 'skipped'].includes(o.intro as string)) return false;
  if (o.list !== undefined && o.list !== 'shown' && o.list !== 'skipped') return false;
  if (o.tasks !== undefined) {
    if (!isObj(o.tasks)) return false;
    for (const [k, v] of Object.entries(o.tasks as Record<string, unknown>)) {
      if (!(TUTORIAL_TASK_IDS as readonly string[]).includes(k)) return false;
      if (v !== 'done' && v !== 'skipped' && v !== 'later') return false;
    }
  }
  return true;
}
