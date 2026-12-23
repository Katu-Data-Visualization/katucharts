/**
 * Geometry shared by the bar-like series (columns, waterfall, boxplot, candles,
 * ranges, volume): how much of the x axis one point occupies.
 */

import type { SeriesContext } from '../BaseSeries';
import type { PointOptions } from '../../types/options';

/**
 * Swaps x and y. Set as the `transform` of a mark on an inverted chart, it lets
 * a series compute its shapes upright.
 */
export const INVERTED_TRANSFORM = 'matrix(0,1,1,0,0,0)';

/** Smallest distance between two different x values, or 0 when there is none. */
export function closestPointRange(data: ReadonlyArray<PointOptions>): number {
  const xs: number[] = [];
  let sorted = true;
  for (const d of data) {
    const x = d?.x;
    if (typeof x !== 'number' || !Number.isFinite(x)) continue;
    if (xs.length > 0 && x < xs[xs.length - 1]) sorted = false;
    xs.push(x);
  }
  if (!sorted) xs.sort((a, b) => a - b);

  let closest = Infinity;
  for (let i = 1; i < xs.length; i++) {
    const gap = xs[i] - xs[i - 1];
    if (gap > 0 && gap < closest) closest = gap;
  }
  return closest === Infinity ? 0 : closest;
}

/** Pixel length of the x axis: the plot height on an inverted chart. */
export function xAxisLength(context: SeriesContext): number {
  return context.inverted ? context.plotArea.height : context.plotArea.width;
}

/**
 * Pixels one point occupies along the x axis: the category band, or the pixel
 * size of `pointRange` (by default the closest point distance on the axis).
 */
export function pointSlotWidth(
  context: SeriesContext, data: ReadonlyArray<PointOptions>, pointRange?: number
): number {
  const { xAxis } = context;
  const bandwidth = (xAxis as { getBandwidth?: () => number }).getBandwidth?.();
  if (bandwidth !== undefined) return bandwidth;

  const length = xAxisLength(context);
  const evenSlot = length / Math.max(data.length, 1);
  const range = pointRange && pointRange > 0 ? pointRange : (xAxis.pointRange || closestPointRange(data));
  if (!(range > 0)) return evenSlot;

  let slot: number;
  if (xAxis.config.type === 'logarithmic' || xAxis.config.breaks?.length) {
    /** A distance has no fixed pixel size on these axes, so the drawn gaps are measured. */
    slot = closestPointRange(data.map(d => ({ x: xAxis.getPixelForValue(d.x ?? 0) })));
  } else {
    const { min } = xAxis.getExtremes();
    slot = Math.abs(xAxis.getPixelForValue(min + range) - xAxis.getPixelForValue(min));
  }
  return slot > 0 && Number.isFinite(slot) ? Math.min(slot, length) : evenSlot;
}
