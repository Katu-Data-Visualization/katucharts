/**
 * Text columns a forest plot draws outside its plot area (study names on the
 * left, estimates on the right), measured the same way by the layout engine and
 * the series.
 */

import type { InternalConfig, PointOptions } from '../types/options';
import { fixedOrSignificant, siFormat } from './format';
import { DEFAULT_CHART_TEXT_SIZE, fitTextToWidth, measureTextWidth, parseFontSizePx } from './chartText';

/** Gap between the plot (or the axis labels) and a text column. */
export const FOREST_LABEL_GAP = 10;

const NARROW_CHART = 500;
const MAX_NAME_SHARE = 0.33;

export function forestFontPx(chartWidth: number): number {
  const base = parseFontSizePx(DEFAULT_CHART_TEXT_SIZE);
  return chartWidth <= NARROW_CHART ? Math.min(base, 10) : base;
}

export function forestInterval(d: any): { lower: number; upper: number } {
  const a = d.custom?.ciLower ?? d.x;
  const b = d.custom?.ciUpper ?? d.x;
  return a > b ? { lower: b, upper: a } : { lower: a, upper: b };
}

export function forestEstimateText(d: any): string {
  const { lower, upper } = forestInterval(d);
  const text = (value: number) => fixedOrSignificant(value, 2, siFormat);
  return `${text(d.x ?? 0)} [${text(lower)}, ${text(upper)}]`;
}

/** Study name as drawn: shortened when it would take more than its share of the chart. */
export function forestNameText(d: PointOptions, chartWidth: number): string {
  const weight = d.custom?.isSummary ? 'bold' : 'normal';
  return fitTextToWidth(String(d.name), chartWidth * MAX_NAME_SHARE, forestFontPx(chartWidth), weight);
}

/** Widths of the two text columns; null when the chart has no forest plot. */
export function forestLabelWidths(config: InternalConfig, chartWidth: number): { names: number; estimates: number } | null {
  const forests = config.series.filter(s => s._internalType === 'forestplot');
  if (forests.length === 0) return null;
  const px = forestFontPx(chartWidth);
  let names = 0;
  let estimates = 0;
  for (const s of forests) {
    for (const d of s._processedData || []) {
      if (d?.x === null || d?.x === undefined) continue;
      if (s.showStudyLabels !== false && d.name) {
        names = Math.max(names, measureTextWidth(forestNameText(d, chartWidth), px, d.custom?.isSummary ? 'bold' : 'normal'));
      }
      if (s.showEstimates !== false) {
        estimates = Math.max(estimates, measureTextWidth(forestEstimateText(d), px, 'normal', 'monospace'));
      }
    }
  }
  return { names: Math.ceil(names), estimates: Math.ceil(estimates) };
}
