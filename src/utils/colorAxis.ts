/**
 * Color axis (heatmap / map color legend) measurements shared by the layout
 * engine, which reserves the space, and the series, which draw into it.
 */

import type { ColorAxisOptions, InternalConfig } from '../types/options';
import { stepValues, arrayMin, arrayMax, correctFloat, decimalPlaces } from './math';
import { scaleLabels } from './format';
import { DEFAULT_CHART_TEXT_SIZE, measureTextWidth, parseFontSizePx } from './chartText';

/** Bar, tick marks and one line of labels of a horizontal heatmap color axis. */
export const HEATMAP_COLOR_AXIS_HEIGHT = 46;

/** Gap above, bar and labels of a horizontal map color axis. */
export const MAP_COLOR_AXIS_BAND = 53;

/** Distance from the plot to a vertical map color axis. */
export const MAP_COLOR_AXIS_GAP = 15;

/** Distance from the plot to the labels of a vertical heatmap color axis (gap, bar, tick). */
const HEATMAP_VERTICAL_LABEL_X = 39;

/**
 * The number a heatmap cell is coloured by. An explicit `value` or `z` wins even
 * when it is null (a cell with no data, drawn in nullColor); only when neither is
 * given does `y` serve as the value, since otherwise `y` is the row.
 */
export function cellValue(d: any): number | null | undefined {
  return d.value !== undefined ? d.value : d.z !== undefined ? d.z : d.y;
}

/** Row of a heatmap cell: `yCategory` when the point keeps its value in `y`. */
export function heatmapRow(d: any): number | string {
  return typeof d.yCategory === 'number' ? d.yCategory : d.y ?? 0;
}

/** The color axis is part of the legend, so disabling the legend removes it, as in Highcharts. */
export function isHeatmapColorAxisShown(legend: { enabled?: boolean } | undefined, cfg: ColorAxisOptions | undefined): boolean {
  return legend?.enabled !== false && cfg?.labels?.enabled !== false;
}

export function isMapColorAxisShown(legend: { enabled?: boolean } | undefined, cfg: any): boolean {
  return legend?.enabled !== false && cfg?.enabled !== false;
}

export function colorAxisRange(cfg: { min?: number; max?: number } | undefined, values: number[]): { min: number; max: number } {
  return {
    min: cfg?.min ?? (values.length > 0 ? arrayMin(values, Infinity) : 0),
    max: cfg?.max ?? (values.length > 0 ? arrayMax(values, -Infinity) : 1),
  };
}

export function heatmapValues(data: any[]): number[] {
  return data.map(cellValue).filter((v): v is number => typeof v === 'number');
}

export function mapValues(data: any[]): number[] {
  return data.map(d => d.y ?? d.value).filter(v => v != null);
}

export function colorAxisTicks(minVal: number, maxVal: number): { ticks: number[]; labels: string[] } {
  const range = maxVal - minVal;
  if (!(range > 0)) return { ticks: [minVal], labels: scaleLabels([minVal], v => String(correctFloat(v))) };

  const ticks: number[] = [];
  const rawStep = range / 6;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const nice = ([1, 2, 2.5, 5, 10].find(n => n * mag >= rawStep * (1 - 1e-9)) ?? 10) * mag;
  const tickStart = Math.ceil(minVal / nice) * nice;
  for (const v of stepValues(tickStart, maxVal, nice, 1000, nice * 0.01)) {
    ticks.push(correctFloat(v));
  }
  /**
   * Only pin the exact min/max endpoints when they are not already represented
   * by a neighbouring nice tick — otherwise the endpoint label collides with the
   * adjacent tick label (e.g. a "60" tick sitting under a forced "63" maximum).
   */
  if (ticks.length === 0 || ticks[0] - minVal > nice * 0.5) ticks.unshift(minVal);
  if (maxVal - ticks[ticks.length - 1] > nice * 0.5) ticks.push(maxVal);
  const decimals = Math.min(100, decimalPlaces(correctFloat(nice)));
  return { ticks, labels: scaleLabels(ticks, v => v.toFixed(decimals)) };
}

function labelFontPx(cfg: any): number {
  return parseFontSizePx((cfg?.labels?.style?.fontSize as string) || DEFAULT_CHART_TEXT_SIZE);
}

/** Space a vertical heatmap color axis needs right of the plot. */
export function heatmapColorAxisWidth(cfg: ColorAxisOptions | undefined, data: any[]): number {
  const { min, max } = colorAxisRange(cfg, heatmapValues(data));
  const { labels } = colorAxisTicks(min, max);
  const px = labelFontPx(cfg);
  return HEATMAP_VERTICAL_LABEL_X + Math.max(...labels.map(label => measureTextWidth(label, px))) + 4;
}

/** Labels of the lower end, the middle and the upper end of a map color axis. */
export function mapColorAxisLabels(cfg: any, min: number, max: number): string[] {
  const values = [min, (min + max) / 2, max];
  const formatter = cfg?.labels?.formatter;
  return formatter
    ? values.map(value => String(formatter.call({ value }) ?? ''))
    : scaleLabels(values, v => String(Math.round(v)));
}

/** The color axis a map series of this chart will draw, or null when there is none. */
export function mapColorAxisSpace(config: InternalConfig): { horizontal: boolean; width: number } | null {
  let width = 0;
  let horizontal = false;
  for (const s of config.series) {
    const cfg = (s as any).colorAxis || {};
    if (s._internalType !== 'map' || !(s as any).mapData || !isMapColorAxisShown(config.legend, cfg)) continue;
    const values = mapValues(s._processedData || []);
    if (values.length === 0) continue;
    if (cfg.layout === 'horizontal') {
      horizontal = true;
      continue;
    }
    const { min, max } = colorAxisRange(cfg, values);
    const px = labelFontPx(cfg);
    const labels = mapColorAxisLabels(cfg, min, max).map(label => measureTextWidth(label, px));
    const barWidth = cfg.width ?? 12;
    const titleHalf = cfg.title?.text ? measureTextWidth(cfg.title.text, 10) / 2 : 0;
    width = Math.max(width, MAP_COLOR_AXIS_GAP + Math.max(barWidth + 4 + Math.max(...labels), barWidth / 2 + titleHalf) + 4);
  }
  return horizontal || width > 0 ? { horizontal, width } : null;
}
