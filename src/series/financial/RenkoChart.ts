/**
 * Renko brick chart series. Price-only chart that filters out time,
 * drawing uniform bricks only when price moves by a fixed amount.
 */

import { BaseSeries, staggerDelay, staggerSpread } from '../BaseSeries';
import type { InternalSeriesConfig } from '../../types/options';
import { pointSlotWidth } from '../cartesian/pointGeometry';
import {
  ENTRY_DURATION,
  ENTRY_STAGGER_PER_ITEM,
  HOVER_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../core/animationConstants';
import { arrayMin, arrayMax, correctFloat, niceStep } from '../../utils/math';

interface RenkoBrick {
  index: number;
  direction: 'up' | 'down';
  bottom: number;
  top: number;
}

const MAX_BRICKS = 100000;

/** Price ranges for which bricks of one unit show the moves without becoming hairlines. */
const MIN_UNIT_RANGE = 3;
const MAX_UNIT_RANGE = 500;

export class RenkoChart extends BaseSeries {
  private bricks: RenkoBrick[] = [];

  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  /**
   * Convert raw close prices into Renko bricks. A new brick is created
   * each time the close price moves brickSize away from the last brick's edge.
   */
  processData(): void {
    super.processData();

    const closes = this.data
      .map(d => (d as any).close ?? d.y)
      .filter((v): v is number => v !== null && v !== undefined);

    this.bricks = [];
    if (closes.length < 2) return;

    const brickSize = this.resolveBrickSize(closes);

    /**
     * Brick edges are whole multiples of brickSize, so they are counted as
     * integers: accumulating a fractional size drifts and loses bricks. The
     * tolerance absorbs prices such as 0.3 / 0.1 = 2.9999999999999996.
     */
    const EPSILON = 1e-9;
    let lastEdge = Math.floor(closes[0] / brickSize + EPSILON);
    let brickIndex = 0;

    for (let i = 1; i < closes.length; i++) {
      const diff = closes[i] / brickSize - lastEdge;
      const numBricks = Math.floor(Math.abs(diff) + EPSILON);

      if (numBricks >= 1) {
        const direction: 'up' | 'down' = diff > 0 ? 'up' : 'down';
        const step = direction === 'up' ? 1 : -1;
        for (let b = 0; b < numBricks; b++) {
          const bottomEdge = direction === 'up' ? lastEdge : lastEdge - 1;
          this.bricks.push({
            index: brickIndex++,
            direction,
            bottom: correctFloat(bottomEdge * brickSize),
            top: correctFloat((bottomEdge + 1) * brickSize),
          });
          lastEdge += step;
        }
      }
    }
  }

  /**
   * A configured brickSize is used as given, unless the price moves would build
   * more than MAX_BRICKS of them. Without one the size is 1, or a round fraction
   * of the price range when prices are too large or too close together for it.
   */
  private resolveBrickSize(closes: number[]): number {
    const range = arrayMax(closes, 0) - arrayMin(closes, 0);
    if (!(range > 0 && Number.isFinite(range))) return 1;
    const configured = Number((this.config as any).brickSize);
    if (configured > 0) {
      const travelled = closes.reduce((sum, close, i) => sum + (i > 0 ? Math.abs(close - closes[i - 1]) : 0), 0);
      if (travelled / configured <= MAX_BRICKS) return configured;
    }
    return range >= MIN_UNIT_RANGE && range <= MAX_UNIT_RANGE ? 1 : niceStep(range / 50);
  }

  render(): void {
    const { xAxis, yAxis } = this.context;
    const animate = this.context.animate;
    const bricks = this.bricks;

    if (bricks.length === 0) return;

    const upColor = (this.config as any).upColor || '#2f7ed8';
    const downColor = (this.config as any).downColor || this.config.color || '#f45b5b';
    const inactiveOpacity = this.config.states?.inactive?.opacity ?? 0.4;
    const brickWidth = Math.max(1, pointSlotWidth(this.context, bricks.map(b => ({ x: b.index })), 1) * 0.8);
    const groups: any[] = [];

    for (let i = 0; i < bricks.length; i++) {
      const brick = bricks[i];
      const cx = xAxis.getPixelForValue(brick.index);
      const yTop = yAxis.getPixelForValue(brick.top);
      const yBottom = yAxis.getPixelForValue(brick.bottom);
      const height = Math.max(1, Math.abs(yBottom - yTop));
      const color = brick.direction === 'up' ? upColor : downColor;

      const rect = this.group.append('rect')
        .attr('class', 'katucharts-renko-brick')
        .attr('x', cx - brickWidth / 2)
        .attr('y', Math.min(yTop, yBottom))
        .attr('width', brickWidth)
        .attr('height', height)
        .attr('fill', color)
        .attr('stroke', color)
        .attr('stroke-width', 0.5)
        .style('cursor', this.config.cursor || 'pointer');

      groups.push(rect);

      if (animate) {
        rect.attr('opacity', 0)
          .transition()
          .duration(ENTRY_DURATION).ease(EASE_ENTRY)
          .delay(staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, bricks.length))
          .attr('opacity', 1);
      }

      if (this.config.enableMouseTracking !== false) {
        rect
          .on('mouseover', (event: MouseEvent) => {
            rect.style('filter', 'drop-shadow(0 2px 4px rgba(0,0,0,0.25))');
            groups.forEach((g, j) => {
              if (j !== i) g.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', inactiveOpacity);
            });
            this.context.events.emit('point:mouseover', {
              point: { x: brick.index, y: brick.top, low: brick.bottom, high: brick.top, direction: brick.direction },
              index: i, series: this, event,
              plotX: cx, plotY: yTop,
            });
          })
          .on('mouseout', (event: MouseEvent) => {
            rect.style('filter', '');
            groups.forEach(g => g.interrupt('highlight'));
            groups.forEach(g => g.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', 1));
            this.context.events.emit('point:mouseout', {
              point: { x: brick.index, y: brick.top },
              index: i, series: this, event,
            });
          })
          .on('click', (event: MouseEvent) => {
            this.firePointClick({ x: brick.index, y: brick.top, direction: brick.direction } as any, i, event);
          });
      }
    }

    if (animate) {
      this.emitAfterAnimate(ENTRY_DURATION + staggerSpread(bricks.length, ENTRY_STAGGER_PER_ITEM));
    }
  }

  /** Bricks sit one x unit apart, whatever the x of the prices. */
  getPointRange(): number | undefined {
    return 1;
  }

  getDataExtents() {
    if (this.bricks.length === 0) {
      this.processData();
    }
    if (this.bricks.length === 0) {
      return { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
    }

    let yMin = Infinity;
    let yMax = -Infinity;

    for (const brick of this.bricks) {
      if (brick.bottom < yMin) yMin = brick.bottom;
      if (brick.top > yMax) yMax = brick.top;
    }

    return {
      xMin: 0,
      xMax: this.bricks.length - 1,
      yMin,
      yMax,
    };
  }
}
