/**
 * Central chart orchestrator — owns container, SVG, and all subsystems.
 */

import type {
  KatuChartsOptions, InternalConfig, InternalSeriesConfig, SeriesOptions, AxisOptions,
  PointOptions, ResponsiveRuleOptions,
} from '../types/options';
import { OptionsParser } from './OptionsParser';
import { SVGRenderer } from './SVGRenderer';
import { EventBus } from './EventBus';
import { StateManager } from './StateManager';
import { ChartRegistry } from './Registry';
import { LayoutEngine, type LayoutResult, type SideSpace } from '../layout/LayoutEngine';
import { createAxis, type AxisInstance } from '../axis/Axis';
import { BaseSeries, type SeriesContext } from '../series/BaseSeries';
import { DataLabels } from '../components/DataLabels';
import { Tooltip, type TooltipPointData } from '../components/Tooltip';
import { Legend } from '../components/Legend';
import { Crosshair } from '../components/Crosshair';
import { Credits } from '../components/Credits';
import { ExportButton } from '../components/ExportButton';
import { ResponsiveEngine } from '../responsive/ResponsiveEngine';
import 'd3-transition';
import type { ExportingOptions } from '../types/options';
import { resolveContainer, getElementDimensions } from '../utils/dom';
import { measureTextWidth, parseFontSizePx, setMeasureFontFamily } from '../utils/chartText';
import { debounce } from '../utils/throttle';
import { setAttr } from '../utils/attrs';
import { deepClone } from '../utils/deepMerge';
import {
  adoptUserOptions, adoptUserSeries, mergeUserOptions, mergeSeriesOptions, dataShapeOf, deepEqual,
  type UserSeries, type RuntimeSeriesConfig,
} from './userOptions';
import { isIndicatorType } from '../indicators/expandIndicators';
import { templateFormat, stripHtmlTags, formatTotal, getUseUTC, setUseUTC } from '../utils/format';
import {
  NON_CARTESIAN_TYPES,
  SELF_RENDERED_DATALABEL_TYPES,
  NO_CLIP_TYPES,
  isNonCartesianChart,
} from './chartTypes';
import { stackKey, groupSlots, type GroupSlot, accumulateStackTotals, accumulateSignedStackTotals, absStackTotal } from './StackComputer';
import { renderTitles as renderChartTitles } from '../components/TitleRenderer';
import { createFixedAxisOverlay as buildFixedAxisOverlay } from './ScrollablePlotOverlay';
import { ChartExporter } from '../export/ChartExporter';
import { AxisCoordinator } from '../axis/AxisCoordinator';
import { InteractionController } from './InteractionController';
import { StockController } from '../stock/StockController';

/**
 * Outward padding (px) added around the plot-area clip so data labels and edge
 * markers sitting just past the bars/points stay visible instead of being sliced
 * by the plot edge.
 */
const CLIP_MARGIN = 22;

/** Series types whose row labels, tooltip defaults... are resolved from their points when options are parsed. */
const PARSED_FROM_DATA_TYPES: ReadonlySet<string> = new Set(['forestplot', 'gantt', 'timeline']);

/** Series options applied once, when the group is created. */
const GROUP_OPTIONS = ['opacity', 'zIndex', 'className', 'shadow', 'clip'] as const;

/** What a series draws from, besides its points. */
interface DrawInputs {
  config: InternalSeriesConfig;
  points: PointOptions[];
  version: number;
  axes: unknown[];
  /** Compared one by one: scales, plot size, place among the other series. */
  values: unknown[];
  stack: (Map<number | string, number> | undefined)[];
}

/** Series options that only hold the points, which are compared on their own. */
const POINT_KEYS: ReadonlySet<string> = new Set(['data', '_processedData', '_dataSource', '_dataShape', '_dataChanged']);

function sameOptions(a: InternalSeriesConfig, b: InternalSeriesConfig): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every(k => POINT_KEYS.has(k) || deepEqual((a as any)[k], (b as any)[k]));
}

function sameTotals(a?: Map<number | string, number>, b?: Map<number | string, number>): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const [key, value] of a) if (b.get(key) !== value) return false;
  return true;
}

function sameInputs(a: DrawInputs, b: DrawInputs): boolean {
  return a.version === b.version && a.axes.every((axis, i) => axis === b.axes[i])
    && a.values.length === b.values.length && a.values.every((v, i) => deepEqual(v, b.values[i]))
    && a.stack.every((totals, i) => sameTotals(totals, b.stack[i]))
    && (a.points === b.points || (a.points.length === b.points.length && a.points.every((p, i) => p === b.points[i])))
    && sameOptions(a.config, b.config);
}

const requestFrame = (fn: () => void): number =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : (setTimeout(fn, 16) as unknown as number);
const cancelFrame = (id: number): void => {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
  else clearTimeout(id);
};

interface TextBox { x1: number; y1: number; x2: number; y2: number }

/** Bounds of a text placed at `left`, `top` from the point (`x`, `y`) and turned around it. */
function rotatedBox(x: number, y: number, left: number, top: number, width: number, height: number, degrees: number): TextBox {
  const cos = Math.cos(degrees * Math.PI / 180);
  const sin = Math.sin(degrees * Math.PI / 180);
  const corners = [[left, top], [left + width, top], [left, top + height], [left + width, top + height]];
  const xs = corners.map(([cx, cy]) => x + cx * cos - cy * sin);
  const ys = corners.map(([cx, cy]) => y + cx * sin + cy * cos);
  return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
}

export class Chart {
  container: HTMLElement;
  renderer: SVGRenderer;
  events: EventBus;
  state: StateManager;
  options: InternalConfig;

  private layoutEngine: LayoutEngine;
  private layout!: LayoutResult;
  private xAxes: AxisInstance[] = [];
  private yAxes: AxisInstance[] = [];
  private seriesInstances: BaseSeries[] = [];
  private plotGroup!: ReturnType<SVGRenderer['createGroup']>;
  private axisGroup!: ReturnType<SVGRenderer['createGroup']>;
  private seriesGroup!: ReturnType<SVGRenderer['createGroup']>;
  private tooltip: Tooltip | null = null;
  private legend: Legend | null = null;
  private crosshair: Crosshair | null = null;
  private credits: Credits | null = null;
  private exportButton: ExportButton | null = null;
  private responsiveEngine: ResponsiveEngine | null = null;
  private interactions!: InteractionController;
  private stock: StockController | null = null;
  private clipPathId: string = '';
  private clipMargin: number = 0;
  /** Whether the (margin-expanded) plot clip applies to the series group at full view. */
  private baseClipApplied = false;
  /** Exact plot-area clip used while any axis is zoomed. */
  private zoomClipId: string = '';
  private chartWidth: number;
  private chartHeight: number;
  private autoHeight = false;
  private resizeObserver: ResizeObserver | null = null;
  private titleGroup!: ReturnType<SVGRenderer['createGroup']>;
  private stackLabelsGroup!: ReturnType<SVGRenderer['createGroup']>;
  /**
   * Everything the user configured, at creation and since. The internal config
   * (`options`) is always rebuilt from it, so it is the one place changes go.
   */
  private originalUserOptions!: KatuChartsOptions;
  private parser = new OptionsParser();
  /** Responsive rules matching the current size. */
  private activeRules: ResponsiveRuleOptions[] = [];
  /** Series lists left behind by drilling down, outermost first. */
  private drillLevels: { series: UserSeries[]; instances: BaseSeries[] }[] = [];
  /** Series or axes were added, removed or replaced since the last full redraw. */
  private structureChanged = false;
  /** Data changes waiting to be drawn, with the series allowed to replay their entry. */
  private pendingData: { duration: number; replay: Set<BaseSeries> } | null = null;
  /** Set until the next frame after a data redraw; further data changes wait for it. */
  private dataFrame: number | null = null;
  private firingDrawEvents = false;
  /** What each series was last drawn from. */
  private drawn = new WeakMap<BaseSeries, DrawInputs>();
  /** When data was last drawn, and how many times in a row that was too soon for the previous move to show. */
  private stream = { last: 0, rapid: 0 };
  private clipDisabled = false;
  private destroyed = false;
  private tooltipEvents: EventBus | null = null;
  private crosshairEvents: EventBus | null = null;
  private stockEvents: EventBus | null = null;
  private seriesEvents!: EventBus;
  /** Zoom/pan/setExtremes ranges by axis index, kept across axis rebuilds. */
  private userExtremes: { x: ([number | null, number | null] | undefined)[]; y: ([number | null, number | null] | undefined)[] } = { x: [], y: [] };
  /** Set while redrawing for an extremes change, so series skip their entry animation. */
  private suppressSeriesAnimation = false;

  constructor(containerOrId: string | HTMLElement, options: KatuChartsOptions) {
    this.container = resolveContainer(containerOrId);
    this.container.style.position = 'relative';

    /**
     * Measure text against the host page's actual font so axis-label reservations
     * and wrapping match what the browser renders — avoids the wide safety margin
     * (and the resulting empty gap beside the labels) a generic-font metric needs.
     */
    if (typeof getComputedStyle !== 'undefined') {
      setMeasureFontFamily(getComputedStyle(this.container).fontFamily, this.container);
    }

    this.originalUserOptions = adoptUserOptions(options);
    this.options = this.buildConfig();

    setUseUTC(this.options.time?.useUTC !== false);

    this.events = new EventBus();
    this.seriesEvents = this.events.scope();
    this.state = new StateManager(this.options, this.events);
    this.layoutEngine = new LayoutEngine();

    const dims = getElementDimensions(this.container, this.getDefaultHeightAspectRatio());
    const outerWidth = (this.options.chart.width as number) || dims.width || 600;
    let outerHeight = this.resolveHeight(this.options.chart.height, dims.height);

    const scrollable = this.options.chart.scrollablePlotArea;
    const useHorizontalScroll = scrollable?.minWidth && scrollable.minWidth > outerWidth;

    this.autoHeight = this.options.chart.height == null && !dims.heightMeasured;
    this.chartWidth = useHorizontalScroll ? scrollable!.minWidth! : outerWidth;
    if (useHorizontalScroll) this.layoutEngine.visibleWidth = outerWidth;

    /**
     * When the height is auto (no explicit height and none imposed by the container),
     * grow the chart to show its content rather than trapping a tall category list in
     * the small aspect-ratio default height. On a short/mobile viewport that internal
     * scroll window otherwise collapses the plot to a few-row sliver. Grow up to the
     * auto-height cap; only content taller than that falls back to the internal scroll.
     */
    if (this.autoHeight) {
      const contentTarget = scrollable?.minHeight
        ? Math.min(scrollable.minHeight, Chart.MAX_AUTO_HEIGHT)
        : 0;
      outerHeight = Math.max(this.fitHeightToContent(outerHeight), contentTarget);
    }

    const useVerticalScroll = scrollable?.minHeight && scrollable.minHeight > outerHeight;

    this.chartHeight = useVerticalScroll ? scrollable!.minHeight! : outerHeight;
    this.scrollableOuterWidth = outerWidth;
    this.scrollableOuterHeight = outerHeight;
    this.useVerticalScroll = !!useVerticalScroll;
    this.useHorizontalScroll = !!useHorizontalScroll;

    if (useVerticalScroll || useHorizontalScroll) {
      this.container.style.position = 'relative';
      const existingInners = this.container.querySelectorAll(':scope > [data-katu-scrollable-inner]');
      existingInners.forEach(el => el.parentElement?.removeChild(el));
      const existingOverlays = this.container.querySelectorAll(':scope > svg[data-katu-fixed-overlay]');
      existingOverlays.forEach(el => el.parentElement?.removeChild(el));
      this.scrollableInner = document.createElement('div');
      this.scrollableInner.setAttribute('data-katu-scrollable-inner', '1');
      this.scrollableInner.style.overflowX = useHorizontalScroll ? 'auto' : 'hidden';
      this.scrollableInner.style.overflowY = useVerticalScroll ? 'auto' : 'hidden';
      this.scrollableInner.style.width = outerWidth + 'px';
      this.scrollableInner.style.height = outerHeight + 'px';
      this.container.appendChild(this.scrollableInner);
    }

    this.setupResponsive();
    if (this.updateActiveRules(this.chartWidth, this.chartHeight)) {
      this.options = this.buildConfig();
      this.state.setConfig(this.options);
    }

    if (this.autoHeight && !this.useVerticalScroll) {
      this.chartHeight = this.fitHeightToContent(this.chartHeight);
      this.scrollableOuterHeight = this.chartHeight;
    }

    this.renderer = new SVGRenderer(this.scrollableInner || this.container, this.chartWidth, this.chartHeight);
    if (this.scrollableInner) {
      this.renderer.svg.style('max-width', 'none');
    }
    this.exporter = new ChartExporter({
      getRenderer: () => this.renderer,
      getOptions: () => this.options,
      getContainer: () => this.container,
      getSeriesInstances: () => this.seriesInstances,
      setSize: (w, h) => this.setSize(w, h),
      fireEvent: (name, ...args) => this.fireEvent(name, ...args),
      getDefaultHeightAspectRatio: () => this.getDefaultHeightAspectRatio(),
      disconnectResizeObserver: () => this.resizeObserver?.disconnect(),
      observeResizeObserver: () => this.resizeObserver?.observe(this.container),
      getViewportSize: () => this.getViewportSize(),
      fitToViewport: (w, h) => this.fitToViewport(w, h),
    });
    this.axes = new AxisCoordinator({
      getOptions: () => this.options,
      getLayout: () => this.layout,
      getSeriesInstances: () => this.seriesInstances,
      getXAxes: () => this.xAxes,
      getYAxes: () => this.yAxes,
      getAxisGroup: () => this.axisGroup,
      getEvents: () => this.events,
      getTooltip: () => this.tooltip,
      fitAxisSpace: space => this.fitAxisSpace(space),
    });
    this.interactions = new InteractionController({
      getOptions: () => this.options,
      getContainer: () => this.container,
      getEvents: () => this.events,
      getRenderer: () => this.renderer,
      getSeriesGroup: () => this.seriesGroup,
      getPlotGroup: () => this.plotGroup,
      getLayout: () => this.layout,
      getXAxes: () => this.xAxes,
      getYAxes: () => this.yAxes,
      getSeriesInstances: () => this.seriesInstances,
      drillTo: (series) => this.drillTo(series),
      drillBackTo: (level) => this.drillBackTo(level),
      redrawExtremes: () => this.redrawExtremes(),
      fireEvent: (name, ...args) => this.fireEvent(name, ...args),
      getChart: () => this,
      getChartSize: () => ({ width: this.chartWidth, height: this.chartHeight }),
    });
    this.applyChartStyles();

    this.computeLayout();
    this.createStructuralGroups();
    this.buildAxes();
    this.seriesInstances = this.options.series.map(cfg => this.createSeries(cfg));
    this.renderAll();
    this.credits?.refresh();

    if (useVerticalScroll || useHorizontalScroll) {
      this.createFixedAxisOverlay();
    }

    if (this.options.chart.reflow) {
      this.setupReflow();
    }

    this.interactions.setup();

    this.setupStock(true);

    this.fireEvent('load');
  }

  private setupStock(isLoading = false): void {
    this.stock?.destroy();
    this.stockEvents?.removeAllListeners();
    const events = this.stockEvents = this.events.scope();
    this.stock = new StockController({
      getOptions: () => this.options,
      getContainer: () => this.container,
      getEvents: () => events,
      getSvg: () => this.renderer.svg,
      getLayout: () => this.layout,
      getChartHeight: () => this.chartHeight,
      getXAxes: () => this.xAxes,
      getSeriesInstances: () => this.seriesInstances,
      rerender: () => this.redrawExtremes(isLoading),
    });
    this.stock.setup();
    isLoading = false;
  }

  private scrollableInner: HTMLDivElement | null = null;
  private scrollableOuterWidth = 0;
  private scrollableOuterHeight = 0;
  private useVerticalScroll = false;
  private useHorizontalScroll = false;
  private fixedAxisOverlay: SVGSVGElement | null = null;
  private exporter!: ChartExporter;
  private axes!: AxisCoordinator;

  private createFixedAxisOverlay(): void {
    const overlay = buildFixedAxisOverlay({
      container: this.container,
      renderer: this.renderer,
      options: this.options,
      plotGroup: this.plotGroup,
      layout: this.layout,
      chartWidth: this.chartWidth,
      chartHeight: this.chartHeight,
      scrollableInner: this.scrollableInner,
      scrollableOuterWidth: this.scrollableOuterWidth,
      scrollableOuterHeight: this.scrollableOuterHeight,
      useVerticalScroll: this.useVerticalScroll,
      useHorizontalScroll: this.useHorizontalScroll,
      exportButton: this.exportButton,
      previousOverlay: this.fixedAxisOverlay,
    });
    if (overlay) this.fixedAxisOverlay = overlay;
  }

  private getDefaultHeightAspectRatio(): number {
    const seriesList = this.options?.series || [];
    const types = new Set(seriesList.map((s: any) => s?.type || this.options?.chart?.type));
    /**
     * Circular relationship charts want a (near-)square canvas so the ring/graph isn't
     * squashed; only used when the container has no measurable height of its own.
     */
    if (types.has('dependencywheel') || types.has('networkgraph')) return 1;
    if (types.has('treemap') || types.has('sankey')) return 0.3;
    if (types.has('pie') || types.has('donut') || types.has('radar')) return 0.6;
    return 0.5;
  }

  /**
   * Minimum usable plot-area height for an auto-sized chart. Below this the
   * series get squeezed into an unreadable strip on narrow viewports.
   */
  private static readonly MIN_AUTO_PLOT_HEIGHT = 160;

  /**
   * Hard ceiling for auto-grown height so a chart with extreme fixed overhead
   * (very long rotated labels, large legends) can't expand without bound. Kept
   * compact so a long category list stays a reasonable size and scrolls past it
   * rather than dominating the page.
   */
  private static readonly MAX_AUTO_HEIGHT = 450;

  /**
   * Minimum height per category band on a vertical category axis (heatmap rows,
   * inverted/bar categories) so row labels don't overlap.
   */
  private static readonly MIN_CATEGORY_ROW_HEIGHT = 22;

  /**
   * When the height is derived rather than configured, a chart on a narrow
   * viewport can end up shorter than the fixed vertical overhead (title,
   * subtitle, legend, axis labels), collapsing the plot area to nothing.
   *
   * The overhead is independent of the chart height, so a single probe layout
   * at a tall height yields the true overhead; the height is then grown just
   * enough to give the plot area a usable minimum.
   */
  private fitHeightToContent(baseHeight: number): number {
    const PROBE = 4000;
    const probe = this.layoutEngine.compute(this.options, this.chartWidth, PROBE);
    const overhead = PROBE - probe.plotArea.height;
    const domePlot = this.itemHemicyclePlotHeight(probe.plotArea.width);
    const minPlot = Math.max(
      Chart.MIN_AUTO_PLOT_HEIGHT,
      this.verticalCategoryCount() * Chart.MIN_CATEGORY_ROW_HEIGHT,
      domePlot,
    );
    const required = Math.ceil(overhead + minPlot);
    if (required <= baseHeight) return baseHeight;
    /**
     * A parliament/dome needs height proportional to its width, so it grows past
     * the generic auto-height cap (which exists to keep a long category list
     * compact, not to squash a chart that fills its width into a sliver).
     */
    const cap = domePlot > 0 ? required : Chart.MAX_AUTO_HEIGHT;
    return Math.min(required, Math.max(baseHeight, cap));
  }

  /**
   * Plot height a hemicycle item series ("parliament") needs to fill the plot
   * width without being squashed: the dome that spans the width has a radius of
   * ~half the width, and its arc — offset by the configured center — must clear
   * the top and bottom edges. Returns 0 for non-hemicycle item layouts.
   */
  private itemHemicyclePlotHeight(plotWidth: number): number {
    const s = this.options.series?.[0] as { _internalType?: string; startAngle?: number; endAngle?: number; center?: (string | number)[] } | undefined;
    if (!s || s._internalType !== 'item' || s.startAngle == null || s.endAngle == null || plotWidth <= 0) return 0;
    const start = s.startAngle * (Math.PI / 180), end = s.endAngle * (Math.PI / 180);
    let sMax = 0, cMax = -Infinity, cMin = Infinity;
    for (let i = 0; i <= 180; i++) {
      const a = start + (end - start) * (i / 180);
      sMax = Math.max(sMax, Math.abs(Math.sin(a)));
      cMax = Math.max(cMax, Math.cos(a));
      cMin = Math.min(cMin, Math.cos(a));
    }
    const cyRaw = Array.isArray(s.center) ? s.center[1] : '50%';
    const cyPct = typeof cyRaw === 'string' && cyRaw.endsWith('%') ? parseFloat(cyRaw) / 100 : 0.5;
    const radius = (plotWidth / 2) / (sMax || 1);
    const topNeed = cMax > 0 ? (cMax * radius) / Math.max(cyPct, 0.05) : 0;
    const botNeed = cMin < 0 ? (-cMin * radius) / Math.max(1 - cyPct, 0.05) : 0;
    return Math.min(Math.ceil(Math.max(topNeed, botNeed)), Chart.MAX_AUTO_HEIGHT);
  }

  /**
   * Categories rendered down the vertical axis (heatmap rows, or the category
   * axis of an inverted/bar chart). Each one needs a minimum band so the labels
   * stay legible instead of piling up when the plot is short.
   */
  private verticalCategoryCount(): number {
    const series = this.options.series || [];
    const hasHeatmap = series.some(s => (s as { _internalType?: string })._internalType === 'heatmap');
    const axes = hasHeatmap ? this.options.yAxis : this.options.chart.inverted ? this.options.xAxis : null;
    if (!axes) return 0;
    let max = 0;
    for (const a of axes) {
      const n = a.categories?.length ?? 0;
      if (n > max) max = n;
    }
    return max;
  }

  private resolveHeight(configured: number | string | null | undefined, containerHeight: number): number {
    if (typeof configured === 'number') return configured;
    if (typeof configured === 'string') {
      if (configured.endsWith('%')) {
        return (parseFloat(configured) / 100) * containerHeight;
      }
      const parsed = parseFloat(configured);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
    return containerHeight || 400;
  }

  /** Draws the background and border under everything else; called again when they change. */
  private applyChartStyles(): void {
    const root = this.renderer.svg;
    root.selectChildren('.katucharts-background, .katucharts-border').remove();
    const above = (this.renderer.defs.node() as Element).nextSibling;
    const insertRect = () => root.insert('rect', () => above as any);

    const bg = this.options.chart.backgroundColor;
    if (bg) {
      insertRect()
        .attr('class', 'katucharts-background')
        .attr('width', this.chartWidth)
        .attr('height', this.chartHeight)
        .attr('fill', bg)
        .attr('rx', this.options.chart.borderRadius ?? 0);
    }

    if (this.options.chart.borderWidth) {
      insertRect()
        .attr('class', 'katucharts-border')
        .attr('width', this.chartWidth)
        .attr('height', this.chartHeight)
        .attr('fill', 'none')
        .attr('stroke', this.options.chart.borderColor || '#335cad')
        .attr('stroke-width', this.options.chart.borderWidth)
        .attr('rx', this.options.chart.borderRadius ?? 0);
    }
  }

  /** The plot area object is updated in place: axes, series, tooltip and crosshair hold on to it. */
  private computeLayout(): void {
    const next = this.layoutEngine.compute(this.options, this.chartWidth, this.chartHeight);
    if (this.layout) next.plotArea = Object.assign(this.layout.plotArea, next.plotArea);
    this.layout = next;
  }

  private refreshLayout(): void {
    this.computeLayout();
    this.placePlotFrame();
  }

  /** Moves what is drawn once and kept to the current plot area: the plot frame, its clip and the crosshair. */
  private placePlotFrame(): void {
    const { x, y, width, height } = this.layout.plotArea;
    /** Written only when it changes, as that makes the browser lay out the whole plot again. */
    setAttr(this.plotGroup.node()!, 'transform', `translate(${x},${y})`);
    this.plotGroup.selectChildren('.katucharts-plot-background, .katucharts-plot-border')
      .attr('width', width).attr('height', height);
    this.plotGroup.selectChildren('.katucharts-crosshair-x').attr('y2', height);
    this.plotGroup.selectChildren('.katucharts-crosshair-y').attr('x2', width);
    this.applyClip();
    this.tooltip?.updatePlotArea(this.layout.plotArea);
  }

  private applyPlotStyles(): void {
    this.plotGroup.selectChildren('.katucharts-plot-background, .katucharts-plot-border').remove();

    const plotBg = this.options.chart.plotBackgroundColor;
    if (plotBg) {
      this.plotGroup.insert('rect', '.katucharts-axis-group')
        .attr('class', 'katucharts-plot-background')
        .attr('width', this.layout.plotArea.width)
        .attr('height', this.layout.plotArea.height)
        .attr('fill', plotBg);
    }

    const plotBorderWidth = this.options.chart.plotBorderWidth;
    if (plotBorderWidth) {
      this.plotGroup.insert('rect', '.katucharts-axis-group')
        .attr('class', 'katucharts-plot-border')
        .attr('width', this.layout.plotArea.width)
        .attr('height', this.layout.plotArea.height)
        .attr('fill', 'none')
        .attr('stroke', this.options.chart.plotBorderColor || '#cccccc')
        .attr('stroke-width', plotBorderWidth);
    }

    this.plotGroup.attr('filter', this.options.chart.plotShadow ? 'drop-shadow(3px 3px 6px rgba(0,0,0,0.15))' : null);
  }

  /**
   * Recomputes the layout with the room the drawn axes need. The plot area object
   * is updated in place because the tooltip, crosshair, axes and series hold it.
   */
  private fitAxisSpace(space: SideSpace): void {
    const next = this.layoutEngine.compute(this.options, this.chartWidth, this.chartHeight, space);
    Object.assign(this.layout, next, { plotArea: Object.assign(this.layout.plotArea, next.plotArea) });
    this.placePlotFrame();
  }

  private createStructuralGroups(): void {
    this.titleGroup = this.renderer.createGroup('katucharts-title-group');
    this.renderTitles();

    this.plotGroup = this.renderer.createGroup('katucharts-plot-group');
    this.plotGroup.attr('transform', `translate(${this.layout.plotArea.x},${this.layout.plotArea.y})`);

    this.axisGroup = this.renderer.createGroup('katucharts-axis-group', this.plotGroup as any);
    this.seriesGroup = this.renderer.createGroup('katucharts-series-group', this.plotGroup as any);
    this.stackLabelsGroup = this.renderer.createGroup('katucharts-stack-labels-group', this.plotGroup as any);
    this.applyPlotStyles();
    this.applyClip();

    this.createTooltip();
    this.createLegend();
    this.createCredits();
    this.createExportButton();
    this.createCrosshair();
  }

  private applyClip(): void {
    /**
     * The plot-area clip is expanded by a small margin so that content sitting
     * just outside the bars/points — a value label above the tallest column, an
     * edge marker — is not sliced by the plot-area edge, while still clipping
     * panned/zoomed series content.
     */
    this.clipMargin = (!isNonCartesianChart(this.options.series) && !this.clipDisabled) ? CLIP_MARGIN : 0;
    const clip = [
      -this.clipMargin, -this.clipMargin,
      this.layout.plotArea.width + 2 * this.clipMargin,
      this.layout.plotArea.height + 2 * this.clipMargin,
    ] as const;
    if (this.clipPathId) this.renderer.updateClipPath(this.clipPathId, ...clip);
    else this.clipPathId = this.renderer.createClipPath(...clip);

    this.baseClipApplied = !isNonCartesianChart(this.options.series) && !this.clipDisabled;
    if (this.baseClipApplied) {
      setAttr(this.seriesGroup.node()!, 'clip-path', `url(#${this.clipPathId})`);
    }
  }

  private createTooltip(): void {
    this.tooltip?.destroy();
    this.tooltipEvents?.removeAllListeners();
    this.tooltipEvents = this.events.scope(show => this.withTime(show));
    this.tooltip = new Tooltip(this.options.tooltip, this.container, this.layout.plotArea, this.tooltipEvents);
    if (this.options.tooltip?.shared) {
      this.tooltip.setSharedPointsProvider((x) => this.collectSharedPointsAt(x));
    }
  }

  private createLegend(): void {
    this.legend?.destroy();
    this.legend = new Legend(
      { ...this.options.legend, _backgroundColor: this.options.chart.backgroundColor } as any,
      this.renderer.svg,
      this.events
    );
  }

  private createCredits(): void {
    this.credits?.destroy();
    this.credits = new Credits(this.options.credits, this.renderer.svg, this.chartWidth, this.chartHeight);
  }

  private createExportButton(): void {
    this.exportButton?.destroy();
    this.exportButton = null;
    if (this.options.exporting.enabled !== false) {
      this.exportButton = new ExportButton(
        this.options.exporting,
        this.renderer.svg,
        this.container,
        this.chartWidth,
        this.chartHeight,
        (type) => this.handleExportAction(type),
      );
    }
  }

  private crosshairOptions(options: InternalConfig): [xCrosshair: any, yCrosshair: any, hideDelay: number] {
    let xCrosshair = options.xAxis[0]?.crosshair;
    let yCrosshair = options.yAxis[0]?.crosshair;
    /**
     * `tooltip.crosshairs` (true or [x, y]) is the conventional shorthand for
     * enabling axis crosshairs alongside a shared tooltip; honor it when the
     * axes themselves don't already opt in.
     */
    const ttCrosshairs = (options.tooltip as any)?.crosshairs;
    if (ttCrosshairs) {
      const cx = Array.isArray(ttCrosshairs) ? ttCrosshairs[0] : ttCrosshairs;
      const cy = Array.isArray(ttCrosshairs) ? ttCrosshairs[1] : false;
      if (cx && !xCrosshair) xCrosshair = (typeof cx === 'object' ? cx : true) as any;
      if (cy && !yCrosshair) yCrosshair = (typeof cy === 'object' ? cy : true) as any;
    }
    /**
     * Match the crosshair's hide grace to the tooltip's so they appear and
     * vanish together — without it the crosshair flickers off in the gap
     * between point markers while the (delayed) tooltip stays visible.
     */
    const crosshairHideDelay = options.tooltip?.enabled === false
      ? 0
      : ((options.tooltip as any)?.hideDelay ?? 500);
    return [xCrosshair, yCrosshair, crosshairHideDelay];
  }

  private createCrosshair(): void {
    this.crosshair?.destroy();
    this.crosshairEvents?.removeAllListeners();
    this.crosshair = null;
    const [x, y, hideDelay] = this.crosshairOptions(this.options);
    if (!x && !y) return;
    this.crosshairEvents = this.events.scope(show => this.withTime(show));
    this.crosshair = new Crosshair(x, y, this.plotGroup as any, this.layout.plotArea, this.crosshairEvents, hideDelay);
  }

  /** Runs `draw` with this chart's `time.useUTC`, which the date helpers read from a module-wide setting. */
  private withTime(draw: () => void): void {
    const previous = getUseUTC();
    setUseUTC(this.options.time?.useUTC !== false);
    try {
      draw();
    } finally {
      setUseUTC(previous);
    }
  }

  private renderTitles(): void {
    renderChartTitles({
      titleGroup: this.titleGroup,
      container: this.container,
      options: this.options,
      layout: this.layout,
      chartWidth: this.visibleWidth(),
    });
  }

  /** The part of the chart's width on screen: less than `chartWidth` while the plot scrolls sideways. */
  private visibleWidth(): number {
    return this.useHorizontalScroll ? Math.min(this.scrollableOuterWidth, this.chartWidth) : this.chartWidth;
  }

  private buildAxes(): void {
    this.withTime(() => this.syncAxes());
  }

  /** Brings the axes in line with the config. An axis whose kind is unchanged stays the same object. */
  private syncAxes(): void {
    const timeZone = `${getUseUTC()}`;
    const sync = (current: AxisInstance | undefined, config: AxisInstance['config']): AxisInstance => {
      const axis: any = current;
      if (!axis || axis.config.type !== config.type || axis._timeZone !== timeZone) {
        return Object.assign(createAxis(config, this.layout.plotArea), { _timeZone: timeZone });
      }
      axis.config = config;
      axis.scale?.range?.(axis.getRange());
      return axis;
    };

    /**
     * Heatmaps center their color legend on the whole chart width, so the x-axis
     * title is asked to center the same way (instead of on the plot) to stay
     * aligned with that legend.
     */
    const centerXTitleOnChart = this.options.series.some(s => s._internalType === 'heatmap');
    this.xAxes = this.options.xAxis.map((cfg, i) => sync(
      this.xAxes[i],
      centerXTitleOnChart ? { ...cfg, _centerTitleOnChart: true, _chartWidth: this.chartWidth } as any : cfg
    ));
    const { sideLabelWidth } = this.layout;
    this.yAxes = this.options.yAxis.map((cfg, i) => sync(
      this.yAxes[i],
      sideLabelWidth > 0 ? { ...cfg, _sideLabelWidth: sideLabelWidth } as any : cfg
    ));
    this.xAxes.forEach((axis, i) => this.restoreUserExtremes(axis, this.userExtremes.x[i]));
    this.yAxes.forEach((axis, i) => this.restoreUserExtremes(axis, this.userExtremes.y[i]));
  }

  private restoreUserExtremes(axis: AxisInstance, stored: [number | null, number | null] | undefined): void {
    axis.chart = this;
    axis.userMin = stored?.[0] ?? null;
    axis.userMax = stored?.[1] ?? null;
  }

  /** Called by `axis.setExtremes` so the range survives `redraw()` and rebuilds. */
  storeUserExtremes(axis: AxisInstance): void {
    const xi = this.xAxes.indexOf(axis);
    const yi = this.yAxes.indexOf(axis);
    const entry: [number | null, number | null] | undefined = axis.hasUserExtremes()
      ? [axis.userMin ?? null, axis.userMax ?? null]
      : undefined;
    if (xi >= 0) this.userExtremes.x[xi] = entry;
    if (yi >= 0) this.userExtremes.y[yi] = entry;
  }

  /**
   * Re-renders axes and series for new extremes without recomputing the layout
   * or replaying entry animations, then fires `afterSetExtremes`.
   */
  redrawExtremes(animate = false): void {
    if (this.destroyed) return;
    this.pendingData = null;
    if (this.syncConfigToData()) this.buildAxes();
    this.suppressSeriesAnimation = !animate;
    try {
      this.renderAll();
    } finally {
      this.suppressSeriesAnimation = false;
    }
    this.refreshFixedOverlay();
    this.interactions.syncResetButton();
    for (const axis of [...this.xAxes, ...this.yAxes]) axis.flushAfterSetExtremes();
    this.events.emit('chart:afterZoom');
  }

  /** Highcharts `chart.zoomOut()`: clears every zoomed axis back to its data range. */
  zoomOut(): void {
    this.interactions.zoomOut();
  }

  /** Highcharts `chart.showResetZoom()`. */
  showResetZoom(): void {
    this.interactions.showResetZoom();
  }

  private createSeries(config: InternalSeriesConfig): BaseSeries {
    const type = config._internalType;
    let Ctor = ChartRegistry.getType(type);
    if (!Ctor) {
      console.warn(`KatuCharts: unknown series type "${type}", falling back to line`);
      Ctor = ChartRegistry.getType('line');
      if (!Ctor) throw new Error('KatuCharts: line series type not registered');
    }

    const series = new Ctor(config) as BaseSeries;
    series.setHost({
      dataChanged: (s, duration, replay) => this.onDataChanged(s, duration, replay),
      optionsChanged: (s, options, redraw) => this.updateSeriesOptions(s, options, redraw),
    });
    return series;
  }

  /**
   * For a shared tooltip: returns the point of every tracked, visible series at
   * the given x, so a single hover renders the whole column. A series without a
   * point there is left out, as are series with mouse tracking disabled (e.g. indicator band fills).
   */
  private collectSharedPointsAt(x: number | string): TooltipPointData[] {
    const result: TooltipPointData[] = [];
    const xNum = Number(x);

    for (let i = 0; i < this.seriesInstances.length; i++) {
      const s = this.seriesInstances[i];
      const cfg = this.options.series[i];
      if (!s.visible || cfg.enableMouseTracking === false) continue;

      const data = s.data;
      if (!data || data.length === 0) continue;

      const best: any = data.find(p => p.x !== undefined && p.x !== null && Number(p.x) === xNum);
      if (!best) continue;

      const yVal = best.close ?? best.y ?? best.high;
      if (yVal === null || yVal === undefined) continue;

      const xAxis = this.xAxes[cfg._xAxisIndex] || this.xAxes[0];
      const yAxis = this.yAxes[cfg._yAxisIndex] || this.yAxes[0];

      result.push({
        point: best,
        plotX: xAxis.getPixelForValue(best.x),
        plotY: yAxis.getPixelForValue(yVal),
        series: {
          name: cfg.name ?? '',
          color: (s as any).getColor?.() ?? cfg.color ?? '#333',
          config: cfg,
        },
      });
    }

    return result;
  }

  private renderAll(): void {
    this.withTime(() => this.drawAll());
    this.fireDrawEvents('render');
  }

  private drawAll(): void {
    this.updateAxesDomains();
    this.updateTooltipCategories();
    this.renderAxes();
    this.updateZoomClip();
    this.renderSeriesInstances();
    this.renderStackLabels();
    this.raiseplotLineLabels();
    this.renderLegend();
  }

  /**
   * Fires `render`/`redraw`. A handler may change the chart again: what that
   * draws fires nothing, or the handler would run forever.
   */
  private fireDrawEvents(...names: ('render' | 'redraw')[]): void {
    if (this.firingDrawEvents) return;
    this.firingDrawEvents = true;
    try {
      names.forEach(name => this.fireEvent(name));
    } finally {
      this.firingDrawEvents = false;
    }
  }

  /**
   * While zoomed, series are clipped to the exact plot area so points outside
   * the zoomed range don't spill over the axes, as in Highcharts. This includes
   * types that skip clipping only to show edge markers whole (bubbles), but not
   * a series the user explicitly set to `clip: false`.
   */
  private updateZoomClip(): void {
    if (!this.seriesGroup || isNonCartesianChart(this.options.series)) return;
    const zoomed = [...this.xAxes, ...this.yAxes].some(a => a.hasUserExtremes());
    /**
     * Several series types force `clip: false` on their own config, so only a
     * `clip: false` the user actually wrote (on a series or in plotOptions) counts.
     */
    const user: any = this.originalUserOptions || {};
    const plotOpts = user.plotOptions || {};
    const userNoClip = plotOpts.series?.clip === false
      || OptionsParser.normalizeSeriesList(user.series).some((s: any) => s?.clip === false || plotOpts[s?.type || user.chart?.type || 'line']?.clip === false);
    const pa = this.layout.plotArea;
    if (zoomed && !userNoClip) {
      if (!this.zoomClipId) this.zoomClipId = this.renderer.createClipPath(0, 0, pa.width, pa.height);
      else this.renderer.updateClipPath(this.zoomClipId, 0, 0, pa.width, pa.height);
      this.seriesGroup.attr('clip-path', `url(#${this.zoomClipId})`);
    } else if (this.baseClipApplied) {
      this.seriesGroup.attr('clip-path', `url(#${this.clipPathId})`);
    } else {
      this.seriesGroup.attr('clip-path', null);
    }
  }

  private formatStackLabel(total: number, cfg: NonNullable<AxisOptions['stackLabels']>): string {
    if (cfg.formatter) {
      return cfg.formatter.call({ total });
    }
    if (cfg.format) {
      return stripHtmlTags(templateFormat(cfg.format, { total }));
    }
    if (this.options.chart.numberFormatter) {
      return this.options.chart.numberFormatter(total);
    }
    return formatTotal(total);
  }

  private renderStackLabels(): void {
    if (!this.stackLabelsGroup) return;
    this.stackLabelsGroup.selectAll('*').remove();
    const drawn: { node: SVGTextElement; total: number; box: TextBox }[] = [];

    for (let axisIndex = 0; axisIndex < this.yAxes.length; axisIndex++) {
      const axis = this.yAxes[axisIndex];
      const stackCfg = axis.config.stackLabels;
      if (!stackCfg?.enabled) continue;

      const related = this.seriesInstances
        .map((series, idx) => ({ series, cfg: this.options.series[idx] }))
        .filter(({ series, cfg }) =>
          series.visible &&
          cfg._yAxisIndex === axisIndex &&
          (cfg._internalType === 'column' || cfg._internalType === 'bar') &&
          cfg.stacking &&
          cfg.stacking !== 'percent'
        );

      if (related.length === 0) continue;

      const stacks = new Map<string, {
        totals: Map<number | string, number>;
        series: BaseSeries[];
        type: string;
        xAxis: AxisInstance;
        yAxis: AxisInstance;
      }>();

      for (const { series, cfg } of related) {
        const key = stackKey(cfg);
        if (!stacks.has(key)) {
          stacks.set(key, {
            totals: new Map<number | string, number>(),
            series: [],
            type: cfg._internalType,
            xAxis: this.xAxes[cfg._xAxisIndex] || this.xAxes[0],
            yAxis: this.yAxes[cfg._yAxisIndex] || this.yAxes[0],
          });
        }
        const entry = stacks.get(key)!;
        entry.series.push(series);
        accumulateStackTotals(series.data, entry.totals);
      }

      const axisGroup = this.stackLabelsGroup.append('g')
        .attr('class', `katucharts-stack-labels katucharts-stack-labels-axis-${axisIndex}`);

      for (const [stackKey, stack] of stacks) {
        const stackGroup = axisGroup.append('g')
          .attr('class', 'katucharts-stack-labels-stack')
          .attr('data-stack-key', stackKey);

        const slotOffset = (stack.series[0] as { getBarCenterOffset?: () => number }).getBarCenterOffset?.() ?? 0;

        for (const [xKey, total] of stack.totals.entries()) {
          if (!isFinite(total) || total === 0) continue;
          const text = this.formatStackLabel(total, stackCfg);
          const isHorizontal = stack.type === 'bar' || !!this.options.chart.inverted;
          const isNegative = total < 0;
          const categoryCenter = stack.xAxis.getPixelForValue(xKey) + slotOffset;
          const totalPixel = stack.yAxis.getPixelForValue(total);
          const defaultAlign = isHorizontal ? (isNegative ? 'end' : 'start') : 'middle';
          const defaultBaseline = isHorizontal ? 'central' : (isNegative ? 'hanging' : 'auto');
          const defaultX = isHorizontal ? totalPixel + (isNegative ? -6 : 6) : categoryCenter;
          const defaultY = isHorizontal ? categoryCenter : totalPixel + (isNegative ? 6 : -6);
          const x = defaultX + (stackCfg.x ?? 0);
          const y = defaultY + (stackCfg.y ?? 0);

          const label = stackGroup.append('text')
            .attr('class', 'katucharts-stack-label')
            .attr('x', x)
            .attr('y', y)
            .attr('text-anchor', stackCfg.align === 'left' ? 'start' : stackCfg.align === 'right' ? 'end' : defaultAlign)
            .text(text);

          if (stackCfg.verticalAlign === 'middle' || isHorizontal) {
            label.attr('dominant-baseline', defaultBaseline);
          } else if (stackCfg.verticalAlign === 'bottom') {
            label.attr('dominant-baseline', 'hanging');
          }

          const style = stackCfg.style || {};
          label
            .style('fill', style.color ?? '#000000')
            .style('font-size', style.fontSize ?? '11px')
            .style('font-weight', style.fontWeight ?? 'bold');

          if (style.textOutline) {
            label.style('text-shadow', style.textOutline as string);
          }

          if (stackCfg.rotation) {
            label.attr('transform', `rotate(${stackCfg.rotation},${x},${y})`);
          }

          if (!stackCfg.allowOverlap) {
            const fontPx = parseFontSizePx((style.fontSize as string) ?? '11px');
            const width = measureTextWidth(text, fontPx, String(style.fontWeight ?? 'bold'));
            const anchor = label.attr('text-anchor');
            const baseline = label.attr('dominant-baseline');
            const left = anchor === 'start' ? 0 : anchor === 'end' ? -width : -width / 2;
            const top = baseline === 'hanging' ? 0 : baseline === 'central' ? -fontPx / 2 : -fontPx;
            drawn.push({
              node: label.node() as SVGTextElement,
              total: Math.abs(total),
              box: rotatedBox(x, y, left, top, width, fontPx, stackCfg.rotation ?? 0),
            });
          }
        }
      }
    }

    /** The largest totals keep their place; a smaller one that would print over them is left out. */
    const kept: TextBox[] = [];
    for (const { node, box } of drawn.sort((a, b) => b.total - a.total)) {
      if (kept.some(k => box.x1 < k.x2 && box.x2 > k.x1 && box.y1 < k.y2 && box.y2 > k.y1)) node.remove();
      else kept.push(box);
    }
  }

  private raiseplotLineLabels(): void {
    const plotGroupNode = (this.plotGroup as any).node() as SVGGElement | null;
    if (!plotGroupNode) return;
    this.axisGroup.selectAll('.katucharts-plot-line-label').each(function() {
      plotGroupNode.appendChild(this as Node);
    });
  }

  private updateTooltipCategories(): void {
    this.axes.updateTooltipCategories();
  }

  private updateAxesDomains(): void {
    this.axes.updateAxesDomains();
  }

  /**
   * Folds per-group positive and negative stack sums into a single absolute-
   * height map per category, used as the denominator for percent stacking.
   */
  private buildAbsStackTotals(
    pos: Map<string, Map<number | string, number>>,
    neg: Map<string, Map<number | string, number>>
  ): Map<string, Map<number | string, number>> {
    const out = new Map<string, Map<number | string, number>>();
    for (const sk of pos.keys()) {
      const m = new Map<number | string, number>();
      const p = pos.get(sk)!;
      const n = neg.get(sk) || new Map();
      for (const k of new Set([...p.keys(), ...n.keys()])) m.set(k, absStackTotal(k, p, n));
      out.set(sk, m);
    }
    return out;
  }

  private renderAxes(): void {
    this.axes.renderAxes();
  }

  /** Side-by-side slot of every series among the visible ones of its type. */
  private computeGroupSlots(): GroupSlot[] {
    return groupSlots(
      this.options.series,
      this.seriesInstances.map(s => s.visible),
      this.options.series.map(cfg => {
        const axis = this.options.yAxis[cfg._yAxisIndex];
        return `${axis?.top ?? ''}/${axis?.height ?? ''}`;
      })
    );
  }

  private renderSeriesInstances(): void {
    this.seriesGroup.selectAll('*').remove();
    this.seriesEvents.removeAllListeners();

    const slots = this.computeGroupSlots();

    const chartAnimate = this.options.chart.animation !== false;

    const buildStackKey = stackKey;

    const stackSeriesCount = new Map<string, number>();
    const stackSeriesIndex = new Map<string, number>();
    const stackTotalsPos = new Map<string, Map<number | string, number>>();
    const stackTotalsNeg = new Map<string, Map<number | string, number>>();
    const precomputedOffsetsPos = new Map<number, Map<number | string, number>>();
    const precomputedOffsetsNeg = new Map<number, Map<number | string, number>>();
    for (let i = 0; i < this.options.series.length; i++) {
      const cfg = this.options.series[i];
      if (cfg.stacking) {
        const s = this.seriesInstances[i];
        s.processData();
        // A hidden series contributes nothing to the stack: excluding it lets the
        // remaining series re-stack to close the gap and, for percent stacking,
        // renormalise to 100%. Mirrors the animated-redraw path so a full render
        // and a legend toggle agree.
        if (!s.visible) continue;
        const sk = buildStackKey(cfg);
        stackSeriesCount.set(sk, (stackSeriesCount.get(sk) || 0) + 1);
        if (!stackTotalsPos.has(sk)) { stackTotalsPos.set(sk, new Map()); stackTotalsNeg.set(sk, new Map()); }
        accumulateSignedStackTotals(s.data, stackTotalsPos.get(sk)!, stackTotalsNeg.get(sk)!);
      }
    }

    const stackTotalsAbs = this.buildAbsStackTotals(stackTotalsPos, stackTotalsNeg);

    const fwdPos = new Map<string, Map<number | string, number>>();
    const fwdNeg = new Map<string, Map<number | string, number>>();
    for (let i = 0; i < this.options.series.length; i++) {
      const cfg = this.options.series[i];
      if (!cfg.stacking) continue;
      const sk = buildStackKey(cfg);
      if (!fwdPos.has(sk)) { fwdPos.set(sk, new Map()); fwdNeg.set(sk, new Map()); }
      precomputedOffsetsPos.set(i, new Map(fwdPos.get(sk)!));
      precomputedOffsetsNeg.set(i, new Map(fwdNeg.get(sk)!));
      // Skip hidden series so they don't advance the running offset — otherwise a
      // series stacked above a hidden one floats above an empty gap.
      if (!this.seriesInstances[i].visible) continue;
      accumulateSignedStackTotals(this.seriesInstances[i].data, fwdPos.get(sk)!, fwdNeg.get(sk)!);
    }

    for (let i = 0; i < this.seriesInstances.length; i++) {
      const series = this.seriesInstances[i];
      const cfg = this.options.series[i];
      const xAxis = this.xAxes[cfg._xAxisIndex] || this.xAxes[0];
      const yAxis = this.yAxes[cfg._yAxisIndex] || this.yAxes[0];

      let stackOffsetsPos: Map<number | string, number> | undefined;
      let stackOffsetsNeg: Map<number | string, number> | undefined;
      if (cfg.stacking) {
        stackOffsetsPos = precomputedOffsetsPos.get(i) || new Map();
        stackOffsetsNeg = precomputedOffsetsNeg.get(i) || new Map();
      }

      const context: SeriesContext = {
        plotArea: this.layout.plotArea,
        chartWidth: this.chartWidth,
        visibleWidth: this.visibleWidth(),
        xAxis,
        yAxis,
        colorIndex: i,
        colors: this.options.colors,
        events: this.seriesEvents,
        chartGroup: this.seriesGroup as any,
        plotGroup: this.plotGroup as any,
        totalSeriesOfType: cfg.stacking ? (stackSeriesCount.get(buildStackKey(cfg)) || 1) : slots[i].count,
        indexInType: cfg.stacking ? (stackSeriesIndex.get(buildStackKey(cfg)) || 0) : slots[i].index,
        stackGroupCount: slots[i].count,
        stackGroupIndex: slots[i].index,
        animate: chartAnimate && !this.suppressSeriesAnimation && cfg.animation !== false,
        stackOffsets: stackOffsetsPos,
        stackOffsetsPos,
        stackOffsetsNeg,
        stackTotals: cfg.stacking ? stackTotalsAbs.get(buildStackKey(cfg)) : undefined,
        allSeries: this.seriesInstances,
        inverted: !!this.options.chart.inverted,
        legendConfig: this.options.legend,
        colorAxisOffset: this.layout.colorAxisOffset,
        pane: this.options.pane,
        backgroundColor: this.options.chart.backgroundColor,
        chart: this,
      };

      series.processData();
      series.init(context);
      series.render();

      if (cfg.stacking && series.visible) {
        const stackKey = buildStackKey(cfg);
        stackSeriesIndex.set(stackKey, (stackSeriesIndex.get(stackKey) || 0) + 1);
      }
      series.setOnVisibilityChange((dur) => this.animatedRedraw(dur));
      this.drawn.set(series, this.drawInputs(series, context));

      this.renderSharedDataLabels(series, cfg, xAxis, yAxis);
    }

    this.declutterColumnDataLabels();
    this.reorderSeriesByZIndex();
  }

  private drawInputs(series: BaseSeries, context: Partial<SeriesContext>): DrawInputs {
    const { width, height } = this.layout.plotArea;
    const scaleOf = (axis?: AxisInstance): unknown[] => {
      const scale: any = axis?.scale;
      const domain: any[] = scale?.domain?.() ?? [];
      /** The domain of a category axis counts from 0 to its length. */
      const ends = axis?.config.type === 'category' ? [domain.length] : domain.map(Number);
      return [...ends, ...(scale?.range?.() ?? []), axis?.pointRange];
    };
    return {
      config: series.config,
      points: series.config._processedData,
      version: series.dataVersion,
      axes: [context.xAxis, context.yAxis],
      values: [
        width, height, scaleOf(context.xAxis), scaleOf(context.yAxis), context.inverted,
        context.totalSeriesOfType, context.indexInType, context.stackGroupCount, context.stackGroupIndex,
        context.colorIndex, context.colors, context.backgroundColor,
        /** Markers without a symbol take one by their place among the series of their type. */
        this.options.series.map(s => s._internalType).join(),
      ],
      stack: [context.stackOffsetsPos, context.stackOffsetsNeg, context.stackTotals],
    };
  }

  /** Value labels of the cartesian types that don't draw their own. */
  private renderSharedDataLabels(series: BaseSeries, cfg: InternalSeriesConfig, xAxis: AxisInstance, yAxis: AxisInstance): void {
    if (!cfg.dataLabels?.enabled
        || NON_CARTESIAN_TYPES.has(cfg._internalType)
        || SELF_RENDERED_DATALABEL_TYPES.has(cfg._internalType)) return;
    series['group'].selectChildren('[class="katucharts-data-labels"]').remove();
    DataLabels.render(
      series['group'],
      series.data,
      cfg.dataLabels,
      xAxis, yAxis,
      cfg.name || ''
    );
  }

  /**
   * After the columns draw their value labels, spread the ones that pile up
   * inside a single bar. Labels are grouped by the bar they sit on (same centre
   * on the category axis) and, where two would overlap, the later one is nudged
   * along the bar to the nearest free slot — staying inside the plot — so a tall
   * bar's thin segments relocate their numbers into open space instead of
   * printing them on top of each other. Vertical columns spread along y,
   * horizontal bars along x. Runs after every draw so the layout survives a
   * legend toggle.
   */
  private declutterColumnDataLabels(): void {
    const isBar = (t: string) => t === 'column' || t === 'bar';
    const active = this.options.series.some(
      (cfg, i) => this.seriesInstances[i]?.visible && cfg.dataLabels?.enabled && isBar(cfg._internalType)
    );
    if (!active) return;

    const inverted = !!this.options.chart.inverted;
    const plotSize = inverted ? this.layout.plotArea.width : this.layout.plotArea.height;
    if (!(plotSize > 0)) return;

    type L = { el: SVGTextElement; main: number; cross: number; thick: number };
    const labels: L[] = [];
    for (let i = 0; i < this.seriesInstances.length; i++) {
      const s = this.seriesInstances[i];
      const cfg = this.options.series[i];
      if (!s.visible || !cfg.dataLabels?.enabled || !isBar(cfg._internalType)) continue;
      const group = (s as any).group;
      if (!group) continue;
      group.selectAll('.katucharts-data-labels text').each(function (this: SVGTextElement) {
        const x = parseFloat(this.getAttribute('x') || '0');
        const y = parseFloat(this.getAttribute('y') || '0');
        let w = 8, h = 12;
        try { const b = this.getBBox(); w = b.width; h = b.height; } catch { /* not laid out yet */ }
        // `main` is the axis we spread along; `cross` groups labels onto one bar.
        labels.push(inverted
          ? { el: this, main: x, cross: Math.round(y), thick: w }
          : { el: this, main: y, cross: Math.round(x), thick: h });
      });
    }
    if (labels.length < 2) return;

    const bars = new Map<number, L[]>();
    for (const l of labels) {
      const arr = bars.get(l.cross);
      if (arr) arr.push(l); else bars.set(l.cross, [l]);
    }

    const gap = 1;
    for (const arr of bars.values()) {
      if (arr.length < 2) continue;
      arr.sort((a, b) => a.main - b.main);
      let moved = false;
      for (let i = 1; i < arr.length; i++) {
        const need = arr[i - 1].main + arr[i - 1].thick / 2 + gap + arr[i].thick / 2;
        if (arr[i].main < need - 0.5) { arr[i].main = need; moved = true; }
      }
      if (!moved) continue;
      // Slide the whole run back inside the plot if it pushed off either end.
      const last = arr[arr.length - 1];
      const over = (last.main + last.thick / 2) - plotSize;
      if (over > 0) arr.forEach(l => { l.main -= over; });
      const first = arr[0];
      const under = (first.thick / 2) - first.main;
      if (under > 0) arr.forEach(l => { l.main += under; });
      for (const l of arr) l.el.setAttribute(inverted ? 'x' : 'y', String(l.main));
    }
  }

  /**
   * Paints series in ascending `zIndex` order so a higher-zIndex series sits on
   * top — e.g. a line (zIndex 1) over its linked area band (zIndex 0), instead
   * of the band covering the line's markers. Stable for the all-default (0)
   * case, so the original order is preserved when no zIndex is set.
   */
  private reorderSeriesByZIndex(): void {
    const parent = (this.seriesGroup as any)?.node?.() as SVGGElement | undefined;
    if (!parent) return;
    const groups = Array.from(parent.querySelectorAll(':scope > g.katucharts-series')) as SVGGElement[];
    if (groups.length < 2) return;
    const zByIndex = new Map(this.seriesInstances.map(s => [s.config.index, s.config.zIndex ?? 0]));
    const decorated = groups.map((g, i) => ({
      g, i, z: zByIndex.get(Number(g.getAttribute('data-series-index'))) ?? 0,
    }));
    decorated.sort((a, b) => (a.z - b.z) || (a.i - b.i));
    /** Anything drawn after the series, such as the tick labels of a polar chart, stays above them. */
    const above = groups[groups.length - 1].nextSibling;
    /** Moving a group makes the browser lay out all of it again. */
    if (decorated.every((d, i) => d.g === groups[i])) return;
    for (const d of decorated) parent.insertBefore(d.g, above);
  }

  private renderLegend(): void {
    if (this.legend) {
      this.legend.render(this.seriesInstances, this.layout.legendArea);
    }
  }

  private setupReflow(): void {
    if (typeof ResizeObserver === 'undefined') return;

    const handleResize = debounce(() => this.reflow(), 100);
    this.resizeObserver = new ResizeObserver(handleResize);
    this.resizeObserver.observe(this.container);
  }

  private fireEvent(name: string, ...args: any[]): void {
    this.events.emit(`chart:${name}`, this, ...args);
    const handler = this.options.chart.events?.[name as keyof typeof this.options.chart.events];
    if (typeof handler === 'function') {
      (handler as Function).call(this, ...args);
    }
  }

  /**
   * Plot geometry exposed for custom `chart.events.render` callbacks.
   */
  get plotLeft(): number { return this.layout.plotArea.x; }
  get plotTop(): number { return this.layout.plotArea.y; }
  get plotWidth(): number { return this.layout.plotArea.width; }
  get plotHeight(): number { return this.layout.plotArea.height; }

  get plotRenderer() {
    const sg = this.seriesGroup as any;
    const xAxes = this.xAxes;
    const yAxes = this.yAxes;
    const pa = this.layout.plotArea;
    return {
      rect(x: number, y: number, w: number, h: number) {
        return sg.insert('rect', ':first-child').attr('x', x).attr('y', y).attr('width', w).attr('height', h);
      },
      circle(cx: number, cy: number, r: number) {
        return sg.insert('circle', ':first-child').attr('cx', cx).attr('cy', cy).attr('r', r);
      },
      ellipse(cx: number, cy: number, rx: number, ry: number) {
        return sg.insert('ellipse', ':first-child').attr('cx', cx).attr('cy', cy).attr('rx', rx).attr('ry', ry);
      },
      path(d: string) {
        return sg.insert('path', ':first-child').attr('d', d);
      },
      line(x1: number, y1: number, x2: number, y2: number) {
        return sg.insert('line', ':first-child').attr('x1', x1).attr('y1', y1).attr('x2', x2).attr('y2', y2);
      },
      text(str: string, x: number, y: number) {
        return sg.append('text').attr('x', x).attr('y', y).text(str);
      },
      group(className?: string) {
        const g = sg.insert('g', ':first-child');
        if (className) g.attr('class', className);
        g.style('pointer-events', 'none');
        return g;
      },
      get plotArea() { return { x: 0, y: 0, width: pa.width, height: pa.height }; },
      get localPlotArea() { return { x: 0, y: 0, width: pa.width, height: pa.height }; },
      xAxis: {
        toPixels(val: number, axisIdx = 0) { return xAxes[axisIdx]?.getPixelForValue(val) ?? 0; },
      },
      yAxis: {
        toPixels(val: number, axisIdx = 0) { return yAxes[axisIdx]?.getPixelForValue(val) ?? 0; },
      },
    };
  }

  private setupResponsive(): void {
    this.responsiveEngine = this.options.responsive?.rules?.length ? new ResponsiveEngine(this.options.responsive) : null;
  }

  /** Re-evaluates the responsive rules for a size; true when the ones that apply changed. */
  private updateActiveRules(width: number, height: number): boolean {
    const before = this.activeRules;
    /** A plot that scrolls sideways is wider than the screen; the rules are about the screen. */
    if (this.useHorizontalScroll) width = Math.min(width, this.scrollableOuterWidth);
    const matching = this.responsiveEngine?.evaluate(width, height).matchingIndices ?? [];
    this.activeRules = matching.map(i => this.responsiveEngine!.getRules()[i]);
    return before.length !== this.activeRules.length || before.some((rule, i) => rule !== this.activeRules[i]);
  }

  /**
   * The internal config for the user options with the active responsive rules on
   * top. A plain axis object in a rule means the first axis, as in Highcharts,
   * except in the built-in rule, whose small-screen fonts suit every axis.
   */
  private buildConfig(): InternalConfig {
    this.syncUserOptions();
    const allAxes = this.parser.usesBuiltInRules(this.originalUserOptions);
    let options = this.originalUserOptions;
    for (const rule of this.activeRules) {
      options = mergeUserOptions(options, rule.chartOptions, { oneToOne: false, allAxes });
    }

    if (this.drillLevels.length > 0) options = this.withDrilledCategories(options);

    /** Points already read are passed on as they are, so they stay the same objects. */
    const series = options.series as UserSeries[];
    const current = new Map(this.seriesInstances.map(s => [this.runtimeConfig(s)._uid, this.runtimeConfig(s)]));
    const livePoints = new Map<number, PointOptions[]>();
    series.forEach((s, i) => {
      const live = current.get(s._uid);
      if (live && !isIndicatorType(s.type) && live._dataSource === s.data && live._dataShape === dataShapeOf(s, options.chart?.type)) {
        livePoints.set(i, live._processedData);
      }
    });

    const config = this.parser.parse(
      { ...options, series: series.map((s, i) => (livePoints.has(i) ? { ...s, data: undefined } : s)) },
      livePoints
    );
    const byUid = new Map(series.map(s => [s._uid, s]));
    for (const cfg of config.series as RuntimeSeriesConfig[]) {
      const source = byUid.get(cfg._uid)!;
      cfg._dataSource = source.data;
      cfg._dataShape = dataShapeOf(source, options.chart?.type);
    }
    /** Read before the series are built: several types set `clip: false` on their own config. */
    this.clipDisabled = config.series.some(s => s.clip === false || NO_CLIP_TYPES.has(s._internalType));
    return config;
  }

  /**
   * The categories of an axis name the points of the top level. A drilldown
   * series whose points bring their own names is labelled with those instead;
   * the user options keep the categories for the way back.
   */
  private withDrilledCategories(options: KatuChartsOptions): KatuChartsOptions {
    if (!options.xAxis) return options;
    const isNamed = (p: any): boolean => (Array.isArray(p) ? typeof p[0] === 'string' : p?.name !== undefined);
    const named = new Set((options.series ?? [])
      .filter(s => Array.isArray(s.data) && s.data.some(isNamed))
      .map(s => s.xAxis ?? 0));
    const relabel = (axis: AxisOptions, i: number): AxisOptions => {
      if (!axis?.categories || !(named.has(i) || (axis.id !== undefined && named.has(axis.id)))) return axis;
      const { categories: _parent, ...own } = axis;
      return { ...own, type: 'category' };
    };
    return { ...options, xAxis: Array.isArray(options.xAxis) ? options.xAxis.map(relabel) : relabel(options.xAxis, 0) };
  }

  private runtimeConfig(series: BaseSeries): RuntimeSeriesConfig {
    return series.config as RuntimeSeriesConfig;
  }

  /** Records what changed through the series objects (data, visibility) in the user options. */
  private syncUserOptions(): void {
    const byUid = new Map((this.originalUserOptions.series as UserSeries[]).map(s => [s._uid, s]));
    for (const series of this.seriesInstances) {
      const cfg = this.runtimeConfig(series);
      const own = byUid.get(cfg._uid);
      /** An indicator draws several series from one entry: those keep their own state. */
      if (!own || isIndicatorType(own.type)) continue;
      if (cfg._dataChanged) {
        own.data = cfg._dataSource = cfg._processedData;
        cfg._dataChanged = false;
      }
      if (series.userVisible !== undefined) {
        own.visible = series.userVisible;
        series.userVisible = undefined;
      }
    }
  }

  /** Whether the config itself depends on the points: padded categories, indicators, row labels. */
  private configFollowsData(): boolean {
    return [...this.options.xAxis, ...this.options.yAxis].some(a => (a.categories?.length ?? 0) > 0)
      || this.options.series.some(s => PARSED_FROM_DATA_TYPES.has(s._internalType))
      || this.hasIndicators();
  }

  private hasIndicators(): boolean {
    return (this.originalUserOptions.series as UserSeries[]).some(s => isIndicatorType(s.type));
  }

  private syncConfigToData(): boolean {
    if (!this.seriesInstances.some(s => this.runtimeConfig(s)._dataChanged) || !this.configFollowsData()) return false;
    this.applyConfig();
    return true;
  }

  /**
   * Rebuilds the config and hands it to the series. A series that is still there
   * with the same type keeps its object; anything else asks for a full redraw.
   */
  private applyConfig(): void {
    const previous = this.options;
    const config = this.buildConfig();

    /** One user series can expand into several (indicators), told apart by their order. */
    const keyer = () => {
      const seen = new Map<number, number>();
      return (cfg: InternalSeriesConfig): string => {
        const uid = (cfg as RuntimeSeriesConfig)._uid;
        const nth = seen.get(uid) ?? 0;
        seen.set(uid, nth + 1);
        return `${uid}:${nth}`;
      };
    };
    const before = this.seriesInstances;
    const currentKey = keyer();
    const left = new Map(before.map(s => [currentKey(s.config), s]));

    const nextKey = keyer();
    this.seriesInstances = config.series.map(cfg => {
      const key = nextKey(cfg);
      const series = left.get(key);
      if (series?.userVisible !== undefined) cfg.visible = series.userVisible;
      if (!series || series.config._internalType !== cfg._internalType) {
        const created = this.createSeries(cfg);
        created.userVisible = series?.userVisible;
        return created;
      }
      left.delete(key);
      const wasVisible = series.visible;
      const groupOptions = GROUP_OPTIONS.map(k => series.config[k]);
      series.adoptConfig(cfg);
      /** Compared once adopted: several types set options of their own (`clip`) on the config they get. */
      if (GROUP_OPTIONS.some((k, i) => !deepEqual(groupOptions[i], cfg[k]))) this.structureChanged = true;
      if (series.visible !== wasVisible) {
        series['group']?.interrupt().attr('opacity', cfg.opacity ?? 1).style('display', series.visible ? '' : 'none');
      }
      return series;
    });
    left.forEach(series => series.destroy());

    this.state.setConfig(config);
    this.options = config;
    if (left.size > 0
        || this.seriesInstances.length !== before.length
        || this.seriesInstances.some((s, i) => s !== before[i])
        || !!previous.chart.inverted !== !!config.chart.inverted
        || !!previous.chart.polar !== !!config.chart.polar) {
      this.structureChanged = true;
    }
  }

  /** Replaces the parts drawn once per chart (tooltip, legend, frame...) whose options changed. */
  private refreshComponents(before: InternalConfig): void {
    const now = this.options;
    const changed = (key: keyof InternalConfig) => !deepEqual(before[key], now[key]);
    const restyled = (['backgroundColor', 'borderWidth', 'borderColor', 'borderRadius'] as const)
      .some(k => before.chart[k] !== now.chart[k]);

    if (restyled) this.applyChartStyles();
    if ((['plotBackgroundColor', 'plotBorderWidth', 'plotBorderColor', 'plotShadow'] as const)
      .some(k => before.chart[k] !== now.chart[k])) this.applyPlotStyles();
    if (changed('tooltip')) this.createTooltip();
    if (changed('legend') || restyled) this.createLegend();
    if (changed('credits')) this.createCredits();
    if (changed('exporting')) this.createExportButton();
    if (!deepEqual(this.crosshairOptions(before), this.crosshairOptions(now))) this.createCrosshair();
  }

  /**
   * Brings the chart to the current user options, after any of them changed.
   */
  private applyUserOptions(redraw: boolean, animation?: boolean | { duration?: number }, resize = false): void {
    const before = this.options;
    this.applyConfig();

    if (!deepEqual(before.responsive, this.options.responsive)) {
      this.setupResponsive();
      if (this.updateActiveRules(this.chartWidth, this.chartHeight)) this.applyConfig();
    }
    if (resize) {
      if (this.options.chart.height != null) this.autoHeight = false;
      const { width, height } = this.measureSize();
      if (width !== this.chartWidth || height !== this.chartHeight) {
        if (this.updateActiveRules(width, height)) this.applyConfig();
        this.applySize(width, height);
        this.structureChanged = true;
      }
    }
    this.refreshComponents(before);
    this.buildAxes();
    this.interactions.refresh(before);
    if (!deepEqual(before.navigator, this.options.navigator) || !deepEqual(before.rangeSelector, this.options.rangeSelector)) {
      this.setupStock();
    }
    if (!redraw) return;

    try {
      this.animatedRedraw(this.updateDuration(animation));
    } catch {
      this.redraw();
    }
    this.stock?.refreshData();
    this.credits?.refresh();
  }

  /**
   * Update transitions run at the chart-level animation duration when one is
   * configured (`chart.animation.duration`), matching the conventional contract
   * that update animation is governed by the chart, not the series.
   */
  private updateDuration(animation?: boolean | { duration?: number }): number {
    const setting = (animation ?? this.options.chart.animation) as boolean | { duration?: number } | undefined;
    if (setting === false) return 0;
    return typeof setting === 'object' ? setting?.duration ?? 300 : 300;
  }

  addSeries(options: SeriesOptions, redraw = true, animation?: boolean | { duration?: number }): BaseSeries {
    const added = adoptUserSeries(deepClone(options));
    this.syncUserOptions();
    this.originalUserOptions = {
      ...this.originalUserOptions,
      series: [...(this.originalUserOptions.series ?? []), added],
    };
    this.applyUserOptions(redraw, animation);
    const instance = this.seriesInstances.find(s => this.runtimeConfig(s)._uid === added._uid)!;
    this.events.emit('state:seriesAdded', instance.config);
    return instance;
  }

  private updateSeriesOptions(series: BaseSeries, options: Partial<SeriesOptions>, redraw: boolean): void {
    const uid = this.runtimeConfig(series)._uid;
    this.syncUserOptions();
    if (options.visible !== undefined) series.userVisible = undefined;
    /** Its points may have been edited in place, which comparing them cannot tell. */
    this.drawn.delete(series);
    this.originalUserOptions = {
      ...this.originalUserOptions,
      series: (this.originalUserOptions.series as UserSeries[]).map(s => (s._uid === uid ? mergeSeriesOptions(s, options) : s)),
    };
    this.applyUserOptions(redraw);
  }

  /** Shows a drilldown series in place of the current ones, which are kept for the way back. */
  private drillTo(series: SeriesOptions): void {
    this.syncUserOptions();
    this.drillLevels.push({ series: this.originalUserOptions.series as UserSeries[], instances: this.seriesInstances });
    this.showSeries([adoptUserSeries(deepClone(series))]);
  }

  private drillBackTo(level: number): void {
    const saved = this.drillLevels[level];
    if (!saved) return;
    this.drillLevels.length = level;
    this.seriesInstances = [...new Set([...this.seriesInstances, ...saved.instances])];
    this.showSeries(saved.series);
  }

  private showSeries(series: UserSeries[]): void {
    this.originalUserOptions = { ...this.originalUserOptions, series };
    this.applyConfig();
    this.redraw();
    this.credits?.refresh();
  }

  get(id: string): BaseSeries | AxisInstance | undefined {
    this.drawPendingData();
    const series = this.seriesInstances.find(s => s.config.id === id);
    if (series) return series;
    const xAxis = this.xAxes.find(a => a.config.id === id);
    if (xAxis) return xAxis;
    return this.yAxes.find(a => a.config.id === id);
  }

  /**
   * Merges new options into the chart, as Highcharts does: objects merge, an
   * axis object goes to the first axis and axis arrays go by id or position.
   * The series list says which series the chart has, so a shorter one removes
   * the others; pass `oneToOne: false` to keep them, or `true` to also drop
   * axes the new options leave out.
   */
  update(
    options: Partial<KatuChartsOptions>,
    redraw = true,
    oneToOne?: boolean,
    animation?: boolean | { duration?: number }
  ): void {
    if (this.destroyed) return;
    options = options || {};
    this.syncUserOptions();
    const visibleBefore = new Map((this.originalUserOptions.series as UserSeries[]).map(s => [s._uid, s.visible]));
    this.originalUserOptions = mergeUserOptions(this.originalUserOptions, options, { oneToOne });
    const revisited = new Set((this.originalUserOptions.series as UserSeries[])
      .filter(s => s.visible !== visibleBefore.get(s._uid)).map(s => s._uid));
    for (const series of this.seriesInstances) {
      if (revisited.has(this.runtimeConfig(series)._uid)) series.userVisible = undefined;
    }

    const { chart } = options;
    this.applyUserOptions(redraw, animation, !!chart && ('width' in chart || 'height' in chart));
  }

  /**
   * A series changed its data. The first change is drawn at once; the ones that
   * follow within the same frame are drawn together in the next, so a burst of
   * points costs one redraw.
   */
  private onDataChanged(series: BaseSeries, duration: number, replay: boolean): void {
    if (this.destroyed || !this.seriesInstances.includes(series)) return;
    if (this.options.chart.animation === false) duration = 0;
    if (!this.pendingData) this.pendingData = { duration, replay: new Set() };
    this.pendingData.duration = Math.max(this.pendingData.duration, duration);
    if (replay) this.pendingData.replay.add(series);
    if (this.dataFrame === null || this.firingDrawEvents) this.drawPendingData();
    /** Drawing waits for the next frame, but indicators can be read right after the points they follow. */
    else if (this.hasIndicators()) this.syncConfigToData();
  }

  private drawPendingData(): void {
    const pending = this.pendingData;
    if (!pending) return;
    this.pendingData = null;
    if (this.dataFrame === null) {
      this.dataFrame = requestFrame(() => {
        this.dataFrame = null;
        this.drawPendingData();
      });
    }
    this.drawChanges(pending.duration, pending.replay);
  }

  animatedRedraw(duration = 500): void {
    if (this.destroyed) return;
    this.pendingData = null;
    this.drawChanges(duration);
  }

  /**
   * Redraws in place: series move to their new geometry instead of being
   * created again. `replay` is set when only data changed, and holds the series
   * that may run their entry animation.
   */
  private drawChanges(duration: number, replay?: Set<BaseSeries>): void {
    this.syncConfigToData();
    if (this.structureChanged) {
      this.redraw();
      return;
    }
    this.withTime(() => this.drawSeriesChanges(duration, replay));
    this.fireDrawEvents('render', 'redraw');
  }

  private drawSeriesChanges(duration: number, replay?: Set<BaseSeries>): void {
    const framing = this.layoutFrame();
    this.refreshLayout();
    this.syncAxes();
    this.updateAxesDomains();
    this.updateTooltipCategories();
    this.axes.refreshAxes();
    this.updateZoomClip();
    this.interactions.syncResetButton();

    const slots = this.computeGroupSlots();
    const stackCount = new Map<string, number>();
    const stackIdx = new Map<string, number>();
    const stackAccumPos = new Map<string, Map<number | string, number>>();
    const stackAccumNeg = new Map<string, Map<number | string, number>>();
    const buildSK = stackKey;
    const stackTotalsPos2 = new Map<string, Map<number | string, number>>();
    const stackTotalsNeg2 = new Map<string, Map<number | string, number>>();
    for (const s of this.seriesInstances) {
      if (!s.visible) continue;
      if (s.config.stacking) {
        const sk = buildSK(s.config);
        stackCount.set(sk, (stackCount.get(sk) || 0) + 1);
        if (!stackAccumPos.has(sk)) { stackAccumPos.set(sk, new Map()); stackAccumNeg.set(sk, new Map()); }
        if (!stackTotalsPos2.has(sk)) { stackTotalsPos2.set(sk, new Map()); stackTotalsNeg2.set(sk, new Map()); }
        accumulateSignedStackTotals(s.data, stackTotalsPos2.get(sk)!, stackTotalsNeg2.get(sk)!);
      }
    }
    const stackTotalsAbs2 = this.buildAbsStackTotals(stackTotalsPos2, stackTotalsNeg2);

    /**
     * Data streaming in faster than the moves it starts would leave every shape
     * near its old place, and starting a move for each takes longer than a
     * frame. After a few such redraws everything goes straight to its place.
     */
    const now = Date.now();
    this.stream.rapid = replay && now - this.stream.last < duration / 3 ? this.stream.rapid + 1 : 0;
    this.stream.last = now;
    if (this.stream.rapid > 1) duration = 0;

    for (let i = 0; i < this.seriesInstances.length; i++) {
      const series = this.seriesInstances[i];
      if (!series.visible) continue;

      const cfg = this.options.series[i];
      let totalOfType: number;
      let idxOfType: number;
      let stackOffsetsPos: Map<number | string, number> | undefined;
      let stackOffsetsNeg: Map<number | string, number> | undefined;
      let stackTotals: Map<number | string, number> | undefined;
      if (cfg.stacking) {
        const sk = buildSK(cfg);
        totalOfType = stackCount.get(sk) || 1;
        idxOfType = stackIdx.get(sk) || 0;
        stackIdx.set(sk, idxOfType + 1);
        stackOffsetsPos = new Map(stackAccumPos.get(sk)!);
        stackOffsetsNeg = new Map(stackAccumNeg.get(sk)!);
        stackTotals = stackTotalsAbs2.get(sk);
      } else {
        totalOfType = slots[i].count;
        idxOfType = slots[i].index;
      }

      const next: Partial<SeriesContext> = {
        xAxis: this.xAxes[cfg._xAxisIndex] || this.xAxes[0],
        yAxis: this.yAxes[cfg._yAxisIndex] || this.yAxes[0],
        totalSeriesOfType: totalOfType,
        indexInType: idxOfType,
        stackGroupCount: slots[i].count,
        stackGroupIndex: slots[i].index,
        inverted: !!this.options.chart.inverted,
        stackOffsets: stackOffsetsPos,
        stackOffsetsPos,
        stackOffsetsNeg,
        stackTotals,
        chartWidth: this.chartWidth,
        visibleWidth: this.visibleWidth(),
        colorIndex: i,
        colors: this.options.colors,
        allSeries: this.seriesInstances,
        legendConfig: this.options.legend,
        colorAxisOffset: this.layout.colorAxisOffset,
        pane: this.options.pane,
        backgroundColor: this.options.chart.backgroundColor,
        animate: duration > 0 && this.options.chart.animation !== false && cfg.animation !== false
          && (!replay || replay.has(series)),
      };
      series.updateContext(next);
      if (cfg.stacking) {
        accumulateSignedStackTotals(series.data, stackAccumPos.get(buildSK(cfg))!, stackAccumNeg.get(buildSK(cfg))!);
      }

      const inputs = this.drawInputs(series, next);
      const last = this.drawn.get(series);
      /** Labels are written again: a formatter can read anything. */
      if (last && series.isRepeatable && !cfg.dataLabels?.enabled && sameInputs(last, inputs)) continue;
      this.drawn.set(series, inputs);

      if (duration > 0) series.animateUpdate(duration);
      else series.redraw();
      series.refreshHover();
      this.renderSharedDataLabels(series, cfg, next.xAxis!, next.yAxis!);
    }

    this.declutterColumnDataLabels();
    this.reorderSeriesByZIndex();
    this.renderStackLabels();
    this.raiseplotLineLabels();

    /** New points leave the titles alone, and the legend too unless it lists points or the plot moved. */
    if (!replay || framing !== this.layoutFrame()) {
      this.renderTitles();
      this.renderLegend();
    } else if (this.options.legend.labelFormatter || this.options.legend.bubbleLegend?.enabled || this.seriesInstances.some(s => s.getMultiLegendItems())) {
      this.renderLegend();
    }
    this.refreshFixedOverlay();
  }

  private layoutFrame(): string {
    const { plotArea, titleArea, subtitleArea, legendArea } = this.layout;
    return JSON.stringify([plotArea, titleArea, subtitleArea, legendArea]);
  }

  /** The pinned axes of a scrollable chart are copies, so they follow every redraw. */
  private refreshFixedOverlay(): void {
    if (!this.fixedAxisOverlay) return;
    this.exportButton?.updatePosition(this.chartWidth, this.chartHeight);
    this.createFixedAxisOverlay();
  }

  redraw(): void {
    if (this.destroyed) return;
    this.pendingData = null;
    this.syncConfigToData();
    this.structureChanged = false;

    this.refreshLayout();
    this.buildAxes();
    this.seriesInstances.forEach(s => s.reset());
    this.renderAll();

    this.renderTitles();
    this.refreshFixedOverlay();
    this.interactions.syncResetButton();
    this.interactions.refreshAccessibility();
    this.fireDrawEvents('redraw');
  }

  reflow(): void {
    if (this.destroyed || this.options.chart.width) return;

    const { width, height } = this.measureSize();
    if (width === this.chartWidth && height === this.chartHeight) return;

    if (this.updateActiveRules(width, height)) {
      const before = this.options;
      this.applyConfig();
      this.refreshComponents(before);
    }

    this.setSize(width, height);
  }

  /** The size the chart should have: configured, or what the container offers. */
  private measureSize(): { width: number; height: number } {
    const dims = getElementDimensions(this.container, this.getDefaultHeightAspectRatio());
    let width = (this.options.chart.width as number) || dims.width;
    let height = this.resolveHeight(this.options.chart.height, dims.height);

    const scrollable = this.options.chart.scrollablePlotArea;
    if (scrollable?.minWidth && scrollable.minWidth > width) width = scrollable.minWidth;
    if (scrollable?.minHeight && scrollable.minHeight > height) height = scrollable.minHeight;

    if (this.autoHeight && !scrollable?.minHeight) {
      const prevWidth = this.chartWidth;
      this.chartWidth = width;
      height = this.fitHeightToContent(height);
      this.chartWidth = prevWidth;
    }
    return { width, height };
  }

  setSize(width: number, height: number): void {
    if (this.destroyed) return;
    this.applySize(width, height);
    this.redraw();
  }

  private applySize(width: number, height: number): void {
    this.chartWidth = width;
    this.chartHeight = height;
    this.renderer.setSize(width, height);

    this.renderer.svg.select('.katucharts-background')
      .attr('width', width).attr('height', height);
    this.renderer.svg.select('.katucharts-border')
      .attr('width', width).attr('height', height);

    this.exportButton?.updatePosition(width, height);
    this.credits?.updatePosition(width, height);
  }

  /** The current visible outer size — the scrollable viewport for scrollable charts, else the chart. */
  getViewportSize(): { width: number; height: number } {
    return this.scrollableInner
      ? { width: this.scrollableOuterWidth, height: this.scrollableOuterHeight }
      : { width: this.chartWidth, height: this.chartHeight };
  }

  /**
   * Resize the chart to a new outer viewport (used for fullscreen). For scrollable charts this also
   * grows the scrollable viewport box so the chart fills the screen instead of staying clipped to its
   * original box; the content fills the viewport and only scrolls if the configured minimums still
   * exceed it. The pinned axis/legend overlay is rebuilt at the new size so its axes/legend track the
   * viewport; the export button is preserved across that rebuild (see createFixedAxisOverlay).
   */
  fitToViewport(viewportWidth: number, viewportHeight: number): void {
    if (!this.scrollableInner) {
      this.setSize(viewportWidth, viewportHeight);
      return;
    }
    const sp = this.options.chart.scrollablePlotArea;
    this.scrollableOuterWidth = viewportWidth;
    if (this.useHorizontalScroll) this.layoutEngine.visibleWidth = viewportWidth;
    this.scrollableOuterHeight = viewportHeight;
    this.scrollableInner.style.width = viewportWidth + 'px';
    this.scrollableInner.style.height = viewportHeight + 'px';
    const contentWidth = Math.max(sp?.minWidth || 0, viewportWidth);
    const contentHeight = Math.max(sp?.minHeight || 0, viewportHeight);
    this.setSize(contentWidth, contentHeight);
    this.createFixedAxisOverlay();
  }

  setTitle(titleOptions: { text?: string } | null, subtitleOptions?: { text?: string } | null): void {
    const change: Partial<KatuChartsOptions> = {};
    if (titleOptions) change.title = titleOptions;
    if (subtitleOptions) change.subtitle = subtitleOptions;
    this.originalUserOptions = mergeUserOptions(this.originalUserOptions, change);
    this.applyConfig();

    /** A title of another height moves the plot; otherwise only the text is drawn again. */
    const next = this.layoutEngine.compute(this.options, this.chartWidth, this.chartHeight);
    if (next.plotArea.y !== this.layout.plotArea.y || next.plotArea.height !== this.layout.plotArea.height) {
      this.animatedRedraw(this.updateDuration());
    } else {
      this.layout.titleArea = next.titleArea;
      this.layout.subtitleArea = next.subtitleArea;
      this.renderTitles();
      this.refreshFixedOverlay();
    }
  }

  addAxis(options: AxisOptions, isX = true, redraw = true): AxisInstance {
    const key = isX ? 'xAxis' : 'yAxis';
    const count = this.options[key].length;
    this.originalUserOptions = mergeUserOptions(
      { ...this.originalUserOptions, [key]: this.originalUserOptions[key] ?? {} },
      { [key]: [...Array.from({ length: count }, () => ({})), options] }
    );
    this.structureChanged = true;
    this.applyUserOptions(redraw);
    return (isX ? this.xAxes : this.yAxes)[count];
  }

  /**
   * Swaps callback functions wherever the options hold them, without redrawing:
   * what is drawn already keeps its text, and the next draw, tooltip or event
   * uses the new ones. For wrappers that get equal options with fresh closures.
   */
  replaceCallbacks(replacements: ReadonlyMap<Function, Function>): void {
    const seen = new Set<object>();
    const visit = (node: any): void => {
      if (node === null || typeof node !== 'object' || seen.has(node)) return;
      if (!Array.isArray(node) && Object.getPrototypeOf(node) !== Object.prototype) return;
      seen.add(node);
      for (const key of Object.keys(node)) {
        const value = node[key];
        if (typeof value === 'function') {
          if (replacements.has(value)) node[key] = replacements.get(value);
        } else if (typeof value === 'object') {
          visit(value);
        }
      }
    };
    visit(this.originalUserOptions);
    visit(this.options);
    visit((this.legend as any)?.config);
    this.axes.invalidate();
  }

  showLoading(text?: string): void {
    let overlay = this.container.querySelector('.katucharts-loading') as HTMLDivElement;
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = 'katucharts-loading';
      Object.assign(overlay.style, {
        position: 'absolute', top: '0', left: '0', width: '100%', height: '100%',
        backgroundColor: 'rgba(255,255,255,0.75)', display: 'flex',
        alignItems: 'center', justifyContent: 'center',
        fontSize: '14px', fontWeight: 'bold', color: '#666', zIndex: '20',
      });
      this.container.appendChild(overlay);
    }
    overlay.textContent = text || 'Loading...';
    overlay.style.display = 'flex';
  }

  hideLoading(): void {
    const overlay = this.container.querySelector('.katucharts-loading') as HTMLDivElement;
    if (overlay) overlay.style.display = 'none';
  }

  destroy(): void {
    this.exporter?.destroy();
    this.destroyed = true;
    this.pendingData = null;
    if (this.dataFrame !== null) {
      cancelFrame(this.dataFrame);
      this.dataFrame = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.seriesInstances.forEach(s => s.destroy());
    this.tooltip?.destroy();
    this.legend?.destroy();
    this.crosshair?.destroy();
    this.credits?.destroy();
    this.exportButton?.destroy();
    this.interactions.destroy();
    this.stock?.destroy();
    this.responsiveEngine?.reset();
    this.events.removeAllListeners();
    this.renderer.destroy();

    const loading = this.container.querySelector('.katucharts-loading');
    if (loading) loading.remove();
    const tooltipEl = this.container.querySelector('.katucharts-tooltip');
    if (tooltipEl) tooltipEl.remove();
    this.container.querySelectorAll('.katucharts-title-html, .katucharts-subtitle-html, .katucharts-caption-html').forEach(el => el.remove());
    this.scrollableInner?.remove();
    this.scrollableInner = null;
    this.fixedAxisOverlay?.remove();
    this.fixedAxisOverlay = null;
  }

  private prepareExport(): void {
    this.drawPendingData();
    this.interactions.hideFocusOutline();
  }

  getSVG(): string {
    this.prepareExport();
    return this.exporter.getSVG();
  }

  getContainer(): HTMLElement {
    return this.container;
  }

  getSeries(): BaseSeries[];
  getSeries(index: number): BaseSeries | undefined;
  getSeries(index?: number): BaseSeries[] | BaseSeries | undefined {
    return index === undefined ? this.seriesInstances : this.seriesInstances[index];
  }

  getAxis(isX?: boolean): AxisInstance[];
  getAxis(isX: boolean, index: number): AxisInstance | undefined;
  getAxis(isX = true, index?: number): AxisInstance[] | AxisInstance | undefined {
    const axes = isX ? this.xAxis : this.yAxis;
    return index === undefined ? axes : axes[index];
  }

  getSeriesInstances(): BaseSeries[] {
    return this.seriesInstances;
  }

  get series(): BaseSeries[] {
    return this.seriesInstances;
  }

  getXAxes(): AxisInstance[] {
    return this.xAxis;
  }

  /** Highcharts-style axis arrays: `chart.xAxis[0].setExtremes(...)`. */
  get xAxis(): AxisInstance[] {
    this.drawPendingData();
    return this.xAxes;
  }

  get yAxis(): AxisInstance[] {
    this.drawPendingData();
    return this.yAxes;
  }

  getYAxes(): AxisInstance[] {
    return this.yAxis;
  }

  private handleExportAction(type: string): void {
    this.prepareExport();
    this.exporter.handleExportAction(type);
  }

  getCSV(): string {
    return this.exporter.getCSV();
  }

  getTable(): string {
    return this.exporter.getTable();
  }

  getDataRows(): (string | number | null)[][] {
    return this.exporter.getDataRows();
  }

  exportChart(exportingOptions?: Partial<ExportingOptions>, _chartOptions?: Partial<KatuChartsOptions>): void {
    this.prepareExport();
    this.exporter.exportChart(exportingOptions);
  }

  print(): void {
    this.prepareExport();
    this.exporter.print();
  }
}
