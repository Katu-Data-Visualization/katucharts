import { Selection } from 'd3-selection';
import type { AccessibilityOptions } from '../types/options';
import type { BaseSeries } from '../series/BaseSeries';
import { escapeHtml } from '../utils/format';

/**
 * Replaces the known `{placeholders}` in one pass, so a value that itself looks
 * like a placeholder or a `$` replacement pattern is printed as it is.
 */
function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{([\w.]+)\}/g, (match, key: string) =>
    (Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match));
}

function isFocusVisible(el: Element | null): boolean {
  try {
    return !!el?.matches(':focus-visible');
  } catch {
    return true;
  }
}

export class A11yModule {
  private config: AccessibilityOptions;

  constructor(config: AccessibilityOptions) {
    this.config = config;
  }

  private lastSeriesCount = 0;
  private lastPointCounts: number[] = [];
  private getSeries: () => BaseSeries[] = () => [];
  private svg: Selection<SVGSVGElement, unknown, null, undefined> | null = null;
  private announceTimer: ReturnType<typeof setInterval> | null = null;
  private addedElements: Element[] = [];

  /** `source` may be a function, so the module follows a chart that replaces its series. */
  apply(
    svg: Selection<SVGSVGElement, unknown, null, undefined>,
    source: BaseSeries[] | (() => BaseSeries[]),
    chartTitle?: string
  ): void {
    if (this.config.enabled === false) return;
    this.destroy();
    this.svg = svg;
    this.getSeries = typeof source === 'function' ? source : () => source;
    const series = this.getSeries();

    const verbosity = this.config.landmarkVerbosity || 'all';

    svg.attr('role', 'img');
    if (chartTitle) {
      svg.attr('aria-label', this.config.description || `Chart: ${chartTitle}`);
    }

    const descId = 'katucharts-desc-' + Math.random().toString(36).slice(2, 8);
    const desc = svg.append('desc')
      .attr('id', descId)
      .text(this.config.description || this.generateDescription(series, chartTitle));
    this.addedElements.push(desc.node() as Element);
    svg.attr('aria-describedby', descId);

    svg.attr('tabindex', '0');
    this.setupFocusOutline(svg);

    this.renderScreenReaderSections(svg, series, chartTitle);
    this.applyLandmarks(svg, series, verbosity);

    if (this.config.keyboardNavigation?.enabled !== false) {
      this.setupKeyboardNav(svg);
    }

    if (this.config.announceNewData?.enabled) {
      this.setupAnnounceNewData();
    }
  }

  /** Describes the series groups again after a redraw created new ones. */
  refresh(): void {
    if (this.svg) this.applyLandmarks(this.svg, this.getSeries(), this.config.landmarkVerbosity || 'all');
  }

  destroy(): void {
    if (this.announceTimer !== null) clearInterval(this.announceTimer);
    this.announceTimer = null;
    this.addedElements.forEach(el => el.remove());
    this.addedElements = [];
    this.svg?.on('keydown.a11y focus.a11y blur.a11y', null);
    this.svg = null;
    this.getSeries = () => [];
  }

  /** The outline shows on keyboard focus only. It is set inline because a chart may live in a shadow root. */
  private setupFocusOutline(svg: Selection<SVGSVGElement, unknown, null, undefined>): void {
    const border = this.config.keyboardNavigation?.focusBorder;
    svg.style('outline', 'none');
    if (border?.enabled === false) return;
    const color = (border?.style?.color as string) ?? '#334eff';
    const width = border?.style?.lineWidth ?? 2;
    svg
      .on('focus.a11y', () => {
        if (!isFocusVisible(svg.node())) return;
        svg.style('outline', `${width}px solid ${color}`).style('outline-offset', `-${width}px`);
      })
      .on('blur.a11y', () => this.hideFocusOutline());
  }

  /** Also called before an export, which copies the inline styles of a chart that may have focus. */
  hideFocusOutline(): void {
    this.svg?.style('outline', 'none').style('outline-offset', null);
  }

  private setupAnnounceNewData(): void {
    const minInterval = this.config.announceNewData?.minAnnounceInterval ?? 5000;
    let lastAnnounce = 0;
    let series = this.getSeries();

    this.lastSeriesCount = series.length;
    this.lastPointCounts = series.map(s => s.data.length);

    const check = () => {
      const now = Date.now();
      if (now - lastAnnounce < minInterval) return;

      series = this.getSeries();
      let changed = false;
      let message = '';

      if (series.length !== this.lastSeriesCount) {
        changed = true;
        message = `Chart updated. Now showing ${series.length} data series.`;
      } else {
        for (let i = 0; i < series.length; i++) {
          const current = series[i].data.length;
          const prev = this.lastPointCounts[i] ?? 0;
          if (current !== prev) {
            changed = true;
            const diff = current - prev;
            message = `${series[i].config.name || 'Series'} updated with ${Math.abs(diff)} ${diff > 0 ? 'new' : 'fewer'} point${Math.abs(diff) !== 1 ? 's' : ''}. Total: ${current}.`;
            break;
          }
        }
      }

      if (changed) {
        this.announce(message);
        lastAnnounce = now;
        this.lastSeriesCount = series.length;
        this.lastPointCounts = series.map(s => s.data.length);
      }
    };

    this.announceTimer = setInterval(check, Math.max(1000, minInterval / 2));
  }

  private renderScreenReaderSections(
    svg: Selection<SVGSVGElement, unknown, null, undefined>,
    series: BaseSeries[],
    title?: string
  ): void {
    const srSection = this.config.screenReaderSection;
    const container = svg.node()?.parentElement;
    if (!container) return;

    if (srSection?.beforeChartFormat) {
      const before = this.createScreenReaderDiv(
        this.formatSectionTemplate(srSection.beforeChartFormat, series, title)
      );
      container.insertBefore(before, svg.node());
      this.addedElements.push(before);
    }

    if (srSection?.afterChartFormat) {
      const after = this.createScreenReaderDiv(
        this.formatSectionTemplate(srSection.afterChartFormat, series, title)
      );
      container.appendChild(after);
      this.addedElements.push(after);
    }
  }

  private createScreenReaderDiv(content: string): HTMLDivElement {
    const div = document.createElement('div');
    div.className = 'katucharts-screen-reader-region';
    div.setAttribute('role', 'region');
    div.setAttribute('aria-label', 'Chart information');
    div.innerHTML = content;
    Object.assign(div.style, {
      position: 'absolute', width: '1px', height: '1px',
      overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap',
    });
    return div;
  }

  /**
   * Substitutes placeholders in a developer-supplied section template. The
   * template markup is preserved, but interpolated data values (chart title and
   * series names) are HTML-escaped before reaching the section's innerHTML so a
   * crafted series name or title cannot inject markup.
   */
  private formatSectionTemplate(template: string, series: BaseSeries[], title?: string): string {
    return fillTemplate(template, {
      chartTitle: escapeHtml(title || 'Chart'),
      numSeries: String(series.length),
      seriesList: series.map(s => escapeHtml(s.config.name || 'Series')).join(', '),
    });
  }

  private applyLandmarks(
    svg: Selection<SVGSVGElement, unknown, null, undefined>,
    series: BaseSeries[],
    verbosity: 'all' | 'one' | 'disabled'
  ): void {
    if (verbosity === 'disabled') return;

    if (verbosity === 'one') {
      svg.attr('role', 'region');
      return;
    }

    svg.selectAll('.katucharts-legend').attr('role', 'region').attr('aria-label', 'Chart legend');

    const seriesConfig = this.config.series;
    const describeSingle = seriesConfig?.describeSingleSeries ?? false;

    if (series.length === 1 && !describeSingle) return;

    series.forEach((s, i) => {
      const groupNode = (s as any).group;
      if (groupNode) {
        const name = s.config.name || `Series ${i + 1}`;
        const descFormat = seriesConfig?.descriptionFormat;
        const desc = descFormat
          ? fillTemplate(descFormat, { name, index: String(i) })
          : `${name}, ${s.data.length} data points`;

        groupNode.attr('role', 'region')
          .attr('aria-label', desc);
      }
    });
  }

  private generateDescription(series: BaseSeries[], title?: string): string {
    const parts: string[] = [];
    if (title) parts.push(`${title}.`);
    parts.push(`Chart with ${series.length} data series.`);

    for (const s of series) {
      const name = s.config.name || `Series ${s.config.index + 1}`;
      const count = s.data.length;
      parts.push(`${name}: ${count} data points.`);
    }

    return parts.join(' ');
  }

  private setupKeyboardNav(
    svg: Selection<SVGSVGElement, unknown, null, undefined>
  ): void {
    let currentSeries = 0;
    /** Before the first point, so the first arrow announces point 1. */
    let currentPoint = -1;

    svg.on('keydown.a11y', (event: KeyboardEvent) => {
      const series = this.getSeries();
      currentSeries = Math.min(currentSeries, Math.max(series.length - 1, 0));
      const s = series[currentSeries];
      if (!s) return;

      switch (event.key) {
        case 'ArrowRight':
          event.preventDefault();
          currentPoint = Math.min(currentPoint + 1, s.data.length - 1);
          this.announcePoint(s, currentPoint);
          break;
        case 'ArrowLeft':
          event.preventDefault();
          currentPoint = Math.max(currentPoint - 1, 0);
          this.announcePoint(s, currentPoint);
          break;
        case 'ArrowUp':
          event.preventDefault();
          currentSeries = Math.max(currentSeries - 1, 0);
          currentPoint = -1;
          this.announceSeries(series[currentSeries]);
          break;
        case 'ArrowDown':
          event.preventDefault();
          currentSeries = Math.min(currentSeries + 1, series.length - 1);
          currentPoint = -1;
          this.announceSeries(series[currentSeries]);
          break;
        case 'Enter':
        case ' ':
          event.preventDefault();
          currentPoint = Math.max(currentPoint, 0);
          this.announcePoint(s, currentPoint);
          break;
      }
    });
  }

  private announcePoint(series: BaseSeries, index: number): void {
    const point = series.data[index];
    if (!point) return;

    let text: string;

    if (this.config.point?.descriptionFormatter) {
      text = this.config.point.descriptionFormatter(point);
    } else if (this.config.point?.valueDescriptionFormat) {
      text = fillTemplate(this.config.point.valueDescriptionFormat, {
        index: String(index + 1),
        value: String(point.y ?? ''),
        xDescription: point.name || String(point.x ?? ''),
        'point.name': point.name || '',
        'point.y': String(point.y ?? ''),
        'point.x': String(point.x ?? ''),
        'series.name': series.config.name || 'Series',
      });
    } else {
      text = `${series.config.name || 'Series'}, point ${index + 1}: ` +
        `${point.name ? point.name + ', ' : ''}value ${point.y}`;
    }

    this.announce(text);
  }

  private announceSeries(series: BaseSeries): void {
    const text = `${series.config.name || 'Series'}, ${series.data.length} points`;
    this.announce(text);
  }

  private announce(text: string): void {
    let announcer = document.getElementById('katucharts-announcer');
    if (!announcer) {
      announcer = document.createElement('div');
      announcer.id = 'katucharts-announcer';
      announcer.setAttribute('role', 'status');
      announcer.setAttribute('aria-live', 'polite');
      announcer.setAttribute('aria-atomic', 'true');
      Object.assign(announcer.style, {
        position: 'absolute', width: '1px', height: '1px',
        overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap',
      });
      document.body.appendChild(announcer);
    }
    announcer.textContent = text;
  }
}
