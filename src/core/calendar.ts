/**
 * 年費續訂提醒 → 手機行事曆的單次事件（Wind 12/17 選 A）。
 * 事件只帶這一次續訂需要的資訊：標題「確認是否續訂○○」、說明「預計 1/1 扣款」、日期＝提醒日。
 * 主要流程：Google 日曆的新增事件連結（Android 會開日曆，使用者確認後按儲存）；備用：.ics 檔。
 */
import { addDays } from './dates';
import { FinanceError } from './money';

export interface CalendarEvent {
  title: string;
  details: string;
  /** 提醒日 YYYY-MM-DD（台灣時間） */
  date: string;
  /** HH:MM（台灣時間） */
  time: string;
  /** 事件長度（分鐘） */
  minutes: number;
  /** 同一筆年費同一次扣款固定的編號（.ics UID），重複匯入會更新同一個事件 */
  uid: string;
}

export function renewalEvent(p: { name: string; envelopeId: string; charge: string; remindOn: string; time?: string }): CalendarEvent {
  const time = p.time ?? '09:00';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new FinanceError('請選擇提醒時間');
  return {
    title: `確認是否續訂${p.name}`,
    details: `預計 ${Number(p.charge.slice(5, 7))}/${Number(p.charge.slice(8, 10))} 扣款`,
    date: p.remindOn,
    time,
    minutes: 15,
    uid: `renewal-${p.envelopeId}-${p.charge}@finance-game`,
  };
}

const compact = (d: string) => d.replaceAll('-', '');

/** 台灣時間（UTC+8，無夏令時間）→ UTC 的 YYYYMMDDTHHMMSSZ */
function utcStamp(date: string, time: string, plusMin = 0): string {
  const [h, m] = time.split(':').map(Number);
  let total = h * 60 + m - 8 * 60 + plusMin;
  let d = date;
  while (total < 0) {
    total += 1440;
    d = addDays(d, -1);
  }
  while (total >= 1440) {
    total -= 1440;
    d = addDays(d, 1);
  }
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${compact(d)}T${hh}${mm}00Z`;
}

/** Google 日曆「新增活動」連結：開啟後顯示已填好的事件，使用者按「儲存」才會加入。 */
export function googleCalendarUrl(ev: CalendarEvent): string {
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.title,
    dates: `${utcStamp(ev.date, ev.time)}/${utcStamp(ev.date, ev.time, ev.minutes)}`,
    details: ev.details,
    ctz: 'Asia/Taipei',
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

/** .ics（單次事件，事件開始時跳通知）。 */
export function icsText(ev: CalendarEvent, nowIso: string): string {
  const stamp = nowIso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//finance-game//renewal//ZH-TW',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${ev.uid}`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${utcStamp(ev.date, ev.time)}`,
    `DTEND:${utcStamp(ev.date, ev.time, ev.minutes)}`,
    `SUMMARY:${esc(ev.title)}`,
    `DESCRIPTION:${esc(ev.details)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc(ev.title)}`,
    'TRIGGER:PT0S',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

export const SYNC_CALENDAR_HINT = '如果已加入行事曆，請同步修改或刪除原事件。';
