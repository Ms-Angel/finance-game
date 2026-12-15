import type { Envelope } from '../core/types';

/** 底部導覽的線條圖示（跟隨文字顏色）。 */
const PATHS: Record<string, string> = {
  home: 'M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-4.5v-5.5h-5V21H5a1 1 0 0 1-1-1z',
  list: 'M7 4h10a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm1.5 5h7m-7 4h7m-7 4h4',
  wallet: 'M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm0 3h16m-5 3.5h2',
  // 小屋入口（對照 demo_07）：衣架、撲滿、沙發
  hanger: 'M12 7.5a1.8 1.8 0 1 1 1.8-1.8c0 1-.8 1.4-1.8 2.1L3.6 13.6a.9.9 0 0 0 .5 1.6h15.8a.9.9 0 0 0 .5-1.6z',
  piggy: 'M5 12.5c0-3 3-5 7-5 3 0 5.2 1.2 6.2 3H20v3h-1.6c-.4 1-1.2 1.8-2.2 2.3V18h-2.4v-1.3h-3.6V18H7.8v-1.6C6 15.6 5 14.2 5 12.5zm11.2-1.8h.01M10 7.6 9 5.5l2.6 1.4',
  sofa: 'M5 11V8.5A2.5 2.5 0 0 1 7.5 6h9A2.5 2.5 0 0 1 19 8.5V11M3.5 11.5A1.5 1.5 0 0 1 6.5 12v2h11v-2a1.5 1.5 0 0 1 3 0V17H3.5zM6 17v2m12-2v2',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm0-6v3m0 12v3m9-9h-3M6 12H3m15.4-6.4-2.1 2.1M7.7 16.3l-2.1 2.1m12.8 0-2.1-2.1M7.7 7.7 5.6 5.6',
};

export function LineIcon({ name, size = 26 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}

/** 依分帳名稱挑一個大而清楚的分類圖示。 */
const RULES: [RegExp, string][] = [
  [/餐|飯|食|午|早|晚|咖啡|飲/, '🍱'],
  [/交通|車|捷運|公車|油|停車|高鐵|火車/, '🚌'],
  [/日用|生活|超市|雜/, '🧴'],
  [/購物|衣|服|鞋/, '🛍️'],
  [/房|租|水電|瓦斯|電信|網路|手機/, '🏠'],
  [/娛樂|電影|遊戲|書/, '🎮'],
  [/醫|藥|健康/, '💊'],
  [/學|課|教育/, '📚'],
  [/禮|紅包|社交/, '🎁'],
  [/寵物|貓|狗/, '🐾'],
  [/保險/, '🛡️'],
  [/旅|行/, '🧳'],
];

export function envIcon(e: Pick<Envelope, 'name' | 'kind'> | undefined): string {
  if (!e) return '💰';
  if (e.kind === 'piggy') return '🐷';
  if (e.kind === 'goal') return '🎯';
  if (e.kind === 'card_reserve') return '💳';
  return RULES.find(([re]) => re.test(e.name))?.[1] ?? '📁';
}

export function IconTile({ icon, tone = 'warm' }: { icon: string; tone?: 'warm' | 'green' | 'blue' | 'coral' }) {
  return (
    <span className={`icon-tile ${tone}`} aria-hidden>
      {icon}
    </span>
  );
}
