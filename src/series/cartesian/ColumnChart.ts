/**
 * Column and Bar series with features: grouping,
 * stacking (normal/percent), negativeColor, maxPointWidth, minPointLength,
 * pointWidth, crisp pixel snapping, data labels, shadow, and animated updates.
 */

import { select } from 'd3-selection';
import 'd3-transition';
import { interpolate } from 'd3-interpolate';
import { BaseSeries, brightenColor, staggerDelay, staggerSpread } from '../BaseSeries';
import type { InternalSeriesConfig, PointOptions, BorderRadiusOptions } from '../../types/options';
import { correctFloat } from '../../utils/math';
import { closestPointRange, pointSlotWidth } from './pointGeometry';
import { stackedValues } from './stacking';
import {
  ENTRY_DURATION,
  ENTRY_STAGGER_PER_ITEM,
  HOVER_DURATION,
  HOVER_INACTIVE_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../../core/animationConstants';

/** Distance from a bar's end to the centre of its value label. */
const LABEL_GAP = 10;

interface RectParams { x: number; y: number; w: number; h: number; }

function resolveBorderRadius(val: number | BorderRadiusOptions | undefined): number {
  if (val === undefined) return 4;
  if (typeof val === 'number') return val;
  return val.radius ?? 4;
}

function roundedRectPath(
  x: number, y: number, w: number, h: number, r: number,
  top: boolean, bottom: boolean,
): string {
  if (w <= 0 || h <= 0) return `M${x},${y}H${x}V${y}Z`;
  const rt = top ? Math.min(r, w / 2, h / 2) : 0;
  const rb = bottom ? Math.min(r, w / 2, h / 2) : 0;
  return `M${x + rt},${y}`
    + `H${x + w - rt}`
    + (rt ? `A${rt},${rt},0,0,1,${x + w},${y + rt}` : `L${x + w},${y}`)
    + `V${y + h - rb}`
    + (rb ? `A${rb},${rb},0,0,1,${x + w - rb},${y + h}` : `L${x + w},${y + h}`)
    + `H${x + rb}`
    + (rb ? `A${rb},${rb},0,0,1,${x},${y + h - rb}` : `L${x},${y + h}`)
    + `V${y + rt}`
    + (rt ? `A${rt},${rt},0,0,1,${x + rt},${y}` : `L${x},${y}`)
    + 'Z';
}

function roundedRectPathH(
  x: number, y: number, w: number, h: number, r: number,
  right: boolean, left: boolean,
): string {
  if (w <= 0 || h <= 0) return `M${x},${y}H${x}V${y}Z`;
  const rr = right ? Math.min(r, w / 2, h / 2) : 0;
  const rl = left ? Math.min(r, w / 2, h / 2) : 0;
  return `M${x + rl},${y}`
    + `H${x + w - rr}`
    + (rr ? `A${rr},${rr},0,0,1,${x + w},${y + rr}` : `L${x + w},${y}`)
    + `V${y + h - rr}`
    + (rr ? `A${rr},${rr},0,0,1,${x + w - rr},${y + h}` : `L${x + w},${y + h}`)
    + `H${x + rl}`
    + (rl ? `A${rl},${rl},0,0,1,${x},${y + h - rl}` : `L${x},${y + h}`)
    + `V${y + rl}`
    + (rl ? `A${rl},${rl},0,0,1,${x + rl},${y}` : `L${x},${y}`)
    + 'Z';
}

export class ColumnChart extends BaseSeries {
  /** Bars grow sideways when the axes are swapped. */
  protected get isHorizontal(): boolean {
    return !!this.context?.inverted;
  }

  constructor(config: InternalSeriesConfig) {
    super(config);
  }

  protected getEntryDuration(): number {
    const animOpts = typeof this.config.animation === 'object' ? this.config.animation : {};
    return animOpts.duration ?? ENTRY_DURATION;
  }

  render(): void {
    this.group.selectAll('.katucharts-data-labels').remove();

    const { xAxis, yAxis, plotArea } = this.context;
    const color = this.getColor();
    const data = this.data;
    const animate = this.context.animate && this.config.animation !== false;

    const { barWidth, barOffset, baseline } = this.computeBarGeometry();
    const stacking = this.config.stacking;
    const { top: getStackedY, base: getStackedBase } = stackedValues(this.context, this.config);

    if (stacking) this.assignStackTotals(data);

    const minPointLength = this.config.minPointLength ?? 0;
    const crisp = this.config.crisp !== false;

    const borderRadius = resolveBorderRadius(this.config.borderRadius);

    if (stacking) {
      const bars = this.group.selectAll('.katucharts-column')
        .data(data)
        .join('path')
        .attr('class', 'katucharts-column')
        .attr('stroke', (d: any) => d.borderColor || this.config.borderColor || this.autoBorderColor())
        .attr('stroke-width', (d: any) => d.borderWidth ?? this.config.borderWidth ?? 1);
      this.renderStackedBars(bars, data, barWidth, barOffset, getStackedY, getStackedBase, color, minPointLength, crisp, !!animate, borderRadius);
      this.attachHoverEffects(bars, data);
      this.renderColumnDataLabels(data, barWidth, barOffset, baseline, getStackedY, getStackedBase);
      if (animate) this.emitAfterAnimate(ENTRY_DURATION + staggerSpread(data.length, ENTRY_STAGGER_PER_ITEM));
      return;
    }

    const bars = this.group.selectAll('.katucharts-column')
      .data(data)
      .join('rect')
      .attr('class', 'katucharts-column')
      .attr('rx', borderRadius)
      .attr('stroke', (d: any) => (d as any).borderColor || this.config.borderColor || 'none')
      .attr('stroke-width', (d: any) => (d as any).borderWidth ?? this.config.borderWidth ?? 0);

    if (this.isHorizontal) {
      this.renderHorizontalBars(bars, data, barWidth, barOffset, baseline, color, minPointLength, crisp, !!animate);
    } else {
      this.renderVerticalBars(bars, data, barWidth, barOffset, baseline, color, minPointLength, crisp, !!animate);
    }

    this.attachHoverEffects(bars, data);
    this.renderColumnDataLabels(data, barWidth, barOffset, baseline, stacking ? getStackedY : undefined, stacking ? getStackedBase : undefined);

    if (animate) {
      this.emitAfterAnimate(ENTRY_DURATION + staggerSpread(data.length, ENTRY_STAGGER_PER_ITEM));
    }
  }

  private renderVerticalBars(
    bars: any, data: PointOptions[], barWidth: number, barOffset: number,
    baseline: number, color: string, minPointLength: number, crisp: boolean, animate: boolean
  ): void {
    const { xAxis, yAxis } = this.context;
    const threshold = this.config.threshold ?? 0;
    const negColor = this.config.negativeColor;

    bars
      .attr('x', (d: PointOptions) => this.crispCoord(xAxis.getPixelForValue(d.x ?? 0) + barOffset, crisp))
      .attr('width', this.crispSize(barWidth, crisp))
      .attr('fill', (d: PointOptions, i: number) => this.getPointColor(d, i, color, negColor, threshold))
      .attr('display', (d: PointOptions) => d.y == null ? 'none' : null);

    if (animate) {
      const dur = this.getEntryDuration();
      bars
        .attr('y', baseline)
        .attr('height', 0)
        .transition().duration(dur).ease(EASE_ENTRY)
        .delay((_: any, i: number) => staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, data.length))
        .attr('y', (d: PointOptions) => this.getBarY(d, yAxis, baseline, minPointLength))
        .attr('height', (d: PointOptions) => this.getBarHeight(d, yAxis, baseline, minPointLength));
    } else {
      bars
        .attr('y', (d: PointOptions) => this.getBarY(d, yAxis, baseline, minPointLength))
        .attr('height', (d: PointOptions) => this.getBarHeight(d, yAxis, baseline, minPointLength));
    }
  }

  private renderHorizontalBars(
    bars: any, data: PointOptions[], barWidth: number, barOffset: number,
    baseline: number, color: string, minPointLength: number, crisp: boolean, animate: boolean
  ): void {
    const { xAxis, yAxis } = this.context;
    const threshold = this.config.threshold ?? 0;
    const negColor = this.config.negativeColor;

    bars
      .attr('y', (d: PointOptions) =>
        this.crispCoord(xAxis.getPixelForValue(d.x ?? 0) + barOffset, crisp))
      .attr('height', this.crispSize(barWidth, crisp))
      .attr('fill', (d: PointOptions, i: number) => this.getPointColor(d, i, color, negColor, threshold))
      .attr('display', (d: PointOptions) => d.y == null ? 'none' : null);

    if (animate) {
      const dur = this.getEntryDuration();
      bars
        .attr('x', baseline)
        .attr('width', 0)
        .transition().duration(dur).ease(EASE_ENTRY)
        .delay((_: any, i: number) => staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, data.length))
        .attr('x', (d: PointOptions) => {
          const py = yAxis.getPixelForValue(d.y ?? 0);
          return Math.min(baseline, py);
        })
        .attr('width', (d: PointOptions) => {
          const h = Math.abs(yAxis.getPixelForValue(d.y ?? 0) - baseline);
          return Math.max(h, minPointLength);
        });
    } else {
      bars
        .attr('x', (d: PointOptions) => Math.min(baseline, yAxis.getPixelForValue(d.y ?? 0)))
        .attr('width', (d: PointOptions) => Math.max(Math.abs(yAxis.getPixelForValue(d.y ?? 0) - baseline), minPointLength));
    }
  }

  private renderStackedBars(
    bars: any, data: PointOptions[], barWidth: number, barOffset: number,
    getStackedY: (d: PointOptions) => number, getStackedBase: (d: PointOptions) => number,
    color: string, minPointLength: number, crisp: boolean, animate: boolean,
    borderRadius?: number
  ): void {
    const totalSeries = this.context.totalSeriesOfType || 1;
    const seriesIdx = this.context.indexInType || 0;
    const isTop = seriesIdx === totalSeries - 1;
    const isBottom = seriesIdx === 0;
    const r = borderRadius ?? 0;

    bars.attr('fill', (d: PointOptions, i: number) => this.getPointColor(d, i, color));

    if (animate) {
      const dur = this.getEntryDuration();
      bars.each((d: PointOptions, i: number, nodes: ArrayLike<SVGPathElement>) => {
        const el = select(nodes[i]);
        const startP = this.computeStackedStartParams(d, data, barWidth, barOffset, getStackedBase, crisp);
        const endP = this.computeStackedRectParams(d, data, barWidth, barOffset, getStackedY, getStackedBase, crisp, minPointLength);
        (d as any)._rectParams = endP;

        el.attr('d', this.rectParamsToPath(startP, r, isTop, isBottom))
          .transition().duration(dur).ease(EASE_ENTRY)
          .delay(staggerDelay(i, 0, ENTRY_STAGGER_PER_ITEM, data.length))
          .attrTween('d', () => {
            const iX = interpolate(startP.x, endP.x);
            const iY = interpolate(startP.y, endP.y);
            const iW = interpolate(startP.w, endP.w);
            const iH = interpolate(startP.h, endP.h);
            return (t: number) => this.rectParamsToPath(
              { x: iX(t), y: iY(t), w: iW(t), h: iH(t) }, r, isTop, isBottom
            );
          });
      });
    } else {
      bars.each((d: PointOptions, i: number, nodes: ArrayLike<SVGPathElement>) => {
        const endP = this.computeStackedRectParams(d, data, barWidth, barOffset, getStackedY, getStackedBase, crisp, minPointLength);
        (d as any)._rectParams = endP;
        select(nodes[i]).attr('d', this.rectParamsToPath(endP, r, isTop, isBottom));
      });
    }
  }

  private assignStackTotals(data: PointOptions[]): void {
    const totals = this.context.stackTotals;
    if (!totals) return;
    for (const d of data) {
      const total = totals.get(d.x ?? 0) || 0;
      (d as any).total = total;
      (d as any).stackTotal = total;
      (d as any).percentage = ((d.y ?? 0) / (total || 1)) * 100;
    }
  }

  private getBarY(d: PointOptions, yAxis: any, baseline: number, minPointLength: number): number {
    const py = yAxis.getPixelForValue(d.y ?? 0);
    const top = Math.min(py, baseline);
    const h = Math.abs(py - baseline);
    if (h < minPointLength && (d.y ?? 0) >= (this.config.threshold ?? 0)) {
      return top - (minPointLength - h);
    }
    return top;
  }

  private getBarHeight(d: PointOptions, yAxis: any, baseline: number, minPointLength: number): number {
    return Math.max(Math.abs(yAxis.getPixelForValue(d.y ?? 0) - baseline), minPointLength);
  }

  private crispCoord(v: number, crisp: boolean): number {
    return crisp ? Math.round(v) : v;
  }

  /** Rounds a bar's thickness, never down to nothing: dense columns stay 1px wide. */
  private crispSize(size: number, crisp: boolean): number {
    return crisp && size > 0 ? Math.max(1, Math.round(size)) : size;
  }

  private computeStackedRectParams(
    d: PointOptions, data: PointOptions[],
    barWidth: number, barOffset: number,
    getStackedY: (d: PointOptions) => number,
    getStackedBase: (d: PointOptions) => number,
    crisp: boolean, minPointLength: number
  ): RectParams {
    const { xAxis, yAxis } = this.context;
    if (this.isHorizontal) {
      const y = this.crispCoord(xAxis.getPixelForValue(d.x ?? 0) + barOffset, crisp);
      const h = this.crispSize(barWidth, crisp);
      const xPos = Math.min(yAxis.getPixelForValue(getStackedY(d)), yAxis.getPixelForValue(getStackedBase(d)));
      const w = Math.max(Math.abs(yAxis.getPixelForValue(getStackedY(d)) - yAxis.getPixelForValue(getStackedBase(d))), minPointLength);
      return { x: xPos, y, w, h };
    } else {
      const x = this.crispCoord(xAxis.getPixelForValue(d.x ?? 0) + barOffset, crisp);
      const w = this.crispSize(barWidth, crisp);
      const yPos = Math.min(yAxis.getPixelForValue(getStackedY(d)), yAxis.getPixelForValue(getStackedBase(d)));
      const h = Math.max(Math.abs(yAxis.getPixelForValue(getStackedY(d)) - yAxis.getPixelForValue(getStackedBase(d))), minPointLength);
      return { x, y: yPos, w, h };
    }
  }

  private computeStackedStartParams(
    d: PointOptions, data: PointOptions[],
    barWidth: number, barOffset: number,
    getStackedBase: (d: PointOptions) => number,
    crisp: boolean
  ): RectParams {
    const { xAxis, yAxis } = this.context;
    if (this.isHorizontal) {
      const y = this.crispCoord(xAxis.getPixelForValue(d.x ?? 0) + barOffset, crisp);
      const h = this.crispSize(barWidth, crisp);
      const xBase = yAxis.getPixelForValue(getStackedBase(d));
      return { x: xBase, y, w: 0.1, h };
    } else {
      const x = this.crispCoord(xAxis.getPixelForValue(d.x ?? 0) + barOffset, crisp);
      const w = this.crispSize(barWidth, crisp);
      const yBase = yAxis.getPixelForValue(getStackedBase(d));
      return { x, y: yBase, w, h: 0.1 };
    }
  }

  private rectParamsToPath(p: RectParams, r: number, isTop: boolean, isBottom: boolean): string {
    return this.isHorizontal
      ? roundedRectPathH(p.x, p.y, p.w, p.h, r, isTop, isBottom)
      : roundedRectPath(p.x, p.y, p.w, p.h, r, isTop, isBottom);
  }

  animateUpdate(duration: number): void {
    const stacking = this.config.stacking;
    if (stacking) {
      this.updateStackedBars(duration);
      return;
    }

    const { xAxis, yAxis, plotArea } = this.context;
    const color = this.getColor();
    const data = this.data;
    const { barWidth, barOffset, baseline } = this.computeBarGeometry();
    const minPointLength = this.config.minPointLength ?? 0;
    const crisp = this.config.crisp !== false;
    const threshold = this.config.threshold ?? 0;
    const negColor = this.config.negativeColor;

    /**
     * Ranked updates (dataSorting.matchByName) key the join by point name so a
     * bar keeps its element across rank changes and visibly slides to its new
     * slot; otherwise the join stays positional (by index), the conventional
     * update behaviour.
     */
    const sorting = this.config.dataSorting;
    const keyFn = sorting?.enabled && sorting.matchByName
      ? (d: PointOptions, i: number) => String(d.name ?? i)
      : undefined;

    const bars = keyFn
      ? this.group.selectAll<SVGRectElement, PointOptions>('.katucharts-column').data(data, keyFn)
      : this.group.selectAll<SVGRectElement, PointOptions>('.katucharts-column').data(data);

    const enter = bars.enter().append('rect')
      .attr('class', 'katucharts-column')
      .attr('rx', resolveBorderRadius(this.config.borderRadius))
      .attr('fill', (d, i) => this.getPointColor(d, i, color, negColor, threshold))
      .attr('display', (d: PointOptions) => d.y == null ? 'none' : null)
      .attr('stroke', this.config.borderColor || 'none')
      .attr('stroke-width', this.config.borderWidth ?? 0);

    if (!this.isHorizontal) {
      enter
        .attr('x', d => this.crispCoord(xAxis.getPixelForValue(d.x ?? 0) + barOffset, crisp))
        .attr('width', this.crispSize(barWidth, crisp))
        .attr('y', baseline)
        .attr('height', 0);
    } else {
      enter
        .attr('y', d => this.crispCoord(xAxis.getPixelForValue(d.x ?? 0) + barOffset, crisp))
        .attr('height', this.crispSize(barWidth, crisp))
        .attr('x', baseline)
        .attr('width', 0);
    }

    const merged = enter.merge(bars);
    merged.attr('display', (d: PointOptions) => d.y == null ? 'none' : null);

    if (this.isHorizontal) {
      merged.transition().duration(duration)
        .attr('y', (d) => this.crispCoord(xAxis.getPixelForValue(d.x ?? 0) + barOffset, crisp))
        .attr('height', this.crispSize(barWidth, crisp))
        .attr('x', d => Math.min(baseline, yAxis.getPixelForValue(d.y ?? 0)))
        .attr('width', d => Math.max(Math.abs(yAxis.getPixelForValue(d.y ?? 0) - baseline), minPointLength))
        .attr('fill', (d, i) => this.getPointColor(d, i, color, negColor, threshold));
    } else {
      merged.transition().duration(duration)
        .attr('x', d => this.crispCoord(xAxis.getPixelForValue(d.x ?? 0) + barOffset, crisp))
        .attr('width', this.crispSize(barWidth, crisp))
        .attr('y', d => this.getBarY(d, yAxis, baseline, minPointLength))
        .attr('height', d => this.getBarHeight(d, yAxis, baseline, minPointLength))
        .attr('fill', (d, i) => this.getPointColor(d, i, color, negColor, threshold));
    }

    bars.exit().transition().duration(duration).attr('opacity', 0).remove();

    this.attachHoverEffects(this.group.selectAll('.katucharts-column'), data);
    if (sorting?.enabled) {
      this.animateSortedDataLabels(data, barWidth, barOffset, duration);
    } else {
      this.group.selectAll('.katucharts-data-labels').remove();
      this.renderColumnDataLabels(data, barWidth, barOffset, baseline);
    }
  }

  /**
   * Animated data-label pass for ranked (dataSorting) updates. Labels are
   * keyed by point name so each one slides with its bar to its new rank, and
   * plain numeric labels tween through intermediate values while moving — the
   * classic bar-race treatment. Labels produced by a formatter/format string
   * still slide but swap their text at once, since arbitrary formatters can't
   * be interpolated safely.
   */
  private animateSortedDataLabels(
    data: PointOptions[], barWidth: number, barOffset: number, duration: number
  ): void {
    const dlConfig = this.config.dataLabels;
    if (!dlConfig?.enabled) {
      this.group.selectAll('.katucharts-data-labels').remove();
      return;
    }

    const { xAxis, yAxis, plotArea } = this.context;
    const horizontal = this.isHorizontal;
    const plotW = plotArea.width;
    const hasFormatter = !!(dlConfig.formatter || dlConfig.format);

    let labelsGroup = this.group.selectAll<SVGGElement, unknown>('.katucharts-data-labels');
    if (labelsGroup.empty()) {
      labelsGroup = this.group.append('g').attr('class', 'katucharts-data-labels katucharts-data-label') as any;
    }

    /**
     * Labels drawn by the static pass (initial render) carry no bound data, so
     * they can't participate in a keyed join — the key accessor would read
     * `undefined`. They are cleared once here; from this update on, every label
     * is data-bound and animates with its bar.
     */
    labelsGroup.selectAll<SVGTextElement, PointOptions>('text')
      .filter(function () { return (this as any).__data__ === undefined; })
      .remove();

    const visible = data.filter(d => d.y != null);
    const baseline = yAxis.getPixelForValue(this.config.threshold ?? 0);
    const growsBack = (d: PointOptions): boolean => yAxis.getPixelForValue(d.y ?? 0) < baseline;
    const labelX = (d: PointOptions): number => {
      if (horizontal) {
        const end = yAxis.getPixelForValue(d.y ?? 0);
        return (growsBack(d) ? Math.max(end - 6, 4) : Math.min(end + 6, plotW - 4)) + (dlConfig.x ?? 0);
      }
      return xAxis.getPixelForValue(d.x ?? 0) + barOffset + barWidth / 2 + (dlConfig.x ?? 0);
    };
    const labelY = (d: PointOptions): number => {
      if (horizontal) {
        return xAxis.getPixelForValue(d.x ?? 0) + barOffset + barWidth / 2 + (dlConfig.y ?? 0);
      }
      return yAxis.getPixelForValue(d.y ?? 0) + (dlConfig.y ?? -10);
    };

    const labels = labelsGroup
      .selectAll<SVGTextElement, PointOptions>('text')
      .data(visible, ((d: PointOptions | undefined, i: number) => String(d?.name ?? i)) as any);

    const self = this;
    const entering = labels.enter().append('text')
      .attr('x', d => labelX(d))
      .attr('y', d => labelY(d))
      .attr('text-anchor', d => (horizontal ? (growsBack(d) ? 'end' : 'start') : 'middle'))
      .attr('dominant-baseline', 'central')
      .attr('opacity', 0)
      .each(function (d, i) {
        const { text, htmlColor } = self.resolveDataLabelText(d, i, dlConfig);
        const node = select(this);
        node.text(text).attr('data-value', d.y ?? 0);
        self.applyDataLabelStyle(node as any, dlConfig, htmlColor);
      });

    entering.transition().duration(duration).attr('opacity', 1);

    labels.transition().duration(duration)
      .attr('x', d => labelX(d))
      .attr('y', d => labelY(d))
      .attr('text-anchor', d => (horizontal ? (growsBack(d) ? 'end' : 'start') : 'middle'))
      .attr('opacity', 1)
      .tween('text', function (d) {
        const node = this;
        const i = visible.indexOf(d);
        if (hasFormatter) {
          const { text } = self.resolveDataLabelText(d, i, dlConfig);
          node.textContent = text;
          node.setAttribute('data-value', String(d.y ?? 0));
          return () => undefined;
        }
        const prev = parseFloat(node.getAttribute('data-value') || '0');
        const next = correctFloat(d.y ?? 0);
        const decimals = (String(next).split('.')[1] || '').length;
        return (t: number) => {
          const current = prev + (next - prev) * t;
          node.textContent = current.toFixed(decimals);
          node.setAttribute('data-value', String(t === 1 ? next : current));
        };
      });

    labels.exit().transition().duration(duration).attr('opacity', 0).remove();
  }

  private updateStackedBars(duration: number): void {
    const { xAxis, yAxis, plotArea } = this.context;
    const color = this.getColor();
    const data = this.data;
    const { barWidth, barOffset, baseline } = this.computeBarGeometry();
    const crisp = this.config.crisp !== false;
    const borderRadius = resolveBorderRadius(this.config.borderRadius);
    const minPointLength = this.config.minPointLength ?? 0;

    const { top: getStackedY, base: getStackedBase } = stackedValues(this.context, this.config);
    this.assignStackTotals(data);

    const totalSeries = this.context.totalSeriesOfType || 1;
    const seriesIdx = this.context.indexInType || 0;
    const isTop = seriesIdx === totalSeries - 1;
    const isBottom = seriesIdx === 0;
    const r = borderRadius;

    const bars = this.group.selectAll<SVGPathElement, PointOptions>('.katucharts-column')
      .data(data);

    bars.each((d: PointOptions, i: number, nodes: ArrayLike<SVGPathElement>) => {
      const el = select(nodes[i]);
      const newP = this.computeStackedRectParams(d, data, barWidth, barOffset, getStackedY, getStackedBase, crisp, minPointLength);
      const oldP: RectParams = (d as any)._rectParams || newP;
      (d as any)._rectParams = newP;

      el.transition().duration(duration)
        .attrTween('d', () => {
          const iX = interpolate(oldP.x, newP.x);
          const iY = interpolate(oldP.y, newP.y);
          const iW = interpolate(oldP.w, newP.w);
          const iH = interpolate(oldP.h, newP.h);
          return (t: number) => this.rectParamsToPath(
            { x: iX(t), y: iY(t), w: iW(t), h: iH(t) }, r, isTop, isBottom
          );
        })
        .attr('fill', this.getPointColor(d, i, color));
    });

    bars.enter().append('path')
      .attr('class', 'katucharts-column')
      .attr('stroke', (d: any) => d.borderColor || this.config.borderColor || this.autoBorderColor())
      .attr('stroke-width', (d: any) => d.borderWidth ?? this.config.borderWidth ?? 1)
      .attr('fill', (d: PointOptions, i: number) => this.getPointColor(d, i, color))
      .each((d: PointOptions, i: number, nodes: ArrayLike<SVGPathElement>) => {
        const endP = this.computeStackedRectParams(d, data, barWidth, barOffset, getStackedY, getStackedBase, crisp, minPointLength);
        (d as any)._rectParams = endP;
        select(nodes[i]).attr('d', this.rectParamsToPath(endP, r, isTop, isBottom));
      });

    bars.exit().transition().duration(duration).attr('opacity', 0).remove();

    this.group.selectAll('.katucharts-data-labels').remove();
    this.attachHoverEffects(this.group.selectAll('.katucharts-column'), data);
    this.renderColumnDataLabels(data, barWidth, barOffset, baseline, getStackedY, getStackedBase);
  }

  getPointRange(): number | undefined {
    const configured = this.config.pointRange;
    return configured !== undefined && configured > 0 ? configured : closestPointRange(this.data);
  }

  /** Pixels available to all the bars that share one x value. */
  protected getSlotWidth(): number {
    return pointSlotWidth(this.context, this.data, this.config.pointRange);
  }

  /** Pixels from the centre of an x value to the centre of this series' bar there. */
  getBarCenterOffset(): number {
    const { barOffset, barWidth } = this.computeBarGeometry();
    return barOffset + barWidth / 2;
  }

  protected computeBarGeometry() {
    const { yAxis, plotArea } = this.context;
    const stacked = !!this.config.stacking;
    const grouping = this.config.grouping !== false;
    const totalInGroup = grouping
      ? ((stacked ? this.context.stackGroupCount : this.context.totalSeriesOfType) || 1) : 1;
    const indexInGroup = grouping
      ? ((stacked ? this.context.stackGroupIndex : this.context.indexInType) || 0) : 0;
    const groupPadding = this.config.groupPadding ?? 0.2;
    const pointPadding = this.config.pointPadding ?? 0.1;

    const groupWidth = this.getSlotWidth();

    const effectiveGroupPadding = stacked ? 0 : groupPadding;
    const effectivePointPadding = stacked && totalInGroup === 1 ? 0 : pointPadding;

    /**
     * The group's usable span (band minus group padding), and the per-series
     * slot carved from it. The auto width fills that slot minus point padding.
     */
    const usableGroup = groupWidth * (1 - effectiveGroupPadding * 2);
    let seriesSpacing = usableGroup / totalInGroup;
    const autoBarWidth = seriesSpacing * (1 - effectivePointPadding * 2);
    let barWidth: number;
    if (this.config.pointWidth !== undefined) {
      /**
       * Honor an explicit `pointWidth` literally — the bar keeps its configured
       * thickness even when many categories pack the axis tighter than that
       * width. Shrinking it to fit the band collapses dense charts into
       * unreadable slivers, which defeats the point of a fixed width. Only an
       * axis-length bound guards against a runaway value exceeding the plot.
       */
      const axisExtent = this.isHorizontal ? plotArea.height : plotArea.width;
      barWidth = Math.min(this.config.pointWidth, axisExtent);
    } else {
      barWidth = autoBarWidth;
    }

    if (this.config.maxPointWidth !== undefined) {
      barWidth = Math.min(barWidth, this.config.maxPointWidth);
    }

    /**
     * Keep a gap between adjacent category bands even when an explicit pointWidth
     * makes the whole group (bars + inter-series spacing) wider than the band —
     * otherwise dense charts pack the rows edge to edge with no breathing room.
     * The bar and the spacing are scaled down together so the grouped layout is
     * preserved, just tightened to leave ~the band's GROUP_FILL fraction filled.
     */
    if (!this.config.centerInCategory) {
      const GROUP_FILL = 0.82;
      const maxExtent = groupWidth * GROUP_FILL;
      const groupExtent = seriesSpacing * (totalInGroup - 1) + barWidth;
      if (groupExtent > maxExtent) {
        const f = maxExtent / groupExtent;
        barWidth *= f;
        seriesSpacing *= f;
      }
    }

    let barOffset: number;
    if (this.config.centerInCategory) {
      barOffset = -barWidth / 2;
    } else {
      /**
       * Centre the group of series in the band, then centre each bar on its own
       * slot. Keeps the group balanced around the category tick at any width.
       */
      const center = -seriesSpacing * (totalInGroup - 1) / 2 + seriesSpacing * indexInGroup;
      barOffset = center - barWidth / 2;
    }
    const baseline = yAxis.getPixelForValue(this.config.threshold ?? 0);

    return { barWidth, barOffset, baseline, groupWidth };
  }

  protected getPointColor(
    d: PointOptions, i: number, seriesColor: string,
    negativeColor?: string, threshold?: number
  ): string {
    if (d.color) return d.color;
    if (this.config.colorByPoint) {
      const palette = this.config.colors || this.context.colors;
      return palette[i % palette.length];
    }
    if (negativeColor && (d.y ?? 0) < (threshold ?? 0)) {
      return negativeColor;
    }
    return seriesColor;
  }

  protected renderColumnDataLabels(
    data: PointOptions[], barWidth: number, barOffset: number, baseline: number,
    getStackedY?: (d: PointOptions) => number, getStackedBase?: (d: PointOptions) => number
  ): void {
    const dlConfig = this.config.dataLabels;
    if (!dlConfig?.enabled) return;

    const { xAxis, yAxis } = this.context;
    const stacked = !!getStackedY;
    /**
     * Stacked columns place their value inside each segment (centred) by default,
     * matching the conventional behaviour; unstacked columns label past the bar's end.
     */
    const inside = dlConfig.inside ?? stacked;

    const plotW = this.context.plotArea.width;
    const segEnd = (d: PointOptions): number =>
      getStackedY ? yAxis.getPixelForValue(getStackedY(d)) : yAxis.getPixelForValue(d.y ?? 0);
    const segStart = (d: PointOptions): number =>
      getStackedBase ? yAxis.getPixelForValue(getStackedBase(d)) : baseline;

    /**
     * Horizontal-bar value labels sit just outside the bar's end, and flip to
     * the inside (right-aligned) when there's no room left before the plot edge
     * — so a near-100% bar's label stays readable instead of overflowing/clipping.
     */
    const horizontalPlacement = (this.isHorizontal && !inside)
      ? (d: PointOptions, _i: number, textWidth: number) => {
          const end = segEnd(d);
          const outsidePad = 6;
          const insidePad = 10;
          if (end < baseline) {
            return end - outsidePad - textWidth >= 0
              ? { x: end - outsidePad, anchor: 'end' as const }
              : { x: Math.min(end + insidePad, plotW - textWidth - 2), anchor: 'start' as const };
          }
          if (end + outsidePad + textWidth <= plotW) {
            return { x: end + outsidePad, anchor: 'start' as const };
          }
          const x = Math.max(end - insidePad, textWidth + 2);
          return { x, anchor: 'end' as const };
        }
      : undefined;

    this.renderDataLabels(
      data,
      (d) => {
        if (this.isHorizontal) {
          return inside ? (segEnd(d) + segStart(d)) / 2 : segEnd(d) - 5;
        }
        return xAxis.getPixelForValue(d.x ?? 0) + barOffset + barWidth / 2;
      },
      (d) => {
        if (this.isHorizontal) {
          return xAxis.getPixelForValue(d.x ?? 0) + barOffset + barWidth / 2;
        }
        return inside ? (segEnd(d) + segStart(d)) / 2 : segEnd(d);
      },
      horizontalPlacement,
      (d) => {
        if (this.isHorizontal || inside) return 0;
        /** A bar that hangs from its baseline takes the label under its end, if it fits in the plot. */
        const end = segEnd(d);
        const { height } = this.context.plotArea;
        return end > baseline && end + 2 * LABEL_GAP <= height ? LABEL_GAP : -LABEL_GAP;
      }
    );
  }

  protected attachHoverEffects(bars: any, data: PointOptions[]): void {
    if (this.config.enableMouseTracking === false) return;

    const { xAxis, yAxis } = this.context;
    const isStacked = !!this.config.stacking;
    const brightness = this.config.states?.hover?.brightness ?? (isStacked ? 0.2 : 0.1);
    const hoverColor = this.config.states?.hover?.color;
    const hoverBorderColor = this.config.states?.hover?.borderColor;
    const hoverBorderWidth = this.config.states?.hover?.borderWidth;

    bars
      .style('cursor', this.config.cursor || 'pointer')
      .on('mouseover', (event: MouseEvent, d: PointOptions) => {
        const target = event.currentTarget as SVGRectElement;
        const origFill = target.getAttribute('fill') || '';

        target.setAttribute('data-orig-fill', origFill);
        const targetSel = select(target).interrupt('hover');
        const tween = targetSel.transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER);
        if (hoverColor) {
          tween.style('fill', hoverColor);
        } else {
          tween.style('fill', brightenColor(origFill, brightness));
        }
        if (hoverBorderColor) tween.style('stroke', hoverBorderColor);
        if (hoverBorderWidth !== undefined) tween.style('stroke-width', String(hoverBorderWidth));
        target.style.filter = 'drop-shadow(0 1px 3px rgba(0,0,0,0.2))';

        if (isStacked) {
          const allSeries = this.context.allSeries;
          if (allSeries) {
            for (const other of allSeries) {
              if (other.visible && (other as any).config?.stacking) {
                (other as any).group?.selectAll('.katucharts-column')
                  .filter(function(this: SVGElement) { return this !== target; })
                  .interrupt('stackDim')
                  .transition('stackDim').duration(HOVER_INACTIVE_DURATION).ease(EASE_HOVER)
                  .attr('opacity', 0.3);
              }
            }
          }
          target.setAttribute('data-orig-stroke', target.getAttribute('stroke') || '');
          target.setAttribute('data-orig-stroke-width', target.getAttribute('stroke-width') || '');
          tween.style('stroke', '#ffffff').style('stroke-width', '2');
        }

        const i = data.indexOf(d);
        const cx = xAxis.getPixelForValue(d.x ?? 0);
        const cy = yAxis.getPixelForValue(stackedValues(this.context, this.config).top(d));
        const inv = this.context.inverted;
        this.context.events.emit('point:mouseover', {
          point: d, index: i, series: this, event,
          plotX: inv ? cy : cx, plotY: inv ? cx : cy,
        });
        d.events?.mouseOver?.call(d, event);
        this.config.point?.events?.mouseOver?.call(d, event);
      })
      .on('mouseout', (event: MouseEvent, d: PointOptions) => {
        const target = event.currentTarget as SVGRectElement;
        const origFill = target.getAttribute('data-orig-fill') || '';
        const targetSel = select(target).interrupt('hover');
        const tween = targetSel.transition('hover').duration(HOVER_DURATION).ease(EASE_HOVER);
        tween.style('fill', origFill);
        target.style.filter = '';

        if (isStacked) {
          const allSeries = this.context.allSeries;
          if (allSeries) {
            for (const other of allSeries) {
              if (other.visible && (other as any).config?.stacking) {
                (other as any).group?.selectAll('.katucharts-column')
                  .interrupt('stackDim')
                  .transition('stackDim').duration(HOVER_INACTIVE_DURATION).ease(EASE_HOVER)
                  .attr('opacity', 1);
              }
            }
          }
          tween
            .style('stroke', target.getAttribute('data-orig-stroke') || '')
            .style('stroke-width', target.getAttribute('data-orig-stroke-width') || '');
        } else {
          tween.style('stroke', '').style('stroke-width', '');
        }

        tween.on('end', () => {
          if (!target.matches(':hover')) {
            target.style.fill = '';
          }
        });

        const i = data.indexOf(d);
        this.context.events.emit('point:mouseout', { point: d, index: i, series: this, event });
        d.events?.mouseOut?.call(d, event);
        this.config.point?.events?.mouseOut?.call(d, event);
      })
      .on('click', (event: MouseEvent, d: PointOptions) => {
        const i = data.indexOf(d);
        if (!this.firePointClick(d, i, event)) return;

        const target = event.currentTarget as SVGRectElement;
        const sel = select(target);
        this.handlePointSelect(sel, d, i, event);
      });
  }
}

export class BarChart extends ColumnChart {
  protected get isHorizontal(): boolean {
    return true;
  }

  getPointRange(): number | undefined {
    return undefined;
  }

  protected getSlotWidth(): number {
    const bandwidth = (this.context.xAxis as { getBandwidth?: () => number }).getBandwidth?.();
    return bandwidth ?? this.context.plotArea.height / Math.max(this.data.length, 1);
  }
}
