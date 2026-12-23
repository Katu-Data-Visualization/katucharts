/**
 * Circular Heatmap following circlize convention:
 * rows distribute in the CIRCULAR direction (angular sectors),
 * columns distribute in the RADIAL direction (concentric sub-rings).
 * Each cell is an arc at (row's angular sector, column's radial band).
 */

import { arc as d3Arc } from 'd3-shape';
import { scaleLinear } from 'd3-scale';
import { select } from 'd3-selection';
import 'd3-transition';
import { BaseSeries } from '../../BaseSeries';
import type { InternalSeriesConfig } from '../../../types/options';
import { getColorInterpolator } from './CircosColorScales';
import type { CircosColorScaleName } from './CircosTypes';
import { DEFAULT_CHART_TEXT_SIZE, measureTextWidth, parseFontSizePx, readableTextColor } from '../../../utils/chartText';
import {
  ENTRY_DURATION,
  ENTRY_STAGGER_PER_ITEM,
  HOVER_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../../core/animationConstants';
import { arrayMin, arrayMax } from '../../../utils/math';
import { resolvePercent } from '../../../utils/geometry';

interface HeatmapRow {
  id: string;
  values: number[];
  color?: string;
}

/** Distance from the ring to the row labels. */
const ROW_LABEL_GAP = 12;

export class CircosHeatmapChart extends BaseSeries {
  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  render(): void {
    const { plotArea } = this.context;
    const animate = this.context.animate;
    const cfg = this.config as any;

    const centerCfg = cfg.center || ['50%', '50%'];
    const cx = resolvePercent(centerCfg[0] ?? '50%', plotArea.width);
    const cy = resolvePercent(centerCfg[1] ?? '50%', plotArea.height);

    const sizePct = cfg.size;
    const maxDim = sizePct
      ? resolvePercent(sizePct, Math.min(plotArea.width, plotArea.height))
      : Math.min(plotArea.width, plotArea.height);
    const labelMargin = Math.max(15, maxDim * 0.05);

    const columns: string[] = cfg.columns || this.data[0]?.custom?.columns || [];
    const rows: HeatmapRow[] = cfg.rows || this.data[0]?.custom?.rows || [];

    if (columns.length === 0 || rows.length === 0) return;

    /** Row labels stand outside the ring, which leaves them room for up to a quarter of the plot. */
    const labelSpace = Math.max(10, Math.min(18, maxDim * 0.03));
    const labelPx = parseFontSizePx(DEFAULT_CHART_TEXT_SIZE);
    const bound = Math.min(plotArea.width, plotArea.height) / 2;
    const widestLabel = Math.min(Math.max(...rows.map(row => measureTextWidth(String(row.id), labelPx))), bound / 2);
    const outerRadius = Math.min(maxDim / 2 - labelMargin, bound - widestLabel - ROW_LABEL_GAP + labelSpace);

    const nCols = columns.length;
    const nRows = rows.length;
    const rowGapDeg: number = cfg.rowGap ?? 2;
    const rowGapRad = (rowGapDeg * Math.PI) / 180;
    const innerRadiusRatio: number = cfg.innerRadius ?? 0.3;
    const innerRadius = outerRadius * innerRadiusRatio;
    const ringAreaOuter = outerRadius - labelSpace;
    const ringAreaInner = innerRadius;

    const colorScaleName: CircosColorScaleName | undefined = cfg.colorScale;
    const interpolator = getColorInterpolator(colorScaleName);

    const allValues = rows.flatMap(r => r.values);
    let domainMin = cfg.min;
    let domainMax = cfg.max;
    if (allValues.length > 0) {
      domainMin ??= arrayMin(allValues, Infinity);
      domainMax ??= arrayMax(allValues, -Infinity);
    } else {
      domainMin ??= 0;
      domainMax ??= 1;
    }
    const valueScale = scaleLinear()
      .domain([domainMin, domainMax])
      .range([0, 1])
      .clamp(true);

    const totalRowGap = rowGapRad * nRows;
    const availableAngle = 2 * Math.PI - totalRowGap;
    const rowAngle = availableAngle / nRows;

    const colHeight = (ringAreaOuter - ringAreaInner) / nCols;

    const animOpts = typeof this.config.animation === 'object' ? this.config.animation : {};
    const entryDur = animOpts.duration ?? ENTRY_DURATION;

    const g = this.group.append('g')
      .attr('transform', `translate(${cx},${cy})`);

    for (let ri = 0; ri < nRows; ri++) {
      const row = rows[ri];
      const rowStartAngle = ri * (rowAngle + rowGapRad);
      const rowEndAngle = rowStartAngle + rowAngle;

      const rowGroup = g.append('g')
        .attr('class', `katucharts-circos-hm-row katucharts-circos-hm-row-${ri}`);

      for (let ci = 0; ci < nCols; ci++) {
        const val = ci < row.values.length ? row.values[ci] : 0;
        const cellInnerR = ringAreaInner + ci * colHeight;
        const cellOuterR = cellInnerR + colHeight - 0.5;

        const t = valueScale(val);
        const fillColor = interpolator(t);

        const arcGen = d3Arc<any>()
          .innerRadius(cellInnerR)
          .outerRadius(cellOuterR)
          .startAngle(rowStartAngle)
          .endAngle(rowEndAngle)
          .cornerRadius(2);

        const cell = rowGroup.append('path')
          .attr('class', 'katucharts-circos-hm-cell')
          .attr('d', arcGen({} as any)!)
          .attr('fill', fillColor)
          .attr('stroke', cfg.cellBorderColor ?? 'none')
          .attr('stroke-width', cfg.cellBorderWidth ?? 0)
          .style('cursor', 'pointer');

        if (animate) {
          const delay = ri * ENTRY_STAGGER_PER_ITEM;
          cell.attr('opacity', 0)
            .transition().duration(entryDur).ease(EASE_ENTRY).delay(delay)
            .attr('opacity', 1);
        }

        if (this.config.enableMouseTracking !== false) {
          this.attachCellEvents(cell, row, ri, ci, columns[ci], val, nCols);
        }
      }
    }

    this.renderRowLabels(g, rows, rowAngle, rowGapRad, ringAreaOuter + ROW_LABEL_GAP);
    const firstRowFills = columns.map((_, ci) => interpolator(valueScale(rows[0].values[ci] ?? 0)));
    this.renderColumnLabels(g, columns, ringAreaInner, colHeight, rowAngle, firstRowFills);

    if (animate) {
      this.emitAfterAnimate(entryDur + 100);
    }
  }

  /**
   * Row labels around the outer edge (circular direction),
   * rotated like chromosome labels in standard circos.
   */
  private renderRowLabels(
    g: any,
    rows: HeatmapRow[],
    rowAngle: number,
    rowGapRad: number,
    labelR: number,
  ): void {
    for (let ri = 0; ri < rows.length; ri++) {
      const midAngle = ri * (rowAngle + rowGapRad) + rowAngle / 2;
      const angleDeg = midAngle * 180 / Math.PI - 90;
      const flip = angleDeg > 90 && angleDeg < 270;
      const a = midAngle - Math.PI / 2;
      const lx = labelR * Math.cos(a);
      const ly = labelR * Math.sin(a);

      g.append('text')
        .attr('class', 'katucharts-circos-hm-row-label')
        .attr('transform', `translate(${lx},${ly}) rotate(${flip ? angleDeg + 180 : angleDeg})`)
        .attr('text-anchor', flip ? 'end' : 'start')
        .attr('dominant-baseline', 'central')
        .attr('font-size', DEFAULT_CHART_TEXT_SIZE)
        .attr('fill', this.autoLabelColor())
        .style('pointer-events', 'none')
        .text(rows[ri].id);
    }
  }

  /**
   * Column labels as small text at the innermost ring edge,
   * positioned radially to indicate which radial band = which column. They sit
   * on the first row's cells, so each takes its color from the cell under it.
   */
  private renderColumnLabels(
    g: any,
    columns: string[],
    innerR: number,
    colHeight: number,
    rowAngle: number,
    fills: string[],
  ): void {
    const refAngle = -Math.PI / 2;
    const fontPx = Math.min(parseFloat(DEFAULT_CHART_TEXT_SIZE), colHeight * 0.7);
    for (let ci = 0; ci < columns.length; ci++) {
      const midR = innerR + ci * colHeight + colHeight / 2;
      const lx = midR * Math.cos(refAngle) + 4;
      const ly = midR * Math.sin(refAngle);

      const color = readableTextColor(fills[ci]);
      const label = g.append('text')
        .attr('class', 'katucharts-circos-hm-col-label')
        .attr('x', lx)
        .attr('y', ly)
        .attr('text-anchor', 'start')
        .attr('dominant-baseline', 'central')
        .attr('font-size', `${fontPx}px`)
        .attr('fill', color)
        .style('pointer-events', 'none')
        .text(columns[ci]);

      /** A name wider than its cell runs over neighbours of any color, so it carries its own outline. */
      const cellWidth = rowAngle >= Math.PI / 2 ? midR : midR * Math.sin(rowAngle);
      if (4 + measureTextWidth(columns[ci], fontPx) > cellWidth) {
        label.attr('stroke', readableTextColor(color))
          .attr('stroke-width', 2)
          .attr('stroke-linejoin', 'round')
          .attr('paint-order', 'stroke');
      }
    }
  }

  private attachCellEvents(
    element: any,
    row: HeatmapRow,
    rowIdx: number,
    colIdx: number,
    colName: string,
    value: number,
    nCols: number,
  ): void {
    const cellIndex = rowIdx * nCols + colIdx;
    element
      .on('mouseover', (event: MouseEvent) => {
        const target = select(event.currentTarget as SVGPathElement);
        target.interrupt('hover')
          .transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER)
          .attr('opacity', 0.8);
        target.style('filter', 'drop-shadow(0 0 3px rgba(0,0,0,0.3))');
        this.context.events.emit('point:mouseover', {
          point: { name: colName, row: row.id, y: value, rowIndex: rowIdx, colIndex: colIdx },
          index: cellIndex,
          series: this, event,
          ...this.pointerPosition(event),
        });
      })
      .on('mouseout', (event: MouseEvent) => {
        const target = select(event.currentTarget as SVGPathElement);
        target.interrupt('hover')
          .transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER)
          .attr('opacity', 1);
        target.style('filter', '');
        this.context.events.emit('point:mouseout', {
          point: { name: colName, row: row.id, y: value, rowIndex: rowIdx, colIndex: colIdx },
          index: cellIndex,
          series: this, event,
        });
      })
      .on('click', (event: MouseEvent) => {
        this.firePointClick(
          { name: colName, row: row.id, y: value, rowIndex: rowIdx, colIndex: colIdx } as any,
          cellIndex,
          event,
        );
      });
  }

  getDataExtents() {
    return { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
  }
}
