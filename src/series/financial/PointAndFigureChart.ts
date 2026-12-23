/**
 * Point & Figure chart series. Renders columns of X's (rising prices)
 * and O's (falling prices) based on box-size quantized price movements.
 */

import { BaseSeries, staggerDelay, staggerSpread } from '../BaseSeries';
import type { InternalSeriesConfig } from '../../types/options';
import { correctFloat, niceStep } from '../../utils/math';
import { pointSlotWidth } from '../cartesian/pointGeometry';
import {
  ENTRY_DURATION,
  ENTRY_STAGGER_PER_ITEM,
  HOVER_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../core/animationConstants';

/** Fewer or more unit boxes than this across the price range, and an unset boxSize is derived. */
const MIN_AUTO_BOXES = 3;
const MAX_AUTO_BOXES = 500;

/** Above this many boxes across the price range, a configured boxSize is a mistake that would freeze the page. */
const MAX_BOXES_PER_COLUMN = 100000;

interface PnFColumn {
  index: number;
  direction: 'X' | 'O';
  startPrice: number;
  endPrice: number;
  boxes: number[];
}

export class PointAndFigureChart extends BaseSeries {
  private columns: PnFColumn[] = [];
  private boxSize = 1;

  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  /**
   * Convert close prices into Point & Figure columns. Each column contains
   * boxes quantized to boxSize. A new column starts when price reverses
   * by at least reversalAmount boxes.
   */
  processData(): void {
    super.processData();

    const closes = this.data
      .map(d => (d as any).close ?? d.y)
      .filter((v): v is number => v !== null && v !== undefined);

    const boxSize = this.boxSize = this.resolveBoxSize(closes);
    const reversalBoxes = (this.config as any).reversalAmount ?? 3;

    this.columns = [];
    if (closes.length < 2) return;

    /** Prices are counted in whole boxes; the tolerance absorbs 0.3 / 0.1 = 2.9999999999999996. */
    const toBox = (price: number) => Math.floor(price / boxSize + 1e-9);
    const toPrice = (box: number) => correctFloat(box * boxSize);

    let direction: 'X' | 'O' = closes[1] >= closes[0] ? 'X' : 'O';
    /** Lowest box of the column, and the one just above its highest. */
    let low = toBox(closes[0]);
    let high = low + 1;
    let colIndex = 0;

    const finalizeColumn = () => {
      const boxes: number[] = [];
      for (let box = low; box < high; box++) boxes.push(toPrice(box));
      this.columns.push({
        index: colIndex++,
        direction,
        startPrice: toPrice(direction === 'X' ? low : high),
        endPrice: toPrice(direction === 'X' ? high : low),
        boxes,
      });
    };

    for (let i = 1; i < closes.length; i++) {
      const box = toBox(closes[i]);

      if (direction === 'X') {
        if (box >= high) {
          high = box + 1;
        } else if (high - 1 - box >= reversalBoxes) {
          finalizeColumn();
          direction = 'O';
          high -= 1;
          low = box;
        }
      } else {
        if (box < low) {
          low = box;
        } else if (box - low >= reversalBoxes) {
          finalizeColumn();
          direction = 'X';
          low += 1;
          high = box + 1;
        }
      }
    }

    finalizeColumn();
  }

  /**
   * A configured boxSize is used as given, unless it would build more than
   * MAX_BOXES_PER_COLUMN boxes in one column. Without one, prices whose
   * range spans more than MAX_AUTO_BOXES unit boxes, or fewer than a reversal
   * takes, get a nice step of about 1/100 of the range: a unit box would build
   * millions of elements on large prices and never reverse on small ones.
   */
  private resolveBoxSize(closes: number[]): number {
    const configured = Number((this.config as any).boxSize);
    if (closes.length === 0) return configured > 0 ? configured : 1;
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of closes) { if (c < lo) lo = c; if (c > hi) hi = c; }
    const range = hi - lo;
    if (Number.isFinite(configured) && configured > 0 && range / configured <= MAX_BOXES_PER_COLUMN) return configured;
    if (!(range > 0 && Number.isFinite(range)) || (range >= MIN_AUTO_BOXES && range <= MAX_AUTO_BOXES)) return 1;
    return niceStep(range / 100);
  }

  render(): void {
    const { xAxis, yAxis } = this.context;
    const animate = this.context.animate;
    const columns = this.columns;

    if (columns.length === 0) return;

    const boxSize = this.boxSize;
    const upColor = (this.config as any).upColor || '#2f7ed8';
    const downColor = (this.config as any).downColor || this.config.color || '#f45b5b';
    const inactiveOpacity = this.config.states?.inactive?.opacity ?? 0.4;
    const fontSize = Math.max(8, Math.min(16, pointSlotWidth(this.context, columns.map(c => ({ x: c.index })), 1) * 0.6));

    const columnGroups: any[] = [];
    let totalBoxIndex = 0;

    for (let ci = 0; ci < columns.length; ci++) {
      const col = columns[ci];
      const color = col.direction === 'X' ? upColor : downColor;
      const symbol = col.direction === 'X' ? 'X' : 'O';

      const colGroup = this.group.append('g')
        .attr('class', `katucharts-pnf-column katucharts-pnf-${col.direction}`)
        .style('cursor', this.config.cursor || 'pointer');
      columnGroups.push(colGroup);

      for (const boxPrice of col.boxes) {
        const cx = xAxis.getPixelForValue(col.index);
        const cy = yAxis.getPixelForValue(boxPrice + boxSize / 2);

        const text = colGroup.append('text')
          .attr('x', cx)
          .attr('y', cy)
          .attr('text-anchor', 'middle')
          .attr('dominant-baseline', 'central')
          .attr('font-size', `${fontSize}px`)
          .attr('font-weight', 'bold')
          .attr('fill', color)
          .style('pointer-events', 'none')
          .text(symbol);

        if (animate) {
          text.attr('opacity', 0)
            .transition()
            .duration(ENTRY_DURATION).ease(EASE_ENTRY)
            .delay(staggerDelay(totalBoxIndex, 0, ENTRY_STAGGER_PER_ITEM, this.getTotalBoxCount()))
            .attr('opacity', 1);
          totalBoxIndex++;
        }
      }

      if (this.config.enableMouseTracking !== false) {
        const colX = xAxis.getPixelForValue(col.index);
        const colTop = yAxis.getPixelForValue(Math.max(col.startPrice, col.endPrice));
        const colBottom = yAxis.getPixelForValue(Math.min(col.startPrice, col.endPrice));
        const hitWidth = Math.max(fontSize * 1.5, 20);
        const hitHeight = Math.max(Math.abs(colBottom - colTop), 4);

        colGroup.append('rect')
          .attr('x', colX - hitWidth / 2)
          .attr('y', Math.min(colTop, colBottom))
          .attr('width', hitWidth)
          .attr('height', hitHeight)
          .attr('fill', 'transparent')
          .style('cursor', this.config.cursor || 'pointer')
          .on('mouseover', (event: MouseEvent) => {
            colGroup.selectAll('text')
              .interrupt('hover')
              .transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER)
              .attr('font-size', `${fontSize * 1.2}px`);
            columnGroups.forEach((g, j) => {
              if (j !== ci) g.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', inactiveOpacity);
            });
            this.context.events.emit('point:mouseover', {
              point: {
                x: col.index, y: col.endPrice,
                direction: col.direction,
                startPrice: col.startPrice, endPrice: col.endPrice,
                boxCount: col.boxes.length,
              },
              index: ci, series: this, event,
              plotX: colX, plotY: colTop,
            });
          })
          .on('mouseout', (event: MouseEvent) => {
            colGroup.selectAll('text')
              .interrupt('hover')
              .transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER)
              .attr('font-size', `${fontSize}px`);
            columnGroups.forEach(g => g.interrupt('highlight'));
            columnGroups.forEach(g => g.transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER).attr('opacity', 1));
            this.context.events.emit('point:mouseout', {
              point: { x: col.index, y: col.endPrice },
              index: ci, series: this, event,
            });
          })
          .on('click', (event: MouseEvent) => {
            this.firePointClick({ x: col.index, y: col.endPrice, direction: col.direction } as any, ci, event);
          });
      }
    }

    if (animate) {
      const totalBoxes = this.getTotalBoxCount();
      this.emitAfterAnimate(ENTRY_DURATION + staggerSpread(totalBoxes, ENTRY_STAGGER_PER_ITEM));
    }
  }

  private getTotalBoxCount(): number {
    return this.columns.reduce((sum, col) => sum + col.boxes.length, 0);
  }

  /** Columns sit one x unit apart, whatever the x of the prices. */
  getPointRange(): number | undefined {
    return 1;
  }

  getDataExtents() {
    if (this.columns.length === 0) {
      this.processData();
    }
    if (this.columns.length === 0) {
      return { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
    }

    const boxSize = this.boxSize;
    let yMin = Infinity;
    let yMax = -Infinity;

    for (const col of this.columns) {
      for (const boxPrice of col.boxes) {
        if (boxPrice < yMin) yMin = boxPrice;
        if (boxPrice + boxSize > yMax) yMax = boxPrice + boxSize;
      }
    }

    return {
      xMin: 0,
      xMax: this.columns.length - 1,
      yMin,
      yMax,
    };
  }
}
