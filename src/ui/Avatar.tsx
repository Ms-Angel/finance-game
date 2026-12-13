import { APPEARANCE } from '../game/catalog';
import { resolveAppearance } from '../game/profile';
import type { Appearance } from '../game/types';

/**
 * 角色示意圖（程式繪製的暫代圖）。
 * 與正式圖層同一個 432×576 畫布、腳底中心 (216, 556)；
 * 美術圖層到位後，改成依 asset-manifest 疊圖，外部用法不變。
 */
const HAIR = '#7a4b2a';
const HAIR_LIGHT = '#9a6640';
const LINE = '#4a2f22';

export function Avatar({
  appearance,
  view = 'full',
  className,
  title,
}: {
  appearance: Appearance;
  view?: 'full' | 'face';
  className?: string;
  title?: string;
}) {
  const a = resolveAppearance(appearance);
  const skin = APPEARANCE.skin.find((s) => s.id === a.skinId)!;
  const viewBox = view === 'face' ? '96 50 240 240' : '0 0 432 576';
  return (
    <svg viewBox={viewBox} className={className} role="img" aria-label={title ?? '角色'}>
      <HairBack id={a.hairId} />
      {/* 身體（皮膚） */}
      <g fill={skin.color} stroke={LINE} strokeWidth="3">
        <rect x="200" y="240" width="32" height="30" />
        <ellipse cx="150" cy="392" rx="16" ry="18" />
        <ellipse cx="282" cy="392" rx="16" ry="18" />
        <ellipse cx="186" cy="540" rx="26" ry="14" />
        <ellipse cx="246" cy="540" rx="26" ry="14" />
      </g>
      {/* 預設服裝 */}
      <g stroke={LINE} strokeWidth="3">
        <path d="M168 418 h96 l6 110 h-46 l-8 -70 l-8 70 h-46 z" fill="#9fd1bb" />
        <path d="M160 262 q56 -14 112 0 l20 120 h-24 l-4 -40 v80 h-96 v-80 l-4 40 h-24 z" fill="#f2998a" />
        <path d="M196 262 q20 14 40 0" fill="none" />
      </g>
      {/* 頭 */}
      <g stroke={LINE} strokeWidth="3">
        <ellipse cx="122" cy="180" rx="14" ry="20" fill={skin.color} />
        <ellipse cx="310" cy="180" rx="14" ry="20" fill={skin.color} />
        <ellipse cx="216" cy="170" rx="94" ry="88" fill={skin.color} />
      </g>
      <ellipse cx="166" cy="212" rx="16" ry="9" fill="#f29a8c" opacity="0.45" />
      <ellipse cx="266" cy="212" rx="16" ry="9" fill="#f29a8c" opacity="0.45" />
      <Eyes id={a.eyesId} />
      <Nose id={a.noseId} shade={skin.shade!} />
      <Mouth id={a.mouthId} />
      <HairFront id={a.hairId} />
    </svg>
  );
}

function HairBack({ id }: { id: string }) {
  const p = { fill: HAIR, stroke: LINE, strokeWidth: 3 };
  if (id === 'hair_02') return <path d="M116 160 q100 -150 200 0 l8 120 q-108 24 -216 0 z" {...p} />;
  if (id === 'hair_03') return <path d="M292 200 q60 30 30 120 q-14 26 -30 4 q20 -60 -16 -100 z" {...p} />;
  if (id === 'hair_04') return <path d="M114 160 q102 -160 204 0 l14 230 q-116 22 -232 0 z" {...p} />;
  return null;
}

function HairFront({ id }: { id: string }) {
  const p = { fill: HAIR, stroke: LINE, strokeWidth: 3, strokeLinejoin: 'round' as const };
  const shine = <path d="M170 104 q20 -10 40 -6" stroke={HAIR_LIGHT} strokeWidth="8" strokeLinecap="round" fill="none" />;
  if (id === 'hair_01')
    return (
      <g>
        <path
          d="M116 176 q-6 -110 100 -112 q106 2 100 112 q-18 -30 -30 -50 l-10 24 l-18 -34 l-16 30 l-22 -36 l-18 34 l-20 -30 l-14 28 l-20 -26 q-18 30 -32 60 z"
          {...p}
        />
        <path d="M200 66 q6 -24 24 -26 q-4 14 -8 28" {...p} />
        {shine}
      </g>
    );
  if (id === 'hair_02')
    return (
      <g>
        <path d="M118 190 q-8 -122 98 -124 q106 2 98 124 q-10 -40 -26 -62 q-48 30 -134 6 q-20 24 -36 56 z" {...p} />
        {shine}
      </g>
    );
  if (id === 'hair_03')
    return (
      <g>
        <path d="M118 182 q-6 -116 98 -118 q104 2 98 118 q-26 -50 -58 -66 q-20 22 -76 26 q-40 4 -62 40 z" {...p} />
        <circle cx="300" cy="196" r="10" fill="#f2c94c" stroke={LINE} strokeWidth="3" />
        {shine}
      </g>
    );
  return (
    <g>
      <path d="M118 200 q-10 -134 98 -136 q108 2 98 136 q-16 -46 -30 -70 l-68 -8 l-68 8 q-14 24 -30 70 z" {...p} />
      {shine}
    </g>
  );
}

function Eyes({ id }: { id: string }) {
  const at = [180, 252];
  if (id === 'eyes_02')
    return (
      <g>
        {at.map((x) => (
          <g key={x}>
            <ellipse cx={x} cy="182" rx="14" ry="9" fill="#3b2a22" />
            <circle cx={x + 4} cy="179" r="3" fill="#fff" />
            <path d={`M${x - 16} 174 q16 -10 32 0`} stroke={LINE} strokeWidth="3" fill="none" />
          </g>
        ))}
      </g>
    );
  if (id === 'eyes_03')
    return (
      <g>
        {at.map((x) => (
          <path key={x} d={`M${x - 13} 184 q13 -12 26 0`} stroke="#3b2a22" strokeWidth="5" strokeLinecap="round" fill="none" />
        ))}
      </g>
    );
  return (
    <g>
      {at.map((x) => (
        <g key={x}>
          <circle cx={x} cy="182" r="12" fill="#3b2a22" />
          <circle cx={x + 4} cy="177" r="4" fill="#fff" />
        </g>
      ))}
    </g>
  );
}

function Nose({ id, shade }: { id: string; shade: string }) {
  if (id === 'nose_02') return <path d="M208 206 q8 8 16 0" stroke={shade} strokeWidth="4" strokeLinecap="round" fill="none" />;
  if (id === 'nose_03') return <path d="M218 190 l-8 18 h10" stroke={shade} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none" />;
  return <circle cx="216" cy="206" r="3" fill={shade} />;
}

function Mouth({ id }: { id: string }) {
  const s = { stroke: LINE, strokeWidth: 4, strokeLinecap: 'round' as const, fill: 'none' };
  if (id === 'mouth_02') return <path d="M200 226 q8 10 16 0 q8 10 16 0" {...s} />;
  if (id === 'mouth_03') return <ellipse cx="216" cy="230" rx="8" ry="9" fill="#c9605a" stroke={LINE} strokeWidth="3" />;
  return <path d="M200 226 q16 14 32 0" {...s} />;
}
