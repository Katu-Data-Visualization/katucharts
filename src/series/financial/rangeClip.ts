import type { Selection } from 'd3-selection';
import type { SeriesContext } from '../BaseSeries';
import type { InternalSeriesConfig } from '../../types/options';
import { xAxisLength } from '../cartesian/pointGeometry';

let clipIdCounter = 0;

/** An explicit range leaves no padding for the outer marks, so they would cover the axis labels. */
function isRangeClipped(context: SeriesContext, config: InternalSeriesConfig): boolean {
  const { min, max } = context.xAxis.config;
  return config.clip !== false && (min != null || max != null);
}

/**
 * Cuts wide marks at the ends of an x axis with an explicit min or max. The other
 * direction is left to the clip of the chart. The clip lives in the series group,
 * so a redraw or removal takes it along.
 */
export function clipToRange(
  marks: Selection<SVGGElement, unknown, null, undefined>[],
  seriesGroup: Selection<SVGGElement, unknown, null, undefined>,
  context: SeriesContext,
  config: InternalSeriesConfig
): void {
  if (!isRangeClipped(context, config)) return;
  const { plotArea: { width, height }, inverted } = context;
  const id = `katucharts-range-clip-${++clipIdCounter}`;
  seriesGroup.append('clipPath')
    .attr('id', id)
    .append('rect')
    .attr('x', inverted ? -width : 0)
    .attr('y', inverted ? 0 : -height)
    .attr('width', Math.max(0, inverted ? width * 3 : width))
    .attr('height', Math.max(0, inverted ? height : height * 3));
  marks.forEach(g => g.attr('clip-path', `url(#${id})`));
}

/** Whether the mark at pixel `along` of the x axis is cut away whole or by more than half. */
export function isOutsideRange(along: number, context: SeriesContext, config: InternalSeriesConfig): boolean {
  return isRangeClipped(context, config) && (along < -0.5 || along > xAxisLength(context) + 0.5);
}
