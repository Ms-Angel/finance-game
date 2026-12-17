/** 年費續訂提醒 → 行事曆事件（Wind 12/17 選 A）。 */
import { describe, expect, it } from 'vitest';
import { googleCalendarUrl, icsText, renewalEvent } from '../src/core/calendar';

describe('續訂提醒的行事曆事件', () => {
  const ev = renewalEvent({ name: '翻轉天下', envelopeId: 'env1', charge: '2027-01-01', remindOn: '2026-12-20', time: '09:00' });

  it('事件建在提醒日 12/20，標題與說明只帶這筆續訂的資訊', () => {
    expect(ev).toMatchObject({ title: '確認是否續訂翻轉天下', details: '預計 1/1 扣款', date: '2026-12-20', time: '09:00' });
  });

  it('Google 日曆連結：台灣時間 12/20 09:00＝UTC 01:00，15 分鐘', () => {
    const u = new URL(googleCalendarUrl(ev));
    expect(u.origin + u.pathname).toBe('https://calendar.google.com/calendar/render');
    expect(u.searchParams.get('action')).toBe('TEMPLATE');
    expect(u.searchParams.get('text')).toBe('確認是否續訂翻轉天下');
    expect(u.searchParams.get('details')).toBe('預計 1/1 扣款');
    expect(u.searchParams.get('dates')).toBe('20261220T010000Z/20261220T011500Z');
    expect(u.searchParams.get('ctz')).toBe('Asia/Taipei');
  });

  it('清晨 07:30 會換到前一天的 UTC；.ics 有單次事件與開始時通知', () => {
    const early = renewalEvent({ name: '翻轉天下', envelopeId: 'env1', charge: '2027-01-01', remindOn: '2026-12-20', time: '07:30' });
    expect(new URL(googleCalendarUrl(early)).searchParams.get('dates')).toBe('20261219T233000Z/20261219T234500Z');
    const ics = icsText(ev, '2026-12-17T10:00:00.000Z');
    expect(ics).toContain('DTSTART:20261220T010000Z');
    expect(ics).toContain('SUMMARY:確認是否續訂翻轉天下');
    expect(ics).toContain('DESCRIPTION:預計 1/1 扣款');
    expect(ics).toContain('TRIGGER:PT0S');
    expect(ics).not.toContain('RRULE');
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });
});
