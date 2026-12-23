/**
 * Owns the cartesian-axis coordination concern: computing axis domains from the
 * visible series (including stacking and bubble-radius padding), rendering the
 * axes into the axis group, wiring category-tick hover highlighting, and syncing
 * tooltip categories. Extracted from `Chart`; it reaches the chart's current
 * state through a narrow host interface and mutates the axis instances in place
 * (the chart still owns the `xAxes`/`yAxes` arrays).
 */

import { select, type Selection } from 'd3-selection';
import 'd3-transition';
import type { SVGRenderer } from '../core/SVGRenderer';
import type { EventBus } from '../core/EventBus';
import type { Tooltip } from '../components/Tooltip';
import type { InternalConfig } from '../types/options';
import type { LayoutResult, SideSpace } from '../layout/LayoutEngine';
import { categoryLabelCap } from '../layout/LayoutEngine';
import type { BaseSeries } from '../series/BaseSeries';
import type { AxisInstance } from './Axis';
import { NO_AXES_TYPES, ZERO_BASE_TYPES, isNonCartesianChart } from '../core/chartTypes';
import { stackKey, accumulateSignedStackTotals } from '../core/StackComputer';
import { deepEqual } from '../core/userOptions';
import { arrayMin } from '../utils/math';

/** Gap between an axis and the next one outward on the same side. */
const AXIS_GAP = 8;

type AxisGroup = ReturnType<SVGRenderer['createGroup']>;

export interface AxisHost {
  getOptions(): InternalConfig;
  getLayout(): LayoutResult;
  getSeriesInstances(): BaseSeries[];
  getXAxes(): AxisInstance[];
  getYAxes(): AxisInstance[];
  getAxisGroup(): AxisGroup;
  getEvents(): EventBus;
  getTooltip(): Tooltip | null;
  /** Widens the chart margins to fit the vertical axes. Updates the plot area in place. */
  fitAxisSpace(space: SideSpace): void;
}

function smallestPositive(series: BaseSeries[], fallback: number): number {
  let smallest = Infinity;
  for (const s of series) {
    for (const d of s.data as any[]) {
      for (const v of [d.y, d.low, d.high, d.open, d.close]) {
        if (typeof v === 'number' && v > 0 && v < smallest) smallest = v;
      }
    }
  }
  return isFinite(smallest) ? smallest : fallback;
}

export class AxisCoordinator {
  /** What the axes on screen were drawn from. */
  private drawn: unknown[] | null = null;
  /** Tick labels waiting for the pointer to get their hover areas. */
  private bareTicks: Selection<SVGGElement, any, any, any> | null = null;
  /** Undoes the highlight of the tick label under the pointer. */
  private leaveTick: (() => void) | null = null;

  constructor(private host: AxisHost) {}

  updateTooltipCategories(): void {
    const tooltip = this.host.getTooltip();
    if (!tooltip) return;
    const xAxis = this.host.getXAxes()[0];
    if (xAxis && (xAxis.config.type === 'category' || xAxis.config.categories)) {
      tooltip.setCategories(xAxis.config.categories || []);
    }
    tooltip.setDatetimeAxis(!!xAxis && xAxis.config.type === 'datetime');
  }

  updateAxesDomains(): void {
    const noAxesTypes = NO_AXES_TYPES;
    const options = this.host.getOptions();
    const layout = this.host.getLayout();
    const seriesInstances = this.host.getSeriesInstances();
    const xAxes = this.host.getXAxes();
    const yAxes = this.host.getYAxes();
    const inverted = !!options.chart.inverted;

    for (let ai = 0; ai < xAxes.length; ai++) {
      const axis = xAxes[ai];

      if (axis.config.type === 'category' || (axis.config.categories && axis.config.categories.length > 0)) {
        const relatedSeries = seriesInstances.filter(
          (s, si) => s.visible && options.series[si]._xAxisIndex === ai && !noAxesTypes.has(s.config._internalType)
        );
        const cats = (axis.config.categories && axis.config.categories.length > 0 ? axis.config.categories : null)
          || (relatedSeries.length > 0 ? relatedSeries[0].getCategories() : undefined);
        if (cats && cats.length > 0) {
          axis.updateDomain(cats);
          axis.dataMin = 0;
          axis.dataMax = cats.length - 1;
          this.applyUserExtremes(axis);
        }
        continue;
      }

      const relatedSeries = seriesInstances.filter(
        (s, si) => s.visible && options.series[si]._xAxisIndex === ai && !noAxesTypes.has(s.config._internalType)
      );

      if (relatedSeries.length === 0) continue;

      let xMin = Infinity, xMax = -Infinity;
      for (const s of relatedSeries) {
        const ext = s.getDataExtents();
        xMin = Math.min(xMin, ext.xMin);
        xMax = Math.max(xMax, ext.xMax);
      }
      if (isFinite(xMin) && isFinite(xMax)) {
        const xConfigs = options.series.filter(
          (cfg, si) => seriesInstances[si]?.visible && cfg._xAxisIndex === ai && !noAxesTypes.has(cfg._internalType)
        );
        const bubblePad = this.computeBubbleRadiusPadding(xConfigs, inverted ? layout.plotArea.height : layout.plotArea.width);
        axis.pointRange = this.resolvePointRange(axis, relatedSeries, xMax - xMin);
        axis.updateDomain({
          pointPadding: (axis.pointRange ?? 0) / 2,
          min: xMin,
          max: xMax,
          extraMinPadding: bubblePad,
          extraMaxPadding: bubblePad,
        });
        axis.dataMin = xMin;
        axis.dataMax = xMax;
        this.applyUserExtremes(axis);
      }
    }

    for (let ai = 0; ai < yAxes.length; ai++) {
      const axis = yAxes[ai];
      const relatedConfigs = options.series.filter(
        (cfg, si) => seriesInstances[si]?.visible && cfg._yAxisIndex === ai && !noAxesTypes.has(cfg._internalType)
      );
      const relatedSeries = seriesInstances.filter(
        (s, si) => s.visible && options.series[si]._yAxisIndex === ai && !noAxesTypes.has(s.config._internalType)
      );

      if (relatedSeries.length === 0) continue;

      let yMin = Infinity, yMax = -Infinity;

      const stackPos = new Map<string, Map<number | string, number>>();
      const stackNeg = new Map<string, Map<number | string, number>>();
      for (let si = 0; si < relatedSeries.length; si++) {
        const s = relatedSeries[si];
        const cfg = relatedConfigs[si];
        if (cfg?.stacking) {
          const key = stackKey(cfg);
          if (!stackPos.has(key)) { stackPos.set(key, new Map()); stackNeg.set(key, new Map()); }
          accumulateSignedStackTotals(s.data, stackPos.get(key)!, stackNeg.get(key)!);
        } else {
          const ext = s.getDataExtents();
          yMin = Math.min(yMin, ext.yMin);
          yMax = Math.max(yMax, ext.yMax);
        }
      }

      const hasPercentStacking = relatedConfigs.some(cfg => cfg?.stacking === 'percent');
      const hasNegativeStack = [...stackNeg.values()].some(m => [...m.values()].some(v => v < 0));
      if (hasPercentStacking) {
        yMin = hasNegativeStack ? -100 : 0;
        yMax = 100;
      } else {
        for (const key of stackPos.keys()) {
          for (const v of stackPos.get(key)!.values()) yMax = Math.max(yMax, v, 0);
          for (const v of stackNeg.get(key)!.values()) yMin = Math.min(yMin, v, 0);
        }
        // Stacks grow from the zero baseline. An all-positive stack has no
        // negative sums, so without this yMin stayed Infinity and, when the
        // user set yAxis.min (which skips the zero-base widening below), the
        // domain was never computed and the axis fell back to 0..1.
        if (stackPos.size > 0) {
          yMin = Math.min(yMin, 0);
          yMax = Math.max(yMax, 0);
        }
      }

      const hasZeroBaseSeries = relatedConfigs.some(cfg => ZERO_BASE_TYPES.has(cfg._internalType));
      if (hasZeroBaseSeries && axis.config.min === undefined) {
        yMin = Math.min(yMin, 0);
        yMax = Math.max(yMax, 0);
      }

      /** Zero has no place on a logarithmic axis, so it starts from the smallest value it can show. */
      if (axis.config.type === 'logarithmic' && yMin <= 0 && yMax > 0) yMin = smallestPositive(relatedSeries, yMax);

      if (isFinite(yMin) && isFinite(yMax)) {
        const bubblePad = this.computeBubbleRadiusPadding(relatedConfigs, inverted ? layout.plotArea.width : layout.plotArea.height);
        axis.updateDomain({
          min: yMin,
          max: yMax,
          extraMinPadding: bubblePad,
          extraMaxPadding: bubblePad,
          exact: hasPercentStacking,
        });
        axis.dataMin = yMin;
        axis.dataMax = yMax;
        this.applyUserExtremes(axis);
      }
    }

    this.arrangeAxes();
  }

  /**
   * Resolves the ticks of every axis, then gives the axes the room their labels
   * and titles need: the side margins grow when the labels are wider than the
   * layout assumed, and axes sharing a side are placed one after the other.
   */
  private arrangeAxes(): void {
    const nonCartesian = isNonCartesianChart(this.host.getOptions().series);
    const xAxes = this.host.getXAxes();
    const yAxes = this.host.getYAxes();
    const axes = [...xAxes, ...yAxes];
    axes.forEach(axis => {
      const isX = xAxes.includes(axis);
      axis.hidden = nonCartesian || (axis.config.showEmpty === false && !this.hasSeriesForAxis(axis, isX));
      axis.onTicksRendered = axis === xAxes[0] ? group => this.setupAxisLabelHover(group) : undefined;
    });
    if (nonCartesian) return;

    /** Wider margins can change the ticks (a shorter plot gets fewer), so one more pass may follow. */
    for (let pass = 0; pass < 2; pass++) {
      const layout = this.host.getLayout();
      axes.forEach(axis => axis.prepareTicks(layout.plotArea));
      const left = this.placeSideAxes(axes.filter(a => a.isVertical() && !a.config.opposite));
      const right = this.placeSideAxes(axes.filter(a => a.isVertical() && a.config.opposite));
      const grow = (needed: number, available: number, fixed: boolean) => !fixed && needed > available + 0.5;
      const growLeft = grow(left, layout.sideSpace.left, layout.sideSpace.leftFixed);
      const growRight = grow(right, layout.sideSpace.right, layout.sideSpace.rightFixed);
      if (!growLeft && !growRight) break;
      this.host.fitAxisSpace({
        left: growLeft ? left : layout.sideSpace.left,
        right: growRight ? right : layout.sideSpace.right,
      });
    }

    const { bandOffsets, plotArea } = this.host.getLayout();
    axes.filter(axis => !axis.isVertical())
      .forEach((axis, i) => { axis.sideOffset = bandOffsets[i] ?? 0; });
    axes.forEach(axis => axis.prepareTicks(plotArea));
  }

  /**
   * Stacks the axes of one side outward and returns the room they take. Axes
   * that cover different vertical bands (stock panes) sit side by side at the
   * plot edge, and a configured `offset` is used as it is.
   */
  private placeSideAxes(axes: AxisInstance[]): number {
    const cap = categoryLabelCap(this.host.getLayout().chartWidth);
    const placed: { top: number; bottom: number; edge: number }[] = [];
    let total = 0;
    for (const axis of axes) {
      const space = axis.measureSideSpace(cap);
      const band = axis.config.isX ? { top: 0, height: Infinity } : axis.getPaneBand();
      const bottom = band.top + band.height;
      const inner = placed.filter(p => p.top < bottom - 1 && band.top < p.bottom - 1);
      const automatic = inner.reduce((edge, p) => Math.max(edge, p.edge + AXIS_GAP), 0);
      axis.sideOffset = axis.config.offset ?? automatic;
      if (space <= 0) continue;
      const edge = axis.sideOffset + space;
      placed.push({ top: band.top, bottom, edge });
      total = Math.max(total, edge);
    }
    return total;
  }

  /**
   * A range set by zoom, pan or `setExtremes` replaces the padded data domain
   * exactly. A missing end falls back to the data-derived domain.
   */
  private applyUserExtremes(axis: AxisInstance): void {
    if (!axis.hasUserExtremes()) return;
    const current = axis.getExtremes();
    axis.applyUserExtremes(axis.userMin ?? current.min, axis.userMax ?? current.max);
  }

  /** Closest x distance among the bar-like series of an axis; undefined when there are none. */
  private resolvePointRange(axis: AxisInstance, series: BaseSeries[], xSpan: number): number | undefined {
    const ranges = series.map(s => s.getPointRange()).filter((r): r is number => r !== undefined);
    if (ranges.length === 0) return undefined;
    const closest = arrayMin(ranges.filter(r => r > 0), 0);
    return closest || xSpan || (axis.config.type === 'datetime' ? undefined : 1);
  }

  private computeBubbleRadiusPadding(configs: any[], plotSize: number): number {
    const bubbleConfigs = configs.filter(cfg => cfg && cfg._internalType === 'bubble');
    if (bubbleConfigs.length === 0 || plotSize <= 0) return 0;
    const plotArea = this.host.getLayout().plotArea;
    let maxRadius = 0;
    for (const cfg of bubbleConfigs) {
      const ms = (cfg as any).maxSize;
      let r: number;
      if (typeof ms === 'number') r = ms;
      else if (typeof ms === 'string' && ms.endsWith('%')) {
        r = Math.min(plotArea.width, plotArea.height) * parseFloat(ms) / 100 / 2;
      } else r = 30;
      maxRadius = Math.max(maxRadius, r);
    }
    return maxRadius / Math.max(plotSize - 2 * maxRadius, 1);
  }

  /** Draws the axes again unless that would only repeat what is on screen. */
  refreshAxes(): void {
    if (!this.drawn || !deepEqual(this.drawn, this.drawInputs())) this.renderAxes();
  }

  /** Has the next draw include the axes, whether they changed or not. */
  invalidate(): void {
    this.drawn = null;
  }

  private drawInputs(): unknown[] {
    const { plotArea } = this.host.getLayout();
    return [{ ...plotArea }, ...[...this.host.getXAxes(), ...this.host.getYAxes()].map(axis => axis.drawInputs())];
  }

  renderAxes(): void {
    this.drawn = this.drawInputs();
    this.bareTicks = null;
    /** A label removed from under the pointer never gets its mouseout. */
    this.leaveTick?.();
    const axisGroup = this.host.getAxisGroup();
    const layout = this.host.getLayout();
    axisGroup.selectAll('*').remove();
    /** Plot line labels raised above the series by the previous render. */
    const plotGroup = (axisGroup.node() as SVGGElement).parentNode as SVGGElement | null;
    if (plotGroup) select(plotGroup).selectChildren('[data-axis]').remove();

    for (const axis of [...this.host.getXAxes(), ...this.host.getYAxes()]) {
      axis.render(axisGroup as any, layout.plotArea);
    }
  }

  private setupAxisLabelHover(xAxisGroup: Selection<SVGGElement, unknown, null, undefined>): void {
    const tickGroups = xAxisGroup.selectAll<SVGGElement, any>('.tick');
    const svg = xAxisGroup.node()?.ownerSVGElement;
    this.bareTicks = tickGroups;
    /** Measuring the labels forces a layout, so it waits until the pointer can reach them. */
    if (svg) select(svg).on('pointermove.ticks pointerdown.ticks mousemove.ticks', () => this.addTickAreas());

    const { host } = this;
    const events = host.getEvents();
    /** Marks of the hovered label's series, with their own opacity. */
    const dimmed = new Map<SVGElement, string | null>();
    const leave = () => {
      this.leaveTick = null;
      dimmed.forEach((opacity, el) => {
        select(el).interrupt('tickDim').attr('opacity', opacity).attr('filter', null);
      });
      dimmed.clear();
      events.emit('point:mouseout', { point: {}, index: -1, series: null, event: null });
    };
    const enter = () => { this.leaveTick = leave; };
    tickGroups
      .style('cursor', 'pointer')
      .on('mouseover', function (_event: MouseEvent) {
        const options = host.getOptions();
        const seriesInstances = host.getSeriesInstances();
        const yAxes = host.getYAxes();
        const xAxis = host.getXAxes()[0];
        const tickValue = (this as any).__data__;
        const catIndex = typeof tickValue === 'string'
          ? (xAxis.config.categories?.indexOf(tickValue) ?? -1)
          : typeof tickValue === 'number' ? tickValue : -1;

        if (catIndex < 0) return;
        enter();

        const inv = !!options.chart.inverted;
        const rawX = xAxis.getPixelForValue(tickValue);
        const matchingPoints: any[] = [];

        for (const series of seriesInstances) {
          if (!series.visible) continue;
          const point = series.data.find((d: any) => (d.x ?? 0) === catIndex);
          if (point && point.y !== null && point.y !== undefined) {
            const yAxis = yAxes[0];
            const rawY = yAxis.getPixelForValue(point.y ?? 0);
            matchingPoints.push({
              point,
              series,
              plotX: inv ? rawY : rawX,
              plotY: inv ? rawX : rawY,
            });
          }
        }

        if (matchingPoints.length > 0) {
          const first = matchingPoints[0];
          events.emit('point:mouseover', {
            point: { ...first.point, matchingPoints },
            index: catIndex,
            series: first.series,
            event: _event,
            plotX: first.plotX,
            plotY: first.plotY,
          });
        }

        for (const series of seriesInstances) {
          if (!series.visible) continue;
          const group = (series as any).group;
          if (!group) continue;

          const elements = group.selectAll('.katucharts-column, .katucharts-bar, .katucharts-marker, .katucharts-bubble, .katucharts-scatter-point');
          elements.each(function(this: SVGElement, d: any) {
            const el = select(this);
            if (!dimmed.has(this)) dimmed.set(this, this.getAttribute('opacity'));
            if ((d?.x ?? -1) === catIndex) {
              el.attr('filter', 'brightness(1.15)');
            } else {
              el.transition('tickDim').duration(100).attr('opacity', 0.3);
            }
          });
        }
      })
      .on('mouseout', leave);
  }

  /** Makes the space around each tick label part of what the pointer can hover. */
  private addTickAreas(): void {
    const ticks = this.bareTicks;
    if (!ticks) return;
    this.bareTicks = null;
    /** Read every box before inserting anything: alternating the two forces a layout per tick. */
    const boxes: { text: SVGTextElement; bbox: DOMRect }[] = [];
    ticks.each(function () {
      const text = this.querySelector('text');
      if (!text || text.style.display === 'none') return;
      boxes.push({ text, bbox: text.getBBox() });
    });
    for (const { text, bbox } of boxes) {
      select(text.parentNode as SVGGElement).insert('rect', 'text')
        .attr('x', bbox.x - 4)
        .attr('y', bbox.y - 2)
        .attr('width', bbox.width + 8)
        .attr('height', bbox.height + 4)
        .attr('fill', 'transparent')
        .attr('class', 'katucharts-tick-hitarea');
    }
  }

  private hasSeriesForAxis(axis: AxisInstance, isX: boolean): boolean {
    const options = this.host.getOptions();
    return this.host.getSeriesInstances().some((s, i) => {
      const cfg = options.series[i];
      const idx = isX ? cfg._xAxisIndex : cfg._yAxisIndex;
      return s.visible && idx === axis.config.index;
    });
  }
}
