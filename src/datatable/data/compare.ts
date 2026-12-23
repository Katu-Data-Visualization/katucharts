/**
 * Value ordering for the sort and for the generated filter options.
 */

import type { ColumnType } from '../../types/datatable-options';
import { toDate } from './dates';

function toNumber(value: any): number {
  if (value == null || (typeof value === 'string' && value.trim() === '')) return NaN;
  return Number(value);
}

/** Order two keys, ranking the ones that hold no usable value first. */
function compareKeys(a: number, b: number): number {
  const emptyA = isNaN(a);
  const emptyB = isNaN(b);
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Numbers sort before dates, and both before any other value. */
function kindOf(value: any): number {
  if (typeof value === 'number') return 0;
  return value instanceof Date ? 1 : 2;
}

/** Compare by the kind of the values themselves, for columns with no declared type. */
export function compareUntyped(a: any, b: any): number {
  if (a == null || b == null) return a == null ? (b == null ? 0 : -1) : 1;
  const kind = kindOf(a);
  const other = kindOf(b);
  if (kind !== other) return kind - other;
  return kind === 2 ? String(a).localeCompare(String(b)) : compareKeys(Number(a), Number(b));
}

/** Date comparison that parses each distinct value once, for sorting long columns. */
export function createDateCompare(): (a: any, b: any) => number {
  const times = new Map<any, number>();
  const timeOf = (value: any): number => {
    let time = times.get(value);
    if (time === undefined) times.set(value, time = toDate(value).getTime());
    return time;
  };
  return (a, b) => compareKeys(timeOf(a), timeOf(b));
}

export function compareValues(a: any, b: any, type?: ColumnType): number {
  switch (type) {
    case 'number': return compareKeys(toNumber(a), toNumber(b));
    case 'date': return compareKeys(toDate(a).getTime(), toDate(b).getTime());
    case undefined: return compareUntyped(a, b);
  }
  if (a == null || b == null) return a == null ? (b == null ? 0 : -1) : 1;
  if (type === 'boolean') return Number(Boolean(b)) - Number(Boolean(a));
  return String(a).localeCompare(String(b));
}
