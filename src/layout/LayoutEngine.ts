/**
 * Computes the plot area by measuring title, subtitle, axes, and legend space.
 */

import type { InternalConfig, InternalSeriesConfig, PlotArea } from '../types/options';
import { AXIS_FONT_FAMILY, DEFAULT_CHART_TEXT_SIZE, ROTATED_AXIS_LABEL_MAX_EXTENT, parseFontSizePx, measureTextWidth, titleTextWidth, wrappedLineCount } from '../utils/chartText';
import { NO_AXES_TYPES } from '../core/chartTypes';
import { Legend, LEGEND_MAX_GRID_ROWS } from '../components/Legend';
import { formatLinearTick, idealTickCount, niceTicks } from '../axis/Axis';
import { multiplesOf } from '../utils/math';
import { stripHtmlTags } from '../utils/format';
import {
  HEATMAP_COLOR_AXIS_HEIGHT, MAP_COLOR_AXIS_BAND, heatmapColorAxisWidth, isHeatmapColorAxisShown, mapColorAxisSpace,
} from '../utils/colorAxis';
import { FOREST_LABEL_GAP, forestLabelWidths } from '../utils/forestPlotLabels';

/** Distance below the plot at which a heatmap color axis is drawn when the user sized the bottom margin. */
const DEFAULT_COLOR_AXIS_OFFSET = 60;

/** d3-axis draws tick labels this far from the axis line (tick size + padding). */
const TICK_LABEL_OFFSET = 9;

/** Room, from the chart edge to the plot, for the vertical axes of each side. */
export interface SideSpace {
  left: number;
  right: number;
}

/** Widest category label drawn beside the plot, so one long name can't swallow the chart. */
export function categoryLabelCap(chartWidth: number): number {
  return Math.max(120, chartWidth * 0.33);
}

export interface LayoutResult {
  plotArea: PlotArea;
  chartWidth: number;
  /** Room reserved for the vertical axes; a side whose margin the user set is fixed. */
  sideSpace: SideSpace & { leftFixed: boolean; rightFixed: boolean };
  /** Distance from the plot edge of each horizontal axis, in configuration order. */
  bandOffsets: number[];
  titleArea: { x: number; y: number; width: number; height: number };
  subtitleArea: { x: number; y: number; width: number; height: number };
  /** `maxHeight` is the room a legend has before it needs paging. */
  legendArea: { x: number; y: number; width: number; height: number; maxHeight?: number };
  captionArea: { x: number; y: number; width: number; height: number };
  /** Distance from the plot bottom to a horizontal heatmap color axis. */
  colorAxisOffset: number;
  /** Width of the study names a forest plot draws left of the plot, including their gap. */
  sideLabelWidth: number;
}

/** The slices or items a series lists in the legend one by one, as its `getMultiLegendItems` does; null for one entry. */
function listedPoints(series: InternalSeriesConfig): string[] | null {
  const type = series._internalType;
  if (type !== 'pie' && type !== 'donut') return null;
  const points: any[] = series._processedData?.length ? series._processedData : Array.isArray(series.data) ? series.data : [];
  return points
    .map(p => (Array.isArray(p) ? { name: p[0], y: p[1] } : typeof p === 'object' && p !== null ? p : { y: p }))
    .filter(p => p.y > 0)
    .map(p => String(p.name ?? p.y));
}

export class LayoutEngine {
  /** The width on screen, for a chart whose plot scrolls sideways: its texts must fit in there. */
  visibleWidth?: number;

  compute(config: InternalConfig, chartWidth: number, chartHeight: number, sideSpace?: SideSpace): LayoutResult {
    const spacing = this.getSpacing(config);
    let top = spacing.top;
    let bottom = spacing.bottom;
    const left = spacing.left;
    const right = spacing.right;

    const textWidth = Math.min(chartWidth, this.visibleWidth ?? chartWidth);
    const titleStyle = config.title?.style?.fontSize ? config.title.style : { ...config.title?.style, fontSize: '18px' };
    const titleTextHeight = config.title?.text
      ? this.estimateWrappedTextHeight(config.title.text, titleStyle, titleTextWidth(config, config.title, textWidth), 'bold')
      : 0;
    const titleMargin = config.title?.margin ?? 8;
    const subtitleTextHeight = config.subtitle?.text
      ? this.estimateWrappedTextHeight(config.subtitle.text, config.subtitle.style, titleTextWidth(config, config.subtitle, textWidth))
      : 0;

    if (titleTextHeight > 0) {
      top = spacing.top + titleTextHeight + (subtitleTextHeight > 0 ? 3 : titleMargin);
    }
    if (subtitleTextHeight > 0) {
      top += subtitleTextHeight + titleMargin;
    }

    const hasHeatmap = config.series.some(s => s._internalType === 'heatmap');
    const legendAlign = config.legend?.align || 'center';
    /**
     * A vertical legend pinned to the left/right edge is reserved as a side
     * strip (carving horizontal space) instead of the default top/bottom band.
     */
    const isSideLegend = !hasHeatmap
      && config.legend?.enabled !== false
      && config.legend?.layout === 'vertical'
      && (legendAlign === 'left' || legendAlign === 'right');

    /**
     * For heatmaps, the color axis serves as the legend and is rendered within the plot group.
     */
    let legendHeight = (hasHeatmap || isSideLegend) ? 0 : this.estimateLegendHeight(config, chartWidth);
    /** A legend that lists many slices takes at most half the chart; the rest is reached with its arrows. */
    let legendMaxHeight: number | undefined;
    const legendLimit = Math.floor(chartHeight / 2);
    if (legendHeight > legendLimit && config.legend?.maxHeight === undefined
      && config.series.some(s => s.showInLegend !== false && listedPoints(s))) {
      legendHeight = legendLimit;
      legendMaxHeight = legendLimit - (config.legend?.margin ?? 8);
    }
    const legendPosition = config.legend?.verticalAlign || 'bottom';
    if (!isSideLegend && legendPosition === 'bottom') {
      bottom = Math.max(bottom, spacing.bottom) + legendHeight;
    } else if (!isSideLegend && legendPosition === 'top') {
      top += legendHeight;
    }
    const sideLegendWidth = isSideLegend ? this.estimateLegendWidth(config) : 0;
    const leftLegendWidth = isSideLegend && legendAlign === 'left' ? sideLegendWidth : 0;
    const rightLegendWidth = isSideLegend && legendAlign === 'right' ? sideLegendWidth : 0;

    /**
     * Reserve room below the plot (and x-axis) for the stock navigator.
     */
    if ((config as any).navigator?.enabled) {
      const nav = (config as any).navigator;
      bottom += (nav.height ?? 40) + (nav.margin ?? 20);
    }

    /**
     * Reserve a band at the very bottom for the caption ("source" note),
     * measured with HTML tags stripped so markup doesn't inflate the estimate.
     */
    const captionPlain = config.caption?.text ? stripHtmlTags(config.caption.text) : '';
    const captionTextHeight = captionPlain
      ? this.estimateWrappedTextHeight(captionPlain, config.caption?.style, textWidth - 24)
      : 0;
    if (captionTextHeight > 0) {
      bottom += captionTextHeight + 8;
    }

    const isNonCartesian = this.isNonCartesian(config);
    const inv = !!config.chart.inverted;

    const layoutConfig = inv
      ? { ...config, xAxis: config.yAxis, yAxis: config.xAxis } as InternalConfig
      : config;
    let yAxisLeftWidth = isNonCartesian ? 0 : this.estimateAxisWidth(layoutConfig, true, chartWidth);
    let yAxisRightWidth = isNonCartesian ? 0 : this.estimateAxisWidth(layoutConfig, false, chartWidth);
    if (!isNonCartesian) {
      const roughPlotHeight = chartHeight - top - bottom - 40;
      yAxisLeftWidth = Math.max(yAxisLeftWidth, this.fixedRangeLabelSpace(layoutConfig, true, roughPlotHeight) - left);
      yAxisRightWidth = Math.max(yAxisRightWidth, this.fixedRangeLabelSpace(layoutConfig, false, roughPlotHeight) - right);
    }

    const forest = inv ? null : forestLabelWidths(config, chartWidth);
    const sideLabelWidth = forest && forest.names > 0 ? forest.names + FOREST_LABEL_GAP : 0;
    if (forest && sideLabelWidth > 0) {
      const leftAxes = config.yAxis.filter(a => !a.opposite && a.visible !== false);
      if (leftAxes.some(a => a.labels?.enabled !== false)) {
        yAxisLeftWidth += sideLabelWidth;
      } else {
        const titleSpace = leftAxes.some(a => a.title?.text) ? 20 : 0;
        yAxisLeftWidth = Math.max(yAxisLeftWidth, sideLabelWidth + titleSpace + 4 - left);
      }
    }
    if (forest && forest.estimates > 0) {
      yAxisRightWidth = Math.max(yAxisRightWidth, forest.estimates + FOREST_LABEL_GAP + 4 - right);
    }
    if (sideSpace && !isNonCartesian) {
      yAxisLeftWidth = Math.max(yAxisLeftWidth, sideSpace.left - left);
      yAxisRightWidth = Math.max(yAxisRightWidth, sideSpace.right - right);
    }
    /**
     * The horizontal space the category axis actually spans (chart minus side
     * margins and any value axes). Passing it lets the label-band estimate size
     * each category slot the way the renderer does, instead of a flat fraction.
     */
    const xAxisPlotWidth = Math.max(0, chartWidth - left - right - yAxisLeftWidth - yAxisRightWidth - leftLegendWidth - rightLegendWidth);
    const bandOffsets: number[] = [];
    const xAxisBottomHeight = isNonCartesian ? 0 : this.estimateAxisHeight(layoutConfig, chartWidth, false, xAxisPlotWidth, bandOffsets);
    /**
     * An `opposite` horizontal axis renders above the plot (between the
     * subtitle and the plot top), so its label band is carved out of `top`
     * instead of the bottom.
     */
    const xAxisTopHeight = isNonCartesian ? 0 : this.estimateAxisHeight(layoutConfig, chartWidth, true, undefined, bandOffsets);
    top += xAxisTopHeight;

    let colorAxisRightWidth = 0;
    let colorAxisOffset = DEFAULT_COLOR_AXIS_OFFSET;
    const heatmap = config.series.find(s => s._internalType === 'heatmap'
      && isHeatmapColorAxisShown(config.legend, (s as any).colorAxis));
    if (heatmap && config.legend?.layout === 'vertical') {
      colorAxisRightWidth = Math.max(55, heatmapColorAxisWidth((heatmap as any).colorAxis, heatmap._processedData || []));
      /** A right margin the page set is the room it left for the scale, not room to add to. */
      if (config.chart.margin !== undefined || config.chart.marginRight !== undefined) {
        colorAxisRightWidth = Math.max(0, colorAxisRightWidth - right);
      }
    } else if (heatmap) {
      const { margin, marginBottom, spacingBottom } = config.chart;
      if (margin !== undefined || marginBottom !== undefined || spacingBottom !== undefined) {
        const room = bottom + (marginBottom !== undefined ? 0 : xAxisBottomHeight);
        colorAxisOffset = Math.max(20, Math.min(DEFAULT_COLOR_AXIS_OFFSET, room - HEATMAP_COLOR_AXIS_HEIGHT));
      } else {
        colorAxisOffset = xAxisBottomHeight + 10;
        bottom += 10 + HEATMAP_COLOR_AXIS_HEIGHT;
      }
    }

    const mapAxis = mapColorAxisSpace(config);
    let mapAxisBand = 0;
    if (mapAxis) {
      colorAxisRightWidth = Math.max(colorAxisRightWidth, mapAxis.width - right);
      if (mapAxis.horizontal) {
        mapAxisBand = MAP_COLOR_AXIS_BAND;
        const bottomLegend = !isSideLegend && legendPosition === 'bottom' ? legendHeight : 0;
        bottom = Math.max(bottom, bottomLegend + mapAxisBand);
      }
    }

    /**
     * Percent stacking pins the value axis to exactly 0–100, so every column
     * fills to the plot top and its top-of-stack data label is drawn just above
     * the bar — i.e. above the plot, where it collides with the title/subtitle.
     * Reserve a band for that label so the plot shifts down and it lands clear.
     * Other cases don't need this: side-placed labels (inverted/horizontal bars)
     * never reach the top, and non-percent stacks keep axis headroom that already
     * absorbs the label.
     */
    const topPercentLabelSeries = inv ? undefined : config.series.find(s => {
      const dl = (s as any).dataLabels;
      return s._internalType === 'column'
        && (s as any).stacking === 'percent'
        && dl?.enabled === true
        && dl?.inside !== true;
    });
    if (topPercentLabelSeries) {
      const outsideLabelOffset = 10;
      const labelFontPx = parseFontSizePx(
        ((topPercentLabelSeries as any).dataLabels?.style?.fontSize as string) || DEFAULT_CHART_TEXT_SIZE
      );
      top += outsideLabelOffset + labelFontPx;
    }

    const plotX = left + yAxisLeftWidth + leftLegendWidth;
    const plotY = top;
    const plotWidth = Math.max(0, chartWidth - left - right - yAxisLeftWidth - yAxisRightWidth - colorAxisRightWidth - leftLegendWidth - rightLegendWidth);
    const hasExplicitMarginBottom = config.chart?.marginBottom !== undefined;
    const plotHeight = Math.max(0, chartHeight - top - bottom - (hasExplicitMarginBottom ? 0 : xAxisBottomHeight));

    const { margin, marginLeft, marginRight } = config.chart;
    return {
      plotArea: { x: plotX, y: plotY, width: plotWidth, height: plotHeight },
      chartWidth,
      sideSpace: {
        left: left + yAxisLeftWidth,
        right: right + yAxisRightWidth,
        leftFixed: margin !== undefined || marginLeft !== undefined,
        rightFixed: margin !== undefined || marginRight !== undefined,
      },
      bandOffsets,
      titleArea: {
        x: spacing.left,
        y: spacing.top,
        width: textWidth - spacing.left - spacing.right,
        height: titleTextHeight + titleMargin,
      },
      /**
       * The subtitle sits directly under the title (same 3px gap the `top`
       * reservation uses); `titleMargin` is the gap between the whole
       * title+subtitle block and the plot, not between the two lines of text.
       */
      subtitleArea: {
        x: spacing.left,
        y: spacing.top + (titleTextHeight > 0 ? titleTextHeight + 3 : 0),
        width: textWidth - spacing.left - spacing.right,
        height: subtitleTextHeight,
      },
      legendArea: isSideLegend
        ? {
            x: legendAlign === 'right' ? chartWidth - right - rightLegendWidth : left,
            y: plotY,
            width: sideLegendWidth,
            height: plotHeight,
            maxHeight: Math.max(0, chartHeight - bottom - plotY),
          }
        : {
            x: 0,
            y: legendPosition === 'top' ? top - xAxisTopHeight - legendHeight : chartHeight - bottom + mapAxisBand,
            width: chartWidth,
            height: legendHeight,
            maxHeight: legendMaxHeight,
          },
      captionArea: {
        x: spacing.left,
        y: chartHeight - spacing.bottom - captionTextHeight,
        width: textWidth - spacing.left - spacing.right,
        height: captionTextHeight,
      },
      colorAxisOffset,
      sideLabelWidth,
    };
  }

  private isNonCartesian(config: InternalConfig): boolean {
    return config.series.length > 0 &&
      config.series.every(s => NO_AXES_TYPES.has(s._internalType));
  }

  private getSpacing(config: InternalConfig) {
    const chart = config.chart;
    if (chart.margin !== undefined) {
      const m = chart.margin;
      if (typeof m === 'number') {
        return { top: m, right: m, bottom: m, left: m };
      }
      if (Array.isArray(m)) {
        return {
          top: m[0] ?? 10,
          right: m[1] ?? 10,
          bottom: m[2] ?? 15,
          left: m[3] ?? 10,
        };
      }
    }
    const s = chart.spacing || [10, 10, 15, 10];
    const hasExportButton = config.exporting?.enabled !== false;
    /**
     * Axis-less circular charts (pie, sunburst, chord/dependencywheel, circos…)
     * center their ring inside the plot area, so reserving extra width only on
     * the right for the export button would shift them visibly off-centre on
     * narrow viewports. Keep their horizontal margins symmetric — the export
     * button floats in the empty top-right corner regardless.
     */
    const defaultRight = hasExportButton && !this.isNonCartesian(config) ? 40 : (s[1] ?? 10);
    return {
      top: chart.marginTop ?? chart.spacingTop ?? s[0],
      right: chart.marginRight ?? chart.spacingRight ?? defaultRight,
      bottom: chart.marginBottom ?? chart.spacingBottom ?? s[2],
      left: chart.marginLeft ?? chart.spacingLeft ?? s[3],
    };
  }

  private estimateTextHeight(style?: Record<string, any>): number {
    const fontSize = parseFontSizePx(style?.fontSize);
    return fontSize * 1.4;
  }

  private estimateWrappedTextHeight(text: string, style?: Record<string, any>, availableWidth?: number, defaultWeight = 'normal'): number {
    const fontSize = parseFontSizePx(style?.fontSize);
    const lineHeight = fontSize * 1.4;
    if (!availableWidth || availableWidth <= 0) return lineHeight;
    const avgCharWidth = fontSize * 0.55;
    const charsPerLine = Math.floor(availableWidth / avgCharWidth);
    if (charsPerLine <= 0) return lineHeight;
    const lines = Math.ceil(text.length / charsPerLine);
    return lineHeight * Math.max(lines, 1, wrappedLineCount(text, availableWidth, fontSize, String(style?.fontWeight ?? defaultWeight)));
  }

  private computeAutoFontSize(_itemCount: number, baseFontSize: string): string {
    return baseFontSize || '12px';
  }

  private estimateLegendHeight(config: InternalConfig, chartWidth: number): number {
    const base = this.estimateSeriesLegendHeight(config, chartWidth);
    if (config.legend?.enabled && config.legend.bubbleLegend?.enabled) {
      const bubble = config.series.find(s => s._internalType === 'bubble');
      if (bubble) {
        const margin = config.legend.margin ?? 8;
        const maxR = config.legend.bubbleLegend.maxSize
          ?? (typeof bubble.maxSize === 'number' ? bubble.maxSize : 30);
        const bubbleCluster = maxR * 2 + 16 + margin;
        /**
         * The 'separate' layout stacks the size cluster *beneath* the series
         * row, so reserve room for both; otherwise they sit side by side.
         */
        const isSeparate = (config.legend.layout || 'horizontal') === 'horizontal'
          && config.legend.bubbleLegend.layout === 'separate';
        return isSeparate ? base + bubbleCluster : Math.max(base, bubbleCluster);
      }
    }
    return base;
  }

  /**
   * Horizontal space reserved for a vertical legend pinned to the left/right
   * edge — the widest of the series labels and (when present) the bubble-legend
   * size-reference cluster.
   */
  private estimateLegendWidth(config: InternalConfig): number {
    const legend = config.legend;
    if (!legend) return 0;
    const visibleSeries = config.series.filter(s => s.showInLegend !== false);
    const itemStyle = legend.itemStyle || {};
    const fontPx = parseFontSizePx(itemStyle.fontSize as string || DEFAULT_CHART_TEXT_SIZE);
    const symbolWidth = legend.symbolWidth ?? 12;
    const symbolPadding = legend.symbolPadding ?? 5;
    const padding = legend.padding ?? 8;

    let maxLabel = 0;
    visibleSeries.forEach((s, i) => {
      /**
       * Pie legends list one item per slice, so the reserved width must fit the
       * widest slice name rather than the series name.
       */
      const labels = listedPoints(s) ?? [s.name || `Series ${i + 1}`];
      for (const label of labels) {
        const w = measureTextWidth(label, fontPx);
        if (w > maxLabel) maxLabel = w;
      }
    });
    let width = symbolWidth + symbolPadding + maxLabel;

    if (legend.bubbleLegend?.enabled) {
      const bubble = config.series.find(s => s._internalType === 'bubble');
      if (bubble) {
        const maxR = legend.bubbleLegend.maxSize
          ?? (typeof bubble.maxSize === 'number' ? bubble.maxSize : 30);
        const connectorDistance = legend.bubbleLegend.connectorDistance ?? 16;
        /**
         * Width required for bubble legend: diameter (2*maxR) + connector + label padding.
         */
        width = Math.max(width, maxR * 2 + connectorDistance + 30);
      }
    }

    const margin = legend.margin ?? 12;
    return width + padding * 2 + margin;
  }

  private estimateSeriesLegendHeight(config: InternalConfig, chartWidth: number): number {
    if (!config.legend?.enabled) return 0;
    const visibleSeries = config.series.filter(s => s.showInLegend !== false);
    const labels = visibleSeries.flatMap((s, i) => listedPoints(s) ?? [s.name || `Series ${i + 1}`]);
    const numSeries = labels.length;
    if (numSeries === 0) return 0;

    const margin = config.legend.margin ?? 8;
    const layout = config.legend.layout || 'horizontal';
    const itemStyle = config.legend.itemStyle || {};
    const baseFontSize = itemStyle.fontSize as string || DEFAULT_CHART_TEXT_SIZE;
    const effectiveFontSize = this.computeAutoFontSize(numSeries, baseFontSize);
    const lineHeight = config.legend.lineHeight ?? 16;
    const itemMarginBottom = config.legend.itemMarginBottom ?? 2;
    const itemMarginTop = config.legend.itemMarginTop ?? 0;
    const rowStep = lineHeight + itemMarginBottom + itemMarginTop;

    if (layout === 'horizontal') {
      const padding = config.legend.padding ?? 4;
      const symbolWidth = config.legend.symbolWidth ?? 10;
      const symbolPadding = config.legend.symbolPadding ?? 5;
      const itemDistance = config.legend.itemDistance ?? 20;
      const spacing = this.getSpacing(config);
      const availWidth = config.legend.width || (chartWidth - spacing.left - spacing.right - padding * 2);
      const fontPx = parseFontSizePx(effectiveFontSize);

      let naturalFlowWidth = 0;
      for (let i = 0; i < labels.length; i++) {
        const textWidth = config.legend.itemWidth || measureTextWidth(labels[i], fontPx);
        const itemWidth = symbolWidth + symbolPadding + textWidth;
        naturalFlowWidth += itemWidth + (i < labels.length - 1 ? itemDistance : 0);
      }
      const useGrid = numSeries > 8 && naturalFlowWidth > availWidth;

      if (useGrid) {
        const { columns } = Legend.computeGridLayout(numSeries, labels, availWidth, {
          symbolWidth, symbolPadding, fontSize: effectiveFontSize,
          itemDistance, padding, itemWidth: config.legend.itemWidth,
          fontWeight: itemStyle.fontWeight as string,
        });

        /**
         * Reserve only the visible page of rows, matching the legend's own
         * pagination cap. Extra series then scroll behind the nav arrows instead
         * of the reserved legend height growing without bound and collapsing the
         * plot area on charts with many series.
         */
        const rows = Math.min(Math.ceil(numSeries / columns), LEGEND_MAX_GRID_ROWS);
        const height = rows * rowStep + padding * 2;
        const maxHeight = config.legend.maxHeight;
        return (maxHeight ? Math.min(height, maxHeight) : height) + margin;
      }

      let offsetX = padding;
      let rows = 1;
      for (let i = 0; i < numSeries; i++) {
        const textWidth = config.legend.itemWidth || measureTextWidth(labels[i], fontPx);
        const itemWidth = symbolWidth + symbolPadding + textWidth;

        if (i > 0 && offsetX + itemWidth > availWidth) {
          rows++;
          offsetX = padding;
        }
        offsetX += itemWidth + itemDistance;
      }

      const height = rows * rowStep + padding * 2;
      const maxHeight = config.legend.maxHeight;
      return (maxHeight ? Math.min(height, maxHeight) : height) + margin;
    }

    return numSeries * rowStep + (config.legend.padding ?? 8) * 2 + margin;
  }

  private estimateAxisWidth(config: InternalConfig, isLeft: boolean, chartWidth?: number): number {
    const axes = config.yAxis.filter(a => isLeft ? !a.opposite : a.opposite);
    if (axes.length === 0) return 0;

    let width = 0;
    for (const axis of axes) {
      if (axis.visible === false) continue;
      const hasLabels = axis.labels?.enabled !== false;
      const hasTitle = axis.title?.text;
      const labelWidth = hasLabels ? this.estimateLabelWidth(axis, chartWidth) : 0;
      width += labelWidth + (hasTitle ? 30 : 0) + (axis.offset || 0);
    }
    return width || 30;
  }

  private estimateLabelWidth(axis: InternalConfig['yAxis'][0], chartWidth?: number): number {
    if (axis.categories && axis.categories.length > 0) {
      const fontSize = parseFontSizePx(axis.labels?.style?.fontSize as string || DEFAULT_CHART_TEXT_SIZE);
      const fontWeight = (axis.labels?.style?.fontWeight as string) || 'normal';
      const fontFamily = (axis.labels?.style?.fontFamily as string) || AXIS_FONT_FAMILY;
      let maxWidth = 0;
      for (const cat of axis.categories) {
        const w = measureTextWidth(cat, fontSize, fontWeight, fontFamily);
        if (w > maxWidth) maxWidth = w;
      }
      /**
       * Reserve just past the measured longest label (a small margin absorbs
       * sub-pixel/bold variance). Measurement now uses the page's real font, so a
       * tight reserve no longer risks clipping — and the labels sit flush against
       * the edge instead of leaving a wide empty gap. Capped at ~33% of the chart
       * width so one very long label can't swallow the canvas; the axis renderer
       * truncates anything past the cap (full text on hover).
       */
      const cap = chartWidth ? categoryLabelCap(chartWidth) : 460;
      return Math.max(25, Math.min(maxWidth * 1.05 + 8, cap));
    }
    const min = axis.min ?? null;
    const max = axis.max ?? null;
    if (min != null && max != null) {
      const maxAbsStr = String(Math.round(Math.max(Math.abs(min), Math.abs(max))));
      const charCount = maxAbsStr.length + (min < 0 ? 1 : 0);
      return Math.max(20, charCount * 7 + 10);
    }
    return 25;
  }

  /**
   * Distance from the plot to the outer end of the tick labels of an axis whose
   * range is fixed by the user. The ticks are known before layout in that case,
   * so the labels are measured: "0.25" is much wider than the "1" its maximum
   * suggests. Zero when the labels cannot be predicted.
   */
  private fixedRangeLabelSpace(config: InternalConfig, isLeft: boolean, plotHeight: number): number {
    let space = 0;
    for (const axis of config.yAxis) {
      if (!!axis.opposite === isLeft || axis.visible === false || axis.labels?.enabled === false) continue;
      if (axis.categories?.length || (axis.type && axis.type !== 'linear') || axis.labels?.formatter || axis.labels?.format) continue;
      if (axis.min == null || axis.max == null || !(axis.max > axis.min)) continue;
      const ticks = axis.tickPositions
        ?? (axis.tickInterval
          ? multiplesOf(axis.tickInterval, axis.min, axis.max)
          : niceTicks(axis.min, axis.max, idealTickCount(Math.max(0, plotHeight), axis.tickPixelInterval), axis.allowDecimals !== false));
      if (ticks.length === 0) continue;
      const fontPx = parseFontSizePx(axis.labels?.style?.fontSize as string || DEFAULT_CHART_TEXT_SIZE);
      const weight = String(axis.labels?.style?.fontWeight ?? 'normal');
      const fontFamily = (axis.labels?.style?.fontFamily as string) || AXIS_FONT_FAMILY;
      const widest = Math.max(...ticks.map(t => measureTextWidth(formatLinearTick(t, ticks), fontPx, weight, fontFamily)));
      const labels = widest + TICK_LABEL_OFFSET;
      const title = axis.title?.text ? Math.max(45, labels + 10) + 12 : 0;
      space = Math.max(space, labels + 2, title);
    }
    return Math.ceil(space);
  }

  private estimateAxisHeight(config: InternalConfig, chartWidth = 600, opposite = false, plotWidthHint?: number, bandOffsets: number[] = []): number {
    const axes = config.xAxis.filter(a => !!a.opposite === opposite);
    if (axes.length === 0) return 0;

    /** A Manhattan plot writes chromosome names where the axis it disables had its labels. */
    const namesChromosomes = !opposite && config.series.some(s => s._internalType === 'manhattan' && s.showChromosomeLabels !== false);

    let height = 0;
    for (const axis of axes) {
      if (axis.visible === false) continue;
      const offset = axis.offset ?? height;
      bandOffsets[config.xAxis.indexOf(axis)] = offset;
      const hasLabels = axis.labels?.enabled !== false || namesChromosomes;
      const hasTitle = axis.title?.text;
      const hasExplicitRotation = !!(axis.labels?.rotation);
      const fontSize = parseFontSizePx(axis.labels?.style?.fontSize as string || DEFAULT_CHART_TEXT_SIZE);
      const fontWeight = String(axis.labels?.style?.fontWeight ?? 'normal');
      const fontFamily = (axis.labels?.style?.fontFamily as string) || AXIS_FONT_FAMILY;
      const cats = axis.categories;

      /**
       * Widest category label in pixels, measured with the same canvas metric the
       * renderer uses. Reserving from an accurate width — rather than a coarse
       * char count — keeps the rotate/keep-horizontal prediction in step with the
       * axis renderer's own overlap test.
       */
      const maxLabelPx = (cats && cats.length > 0)
        ? cats.reduce((m, c) => Math.max(m, measureTextWidth(String(c), fontSize, fontWeight, fontFamily)), 0)
        : 0;

      let labelHeight = 30;
      if (hasLabels) {
        if (hasExplicitRotation && cats && cats.length > 0) {
          const angleRad = Math.abs(axis.labels!.rotation!) * (Math.PI / 180);
          const rotatedHeight = Math.min(maxLabelPx * Math.sin(angleRad), ROTATED_AXIS_LABEL_MAX_EXTENT);
          labelHeight = Math.max(30, rotatedHeight);
        } else if (hasExplicitRotation) {
          labelHeight = 45;
        } else if (cats && cats.length > 0) {
          /**
           * Category labels render horizontally when they fit. Auto-rotation only
           * kicks in when a label is wider than its slot (mirroring the renderer's
           * overlap check), so the rotated band is reserved solely in that case
           * and a single text line otherwise. Reserving the rotated height on a
           * mere char-count guess left a large empty strip below charts whose
           * labels ended up horizontal.
           */
          const autoRotates = Array.isArray(axis.labels?.autoRotation) && axis.labels!.autoRotation!.length > 0;
          const perCategoryWidth = (plotWidthHint ?? chartWidth * 0.85) / cats.length;
          const willOverlap = maxLabelPx + 4 > perCategoryWidth;
          if (autoRotates && willOverlap) {
            const angleRad = Math.abs((axis.labels!.autoRotation as number[])[0] || 45) * (Math.PI / 180);
            labelHeight = Math.max(30, Math.min(maxLabelPx * Math.sin(angleRad), ROTATED_AXIS_LABEL_MAX_EXTENT));
          } else {
            labelHeight = Math.max(fontSize + 8, 20);
          }
        }
      } else {
        labelHeight = 0;
      }

      const tickSpace = hasLabels ? (axis.tickLength || 10) : 5;
      height = Math.max(height, offset + labelHeight + (hasTitle ? 25 : 0) + tickSpace);
    }
    /**
     * The bottom band keeps its historical floor; the opposite (top) band must
     * report an honest 0 so charts without visible opposite labels don't gain
     * a phantom strip under the subtitle.
     */
    return opposite ? height : (height || 40);
  }
}
