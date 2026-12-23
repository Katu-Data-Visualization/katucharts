/**
 * Clip bands for `zones`. The whole path is drawn once per zone and each copy is
 * clipped to its zone, so the colour changes exactly at the threshold and the
 * shape stays the one drawn without zones (gaps included).
 */

import type { Selection } from 'd3-selection';
import type { SeriesContext } from '../BaseSeries';
import type { InternalSeriesConfig } from '../../types/options';

export type SeriesZone = NonNullable<InternalSeriesConfig['zones']>[number];

export interface ZoneBand {
  /** The configured zone, or null for the values above the last threshold. */
  zone: SeriesZone | null;
  from: number;
  to: number;
}

/** Series groups are only unique within a chart, so ids also carry a page-wide part. */
const idPrefix = `katucharts-zone-${Math.random().toString(36).slice(2, 8)}`;
let clipCounter = 0;

/** Value bands in ascending order; a value equal to a threshold belongs to the next zone. */
export function zoneBands(zones: ReadonlyArray<SeriesZone>): ZoneBand[] {
  const sorted = [...zones].sort((a, b) => (a.value ?? Infinity) - (b.value ?? Infinity));
  const bands: ZoneBand[] = [];
  let from = -Infinity;
  for (const zone of sorted) {
    const to = zone.value ?? Infinity;
    if (to > from) bands.push({ zone, from, to });
    from = Math.max(from, to);
  }
  if (from < Infinity) bands.push({ zone: null, from, to: Infinity });
  return bands;
}

/**
 * Appends to `group` a clip path covering the values from `from` to `to`, and
 * returns its `url(#…)`. It lives in the series group, so it goes away with the
 * series. `strokeWidth` moves the edges down the axis by half a line, which
 * keeps a flat line lying on a threshold whole and in the upper zone.
 */
export function clipToBand(
  group: Selection<SVGGElement, unknown, null, undefined>,
  context: SeriesContext,
  zoneAxis: 'x' | 'y',
  band: { from: number; to: number },
  strokeWidth = 0
): string {
  const axis = zoneAxis === 'x' ? context.xAxis : context.yAxis;
  const { width, height } = context.plotArea;
  const horizontal = (zoneAxis === 'x') !== !!context.inverted;
  const margin = Math.max(width, height, 1);
  const length = horizontal ? width : height;
  const { min, max } = axis.getExtremes();
  const ascending = axis.getPixelForValue(max) >= axis.getPixelForValue(min);

  const edge = (value: number): number => {
    if (!Number.isFinite(value)) return (value > 0) === ascending ? length + margin : -margin;
    const px = axis.getPixelForValue(value) + (ascending ? -1 : 1) * strokeWidth / 2;
    return Math.min(Math.max(px, -margin), length + margin);
  };
  const a = edge(band.from);
  const b = edge(band.to);
  const start = Math.min(a, b);
  const size = Math.abs(b - a);

  const id = `${idPrefix}-${++clipCounter}`;
  group.append('clipPath').attr('id', id).append('rect')
    .attr('x', horizontal ? start : -margin)
    .attr('y', horizontal ? -margin : start)
    .attr('width', horizontal ? size : width + 2 * margin)
    .attr('height', horizontal ? height + 2 * margin : size);
  return `url(#${id})`;
}
