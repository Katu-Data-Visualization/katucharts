import { BaseSeries, staggerDelay, staggerSpread } from '../BaseSeries';
import type { InternalSeriesConfig, PointOptions } from '../../types/options';
import { INVERTED_TRANSFORM, closestPointRange, pointSlotWidth } from '../cartesian/pointGeometry';
import {
  ENTRY_DURATION,
  ENTRY_STAGGER_PER_ITEM,
  HOVER_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../core/animationConstants';
import { clipToRange } from './rangeClip';

export class VolumeChart extends BaseSeries {
  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  render(): void {
    const { xAxis, yAxis, inverted } = this.context;
    const animate = this.context.animate;
    const data = this.data;

    const groupPadding = this.config.groupPadding ?? 0.2;
    const pointPadding = this.config.pointPadding ?? 0.1;
    const totalPadding = groupPadding + pointPadding;
    const maxPointWidth = this.config.maxPointWidth ?? Infinity;
    const computedWidth = Math.max(
      1,
      Math.min(maxPointWidth, pointSlotWidth(this.context, data, this.config.pointRange) * (1 - totalPadding))
    );
    const barWidth = this.config.pointWidth ?? computedWidth;

    const upColor = this.config.upColor || '#2f7ed8';
    const downColor = this.config.color || '#f45b5b';
    const inactiveOpacity = this.config.states?.inactive?.opacity ?? 0.4;
    const hoverBrighten = this.config.states?.hover?.brightness ?? 0.1;

    const bars: any[] = [];
    const marks = this.group.append('g').attr('class', 'katucharts-volume-marks');
    clipToRange([marks], this.group, this.context, this.config);

    for (let i = 0; i < data.length; i++) {
      const d = data[i] as any;
      if (d.y === null || d.y === undefined) continue;

      const volume = d.y;
      const open = d.open ?? 0;
      const close = d.close ?? 0;
      const isUp = close >= open;
      const color = isUp ? upColor : downColor;

      const cx = xAxis.getPixelForValue(d.x ?? i);
      const yTop = yAxis.getPixelForValue(volume);
      const yBottom = yAxis.getPixelForValue(0);
      const barStart = Math.min(yTop, yBottom);
      const barHeight = Math.abs(yBottom - yTop);

      const rect = marks.append('rect')
        .attr('class', 'katucharts-volume-bar')
        .attr('transform', inverted ? INVERTED_TRANSFORM : null)
        .attr('x', cx - barWidth / 2)
        .attr('width', barWidth)
        .attr('fill', color)
        .attr('rx', 1);

      if (animate) {
        rect
          .attr('y', yBottom)
          .attr('height', 0)
          .transition()
          .duration(ENTRY_DURATION).ease(EASE_ENTRY)
          .delay(staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, data.length))
          .attr('y', barStart)
          .attr('height', barHeight);
      } else {
        rect.attr('y', barStart).attr('height', barHeight);
      }

      bars.push(rect);

      if (this.config.enableMouseTracking !== false) {
        rect
          .style('cursor', this.config.cursor || 'pointer')
          .on('mouseover', (event: MouseEvent) => {
            rect.transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', 0.8);
            bars.forEach((b, j) => {
              if (j !== i) b.interrupt('highlight');
            });
            bars.forEach((b, j) => {
              if (j !== i) b.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', inactiveOpacity);
            });

            this.context.events.emit('point:mouseover', {
              point: d, index: i, series: this, event,
              plotX: inverted ? yTop : cx, plotY: inverted ? cx : yTop,
            });
            d.events?.mouseOver?.call(d, event);
          })
          .on('mouseout', (event: MouseEvent) => {
            rect.transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', 1);
            bars.forEach(b => {
              b.interrupt('highlight');
              b.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', 1);
            });

            this.context.events.emit('point:mouseout', {
              point: d, index: i, series: this, event,
            });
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

    const along = (d: PointOptions, i: number): number => xAxis.getPixelForValue(d.x ?? i);
    const across = (d: PointOptions): number => yAxis.getPixelForValue(d.y ?? 0);
    if (inverted) {
      this.renderDataLabels(data, across, along, (d) => ({ x: across(d) + 6, anchor: 'start' }), 0);
    } else {
      this.renderDataLabels(data, along, across);
    }
  }

  getPointRange(): number | undefined {
    return this.config.pointRange || closestPointRange(this.data);
  }

  /**
   * Volume always starts from zero on the y-axis.
   */
  getDataExtents(): { xMin: number; xMax: number; yMin: number; yMax: number } {
    let xMin = Infinity, xMax = -Infinity;
    let yMax = -Infinity;

    for (const d of this.data) {
      const x = d.x ?? 0;
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      const vol = d.y ?? 0;
      if (vol > yMax) yMax = vol;
    }

    return { xMin, xMax, yMin: 0, yMax };
  }
}
