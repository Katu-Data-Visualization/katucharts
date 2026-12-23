/**
 * Pipeline: validate → deepMerge with defaults → normalize shorthands → toInternal.
 */

import type {
  KatuChartsOptions, InternalConfig, InternalSeriesConfig, InternalAxisConfig,
  AxisOptions, SeriesOptions, PointOptions, SeriesType, CreditsOptions,
} from '../types/options';
import { defaultOptions } from '../options/defaults';
import { NO_AXES_TYPES } from './chartTypes';
import { deepMerge } from '../utils/deepMerge';
import { ganttRow } from '../utils/ganttRows';
import { heatmapRow } from '../utils/colorAxis';
import { getPalette, getTheme } from '../utils/color';
import { LicenseManager } from '../license/LicenseManager';
import { expandIndicatorSeries } from '../indicators/expandIndicators';

let globalOptions: Partial<KatuChartsOptions> = {};

export function setGlobalOptions(options: Partial<KatuChartsOptions>): void {
  globalOptions = deepMerge(globalOptions as any, options as any);
}

/**
 * Returns the effective global options: built-in defaults overlaid with
 * everything set through `setOptions`. The result is a fresh merged copy, so
 * callers can read `.colors` (and any other default) without having set it,
 * and mutations to the returned object don't leak back into the defaults.
 */
export function getGlobalOptions(): Partial<KatuChartsOptions> {
  return deepMerge(deepMerge({} as any, defaultOptions), globalOptions as any);
}

export class OptionsParser {
  /** Global options in force when the parser was made: a later `setOptions` only concerns later charts. */
  private readonly globals = globalOptions;

  /**
   * Turns whatever arrived as `series` into an array of series objects. A single
   * series object is wrapped, as Highcharts does. Values that hold no series at
   * all become an empty list instead of reaching code that expects an array:
   * `null`, an empty `{}` placeholder (common while data is still loading), a
   * primitive, and any `null` or non-object entries inside the array.
   */
  static normalizeSeriesList(series: unknown): SeriesOptions[] {
    if (Array.isArray(series)) {
      return series.filter(s => s !== null && typeof s === 'object' && !Array.isArray(s)) as SeriesOptions[];
    }
    if (series !== null && typeof series === 'object' && Object.keys(series).length > 0) {
      return [series as SeriesOptions];
    }
    return [];
  }

  /** Whether the responsive rules in force are the library's own rather than the user's. */
  usesBuiltInRules(userOptions: KatuChartsOptions): boolean {
    return !userOptions.responsive?.rules && !this.globals.responsive?.rules;
  }

  /**
   * `livePoints` holds, by series position, points that were already read (and
   * maybe changed since): they are used as they are instead of the series' `data`.
   */
  parse(userOptions: KatuChartsOptions, livePoints?: ReadonlyMap<number, PointOptions[]>): InternalConfig {
    if (!userOptions || typeof userOptions !== 'object') userOptions = {} as KatuChartsOptions;
    if (userOptions.chart?.palette && !userOptions.colors) {
      userOptions = { ...userOptions, colors: getPalette(userOptions.chart.palette) };
    }
    const themeFragment = userOptions.theme ? getTheme(userOptions.theme) : undefined;
    const merged = this.mergeWithDefaults(userOptions, themeFragment);
    const normalized = this.normalize(merged, livePoints);
    this.hideRowPositionLabels(normalized, userOptions);
    this.applySeriesAxisDefaults(normalized, userOptions);
    return this.toInternal(normalized);
  }

  /**
   * Gantt rows and forest plot studies are laid out by position, so numbers on
   * their y axis mean nothing, and on a forest plot they print over the study
   * names. They are hidden unless the user configured the ticks or labels.
   *
   * The result is fed back into `parse` by `chart.update`, where a hidden label
   * looks like a user setting: `_rowLabelsHidden` keeps the tick length to
   * restore when the axis stops being a row axis.
   */
  private hideRowPositionLabels(options: KatuChartsOptions, userOptions: KatuChartsOptions): void {
    const yAxes = options.yAxis as any[];
    const asList = (a: unknown): any[] => (Array.isArray(a) ? a : a ? [a] : []);
    const userAxes = asList(userOptions.yAxis);
    const globalAxes = asList(this.globals.yAxis);

    yAxes.forEach((ax, i) => {
      if (!ax) return;
      const isConfigured = (a: any): boolean => !!a && (
        a.categories?.length > 0 || a.tickPositions != null || a.tickInterval != null || a.tickAmount != null
        || a.labels?.enabled !== undefined || a.labels?.formatter != null || a.labels?.format != null
      );
      let configured = isConfigured(userAxes[i]) || isConfigured(globalAxes[Array.isArray(this.globals.yAxis) ? i : 0]);
      if (ax._rowLabelsHidden !== undefined) {
        configured = ax.labels?.enabled !== false;
        ax.labels = { ...ax.labels, enabled: true };
        ax.tickLength = ax._rowLabelsHidden;
        delete ax._rowLabelsHidden;
      }
      const series = (options.series as any[]).filter(s => (typeof s.yAxis === 'number' ? s.yAxis : 0) === i);
      const rowsOnly = series.length > 0 && series.every(s => s.type === 'gantt'
        || (s.type === 'forestplot' && s.showStudyLabels !== false && Array.isArray(s.data) && s.data.some((d: any) => d?.name)));
      if (!rowsOnly || configured) return;

      ax._rowLabelsHidden = ax.tickLength ?? 10;
      ax.labels = { ...ax.labels, enabled: false };
      ax.tickLength = 0;
    });
  }

  /**
   * Axis defaults that depend on the series drawn on it: a heatmap fills its
   * numeric axes edge to edge, and gantt rows with categories run top down.
   * Whatever the user configured stays.
   */
  private applySeriesAxisDefaults(options: KatuChartsOptions, userOptions: KatuChartsOptions): void {
    const asList = (a: unknown): any[] => (Array.isArray(a) ? a : a ? [a] : []);
    for (const key of ['xAxis', 'yAxis'] as const) {
      const userAxes = asList(userOptions[key]);
      const globalAxes = asList(this.globals[key]);
      asList(options[key]).forEach((ax, i) => {
        if (!ax) return;
        const series = (options.series as any[]).filter(s => (typeof s[key] === 'number' ? s[key] : 0) === i);
        const isOnly = (type: string): boolean => series.length > 0 && series.every(s => s.type === type);
        let wanted: Record<string, unknown> = {};
        if (isOnly('heatmap') && ax.type !== 'category') {
          wanted = { startOnTick: false, endOnTick: false, minPadding: 0, maxPadding: 0 };
        } else if (key === 'yAxis' && isOnly('gantt') && ax.type === 'category') {
          wanted = { reversed: true };
        }

        const configured = [userAxes[i], globalAxes[Array.isArray(this.globals[key]) ? i : 0]];
        for (const name of Object.keys(wanted)) {
          if (configured.every(a => a?.[name] === undefined)) ax[name] = wanted[name];
        }
      });
    }
  }

  /**
   * Layers, lowest to highest precedence: built-in defaults, global options, the
   * resolved `theme` fragment, then the user's explicit options. A theme thus
   * overwrites every default color surface while any option the caller sets
   * directly still wins over it.
   */
  private mergeWithDefaults(
    userOptions: KatuChartsOptions,
    themeFragment?: Partial<KatuChartsOptions>
  ): KatuChartsOptions {
    const layers = [defaultOptions, this.globals, themeFragment ?? {}] as any[];
    const merged = deepMerge({} as any, ...layers, userOptions as any);

    /** An axis that was a plain object keeps the defaults when more axes join it. */
    for (const key of ['xAxis', 'yAxis', 'colorAxis']) {
      if (!Array.isArray(merged[key])) continue;
      const base = layers.map(l => l[key]).filter(a => a && !Array.isArray(a));
      merged[key] = merged[key].map((axis: any) => (axis?._withDefaults ? deepMerge({} as any, ...base, axis) : axis));
    }
    return merged;
  }

  private normalize(options: KatuChartsOptions, livePoints?: ReadonlyMap<number, PointOptions[]>): KatuChartsOptions {
    const result = { ...options };
    /** What follows writes on the chart and axis options, which may still be the shared defaults. */
    if (result.chart) result.chart = { ...result.chart };

    if (result.xAxis && !Array.isArray(result.xAxis)) {
      result.xAxis = [result.xAxis];
    }
    if (result.yAxis && !Array.isArray(result.yAxis)) {
      result.yAxis = [result.yAxis];
    }
    if (result.colorAxis && !Array.isArray(result.colorAxis)) {
      result.colorAxis = [result.colorAxis];
    }

    if (!result.xAxis || (Array.isArray(result.xAxis) && result.xAxis.length === 0)) {
      result.xAxis = [deepMerge({} as any, defaultOptions.xAxis as any)];
    }
    if (!result.yAxis || (Array.isArray(result.yAxis) && result.yAxis.length === 0)) {
      result.yAxis = [deepMerge({} as any, defaultOptions.yAxis as any)];
    }

    result.xAxis = (result.xAxis as AxisOptions[]).map(ax => ({ ...ax }));
    result.yAxis = (result.yAxis as AxisOptions[]).map(ax => ({ ...ax }));

    for (const axes of [result.xAxis, result.yAxis]) {
      if (Array.isArray(axes)) {
        for (const ax of axes) {
          /**
           * Categories must be an array. Anything else (an empty `{}` placeholder,
           * a string, a number) is dropped so the axis falls back to its default
           * type instead of indexing into a non-array later.
           */
          if (ax.categories != null && !Array.isArray(ax.categories)) {
            delete ax.categories;
          }
          if (ax.categories && ax.categories.length > 0) {
            ax.type = 'category';
          }
        }
      }
    }

    result.series = OptionsParser.normalizeSeriesList(result.series);
    const chartType = result.chart?.type || 'line';
    const hasBarType = chartType === 'bar' || (Array.isArray(result.series) && result.series.some(s => s.type === 'bar'));
    if (result.chart) {
      if (hasBarType) {
        result.chart.inverted = true;
        (result.chart as { _invertedFromBar?: boolean })._invertedFromBar = true;
      } else if ((result.chart as { _invertedFromBar?: boolean })._invertedFromBar) {
        result.chart.inverted = false;
        delete (result.chart as { _invertedFromBar?: boolean })._invertedFromBar;
      }
    }

    /**
     * Manhattan plots label the x-axis with their own chromosome names beneath the plot
     * (ManhattanChart.renderChromosomeLabels); the underlying x values are raw genomic indices, so the
     * default numeric axis labels and ticks are meaningless AND render in the same band as the chromosome
     * labels, overlapping them. Suppress the numeric labels/ticks whenever those chromosome labels are
     * actually drawn — but if the consumer turned them off (showChromosomeLabels: false) keep the numeric
     * axis so the x-axis isn't left blank. (We can't gate on labels.enabled here: defaults already merged
     * it to true, so an "unset" user value is indistinguishable from an explicit one at this point.)
     */
    const isManhattan = chartType === 'manhattan' ||
      (Array.isArray(result.series) && result.series.some(s => s.type === 'manhattan'));
    if (isManhattan && Array.isArray(result.xAxis)) {
      const manhattanShowsChrLabels = !Array.isArray(result.series) ||
        result.series.some(s =>
          (s.type === 'manhattan' || (!s.type && chartType === 'manhattan')) &&
          (s as any).showChromosomeLabels !== false
        );
      if (manhattanShowsChrLabels) {
        for (const ax of result.xAxis as any[]) {
          ax.labels = { ...ax.labels, enabled: false };
          ax.tickLength = 0;
        }
      }
    }
    /**
     * Pictorial charts render a silhouette gauge, not a plotted grid, so axis
     * gridlines (the y-axis ones plus the category x-axis verticals) only show
     * through the shape as stray lines. Suppress them on both axes.
     */
    const isPictorial = chartType === 'pictorial' ||
      (Array.isArray(result.series) && result.series.some(s => s.type === 'pictorial'));
    if (isPictorial) {
      for (const axes of [result.xAxis, result.yAxis]) {
        if (Array.isArray(axes)) {
          for (const ax of axes as any[]) ax.gridLineWidth = 0;
        }
      }
    }

    const chartTypeForPolar = result.chart?.type;
    const isPolarType = chartTypeForPolar === 'polar' || chartTypeForPolar === 'radar';
    if (((result.chart as any)?.polar || isPolarType) && Array.isArray(result.series)) {
      result.series = result.series.map(s => {
        const originalType = (s.type || chartTypeForPolar || 'line') as string;
        const subType = OptionsParser.POLAR_SUB_TYPES[originalType];
        if (s.type ? !subType : isPolarType) return s;
        const out: any = { ...s, type: 'radar' };
        if (subType) out._polarSubType = subType;
        return out;
      });
    }
    const chartColorAxis = Array.isArray(result.colorAxis) ? result.colorAxis[0] : result.colorAxis;
    if (Array.isArray(result.series)) {
      result.series = result.series.map((s, i) => {
        const normalized = this.normalizeSeries(s, chartType, result.plotOptions);
        if ((normalized.type === 'heatmap' || normalized.type === 'treemap') && chartColorAxis && !(normalized as any).colorAxis) {
          (normalized as any).colorAxis = chartColorAxis;
        }
        if (normalized.type === 'map' || normalized.type === 'mappoint' || normalized.type === 'flowmap') {
          this.applyMapTopLevelOptions(normalized as any, result, chartColorAxis);
        }
        if (livePoints?.has(i)) normalized.data = livePoints.get(i)!;
        return normalized;
      });
    }

    this.applyAutoHeight(result);

    return result;
  }

  /**
   * Derives a sensible chart height when the consumer left it unset (`null`/`undefined`):
   * inverted (bar) charts with many categories grow their internal scroll area so rows stay
   * legible instead of being crammed into a fixed height. Circular relationship charts
   * (dependency wheel / network graph) are NOT forced to a fixed pixel height here — doing so
   * overrode an explicitly sized container and overflowed it. They instead fall back to a
   * square canvas via `Chart.getDefaultHeightAspectRatio()`, which only applies when the
   * container itself has no measurable height.
   */
  private applyAutoHeight(config: any): void {
    const chart = config.chart as any;
    if (!chart) return;

    /**
     * Undo a scroll area we previously auto-derived so switching away from an
     * inverted/many-category layout (e.g. bar → column on update) can't leave a
     * stale tall scroll region behind. A scroll area the consumer set stays put.
     */
    if (chart._autoScrollMinHeight != null) {
      const spa = chart.scrollablePlotArea;
      if (spa && typeof spa === 'object' && spa.minHeight === chart._autoScrollMinHeight) {
        const rest = { ...spa };
        delete rest.minHeight;
        chart.scrollablePlotArea = Object.keys(rest).length ? rest : undefined;
      }
      delete chart._autoScrollMinHeight;
    }

    if (chart.height != null) return;

    if (chart.inverted) {
      const axes = Array.isArray(config.xAxis) ? config.xAxis : (config.xAxis ? [config.xAxis as any] : []);
      let count = 0;
      for (const ax of axes) {
        const n = ax?.categories?.length ?? 0;
        if (n > count) count = n;
      }
      if (count > 12) {
        /**
         * Keep the chart box the same size as its siblings and scroll the plot internally instead
         * of growing the whole chart very tall. Each row gets ~26px so long category labels stay
         * legible (16px crammed the names) — the plot scrolls when the rows exceed the box.
         */
        const minHeight = Math.min(count * 26 + 130, 9000);
        const spa = (chart.scrollablePlotArea && typeof chart.scrollablePlotArea === 'object') ? chart.scrollablePlotArea : {};
        chart.scrollablePlotArea = { ...spa, minHeight };
        chart._autoScrollMinHeight = minHeight;
        return;
      }
    }
  }

  /**
   * Bridges top-level map options onto the map series so a config that places
   * them at the chart level works unchanged: `colorAxis`, `mapView.projection`,
   * `mapNavigation`, and `chart.map`. Series-level options always take
   * precedence; when `series.colorAxis` is an axis index (number/boolean)
   * rather than a full config object we fall back to the top-level colorAxis.
   */
  private applyMapTopLevelOptions(series: any, root: any, topColorAxis: any): void {
    if (topColorAxis && (!series.colorAxis || typeof series.colorAxis !== 'object')) {
      series.colorAxis = topColorAxis;
    }
    if (series.mapNavigation == null && root.mapNavigation != null) {
      series.mapNavigation = root.mapNavigation;
    }
    if (series.projection == null && root.mapView?.projection != null) {
      series.projection = root.mapView.projection;
    }
    if (series.mapData == null && root.chart?.map != null) {
      series.mapData = root.chart.map;
    }
  }

  /**
   * Merges `dataLabels` layers (least → most specific) preserving array form.
   * Single-object layers broadcast across every entry, so a default such as
   * `{enabled:true}` refines each label instead of replacing a user array.
   */
  private static mergeDataLabels(layers: any[]): any {
    let acc: any = undefined;
    for (const layer of layers) {
      if (layer === undefined) continue;
      acc = OptionsParser.mergeTwoDataLabels(acc, layer);
    }
    return acc;
  }

  private static mergeTwoDataLabels(base: any, override: any): any {
    if (base === undefined) return override;
    if (override === undefined) return base;
    const baseArr = Array.isArray(base) ? base : [base];
    const overrideArr = Array.isArray(override) ? override : [override];
    const len = Math.max(baseArr.length, overrideArr.length);
    const out: any[] = [];
    for (let i = 0; i < len; i++) {
      const b = baseArr[i] ?? baseArr[0] ?? {};
      const o = overrideArr[i] ?? overrideArr[0] ?? {};
      out.push(deepMerge({} as any, b, o));
    }
    return (out.length === 1 && !Array.isArray(base) && !Array.isArray(override)) ? out[0] : out;
  }

  private normalizeSeries(
    series: SeriesOptions,
    chartType: SeriesType,
    plotOptions?: KatuChartsOptions['plotOptions']
  ): SeriesOptions {
    let result = { ...series };
    if (!result.type) {
      result.type = chartType;
      (result as any)._typeFromChart = true;
    } else {
      delete (result as any)._typeFromChart;
    }

    if (plotOptions) {
      const globalPlot = plotOptions.series || {};
      const typePlot = plotOptions[result.type] || {};
      const polarSubType = (result as any)._polarSubType as string | undefined;
      const polarBasePlot = polarSubType ? (plotOptions as any)[polarSubType] || {} : {};

      /**
       * `dataLabels` may be an array (several label sets per point, e.g. a pie's
       * name outside + percentage inside). Plain deepMerge lets a later object
       * layer — like a type default `{enabled:true}` — replace the array wholesale
       * and drop the user's per-entry format/distance. Merge it array-aware so
       * single-object layers refine every entry instead of clobbering the set.
       */
      const dlMerged = OptionsParser.mergeDataLabels(
        [globalPlot, polarBasePlot, typePlot, result].map(l => (l as any).dataLabels)
      );
      result = deepMerge({} as any, globalPlot, polarBasePlot, typePlot, result);
      if (dlMerged !== undefined) (result as any).dataLabels = dlMerged;
    }

    if (Array.isArray(result.data)) {
      const turboThreshold = result.turboThreshold ?? 1000;
      const first = result.data[0];
      if (result.data.length > turboThreshold && first !== null && typeof first === 'object' && !Array.isArray(first)) {
        console.warn(
          `KatuCharts: series data length (${result.data.length}) exceeds turboThreshold (${turboThreshold}). ` +
          'Use array format (numbers or [x,y] pairs) for better performance.'
        );
      }
      result.data = this.normalizeData(result.data, result);
    } else if (result.data != null) {
      result.data = [];
    }

    return this.applyDataSorting(result);
  }

  private normalizeData(data: unknown[], series: SeriesOptions): PointOptions[] {
    const first = data[0];
    /**
     * The bulk path only knows the default array layouts, so series that map
     * array positions differently (`keys`, boxplot, flowmap) stay per-point.
     */
    const customLayout = (series.keys?.length ?? 0) > 0 || series.type === 'boxplot' || series.type === 'flowmap';
    const bulk = data.length > (series.turboThreshold ?? 1000) && !customLayout
      && (typeof first === 'number' || (Array.isArray(first) && typeof first[0] === 'number'));
    const points = bulk
      ? this.normalizeDataBulk(data as (number | [number, number] | [number, number, number])[], series)
      // Array.from (unlike map) also visits holes in a sparse array.
      : Array.from(data, (d, i) => this.normalizeDataPoint(d as PointOptions, i, series));
    return OptionsParser.dropPlaceholderPoints(points, series);
  }

  /**
   * Reads new data for a live series (`setData`) by the rules used for its
   * initial `data`. Point objects that need no change are kept as they are, so
   * the caller's references stay the chart's points.
   */
  readData(data: unknown, series: SeriesOptions): PointOptions[] {
    if (!Array.isArray(data)) return [];
    const sorted = !!series.dataSorting?.enabled;
    const complete = (d: unknown): d is PointOptions => !sorted && OptionsParser.isCompletePoint(d, series);
    if (data.length > 0 && data.every(complete)) return data.slice();
    const points = this.normalizeData(data, series);
    if (points.length === data.length) {
      data.forEach((d, i) => { if (complete(d)) points[i] = d; });
    }
    return this.sortPoints(points, series);
  }

  /** Reads one point added after `points`: without an x of its own it continues from the last one. */
  readNextPoint(point: unknown, points: PointOptions[], series: SeriesOptions): PointOptions {
    if (!series.dataSorting?.enabled && OptionsParser.isCompletePoint(point, series)) return point;
    const last = points[points.length - 1]?.x;
    const pointStart = typeof last === 'number' ? last + (series.pointInterval ?? 1) : (series.pointStart ?? 0) + points.length * (series.pointInterval ?? 1);
    const next = this.normalizeDataPoint(point as PointOptions, 0, { ...series, pointStart });
    if (typeof last === 'number' && OptionsParser.isLineGap(next, series)) {
      const previous = points[points.length - 2]?.x;
      const interval = series.pointInterval ?? 1;
      const byIndex = typeof previous === 'number' ? last - previous === interval : last === (series.pointStart ?? 0);
      if (!byIndex) next.x = last;
    }
    return next;
  }

  /** `points` in the order `dataSorting` asks for. */
  sortPoints(points: PointOptions[], series: SeriesOptions): PointOptions[] {
    if (!series.dataSorting?.enabled) return points;
    return this.applyDataSorting({ ...series, data: points }).data as PointOptions[];
  }

  private static isCompletePoint(d: unknown, series: SeriesOptions): d is PointOptions {
    if (d === null || typeof d !== 'object' || Array.isArray(d)) return false;
    const point = d as PointOptions;
    if (point.x === undefined ? !NO_AXES_TYPES.has(series.type as string) : typeof point.x === 'number' && !OptionsParser.isPlottable(point.x)) return false;
    return OptionsParser.VALUE_KEYS.every(key => {
      const v = (point as any)[key];
      return v === undefined || v === null || typeof v === 'object' || OptionsParser.isPlottable(v);
    });
  }

  /**
   * Ranked ordering (`dataSorting.enabled`): sorts the normalized points by
   * value descending and re-indexes x by rank, so the category axis (which
   * takes its names from point order) and every renderer see the ranked order.
   * Point identity across updates is carried by the name, which lets keyed
   * renderers animate rank moves instead of redrawing in place.
   */
  private applyDataSorting(series: SeriesOptions): SeriesOptions {
    const sorting = series.dataSorting;
    if (!sorting?.enabled || !Array.isArray(series.data)) return series;

    const sortKey = sorting.sortKey ?? 'y';
    const sorted = [...(series.data as PointOptions[])].sort((a, b) => {
      const av = Number((a as any)?.[sortKey]);
      const bv = Number((b as any)?.[sortKey]);
      return (Number.isFinite(bv) ? bv : -Infinity) - (Number.isFinite(av) ? av : -Infinity);
    });
    sorted.forEach((p, i) => { p.x = i; });
    series.data = sorted;
    return series;
  }

  /**
   * Series whose numeric-array shorthand maps onto OHLC fields rather than x/y/z.
   */
  private static readonly OHLC_TYPES = new Set(['candlestick', 'ohlc', 'heikinashi', 'hollowcandlestick']);

  /**
   * Series whose numeric-array shorthand maps onto low/high range fields.
   */
  private static readonly RANGE_TYPES = new Set(['arearange', 'areasplinerange', 'columnrange']);

  /** How a cartesian series type is drawn when the chart is polar. */
  private static readonly POLAR_SUB_TYPES: Record<string, 'line' | 'area' | 'column' | undefined> = {
    line: 'line', spline: 'line', area: 'area', areaspline: 'area', column: 'column', bar: 'column',
  };

  /**
   * Graph/flow series whose numeric-array shorthand maps onto from/to/value fields.
   */
  private static readonly FLOW_TYPES = new Set(['sankey', 'dependencywheel', 'networkgraph']);

  /**
   * Array shorthand keys for OHLC, range, and flow series. The variant is chosen by the array length:
   * OHLC: `[o,h,l,c]`/`[x,o,h,l,c]`
   * Range: `[low,high]`/`[x,low,high]`
   * Flow: `[from,to]`/`[from,to,value]`
   */
  private defaultArrayKeys(type: SeriesType | undefined, len: number): string[] | null {
    if (!type) return null;
    if (OptionsParser.OHLC_TYPES.has(type)) {
      return len >= 5 ? ['x', 'open', 'high', 'low', 'close'] : ['open', 'high', 'low', 'close'];
    }
    if (OptionsParser.RANGE_TYPES.has(type)) {
      return len >= 3 ? ['x', 'low', 'high'] : ['low', 'high'];
    }
    if (OptionsParser.FLOW_TYPES.has(type)) {
      return len >= 3 ? ['from', 'to', 'value'] : ['from', 'to'];
    }
    return null;
  }

  /**
   * Largest magnitude a value may have and still be plotted. Beyond this, the
   * span between two values or an axis padding step overflows to Infinity and
   * every coordinate becomes NaN, so such values are treated as missing.
   */
  private static readonly MAX_PLOTTABLE = 1e300;

  /** Point fields that carry a plotted value (as opposed to names, ids, colors). */
  private static readonly VALUE_KEYS = ['y', 'low', 'high', 'open', 'close', 'q1', 'median', 'q3', 'z', 'value', 'weight'] as const;

  /**
   * Points whose x was invented from their index because the input gave no
   * usable one (null, junk, a non-plottable x). Kept out of the point objects
   * so nothing extra leaks into tooltips or events.
   */
  private static readonly placeholderX = new WeakSet<PointOptions>();

  private static placeholder(point: PointOptions): PointOptions {
    OptionsParser.placeholderX.add(point);
    return point;
  }

  /**
   * In a series laid out by its own x values (dates, measurements), an invented
   * index x would land near zero and squash the axis (a datetime axis would
   * stretch back to 1970). There, an empty entry between points of a line or
   * area takes the x of the point before it, so it breaks the line without
   * widening the axis; other placeholder points are dropped. Series positioned
   * by index keep them as gaps, where the index x is right.
   */
  private static dropPlaceholderPoints(points: PointOptions[], series: SeriesOptions): PointOptions[] {
    const start = series.pointStart ?? 0;
    const interval = series.pointInterval ?? 1;
    const explicitX = points.some((p, i) =>
      !OptionsParser.placeholderX.has(p) && typeof p.x === 'number' && p.x !== start + i * interval);
    if (!explicitX) return points;
    const kept: PointOptions[] = [];
    for (const p of points) {
      if (OptionsParser.placeholderX.has(p)) {
        const before = kept[kept.length - 1];
        if (!before || !OptionsParser.isLineGap(p, series)) continue;
        p.x = before.x;
      }
      kept.push(p);
    }
    return kept;
  }

  /** Series that join their points with a line, where an empty entry means "break it here". */
  private static readonly JOINED_TYPES = new Set(['line', 'spline', 'area', 'areaspline', 'arearange', 'areasplinerange']);

  private static isLineGap(point: PointOptions, series: SeriesOptions): boolean {
    return OptionsParser.placeholderX.has(point)
      && OptionsParser.JOINED_TYPES.has(series.type as string)
      && OptionsParser.VALUE_KEYS.every(key => (point as any)[key] == null);
  }

  private static isPlottable(v: unknown): v is number {
    return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= OptionsParser.MAX_PLOTTABLE;
  }

  /**
   * Value fields sent as numeric strings are read as numbers; other strings,
   * booleans, NaN, Infinity and values too large to plot become null (a gap).
   * An x that is not plottable falls back to the point's index position.
   */
  private static sanitizePoint(point: PointOptions, index: number, series: SeriesOptions): PointOptions {
    for (const key of OptionsParser.VALUE_KEYS) {
      let v = (point as any)[key];
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
        v = (point as any)[key] = Number(v);
      }
      const scalar = typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean';
      if (scalar && !OptionsParser.isPlottable(v)) (point as any)[key] = null;
    }
    if (typeof point.x === 'number' && !OptionsParser.isPlottable(point.x)) {
      point.x = (series.pointStart ?? 0) + index * (series.pointInterval ?? 1);
      OptionsParser.placeholder(point);
    }
    return point;
  }

  private normalizeDataPoint(
    d: number | [number, number] | [number, number, number] | [string, number] | PointOptions | null,
    index: number,
    series: SeriesOptions
  ): PointOptions {
    return OptionsParser.sanitizePoint(this.shapeDataPoint(d, index, series), index, series);
  }

  private shapeDataPoint(
    d: number | [number, number] | [number, number, number] | [string, number] | PointOptions | null,
    index: number,
    series: SeriesOptions
  ): PointOptions {
    /**
     * Malformed values from an API (missing, NaN/Infinity, numbers sent as
     * strings, other strings or booleans) become a numeric y or a null gap at
     * their index, so scales and paths never see NaN.
     */
    const raw = d as unknown;
    if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) {
      d = Number(raw);
    }
    if (d === null || (typeof d !== 'object' && typeof d !== 'number') || (typeof d === 'number' && !OptionsParser.isPlottable(d))) {
      return OptionsParser.placeholder({ x: (series.pointStart ?? 0) + index * (series.pointInterval ?? 1), y: null });
    }

    if (typeof d === 'number') {
      return { x: (series.pointStart ?? 0) + index * (series.pointInterval ?? 1), y: d };
    }

    if (Array.isArray(d) && (d as any[]).length >= 5 && series.type === 'boxplot') {
      const arr = d as any as number[];
      const len = arr.length;
      const isXIncluded = len >= 6;
      const offset = isXIncluded ? 1 : 0;
      return {
        x: isXIncluded ? arr[0] : (series.pointStart ?? 0) + index * (series.pointInterval ?? 1),
        low: arr[offset], q1: arr[offset + 1], median: arr[offset + 2], q3: arr[offset + 3], high: arr[offset + 4],
      };
    }

    if (Array.isArray(d) && series.type === 'flowmap' && (d as any[]).length >= 2) {
      return { from: d[0], to: d[1], weight: d[2] } as PointOptions;
    }

    if (Array.isArray(d)) {
      if (series.keys && series.keys.length > 0) {
        const point: PointOptions = {};
        for (let k = 0; k < series.keys.length && k < d.length; k++) {
          (point as any)[series.keys[k]] = d[k];
        }
        if (point.x === undefined && !NO_AXES_TYPES.has(series.type as string)) {
          point.x = (series.pointStart ?? 0) + index * (series.pointInterval ?? 1);
        }
        return point;
      }
      const ohlcKeys = this.defaultArrayKeys(series.type, d.length);
      if (ohlcKeys) {
        const point: PointOptions = {};
        for (let k = 0; k < ohlcKeys.length && k < d.length; k++) {
          (point as any)[ohlcKeys[k]] = d[k];
        }
        if (point.x === undefined) {
          point.x = (series.pointStart ?? 0) + index * (series.pointInterval ?? 1);
        }
        if ((point as any).close !== undefined && point.y === undefined) {
          point.y = (point as any).close;
        }
        return point;
      }
      if (typeof d[0] === 'string') {
        const point: PointOptions = { name: d[0] as string, y: d[1] as number };
        if (!NO_AXES_TYPES.has(series.type as string)) {
          point.x = (series.pointStart ?? 0) + index * (series.pointInterval ?? 1);
        }
        return point;
      }
      if (d.length >= 3) {
        return { x: d[0] as number, y: d[1] as number, z: d[2] as number };
      }
      return { x: d[0] as number, y: d[1] as number };
    }

    if (typeof d === 'object') {
      const point = { ...d };
      /**
       * Map-family series are geographic, not cartesian: assigning an auto x
       * here pollutes the tooltip key (it would surface as a stray "0", "1"…
       * in the default `{point.key}` header) and is never used for placement.
       */
      const isMapFamily = series.type === 'map' || series.type === 'mappoint' || series.type === 'flowmap';
      /**
       * Cartesian series place each point along the x axis by its index, even
       * when the point carries a name (the name becomes the category label).
       * Identity-based types (pie, sankey, map…) keep x unset so the name stays
       * the sole key.
       */
      const cartesian = !NO_AXES_TYPES.has(series.type as string);
      if (!isMapFamily && point.x === undefined && cartesian) {
        point.x = (series.pointStart ?? 0) + index * (series.pointInterval ?? 1);
      }
      return point;
    }

    return { y: null };
  }

  private normalizeDataBulk(
    data: (number | [number, number] | [number, number, number])[],
    series: SeriesOptions
  ): PointOptions[] {
    const len = data.length;
    const result = new Array<PointOptions>(len);
    const start = series.pointStart ?? 0;
    const interval = series.pointInterval ?? 1;

    for (let i = 0; i < len; i++) {
      const d = data[i] as unknown;
      if (typeof d === 'number' && OptionsParser.isPlottable(d)) {
        result[i] = { x: start + i * interval, y: d };
        continue;
      }
      /**
       * Rows that aren't plain numbers or all-numeric arrays (null, a gap like
       * [t, null], junk, a sparse hole) take the full per-point path, so one odd
       * row doesn't slow down or break the rest of a large dataset.
       */
      if (!Array.isArray(d) || !d.every(OptionsParser.isPlottable)) {
        result[i] = this.normalizeDataPoint(d as any, i, series);
        continue;
      }
      const ohlcKeys = this.defaultArrayKeys(series.type, d.length);
      if (ohlcKeys) {
        const point: PointOptions = {};
        for (let k = 0; k < ohlcKeys.length && k < d.length; k++) {
          (point as any)[ohlcKeys[k]] = d[k];
        }
        if (point.x === undefined) point.x = start + i * interval;
        if ((point as any).close !== undefined && point.y === undefined) {
          point.y = (point as any).close;
        }
        result[i] = point;
      } else if (d.length >= 3) {
        result[i] = { x: d[0], y: d[1], z: d[2] };
      } else {
        result[i] = { x: d[0], y: d[1] };
      }
    }

    return result;
  }

  private enforceCredits(credits: CreditsOptions): CreditsOptions {
    if (LicenseManager.isLicensed()) return credits;
    return {
      ...credits,
      enabled: true,
      text: (!credits.text || !credits.text.trim()) ? 'Powered by: KatuCharts' : credits.text,
    };
  }

  /**
   * Ensures every category axis has at least one band per data point. A band
   * scale only has slots for the labels in its domain, so a series with more
   * points than the supplied `categories` would leave the surplus points without
   * a band — they collapse onto the first one (pixel 0), piling bars and labels
   * at the very top. Padding the domain with blank labels gives those points
   * their own bands so they render in order, the way a conventional category axis
   * absorbs unlabeled trailing points. Blank (zero-width) labels are used so the
   * padding stays invisible rather than printing stray index numbers.
   */
  private padCategoryAxesToData(axes: InternalAxisConfig[], series: InternalSeriesConfig[], isX: boolean): void {
    for (const ax of axes) {
      const own = series.filter(s => ((isX ? s._xAxisIndex : s._yAxisIndex) ?? 0) === ax.index
        && (isX || s._internalType === 'heatmap' || s._internalType === 'gantt'));
      /** Heatmap cells carry indices, so a category axis without names is labelled by index. */
      const unnamed = ax.type === 'category' && !ax.categories?.length && own.length > 0
        && own.every(s => s._internalType === 'heatmap' && !(isX && s._processedData?.some(p => p?.name !== undefined)));
      if (!unnamed && (!Array.isArray(ax.categories) || ax.categories.length === 0)) continue;
      const names = ax.categories ?? [];
      let maxIdx = -1;
      for (const s of own) {
        const data = s._processedData as PointOptions[] | undefined;
        if (!Array.isArray(data)) continue;
        data.forEach((p, i) => {
          const pos = isX ? p.x : s._internalType === 'gantt' ? ganttRow(p, i, names) : heatmapRow(p);
          if (typeof pos === 'number' && pos > maxIdx) maxIdx = pos;
        });
      }
      const needed = Math.min(maxIdx + 1, 10000);
      if (needed > names.length) {
        const padded = names.slice();
        for (let i = padded.length; i < needed; i++) {
          padded.push(unnamed ? String(i) : '\u200B'.repeat(i - names.length + 1));
        }
        ax.categories = padded;
      }
    }
  }

  private toInternal(options: KatuChartsOptions): InternalConfig {
    const inverted = !!options.chart?.inverted;
    const backgroundColor = options.chart?.backgroundColor;

    const xAxis = (options.xAxis as AxisOptions[]).map((a, i) => ({
      ...a,
      index: i,
      isX: true,
      _inverted: inverted,
      _backgroundColor: backgroundColor,
    } as InternalAxisConfig));

    const yAxis = (options.yAxis as AxisOptions[]).map((a, i) => ({
      ...a,
      index: i,
      isX: false,
      _inverted: inverted,
      _backgroundColor: backgroundColor,
    } as InternalAxisConfig));

    const series = (options.series || []).map((s, i) => {
      const xAxisIdx = typeof s.xAxis === 'number' ? s.xAxis : 0;
      const yAxisIdx = typeof s.yAxis === 'number' ? s.yAxis : 0;

      const seriesType = (s.type || options.chart?.type || 'line') as SeriesType;
      const hidesLegendByDefault =
        seriesType === 'pie' ||
        seriesType === 'donut' ||
        seriesType === 'sankey';

      return {
        ...s,
        index: i,
        _internalType: seriesType,
        _xAxisIndex: xAxisIdx,
        _yAxisIndex: yAxisIdx,
        _xAxis: xAxis[xAxisIdx] || xAxis[0],
        _yAxis: yAxis[yAxisIdx] || yAxis[0],
        _processedData: (s.data as PointOptions[]) || [],
        ...(hidesLegendByDefault && s.showInLegend === undefined ? { showInLegend: false } : {}),
      } as InternalSeriesConfig;
    });

    this.padCategoryAxesToData(xAxis, series, true);
    this.padCategoryAxesToData(yAxis, series, false);

    const expandedSeries = expandIndicatorSeries(series);

    return {
      chart: {
        width: null,
        height: null,
        backgroundColor: '#ffffff',
        animation: true,
        reflow: true,
        ...options.chart,
      } as InternalConfig['chart'],
      title: options.title || {},
      subtitle: options.subtitle || {},
      caption: options.caption || {},
      xAxis,
      yAxis,
      colorAxis: (options.colorAxis as any[]) || [],
      pane: options.pane,
      series: expandedSeries,
      tooltip: options.tooltip || {},
      legend: { ...(options.legend || {}), _backgroundColor: options.chart?.backgroundColor } as any,
      plotOptions: options.plotOptions || {},
      credits: this.enforceCredits(options.credits || {}),
      exporting: options.exporting || {},
      loading: options.loading || {},
      navigator: options.navigator || {},
      rangeSelector: options.rangeSelector || {},
      drilldown: options.drilldown || {},
      responsive: options.responsive || {},
      accessibility: options.accessibility || {},
      colors: options.colors || [],
      time: options.time || {},
    };
  }
}
