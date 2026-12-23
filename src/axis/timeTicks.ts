import { timeDay, timeMonth, utcDay, utcMonth } from 'd3-time';
import { multiplesOf } from '../utils/math';

const DAY = 864e5;
const MONTH = 30.4375 * DAY;
const MAX_TICKS = 1000;

/**
 * Ticks for a datetime axis with a `tickInterval` in milliseconds. As in
 * Highcharts, intervals of four weeks and more step by calendar months,
 * whole days start at midnight (weeks on Monday) and shorter ones on round
 * hours, minutes or seconds.
 */
export function timeTicksByInterval(min: number, max: number, interval: number, utc: boolean): Date[] {
  if (!(interval > 0) || !(max >= min)) return [];
  if (interval >= 28 * DAY) return monthTicks(min, max, interval, utc);
  if (interval % DAY === 0) return dayTicks(min, max, interval / DAY, utc);

  const offset = utc ? 0 : new Date(min).getTimezoneOffset() * 60_000;
  return stepTicks(multiplesOf(interval, min - offset, max - offset), offset);
}

function stepTicks(values: number[], offset: number): Date[] {
  return values.map(v => new Date(v + offset));
}

function monthTicks(min: number, max: number, interval: number, utc: boolean): Date[] {
  const unit = utc ? utcMonth : timeMonth;
  const first = unit.floor(new Date(min));
  const index = utc ? first.getUTCMonth() : first.getMonth();
  const wanted = Math.max(1, Math.round(interval / MONTH));
  const count = wanted * Math.max(1, Math.ceil((max - min) / (wanted * MONTH) / MAX_TICKS));
  const year = utc ? first.getUTCFullYear() : first.getFullYear();
  const months = year * 12 + index;
  return collect(unit.offset(first, -(months % count)), min, max, date => unit.offset(date, count));
}

function dayTicks(min: number, max: number, days: number, utc: boolean): Date[] {
  const unit = utc ? utcDay : timeDay;
  const first = unit.floor(new Date(min));
  const weekday = utc ? first.getUTCDay() : first.getDay();
  const dayOfMonth = utc ? first.getUTCDate() : first.getDate();
  const back = days % 7 === 0 ? (weekday + 6) % 7 : (dayOfMonth - 1) % days;
  const count = days * Math.max(1, Math.ceil((max - min) / (days * DAY) / MAX_TICKS));
  return collect(unit.offset(first, -back), min, max, date => unit.offset(date, count));
}

function collect(start: Date, min: number, max: number, next: (date: Date) => Date): Date[] {
  const ticks: Date[] = [];
  for (let date = start; +date <= max; date = next(date)) {
    if (+date >= min) ticks.push(date);
  }
  return ticks;
}
