/**
 * Expands declarative technical-indicator series (the
 * `{ type: 'sma', linkedTo: 'id', params: { period } }`) into concrete
 * line / arearange / column series, computed from the linked series' data.
 *
 * This keeps the indicator math in the existing IndicatorRegistry calculators
 * and reuses the standard renderers, so an indicator is just a derived series.
 * Runs after option normalization, so the linked series' OHLC data is available.
 */

import type { InternalSeriesConfig, PointOptions } from '../types/options';
import type { OHLCVPoint, IndicatorResult } from './Indicator';
import { IndicatorRegistry } from './registry';

/** Series `type` aliases that resolve to a registered indicator calculator. */
const INDICATOR_ALIASES: Record<string, string> = {
  sma: 'sma', ema: 'ema', wma: 'wma',
  rsi: 'rsi', macd: 'macd', stochastic: 'stochastic', stoch: 'stochastic',
  bb: 'bollingerbands', bollinger: 'bollingerbands', bollingerbands: 'bollingerbands',
  atr: 'atr', vwap: 'vwap', obv: 'obv',
  ichimoku: 'ichimoku', ikh: 'ichimoku',
  cci: 'cci', roc: 'roc', momentum: 'momentum', mom: 'momentum',
  dema: 'dema', tema: 'tema', adx: 'adx', psar: 'psar',
};

export const INDICATOR_TYPES = new Set(Object.keys(INDICATOR_ALIASES));

export function isIndicatorType(type: string | undefined): boolean {
  return !!type && INDICATOR_TYPES.has(type.toLowerCase());
}

const DEFAULT_LINE = '#7798BF';
const SIGNAL_COLOR = '#f15c80';
const HIST_COLOR = '#90ed7d';

function hasPrice(d: PointOptions | null | undefined): boolean {
  return ((d as any)?.close ?? d?.y) != null;
}

function buildOHLCV(data: PointOptions[]): OHLCVPoint[] {
  const points: OHLCVPoint[] = [];
  data.forEach((d, i) => {
    if (!hasPrice(d)) return;
    const close = (d as any).close ?? d.y;
    points.push({
      x: d.x ?? i,
      open: (d as any).open ?? close,
      high: (d as any).high ?? close,
      low: (d as any).low ?? close,
      close,
      volume: (d as any).volume ?? (d as any).z,
    });
  });
  return points;
}

/**
 * Calculators only see the points that have a price, so a window always spans
 * `period` of them. The gaps come back as null points at their own x.
 */
function restoreGaps(points: PointOptions[], prices: OHLCVPoint[], data: PointOptions[]): PointOptions[] {
  if (prices.length === data.length) return points;
  const aligned = points.length === prices.length && points.every((p, i) => p.x === prices[i].x);
  if (!aligned) return points;
  let next = 0;
  return data.map((d, i) => (hasPrice(d) ? points[next++] : { x: d?.x ?? i, y: null }));
}

function calculate(name: string, data: PointOptions[], params: Record<string, number>): IndicatorResult | null {
  const calc = IndicatorRegistry.get(name);
  if (!calc) return null;
  const prices = buildOHLCV(data);
  try {
    const result = calc.calculate(prices, params);
    const restore = (points: PointOptions[]) => restoreGaps(points, prices, data);
    return {
      values: restore(result.values),
      signal: result.signal && restore(result.signal),
      histogram: result.histogram && restore(result.histogram),
      bands: result.bands && {
        upper: restore(result.bands.upper),
        lower: restore(result.bands.lower),
        middle: result.bands.middle && restore(result.bands.middle),
      },
    };
  } catch (error) {
    console.warn(`KatuCharts: the "${name}" indicator could not be calculated.`, error);
    return null;
  }
}

/** Highcharts names of parameters the calculators know under another name. */
const PARAM_ALIASES: Record<string, string> = {
  shortPeriod: 'fastPeriod', longPeriod: 'slowPeriod', standardDeviation: 'stdDev',
};

function indicatorParams(series: InternalSeriesConfig): Record<string, number> {
  const params: Record<string, number> = { ...(series as any).params };
  for (const [alias, name] of Object.entries(PARAM_ALIASES)) {
    if (params[name] === undefined && params[alias] !== undefined) params[name] = params[alias];
  }
  return params;
}

function indicatorName(series: InternalSeriesConfig): string {
  return INDICATOR_ALIASES[(series._internalType || '').toLowerCase()];
}

function resolveLinked(
  series: InternalSeriesConfig,
  all: InternalSeriesConfig[]
): InternalSeriesConfig | null {
  const linkedTo = (series as any).linkedTo;
  if (typeof linkedTo === 'string') {
    const byId = all.find(s => s.id === linkedTo);
    if (byId) return byId;
  }
  if (typeof linkedTo === 'number' && all[linkedTo]) return all[linkedTo];
  return all.find(s => s !== series && !isIndicatorType(s._internalType)) ?? null;
}

/**
 * Results of every indicator of a list, null where one cannot be calculated. An
 * indicator can be linked to another one, whatever their order in the list, and
 * then reads its main values.
 */
function calculateAll(list: InternalSeriesConfig[]): Map<InternalSeriesConfig, IndicatorResult | null> {
  const results = new Map<InternalSeriesConfig, IndicatorResult | null>();

  const resolve = (series: InternalSeriesConfig): IndicatorResult | null => {
    if (results.has(series)) return results.get(series)!;
    /** Set before resolving the link, so a circular link ends here. */
    results.set(series, null);
    const linked = resolveLinked(series, list);
    if (!linked) return null;
    const source = isIndicatorType(linked._internalType) ? resolve(linked)?.values : linked._processedData || [];
    const result = source ? calculate(indicatorName(series), source, indicatorParams(series)) : null;
    results.set(series, result);
    return result;
  };

  list.filter(s => isIndicatorType(s._internalType)).forEach(resolve);
  return results;
}

const DISPLAY_NAMES: Record<string, string> = {
  sma: 'SMA', ema: 'EMA', wma: 'WMA', rsi: 'RSI', macd: 'MACD',
  stochastic: 'Stochastic', bollingerbands: 'Bollinger Bands', atr: 'ATR',
  vwap: 'VWAP', obv: 'OBV', ichimoku: 'Ichimoku', cci: 'CCI', roc: 'ROC',
  momentum: 'Momentum', dema: 'DEMA', tema: 'TEMA', adx: 'ADX', psar: 'PSAR',
};

function paramLabel(name: string, params: Record<string, number>): string {
  const display = DISPLAY_NAMES[name] || name.toUpperCase();
  const period = params.period;
  return period ? `${display} (${period})` : display;
}

/** Builds a derived series config inheriting axis/visibility/zIndex from the base. */
function derive(
  base: InternalSeriesConfig,
  type: string,
  data: PointOptions[],
  overrides: Partial<InternalSeriesConfig>
): InternalSeriesConfig {
  return {
    ...base,
    type: type as any,
    _internalType: type as any,
    _processedData: data,
    data,
    params: undefined,
    linkedTo: undefined,
    ...overrides,
  } as InternalSeriesConfig;
}

function bandData(upper: PointOptions[], lower: PointOptions[]): PointOptions[] {
  return upper.map((u, i) => ({
    x: u.x,
    low: lower[i]?.y ?? null,
    high: u.y ?? null,
  })) as PointOptions[];
}

/**
 * Converts one indicator's computed result into concrete renderable series,
 * dispatching on the indicator's output shape.
 */
function toConcreteSeries(
  base: InternalSeriesConfig,
  name: string,
  result: IndicatorResult,
  params: Record<string, number>
): InternalSeriesConfig[] {
  const out: InternalSeriesConfig[] = [];
  const color = base.color || DEFAULT_LINE;
  const lineWidth = base.lineWidth ?? 1.5;
  const label = (base as any).name || paramLabel(name, params);

  if (result.bands) {
    out.push(derive(base, 'arearange', bandData(result.bands.upper, result.bands.lower), {
      name: `${label} band`,
      color: base.color || DEFAULT_LINE,
      fillOpacity: (base as any).fillOpacity ?? 0.15,
      lineWidth: 0,
      showInLegend: false,
      enableMouseTracking: false,
    }));

    if (name === 'ichimoku') {
      out.push(derive(base, 'line', result.values, { name: `${label} Tenkan`, color, lineWidth, marker: { enabled: false } }));
      if (result.signal) {
        out.push(derive(base, 'line', result.signal, { name: `${label} Kijun`, color: SIGNAL_COLOR, lineWidth, marker: { enabled: false } }));
      }
    } else {
      const middle = result.bands.middle ?? result.values;
      out.push(derive(base, 'line', middle, { name: label, color, lineWidth, marker: { enabled: false } }));
    }
    return out;
  }

  if (result.histogram) {
    out.push(derive(base, 'column', result.histogram, {
      name: `${label} Histogram`, color: HIST_COLOR, showInLegend: false, enableMouseTracking: false,
    }));
    out.push(derive(base, 'line', result.values, { name: label, color, lineWidth, marker: { enabled: false } }));
    if (result.signal) {
      out.push(derive(base, 'line', result.signal, { name: `${label} Signal`, color: SIGNAL_COLOR, lineWidth, marker: { enabled: false } }));
    }
    return out;
  }

  if (result.signal) {
    out.push(derive(base, 'line', result.values, { name: `${label} %K`, color, lineWidth, marker: { enabled: false } }));
    out.push(derive(base, 'line', result.signal, { name: `${label} %D`, color: SIGNAL_COLOR, lineWidth, marker: { enabled: false } }));
    return out;
  }

  if (name === 'vbp') {
    out.push(derive(base, 'vbp', result.values, {
      name: label, showInLegend: base.showInLegend ?? false,
    }));
    return out;
  }

  if (name === 'psar') {
    out.push(derive(base, 'scatter', result.values, {
      name: label, color, marker: { enabled: true, radius: 2, symbol: 'circle' },
    }));
    return out;
  }

  out.push(derive(base, 'line', result.values, { name: label, color, lineWidth, marker: { enabled: false } }));
  return out;
}

/**
 * Replaces indicator series in-place with their computed concrete series.
 * Non-indicator series pass through untouched. Indices are reassigned so the
 * downstream color/clip logic stays consistent after fan-out.
 */
export function expandIndicatorSeries(seriesList: InternalSeriesConfig[]): InternalSeriesConfig[] {
  if (!seriesList.some(s => isIndicatorType(s._internalType))) return seriesList;

  const results = calculateAll(seriesList);
  const expanded: InternalSeriesConfig[] = [];

  for (const series of seriesList) {
    if (!isIndicatorType(series._internalType)) {
      expanded.push(series);
      continue;
    }
    const result = results.get(series);
    expanded.push(...(result
      ? toConcreteSeries(series, indicatorName(series), result, indicatorParams(series))
      : [derive(series, 'line', [], {})]));
  }

  return expanded.map((s, i) => ({ ...s, index: i }));
}
