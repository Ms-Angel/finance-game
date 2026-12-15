import type { ReactNode } from 'react';

/**
 * 小屋 A（風格 B）正式圖層。1280×1280 同畫布；底圖與前景滿版，家具用裁切版依 rectPx 定位。
 * 來源：03_美術設計\小屋A_正式圖層_1280x1280_20261215\asset-manifest.json（manifest 1.2）
 */
const CANVAS = 1280;
type Layer = { id: string; rect: [number, number, number, number] };

/** 角色後方：牆板、書櫃、衣櫃、床、地毯（依 layer 由後到前）。 */
const BACK: Layer[] = [
  { id: 'furn_corkboard_default', rect: [627, 273, 297, 255] },
  { id: 'furn_bookshelf_oak', rect: [28, 270, 258, 519] },
  { id: 'furn_wardrobe_oak', rect: [296, 355, 260, 433] },
  { id: 'furn_bed_mint', rect: [590, 568, 474, 278] },
  { id: 'furn_rug_braided', rect: [414, 868, 490, 207] },
];
/** 角色前方：右前書桌＋撲滿＋平板（Layer 9）。 */
const FRONT: Layer = { id: 'room_fg_overlay', rect: [948, 714, 320, 341] };

/** 角色：畫布 432×576、腳底錨點 (216, 556)，顯示高度占舞台 45%，預設站在 (50%, 79.5%)。 */
const CHAR = { w: 432, h: 576, footX: 216, footY: 556, heightPct: 45, anchor: [50, 79.5] as const };

const src = (id: string) => `${import.meta.env.BASE_URL}assets/room/${id}.webp`;
const pct = (n: number) => `${(n / CANVAS) * 100}%`;

function Piece({ layer }: { layer: Layer }) {
  const [x, y, w, h] = layer.rect;
  return <img className="room-layer" src={src(layer.id)} alt="" draggable={false} style={{ left: pct(x), top: pct(y), width: pct(w), height: pct(h) }} />;
}

export const CHARACTER_BOX = (() => {
  const height = CHAR.heightPct;
  const width = (height * CHAR.w) / CHAR.h;
  return {
    left: `${CHAR.anchor[0] - (width * CHAR.footX) / CHAR.w}%`,
    top: `${CHAR.anchor[1] - (height * CHAR.footY) / CHAR.h}%`,
    width: `${width}%`,
    height: `${height}%`,
  };
})();

/** 腳下柔和陰影，讓雙腳在淺色地毯上看得清楚。 */
const SHADOW_BOX = { left: `${CHAR.anchor[0] - 9}%`, top: `${CHAR.anchor[1] - 1.6}%`, width: '18%', height: '3.4%' };

/** 1:1 小屋：底圖 → 家具 → 角色 → 前景遮擋。children 放角色。 */
export function Room({ children, onWardrobe, onPiggy }: { children: ReactNode; onWardrobe?: () => void; onPiggy?: () => void }) {
  return (
    <div className="room">
      <img className="room-layer room-full" src={src('room_bg_default')} alt="" draggable={false} />
      {BACK.map((l) => (
        <Piece key={l.id} layer={l} />
      ))}
      <div className="room-shadow" style={SHADOW_BOX} />
      <div className="room-character" style={CHARACTER_BOX}>
        {children}
      </div>
      <Piece layer={FRONT} />
      {/* 點家具本身也能開：衣櫃（rectPx）、桌上撲滿（hitboxPct 75,52,16,16） */}
      {onWardrobe && <button className="room-hit" aria-label="打開衣櫃" style={{ left: pct(296), top: pct(355), width: pct(260), height: pct(433) }} onClick={onWardrobe} />}
      {onPiggy && <button className="room-hit" aria-label="打開儲蓄撲滿" style={{ left: '75%', top: '52%', width: '16%', height: '16%' }} onClick={onPiggy} />}
    </div>
  );
}
