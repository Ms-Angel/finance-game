import palette from './skinPalette.json';
import type { Appearance } from './types';

/**
 * 角色圖層對應與合成。
 * 每張圖層都是 432×576 透明底、2×2 像素格，腳底中心 (216, 556)。
 * 疊圖順序：後髮 → 身體（依膚色換色）→ 服裝 → 鼻 → 眼 → 嘴 → 前髮。
 * 表情不存檔：只決定眼、嘴用哪一張狀態圖，玩家選的款式不變。
 */

export const CANVAS_W = 432;
export const CANVAS_H = 576;
/** 衣櫃臉部放大的裁切範圍（x, y, 寬, 高）。 */
export const FACE_CROP = [126, 40, 180, 180] as const;

export type Pose = 'idle' | 'walk';
export type Expression = 'normal' | 'happy';

/** 外觀 ID → 圖檔代號。新款圖層到位後在這裡登記。 */
const ART: Record<string, string> = {
  hair_01: 'hair1',
  hair_02: 'hair2',
  eyes_01: 'eyes1',
  eyes_02: 'eyes2',
  nose_01: 'nose1',
  nose_02: 'nose2',
  mouth_01: 'mouth1',
  mouth_02: 'mouth2',
};

export function hasArt(id: string): boolean {
  return id in ART || id in palette.skins;
}

export function layerFiles(a: Appearance, pose: Pose, expr: Expression, outfit = 'default'): string[] {
  const hair = ART[a.hairId];
  const happy = expr === 'happy';
  return [
    `${hair}_back_${pose}`,
    `body_skinA_${pose}`,
    `outfit_${outfit}_${pose}`,
    `${ART[a.noseId]}_${pose}`,
    `${ART[a.eyesId]}_${happy ? 'happy' : 'open'}_${pose}`,
    `${ART[a.mouthId]}_${happy ? 'happy' : 'normal'}_${pose}`,
    `${hair}_front_${pose}`,
  ];
}

const base = () => `${import.meta.env.BASE_URL}assets/character/`;
const images = new Map<string, Promise<HTMLImageElement>>();

function loadImage(name: string): Promise<HTMLImageElement> {
  let p = images.get(name);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`角色圖層載入失敗：${name}`));
      img.src = `${base()}${name}.png`;
    });
    images.set(name, p);
  }
  return p;
}

const hexToRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const bodies = new Map<string, Promise<HTMLCanvasElement>>();

/** 身體只畫一組（膚色 A），依色票逐像素換成指定膚色，結果快取。 */
function body(pose: Pose, skinId: string): Promise<HTMLCanvasElement> {
  const key = `${pose}:${skinId}`;
  let p = bodies.get(key);
  if (!p) {
    p = loadImage(`body_skinA_${pose}`).then((img) => {
      const c = document.createElement('canvas');
      c.width = CANVAS_W;
      c.height = CANVAS_H;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      const skins = palette.skins as Record<string, { map: Record<string, string> }>;
      const map = skins[skinId]?.map;
      if (!map) return c;
      const lut = new Map<number, number[]>();
      for (const [from, to] of Object.entries(map)) {
        const [r, g, b] = hexToRgb(from);
        lut.set((r << 16) | (g << 8) | b, hexToRgb(to));
      }
      const data = ctx.getImageData(0, 0, CANVAS_W, CANVAS_H);
      const d = data.data;
      for (let i = 0; i < d.length; i += 4) {
        if (!d[i + 3]) continue;
        const t = lut.get((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
        if (t) [d[i], d[i + 1], d[i + 2]] = t;
      }
      ctx.putImageData(data, 0, 0);
      return c;
    });
    bodies.set(key, p);
  }
  return p;
}

/** 把角色畫進 432×576 的 canvas。flip＝朝左（以腳底中心為軸翻轉）。 */
export async function drawCharacter(
  ctx: CanvasRenderingContext2D,
  a: Appearance,
  opts: { pose?: Pose; expr?: Expression; flip?: boolean } = {},
) {
  const pose = opts.pose ?? 'idle';
  const files = layerFiles(a, pose, opts.expr ?? 'normal');
  const layers = await Promise.all(
    files.map((f) => (f.startsWith('body_') ? body(pose, a.skinId) : loadImage(f))),
  );
  ctx.save();
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
  if (opts.flip) {
    ctx.translate(CANVAS_W, 0);
    ctx.scale(-1, 1);
  }
  for (const l of layers) ctx.drawImage(l, 0, 0);
  ctx.restore();
}

/** 預先載入（進入衣櫃前呼叫，切換款式時不閃爍）。 */
export function preloadAll(): void {
  for (const id of Object.values(ART)) {
    for (const pose of ['idle', 'walk'] as Pose[]) {
      const names = id.startsWith('hair')
        ? [`${id}_back_${pose}`, `${id}_front_${pose}`]
        : id.startsWith('nose')
          ? [`${id}_${pose}`]
          : id.startsWith('eyes')
            ? [`${id}_open_${pose}`, `${id}_happy_${pose}`]
            : [`${id}_normal_${pose}`, `${id}_happy_${pose}`];
      names.forEach((n) => void loadImage(n).catch(() => undefined));
    }
  }
}
