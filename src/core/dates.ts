/**
 * 'YYYY-MM-DD' 日期運算。一律用 UTC 計算日曆日，不受時區與夏令時間影響。
 */
import { FinanceError, isDateString } from './money';

const toUtc = (d: string): number => {
  if (!isDateString(d)) throw new FinanceError('日期格式錯誤');
  const [y, m, day] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, day);
};
const fromUtc = (t: number): string => new Date(t).toISOString().slice(0, 10);
const DAY = 86_400_000;

export function addDays(d: string, n: number): string {
  return fromUtc(toUtc(d) + n * DAY);
}

/** b − a 的天數 */
export function diffDays(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / DAY);
}

/** 0＝週日 … 6＝週六 */
export function weekday(d: string): number {
  return new Date(toUtc(d)).getUTCDay();
}

export const minDate = (a: string, b: string) => (a < b ? a : b);
export const maxDate = (a: string, b: string) => (a > b ? a : b);

export function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** 某年某月的「每月 day 號」，該月沒有那麼多天時取月底。 */
export function monthDay(year: number, month1: number, day: number): string {
  const y = year + Math.floor((month1 - 1) / 12);
  const m = ((((month1 - 1) % 12) + 12) % 12) + 1;
  const dd = Math.min(day, daysInMonth(y, m));
  return `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

export function ym(d: string): [number, number] {
  return [Number(d.slice(0, 4)), Number(d.slice(5, 7))];
}

const WD = ['日', '一', '二', '三', '四', '五', '六'];
export const weekdayLabel = (n: number) => `週${WD[n]}`;

/** 12/14（一） */
export function shortDate(d: string): string {
  return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}（${WD[weekday(d)]}）`;
}
