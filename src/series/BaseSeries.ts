/**
 * Base class for all series types. Defines the template method pattern
 * with shared data labels, selection, clipping, shadow, and inactive state support.
 */

import { pointer, select, type Selection } from 'd3-selection';
import 'd3-transition';
import type { InternalSeriesConfig, SeriesOptions, PointOptions, PlotArea } from '../types/options';
import type { AxisInstance } from '../axis/Axis';
import { EventBus } from '../core/EventBus';
import { OptionsParser } from '../core/OptionsParser';
import { templateFormat, stripHtmlTags } from '../utils/format';
import { correctFloat } from '../utils/math';
import { resolveDashArray } from '../utils/dash';
import {
  ENTRY_DATALABEL_DELAY,
  ENTRY_STAGGER_PER_ITEM,
  HOVER_INACTIVE_DURATION,
  EASE_ENTRY,
  EASE_HOVER,
} from '../core/animationConstants';
import { DEFAULT_CHART_TEXT_SIZE, readableTextColor, parseFontSizePx, measureTextWidth } from '../utils/chartText';

export interface SeriesContext {
  plotArea: PlotArea;
  chartWidth?: number;
  /** The part of `chartWidth` on screen, when the plot scrolls sideways. */
  visibleWidth?: number;
  xAxis: AxisInstance;
  yAxis: AxisInstance;
  colorIndex: number;
  colors: string[];
  events: EventBus;
  chartGroup: Selection<SVGGElement, unknown, null, undefined>;
  plotGroup?: Selection<SVGGElement, unknown, null, undefined>;
  totalSeriesOfType?: number;
  indexInType?: number;
  /** Side-by-side slots at each x value for a stacked column, and the one its stack takes. */
  stackGroupCount?: number;
  stackGroupIndex?: number;
  animate?: boolean;
  /** Positive-side running stack offset, also aliased as the plain offset for all-positive consumers (area/radar). */
  stackOffsets?: Map<number | string, number>;
  /** Running same-sign stack offset for this series, split so diverging stacks (e.g. pyramids) fill opposite sides of zero. */
  stackOffsetsPos?: Map<number | string, number>;
  stackOffsetsNeg?: Map<number | string, number>;
  /** Absolute stack height per category (positive sum + |negative sum|), used as the percent-stacking denominator. */
  stackTotals?: Map<number | string, number>;
  allSeries?: BaseSeries[];
  inverted?: boolean;
  legendConfig?: { align?: string; layout?: string; verticalAlign?: string; [key: string]: any };
  /** Distance from the plot bottom to a horizontal heatmap color axis. */
  colorAxisOffset?: number;
  pane?: { size?: string | number; [key: string]: any };
  /** Chart background — lets labels drawn on it pick a readable color automatically. */
  backgroundColor?: string;
  /** Owning chart, exposed to user callbacks as `series.chart`. */
  chart?: any;
}

/**
 * Clicks already dispatched to a point. A point's own element handler runs
 * before the event bubbles to the shared svg/container listeners, so those use
 * this set to avoid firing the click a second time (for a nearby line point or
 * as a chart click). The finance and bio bundles carry their own copy of this
 * module, so the set lives on `globalThis` for all of them to share.
 */
const HANDLED_CLICKS = Symbol.for('katucharts.handledClicks');
export const handledClicks: WeakSet<Event> = ((globalThis as any)[HANDLED_CLICKS] ??= new WeakSet<Event>());

function defineHidden(target: object, key: string, value: unknown): void {
  try {
    Object.defineProperty(target, key, { value, configurable: true, writable: true, enumerable: false });
  } catch {
    /* frozen user objects: leave them as they are */
  }
}

type AnimatedRedrawFn = (duration?: number) => void;

/** A point in any format the `data` option takes. */
export type PointInput = PointOptions | number | null | [string, number | null] | (number | null)[];

/** What a series asks of the chart that owns it. */
export interface SeriesHost {
  /** `replay` lets the changed series run its entry animation again, as `setData` does. */
  dataChanged(series: BaseSeries, duration: number, replay: boolean): void;
  optionsChanged(series: BaseSeries, options: Partial<InternalSeriesConfig>, redraw: boolean): void;
}

export { DASH_STYLE_MAP, resolveDashArray } from '../utils/dash';

export const STAGGER_MAX_POINTS = 500;

/** Longest wait between the first and the last point of an entry animation. */
const STAGGER_MAX_SPREAD = 500;

export function staggerDelay(index: number, base: number, perItem: number, totalItems: number): number {
  if (totalItems > STAGGER_MAX_POINTS) return base;
  return base + index * Math.min(perItem, STAGGER_MAX_SPREAD / Math.max(totalItems - 1, 1));
}

/** Wait of the last point of an entry animation of `totalItems` points. */
export function staggerSpread(totalItems: number, perItem: number): number {
  return staggerDelay(Math.max(totalItems - 1, 0), 0, perItem, totalItems);
}

export function brightenColor(color: string, amount: number): string {
  const hexMatch = color.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (hexMatch) {
    const r = Math.min(255, parseInt(hexMatch[1], 16) + Math.round(255 * amount));
    const g = Math.min(255, parseInt(hexMatch[2], 16) + Math.round(255 * amount));
    const b = Math.min(255, parseInt(hexMatch[3], 16) + Math.round(255 * amount));
    return `rgb(${r},${g},${b})`;
  }
  const rgbMatch = color.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
  if (rgbMatch) {
    const r = Math.min(255, parseInt(rgbMatch[1]) + Math.round(255 * amount));
    const g = Math.min(255, parseInt(rgbMatch[2]) + Math.round(255 * amount));
    const b = Math.min(255, parseInt(rgbMatch[3]) + Math.round(255 * amount));
    return `rgb(${r},${g},${b})`;
  }
  return color;
}

export abstract class BaseSeries {
  config: InternalSeriesConfig;
  protected context!: SeriesContext;
  protected group!: Selection<SVGGElement, unknown, null, undefined>;
  protected clipId?: string;
  protected selectedPoints: Set<number> = new Set();
  /** What each selected mark looked like before, to put back when it is unselected. */
  private unselectedStyles = new WeakMap<Element, Record<string, string | null>>();
  visible: boolean;
  data: PointOptions[];
  private _cachedExtents: { xMin: number; xMax: number; yMin: number; yMax: number } | null = null;
  private _onVisibilityChange?: AnimatedRedrawFn;
  private _host?: SeriesHost;
  /** The mark under the pointer, on series whose marks listen for themselves. */
  protected hovered: { el: SVGElement; event: MouseEvent } | null = null;
  private _afterAnimateTimer?: ReturnType<typeof setTimeout>;
  /** Counts the changes made to the points, which may stay in the same array. */
  dataVersion = 0;
  /** Visibility chosen through `setVisible`, which outlives config rebuilds. */
  userVisible?: boolean;

  constructor(config: InternalSeriesConfig) {
    this.config = config;
    this.visible = config.visible !== false;
    this.data = config._processedData || [];
  }

  init(context: SeriesContext): void {
    this.context = context;
    this.group = context.chartGroup.append('g')
      .attr('class', `katucharts-series katucharts-series-${this.config._internalType}`)
      .attr('data-series-index', this.config.index);

    if (this.config.opacity !== undefined && this.config.opacity !== 1) {
      this.group.attr('opacity', this.config.opacity);
    }

    if (this.config.zIndex !== undefined) {
      this.group.style('z-index', String(this.config.zIndex));
    }

    if (this.config.className) {
      this.group.classed(this.config.className, true);
    }

    /**
     * Per-series clip is disabled; the chart-level clip on seriesGroup handles clipping.
     * Applying per-series clip causes coordinate issues with transformed plot groups.
     * Use series.clip = true explicitly to opt-in if needed.
     */

    if (this.config.shadow) {
      this.applyShadowFilter();
    }

    if (!this.visible) {
      this.group.style('display', 'none' as any);
    }

    if (this.config.allowPointSelect) {
      this.data.forEach((point, idx) => {
        if (point.selected) {
          this.selectedPoints.add(idx);
        }
      });
    }

    this.group
      .on('mouseenter', () => {
        this.context.events.emit('series:mouseenter', this);
      })
      .on('mouseleave', () => {
        this.context.events.emit('series:mouseleave', this);
      });
  }

  setOnVisibilityChange(fn: AnimatedRedrawFn): void {
    this._onVisibilityChange = fn;
  }

  setHost(host: SeriesHost | undefined): void {
    this._host = host;
  }

  /**
   * Returns the instance to the state of a newly created one with the current
   * config, ready for `init`. The chart does this on a full redraw so the
   * object users hold stays the series on screen.
   */
  reset(): void {
    const { visible } = this;
    const kept = this.viewState();
    this.destroy();
    delete (this as any).context;
    delete (this as any).group;
    this.adoptState(this.config);
    Object.assign(this, kept);
    this.visible = visible;
  }

  /** Fields holding what the reader did to the view (drill level, map position), which a redraw keeps. */
  protected viewState(): object {
    return {};
  }

  /** Takes over a new config. The type's constructor may adjust the config, so it runs on it first. */
  adoptConfig(config: InternalSeriesConfig): void {
    new (this.constructor as new (config: InternalSeriesConfig) => BaseSeries)(config);
    this.config = config;
    this.visible = config.visible !== false;
    this.processData();
  }

  private adoptState(config: InternalSeriesConfig): void {
    const fresh: any = new (this.constructor as new (config: InternalSeriesConfig) => BaseSeries)(config);
    for (const key of Object.keys(fresh)) {
      /** Function fields are handlers bound to their own instance. */
      if (typeof fresh[key] !== 'function') (this as any)[key] = fresh[key];
    }
  }

  processData(): void {
    this.data = this.config._processedData || [];
    this._cachedExtents = null;
  }

  getColor(): string {
    return this.config.color || this.context.colors[this.context.colorIndex % this.context.colors.length];
  }

  /**
   * Readable color for a label drawn on the chart background. An explicit color
   * always wins; otherwise dark ink is used on light backgrounds and switched to
   * light on dark ones (WCAG-based), so labels stay legible under any theme.
   */
  protected autoLabelColor(override?: string): string {
    return readableTextColor(this.context.backgroundColor, override);
  }

  /**
   * Text halo (`text-shadow`) for labels placed over busy fills like maps. The
   * halo contrasts with the label so the outline reads on both light and dark
   * backgrounds instead of glowing white on dark themes. `readableTextColor`
   * returns white only when the background is dark enough to need light text.
   */
  protected labelHalo(): string {
    const halo = this.labelHaloColor();
    return `0 0 3px ${halo}, 0 0 3px ${halo}`;
  }

  /** Single halo color (for SVG `stroke` outlines) that contrasts with the label. */
  protected labelHaloColor(): string {
    return readableTextColor(this.context.backgroundColor) === '#ffffff' ? 'rgba(0,0,0,0.85)' : '#ffffff';
  }

  /**
   * Border/separator color for cells, slices, nodes and point markers. Matches
   * the chart background so adjacent shapes read as clean gaps on any theme —
   * dark gaps on dark backgrounds instead of harsh white grid lines. Falls back
   * to white on transparent/unset backgrounds (the light-theme default).
   */
  protected autoBorderColor(): string {
    const bg = this.context.backgroundColor;
    if (!bg || bg === 'transparent' || bg === 'none') return '#ffffff';
    return bg;
  }

  getMultiLegendItems(): { label: string; color: string; visible?: boolean }[] | null {
    return null;
  }

  /**
   * Toggle the visibility of an individual legend item (for series that expose
   * several via getMultiLegendItems). Returns the item's new visible state, or
   * null when the series doesn't support per-item toggling — in which case the
   * legend falls back to toggling the whole series.
   */
  toggleLegendItem(_index: number): boolean | null {
    return null;
  }

  getLegendSymbolShape(): string | null {
    return null;
  }

  /**
   * Size-reference data for a bubble legend. Returns null for every series
   * type except bubble, which overrides this to report the pixel radius that
   * maps to each reference z value so the legend can draw matching circles.
   */
  getBubbleLegendInfo(): {
    sizeBy: 'area' | 'width';
    color: string;
    ranges: { value: number; radius: number }[];
  } | null {
    return null;
  }

  abstract render(): void;

  /**
   * Animate elements to new positions after axis domain change.
   */
  animateUpdate(duration: number): void {
    this.group.selectAll('*').remove();
    this.render();
  }

  /**
   * Takes marks out of the joins to come while they leave. The hover of one ends
   * here, as an element that is removed gets no mouseout.
   */
  protected retire<E extends SVGElement, D>(exit: Selection<E, D, any, any>): Selection<E, D, any, any> {
    exit.filter(function () { return !!this.style.filter; })
      .each(function () { this.dispatchEvent(new MouseEvent('mouseout')); });
    return exit.on('mouseover mouseout click', null).attr('class', 'katucharts-leaving').style('pointer-events', 'none');
  }

  /** What the tooltip and the crosshair need to know about a mark. */
  protected hoverPoint(d: PointOptions): { point: PointOptions; index: number; plotX: number; plotY: number } {
    return { point: d, index: this.data.indexOf(d), plotX: 0, plotY: 0 };
  }

  /** Where the pointer is on the plot, for the tooltip of a mark too large or too bent to have one place. */
  pointerPosition(event: MouseEvent): { plotX: number; plotY: number } {
    const [plotX, plotY] = pointer(event, this.group.node());
    return { plotX, plotY };
  }

  protected startHover(el: SVGElement, event: MouseEvent): void {
    this.hovered = { el, event };
    this.context.events.emit('point:mouseover', { ...this.hoverPoint(select<SVGElement, PointOptions>(el).datum()), series: this, event });
  }

  /** A mark that stays under the pointer through a redraw gets no new mouseover, though its point may have changed. */
  refreshHover(): void {
    if (!this.hovered) return;
    if (!this.hovered.el.isConnected) return this.endHover();
    const { el, event } = this.hovered;
    this.context.events.emit('point:moved', { ...this.hoverPoint(select<SVGElement, PointOptions>(el).datum()), series: this, event });
  }

  /** Marks removed with their series get no mouseout either. */
  private endHover(): void {
    if (!this.hovered) return;
    const { el, event } = this.hovered;
    this.hovered = null;
    const { point, index } = this.hoverPoint(select<SVGElement, PointOptions>(el).datum());
    this.context.events.emit('point:mouseout', { point, index, series: this, event });
  }

  /** Dashes of a line already on screen, unless its entry is still using them to draw it. */
  protected drawDashes(path: Selection<SVGPathElement, any, any, any>, dashStyle?: string): void {
    if (Number(path.attr('stroke-dashoffset')) > 0) return;
    path.attr('stroke-dasharray', resolveDashArray(dashStyle));
  }

  /**
   * Whether drawing again with the same points, options, scales and stack only
   * repeats what is on screen, so the chart can leave the series as it is.
   */
  get isRepeatable(): boolean {
    return false;
  }

  /**
   * Update context (axes, grouping info) without re-init.
   */
  updateContext(partial: Partial<SeriesContext>): void {
    Object.assign(this.context, partial);
  }

  redraw(): void {
    this.group.selectAll('*').remove();
    this.render();
  }

  setVisible(visible: boolean, animate = true): void {
    this.visible = visible;
    this.userVisible = visible;
    this.config.visible = visible;

    if (visible) {
      this.config.events?.show?.call(this, new Event('show'));
    } else {
      this.config.events?.hide?.call(this, new Event('hide'));
    }

    if (!this.group) return;

    for (const child of this.linkedSeries()) {
      if (child.visible !== visible) child.setVisible(visible, animate);
    }

    const { group } = this;
    /** A hide still running would leave the series out of sight after it is shown again. */
    group.interrupt();
    if (animate && this._onVisibilityChange) {
      if (!visible) {
        group
          .transition().duration(300)
          .attr('opacity', 0)
          .on('end', () => {
            if (!this.visible) group.style('display', 'none' as any);
          });
      } else {
        this.group
          .style('display', '' as any)
          .attr('opacity', 0)
          .transition().duration(300)
          .attr('opacity', this.config.opacity ?? 1);
      }

      this._onVisibilityChange(500);
    } else {
      this.group.style('display', visible ? '' : 'none');
      if (visible) this.group.attr('opacity', this.config.opacity ?? 1);
    }

    this.context.events.emit('series:visibilityChanged', this, visible);
  }

  toggleVisible(): void {
    this.setVisible(!this.visible);
  }

  /** Series bound to this one through `linkedTo` (an id, `:previous` or `:next`), which show and hide with it. */
  private linkedSeries(): BaseSeries[] {
    const all = this.context.allSeries ?? [];
    const masterFrom = (i: number, step: number): BaseSeries | undefined => {
      let at = i + step;
      while (all[at] && all[at].config.linkedTo != null) at += step;
      return all[at];
    };
    return all.filter((s, i) => {
      const { linkedTo } = s.config;
      if (linkedTo == null || s === this) return false;
      if (linkedTo === ':previous') return masterFrom(i, -1) === this;
      if (linkedTo === ':next') return masterFrom(i, 1) === this;
      return this.config.id === linkedTo;
    });
  }

  getDataExtents(): { xMin: number; xMax: number; yMin: number; yMax: number } {
    if (this._cachedExtents) return this._cachedExtents;

    let xMin = Infinity, xMax = -Infinity;
    let yMin = Infinity, yMax = -Infinity;

    for (const point of this.data) {
      if (point.x !== undefined && point.x !== null) {
        if (point.x < xMin) xMin = point.x;
        if (point.x > xMax) xMax = point.x;
      }
      if (point.y !== undefined && point.y !== null) {
        if (point.y < yMin) yMin = point.y;
        if (point.y > yMax) yMax = point.y;
      }
    }

    this._cachedExtents = { xMin, xMax, yMin, yMax };
    return this._cachedExtents;
  }

  /**
   * X distance one point occupies, for series drawn as bars: a linear or date
   * axis keeps half of it free at each end so the outer bars stay inside the
   * plot. 0 when a single point gives no distance; undefined for other series.
   */
  getPointRange(): number | undefined {
    return undefined;
  }

  getCategories(): string[] {
    return this.data
      .filter(p => p.name !== undefined)
      .map(p => p.name!);
  }

  destroy(): void {
    clearTimeout(this._afterAnimateTimer);
    this.endHover();
    this.group?.remove();
  }

  /** Highcharts-style series fields, so `this.name` etc. work in series callbacks. */
  get name(): string | undefined { return this.config.name; }
  get index(): number { return this.config.index; }
  get type(): string { return this.config.type || this.config._internalType; }
  get options(): InternalSeriesConfig { return this.config; }
  get chart(): any { return this.context?.chart; }
  get xAxis(): AxisInstance | undefined { return this.context?.xAxis; }
  get yAxis(): AxisInstance | undefined { return this.context?.yAxis; }

  /**
   * Gives a point the runtime fields Highcharts callbacks read (`this.series`,
   * `this.index`, `this.category`). They are non-enumerable so spreading or
   * serializing the point is unaffected.
   */
  preparePoint(point: PointOptions, index: number): PointOptions {
    if (!point || typeof point !== 'object') return point;
    defineHidden(point, 'series', this);
    if (!Object.prototype.propertyIsEnumerable.call(point, 'index')) defineHidden(point, 'index', index);
    if (!Object.prototype.propertyIsEnumerable.call(point, 'category')) {
      const xAxis: any = this.context?.xAxis;
      const catIdx = typeof point.x === 'number' ? point.x : index;
      const label = typeof xAxis?.getCategoryName === 'function' ? xAxis.getCategoryName(catIdx) : undefined;
      defineHidden(point, 'category', label ?? point.name ?? point.x);
    }
    const pct = (point as any)._percentage;
    if (pct !== undefined && !Object.prototype.propertyIsEnumerable.call(point, 'percentage')) {
      defineHidden(point, 'percentage', pct);
    }
    return point;
  }

  /**
   * Single entry point for a click on a point, in Highcharts order: the series
   * `events.click` (with `event.point`), the `point:click` bus event, then the
   * point's click handler (the point's own `events.click`, else
   * `series.point.events.click`, `this` = the point). Returns false when the
   * click was ignored or the point handler returned false, so the caller skips
   * its default `allowPointSelect` toggle.
   */
  firePointClick(point: PointOptions, index: number, event: MouseEvent): boolean {
    if (this.config.enableMouseTracking === false) return false;
    if (!event || handledClicks.has(event)) return false;
    handledClicks.add(event);

    this.preparePoint(point, index);
    defineHidden(event, 'point', point);

    this.config.events?.click?.call(this, event);
    this.context?.events.emit('point:click', { point, index, series: this, event });

    const handler = point?.events?.click ?? this.config.point?.events?.click;
    const result = handler?.call(point, event);
    return result !== false;
  }

  /**
   * Replace all data in the series and optionally trigger a redraw. Accepts the
   * same formats as the `data` option.
   */
  setData(data: SeriesOptions['data'], redraw = true, animation: boolean | { duration?: number } = true): void {
    this.commitPoints(new OptionsParser().readData(data, this.config));
    if (redraw) this.dataChanged(animation, 500, true);
  }

  /**
   * Append a single point and optionally shift the oldest one off. A point
   * without an x is placed after the last one.
   */
  addPoint(point: PointInput, redraw = true, shift = false, animation: boolean | { duration?: number } = true): void {
    this.appendPoints([point], shift);
    if (redraw) this.dataChanged(animation, 300);
  }

  /**
   * Batch-append multiple points and optionally shift the oldest ones off.
   */
  addPoints(points: PointInput[], redraw = true, shift = false, animation: boolean | { duration?: number } = true): void {
    this.appendPoints(points, shift);
    if (redraw) this.dataChanged(animation, 300);
  }

  /**
   * Remove a point by index.
   */
  removePoint(index: number, redraw = true, animation: boolean | { duration?: number } = true): void {
    const points = this.rawPoints();
    if (!(index >= 0 && index < points.length)) return;
    points.splice(index, 1);
    this.commitPoints(points);
    if (redraw) this.dataChanged(animation, 300);
  }

  /**
   * The points as given, before a series type derives what it draws from them
   * (`this.data` holds bricks, averaged candles... for such types).
   */
  private rawPoints(): PointOptions[] {
    return this.config._processedData ?? [];
  }

  private commitPoints(points: PointOptions[]): void {
    const sorted = new OptionsParser().sortPoints(points, this.config);
    this.config._processedData = sorted;
    this.config.data = sorted;
    (this.config as any)._dataChanged = true;
    this.dataVersion++;
    this.processData();
  }

  private appendPoints(added: PointInput[], shift: boolean): void {
    const parser = new OptionsParser();
    const points = this.rawPoints();
    const extents = this._cachedExtents;
    const before = points.length;
    for (const point of added) points.push(parser.readNextPoint(point, points, this.config));
    const appended = points.slice(before);
    if (shift && before > 0) points.splice(0, added.length);
    this.commitPoints(points);

    /** Without a shift the known extents only grow, which spares a pass over the whole series. */
    if (extents && !(shift && before > 0) && this.data === points) {
      for (const { x, y } of appended) {
        if (x !== undefined && x !== null) {
          extents.xMin = Math.min(extents.xMin, x);
          extents.xMax = Math.max(extents.xMax, x);
        }
        if (y !== undefined && y !== null) {
          extents.yMin = Math.min(extents.yMin, y);
          extents.yMax = Math.max(extents.yMax, y);
        }
      }
      this._cachedExtents = extents;
    }
  }

  /** Has the chart draw the new data with its axes, or redraws alone when there is no chart. */
  private dataChanged(animation: boolean | { duration?: number }, defaultDuration: number, replay = false): void {
    const duration = animation === false ? 0
      : typeof animation === 'object' && animation !== null ? animation.duration ?? defaultDuration : defaultDuration;
    if (this._host) {
      this._host.dataChanged(this, duration, replay);
    } else if (this.group) {
      if (duration > 0) this.animateUpdate(duration);
      else this.redraw();
    }
    this.context?.events.emit('series:dataChanged', this);
  }

  /**
   * Merge new options into this series config and optionally redraw.
   */
  updateSeries(options: Partial<InternalSeriesConfig>, redraw = true): void {
    if (this._host) {
      this._host.optionsChanged(this, options, redraw);
      return;
    }
    const { data, ...rest } = options;
    Object.assign(this.config, rest);
    if (data) this.commitPoints(new OptionsParser().readData(data, this.config));
    if (redraw && this.group) this.redraw();
  }

  /**
   * Apply a coalesced batch of updates from the UpdateScheduler.
   * Override in subclasses for incremental rendering.
   */
  applyBatch(batch: { entries: { type: string; payload: any }[] }): void {
    for (const { type, payload } of batch.entries) {
      switch (type) {
        case 'setData':
          this.setData(payload, false);
          break;
        case 'addPoint':
          this.addPoint(payload.point, false, payload.shift);
          break;
        case 'addPoints':
          this.addPoints(payload.points, false, payload.shift);
          break;
        case 'removePoint':
          this.removePoint(payload.index, false);
          break;
        case 'updateSeries':
          this.updateSeries(payload, false);
          break;
      }
    }
    this.dataChanged(false, 0);
  }

  show(): void {
    this.setVisible(true);
  }

  hide(): void {
    this.setVisible(false);
  }

  /**
   * Return all currently selected point indices and their data.
   */
  getSelectedPoints(): { index: number; point: PointOptions }[] {
    return Array.from(this.selectedPoints).map(idx => ({
      index: idx,
      point: this.data[idx],
    })).filter(p => p.point !== undefined);
  }

  protected applyClipPath(): void {
    const { plotArea } = this.context;
    this.clipId = `katucharts-clip-${this.config.index}-${Date.now()}`;
    const svg = this.group.select(function() { return (this as unknown as SVGElement).ownerSVGElement; }) as any;
    if (!svg.empty()) {
      let defs = svg.select('defs');
      if (defs.empty()) {
        defs = svg.append('defs');
      }
      defs.append('clipPath')
        .attr('id', this.clipId)
        .append('rect')
        .attr('x', 0)
        .attr('y', 0)
        .attr('width', plotArea.width)
        .attr('height', plotArea.height);

      this.group.attr('clip-path', `url(#${this.clipId})`);
    }
  }

  protected applyShadowFilter(): void {
    const shadow = this.config.shadow;
    if (!shadow) return;

    const filterId = `katucharts-shadow-${this.config.index}`;
    const svg = this.group.select(function() { return (this as unknown as SVGElement).ownerSVGElement; }) as any;
    if (!svg.empty()) {
      let defs = svg.select('defs');
      if (defs.empty()) defs = svg.append('defs');

      const shadowOpts = typeof shadow === 'object' ? shadow : {};
      const offsetX = shadowOpts.offsetX ?? 1;
      const offsetY = shadowOpts.offsetY ?? 1;
      const blurWidth = shadowOpts.width ?? 3;
      const shadowOpacity = shadowOpts.opacity ?? 0.15;

      defs.selectAll(`filter#${filterId}`).remove();

      const filter = defs.append('filter').attr('id', filterId);
      filter.append('feDropShadow')
        .attr('dx', offsetX)
        .attr('dy', offsetY)
        .attr('stdDeviation', blurWidth)
        .attr('flood-opacity', shadowOpacity);

      this.group.style('filter', `url(#${filterId})`);
    }
  }

  /**
   * Dim all other series when this series is hovered.
   */
  protected applyInactiveState(): void {
    const allSeries = this.context.allSeries;
    if (!allSeries || allSeries.length <= 1) return;

    const inactiveOpacity = this.config.states?.inactive?.opacity ?? 0.2;
    const dur = this.config.states?.inactive?.animation?.duration ?? HOVER_INACTIVE_DURATION;

    for (const other of allSeries) {
      if (other !== this && other.visible) {
        other.group
          .transition('inactive').duration(dur).ease(EASE_HOVER)
          .attr('opacity', inactiveOpacity);
      }
    }
  }

  protected clearInactiveState(): void {
    const allSeries = this.context.allSeries;
    if (!allSeries || allSeries.length <= 1) return;

    const dur = this.config.states?.normal?.animation?.duration
      ?? this.config.states?.inactive?.animation?.duration ?? HOVER_INACTIVE_DURATION;

    for (const other of allSeries) {
      if (other !== this && other.visible) {
        other.group
          .transition('inactive').duration(dur).ease(EASE_HOVER)
          .attr('opacity', other.config.opacity ?? 1);
      }
    }
  }

  /**
   * Emit afterAnimate event and invoke animation.complete callback at the end of the entry animation.
   */
  protected emitAfterAnimate(delay: number): void {
    const hasAfterAnimate = !!this.config.events?.afterAnimate;
    const animOpts = typeof this.config.animation === 'object' ? this.config.animation : null;
    const hasComplete = !!animOpts?.complete;

    if (hasAfterAnimate || hasComplete) {
      clearTimeout(this._afterAnimateTimer);
      this._afterAnimateTimer = setTimeout(() => {
        this.config.events?.afterAnimate?.call(this, new Event('afterAnimate'));
        animOpts?.complete?.();
      }, delay);
    }
  }

  /**
   * Resolves a point's data-label text through the configured formatter/format
   * (falling back to the raw value). A formatter may return inline HTML like
   * `<span style="color:#fff">12%</span>` to color the label; rather than
   * print the raw markup, the color is pulled out of the span and the tags
   * stripped so the text can be rendered as plain SVG in that color.
   */
  protected resolveDataLabelText(
    d: PointOptions,
    i: number,
    merged: Record<string, any>
  ): { text: string; htmlColor?: string } {
    let text: string;
    if (merged.formatter) {
      text = merged.formatter.call({
        point: { ...d, index: i }, series: this, x: d.x ?? i, y: d.y, percentage: (d as any)._percentage,
      });
    } else if (merged.format) {
      text = stripHtmlTags(templateFormat(merged.format, {
        point: d,
        series: { name: this.config.name ?? '' },
        x: d.x,
        y: d.y,
        percentage: (d as any)._percentage ?? (d as any).percentage,
      }));
    } else {
      text = String(typeof d.y === 'number' ? correctFloat(d.y) : d.y);
    }

    let htmlColor: string | undefined;
    if (typeof text === 'string' && text.indexOf('<') !== -1) {
      const colorMatch = text.match(/color:\s*([^;"')]+)/i);
      if (colorMatch) htmlColor = colorMatch[1].trim();
      text = stripHtmlTags(text);
    }
    return { text, htmlColor };
  }

  /**
   * Applies the resolved font, fill and outline styling to a data-label text
   * element. Labels carry a contrasting outline by default so the value stays
   * legible over any fill. `textOutline: false`/`'none'` turns it off; an
   * explicit `<width>px <color>` string overrides thickness and/or colour,
   * with the `contrast` keyword resolving to whatever reads against the
   * label's own fill.
   */
  protected applyDataLabelStyle(
    label: Selection<SVGTextElement, any, any, any>,
    merged: Record<string, any>,
    htmlColor?: string
  ): void {
    const style = merged.style || {};
    label
      .style('font-size', style.fontSize ?? DEFAULT_CHART_TEXT_SIZE)
      .style('font-weight', style.fontWeight ?? 'bold')
      .style('fill', merged.color || htmlColor || style.color || this.autoLabelColor());

    const outline = style.textOutline as string | false | undefined;
    if (outline !== false && outline !== 'none' && outline !== 'transparent') {
      const fill = String(merged.color || htmlColor || style.color || this.autoLabelColor());
      let strokeWidth = '1px';
      let strokeColor = readableTextColor(fill);
      if (typeof outline === 'string') {
        const widthMatch = outline.match(/-?\d*\.?\d+\s*px/);
        if (widthMatch) strokeWidth = widthMatch[0].replace(/\s+/g, '');
        const colorPart = outline.replace(/-?\d*\.?\d+\s*px/, '').trim();
        if (colorPart && colorPart !== 'contrast') strokeColor = colorPart;
      }
      label
        .style('paint-order', 'stroke')
        .style('stroke', strokeColor)
        .style('stroke-width', strokeWidth)
        .style('stroke-linejoin', 'round');
    }
  }

  /**
   * Render data labels for all visible points based on dataLabels config.
   */
  protected renderDataLabels(
    data: PointOptions[],
    getX: (d: PointOptions, i: number) => number,
    getY: (d: PointOptions, i: number) => number,
    getPlacement?: (d: PointOptions, i: number, textWidth: number) => { x: number; anchor: 'start' | 'middle' | 'end' } | null,
    defaultDy: number | ((d: PointOptions, i: number) => number) = -10
  ): void {
    const dlConfig = this.config.dataLabels;
    if (!dlConfig?.enabled) return;

    this.group.selectAll('.katucharts-data-labels').remove();
    const labelsGroup = this.group.append('g').attr('class', 'katucharts-data-labels katucharts-data-label');
    const color = this.getColor();

    /**
     * Boxes of labels already drawn. By default a label that would collide with a
     * kept one is dropped (the conventional `allowOverlap: false`), so crowded
     * charts (e.g. a horizontal bar with dozens of categories squeezed into a
     * short plot) thin their labels instead of piling values on top of each other.
     */
    const placedBoxes: { x1: number; y1: number; x2: number; y2: number }[] = [];

    data.forEach((d, i) => {
      if (d.y === null || d.y === undefined) return;

      const pointDl = d.dataLabels;
      const merged = { ...dlConfig, ...pointDl };

      const { text, htmlColor } = this.resolveDataLabelText(d, i, merged);

      if (merged.filter) {
        const propVal = (d as any)[merged.filter.property ?? 'y'] ?? 0;
        const op = merged.filter.operator ?? '>';
        const threshold = merged.filter.value ?? 0;
        const pass =
          op === '>' ? propVal > threshold :
          op === '<' ? propVal < threshold :
          op === '>=' ? propVal >= threshold :
          op === '<=' ? propVal <= threshold :
          op === '==' ? propVal === threshold : true;
        if (!pass) return;
      }

      const px = getX(d, i) + (merged.x ?? 0);
      const py = getY(d, i) + (merged.y ?? (typeof defaultDy === 'function' ? defaultDy(d, i) : defaultDy));

      const style = merged.style || {};
      const fontPx = parseFontSizePx((style.fontSize as string) || DEFAULT_CHART_TEXT_SIZE);

      /**
       * Resolve the final x and anchor up front — including any width-aware
       * placement (e.g. a horizontal bar's value label that sits outside the bar
       * end but flips inside when it would overflow). The estimated width drives
       * both the placement decision and the overlap box; getComputedTextLength is
       * avoided because it reads 0 before the SVG lays out.
       */
      const textWidth = measureTextWidth(text, fontPx);
      let anchor: 'start' | 'middle' | 'end' =
        merged.align === 'left' ? 'start' :
        merged.align === 'right' ? 'end' : 'middle';
      let finalX = px;
      if (getPlacement) {
        const placed = getPlacement(d, i, textWidth);
        if (placed) { finalX = placed.x; anchor = placed.anchor; }
      }

      if (merged.allowOverlap !== true && !merged.rotation) {
        const halfH = fontPx * 0.6;
        const x1 = anchor === 'start' ? finalX : anchor === 'end' ? finalX - textWidth : finalX - textWidth / 2;
        const box = { x1, y1: py - halfH, x2: x1 + textWidth, y2: py + halfH };
        const clash = placedBoxes.some(b => box.x1 < b.x2 && box.x2 > b.x1 && box.y1 < b.y2 && box.y2 > b.y1);
        if (clash) return;
        placedBoxes.push(box);
      }

      const label = labelsGroup.append('text')
        .attr('x', finalX)
        .attr('y', py)
        .attr('text-anchor', anchor)
        .attr('dominant-baseline',
          merged.verticalAlign === 'top' ? 'text-before-edge' :
          merged.verticalAlign === 'bottom' ? 'text-after-edge' : 'central'
        )
        .text(text);

      this.applyDataLabelStyle(label, merged, htmlColor);

      if (merged.rotation) {
        label.attr('transform', `rotate(${merged.rotation},${finalX},${py})`);
      }

      if (merged.backgroundColor || merged.borderWidth) {
        const bbox = (label.node() as SVGTextElement).getBBox?.();
        if (bbox) {
          const pad = merged.padding ?? 5;
          const br = merged.borderRadius ?? 0;
          labelsGroup.insert('rect', ':last-child')
            .attr('x', bbox.x - pad)
            .attr('y', bbox.y - pad)
            .attr('width', bbox.width + pad * 2)
            .attr('height', bbox.height + pad * 2)
            .attr('rx', br)
            .attr('fill', merged.backgroundColor || 'none')
            .attr('stroke', merged.borderColor || 'none')
            .attr('stroke-width', merged.borderWidth ?? 0);
        }
      }

      if (this.context.animate && merged.defer !== false) {
        label.attr('opacity', 0)
          .transition()
          .delay(staggerDelay(i, ENTRY_DATALABEL_DELAY, ENTRY_STAGGER_PER_ITEM, this.data.length))
          .duration(400).ease(EASE_ENTRY)
          .attr('opacity', 1);
      }
    });
  }

  /**
   * Handle point selection toggle when allowPointSelect is enabled.
   */
  protected handlePointSelect(
    element: Selection<any, any, any, any>,
    point: PointOptions,
    index: number,
    event: MouseEvent
  ): void {
    if (!this.config.allowPointSelect) return;

    const wasSelected = this.selectedPoints.has(index);

    if (wasSelected) {
      const shouldUnselect = point.events?.unselect?.call(point, event);
      if (shouldUnselect === false) return;
      this.selectedPoints.delete(index);
      point.selected = false;
      this.clearSelectStyle(element);
    } else {
      const shouldSelect = point.events?.select?.call(point, event);
      if (shouldSelect === false) return;
      this.selectedPoints.add(index);
      point.selected = true;
      this.applySelectStyle(element);
    }

    this.context.events.emit('point:select', { point, index, series: this, selected: !wasSelected });
  }

  protected applySelectStyle(element: Selection<any, any, any, any>): void {
    const selectState = this.config.states?.select;
    const node = element.node() as Element | null;
    if (node) {
      this.unselectedStyles.set(node, Object.fromEntries(
        ['fill', 'stroke', 'stroke-width'].map(name => [name, node.getAttribute(name)]),
      ));
    }
    if (selectState?.color) element.attr('fill', selectState.color);
    if (selectState?.borderColor) element.attr('stroke', selectState.borderColor);
    if (selectState?.borderWidth !== undefined) element.attr('stroke-width', selectState.borderWidth);
  }

  protected clearSelectStyle(element: Selection<any, any, any, any>): void {
    const node = element.node() as Element | null;
    const before = node && this.unselectedStyles.get(node);
    if (!before) return;
    for (const [name, value] of Object.entries(before)) element.attr(name, value);
    this.unselectedStyles.delete(node);
  }

  protected attachPointEvents(
    element: Selection<any, any, any, any>,
    point: PointOptions,
    index: number
  ): void {
    if (this.config.enableMouseTracking === false) return;

    element
      .on('mouseover', (event: MouseEvent) => {
        this.context.events.emit('point:mouseover', {
          point, index, series: this, event,
          plotX: this.context.xAxis.getPixelForValue(point.x ?? index),
          plotY: this.context.yAxis.getPixelForValue(point.y ?? 0),
        });
      })
      .on('mouseout', (event: MouseEvent) => {
        this.context.events.emit('point:mouseout', { point, index, series: this, event });
      })
      .on('click', (event: MouseEvent) => {
        if (this.firePointClick(point, index, event)) this.handlePointSelect(element, point, index, event);
      });

    element.style('cursor', this.config.cursor || 'pointer');
  }

  /**
   * Apply jitter offset to a coordinate value.
   */
  protected applyJitter(value: number, range: number, jitterAmount?: number): number {
    if (!jitterAmount) return value;
    return value + (Math.random() - 0.5) * jitterAmount * range;
  }
}
