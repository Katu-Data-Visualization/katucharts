import { scaleSequential, scaleLinear, scaleLog } from 'd3-scale';
import { interpolateYlOrRd } from 'd3-scale-chromatic';
import { color as d3Color, rgb } from 'd3-color';
import { interpolateRgb } from 'd3-interpolate';
import 'd3-transition';
import { BaseSeries, staggerDelay } from '../BaseSeries';
import type { InternalSeriesConfig, ColorAxisOptions, BorderRadiusOptions } from '../../types/options';
import { templateFormat, stripHtmlTags } from '../../utils/format';
import { arrayMax, arrayMin, correctFloat } from '../../utils/math';
import { cellValue, colorAxisRange, colorAxisTicks, heatmapRow, heatmapValues, isHeatmapColorAxisShown } from '../../utils/colorAxis';
import { ENTRY_DURATION, ENTRY_STAGGER_PER_ITEM, HOVER_DURATION, EASE_HOVER } from '../../core/animationConstants';
import { DEFAULT_CHART_TEXT_SIZE, fitTextToWidth, measureTextWidth, parseFontSizePx, readableTextColor } from '../../utils/chartText';

interface CellBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function resolveBorderRadius(val: number | BorderRadiusOptions | undefined): number {
  if (val === undefined) return 4;
  if (typeof val === 'number') return val;
  return val.radius ?? 4;
}

/**
 * Which labels of a horizontal color axis have room: both ends, which are aligned
 * inwards, and those between them that stay clear of the ones already placed.
 */
function labelsThatFit(centres: number[], widths: number[], gap = 2): Set<number> {
  const last = centres.length - 1;
  const shown = new Set([0, last]);
  let end = centres[0] + widths[0];
  const limit = centres[last] - widths[last];
  for (let i = 1; i < last; i++) {
    const half = widths[i] / 2;
    if (centres[i] - half < end + gap || centres[i] + half > limit - gap) continue;
    shown.add(i);
    end = centres[i] + half;
  }
  return shown;
}

export class HeatmapChart extends BaseSeries {
  constructor(config: InternalSeriesConfig) {
    super(config);
    config.showInLegend = false;
  }

  render(): void {
    const animate = this.context.animate;
    const data = this.data;

    const colorAxisCfg: ColorAxisOptions = (this.config as any).colorAxis || {};
    const { min: minVal, max: maxVal } = colorAxisRange(colorAxisCfg, heatmapValues(data));
    const nullColor = this.config.nullColor ?? '#e4e4e4';
    const inactiveOpacity = this.config.states?.inactive?.opacity ?? 0.4;

    const colorScale = this.buildColorScale(colorAxisCfg, minVal, maxVal);
    const useInterpolation = (this.config as any).interpolation === true;

    const colsize = (this.config as any).colsize ?? 1;
    const rowsize = (this.config as any).rowsize ?? 1;
    const pointPadding = this.config.pointPadding ?? 0;

    const getCellColor = (d: any): string => {
      if (d.color) return d.color;
      const val = cellValue(d);
      if (val === null || val === undefined) return nullColor;
      return colorScale(val);
    };

    const borderWidth = this.config.borderWidth ?? 1;
    const isCategorical = typeof (this.context.xAxis as any).getBandwidth === 'function'
      && typeof (this.context.yAxis as any).getBandwidth === 'function';
    const gap = isCategorical ? 1 : borderWidth;
    const slots = new Map<any, CellBox>();
    for (const d of data) slots.set(d, this.cellSlot(d, colsize, rowsize));
    const slotOf = (d: any): CellBox => slots.get(d)!;
    const padX = (d: any): number => pointPadding * slotOf(d).width;
    const padY = (d: any): number => pointPadding * slotOf(d).height;
    const placeCell = (cell: any): any => cell
      .attr('x', (d: any) => slotOf(d).x + padX(d))
      .attr('y', (d: any) => slotOf(d).y + padY(d))
      .attr('width', (d: any) => Math.max(1, slotOf(d).width - gap - padX(d) * 2))
      .attr('height', (d: any) => Math.max(1, slotOf(d).height - gap - padY(d) * 2))
      .attr('rx', resolveBorderRadius(this.config.borderRadius));

    if (useInterpolation) {
      this.renderInterpolated(data, colorScale, nullColor, slotOf);
      this.renderHeatmapLabels(data, slotOf, getCellColor);
      this.renderColorAxis(colorScale, minVal, maxVal);
      return;
    }

    const cellsGroup = this.group.append('g').attr('class', 'katucharts-heatmap-cells');
    const cells = placeCell(cellsGroup.selectAll('.katucharts-heatmap-cell')
      .data(data)
      .join('rect')
      .attr('class', 'katucharts-heatmap-cell'))
      .attr('stroke', this.config.borderColor || this.autoBorderColor())
      .attr('stroke-width', borderWidth)
      .style('cursor', this.config.cursor || 'pointer');

    if (animate) {
      cells.attr('fill', '#fff')
        .transition().duration(ENTRY_DURATION)
        .delay((_: any, i: number) => staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, data.length))
        .attr('fill', (d: any) => getCellColor(d));
    } else {
      cells.attr('fill', (d: any) => getCellColor(d));
    }

    if (this.config.enableMouseTracking !== false) {
      /**
       * The hovered cell is redrawn above the others so the rest can be dimmed as
       * one group; a transition per cell makes hovering a large heatmap stutter.
       */
      const hoverGroup = this.group.append('g')
        .attr('class', 'katucharts-heatmap-hover')
        .style('pointer-events', 'none');
      const dimCells = (opacity: number): void => {
        cellsGroup.interrupt('highlight')
          .transition('highlight').duration(HOVER_DURATION).ease(EASE_HOVER)
          .attr('opacity', opacity);
      };

      cells
        .on('mouseover', (event: MouseEvent, d: any) => {
          const fill = getCellColor(d);
          const brighter = d3Color(fill)?.brighter(0.4)?.toString() || fill;
          hoverGroup.selectAll('*').remove();
          placeCell(hoverGroup.append('rect').datum(d))
            .attr('fill', fill)
            .attr('stroke', this.config.borderColor || this.autoBorderColor())
            .attr('stroke-width', borderWidth)
            .style('filter', 'drop-shadow(0 1px 3px rgba(0,0,0,0.3))')
            .transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER)
            .attr('fill', brighter)
            .attr('stroke', '#333').attr('stroke-width', 2);
          dimCells(inactiveOpacity);

          const i = data.indexOf(d);
          const val = cellValue(d);
          const slot = slotOf(d);
          this.context.events.emit('point:mouseover', {
            point: { ...d, value: val }, index: i, series: this, event,
            plotX: slot.x + slot.width / 2,
            plotY: slot.y + slot.height / 2,
          });
        })
        .on('mouseout', (event: MouseEvent, d: any) => {
          hoverGroup.selectAll('*').remove();
          dimCells(1);

          const i = data.indexOf(d);
          this.context.events.emit('point:mouseout', { point: d, index: i, series: this, event });
        })
        .on('click', (event: MouseEvent, d: any) => {
          this.firePointClick(d, data.indexOf(d), event);
        });
    }

    this.renderHeatmapLabels(data, slotOf, getCellColor);
    this.renderColorAxis(colorScale, minVal, maxVal);
  }

  /** Plot rectangle of a cell: centred on its x and row, `colsize` by `rowsize` axis units large. */
  private cellSlot(d: any, colsize: number, rowsize: number): CellBox {
    const { xAxis, yAxis, inverted } = this.context;
    const along = (axis: any, value: number | string, size: number): [number, number] => {
      if (typeof axis.getBandwidth === 'function') {
        const length = axis.getBandwidth() * size;
        return [axis.getPixelForValue(value) - length / 2, length];
      }
      const v = Number(value) || 0;
      const a = axis.getPixelForValue(v - size / 2);
      const b = axis.getPixelForValue(v + size / 2);
      return [Math.min(a, b), Math.abs(b - a)];
    };
    const col = along(xAxis, d.x ?? 0, colsize);
    const row = along(yAxis, heatmapRow(d), rowsize);
    const [[x, width], [y, height]] = inverted ? [row, col] : [col, row];
    return { x, y, width, height };
  }

  private renderInterpolated(
    data: any[],
    colorScale: (v: number) => string, nullColor: string,
    slotOf: (d: any) => CellBox
  ): void {
    const centerX = (d: any): number => Math.round(slotOf(d).x + slotOf(d).width / 2);
    const centerY = (d: any): number => Math.round(slotOf(d).y + slotOf(d).height / 2);
    const xs = Array.from(new Set(data.map(centerX))).sort((a, b) => a - b);
    const ys = Array.from(new Set(data.map(centerY))).sort((a, b) => a - b);
    const cols = xs.length;
    const rows = ys.length;
    if (cols === 0 || rows === 0) return;

    const colOf = new Map(xs.map((x, i) => [x, i]));
    const rowOf = new Map(ys.map((y, i) => [y, i]));
    const grid = new Map<string, number>();
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const d of data) {
      const { x, y, width, height } = slotOf(d);
      left = Math.min(left, x);
      right = Math.max(right, x + width);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + height);
      const val = cellValue(d);
      if (val !== null && val !== undefined) {
        grid.set(`${colOf.get(centerX(d))},${rowOf.get(centerY(d))}`, val);
      }
    }

    const w = Math.round(right - left);
    const h = Math.round(bottom - top);
    if (!(w > 0 && h > 0)) return;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const imageData = ctx.createImageData(w, h);
    const pixels = imageData.data;

    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const fx = (px / w) * cols - 0.5;
        const fy = (py / h) * rows - 0.5;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const tx = fx - ix;
        const ty = fy - iy;

        const getVal = (xi: number, yi: number) =>
          grid.get(`${Math.max(0, Math.min(cols - 1, xi))},${Math.max(0, Math.min(rows - 1, yi))}`) ?? null;

        const v00 = getVal(ix, iy);
        const v10 = getVal(ix + 1, iy);
        const v01 = getVal(ix, iy + 1);
        const v11 = getVal(ix + 1, iy + 1);

        const vals = [v00, v10, v01, v11].filter(v => v !== null) as number[];
        if (vals.length === 0) {
          const parsed = rgb(nullColor);
          const off = (py * w + px) * 4;
          pixels[off] = parsed.r; pixels[off + 1] = parsed.g;
          pixels[off + 2] = parsed.b; pixels[off + 3] = 255;
          continue;
        }

        const safe = (v: number | null) => v ?? vals[0];
        const interp =
          safe(v00) * (1 - tx) * (1 - ty) +
          safe(v10) * tx * (1 - ty) +
          safe(v01) * (1 - tx) * ty +
          safe(v11) * tx * ty;

        const colorStr = colorScale(interp);
        const parsed = rgb(colorStr);
        const off = (py * w + px) * 4;
        pixels[off] = parsed.r;
        pixels[off + 1] = parsed.g;
        pixels[off + 2] = parsed.b;
        pixels[off + 3] = 255;
      }
    }

    ctx.putImageData(imageData, 0, 0);
    const dataUrl = canvas.toDataURL();

    this.group.append('image')
      .attr('class', 'katucharts-heatmap-interpolated')
      .attr('x', left)
      .attr('y', top)
      .attr('width', right - left)
      .attr('height', bottom - top)
      .attr('href', dataUrl)
      .style('image-rendering', 'auto');
  }

  private buildColorScale(colorAxisCfg: ColorAxisOptions, minVal: number, maxVal: number): (v: number) => string {
    const reversed = colorAxisCfg.reversed === true;
    const domainLo = reversed ? maxVal : minVal;
    const domainHi = reversed ? minVal : maxVal;

    if (colorAxisCfg.dataClasses && colorAxisCfg.dataClasses.length > 0) {
      const classes = colorAxisCfg.dataClasses;
      return (v: number) => {
        for (const cls of classes) {
          const from = cls.from ?? -Infinity;
          const to = cls.to ?? Infinity;
          if (v >= from && v < to) return cls.color || '#cccccc';
        }
        return classes[classes.length - 1]?.color || '#cccccc';
      };
    }

    const useLog = colorAxisCfg.type === 'logarithmic';
    const safeMin = useLog && !(domainLo > 0) ? Math.min(1e-10, domainHi / 1e3) : domainLo;
    const buildNorm = () => useLog
      ? scaleLog().domain([safeMin, domainHi]).clamp(true)
      : scaleLinear().domain([domainLo, domainHi]).clamp(true);

    if (colorAxisCfg.stops && colorAxisCfg.stops.length >= 2) {
      const stops = colorAxisCfg.stops;
      const norm = buildNorm();
      return (v: number) => {
        const t = norm(useLog ? Math.max(v, safeMin) : v) as number;
        let i = 0;
        for (; i < stops.length - 1; i++) {
          if (t <= stops[i + 1][0]) break;
        }
        const [t0, c0] = stops[i];
        const [t1, c1] = stops[Math.min(i + 1, stops.length - 1)];
        const localT = t1 !== t0 ? (t - t0) / (t1 - t0) : 0;
        return interpolateRgb(c0, c1)(localT);
      };
    }

    if (colorAxisCfg.minColor && colorAxisCfg.maxColor) {
      const interp = interpolateRgb(colorAxisCfg.minColor, colorAxisCfg.maxColor);
      const norm = buildNorm();
      return (v: number) => interp(norm(useLog ? Math.max(v, safeMin) : v) as number);
    }

    const domain = reversed ? [maxVal, minVal] : [minVal, maxVal];
    const seq = scaleSequential(interpolateYlOrRd).domain(domain);
    return (v: number) => seq(v);
  }

  private renderColorAxis(
    colorScale: (v: number) => string,
    minVal: number, maxVal: number
  ): void {
    const colorAxisCfg: ColorAxisOptions = (this.config as any).colorAxis || {};
    const { plotArea } = this.context;
    const legendCfg = this.context.legendConfig || {};
    const parentGroup = this.context.plotGroup || this.group;
    parentGroup.selectAll('.katucharts-color-axis').remove();
    if (!isHeatmapColorAxisShown(legendCfg as any, colorAxisCfg)) return;

    const isVertical = legendCfg.layout === 'vertical';
    const horizontalY = plotArea.height + (this.context.colorAxisOffset ?? 60);

    /**
     * The color legend group lives in the plot group (offset by the y-axis label
     * column), so centering on the plot area alone pushes it off to the right.
     * Center it on the whole chart width instead, falling back to the plot area
     * when the chart width is unavailable.
     */
    const visibleWidth = this.context.visibleWidth ?? this.context.chartWidth;
    const barLimit = Math.min(plotArea.width, visibleWidth ?? Infinity) * 0.6;
    const centeredX = (barWidth: number): number =>
      visibleWidth !== undefined
        ? (visibleWidth - barWidth) / 2 - plotArea.x
        : (plotArea.width - barWidth) / 2;

    const axisGroup = parentGroup.append('g')
      .attr('class', 'katucharts-color-axis');

    const labelStyle = colorAxisCfg.labels?.style || {};
    const fontSize = (labelStyle.fontSize as string) || DEFAULT_CHART_TEXT_SIZE;
    const fontColor = (labelStyle.color as string) || this.autoLabelColor();

    const range = maxVal - minVal;
    const { ticks, labels } = colorAxisTicks(minVal, maxVal);

    if (colorAxisCfg.dataClasses && colorAxisCfg.dataClasses.length > 0) {
      const classes = colorAxisCfg.dataClasses;
      const barWidth = Math.min(barLimit, 300);
      const barHeight = 12;
      const x = centeredX(barWidth);
      const y = horizontalY;
      const segW = barWidth / classes.length;
      for (let i = 0; i < classes.length; i++) {
        const cls = classes[i];
        axisGroup.append('rect')
          .attr('x', x + i * segW).attr('y', y)
          .attr('width', segW).attr('height', barHeight)
          .attr('fill', cls.color || '#ccc')
          .attr('stroke', '#ccc').attr('stroke-width', 0.5)
          .attr('rx', i === 0 ? 2 : 0)
          .attr('ry', i === 0 ? 2 : 0);
        if (cls.name) {
          const shown = fitTextToWidth(cls.name, segW - 4, parseFontSizePx(fontSize));
          const label = axisGroup.append('text')
            .attr('x', x + i * segW + segW / 2).attr('y', y + barHeight + 30)
            .attr('font-size', fontSize).attr('fill', fontColor)
            .attr('text-anchor', 'middle')
            .text(shown);
          if (shown !== cls.name) label.append('title').text(cls.name);
        }
      }
      return;
    }

    if (isVertical) {
      const barWidth = 12;
      const barLength = Math.min(plotArea.height * 0.7, 200);
      const x = plotArea.width + 20;
      const y = (plotArea.height - barLength) / 2;

      const defs = axisGroup.append('defs');
      const segCount = ticks.length - 1;
      const segH = barLength / segCount;

      for (let i = 0; i < segCount; i++) {
        const fromIdx = segCount - 1 - i;
        const segGradId = `katucharts-heatmap-seg-${Math.random().toString(36).slice(2, 8)}`;
        const segGrad = defs.append('linearGradient')
          .attr('id', segGradId)
          .attr('x1', '0%').attr('y1', '0%')
          .attr('x2', '0%').attr('y2', '100%');
        segGrad.append('stop').attr('offset', '0%').attr('stop-color', colorScale(ticks[fromIdx + 1]));
        segGrad.append('stop').attr('offset', '100%').attr('stop-color', colorScale(ticks[fromIdx]));
        axisGroup.append('rect')
          .attr('x', x).attr('y', y + i * segH)
          .attr('width', barWidth).attr('height', segH + 0.5)
          .attr('fill', `url(#${segGradId})`)
          .attr('stroke', 'none');
      }

      axisGroup.append('rect')
        .attr('x', x).attr('y', y)
        .attr('width', barWidth).attr('height', barLength)
        .attr('fill', 'none')
        .attr('stroke', '#ccc').attr('stroke-width', 0.5)
        .attr('rx', 2);

      for (let i = 0; i < ticks.length; i++) {
        const positionFraction = range === 0 ? 0.5 : (ticks[i] - minVal) / range;
        const ty = y + barLength - positionFraction * barLength;
        axisGroup.append('line')
          .attr('x1', x + barWidth).attr('y1', ty)
          .attr('x2', x + barWidth + 4).attr('y2', ty)
          .attr('stroke', '#999').attr('stroke-width', 0.5);
        axisGroup.append('text')
          .attr('x', x + barWidth + 7).attr('y', ty + 4)
          .attr('font-size', fontSize).attr('fill', fontColor)
          .attr('text-anchor', 'start')
          .text(labels[i]);
      }
    } else {
      const barHeight = 12;
      const barWidth = Math.min(barLimit, 300);
      const x = centeredX(barWidth);
      const y = horizontalY;

      const defs = axisGroup.append('defs');
      const segCount = ticks.length - 1;
      const segW = barWidth / segCount;

      for (let i = 0; i < segCount; i++) {
        const segGradId = `katucharts-heatmap-seg-${Math.random().toString(36).slice(2, 8)}`;
        const segGrad = defs.append('linearGradient')
          .attr('id', segGradId)
          .attr('x1', '0%').attr('y1', '0%')
          .attr('x2', '100%').attr('y2', '0%');
        segGrad.append('stop').attr('offset', '0%').attr('stop-color', colorScale(ticks[i]));
        segGrad.append('stop').attr('offset', '100%').attr('stop-color', colorScale(ticks[i + 1]));
        axisGroup.append('rect')
          .attr('x', x + i * segW).attr('y', y)
          .attr('width', segW + 0.5).attr('height', barHeight)
          .attr('fill', `url(#${segGradId})`)
          .attr('stroke', 'none');
      }

      axisGroup.append('rect')
        .attr('x', x).attr('y', y)
        .attr('width', barWidth).attr('height', barHeight)
        .attr('fill', 'none')
        .attr('stroke', '#ccc').attr('stroke-width', 0.5)
        .attr('rx', 2);

      const tickX = ticks.map(tick => x + (range === 0 ? 0.5 : (tick - minVal) / range) * barWidth);
      const shown = labelsThatFit(tickX, labels.map(label => measureTextWidth(label, parseFontSizePx(fontSize))));

      for (let i = 0; i < ticks.length; i++) {
        const tx = tickX[i];
        axisGroup.append('line')
          .attr('x1', tx).attr('y1', y + barHeight + 8)
          .attr('x2', tx).attr('y2', y + barHeight + 16)
          .attr('stroke', '#999').attr('stroke-width', 0.5);
        if (!shown.has(i)) continue;
        axisGroup.append('text')
          .attr('x', tx).attr('y', y + barHeight + 30)
          .attr('font-size', fontSize).attr('fill', fontColor)
          .attr('text-anchor', i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle')
          .text(labels[i]);
      }
    }
  }

  private renderHeatmapLabels(data: any[], slotOf: (d: any) => CellBox, getCellColor: (d: any) => string): void {
    const dlCfg = this.config.dataLabels;
    if (!dlCfg?.enabled) return;
    const minCellHeight = (dlCfg as any).minCellHeight ?? 20;
    if (data.length === 0 || slotOf(data[0]).height < minCellHeight) return;

    const fontSize = (dlCfg.style?.fontSize as string) || DEFAULT_CHART_TEXT_SIZE;
    const fontColorOverride = dlCfg.color || (dlCfg.style?.color as string) || undefined;

    const fontPx = parseFontSizePx(fontSize);
    const fontWeight = String(dlCfg.style?.fontWeight ?? 'normal');
    const textOf = (d: any): unknown => {
      const val = cellValue(d);
      if (val === null || val === undefined) {
        if (dlCfg.nullFormatter) return dlCfg.nullFormatter.call({ point: d, series: { name: this.config.name } });
        if (dlCfg.nullFormat) return dlCfg.nullFormat;
        return '';
      }
      if (dlCfg.formatter) {
        return dlCfg.formatter.call({
          point: { ...d, value: val }, series: { name: this.config.name },
          x: d.x, y: d.y,
        });
      }
      if (dlCfg.format) {
        return stripHtmlTags(templateFormat(dlCfg.format, {
          point: { ...d, value: val }, series: { name: this.config.name },
          x: d.x, y: d.y, value: val,
        }));
      }
      return String(correctFloat(val));
    };

    /**
     * A value wider than its cell would run into the ones beside it. Where most of them
     * are too wide none is drawn: the few short ones left would look like special cells.
     */
    const texts = new Map<any, string>(data.map(d => [d, String(textOf(d) ?? '')]));
    if (!dlCfg.allowOverlap) {
      const written = data.filter(d => texts.get(d));
      const tooWide = written.filter(d => measureTextWidth(texts.get(d)!, fontPx, fontWeight) > slotOf(d).width);
      for (const d of tooWide.length * 2 > written.length ? written : tooWide) texts.set(d, '');
    }

    this.group.selectAll('.katucharts-heatmap-label')
      .data(data)
      .join('text')
      .attr('class', 'katucharts-heatmap-label')
      .attr('x', (d: any) => slotOf(d).x + slotOf(d).width / 2 + (dlCfg.x ?? 0))
      .attr('y', (d: any) => slotOf(d).y + slotOf(d).height / 2 + (dlCfg.y ?? 0))
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('font-size', fontSize)
      .attr('fill', (d: any) => readableTextColor(getCellColor(d), fontColorOverride))
      .style('pointer-events', 'none')
      .text((d: any) => texts.get(d) ?? '');
  }

  /** Cells reach half a `colsize` / `rowsize` beyond their centres. */
  getDataExtents() {
    const halfCol = ((this.config as any).colsize ?? 1) / 2;
    const halfRow = ((this.config as any).rowsize ?? 1) / 2;
    const xs = this.data.map(d => d.x);
    const ys = this.data.map(d => heatmapRow(d) as number);
    const xMin = arrayMin(xs), xMax = arrayMax(xs), yMin = arrayMin(ys), yMax = arrayMax(ys);
    if ([xMin, xMax, yMin, yMax].some(v => Number.isNaN(v))) return { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
    return { xMin: xMin - halfCol, xMax: xMax + halfCol, yMin: yMin - halfRow, yMax: yMax + halfRow };
  }
}
