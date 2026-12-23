/**
 * Column range series: a vertical bar spanning from a low to a high value at
 * each x (e.g. daily temperature min/max).
 */

import { BaseSeries, staggerDelay, staggerSpread } from '../BaseSeries';
import type { InternalSeriesConfig } from '../../types/options';
import { INVERTED_TRANSFORM, closestPointRange, pointSlotWidth } from '../cartesian/pointGeometry';
import {
  ENTRY_DURATION,
  ENTRY_STAGGER_PER_ITEM,
  HOVER_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../core/animationConstants';
import { clipToRange } from './rangeClip';

export class ColumnRangeChart extends BaseSeries {
  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  render(): void {
    const { xAxis, yAxis, inverted } = this.context;
    const animate = this.context.animate;
    const data = this.data;

    const groupPadding = this.config.groupPadding ?? 0.2;
    const pointPadding = this.config.pointPadding ?? 0.1;
    const maxPointWidth = this.config.maxPointWidth ?? Infinity;
    const grouping = this.config.grouping !== false;
    const totalInGroup = grouping ? (this.context.totalSeriesOfType || 1) : 1;
    const indexInGroup = grouping ? (this.context.indexInType || 0) : 0;

    /** Each series of the group takes an equal share of the slot, minus its point padding. */
    const slotWidth = pointSlotWidth(this.context, data, this.config.pointRange);
    const seriesSpacing = slotWidth * (1 - groupPadding) / totalInGroup;
    const computedWidth = Math.max(1, Math.min(maxPointWidth, seriesSpacing - slotWidth * pointPadding / totalInGroup));
    const barWidth = this.config.pointWidth ?? computedWidth;
    const groupOffset = seriesSpacing * (indexInGroup - (totalInGroup - 1) / 2);

    const color = this.getColor();
    const borderRadius = (this.config as any).borderRadius ?? 0;
    const inactiveOpacity = this.config.states?.inactive?.opacity ?? 0.4;

    const bars: any[] = [];
    const marks = this.group.append('g').attr('class', 'katucharts-columnrange-marks');
    clipToRange([marks], this.group, this.context, this.config);

    for (let i = 0; i < data.length; i++) {
      const d = data[i] as any;
      const low = d.low;
      const high = d.high ?? d.y;
      if (low === undefined || low === null || high === undefined || high === null) continue;

      const cx = xAxis.getPixelForValue(d.x ?? i) + groupOffset;
      const yHigh = yAxis.getPixelForValue(high);
      const yLow = yAxis.getPixelForValue(low);
      const barTop = Math.min(yHigh, yLow);
      const barHeight = Math.max(1, Math.abs(yLow - yHigh));
      const fill = d.color || color;

      const rect = marks.append('rect')
        .attr('class', 'katucharts-columnrange-bar')
        .attr('transform', inverted ? INVERTED_TRANSFORM : null)
        .attr('x', cx - barWidth / 2)
        .attr('width', barWidth)
        .attr('fill', fill)
        .attr('rx', borderRadius)
        .style('cursor', this.config.cursor || 'pointer');

      if (animate) {
        const mid = (barTop + barHeight / 2);
        rect.attr('y', mid).attr('height', 0)
          .transition().duration(ENTRY_DURATION).ease(EASE_ENTRY)
          .delay(staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, data.length))
          .attr('y', barTop).attr('height', barHeight);
      } else {
        rect.attr('y', barTop).attr('height', barHeight);
      }

      bars.push(rect);

      if (this.config.enableMouseTracking !== false) {
        rect
          .on('mouseover', (event: MouseEvent) => {
            rect.transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', 0.85);
            bars.forEach((b, j) => {
              if (j !== i) b.interrupt('highlight');
              if (j !== i) b.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', inactiveOpacity);
            });
            this.context.events.emit('point:mouseover', {
              point: d, index: i, series: this, event,
              plotX: inverted ? yHigh : cx, plotY: inverted ? cx : yHigh,
            });
            d.events?.mouseOver?.call(d, event);
          })
          .on('mouseout', (event: MouseEvent) => {
            rect.transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', 1);
            bars.forEach(b => { b.interrupt('highlight'); b.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', 1); });
            this.context.events.emit('point:mouseout', { point: d, index: i, series: this, event });
            d.events?.mouseOut?.call(d, event);
          })
          .on('click', (event: MouseEvent) => {
            this.firePointClick(d, i, event);
          });
      }
    }

    if (animate) {
      this.emitAfterAnimate(ENTRY_DURATION + staggerSpread(data.length, ENTRY_STAGGER_PER_ITEM));
    }
  }

  getPointRange(): number | undefined {
    return this.config.pointRange || closestPointRange(this.data);
  }

  getDataExtents(): { xMin: number; xMax: number; yMin: number; yMax: number } {
    let xMin = Infinity, xMax = -Infinity;
    let yMin = Infinity, yMax = -Infinity;

    for (const d of this.data) {
      const x = d.x ?? 0;
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      const low = (d as any).low;
      const high = (d as any).high ?? d.y;
      if (low !== undefined && low !== null) {
        if (low < yMin) yMin = low;
        if (low > yMax) yMax = low;
      }
      if (high !== undefined && high !== null) {
        if (high < yMin) yMin = high;
        if (high > yMax) yMax = high;
      }
    }

    return { xMin, xMax, yMin, yMax };
  }
}
