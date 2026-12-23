/**
 * Clustered heatmap with row and column dendrograms.
 * Extends heatmap concepts with hierarchical clustering visualization
 * using d3-hierarchy cluster layout.
 */

import { scaleSequential } from 'd3-scale';
import { interpolateYlOrRd, interpolateRdBu } from 'd3-scale-chromatic';
import { hierarchy, cluster } from 'd3-hierarchy';
import 'd3-transition';
import { BaseSeries } from '../BaseSeries';
import type { InternalSeriesConfig, PointOptions } from '../../types/options';
import { cellValue } from '../../utils/colorAxis';
import { DEFAULT_CHART_TEXT_SIZE, fitTextToWidth, measureTextWidth, parseFontSizePx } from '../../utils/chartText';
import {
  ENTRY_DURATION,
  HOVER_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../core/animationConstants';
import { arrayMin, arrayMax } from '../../utils/math';

const LABEL_PX = parseFontSizePx(DEFAULT_CHART_TEXT_SIZE);

interface DendrogramNode {
  children?: DendrogramNode[];
  height?: number;
  index?: number;
  name?: string;
}

export class ClusteredHeatmapChart extends BaseSeries {
  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  render(): void {
    const { plotArea } = this.context;
    const animate = this.context.animate;
    const data = this.data;

    const rowDendro: DendrogramNode | undefined = this.config.rowDendrogram ?? (this.config as any).custom?.rowDendrogram;
    const colDendro: DendrogramNode | undefined = this.config.colDendrogram ?? (this.config as any).custom?.colDendrogram;

    const showRowDendro = (this.config.showRowDendrogram !== false) && !!rowDendro;
    const showColDendro = (this.config.showColDendrogram !== false) && !!colDendro;
    const dendroRowWidth = showRowDendro ? (this.config.dendrogramRowWidth ?? 80) : 0;
    const dendroColHeight = showColDendro ? (this.config.dendrogramColHeight ?? 80) : 0;
    const dendroColor = this.config.dendrogramColor ?? '#666';
    const dendroLineWidth = this.config.dendrogramLineWidth ?? 1;

    const { labelWidth, labelHeight } = this.measureLabels();
    const heatmapArea = {
      x: dendroRowWidth,
      y: dendroColHeight,
      width: plotArea.width - dendroRowWidth - labelWidth,
      height: plotArea.height - dendroColHeight - labelHeight,
    };

    const values = data.map(d => cellValue(d))
      .filter((v): v is number => v !== null && v !== undefined);
    const minVal = this.config.min ?? (values.length > 0 ? arrayMin(values, Infinity) : 0);
    const maxVal = this.config.max ?? (values.length > 0 ? arrayMax(values, -Infinity) : 1);
    const nullColor = this.config.nullColor ?? '#e4e4e4';
    const colorInterpolator = this.config.diverging
      ? interpolateRdBu
      : interpolateYlOrRd;

    const colorScale = scaleSequential(colorInterpolator).domain([minVal, maxVal]);

    const xValues = [...new Set(data.map(d => d.x ?? 0))].sort((a, b) => a - b);
    const yValues = [...new Set(data.map(d => d.y ?? 0))].sort((a, b) => a - b);
    const nCols = xValues.length || 1;
    const nRows = yValues.length || 1;
    const cellWidth = heatmapArea.width / nCols;
    const cellHeight = heatmapArea.height / nRows;

    const animOpts = typeof this.config.animation === 'object' ? this.config.animation : {};
    const entryDur = animOpts.duration ?? ENTRY_DURATION;

    this.renderHeatmapCells(data, heatmapArea, xValues, yValues, cellWidth, cellHeight, colorScale, nullColor, !!animate, entryDur);

    if (showRowDendro && rowDendro) {
      this.renderRowDendrogram(rowDendro, dendroRowWidth, heatmapArea, dendroColor, dendroLineWidth, !!animate, entryDur);
    }

    if (showColDendro && colDendro) {
      this.renderColDendrogram(colDendro, dendroColHeight, heatmapArea, dendroColor, dendroLineWidth, !!animate, entryDur);
    }

    this.renderLabels(xValues, yValues, heatmapArea, cellWidth, cellHeight);

    if (animate) {
      this.emitAfterAnimate(entryDur + 200);
    }
  }

  private renderHeatmapCells(
    data: PointOptions[], area: { x: number; y: number; width: number; height: number },
    xValues: number[], yValues: number[],
    cellWidth: number, cellHeight: number,
    colorScale: (v: number) => string, nullColor: string,
    animate: boolean, duration: number
  ): void {
    const xIndex = new Map(xValues.map((v, i) => [v, i]));
    const yIndex = new Map(yValues.map((v, i) => [v, i]));
    const borderWidth = this.config.borderWidth ?? 1;
    const borderColor = this.config.borderColor ?? this.autoBorderColor();
    const borderRadius = this.config.borderRadius ?? 4;

    const cellsGroup = this.group.append('g')
      .attr('class', 'katucharts-cheatmap-cells')
      .attr('transform', `translate(${area.x},${area.y})`);

    for (const d of data) {
      const xi = xIndex.get(d.x ?? 0) ?? 0;
      const yi = yIndex.get(d.y ?? 0) ?? 0;
      const val = cellValue(d) ?? null;
      const fillColor = d.color || (val !== null ? colorScale(val) : nullColor);

      const cell = cellsGroup.append('rect')
        .attr('x', xi * cellWidth + borderWidth / 2)
        .attr('y', yi * cellHeight + borderWidth / 2)
        .attr('width', Math.max(0, cellWidth - borderWidth))
        .attr('height', Math.max(0, cellHeight - borderWidth))
        .attr('fill', fillColor)
        .attr('stroke', borderColor)
        .attr('stroke-width', borderWidth)
        .attr('rx', typeof borderRadius === 'number' ? borderRadius : 4)
        .style('cursor', 'pointer');

      if (animate) {
        cell.attr('opacity', 0)
          .transition().duration(duration).ease(EASE_ENTRY)
          .attr('opacity', 1);
      }

      if (this.config.enableMouseTracking !== false) {
        const idx = data.indexOf(d);
        cell
          .on('mouseover', (event: MouseEvent) => {
            cell.interrupt('hover')
              .transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER)
              .attr('stroke', '#333').attr('stroke-width', 2);
            this.context.events.emit('point:mouseover', {
              point: d, index: idx, series: this, event,
              plotX: area.x + xi * cellWidth + cellWidth / 2,
              plotY: area.y + yi * cellHeight + cellHeight / 2,
            });
          })
          .on('mouseout', (event: MouseEvent) => {
            cell.interrupt('hover')
              .transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER)
              .attr('stroke', borderColor).attr('stroke-width', borderWidth);
            this.context.events.emit('point:mouseout', { point: d, index: idx, series: this, event });
          })
          .on('click', (event: MouseEvent) => {
            this.firePointClick(d, idx, event);
          });
      }
    }
  }

  private renderRowDendrogram(
    root: DendrogramNode, width: number,
    heatmapArea: { x: number; y: number; height: number },
    color: string, lineWidth: number,
    animate: boolean, duration: number
  ): void {
    const h = hierarchy(root);
    const clusterLayout = cluster<DendrogramNode>()
      .size([heatmapArea.height, width - 10]);

    clusterLayout(h);

    const dendroGroup = this.group.append('g')
      .attr('class', 'katucharts-cheatmap-row-dendro')
      .attr('transform', `translate(0,${heatmapArea.y})`);

    const links = dendroGroup.selectAll('.dendro-link')
      .data(h.links())
      .join('path')
      .attr('class', 'dendro-link')
      .attr('d', (d: any) => {
        const s = d.source;
        const t = d.target;
        const sx = 5 + s.y;
        const sy = s.x;
        const tx = 5 + t.y;
        const ty = t.x;
        return `M${tx},${ty}H${sx}V${sy}`;
      })
      .attr('fill', 'none')
      .attr('stroke', color)
      .attr('stroke-width', lineWidth);

    if (animate) {
      links.attr('opacity', 0)
        .transition().duration(duration).ease(EASE_ENTRY)
        .attr('opacity', 1);
    }
  }

  private renderColDendrogram(
    root: DendrogramNode, height: number,
    heatmapArea: { x: number; y: number; width: number },
    color: string, lineWidth: number,
    animate: boolean, duration: number
  ): void {
    const h = hierarchy(root);
    const clusterLayout = cluster<DendrogramNode>()
      .size([heatmapArea.width, height - 10]);

    clusterLayout(h);

    const dendroGroup = this.group.append('g')
      .attr('class', 'katucharts-cheatmap-col-dendro')
      .attr('transform', `translate(${heatmapArea.x},0)`);

    const links = dendroGroup.selectAll('.dendro-link')
      .data(h.links())
      .join('path')
      .attr('class', 'dendro-link')
      .attr('d', (d: any) => {
        const s = d.source;
        const t = d.target;
        const sx = s.x;
        const sy = 5 + s.y;
        const tx = t.x;
        const ty = 5 + t.y;
        return `M${tx},${ty}V${sy}H${sx}`;
      })
      .attr('fill', 'none')
      .attr('stroke', color)
      .attr('stroke-width', lineWidth);

    if (animate) {
      links.attr('opacity', 0)
        .transition().duration(duration).ease(EASE_ENTRY)
        .attr('opacity', 1);
    }
  }

  /** Room for the labels right of and below the cells; long names take at most a third of the plot. */
  private measureLabels(): { labelWidth: number; labelHeight: number } {
    if (this.config.showLabels === false) return { labelWidth: 0, labelHeight: 0 };
    const { plotArea } = this.context;
    const xLabels = (this.config.xLabels as string[] | undefined) ?? [];
    const yLabels = (this.config.yLabels as string[] | undefined) ?? [];
    const widest = yLabels.reduce((w, label) => Math.max(w, measureTextWidth(String(label), LABEL_PX)), 0);
    return {
      labelWidth: yLabels.length > 0 ? Math.min(Math.ceil(widest) + 8, plotArea.width / 3) : 0,
      labelHeight: xLabels.length > 0 ? LABEL_PX + 6 : 0,
    };
  }

  private renderLabels(
    xValues: number[], yValues: number[],
    area: { x: number; y: number; width: number; height: number },
    cellWidth: number, cellHeight: number
  ): void {
    const showLabels = this.config.showLabels !== false;
    if (!showLabels) return;

    const labelsGroup = this.group.append('g').attr('class', 'katucharts-cheatmap-labels');

    const xLabels = this.config.xLabels as string[] | undefined;
    if (xLabels) {
      for (let i = 0; i < Math.min(xLabels.length, xValues.length); i++) {
        labelsGroup.append('text')
          .attr('x', area.x + i * cellWidth + cellWidth / 2)
          .attr('y', area.y + area.height + 12)
          .attr('text-anchor', 'middle')
          .attr('font-size', DEFAULT_CHART_TEXT_SIZE)
          .attr('fill', this.autoLabelColor())
          .text(xLabels[i]);
      }
    }

    const yLabels = this.config.yLabels as string[] | undefined;
    const plotRight = this.context.plotArea.width;
    if (yLabels) {
      for (let i = 0; i < Math.min(yLabels.length, yValues.length); i++) {
        labelsGroup.append('text')
          .attr('x', area.x + area.width + 5)
          .attr('y', area.y + i * cellHeight + cellHeight / 2)
          .attr('text-anchor', 'start')
          .attr('dominant-baseline', 'central')
          .attr('font-size', DEFAULT_CHART_TEXT_SIZE)
          .attr('fill', this.autoLabelColor())
          .text(fitTextToWidth(String(yLabels[i]), plotRight - area.x - area.width - 5, LABEL_PX))
          .append('title').text(yLabels[i]);
      }
    }
  }

  getDataExtents() {
    return { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
  }
}
