import type { TooltipOptions, PointOptions, PlotArea } from '../types/options';
import { EventBus } from '../core/EventBus';
import { templateFormat, dateFormat, sanitizeColor } from '../utils/format';
import { createDiv, removeElement } from '../utils/dom';
import { throttle } from '../utils/throttle';
import { correctFloat } from '../utils/math';
import { defaultOptions } from '../options/defaults';
import { DEFAULT_POINT_FORMAT, defaultRow, withoutSeriesName } from './tooltipValue';

export interface TooltipPointData {
  point: PointOptions;
  series: { name?: string; color?: string; config?: any };
  plotX: number;
  plotY: number;
}

/** Point formats that chart types such as pie and candlestick bring themselves, as opposed to one the page set. */
const TYPE_POINT_FORMATS = new Set(
  Object.values(defaultOptions.plotOptions ?? {}).map(options => (options as any)?.tooltip?.pointFormat).filter(Boolean),
);

/** Gap kept between the tooltip and the edge of the area it stays in. */
const EDGE_GAP = 5;

/** A color safe to print in a `style` attribute; a gradient is represented by its first stop. */
function safeColor(color: unknown, fallback: string): string {
  const stops = (color as { stops?: unknown[][] } | null)?.stops;
  return sanitizeColor(Array.isArray(stops) ? stops[0]?.[1] : color ?? fallback, fallback);
}

export class Tooltip {
  private config: TooltipOptions;
  private container: HTMLElement;
  private plotArea: PlotArea;
  private element: HTMLDivElement | null = null;
  private splitElements: HTMLDivElement[] = [];
  private hideTimeout: ReturnType<typeof setTimeout> | null = null;
  private categories: string[] | null = null;
  private isDatetime = false;
  private sharedPoints: TooltipPointData[] = [];
  private sharedProvider: ((x: number | string) => TooltipPointData[]) | null = null;

  private static readonly DEFAULT_DATE_FORMAT = '%A, %b %e, %Y';
  private lastMouseEvent: MouseEvent | null = null;
  private boundHandlers: { el: EventTarget; type: string; fn: EventListener; capture?: boolean }[] = [];
  /** The chart's own container; `container` is the page body when `outside` is set. */
  private chartContainer: HTMLElement;
  private shownData: TooltipPointData | null = null;

  constructor(config: TooltipOptions, container: HTMLElement, plotArea: PlotArea, events: EventBus) {
    this.config = config;
    this.chartContainer = container;
    this.container = config.outside ? document.body : container;
    this.plotArea = plotArea;

    if (config.enabled === false) return;

    events.on('point:mouseover', (data: any) => this.show(data));
    /** A redraw moved or changed the point the tooltip is showing. */
    events.on('point:moved', (data: any) => {
      if (this.shownData && !this.hideTimeout && this.shownData.series.config?.index === data.series.config.index) this.show(data);
    });
    events.on('point:mouseout', (data: any) => {
      if (this.config.shared && data?.series) {
        const name = data.series?.config?.name ?? data.series?.name ?? '';
        this.sharedPoints = this.sharedPoints.filter(p => p.series.name !== name);
      }
      this.scheduleHide();
    });

    if (config.followPointer) {
      const handler = throttle((e: MouseEvent) => {
        this.lastMouseEvent = e;
        if (this.element && this.element.style.display !== 'none') {
          this.positionAtMouse(e);
        }
      }, 16);
      container.addEventListener('mousemove', handler as EventListener);
      this.boundHandlers.push({ el: container, type: 'mousemove', fn: handler as EventListener });
    }

    if (config.stickOnContact) {
      const handler = throttle((e: MouseEvent) => {
        if (this.element && this.element.style.display !== 'none') {
          const rect = this.element.getBoundingClientRect();
          const inside = e.clientX >= rect.left && e.clientX <= rect.right &&
                         e.clientY >= rect.top && e.clientY <= rect.bottom;
          if (inside && this.hideTimeout) {
            clearTimeout(this.hideTimeout);
            this.hideTimeout = null;
          }
        }
      }, 16);
      container.addEventListener('mousemove', handler as EventListener);
      this.boundHandlers.push({ el: container, type: 'mousemove', fn: handler as EventListener });
    }

    if (config.followTouchMove !== false) {
      const handler = throttle((e: TouchEvent) => {
        if (this.element && this.element.style.display !== 'none' && e.touches.length === 1) {
          this.positionAtMouse(e.touches[0]);
        }
      }, 16);
      container.addEventListener('touchmove', handler as EventListener, { passive: true });
      this.boundHandlers.push({ el: container, type: 'touchmove', fn: handler as EventListener });
    }

    if (config.outside) {
      /** A tooltip outside the chart is fixed to the viewport, so it has to follow the page as it scrolls. */
      const handler: EventListener = () => {
        if (!this.shownData) return;
        if (this.config.followPointer || this.config.split) this.hide();
        else this.position(this.shownData);
      };
      window.addEventListener('scroll', handler, { passive: true, capture: true });
      this.boundHandlers.push({ el: window, type: 'scroll', fn: handler, capture: true });
    }
  }

  show(rawData: any): void {
    if (this.config.enabled === false) return;
    if (this.hideTimeout) {
      clearTimeout(this.hideTimeout);
      this.hideTimeout = null;
    }

    const pointWithIndex = rawData.index !== undefined
      ? { ...rawData.point, index: rawData.index }
      : rawData.point;

    const data: TooltipPointData = {
      point: pointWithIndex,
      plotX: rawData.plotX,
      plotY: rawData.plotY,
      series: {
        name: rawData.series?.config?.name ?? rawData.series?.name ?? '',
        color: rawData.series?.getColor?.() ?? rawData.series?.color ?? '#333',
        config: rawData.series?.config,
      },
    };

    if (this.config.shared) {
      const currentX = data.point.x ?? data.plotX;
      if (this.sharedProvider) {
        /**
         * Resolve every series' point at the hovered x, so one hover shows the
         * whole column (not only the series physically under the cursor).
         */
        const resolved = this.sharedProvider(currentX);
        this.sharedPoints = resolved.length > 0 ? resolved : [data];
      } else {
        const staleX = this.sharedPoints.length > 0 &&
          (this.sharedPoints[0].point.x ?? this.sharedPoints[0].plotX) !== currentX;
        if (staleX) {
          this.sharedPoints = [];
        }
        const existingIdx = this.sharedPoints.findIndex(
          p => p.series.name === data.series.name
        );
        if (existingIdx >= 0) {
          this.sharedPoints[existingIdx] = data;
        } else {
          this.sharedPoints.push(data);
        }
      }
    }

    this.shownData = data;

    if (this.config.split) {
      this.showSplit(data);
      return;
    }

    const content = this.config.shared && this.sharedPoints.length > 0
      ? this.formatSharedContent(this.sharedPoints)
      : this.formatContent(data);
    /** `return false` from a formatter means no tooltip for this point. */
    if (!content) {
      this.hideElement();
      return;
    }

    if (!this.element) {
      this.element = this.createElement();
    }

    if (this.config.stickOnContact) {
      this.element.style.pointerEvents = 'auto';
    }

    if (this.config.borderColor === undefined) {
      const autoColor = data.point.color || data.series.color || '#333';
      this.element.style.borderColor = autoColor;
    }

    this.element.innerHTML = content;
    this.prepareForMeasuring(this.element);

    if (this.config.followPointer && this.lastMouseEvent) {
      this.positionAtMouse(this.lastMouseEvent);
    } else {
      this.position(data);
    }

    this.element.style.visibility = '';

    if (this.config.animation !== false) {
      this.element.style.opacity = '1';
    } else {
      this.element.style.transition = 'none';
      this.element.style.opacity = '1';
    }
  }

  hide(): void {
    this.hideElement();
    this.hideSplitElements();
    this.sharedPoints = [];
    this.shownData = null;
  }

  private hideElement(): void {
    if (!this.element) return;
    this.element.style.opacity = '0';
    this.element.style.display = 'none';
  }

  /**
   * Lays the element out unseen at its natural size, wrapped only when it is
   * wider than the area it has to stay in. A hidden element measures 0.
   */
  private prepareForMeasuring(el: HTMLDivElement): void {
    Object.assign(el.style, {
      display: 'block', visibility: 'hidden', left: '0px', top: '0px', whiteSpace: 'nowrap', maxWidth: '',
    });
    const available = this.getBounds().width - 2 * EDGE_GAP;
    if (available > 0 && el.offsetWidth > available) {
      Object.assign(el.style, { boxSizing: 'border-box', whiteSpace: 'normal', maxWidth: `${available}px` });
    }
  }

  private scheduleHide(): void {
    const delay = this.config.hideDelay ?? 500;
    this.hideTimeout = setTimeout(() => this.hide(), delay);
  }

  private showSplit(data: TooltipPointData): void {
    this.hideSplitElements();

    const content = this.formatContent(data);
    if (!content) return;

    const el = this.createSplitElement(data.series.color || '#333');
    el.innerHTML = content;

    this.prepareForMeasuring(el);
    const { x, y } = this.toContainer(data.plotX, data.plotY);
    this.place(el, x, y, 0);
    el.style.visibility = '';
    el.style.opacity = '1';

    this.splitElements.push(el);
  }

  private hideSplitElements(): void {
    for (const el of this.splitElements) {
      removeElement(el);
    }
    this.splitElements = [];
  }

  private createSplitElement(borderColor: string): HTMLDivElement {
    const el = createDiv('katucharts-tooltip-split', this.container);
    const bgColor = this.config.backgroundColor || 'rgba(247,247,247,0.85)';
    const borderRadius = this.config.borderRadius ?? 3;
    const padding = this.config.padding ?? 8;

    Object.assign(el.style, {
      position: this.config.outside ? 'fixed' : 'absolute',
      pointerEvents: 'none',
      zIndex: String(this.config.zIndex ?? 10),
      backgroundColor: bgColor,
      border: `${this.config.borderWidth ?? 1}px solid ${borderColor}`,
      borderRadius: `${borderRadius}px`,
      padding: `${padding}px`,
      fontSize: this.config.style?.fontSize || '12px',
      color: this.config.style?.color || '#333333',
      boxShadow: this.config.shadow !== false ? '2px 2px 6px rgba(0,0,0,0.15)' : 'none',
      transition: this.config.animation !== false ? 'opacity 0.15s' : 'none',
      whiteSpace: 'nowrap',
      display: 'none',
    });

    return el;
  }

  private createElement(): HTMLDivElement {
    const el = createDiv(
      `katucharts-tooltip${this.config.className ? ' ' + this.config.className : ''}`,
      this.container
    );
    const bgColor = this.config.backgroundColor || 'rgba(247,247,247,0.85)';
    const borderRadius = this.config.borderRadius ?? 3;
    const padding = this.config.padding ?? 8;
    const shape = this.config.shape || 'callout';

    let borderRadiusCss = `${borderRadius}px`;
    if (shape === 'circle') {
      borderRadiusCss = '50%';
    }

    Object.assign(el.style, {
      position: this.config.outside ? 'fixed' : 'absolute',
      pointerEvents: this.config.stickOnContact ? 'auto' : 'none',
      zIndex: String(this.config.zIndex ?? 10),
      backgroundColor: bgColor,
      border: `${this.config.borderWidth ?? 1}px solid ${this.config.borderColor || '#ccc'}`,
      borderRadius: borderRadiusCss,
      padding: `${padding}px`,
      fontSize: this.config.style?.fontSize || '12px',
      color: this.config.style?.color || '#333333',
      boxShadow: this.config.shadow !== false ? '2px 2px 6px rgba(0,0,0,0.15)' : 'none',
      transition: this.config.animation !== false ? 'opacity 0.15s' : 'none',
      whiteSpace: 'nowrap',
      display: 'none',
    });

    return el;
  }

  private formatValue(val: number | null | undefined): string {
    if (val === null || val === undefined) return '';
    let str: string;
    if (this.config.valueDecimals !== undefined) {
      str = val.toFixed(this.config.valueDecimals);
    } else {
      str = String(typeof val === 'number' ? correctFloat(val) : val);
    }
    const prefix = this.config.valuePrefix || '';
    const suffix = this.config.valueSuffix || '';
    return `${prefix}${str}${suffix}`;
  }

  private resolveKey(data: TooltipPointData): string | number {
    let key: string | number = data.point.name ?? data.point.x ?? '';
    if (this.categories && typeof data.point.x === 'number' && this.categories[data.point.x]) {
      key = this.categories[data.point.x];
    }
    return key;
  }

  private getPointCategory(point: PointOptions): string | number | undefined {
    if ((point as any).category !== undefined) return (point as any).category;
    if (this.categories && typeof point.x === 'number' && this.categories[point.x] !== undefined) {
      return this.categories[point.x];
    }
    return point.name;
  }

  private buildFormatterPoint(data: TooltipPointData, overrides: Record<string, unknown> = {}): any {
    const key = this.resolveKey(data);
    const category = this.getPointCategory(data.point);
    return {
      ...data.point,
      key,
      category,
      ...overrides,
      color: data.point.color || data.series.color || '#333',
      series: {
        name: data.series.name || '',
        color: data.series.color || '#333',
      },
    };
  }

  /**
   * Values for `{...}` placeholders. Colors may come from untrusted data and end
   * up inside `style` attributes, so anything but a plain color is replaced.
   */
  private buildTemplateContext(data: TooltipPointData, overrides: Record<string, unknown> = {}): Record<string, any> {
    const point = this.buildFormatterPoint(data, overrides);
    const seriesColor = safeColor(data.series.color, '#333');
    return {
      point: {
        ...point,
        color: safeColor(point.color, seriesColor),
        series: { ...point.series, color: seriesColor },
      },
      series: { ...data.series, name: data.series.name || '', color: seriesColor },
    };
  }

  private buildFormatterContext(
    data: TooltipPointData,
    extras: Record<string, unknown> = {}
  ): {
    point: any;
    series: any;
    x: any;
    y: any;
    percentage?: number;
    total?: number;
    key?: any;
    color?: string;
    points?: any[];
  } {
    const key = this.resolveKey(data);
    return {
      point: this.buildFormatterPoint(data),
      series: data.series,
      x: data.point.x,
      y: data.point.y,
      percentage: (data.point as any).percentage,
      total: (data.point as any).total,
      key,
      color: data.point.color || data.series.color,
      ...extras,
    };
  }

  /** The point's y with the decimals, prefix and suffix of its series, or else of the chart. */
  private formatPointValue(data: TooltipPointData): string {
    const seriesTooltip = data.series.config?.tooltip as TooltipOptions | undefined;
    return this.formatValueWith(
      data.point.y,
      seriesTooltip?.valueDecimals ?? this.config.valueDecimals,
      seriesTooltip?.valuePrefix ?? this.config.valuePrefix,
      seriesTooltip?.valueSuffix ?? this.config.valueSuffix,
    );
  }

  /** Row of a point under the `pointFormat` of its series, which may be the default of the chart type. */
  private seriesRow(format: string, data: TooltipPointData, context: Record<string, any>): string {
    const isDefault = TYPE_POINT_FORMATS.has(format);
    return this.fillTemplate(isDefault && !data.series.name ? withoutSeriesName(format) : format, context);
  }

  /** Row of a point under the chart's own `pointFormat`, or the default one of its type. */
  private pointRow(data: TooltipPointData, context: Record<string, any>): string {
    const format = this.config.pointFormat ?? '';
    if (format !== DEFAULT_POINT_FORMAT) return this.fillTemplate(format, context);
    const own = data.series.config?.tooltip as TooltipOptions | undefined;
    const { template, ...values } = defaultRow(data.series.config?._internalType, data.point, value => this.formatValueWith(
      value,
      own?.valueDecimals ?? this.config.valueDecimals,
      own?.valuePrefix ?? this.config.valuePrefix,
      own?.valueSuffix ?? this.config.valueSuffix,
    ));
    const row = data.series.name ? template : withoutSeriesName(template);
    return this.fillTemplate(row, { ...context, point: { ...context.point, ...values } });
  }

  /** `{point.y}` prints the decorated value; `{point.y:.1f}` formats the number itself. */
  private fillTemplate(template: string, context: Record<string, any>): string {
    return templateFormat(template.replace(/\{point\.y\}/g, '{point.formattedY}'), context, true);
  }

  private formatContent(data: TooltipPointData): string {
    const seriesTooltip = data.series.config?.tooltip as TooltipOptions | undefined;

    if (data.point.y === null || data.point.y === undefined) {
      const nullFmt = seriesTooltip?.nullFormatter ?? this.config.nullFormatter;
      const nullFmtStr = seriesTooltip?.nullFormat ?? this.config.nullFormat;
      if (nullFmt) {
        return nullFmt.call({
          point: data.point,
          series: data.series,
        });
      }
      if (nullFmtStr) {
        return nullFmtStr;
      }
    }

    if (this.config.formatter) {
      const result = this.config.formatter.call(this.buildFormatterContext(data));
      if (result === false) return '';
      return result;
    }

    const key = this.resolveKey(data);
    const pointName = data.point.name
      ?? (this.categories && typeof data.point.x === 'number' ? this.categories[data.point.x] : undefined)
      ?? key;

    const formattedY = this.formatPointValue(data);

    let formattedX: string | number = key;
    const xDateFmt = seriesTooltip?.xDateFormat ?? this.config.xDateFormat
      ?? (this.isDatetime ? Tooltip.DEFAULT_DATE_FORMAT : undefined);
    if (xDateFmt && typeof data.point.x === 'number' && data.point.name === undefined) {
      formattedX = dateFormat(xDateFmt, data.point.x);
    }

    const context = this.buildTemplateContext(data, {
      name: pointName,
      key: formattedX,
      formattedY,
    });

    const pointFormatter = seriesTooltip?.pointFormatter ?? this.config.pointFormatter;
    if (pointFormatter) {
      const pointBody = pointFormatter.call(this.buildFormatterContext(data));
      const headerFmt = seriesTooltip?.headerFormat ?? this.config.headerFormat ?? '';
      const footerFmt = seriesTooltip?.footerFormat ?? this.config.footerFormat ?? '';
      return this.fillTemplate(headerFmt, context) + pointBody + this.fillTemplate(footerFmt, context);
    }

    if (this.config.format) {
      return this.fillTemplate(this.config.format, context);
    }

    const headerFmt = seriesTooltip?.headerFormat ?? this.config.headerFormat ?? '';
    const footerFmt = seriesTooltip?.footerFormat ?? this.config.footerFormat ?? '';

    const header = this.fillTemplate(headerFmt, context);
    const body = seriesTooltip?.pointFormat
      ? this.seriesRow(seriesTooltip.pointFormat, data, context)
      : this.pointRow(data, context);
    const footer = this.fillTemplate(footerFmt, context);

    let totalLine = '';
    const hasCustomPointFmt = !!(seriesTooltip?.pointFormat ?? this.config.pointFormat);
    if ((data.point as any).total !== undefined && !footerFmt && !hasCustomPointFmt) {
      const raw = (data.point as any).total as number;
      const totalVal = this.formatValue(correctFloat(raw));
      totalLine = `<span style="font-size:10px">Total: <b>${totalVal}</b></span><br/>`;
    }

    return header + body + footer + totalLine;
  }

  private formatValueWith(val: number | null | undefined, decimals?: number, prefix?: string, suffix?: string): string {
    if (val === null || val === undefined) return '';
    let str: string;
    if (decimals !== undefined) {
      str = val.toFixed(decimals);
    } else {
      str = String(typeof val === 'number' ? correctFloat(val) : val);
    }
    return `${prefix || ''}${str}${suffix || ''}`;
  }

  private formatSharedContent(points: TooltipPointData[]): string {
    if (this.config.formatter) {
      const first = points[0];
      const key = first ? this.resolveKey(first) : '';
      const result = this.config.formatter.call({
        point: first ? this.buildFormatterPoint(first) : undefined,
        series: first?.series,
        x: first?.point.x,
        y: first?.point.y,
        key,
        color: first?.point.color || first?.series.color,
        points: points.map(p => ({
          point: this.buildFormatterPoint(p),
          series: p.series,
          x: p.point.x,
          y: p.point.y,
          percentage: (p.point as any).percentage,
          total: (p.point as any).total,
          key: this.resolveKey(p),
          color: p.point.color || p.series.color,
        })),
      });
      if (result === false) return '';
      return result;
    }

    const parts: string[] = [];
    const first = points[0];
    const firstTooltip = first?.series.config?.tooltip as TooltipOptions | undefined;
    const headerKey = this.formatXKey(first?.point, firstTooltip);
    const frame = first ? this.buildTemplateContext(first, { key: headerKey, formattedY: this.formatPointValue(first) }) : {};

    const headerFmt = firstTooltip?.headerFormat ?? this.config.headerFormat ?? '';
    if (headerKey !== '' || !headerFmt.includes('{point.key}')) {
      parts.push(this.fillTemplate(headerFmt, frame));
    }

    for (const p of points) {
      const seriesTooltip = p.series.config?.tooltip as TooltipOptions | undefined;
      const rowContext = this.buildTemplateContext(p, { key: headerKey, formattedY: this.formatPointValue(p) });
      const pointFormatter = seriesTooltip?.pointFormatter ?? this.config.pointFormatter;
      if (pointFormatter && p.point.y !== null && p.point.y !== undefined) {
        parts.push(pointFormatter.call(this.buildFormatterContext(p)));
        continue;
      }
      const seriesPointFmt = seriesTooltip?.pointFormat;
      if (seriesPointFmt) {
        parts.push(this.seriesRow(seriesPointFmt, p, rowContext));
        continue;
      }

      if (p.point.y === null || p.point.y === undefined) {
        const nullFmt = seriesTooltip?.nullFormatter ?? this.config.nullFormatter;
        const nullFmtStr = seriesTooltip?.nullFormat ?? this.config.nullFormat;
        if (nullFmt) {
          const result = nullFmt.call({
            point: p.point,
            series: p.series,
          });
          parts.push(result);
          continue;
        }
        if (nullFmtStr) {
          parts.push(nullFmtStr);
          continue;
        }
      }

      parts.push(this.pointRow(p, rowContext));
    }

    parts.push(this.fillTemplate(firstTooltip?.footerFormat ?? this.config.footerFormat ?? '', frame));
    return parts.join('');
  }

  private position(data: TooltipPointData): void {
    if (!this.element) return;

    if (this.config.positioner) {
      const pos = this.config.positioner(
        this.element.offsetWidth,
        this.element.offsetHeight,
        data
      );
      this.element.style.left = `${pos.x}px`;
      this.element.style.top = `${pos.y}px`;
      return;
    }

    const { x, y } = this.toContainer(data.plotX, data.plotY);
    this.place(this.element, x, y, -10);
  }

  private positionAtMouse(event: { clientX: number; clientY: number }): void {
    if (!this.element) return;
    if (this.config.outside) {
      this.place(this.element, event.clientX, event.clientY, -10);
      return;
    }
    const rect = this.chartContainer.getBoundingClientRect();
    this.place(this.element, event.clientX - rect.left, event.clientY - rect.top, -10);
  }

  /** Area the tooltip has to stay in: the viewport when `outside` is set, else the chart. */
  private getBounds(): { width: number; height: number } {
    if (this.config.outside) return { width: window.innerWidth, height: window.innerHeight };
    const el = this.container;
    return {
      width: el.offsetWidth || el.parentElement?.offsetWidth || 800,
      height: el.offsetHeight || el.parentElement?.offsetHeight || 600,
    };
  }

  /** Converts plot coordinates to the ones the element is positioned in. */
  private toContainer(plotX: number, plotY: number): { x: number; y: number } {
    let x = this.plotArea.x + plotX;
    let y = this.plotArea.y + plotY;
    if (this.config.outside) {
      const rect = (this.chartContainer.querySelector('svg.katucharts-root') ?? this.chartContainer).getBoundingClientRect();
      x += rect.left;
      y += rect.top;
    }
    return { x, y };
  }

  /**
   * Puts the element to the right of the anchor, or to the left when it would
   * overflow. When neither side has room it goes above or below the anchor,
   * so it doesn't cover the point.
   */
  private place(el: HTMLDivElement, anchorX: number, anchorY: number, shiftY: number): void {
    const dist = this.config.distance ?? 16;
    const width = el.offsetWidth || 120;
    const height = el.offsetHeight || 50;
    const bounds = this.getBounds();

    let x = anchorX + dist;
    let y = anchorY + shiftY;
    if (x + width > bounds.width) x = anchorX - width - dist;
    if (x < 0) {
      x = Math.max(EDGE_GAP, Math.min(anchorX - width / 2, bounds.width - width - EDGE_GAP));
      y = anchorY - height - dist >= 0 ? anchorY - height - dist : anchorY + dist;
    }
    if (y + height > bounds.height) y = bounds.height - height - EDGE_GAP;
    if (y < 0) y = EDGE_GAP;

    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  updatePlotArea(plotArea: PlotArea): void {
    this.plotArea = plotArea;
  }

  setCategories(categories: string[]): void {
    this.categories = categories;
  }

  setDatetimeAxis(isDatetime: boolean): void {
    this.isDatetime = isDatetime;
  }

  /**
   * Supplies a resolver that returns every series' point at a given x, used to
   * populate a shared tooltip with the whole column on a single hover.
   */
  setSharedPointsProvider(fn: ((x: number | string) => TooltipPointData[]) | null): void {
    this.sharedProvider = fn;
  }

  /**
   * Resolves the tooltip header label for a point, applying category names and
   * datetime formatting. On a datetime axis the raw timestamp is formatted with
   * the series/global `xDateFormat`, falling back to a sensible default so the
   * header never shows a bare epoch.
   */
  private formatXKey(point: PointOptions | undefined, seriesTooltip?: TooltipOptions): string | number {
    if (!point) return '';
    if (this.categories && typeof point.x === 'number' && this.categories[point.x] !== undefined) {
      return this.categories[point.x];
    }
    if (point.name !== undefined && point.name !== null) return point.name as string | number;
    const x = point.x;
    if (typeof x === 'number') {
      const xDateFmt = seriesTooltip?.xDateFormat ?? this.config.xDateFormat
        ?? (this.isDatetime ? Tooltip.DEFAULT_DATE_FORMAT : undefined);
      if (xDateFmt) return dateFormat(xDateFmt, x);
    }
    return x ?? '';
  }

  destroy(): void {
    if (this.hideTimeout) clearTimeout(this.hideTimeout);
    for (const { el, type, fn, capture } of this.boundHandlers) {
      el.removeEventListener(type, fn, capture);
    }
    this.boundHandlers = [];
    removeElement(this.element);
    this.element = null;
    this.hideSplitElements();
  }
}
