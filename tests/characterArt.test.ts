import { describe, expect, it } from 'vitest';
import { APPEARANCE } from '../src/game/catalog';
import { hasArt, layerFiles } from '../src/game/characterArt';
import palette from '../src/game/skinPalette.json';

const ASSETS = new Set(
  Object.keys(import.meta.glob('/public/assets/character/*.png')).map((p) => p.split('/').pop()!.replace('.png', '')),
);

describe('角色圖層對應', () => {
  it('目錄裡每個外觀選項都有正式圖層', () => {
    for (const opts of Object.values(APPEARANCE)) for (const o of opts) expect(hasArt(o.id), o.id).toBe(true);
    for (const s of APPEARANCE.skin) expect(Object.keys(palette.skins)).toContain(s.id);
  });

  it('所有組合、姿勢、表情需要的圖檔都存在', () => {
    const missing: string[] = [];
    for (const h of APPEARANCE.hair)
      for (const e of APPEARANCE.eyes)
        for (const n of APPEARANCE.nose)
          for (const m of APPEARANCE.mouth)
            for (const pose of ['idle', 'walk'] as const)
              for (const expr of ['normal', 'happy'] as const)
                for (const f of layerFiles(
                  { hairId: h.id, skinId: 'skin_01', eyesId: e.id, noseId: n.id, mouthId: m.id },
                  pose,
                  expr,
                ))
                  if (!ASSETS.has(f)) missing.push(f);
    expect([...new Set(missing)]).toEqual([]);
  });

  it('表情只換眼和嘴的狀態圖，款式不變；疊圖順序固定', () => {
    const a = { hairId: 'hair_02', skinId: 'skin_04', eyesId: 'eyes_01', noseId: 'nose_02', mouthId: 'mouth_02' };
    expect(layerFiles(a, 'idle', 'normal')).toEqual([
      'hair2_back_idle', 'body_skinA_idle', 'outfit_default_idle', 'nose2_idle', 'eyes1_open_idle', 'mouth2_normal_idle', 'hair2_front_idle',
    ]);
    expect(layerFiles(a, 'idle', 'happy')).toEqual([
      'hair2_back_idle', 'body_skinA_idle', 'outfit_default_idle', 'nose2_idle', 'eyes1_happy_idle', 'mouth2_happy_idle', 'hair2_front_idle',
    ]);
  });
});
