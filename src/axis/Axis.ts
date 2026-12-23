/**
 * Axis classes wrapping D3 scales and d3-axis.
 */

import {
  scaleLinear, scaleLog, scaleTime, scaleUtc, scaleBand, 
  type ScaleLinear, type ScaleLogarithmic, type ScaleTime, type ScaleBand,
} from 'd3-scale';
import {
  axisBottom, axisTop, axisLeft, axisRight, type Axis as D3Axis,
} from 'd3-axis';
import { Selection, select } from 'd3-selection';
import 'd3-transition';
import { timeFormat, utcFormat } from 'd3-time-format';
import type { InternalAxisConfig, PlotArea } from '../types/options';
import { siFormat, numberFormat, getUseUTC, templateFormat, stripHtmlTags } from '../utils/format';
import { arrayMax, arrayMin, decimalPlaces, multiplesOf } from '../utils/math';
import { timeTicksByInterval } from './timeTicks';
import { AXIS_FONT_FAMILY, DEFAULT_CHART_TEXT_SIZE, ROTATED_AXIS_LABEL_MAX_EXTENT, measureTextWidth, parseFontSizePx, readableTextColor } from '../utils/chartText';
import { resolveDashArray } from '../utils/dash';

/** Length of the tick marks d3-axis draws, and its gap to the labels. */
const D3_TICK_SIZE = 6;
const D3_TICK_PADDING = 3;

/** Smallest distance between a vertical axis line and its title. */
const TITLE_DISTANCE = 45;

/** Smallest value a logarithmic scale is asked to show. */
const LOG_FLOOR = 1e-300;

/**
 * Room for labels is reserved from canvas text widths, which differ by a pixel or
 * so from the drawn ones for pairs such as "We". Less than the 4px edge gap.
 */
const LABEL_WIDTH_TOLERANCE = 3;

export type AnyScale = ScaleLinear<number, number> | ScaleLogarithmic<number, number>
  | ScaleTime<number, number> | ScaleBand<number>;

export interface AxisInstance {
  config: InternalAxisConfig;
  scale: AnyScale;
  render(group: Selection<SVGGElement, unknown, null, undefined>, plotArea: PlotArea): void;
  updateDomain(data: { min: number; max: number; extraMinPadding?: number; extraMaxPadding?: number; exact?: boolean; pointPadding?: number } | string[]): void;
  animateAxis(group: Selection<SVGGElement, unknown, null, undefined>, plotArea: PlotArea, duration: number): void;
  getPixelForValue(value: any): number;
  getValueForPixel(pixel: number): any;
  destroy(): void;
  /** Owning chart (Highcharts `axis.chart`). */
  chart?: any;
  /** Range set by zoom, pan or `setExtremes`; null/undefined = follow the data. */
  userMin?: number | null;
  userMax?: number | null;
  dataMin?: number;
  dataMax?: number;
  /** X distance one bar occupies, when bar-like series use this axis. */
  pointRange?: number;
  hasUserExtremes(): boolean;
  /** Applies the user range exactly (no padding) after the data domain is set. */
  applyUserExtremes(min: number, max: number): void;
  setExtremes(min?: number | null, max?: number | null, redraw?: boolean, animation?: any, eventArgs?: Record<string, any>): void;
  getExtremes(): AxisExtremes;
  /** Numeric axis value for a plot pixel (category index on category axes). */
  toValue(pixel: number): number;
  /** Clears a pending `afterSetExtremes` and fires it. */
  flushAfterSetExtremes(): void;
  /** Tick values shared by the labels, the tick marks and the grid lines. */
  readonly ticks: any[];
  /** Distance from the plot edge to the axis line, when other axes share its side. */
  sideOffset: number;
  /** The axis has nothing to show (`showEmpty: false`, or a chart without axes). */
  hidden: boolean;
  /** Called after the ticks are drawn, on full and animated redraws. */
  onTicksRendered?: (axisGroup: Selection<SVGGElement, unknown, null, undefined>) => void;
  /** Resolves `ticks` (and the domain rounding they imply) for the given plot area. */
  prepareTicks(plotArea: PlotArea): void;
  /** Everything `render` draws from, to tell whether drawing again would change anything. */
  drawInputs(): unknown[];
  /** Whether the axis line is vertical (left or right of the plot). */
  isVertical(): boolean;
  /** Vertical band of the plot this axis covers. */
  getPaneBand(): { top: number; height: number };
  /** Horizontal room a vertical axis needs outside its line; category labels are capped at `maxCategoryWidth`. */
  measureSideSpace(maxCategoryWidth: number): number;
}

export interface AxisExtremes {
  min: number;
  max: number;
  dataMin?: number;
  dataMax?: number;
  userMin?: number | null;
  userMax?: number | null;
}

/**
 * Computes "nice" round tick values for clean axis labels:
 * picks intervals from the sequence 1, 2, 2.5, 5 scaled by powers of 10,
 * choosing the smallest interval that produces at most `maxTicks` ticks.
 */
export function niceTicks(min: number, max: number, maxTicks: number, allowDecimals = true): number[] {
  const range = max - min;
  if (!(range > 0)) return [min];
  return multiplesOf(niceInterval(range, maxTicks, allowDecimals), min, max);
}

function niceInterval(range: number, maxTicks: number, allowDecimals: boolean): number {
  const rawInterval = range / maxTicks;
  if (!allowDecimals && rawInterval < 1) return 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawInterval)));
  const residual = rawInterval / magnitude;
  const allowQuarter = allowDecimals || magnitude >= 10;

  let multiple: number;
  if (residual <= Math.SQRT2) multiple = 1;
  else if (residual <= Math.sqrt(allowQuarter ? 2 * 2.5 : 2 * 5)) multiple = 2;
  else if (allowQuarter && residual <= Math.sqrt(2.5 * 5)) multiple = 2.5;
  else if (residual <= Math.sqrt(5 * 10)) multiple = 5;
  else multiple = 10;

  return parseFloat((multiple * magnitude).toPrecision(12));
}

/** Number of ticks a linear axis of this length aims for. */
export function idealTickCount(axisLength: number, tickPixelInterval = 72): number {
  return Math.min(20, Math.max(2, Math.round(axisLength / tickPixelInterval)));
}

/** Default label of a linear tick, given the ticks drawn with it. */
export function formatLinearTick(value: number, tickValues: number[] | null | undefined): string {
  if (tickValues && tickValues.length >= 2) {
    const rawInterval = Math.abs(tickValues[1] - tickValues[0]);
    const interval = parseFloat(rawInterval.toPrecision(6));
    if (interval < 1000) {
      const decimals = decimalPlaces(interval);
      const formatted = numberFormat(value, decimals);
      if (decimals === 0) return formatted;
      return formatted.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    }
    return siFormat(value);
  }

  return Math.abs(value) < 1e6 ? numberFormat(value) : siFormat(value);
}

export function createAxis(config: InternalAxisConfig, plotArea: PlotArea): AxisInstance {
  const type = config.type || 'linear';

  switch (type) {
    case 'logarithmic':
      return new LogarithmicAxis(config, plotArea);
    case 'datetime':
      return new DateTimeAxis(config, plotArea);
    case 'category':
      return new CategoryAxis(config, plotArea);
    default:
      return new LinearAxis(config, plotArea);
  }
}

class BaseAxis {
  config: InternalAxisConfig;
  protected plotArea: PlotArea;
  chart?: any;
  userMin?: number | null;
  userMax?: number | null;
  dataMin?: number;
  dataMax?: number;
  ticks: any[] = [];
  sideOffset = 0;
  hidden = false;
  onTicksRendered?: (axisGroup: Selection<SVGGElement, unknown, null, undefined>) => void;
  /** Room left for category labels beside the plot, set when the side space is measured. */
  private categoryLabelWidth = Infinity;
  pointRange?: number;
  private pendingAfterSetExtremes: Record<string, any> | null = null;

  constructor(config: InternalAxisConfig, plotArea: PlotArea) {
    this.config = config;
    this.plotArea = plotArea;
  }

  hasUserExtremes(): boolean {
    return this.userMin != null || this.userMax != null;
  }

  applyUserExtremes(min: number, max: number): void {
    const scale = (this as any).scale;
    if (!scale) return;
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    scale.domain([lo, hi === lo ? lo + 1 : hi]).range(this.getRange());
  }

  /**
   * Highcharts `axis.setExtremes`: fires `events.setExtremes` (cancel with
   * `return false` or `e.preventDefault()`), stores the range so it survives
   * redraws, then redraws and fires `events.afterSetExtremes`. Passing
   * null/undefined returns that end to the data range.
   */
  setExtremes(min?: number | null, max?: number | null, redraw = true, _animation?: any, eventArgs?: Record<string, any>): void {
    let prevented = false;
    const e: Record<string, any> = {
      type: 'setExtremes',
      target: this,
      min: min ?? undefined,
      max: max ?? undefined,
      trigger: 'none',
      ...eventArgs,
      preventDefault: () => { prevented = true; },
    };
    const ret = this.config.events?.setExtremes?.call(this, e);
    if ((ret as unknown) === false || prevented) return;

    this.userMin = min ?? null;
    this.userMax = max ?? null;
    this.pendingAfterSetExtremes = { trigger: e.trigger, ...eventArgs };
    this.chart?.storeUserExtremes?.(this);
    if (redraw) this.chart?.redrawExtremes?.();
  }

  flushAfterSetExtremes(): void {
    const pending = this.pendingAfterSetExtremes;
    if (!pending) return;
    this.pendingAfterSetExtremes = null;
    this.config.events?.afterSetExtremes?.call(this, {
      type: 'afterSetExtremes', target: this, ...pending, ...this.getExtremes(),
    });
  }

  getExtremes(): AxisExtremes {
    const d = ((this as any).scale?.domain?.() ?? []) as any[];
    const num = (v: any) => (v instanceof Date ? v.getTime() : Number(v));
    return {
      min: num(d[0]),
      max: num(d[d.length - 1]),
      dataMin: this.dataMin,
      dataMax: this.dataMax,
      userMin: this.userMin,
      userMax: this.userMax,
    };
  }

  toValue(pixel: number): number {
    const scale = (this as any).scale;
    const v = scale?.invert ? scale.invert(pixel) : NaN;
    return v instanceof Date ? v.getTime() : Number(v);
  }

  /** Readable axis text color when none is configured — adapts to the chart background. */
  protected autoText(): string {
    return readableTextColor(this.config._backgroundColor);
  }

  protected getRange(): [number, number] {
    const inv = this.config._inverted;
    if (this.config.isX) {
      if (inv) {
        const size = this.plotArea.height;
        /**
         * On an inverted (horizontal-bar) chart the category axis is implicitly
         * reversed by convention, so the first category sits at the top. That
         * default holds when `reversed` is unset or `true`; an explicit
         * `reversed: false` opts out and runs the categories bottom-up.
         */
        return this.config.reversed === false ? [size, 0] : [0, size];
      }
      const size = this.plotArea.width;
      return this.config.reversed ? [size, 0] : [0, size];
    }
    if (inv) {
      const size = this.plotArea.width;
      return this.config.reversed ? [size, 0] : [0, size];
    }
    const band = this.getPaneBand();
    const lo = band.top;
    const hi = band.top + band.height;
    return this.config.reversed ? [lo, hi] : [hi, lo];
  }

  /**
   * Vertical sub-region (pane) this y-axis occupies, from `top`/`height`
   * (pixels or '%' of plot height). Enables stacked stock panes (e.g. price on
   * top, RSI/MACD below). Defaults to the full plot height.
   */
  getPaneBand(): { top: number; height: number } {
    const full = this.plotArea.height;
    const toPx = (v: number | string | undefined): number | null => {
      if (v == null) return null;
      if (typeof v === 'number') return v;
      if (typeof v === 'string' && v.trim().endsWith('%')) return (parseFloat(v) / 100) * full;
      const n = parseFloat(v as string);
      return Number.isFinite(n) ? n : null;
    };
    const top = toPx(this.config.top) ?? 0;
    const height = toPx(this.config.height) ?? (full - top);
    return { top, height };
  }

  protected createD3Axis(scale: any): D3Axis<any> {
    const isX = this.config.isX;
    const opposite = this.config.opposite;
    const inv = this.config._inverted;

    if (isX) {
      if (inv) return opposite ? axisRight(scale) : axisLeft(scale);
      return opposite ? axisTop(scale) : axisBottom(scale);
    }
    if (inv) return opposite ? axisTop(scale) : axisBottom(scale);
    return opposite ? axisRight(scale) : axisLeft(scale);
  }

  /**
   * Position of the axis group inside the plot: an `opposite` axis anchors to
   * the far edge (top for a horizontal axis, right for a vertical one), matching
   * the tick orientation `createD3Axis` picks — otherwise the ticks of an
   * opposite axis would draw inward, into the plot area.
   */
  protected getTransform(plotArea: PlotArea): string {
    const { opposite } = this.config;
    const offset = this.sideOffset;
    if (this.isVertical()) {
      const x = opposite ? plotArea.width + offset : -offset;
      return x ? `translate(${x},0)` : '';
    }
    const y = opposite ? -offset : plotArea.height + offset;
    return y ? `translate(0,${y})` : '';
  }

  isVertical(): boolean {
    return this.config.isX ? !!this.config._inverted : !this.config._inverted;
  }

  /** Raw value of a tick, as passed to `labels.formatter` and `labels.format`. */
  protected tickValue(tick: any): any {
    return tick instanceof Date ? tick.getTime() : tick;
  }

  protected defaultTickLabel(tick: any): string {
    return siFormat(tick as number);
  }

  /** Text of a tick label: `labels.formatter`, then `labels.format`, then the default of the axis type. */
  protected tickLabel(tick: any): string {
    const labels = this.config.labels;
    if (!labels?.formatter && !labels?.format) return this.defaultTickLabel(tick);
    const value = this.tickValue(tick);
    if (labels.formatter) {
      return labels.formatter.call({ value, axis: this, chart: this.chart } as any);
    }
    /** A plain {value} shows the default label; {value:spec} formats the raw value. */
    const template = labels.format!.replace(/<br\s*\/?>/gi, ' ').replace(/\{value\}/g, '{text}');
    return templateFormat(stripHtmlTags(template), {
      value, text: this.defaultTickLabel(tick), axis: this, chart: this.chart,
    });
  }

  measureSideSpace(maxCategoryWidth: number): number {
    const cfg = this.config;
    if (cfg.visible === false || this.hidden) return 0;
    const labelsEnabled = cfg.labels?.enabled !== false;
    const tickLength = (cfg.tickPosition || 'outside') === 'outside' && (cfg.tickWidth ?? 1) > 0
      ? (cfg.tickLength ?? 10) : 0;
    let space = tickLength === 10 ? D3_TICK_SIZE : tickLength;

    if (labelsEnabled && this.ticks.length > 0) {
      const style = cfg.labels?.style || {};
      const fontPx = parseFontSizePx(style.fontSize as string || DEFAULT_CHART_TEXT_SIZE);
      let widest = 0;
      for (const tick of this.ticks) {
        const text = String(this.tickLabel(tick) ?? '');
        if (text) widest = Math.max(widest, measureTextWidth(text, fontPx, String(style.fontWeight ?? 'normal'), (style.fontFamily as string) || AXIS_FONT_FAMILY));
      }
      if (this.hasCategoryLabels()) {
        widest = Math.min(widest, maxCategoryWidth) + 1;
        this.categoryLabelWidth = widest;
        space = Math.max(space, (cfg.tickLength ?? 10) + 4 + widest);
      } else {
        const angle = (cfg.labels?.rotation ?? 0) * (Math.PI / 180);
        const drop = Math.abs(widest * Math.cos(angle)) + Math.abs(fontPx * Math.sin(angle));
        const shift = cfg.labels?.x ?? 0;
        space = Math.max(space, D3_TICK_SIZE + D3_TICK_PADDING + drop + (cfg.opposite ? shift : -shift));
      }
    }

    const between = cfg.opposite ? 0 : ((cfg as any)._sideLabelWidth ?? 0);
    if (cfg.title?.text) {
      const margin = cfg.title.margin ?? 0;
      const offset = cfg.title.offset ?? 0;
      const titlePx = parseFontSizePx(cfg.title.style?.fontSize as string || DEFAULT_CHART_TEXT_SIZE);
      const minimum = TITLE_DISTANCE + (cfg.opposite ? offset : -offset);
      space = (labelsEnabled ? Math.max(minimum, space + 10 + margin + offset) + between : Math.max(minimum, between + 10 + margin)) + titlePx;
    } else {
      space += between;
    }
    return Math.ceil(space) + 2;
  }

  drawInputs(): unknown[] {
    if (this.hidden) return [true];
    const { scale } = this as any;
    return [
      false, this.config, scale.domain().map(Number), scale.range().slice(), this.sideOffset, this.categoryLabelWidth,
      this.ticks.map(tick => [Number(tick), this.tickLabel(tick)]),
    ];
  }

  /** Category labels are ellipsised to the room they get, so they never need more than a share of the chart. */
  protected hasCategoryLabels(): boolean {
    return false;
  }

  prepareTicks(plotArea: PlotArea): void {
    this.plotArea = plotArea;
    (this as any).scale.range(this.getRange());
    this.ticks = this.computeTicks();
  }

  protected computeTicks(): any[] {
    return [];
  }

  /** Pixel of an axis value for plot lines and bands, which may lie outside the domain. */
  protected plotPixel(value: any): number {
    return (this as any).getPixelForValue(value);
  }

  /** The single drawing path: labels, tick marks and grid lines all come from `ticks`. */
  render(group: Selection<SVGGElement, unknown, null, undefined>, plotArea: PlotArea): void {
    if (this.hidden) return;
    const [r0, r1] = this.getRange();
    if (isNaN(r0) || isNaN(r1)) return;
    this.prepareTicks(plotArea);

    const parent = group.node() as SVGGElement;
    const firstOwn = parent.childNodes.length;
    const scale = (this as any).scale;
    const axisGen = this.createD3Axis(scale)
      .tickValues(this.ticks)
      .tickFormat((d: any) => this.tickLabel(d));

    const axisGroup = group.append('g')
      .attr('class', `katucharts-axis katucharts-axis-${this.config.isX ? 'x' : 'y'} katucharts-axis-labels`)
      .attr('data-axis-index', this.config.index ?? 0)
      .attr('transform', this.getTransform(plotArea) || null);

    this.renderGridLines(group, scale, plotArea, this.ticks);
    this.renderPlotBands(group, plotArea);
    this.renderPlotLines(group, plotArea);

    axisGroup.call(axisGen as any);
    this.applyAxisStyles(axisGroup, plotArea);
    this.renderTitle(axisGroup, plotArea);
    this.onTicksRendered?.(axisGroup);

    for (let i = firstOwn; i < parent.childNodes.length; i++) {
      (parent.childNodes[i] as Element).setAttribute('data-axis', this.ownerKey());
    }
  }

  private ownerKey(): string {
    return `${this.config.isX ? 'x' : 'y'}${this.config.index ?? 0}`;
  }

  protected applyAxisStyles(
    axisGroup: Selection<SVGGElement, unknown, null, undefined>,
    plotArea: PlotArea
  ): void {
    const cfg = this.config;

    const tickLen = cfg.tickLength ?? 10;
    const tickPos = cfg.tickPosition || 'outside';

    axisGroup.selectAll('.tick line')
      .attr('stroke', cfg.tickColor || '#ccd6eb')
      .attr('stroke-width', cfg.tickWidth ?? 1);

    if (tickLen !== 10 || tickPos === 'inside') {
      const vertical = this.isVertical();
      axisGroup.selectAll('.tick line').each(function() {
        const el = select(this);
        if (!vertical) {
          const sign = cfg.opposite ? -1 : 1;
          if (tickPos === 'inside') {
            el.attr('y1', 0).attr('y2', -sign * tickLen);
          } else {
            el.attr('y1', 0).attr('y2', sign * tickLen);
          }
        } else {
          const sign = cfg.opposite ? 1 : -1;
          if (tickPos === 'inside') {
            el.attr('x1', 0).attr('x2', -sign * tickLen);
          } else {
            el.attr('x1', 0).attr('x2', sign * tickLen);
          }
        }
      });
    }

    axisGroup.selectAll('.domain')
      .attr('stroke', cfg.lineColor || '#ccd6eb')
      .attr('stroke-width', cfg.lineWidth ?? 1);

    this.decorateAxisLabels(axisGroup, plotArea);

    if (cfg.visible === false) {
      axisGroup.style('display', 'none');
    }
  }

  /**
   * Styles the tick labels and applies the anti-overflow decorations — step
   * thinning, first/last hiding, rotation, and truncation of over-long labels
   * (rotated bottom labels and left-of-plot category labels are ellipsised to
   * their reserved band). Shared by the initial render and the animated redraw so
   * a legend toggle keeps the labels truncated instead of expanding them back to
   * full length and spilling past the chart edge.
   */
  protected decorateAxisLabels(
    axisGroup: Selection<SVGGElement, unknown, null, undefined>,
    plotArea: PlotArea
  ): void {
    const cfg = this.config;
    if (cfg.labels?.enabled === false) {
      axisGroup.selectAll('.tick text').remove();
      return;
    }

    const style = cfg.labels?.style || {};
    axisGroup.selectAll('.tick text')
      .attr('fill', style.color as string || this.autoText())
      .style('font-size', style.fontSize as string || DEFAULT_CHART_TEXT_SIZE)
      .style('font-weight', ((style.fontWeight as string) || null) as any)
      .style('font-family', ((style.fontFamily as string) || null) as any)
      .style('font-style', ((style.fontStyle as string) || null) as any);

    if (cfg.labels?.x !== undefined || cfg.labels?.y !== undefined) {
      const dx = cfg.labels?.x ?? 0;
      const dy = cfg.labels?.y ?? 0;
      axisGroup.selectAll('.tick text')
        .attr('dx', dx)
        .attr('dy', (parseFloat(axisGroup.select('.tick text').attr('dy') || '0') + dy));
    }

    if (cfg.labels?.step && cfg.labels.step > 1) {
      axisGroup.selectAll('.tick text').each(function(_d: any, i: number) {
        if (i % cfg.labels!.step! !== 0) {
          select(this).remove();
        }
      });
    }

    if (cfg.showFirstLabel === false) {
      const texts = axisGroup.selectAll('.tick text').nodes();
      if (texts.length > 0) select(texts[0]).remove();
    }
    if (cfg.showLastLabel === false) {
      const texts = axisGroup.selectAll('.tick text').nodes();
      if (texts.length > 0) select(texts[texts.length - 1]).remove();
    }

    if (cfg.labels?.rotation) {
      axisGroup.selectAll('.tick text')
        .attr('transform', `rotate(${cfg.labels.rotation})`)
        .style('text-anchor', cfg.labels.rotation < 0 ? 'end' : 'start');
      if (Math.abs(Math.sin(cfg.labels.rotation * (Math.PI / 180))) > 0.01) {
        this.truncateRotatedLabels(axisGroup, plotArea, cfg.labels.rotation);
        this.thinRotatedLabels(axisGroup, cfg.labels.rotation);
      }
    } else if ((cfg.isX ? !cfg._inverted : !!cfg._inverted) && cfg.labels?.autoRotation) {
      this.applyAutoRotation(axisGroup, cfg.labels.autoRotation, plotArea);
    } else if (
      this.isVertical() && this.hasCategoryLabels()
    ) {
      /**
       * Category labels sitting beside the plot (the category axis of an inverted bar chart, or
       * a category y-axis). The layout caps this margin at ~30% of the chart width, so an over-long
       * label must be truncated to fit — otherwise it would spill into the plot. Numeric value axes are
       * excluded (they self-size to short numbers). Full text stays available on hover via a <title>.
       */
      const tickLen = cfg.tickLength ?? 10;
      const room = cfg.opposite ? Infinity : plotArea.x - this.sideOffset - tickLen - 4;
      this.truncateLabels(axisGroup, Math.min(room, this.categoryLabelWidth));
    }
  }

  /**
   * Truncates tick labels wider than `maxWidth`, appending an ellipsis and stashing the full text in a
   * `<title>` so it stays readable on hover. Used both for left-of-plot category labels (capped by the
   * side margin) and for rotated bottom labels (capped so their rotated drop stays within the reserved
   * band). Labels that already fit are left untouched. Measured live via getComputedTextLength so it
   * follows the host page's actual font.
   */
  protected truncateLabels(
    axisGroup: Selection<SVGGElement, unknown, null, undefined>,
    maxWidth: number
  ): void {
    if (!(maxWidth > 12)) return;
    axisGroup.selectAll<SVGTextElement, unknown>('.tick text').each((_d, i, nodes) => {
      this.truncateTextNode(nodes[i] as SVGTextElement, maxWidth);
    });
  }

  /** Ellipsise one tick label to `maxWidth`, stashing the full text in a `<title>` for hover. */
  private truncateTextNode(node: SVGTextElement, maxWidth: number): void {
    if (!(maxWidth > 12)) return;
    const full = node.textContent || '';
    if (!full) return;
    const fullWidth = node.getComputedTextLength();
    if (fullWidth <= maxWidth + LABEL_WIDTH_TOLERANCE) return;
    let len = Math.max(1, Math.min(full.length, Math.ceil((full.length * maxWidth) / fullWidth)));
    node.textContent = full.slice(0, len).replace(/\s+$/, '') + '…';
    while (len > 1 && node.getComputedTextLength() > maxWidth) {
      len--;
      node.textContent = full.slice(0, len).replace(/\s+$/, '') + '…';
    }
    const sel = select(node);
    sel.select('title').remove();
    sel.append('title').text(full);
  }

  /**
   * Truncates rotated bottom-axis labels with a per-tick width budget. Every label is capped to the
   * reserved vertical band, and a label leaning toward an edge (lower-left for negative rotation) is
   * additionally capped by its distance to that edge — so the labels nearest the edge are ellipsised
   * earliest and their readable start stays on-chart, while inner labels keep their full length.
   */
  protected truncateRotatedLabels(
    axisGroup: Selection<SVGGElement, unknown, null, undefined>,
    plotArea: PlotArea,
    rotationDeg: number
  ): void {
    const rad = Math.abs(rotationDeg) * (Math.PI / 180);
    const sin = Math.sin(rad) || 1;
    const cos = Math.abs(Math.cos(rad));
    const bandCap = ROTATED_AXIS_LABEL_MAX_EXTENT / sin;
    const towardLeftEdge = rotationDeg < 0;
    axisGroup.selectAll<SVGGElement, unknown>('.tick').each((_d, i, nodes) => {
      const tickEl = nodes[i] as SVGGElement;
      const node = tickEl.querySelector('text') as SVGTextElement | null;
      if (!node) return;
      let maxWidth = bandCap;
      if (towardLeftEdge && cos > 0.01) {
        const m = (tickEl.getAttribute('transform') || '').match(/translate\(\s*([-\d.]+)/);
        const tickX = plotArea.x + (m ? parseFloat(m[1]) : 0);
        maxWidth = Math.min(bandCap, tickX / cos);
      }
      this.truncateTextNode(node, maxWidth);
    });
  }

  protected applyAutoRotation(
    axisGroup: Selection<SVGGElement, unknown, null, undefined>,
    rotations: number[],
    plotArea: PlotArea
  ): void {
    const ticks = axisGroup.selectAll('.tick text').nodes() as SVGTextElement[];
    if (ticks.length < 2) return;
    if (!this.hasLabelOverlap(ticks)) return;

    const rotation = rotations.length > 0 ? rotations[0] : -45;
    const sin = Math.abs(Math.sin(rotation * (Math.PI / 180))) || 1;

    ticks.forEach(t => { (t.style as any).display = ''; });
    axisGroup.selectAll('.tick text')
      .attr('transform', `rotate(${rotation})`)
      .style('text-anchor', rotation < 0 ? 'end' : 'start');

    /**
     * Truncate so each label's rotated drop stays within the reserved band AND its
     * readable start stays on-chart. A label leaning to the lower-left runs off the
     * left edge near the first ticks, so those get a tighter width budget (their
     * distance to the edge) and are ellipsised earlier — matching the reference,
     * where the leftmost labels are shortest and inner ones run full length.
     */
    this.truncateRotatedLabels(axisGroup, plotArea, rotation);
    this.thinRotatedLabels(axisGroup, rotation);
  }

  /**
   * Thins rotated tick labels to every Nth only when the rotated strips would
   * truly collide — their clearance is the along-axis step projected onto the
   * label normal (step·sinθ) versus the strip's own thickness (~a font
   * cap-height), not the upright bounding boxes. Two regimes: short codes (dates,
   * periods) read as a scale, so they keep a full line-height of breathing room
   * and drop intermediate ticks when crowded; long names label individual bars,
   * so every one is kept and we step only if even their thin strips can't fit.
   * Applied for both the fixed `labels.rotation` and the auto-rotation paths so a
   * crowded category axis declutters the same way on the initial render and after
   * a legend toggle. Idempotent: labels already hidden by a smaller stride stay
   * hidden, and a non-colliding axis (stride 1) is left fully labelled.
   */
  protected thinRotatedLabels(
    axisGroup: Selection<SVGGElement, unknown, null, undefined>,
    rotationDeg: number
  ): void {
    const ticks = axisGroup.selectAll('.tick text').nodes() as SVGTextElement[];
    if (ticks.length < 2) return;
    // Un-hide first so metrics reflect real text (a display:none label reports 0) —
    // keeps the stride stable when this re-runs on an already-thinned axis.
    ticks.forEach(t => { (t.style as any).display = ''; });
    const sin = Math.abs(Math.sin(rotationDeg * (Math.PI / 180))) || 1;
    const range = this.getRange() as [number, number];
    const step = Math.abs(range[1] - range[0]) / Math.max(1, ticks.length - 1);
    /**
     * Clearance needed between adjacent rotated labels is the perpendicular gap
     * their centres get (step·sinθ) versus the label strip's own thickness — its
     * rendered line-box height. Measuring the real height (rather than a fixed
     * fraction of the font size) keeps small dense category labels from touching,
     * which the width-based heuristic let slip through when the tick pitch landed
     * a hair above the threshold.
     */
    let thickness = 0;
    ticks.forEach(t => { try { thickness = Math.max(thickness, t.getBBox().height); } catch { /* not laid out */ } });
    if (thickness <= 0) {
      thickness = parseFontSizePx(this.config.labels?.style?.fontSize as string || DEFAULT_CHART_TEXT_SIZE) * 1.2;
    }
    const stride = Math.max(1, Math.ceil(thickness / Math.max(step * sin, 0.5)));
    ticks.forEach((t, i) => { (t.style as any).display = i % stride === 0 ? '' : 'none'; });
  }

  /**
   * Detects whether adjacent tick labels overlap horizontally, using a 4px gap threshold.
   */
  protected hasLabelOverlap(ticks: SVGTextElement[], rotated = false): boolean {
    for (let i = 1; i < ticks.length; i++) {
      try {
        const prev = ticks[i - 1].getBoundingClientRect();
        const curr = ticks[i].getBoundingClientRect();
        const gap = rotated ? -4 : 2;
        if (prev.right + gap > curr.left && prev.left < curr.right) {
          if (rotated) {
            if (prev.bottom + gap > curr.top && prev.top < curr.bottom) {
              return true;
            }
          } else {
            return true;
          }
        }
      } catch {
        return false;
      }
    }
    return false;
  }

  protected renderGridLines(
    group: Selection<SVGGElement, unknown, null, undefined>,
    scale: any,
    plotArea: PlotArea,
    ticks: any[]
  ): void {
    if (this.config.visible === false) return;

    const gridWidth = this.config.gridLineWidth;
    if (!gridWidth || gridWidth <= 0) return;

    const gridGroup = group.append('g').attr('class', 'katucharts-grid');

    if (this.config.alternateGridColor) {
      this.renderAlternateGridColor(gridGroup, ticks, scale, plotArea);
    }

    const drawsVerticalLines = this.config.isX ? !this.config._inverted : !!this.config._inverted;

    for (const tick of ticks) {
      const pos = scale(tick);
      if (drawsVerticalLines) {
        gridGroup.append('line')
          .attr('x1', pos).attr('x2', pos)
          .attr('y1', 0).attr('y2', plotArea.height)
          .attr('stroke', this.config.gridLineColor || '#e6e6e6')
          .attr('stroke-width', gridWidth)
          .attr('stroke-dasharray', resolveDashArray(this.config.gridLineDashStyle));
      } else {
        gridGroup.append('line')
          .attr('x1', 0).attr('x2', plotArea.width)
          .attr('y1', pos).attr('y2', pos)
          .attr('stroke', this.config.gridLineColor || '#e6e6e6')
          .attr('stroke-width', gridWidth)
          .attr('stroke-dasharray', resolveDashArray(this.config.gridLineDashStyle));
      }
    }

    this.renderMinorGridLines(gridGroup, ticks, scale, plotArea);
  }

  protected renderAlternateGridColor(
    gridGroup: Selection<SVGGElement, unknown, null, undefined>,
    ticks: any[],
    scale: any,
    plotArea: PlotArea
  ): void {
    const color = this.config.alternateGridColor!;
    const vertical = this.config.isX ? !this.config._inverted : !!this.config._inverted;
    for (let i = 0; i < ticks.length - 1; i += 2) {
      const pos0 = scale(ticks[i]);
      const pos1 = scale(ticks[i + 1]);
      if (vertical) {
        gridGroup.insert('rect', ':first-child')
          .attr('x', Math.min(pos0, pos1)).attr('y', 0)
          .attr('width', Math.abs(pos1 - pos0)).attr('height', plotArea.height)
          .attr('fill', color);
      } else {
        gridGroup.insert('rect', ':first-child')
          .attr('x', 0).attr('y', Math.min(pos0, pos1))
          .attr('width', plotArea.width).attr('height', Math.abs(pos1 - pos0))
          .attr('fill', color);
      }
    }
  }

  protected renderMinorGridLines(
    gridGroup: Selection<SVGGElement, unknown, null, undefined>,
    majorTicks: any[],
    scale: any,
    plotArea: PlotArea
  ): void {
    const minorInterval = this.config.minorTickInterval;
    const minorGridWidth = this.config.minorGridLineWidth ?? 1;
    const minorGridColor = this.config.minorGridLineColor || '#f2f2f2';

    if (!minorInterval || minorInterval === 'auto' || minorGridWidth <= 0) return;
    if (typeof minorInterval !== 'number' || majorTicks.length < 2) return;

    const domain = scale.domain ? scale.domain() : [0, 1];
    const start = +domain[0];
    const end = +domain[domain.length - 1];
    const majorSet = new Set(majorTicks.map((t: any) => Number(t)));

    const vertical = this.config.isX ? !this.config._inverted : !!this.config._inverted;
    for (const v of multiplesOf(minorInterval, start, end)) {
      if (majorSet.has(v)) continue;
      const pos = scale(v);
      if (vertical) {
        gridGroup.append('line')
          .attr('x1', pos).attr('x2', pos)
          .attr('y1', 0).attr('y2', plotArea.height)
          .attr('stroke', minorGridColor)
          .attr('stroke-width', minorGridWidth)
          .attr('class', 'katucharts-minor-grid');
      } else {
        gridGroup.append('line')
          .attr('x1', 0).attr('x2', plotArea.width)
          .attr('y1', pos).attr('y2', pos)
          .attr('stroke', minorGridColor)
          .attr('stroke-width', minorGridWidth)
          .attr('class', 'katucharts-minor-grid');
      }
    }
  }

  protected renderPlotBands(
    group: Selection<SVGGElement, unknown, null, undefined>,
    plotArea: PlotArea
  ): void {
    if (!this.config.plotBands?.length) return;

    for (const band of this.config.plotBands) {
      const vertical = this.config.isX ? !this.config._inverted : !!this.config._inverted;
      /** Clip the band to the plot, so a zoomed-in axis doesn't paint it over the margins. */
      const length = vertical ? plotArea.width : plotArea.height;
      const rawFrom = this.plotPixel(band.from ?? 0);
      const rawTo = this.plotPixel(band.to ?? 0);
      if (!isFinite(rawFrom) || !isFinite(rawTo)) continue;
      if (Math.max(rawFrom, rawTo) < 0 || Math.min(rawFrom, rawTo) > length) continue;
      const from = Math.min(Math.max(rawFrom, 0), length);
      const to = Math.min(Math.max(rawTo, 0), length);

      let rx: number, ry: number, rw: number, rh: number;
      if (vertical) {
        rx = Math.min(from, to); ry = 0;
        rw = Math.abs(to - from); rh = plotArea.height;
      } else {
        rx = 0; ry = Math.min(from, to);
        rw = plotArea.width; rh = Math.abs(to - from);
      }

      const bandEl = group.append('rect')
        .attr('x', rx).attr('y', ry)
        .attr('width', rw).attr('height', rh)
        .attr('fill', band.color || 'rgba(0,0,0,0.05)')
        .attr('class', `katucharts-plot-band${band.className ? ' ' + band.className : ''}`);

      if (band.borderColor) {
        bandEl.attr('stroke', band.borderColor)
          .attr('stroke-width', band.borderWidth ?? 0);
      }

      if (band.borderRadius) {
        bandEl.attr('rx', band.borderRadius);
      }

      if (band.zIndex !== undefined) {
        bandEl.style('z-index', band.zIndex);
      }

      if (band.events) {
        if (band.events.click) bandEl.on('click', (e: MouseEvent) => band.events!.click!.call(band, e));
        if (band.events.mouseover) bandEl.on('mouseover', (e: MouseEvent) => band.events!.mouseover!.call(band, e));
        if (band.events.mouseout) bandEl.on('mouseout', (e: MouseEvent) => band.events!.mouseout!.call(band, e));
        if (band.events.mousemove) bandEl.on('mousemove', (e: MouseEvent) => band.events!.mousemove!.call(band, e));
        bandEl.style('cursor', 'pointer');
      }

      if (band.label?.text) {
        const lbl = band.label;
        const align = lbl.align || 'center';
        const vAlign = lbl.verticalAlign || 'top';
        let lx = align === 'left' ? rx + 4 : align === 'right' ? rx + rw - 4 : rx + rw / 2;
        let ly = vAlign === 'top' ? ry + 12 : vAlign === 'bottom' ? ry + rh - 4 : ry + rh / 2;
        lx += lbl.x ?? 0;
        ly += lbl.y ?? 0;
        const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';

        group.append('text')
          .attr('x', lx).attr('y', ly)
          .attr('text-anchor', anchor)
          .attr('font-size', (lbl.style as any)?.fontSize || DEFAULT_CHART_TEXT_SIZE)
          .attr('fill', (lbl.style as any)?.color || this.autoText())
          .attr('transform', (lbl as any).rotation ? `rotate(${(lbl as any).rotation},${lx},${ly})` : '')
          .style('pointer-events', 'none')
          .attr('class', 'katucharts-plot-band-label')
          .text(lbl.text || '');
      }
    }
  }

  protected renderPlotLines(
    group: Selection<SVGGElement, unknown, null, undefined>,
    plotArea: PlotArea
  ): void {
    if (!this.config.plotLines?.length) return;

    for (const pl of this.config.plotLines) {
      const pos = this.plotPixel(pl.value ?? 0);

      const vertical = this.config.isX ? !this.config._inverted : !!this.config._inverted;
      /** A line whose value is outside the (possibly zoomed) axis range is not drawn. */
      const length = vertical ? plotArea.width : plotArea.height;
      if (!isFinite(pos) || pos < -0.5 || pos > length + 0.5) continue;
      let lineEl: Selection<SVGLineElement, unknown, null, undefined>;
      if (vertical) {
        lineEl = group.append('line')
          .attr('x1', pos).attr('x2', pos)
          .attr('y1', 0).attr('y2', plotArea.height)
          .attr('stroke', pl.color || '#999')
          .attr('stroke-width', pl.width || 1)
          .attr('stroke-dasharray', resolveDashArray(pl.dashStyle))
          .attr('class', `katucharts-plot-line${pl.className ? ' ' + pl.className : ''}`);
      } else {
        lineEl = group.append('line')
          .attr('x1', 0).attr('x2', plotArea.width)
          .attr('y1', pos).attr('y2', pos)
          .attr('stroke', pl.color || '#999')
          .attr('stroke-width', pl.width || 1)
          .attr('stroke-dasharray', resolveDashArray(pl.dashStyle))
          .attr('class', `katucharts-plot-line${pl.className ? ' ' + pl.className : ''}`);
      }

      if (pl.zIndex !== undefined) {
        lineEl.style('z-index', pl.zIndex);
      }

      if (pl.events) {
        lineEl.style('pointer-events', 'stroke');
        if (pl.events.click) lineEl.on('click', (e: MouseEvent) => pl.events!.click!.call(pl, e));
        if (pl.events.mouseover) lineEl.on('mouseover', (e: MouseEvent) => pl.events!.mouseover!.call(pl, e));
        if (pl.events.mouseout) lineEl.on('mouseout', (e: MouseEvent) => pl.events!.mouseout!.call(pl, e));
        if (pl.events.mousemove) lineEl.on('mousemove', (e: MouseEvent) => pl.events!.mousemove!.call(pl, e));
        lineEl.style('cursor', 'pointer');
      }

      if (pl.label?.text) {
        const lbl = pl.label;
        const align = lbl.align || (vertical ? 'left' : 'right');
        const vAlign = lbl.verticalAlign || (vertical ? 'top' : 'middle');
        let lx: number, ly: number;

        if (vertical) {
          lx = pos + (lbl.x ?? 4);
          ly = vAlign === 'top' ? (lbl.y ?? 12) : vAlign === 'bottom' ? plotArea.height + (lbl.y ?? -4) : plotArea.height / 2 + (lbl.y ?? 0);
        } else {
          lx = align === 'left' ? (lbl.x ?? 4) : align === 'right' ? plotArea.width + (lbl.x ?? -4) : plotArea.width / 2 + (lbl.x ?? 0);
          ly = pos + (lbl.y ?? -6);
        }

        const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';

        group.append('text')
          .attr('x', lx).attr('y', ly)
          .attr('text-anchor', anchor)
          .attr('font-size', (lbl.style as any)?.fontSize || DEFAULT_CHART_TEXT_SIZE)
          .attr('fill', (lbl.style as any)?.color || this.autoText())
          .attr('transform', (lbl as any).rotation ? `rotate(${(lbl as any).rotation},${lx},${ly})` : '')
          .style('pointer-events', 'none')
          .attr('class', 'katucharts-plot-line-label')
          .text(lbl.text || '');
      }
    }
  }

  protected applyAxisBreaks(scale: any): void {
    if (!this.config.breaks?.length) return;

    const origScale = scale.copy();
    const domain = origScale.domain();
    const range = origScale.range();
    const totalDomain = Math.abs(domain[1] - domain[0]);
    let totalBreakSize = 0;
    for (const br of this.config.breaks) {
      const from = br.from ?? 0;
      const to = br.to ?? 0;
      totalBreakSize += Math.abs(to - from);
    }

    if (totalDomain > 0 && totalBreakSize > 0) {
      const compressionFactor = (totalDomain - totalBreakSize) / totalDomain;
      const newRange = [range[0], range[0] + (range[1] - range[0]) * compressionFactor];
      scale.range(newRange);
    }
  }

  protected renderTitle(
    group: Selection<SVGGElement, unknown, null, undefined>,
    plotArea: PlotArea
  ): void {
    if (!this.config.title?.text) return;

    const title = this.config.title;
    const offset = title.offset ?? 0;
    const margin = title.margin ?? 0;
    const rotation = title.rotation;

    const rendersHorizontally = this.config.isX ? !this.config._inverted : !!this.config._inverted;

    if (rendersHorizontally) {
      const labelsEnabled = this.config.labels?.enabled !== false;
      let yPos = (labelsEnabled ? 45 : 33) + margin + offset;

      if (labelsEnabled) {
        const ticks = group.selectAll('.tick text').nodes() as SVGTextElement[];
        if (ticks.length > 0) {
          try {
            const axisNode = group.node() as SVGGElement;
            const axisRect = axisNode.getBBox();
            yPos = Math.max(yPos, axisRect.height + 10 + margin + offset);
          } catch {}
        }
      }

      /**
       * An opposite horizontal axis sits at the plot top with its labels drawn
       * upward, so the title mirrors above the line too — below it would land
       * inside the plot.
       */
      if (this.config.opposite) yPos = -yPos;

      /**
       * Normally the horizontal title is centered on the plot. When the chart
       * asks for it (e.g. a heatmap whose color legend is centered on the whole
       * chart width), center the title on the chart instead so it lines up with
       * that legend rather than drifting over the plot offset.
       */
      const cfgAny = this.config as any;
      const titleX = cfgAny._centerTitleOnChart && cfgAny._chartWidth != null
        ? cfgAny._chartWidth / 2 - plotArea.x
        : plotArea.width / 2;

      const el = group.append('text')
        .attr('class', 'katucharts-axis-title')
        .attr('x', titleX)
        .attr('y', yPos)
        .attr('text-anchor', 'middle')
        .attr('font-size', title.style?.fontSize as string || DEFAULT_CHART_TEXT_SIZE)
        .attr('fill', title.style?.color as string || this.autoText())
        .text(title.text!);

      if (rotation !== undefined) {
        el.attr('transform', `rotate(${rotation}, ${titleX}, ${yPos})`);
      }
    } else {
      const labelsEnabled = this.config.labels?.enabled !== false;
      let x = (this.config.opposite ? TITLE_DISTANCE : -TITLE_DISTANCE) + offset;

      if (labelsEnabled) {
        try {
          const axisNode = group.node() as SVGGElement;
          const axisRect = axisNode.getBBox();
          if (this.config.opposite) {
            x = Math.max(x, axisRect.x + axisRect.width + 10 + margin + offset);
          } else {
            x = Math.min(x, axisRect.x - 10 - margin - offset);
          }
        } catch {}
      }

      /** Text a series draws between the axis and its title (study names of a forest plot). */
      const sideLabelWidth = (this.config as any)._sideLabelWidth ?? 0;
      if (sideLabelWidth > 0 && !this.config.opposite) {
        x = labelsEnabled ? x - sideLabelWidth : -(sideLabelWidth + 10 + margin) + offset;
      }

      const band = this.getPaneBand();
      const yPos = band.top + band.height / 2;
      const rot = rotation ?? (this.config.opposite ? 90 : -90);

      group.append('text')
        .attr('class', 'katucharts-axis-title')
        .attr('x', x)
        .attr('y', yPos)
        .attr('text-anchor', 'middle')
        .attr('transform', `rotate(${rot}, ${x}, ${yPos})`)
        .attr('font-size', title.style?.fontSize as string || DEFAULT_CHART_TEXT_SIZE)
        .attr('fill', title.style?.color as string || this.autoText())
        .text(title.text!);
    }
  }

  /**
   * Redraws the axis in place after a legend toggle or `update()`. Everything
   * this axis drew is replaced synchronously (a transition would re-set each
   * label to its full text on start, undoing the rotation and truncation).
   */
  animateAxis(
    group: Selection<SVGGElement, unknown, null, undefined>,
    plotArea: PlotArea,
    _duration: number
  ): void {
    /** Plot line labels may have been raised above the series, out of the axis group. */
    const parent = (group.node() as SVGGElement).parentNode as SVGGElement | null;
    const owned = `[data-axis="${this.ownerKey()}"]`;
    const raised = parent ? select(parent).selectChildren<SVGElement, unknown>(owned) : null;
    const hadRaised = !!raised && !raised.empty();
    raised?.remove();
    group.selectChildren(owned).remove();

    this.render(group, plotArea);

    if (hadRaised) {
      group.selectChildren<SVGElement, unknown>(`.katucharts-plot-line-label${owned}`)
        .each(function() { parent!.appendChild(this); });
    }
  }

  destroy(): void {}
}

export class LinearAxis extends BaseAxis implements AxisInstance {
  scale: ScaleLinear<number, number>;
  /** Domain before it is rounded to ticks, so rounding never compounds over redraws. */
  private baseDomain: [number, number] = [0, 1];
  /** Data range without padding, which `tickPositions` have to cover. */
  private dataRange: [number, number] = [0, 1];
  private fixedMin = false;
  private fixedMax = false;

  constructor(config: InternalAxisConfig, plotArea: PlotArea) {
    super(config, plotArea);
    this.scale = scaleLinear().range(this.getRange()).domain([0, 1]);
  }

  updateDomain(data: { min: number; max: number; extraMinPadding?: number; extraMaxPadding?: number; exact?: boolean; pointPadding?: number }): void {
    let { min, max } = data;
    const explicitMin = this.config.min !== undefined && this.config.min !== null;
    const explicitMax = this.config.max !== undefined && this.config.max !== null;
    if (explicitMin) min = this.config.min as number;
    if (explicitMax) max = this.config.max as number;
    if (this.config.softMin !== undefined && min > this.config.softMin) min = this.config.softMin;
    if (this.config.softMax !== undefined && max < this.config.softMax) max = this.config.softMax;

    if (this.config.floor !== undefined) min = Math.max(min, this.config.floor);
    if (this.config.ceiling !== undefined) max = Math.min(max, this.config.ceiling);

    const padding = data.exact ? 0 : this.config.maxPadding ?? (this.config.isX ? 0.01 : 0.05);
    const range = max - min || 1;
    const originalMin = min;
    const extraMin = range * (data.extraMinPadding ?? 0);
    const extraMax = range * (data.extraMaxPadding ?? 0);
    const pointPadding = data.pointPadding ?? 0;
    this.dataRange = [min - extraMin - pointPadding, max + extraMax + pointPadding];
    const minPadTotal = (data.exact ? 0 : this.config.minPadding ?? padding) + (data.extraMinPadding ?? 0);
    const maxPadTotal = padding + (data.extraMaxPadding ?? 0);
    if (!explicitMin) min -= range * minPadTotal + pointPadding;
    if (!explicitMax) max += range * maxPadTotal + pointPadding;
    const allowNegative = (data.extraMinPadding ?? 0) > 0 || pointPadding > 0;
    if (originalMin >= 0 && min < 0 && !allowNegative) min = 0;

    if (this.config.floor !== undefined) min = Math.max(min, this.config.floor);
    if (this.config.ceiling !== undefined) max = Math.min(max, this.config.ceiling);

    if (this.config.minRange !== undefined) {
      const currentRange = max - min;
      if (currentRange < this.config.minRange) {
        const mid = (min + max) / 2;
        min = mid - this.config.minRange / 2;
        max = mid + this.config.minRange / 2;
      }
    }
    if (this.config.maxRange !== undefined) {
      const currentRange = max - min;
      if (currentRange > this.config.maxRange) {
        max = min + this.config.maxRange;
      }
    }

    this.scale.domain([min, max]).range(this.getRange());
    this.fixedMin = explicitMin || !!data.exact;
    this.fixedMax = explicitMax || !!data.exact;

    const ownTicks = !!this.config.tickPositions || !!this.config.tickInterval;
    if (!ownTicks && !(this.fixedMin && this.fixedMax)) {
      const shouldNice = this.config.startOnTick || this.config.endOnTick
        || (!this.config.isX && this.config.startOnTick !== false && this.config.endOnTick !== false);
      if (shouldNice) {
        this.scale.nice();
        const [niceMin, niceMax] = this.scale.domain();
        this.scale.domain([this.fixedMin ? min : niceMin, this.fixedMax ? max : niceMax]);
      }
    }
    this.baseDomain = this.scale.domain() as [number, number];
  }

  applyUserExtremes(min: number, max: number): void {
    super.applyUserExtremes(min, max);
    this.baseDomain = this.scale.domain() as [number, number];
  }

  prepareTicks(plotArea: PlotArea): void {
    super.prepareTicks(plotArea);
    this.applyAxisBreaks(this.scale);
  }

  protected computeTicks(): number[] {
    const { tickPositions, tickInterval, tickAmount, isX } = this.config;
    let [min, max] = this.baseDomain;
    const freeMin = !this.fixedMin && this.userMin == null;
    const freeMax = !this.fixedMax && this.userMax == null;
    const commit = () => { this.scale.domain([min, max]); };

    if (tickPositions?.length) {
      const first = arrayMin(tickPositions);
      const last = arrayMax(tickPositions);
      if (freeMin && first <= this.dataRange[0]) min = first;
      if (freeMax && last >= this.dataRange[1]) max = last;
      commit();
      return tickPositions.filter(t => t >= min && t <= max);
    }

    const [r0, r1] = this.getRange();
    const allowDecimals = this.config.allowDecimals !== false;
    const count = idealTickCount(Math.abs(r1 - r0), this.config.tickPixelInterval ?? 72);

    if (tickAmount && !tickInterval) {
      commit();
      return this.scale.ticks(tickAmount);
    }
    if (!(max > min)) {
      commit();
      return [min];
    }

    const interval = tickInterval && tickInterval > 0 ? tickInterval : niceInterval(max - min, count, allowDecimals);
    const startOnTick = isX ? !!this.config.startOnTick : this.config.startOnTick !== false;
    const endOnTick = isX ? !!this.config.endOnTick : this.config.endOnTick !== false;
    const { floor, ceiling } = this.config;
    if (freeMin && startOnTick) {
      const tick = Math.floor(min / interval + 1e-9) * interval;
      min = Math.min(min, parseFloat((floor !== undefined ? Math.max(tick, floor) : tick).toPrecision(15)));
    }
    if (freeMax && endOnTick) {
      const tick = Math.ceil(max / interval - 1e-9) * interval;
      max = Math.max(max, parseFloat((ceiling !== undefined ? Math.min(tick, ceiling) : tick).toPrecision(15)));
    }
    commit();

    const ticks = multiplesOf(interval, min, max);
    /** Zoomed in below `tickInterval` no multiple may be visible. */
    return ticks.length > 0 ? ticks : niceTicks(min, max, count, allowDecimals);
  }

  getPixelForValue(value: number): number {
    return this.scale(value);
  }

  getValueForPixel(pixel: number): number {
    return this.scale.invert(pixel);
  }

  /**
   * SI suffixes (k, M, G, T) are applied only when the tick interval is >= 1000.
   * Below that, plain numbers (with thousands separators) are used, so a small
   * step over large values — e.g. yearly periods like 2023.2 — reads as "2023.2"
   * rather than "2.023k". A single tick has no interval, so the scale's own
   * ticks tell the spacing.
   */
  protected defaultTickLabel(tick: number): string {
    return formatLinearTick(tick, this.ticks.length >= 2 ? this.ticks : this.scale.ticks(10));
  }
}

export class LogarithmicAxis extends BaseAxis implements AxisInstance {
  scale: ScaleLogarithmic<number, number>;

  constructor(config: InternalAxisConfig, plotArea: PlotArea) {
    super(config, plotArea);
    this.scale = scaleLog().range(this.getRange()).domain([1, 10]);
  }

  updateDomain(data: { min: number; max: number }): void {
    let { min, max } = data;
    if (this.config.max !== undefined && this.config.max !== null) {
      max = this.config.max;
    }
    /** Zero and negative values have no logarithm; positive ones are kept however small. */
    const floor = max > 0 ? Math.min(0.001, max / 1000) : 0.001;
    if (this.config.min !== undefined && this.config.min !== null) {
      if (this.config.min <= 0) {
        console.warn(`LogarithmicAxis: explicit min ${this.config.min} is not positive and will be clamped to ${floor}`);
      }
      min = this.config.min;
    }
    if (!(min > 0)) min = floor;
    const { tickPositions } = this.config;
    if (tickPositions?.length) {
      const first = arrayMin(tickPositions);
      if (first > 0 && (this.config.min ?? null) === null) min = Math.min(min, first);
      if ((this.config.max ?? null) === null) max = Math.max(max, arrayMax(tickPositions));
    }

    const logMin = Math.log10(Math.max(min, LOG_FLOOR));
    const logMax = Math.log10(Math.max(max, LOG_FLOOR));
    const logRange = Math.abs(logMax - logMin) || 1;
    const pad = this.config.isX
      ? (this.config.minPadding ?? 0.01)
      : (this.config.minPadding ?? 0.05);

    if (this.config.min === undefined || this.config.min === null) {
      min = Math.pow(10, logMin - logRange * pad);
    }
    if (this.config.max === undefined || this.config.max === null) {
      max = Math.pow(10, logMax + logRange * pad);
    }

    if (this.config.startOnTick) {
      min = Math.pow(10, Math.floor(Math.log10(Math.max(min, LOG_FLOOR))));
    }
    if (this.config.endOnTick) {
      max = Math.pow(10, Math.ceil(Math.log10(Math.max(max, LOG_FLOOR))));
    }

    this.scale.domain([min, max]).range(this.getRange());
  }

  /**
   * Generates tick values at powers of 10 for logarithmic axes.
   * tickInterval refers to the exponent interval (1 = every decade, 2 = every other decade).
   * When no tickInterval is set, the axis uses tickPixelInterval to auto-compute the step.
   */
  protected computeTicks(): number[] {
    const domain = this.scale.domain();
    const lo = Math.log10(Math.max(domain[0], LOG_FLOOR));
    const hi = Math.log10(Math.max(domain[1], LOG_FLOOR));

    if (this.config.tickPositions?.length) {
      return this.config.tickPositions.filter(t => t >= domain[0] * 0.999 && t <= domain[1] * 1.001);
    }

    let expStep: number;
    if (this.config.tickInterval) {
      expStep = this.config.tickInterval;
    } else {
      expStep = 1;
      const totalDecades = Math.abs(hi - lo);
      if (totalDecades > 12) {
        const [r0, r1] = this.getRange();
        const axisLength = Math.abs(r1 - r0);
        const minTickSpacing = 20;
        const maxTicks = Math.max(2, Math.floor(axisLength / minTickSpacing));
        expStep = Math.max(1, Math.ceil(totalDecades / maxTicks));
      }
    }

    const startExp = Math.floor(lo);
    const endExp = Math.ceil(hi);
    const ticks: number[] = [];

    for (const exp of multiplesOf(expStep, startExp, endExp)) {
      const val = parseFloat(Math.pow(10, exp).toPrecision(12));
      if (val >= domain[0] * 0.999 && val <= domain[1] * 1.001) {
        ticks.push(val);
      }
    }

    /**
     * A range narrower than about a decade (typically after zooming in) has
     * at most one power of ten, so fall back to the 1–9 multiples d3 generates,
     * thinned to about five labels.
     */
    if (ticks.length < 2) {
      const multiples = this.scale.ticks();
      if (multiples.length >= 2) {
        const stride = Math.max(1, Math.ceil(multiples.length / 5));
        return multiples.filter((_, i) => i % stride === 0);
      }
    }

    if (ticks.length === 0) {
      ticks.push(domain[0], domain[1]);
    } else if (ticks.length === 1) {
      if (ticks[0] > domain[0] * 1.5) ticks.unshift(domain[0]);
      if (ticks[0] < domain[1] / 1.5) ticks.push(domain[1]);
    }

    return ticks;
  }

  protected plotPixel(value: number): number {
    return this.scale(value > 0 ? value : this.scale.domain()[0] / 1e6);
  }

  getPixelForValue(value: number): number {
    const domainFloor = this.scale.domain()[0];
    return this.scale(Math.max(value, domainFloor));
  }

  getValueForPixel(pixel: number): number {
    return this.scale.invert(pixel);
  }

  applyUserExtremes(min: number, max: number): void {
    super.applyUserExtremes(Math.max(min, LOG_FLOOR), Math.max(max, LOG_FLOOR));
  }
}

export class DateTimeAxis extends BaseAxis implements AxisInstance {
  scale: ScaleTime<number, number>;
  private readonly isUTC = getUseUTC();

  constructor(config: InternalAxisConfig, plotArea: PlotArea) {
    super(config, plotArea);
    const makeScale = this.isUTC ? scaleUtc : scaleTime;
    this.scale = makeScale().range(this.getRange()).domain([new Date(), new Date()]) as any;
  }

  updateDomain(data: { min: number; max: number; pointPadding?: number }): void {
    const { tickPositions } = this.config;
    const positions = tickPositions?.length ? tickPositions.map(Number) : [];
    const pointPadding = data.pointPadding ?? 0;
    const min = this.config.min ?? Math.min(data.min - pointPadding, arrayMin(positions, Infinity));
    const max = this.config.max ?? Math.max(data.max + pointPadding, arrayMax(positions, -Infinity));
    (this.scale as any).domain([new Date(min), new Date(max)]).range(this.getRange());
  }

  applyUserExtremes(min: number, max: number): void {
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    (this.scale as any).domain([new Date(lo), new Date(hi === lo ? lo + 1 : hi)]).range(this.getRange());
  }

  protected computeTicks(): Date[] {
    const { tickPositions, tickInterval, tickAmount } = this.config;
    const [min, max] = this.scale.domain().map(Number);
    if (tickPositions?.length) {
      return tickPositions.map(t => new Date(t)).filter(t => +t >= min && +t <= max);
    }
    if (tickInterval && tickInterval > 0) {
      const ticks = timeTicksByInterval(min, max, tickInterval, this.isUTC);
      if (ticks.length > 0) return ticks;
    }
    return tickAmount ? this.scale.ticks(tickAmount) : this.scale.ticks();
  }

  protected defaultTickLabel(tick: Date): string {
    const fmts = this.config.dateTimeLabelFormats;
    if (!fmts) return this.scale.tickFormat()(tick);
    return (this.isUTC ? utcFormat : timeFormat)(this.pickDateFormat(tick, fmts))(tick);
  }

  private pickDateFormat(date: Date, fmts: Record<string, string>): string {
    const utc = this.isUTC;
    const ms = utc ? date.getUTCMilliseconds() : date.getMilliseconds();
    const sec = utc ? date.getUTCSeconds() : date.getSeconds();
    const min = utc ? date.getUTCMinutes() : date.getMinutes();
    const hr = utc ? date.getUTCHours() : date.getHours();
    const dom = utc ? date.getUTCDate() : date.getDate();
    const mon = utc ? date.getUTCMonth() : date.getMonth();
    if (ms !== 0 && fmts.millisecond) return fmts.millisecond;
    if (sec !== 0 && fmts.second) return fmts.second;
    if (min !== 0 && fmts.minute) return fmts.minute;
    if (hr !== 0 && fmts.hour) return fmts.hour;
    if (dom !== 1 && fmts.day) return fmts.day;
    if (mon !== 0 && fmts.month) return fmts.month;
    if (fmts.year) return fmts.year;
    return fmts.day || '%b %d';
  }

  getPixelForValue(value: number): number {
    return (this.scale as any)(new Date(value));
  }

  getValueForPixel(pixel: number): number {
    return (this.scale as any).invert(pixel).getTime();
  }
}

export class CategoryAxis extends BaseAxis implements AxisInstance {
  scale: ScaleBand<number>;
  /**
   * Display names per category. The band scale is keyed by INDEX (not by name)
   * so repeated category names — common when the same item recurs across groups
   * (e.g. a discipline listed in several blocks) — each get their own band.
   * Keying by name would let the band scale collapse duplicates onto one slot,
   * orphaning every point past the last unique name onto the first band.
   */
  private labels: string[] = [];

  constructor(config: InternalAxisConfig, plotArea: PlotArea) {
    super(config, plotArea);
    /**
     * Each category occupies its full step (no inner/outer gap baked into the
     * scale). Column/bar series carve their own gaps from this full band via
     * groupPadding/pointPadding, so any padding here would stack on top of those
     * and shrink the bars below the conventional ~48%-of-step width. Keeping the
     * band equal to the step also lets a single category sit half a step from
     * each plot edge, matching the standard category-axis extents.
     */
    this.scale = scaleBand<number>()
      .range(this.getRange() as [number, number])
      .paddingInner(0)
      .paddingOuter(0);

    if (config.categories) {
      this.setCategories(config.categories);
    }
  }

  /** Sets the display names and keys the band scale by their indices. */
  private setCategories(categories: string[]): void {
    this.labels = categories;
    this.scale.domain(categories.map((_, i) => i));
  }

  updateDomain(data: string[] | { min: number; max: number }): void {
    if (Array.isArray(data)) {
      this.setCategories(data);
      this.scale.range(this.getRange() as [number, number]);
    }
  }

  getCategoryName(index: number): string | undefined {
    return this.labels[index];
  }

  /**
   * Visible category window as whole indices. Extremes on a category axis are
   * category indices, as in Highcharts; with none set the window is every
   * category.
   */
  private visibleWindow(): [number, number] {
    const last = Math.max(this.labels.length - 1, 0);
    const clamp = (v: number) => Math.min(Math.max(v, 0), last);
    const lo = clamp(Math.round(this.userMin ?? 0));
    const hi = Math.max(lo, clamp(Math.round(this.userMax ?? last)));
    return [lo, hi];
  }

  private visibleIndices(): number[] {
    const [lo, hi] = this.visibleWindow();
    const out: number[] = [];
    for (let i = lo; i <= hi; i++) out.push(i);
    return out;
  }

  /**
   * A zoomed category axis keeps every category in the band scale but
   * stretches the range so only the visible window spans the plot; points
   * outside it land off-plot and are clipped by the plot clip path.
   */
  protected getRange(): [number, number] {
    const base = super.getRange();
    const n = this.labels?.length ?? 0;
    if (!this.hasUserExtremes() || n === 0) return base;
    const [lo, hi] = this.visibleWindow();
    const step = (base[1] - base[0]) / (hi - lo + 1);
    const start = base[0] - lo * step;
    return [start, start + n * step];
  }

  applyUserExtremes(_min: number, _max: number): void {
    this.scale.range(this.getRange() as [number, number]);
  }

  getExtremes(): AxisExtremes {
    const [lo, hi] = this.visibleWindow();
    return {
      min: lo, max: hi, dataMin: this.dataMin, dataMax: this.dataMax,
      userMin: this.userMin, userMax: this.userMax,
    };
  }

  /** Fractional category index at a pixel: whole numbers are band centres. */
  toValue(pixel: number): number {
    const r = this.scale.range();
    const n = this.labels.length;
    if (!n || r[1] === r[0]) return 0;
    return ((pixel - r[0]) / (r[1] - r[0])) * n - 0.5;
  }

  protected computeTicks(): number[] {
    const { tickPositions, tickInterval } = this.config;
    const visible = this.visibleIndices();
    if (this.labels.length === 0) return [];
    if (tickPositions?.length) {
      const wanted = new Set(tickPositions);
      return visible.filter(i => wanted.has(i));
    }
    const every = Math.max(1, Math.round(tickInterval ?? 1));
    return every > 1 ? visible.filter(i => i % every === 0) : visible;
  }

  protected hasCategoryLabels(): boolean {
    return true;
  }

  protected tickValue(tick: number): any {
    return this.labels[tick] ?? tick;
  }

  protected defaultTickLabel(tick: number): string {
    return this.labels[tick] ?? '';
  }

  protected applyAxisStyles(
    axisGroup: Selection<SVGGElement, unknown, null, undefined>,
    plotArea: PlotArea
  ): void {
    super.applyAxisStyles(axisGroup, plotArea);
    this.applyAutoStepIfNeeded(axisGroup);
  }

  private applyAutoStepIfNeeded(axisGroup: Selection<SVGGElement, unknown, null, undefined>): void {
    if (this.config.labels?.enabled === false) return;
    const bandwidth = this.scale.bandwidth();
    if (bandwidth <= 0) return;
    const configFontSize = parseFontSizePx(this.config.labels?.style?.fontSize as string || DEFAULT_CHART_TEXT_SIZE);

    /**
     * Category labels stacked down the side (the category axis of a bar chart, or
     * a left/right category y-axis) read top-to-bottom, so each needs roughly a
     * line-height of vertical room. When many categories pack the band tighter
     * than that, show every Nth label at full size — the conventional response to
     * crowded category labels — rather than letting them pile into an unreadable
     * overlap or shrinking them to illegible sizes.
     */
    const verticalLabels = this.config.isX ? !!this.config._inverted : !this.config._inverted;
    if (verticalLabels) {
      const lineHeight = configFontSize * 1.15;
      if (bandwidth < lineHeight) {
        const stride = Math.ceil(lineHeight / bandwidth);
        axisGroup.selectAll<SVGTextElement, unknown>('.tick text').each(function (_d, i) {
          (this.style as any).display = i % stride === 0 ? '' : 'none';
        });
      }
      return;
    }

    if (configFontSize <= bandwidth) return;
    const minFontPx = 5;
    const sizePx = Math.min(configFontSize, Math.max(minFontPx, Math.round(bandwidth * 1.1)));
    axisGroup.selectAll('.tick text').style('font-size', `${sizePx}px`);
  }

  getPixelForValue(value: any): number {
    const bw = this.scale.bandwidth();
    if (typeof value === 'number') {
      const [r0, r1] = this.scale.range();
      return r0 + ((value + 0.5) / Math.max(this.labels.length, 1)) * (r1 - r0);
    }
    /** A category name resolves to its first matching slot. */
    const idx = this.labels.indexOf(String(value));
    return (this.scale(idx >= 0 ? idx : 0) ?? 0) + bw / 2;
  }

  getBandwidth(): number {
    return this.scale.bandwidth();
  }

  getValueForPixel(pixel: number): string {
    const index = Math.round(this.toValue(pixel));
    return this.labels[Math.min(Math.max(index, 0), this.labels.length - 1)];
  }
}
