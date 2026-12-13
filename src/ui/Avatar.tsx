import { useEffect, useRef } from 'react';
import { CANVAS_H, CANVAS_W, FACE_CROP, drawCharacter, type Expression, type Pose } from '../game/characterArt';
import { resolveAppearance } from '../game/profile';
import type { Appearance } from '../game/types';

/**
 * 角色圖（第六輪正式圖層）。432×576 同畫布疊圖，身體依色票換膚色。
 * view="face" 為衣櫃的臉部放大，用像素放大保持銳利。
 */
export function Avatar({
  appearance,
  view = 'full',
  pose = 'idle',
  expr = 'normal',
  flip = false,
  className,
  title,
}: {
  appearance: Appearance;
  view?: 'full' | 'face';
  pose?: Pose;
  expr?: Expression;
  flip?: boolean;
  className?: string;
  title?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const a = resolveAppearance(appearance);
  const key = `${a.hairId}|${a.skinId}|${a.eyesId}|${a.noseId}|${a.mouthId}|${pose}|${expr}|${flip}|${view}`;

  useEffect(() => {
    let cancelled = false;
    const target = ref.current;
    if (!target) return;
    const work = document.createElement('canvas');
    work.width = CANVAS_W;
    work.height = CANVAS_H;
    drawCharacter(work.getContext('2d')!, a, { pose, expr, flip }).then(
      () => {
        if (cancelled) return;
        const ctx = target.getContext('2d')!;
        ctx.clearRect(0, 0, target.width, target.height);
        if (view === 'face') {
          ctx.imageSmoothingEnabled = false;
          const [x, y, w, h] = FACE_CROP;
          ctx.drawImage(work, x, y, w, h, 0, 0, target.width, target.height);
        } else {
          ctx.drawImage(work, 0, 0);
        }
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const [w, h] = view === 'face' ? [FACE_CROP[2], FACE_CROP[3]] : [CANVAS_W, CANVAS_H];
  return (
    <canvas
      ref={ref}
      width={w}
      height={h}
      className={`avatar ${view === 'face' ? 'avatar-pixel' : ''} ${className ?? ''}`}
      role="img"
      aria-label={title ?? '角色'}
    />
  );
}
