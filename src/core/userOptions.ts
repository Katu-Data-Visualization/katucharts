/**
 * Merging of user options: the chart keeps what the user wrote (creation
 * options plus every later change) and rebuilds its internal config from it, so
 * nothing resolved or defaulted ever leaks back in as if the user had set it.
 */

import type { KatuChartsOptions, SeriesOptions, InternalSeriesConfig } from '../types/options';
import { OptionsParser } from './OptionsParser';
import { deepMerge, deepClone } from '../utils/deepMerge';

/** A series as kept in the user options, with an identity that survives merges. */
export type UserSeries = SeriesOptions & { _uid: number };

/** Internal series config with the bookkeeping that ties it to its user options. */
export type RuntimeSeriesConfig = InternalSeriesConfig & {
  _uid: number;
  /** The user's `data` array these points were read from. */
  _dataSource?: unknown;
  /** The options that decide how `data` is read. */
  _dataShape?: string;
  /** The points were changed through the series API since they were read. */
  _dataChanged?: boolean;
};

export type AxisKey = 'xAxis' | 'yAxis' | 'colorAxis';
const AXIS_KEYS: readonly AxisKey[] = ['xAxis', 'yAxis', 'colorAxis'];

/** Resolved fields present when a series config is passed back in as options. */
const RESOLVED_SERIES_KEYS = [
  '_uid', '_dataSource', '_dataShape', '_dataChanged', '_processedData', '_internalType', '_typeFromChart',
  '_xAxisIndex', '_yAxisIndex', '_xAxis', '_yAxis',
];

export interface MergeMode {
  /** Highcharts `oneToOne`: true also drops surplus axes, false keeps surplus series. */
  oneToOne?: boolean;
  /** Apply a plain axis object to every axis instead of the first one. */
  allAxes?: boolean;
}

let nextUid = 1;

/** Copies a series the user passed in. Its data array is copied too, so later edits to it don't reach the chart. */
export function adoptUserSeries(series: SeriesOptions, uid = nextUid++): UserSeries {
  const own = { ...series } as any;
  for (const key of RESOLVED_SERIES_KEYS) delete own[key];
  if (Array.isArray(own.data)) own.data = own.data.slice();
  own._uid = uid;
  return own;
}

export function adoptUserOptions(options: KatuChartsOptions): KatuChartsOptions {
  const own = deepClone(options || ({} as KatuChartsOptions));
  own.series = OptionsParser.normalizeSeriesList(own.series).map(s => adoptUserSeries(s));
  return own;
}

export function mergeUserOptions(
  base: KatuChartsOptions,
  patch: Partial<KatuChartsOptions>,
  mode: MergeMode = {}
): KatuChartsOptions {
  const changes: any = deepClone({ ...patch, series: undefined });
  const merged = deepMerge({} as any, base, changes);
  for (const key of AXIS_KEYS) {
    const change = changes[key];
    if (change !== null && typeof change === 'object') merged[key] = mergeAxes((base as any)[key], change, mode);
  }
  merged.series = patch.series === undefined
    ? base.series
    : mergeSeries((base.series ?? []) as UserSeries[], OptionsParser.normalizeSeriesList(patch.series), mode);
  return merged;
}

/**
 * Merges an axis change into the axes it addresses: a plain object goes to the
 * first axis, an array goes by id, else by index, and axes it does not mention
 * stay. An axis given as a plain object starts from the default axis options,
 * so when it has to become a list it is flagged to keep doing so.
 */
function mergeAxes(base: any, change: any, mode: MergeMode): any {
  if (base === null || typeof base !== 'object' || (Array.isArray(base) && base.length === 0)) return change;
  if (!Array.isArray(change)) {
    if (!Array.isArray(base)) return deepMerge(base, change);
    return base.map((axis, i) => (mode.allAxes || i === 0 ? deepMerge(axis ?? {}, change) : axis));
  }

  const axes: any[] = Array.isArray(base) ? base.slice() : [{ ...base, _withDefaults: true }];
  change.forEach((axis: any, i: number) => {
    if (axis === null || typeof axis !== 'object') return;
    const byId = axis.id !== undefined ? axes.findIndex(a => a?.id === axis.id) : -1;
    const at = byId >= 0 ? byId : i;
    axes[at] = axes[at] ? deepMerge(axes[at], axis) : axis;
  });
  if (mode.oneToOne) axes.length = Math.min(axes.length, Math.max(change.length, 1));
  return Array.isArray(base) || axes.length > 1 ? axes : { ...axes[0], _withDefaults: undefined };
}

/** Merges a change into one series, which keeps its data unless the change brings its own. */
export function mergeSeriesOptions(current: UserSeries, change: Partial<SeriesOptions>): UserSeries {
  const { data, ...rest } = change;
  const next = adoptUserSeries(deepMerge(current, deepClone(rest) as any), current._uid);
  next.data = data === undefined ? current.data : Array.isArray(data) ? data.slice() : data;
  return next;
}

/**
 * Merges a list of series into the current ones. Unless `oneToOne` is false the
 * list says which series the chart has: the ones it leaves out are removed.
 */
function mergeSeries(base: UserSeries[], changes: SeriesOptions[], mode: MergeMode): UserSeries[] {
  const matches = matchSeries(base, changes, mode.oneToOne !== false && changes.length !== base.length);
  const merged = changes.map((change, i) => {
    const current = matches[i];
    if (!current) return adoptUserSeries(deepClone(change));
    return mergeSeriesOptions(current, change);
  });
  if (mode.oneToOne !== false) return merged;

  const byUid = new Map(merged.map(s => [s._uid, s]));
  const known = new Set(base.map(s => s._uid));
  return [...base.map(s => byUid.get(s._uid) ?? s), ...merged.filter(s => !known.has(s._uid))];
}

/**
 * Current series each change applies to: the one with the same id, then the one
 * at the same position. When the number of series changes, positions shift, so a
 * series that brings its own data is matched by name rather than by position.
 */
function matchSeries(base: UserSeries[], changes: SeriesOptions[], shifted: boolean): (UserSeries | undefined)[] {
  const free = new Set(base);
  const take = (found: UserSeries | undefined) => {
    if (found) free.delete(found);
    return found;
  };
  const matches = changes.map(c => (c.id === undefined ? undefined : take(base.find(s => s.id === c.id && free.has(s)))));
  if (shifted) {
    changes.forEach((c, i) => {
      if (!matches[i] && c.name !== undefined) matches[i] = take(base.find(s => s.name === c.name && s.id === c.id && free.has(s)));
    });
  }
  changes.forEach((c, i) => {
    const current = base[i];
    if (matches[i] || !current || !free.has(current)) return;
    if (c.id !== undefined && current.id !== undefined) return;
    if (shifted && c.data !== undefined && c.name !== undefined && current.name !== undefined) return;
    matches[i] = take(current);
  });
  return matches;
}

/** Options that decide how a series' `data` is read; points already read stay valid while they don't change. */
export function dataShapeOf(series: SeriesOptions, chartType: string | undefined): string {
  return JSON.stringify([series.type ?? chartType, series.keys, series.pointStart, series.pointInterval, series.dataSorting]);
}

export function deepEqual(a: any, b: any): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && +a === +b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}
