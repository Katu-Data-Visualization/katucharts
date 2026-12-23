/**
 * Date parsing shared by the cells, the sort, the filters and the date editor.
 */

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Read a cell or filter value as a Date. A plain `YYYY-MM-DD` is a calendar day,
 * so it is read as local midnight; the native parser reads it as UTC, which is
 * the previous day west of Greenwich. Anything unreadable is an invalid Date.
 */
export function toDate(value: any): Date {
  if (value instanceof Date) return value;
  if (value == null || value === '') return new Date(NaN);

  const match = typeof value === 'string' ? DATE_ONLY_RE.exec(value.trim()) : null;
  if (!match) return new Date(value);

  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getMonth() === month - 1 && date.getDate() === day ? date : new Date(NaN);
}

export function isDateOnly(value: any): boolean {
  return typeof value === 'string' && DATE_ONLY_RE.test(value.trim());
}

/** Format as the local `YYYY-MM-DD` that `<input type="date">` expects; '' when invalid. */
export function toDateInputValue(value: any): string {
  const date = toDate(value);
  if (isNaN(date.getTime())) return '';
  const pad = (n: number, length: number) => String(n).padStart(length, '0');
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}
