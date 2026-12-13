export class FinanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FinanceError';
  }
}

/** 確認是整數元（可為負）。 */
export function assertInt(n: unknown, label = '金額'): asserts n is number {
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) {
    throw new FinanceError(`${label}必須是整數元`);
  }
}

/** 確認是大於 0 的整數元。 */
export function assertPositiveInt(n: unknown, label = '金額'): asserts n is number {
  assertInt(n, label);
  if (n <= 0) throw new FinanceError(`${label}必須大於 0`);
}

export function formatMoney(n: number): string {
  const sign = n < 0 ? '−' : '';
  return `${sign}$${Math.abs(n).toLocaleString('en-US')}`;
}

const dateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** 台灣當地日期 'YYYY-MM-DD'。 */
export function taipeiDate(d: Date = new Date()): string {
  return dateFmt.format(d);
}

export function isDateString(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}
