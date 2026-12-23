/**
 * Where a point sits on the y axis once the series below it in the stack are
 * added. Shared by columns, areas and lines so that shapes, markers, labels and
 * hover targets agree.
 */

import type { SeriesContext } from '../BaseSeries';
import type { InternalSeriesConfig, PointOptions } from '../../types/options';

export interface StackedValues {
  /** Axis value at the point's own end (its raw y when the series is not stacked). */
  top(d: PointOptions): number;
  /** Axis value the point grows from (the threshold when the series is not stacked). */
  base(d: PointOptions): number;
}

export function stackedValues(context: SeriesContext, config: InternalSeriesConfig): StackedValues {
  const { stacking } = config;
  if (!stacking) {
    const threshold = config.threshold ?? 0;
    return { top: d => d.y ?? 0, base: () => threshold };
  }

  const { stackOffsetsPos, stackOffsetsNeg, stackTotals } = context;
  const totals = stacking === 'percent' ? stackTotals : undefined;
  const offset = (d: PointOptions): number =>
    ((d.y ?? 0) < 0 ? stackOffsetsNeg?.get(d.x ?? 0) : stackOffsetsPos?.get(d.x ?? 0)) || 0;
  /** Percent stacks are drawn on a 0-100 axis, as shares of the category total. */
  const scale = (value: number, d: PointOptions): number =>
    totals ? (value / (totals.get(d.x ?? 0) || 1)) * 100 : value;

  return {
    top: d => scale(offset(d) + (d.y ?? 0), d),
    base: d => scale(offset(d), d),
  };
}
