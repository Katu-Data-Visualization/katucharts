import type { PointOptions } from '../types/options';
import { cellValue } from '../utils/colorAxis';
import { dateFormat } from '../utils/format';
import { forestInterval } from '../utils/forestPlotLabels';

const DOT = '<span style="color:{point.color}">\u25CF</span>';

/** Tooltip row of a point whose series and chart set no `pointFormat`. */
export const DEFAULT_POINT_FORMAT = `${DOT} {series.name}: <b>{point.y}</b><br/>`;

/** The same row for a point that has a name and no value, such as the leaf of a tree. */
const NAME_ONLY_FORMAT = `${DOT} {series.name}<br/>`;

const BOX_ROWS: [string, string][] = [
  ['Maximum', 'high'], ['Upper quartile', 'q3'], ['Median', 'median'], ['Lower quartile', 'q1'], ['Minimum', 'low'],
];
const BOX_FORMAT = `${DOT} <b>{series.name}</b><br/>`
  + BOX_ROWS.map(([label, key]) => `${label}: <b>{point.box.${key}}</b><br/>`).join('');

/** A default row for a series without a name: no blank before the value, and no row at all when the name was all it had. */
export function withoutSeriesName(template: string): string {
  return template
    .replace(NAME_ONLY_FORMAT, '')
    .replace(`${DOT} <b>{series.name}</b><br/>`, '')
    .replace('{series.name}: ', '');
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/**
 * The default row for a point and the value printed in it. The y of a heatmap
 * cell or of a forest plot study is only its row, and ranges, boxes and tasks
 * have no y at all.
 */
export function defaultRow(
  type: string | undefined,
  point: PointOptions,
  format: (value: number | null | undefined) => string,
): { template: string; formattedY: string; box?: Record<string, string> } {
  const p = point as any;
  const row = (formattedY: string) => ({ template: formattedY === '' ? NAME_ONLY_FORMAT : DEFAULT_POINT_FORMAT, formattedY });
  const present = (...values: unknown[]) => values.every(v => v !== null && v !== undefined);

  if (type === 'heatmap' || type === 'clusteredheatmap') return row(format(cellValue(p)));
  if (type === 'forestplot') {
    const { lower, upper } = forestInterval(p);
    return row(`${format(p.x)} [${format(lower)}, ${format(upper)}]`);
  }
  if (type === 'boxplot' && present(p.low, p.high)) {
    const values: Record<string, unknown> = { ...p, q1: p.q1 ?? p.low, median: p.median ?? p.y, q3: p.q3 ?? p.high };
    const box = Object.fromEntries(BOX_ROWS.map(([, key]) => [key, format(values[key] as number)]));
    return { template: BOX_FORMAT, formattedY: format(p.y), box };
  }
  if (type === 'columnrange' || type === 'areasplinerange' || type === 'arearange') {
    if (present(p.low, p.high ?? p.y)) return row(`${format(p.low)} - ${format(p.high ?? p.y)}`);
  }
  if (type === 'gantt' && present(p.start, p.end)) {
    const show = (v: unknown) => dateFormat('%b %e, %Y', Number(v));
    return row(`${show(p.start)} - ${show(p.end)}`);
  }
  if (type === 'violin') {
    const values = (p.custom?.values ?? p.values ?? []).filter((v: unknown) => typeof v === 'number');
    if (values.length > 0) return row(`median ${format(median(values))}`);
  }
  if (type === 'sequencelogo' && Array.isArray(p.letters)) {
    const letters = [...p.letters].sort((a, b) => b.height - a.height);
    return row(letters.map(l => `${l.letter} ${format(Number(Number(l.height).toFixed(3)))}`).join(', '));
  }
  const value = p.y ?? p.value ?? p.weight;
  return row(typeof value === 'number' || typeof value === 'string' ? format(value as number) : '');
}
