/**
 * Owns the chart's export/output concern: image/SVG/PDF/CSV/XLS downloads, the
 * data-table view, print, the external-options snapshot, and full-screen
 * toggling. Extracted from `Chart` so the orchestrator no longer carries this
 * ~250-line subsystem. The exporter reaches back into the chart through a narrow
 * host interface (live getters + a few bound callbacks) so it always sees the
 * chart's current options/series and never captures stale references.
 */

import type { SVGRenderer } from '../core/SVGRenderer';
import type { InternalConfig, ExportingOptions } from '../types/options';
import type { BaseSeries } from '../series/BaseSeries';
import { CategoryAxis } from '../axis/Axis';
import { NO_AXES_TYPES } from '../core/chartTypes';
import { dateFormat, escapeHtml, getUseUTC, setUseUTC } from '../utils/format';
import { ExportModule, type ExportPoint, type ExportSeries } from './Export';

const OHLC_KEYS = ['open', 'high', 'low', 'close'];
const RANGE_KEYS = ['low', 'high'];
const HEATMAP_KEYS = ['y', 'value'];
const FLOW_KEYS = ['from', 'to', 'weight'];

/** Point fields that hold the values of series whose points are not just a `y`. */
const VALUE_KEYS: Record<string, string[]> = {
  arearange: RANGE_KEYS,
  areasplinerange: RANGE_KEYS,
  columnrange: RANGE_KEYS,
  candlestick: OHLC_KEYS,
  ohlc: OHLC_KEYS,
  heikinashi: OHLC_KEYS,
  hollowcandlestick: OHLC_KEYS,
  boxplot: ['low', 'q1', 'median', 'q3', 'high'],
  bubble: ['y', 'z'],
  heatmap: HEATMAP_KEYS,
  clusteredheatmap: HEATMAP_KEYS,
  sankey: FLOW_KEYS,
  dependencywheel: FLOW_KEYS,
  networkgraph: FLOW_KEYS,
  flowmap: FLOW_KEYS,
};

/** Series whose points are placed by an x that means something even when it looks like an index. */
const FREE_X_TYPES = new Set(['scatter', 'bubble', 'volcano', 'pcoa', 'manhattan']);

const DEFAULT_CSV_DATE_FORMAT = '%Y-%m-%d %H:%M:%S';

export interface ExporterHost {
  getRenderer(): SVGRenderer;
  getOptions(): InternalConfig;
  getContainer(): HTMLElement;
  getSeriesInstances(): BaseSeries[];
  setSize(width: number, height: number): void;
  fireEvent(name: string, ...args: any[]): void;
  getDefaultHeightAspectRatio(): number;
  disconnectResizeObserver(): void;
  observeResizeObserver(): void;
  getViewportSize(): { width: number; height: number };
  fitToViewport(width: number, height: number): void;
}

/** The container styles that fullscreen, or the page cover that stands in for it, sets for a while. */
const COVER_STYLES = [
  'width', 'height', 'maxWidth', 'maxHeight', 'background', 'position', 'zIndex',
  'top', 'right', 'bottom', 'left', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
] as const;

export class ChartExporter {
  /** Ends the page cover that stands in for fullscreen, while it is on. */
  private leavePageCover: (() => void) | null = null;

  constructor(private host: ExporterHost) {}

  /** Gives the container its own styles back, for a chart destroyed while it covers the page. */
  destroy(): void {
    this.leavePageCover?.();
  }

  getSVG(): string {
    return this.host.getRenderer().getSerializedSVG();
  }

  getInlinedSVG(): string {
    const renderer = this.host.getRenderer();
    const node = renderer.getSVGNode();
    if (!node) return renderer.getSerializedSVG();
    return ExportModule.inlineStyles(node);
  }

  handleExportAction(type: string): void {
    const options = this.host.getOptions();
    const svg = this.getInlinedSVG();
    const filename = options.exporting.filename ?? 'chart';
    const scale = options.exporting.scale ?? 2;

    switch (type) {
      case 'downloadPNG':
        ExportModule.exportPNG(svg, filename, scale).catch(e =>
          console.warn('KatuCharts: PNG export failed.', e));
        break;
      case 'downloadJPEG':
        ExportModule.exportJPEG(svg, filename, scale).catch(e =>
          console.warn('KatuCharts: JPEG export failed.', e));
        break;
      case 'downloadSVG':
        ExportModule.exportSVG(svg, filename);
        break;
      case 'downloadPDF':
        ExportModule.exportPDF(svg, filename, scale).catch(e =>
          console.warn('KatuCharts: PDF export failed.', e));
        break;
      case 'downloadCSV':
        ExportModule.exportCSV(this.getSeriesDataForExport(), filename, options.exporting.csv);
        break;
      case 'downloadXLS':
        this.exportXLS(filename);
        break;
      case 'viewDataTable':
        ExportModule.viewDataTable(
          this.getSeriesDataForExport(),
          this.host.getContainer(),
          options.exporting.tableCaption
        );
        break;
      case 'viewFullScreen':
        this.toggleFullScreen();
        break;
      case 'printChart':
        this.host.fireEvent('beforePrint');
        ExportModule.print(svg, options.exporting.printMaxWidth);
        this.host.fireEvent('afterPrint');
        break;
    }
  }

  toggleFullScreen(): void {
    const container = this.host.getContainer();
    if (!container) return;
    if (this.leavePageCover) {
      this.leavePageCover();
      return;
    }

    const doc = container.ownerDocument;
    const win = doc.defaultView || window;
    const isFullScreen = doc.fullscreenElement === container
      || (doc as any).webkitFullscreenElement === container;

    if (isFullScreen) {
      if (doc.exitFullscreen) {
        doc.exitFullscreen();
      } else if ((doc as any).webkitExitFullscreen) {
        (doc as any).webkitExitFullscreen();
      }
      return;
    }

    /** Safari on iPhone has no fullscreen for elements, and a frame may not be allowed it: cover the page instead. */
    const coversPage = doc.fullscreenEnabled === false
      || (!container.requestFullscreen && !(container as any).webkitRequestFullscreen);

    const style = container.style;
    /** Side by side, not as `margin` or `inset`: those read empty when only one side is set. */
    const savedCSS = COVER_STYLES.map(name => [name, style[name]] as const);

    const bgColor = this.host.getOptions().chart.backgroundColor || '#fff';
    style.background = bgColor as string;
    style.width = '100vw';
    style.height = '100vh';
    style.maxWidth = 'none';
    style.maxHeight = 'none';
    if (coversPage) {
      /** `100vh` reaches under the address bar of a phone. */
      Object.assign(style, { position: 'fixed', inset: '0', margin: '0', zIndex: '2147483000', width: '100%', height: '100%' });
    }

    this.host.disconnectResizeObserver();

    /**
     * Snapshot the outer viewport so we can restore it on exit.
     */
    const savedViewport = this.host.getViewportSize();

    /**
     * Restore saved CSS properties when exiting fullscreen.
     */
    const restoreCSS = () => {
      for (const [name, value] of savedCSS) style[name] = value;
    };

    const restoreSize = () => {
      this.host.fitToViewport(savedViewport.width, savedViewport.height);
    };

    let closeBtn: HTMLButtonElement | null = null;
    /**
     * Fullscreen: the container IS the viewport, so size off window dimensions (reliable immediately,
     * unlike getBoundingClientRect). The resize listener catches any viewport settle (e.g. browser
     * chrome animating away). fitToViewport grows the scrollable viewport + overlay so the chart
     * fills the screen instead of being clipped to its original box.
     */
    const syncFullScreenSize = () => {
      const w = win.innerWidth;
      const h = win.innerHeight;
      if (!w || !h) return;
      this.host.fitToViewport(w, h);
    };

    const exitFullScreen = () => {
      if (this.leavePageCover) {
        this.leavePageCover();
      } else if (doc.exitFullscreen) {
        doc.exitFullscreen();
      } else if ((doc as any).webkitExitFullscreen) {
        (doc as any).webkitExitFullscreen();
      }
    };

    const cleanup = () => {
      win.removeEventListener('resize', syncFullScreenSize);
      doc.removeEventListener('fullscreenchange', onFullScreenChange);
      doc.removeEventListener('webkitfullscreenchange', onFullScreenChange);
    };

    const showFullScreen = (on: boolean) => {
      if (on) {
        closeBtn = doc.createElement('button');
        closeBtn.textContent = '✕';
        Object.assign(closeBtn.style, {
          position: 'absolute', top: '10px', left: '50%', transform: 'translateX(-50%)', zIndex: '10000',
          width: '32px', height: '32px', border: 'none', borderRadius: '50%',
          background: 'rgba(0,0,0,0.4)', color: '#fff', fontSize: '18px',
          cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
          lineHeight: '1', padding: '0',
        });
        closeBtn.addEventListener('mouseenter', () => { if (closeBtn) closeBtn.style.background = 'rgba(0,0,0,0.7)'; });
        closeBtn.addEventListener('mouseleave', () => { if (closeBtn) closeBtn.style.background = 'rgba(0,0,0,0.4)'; });
        closeBtn.addEventListener('click', exitFullScreen);
        container.appendChild(closeBtn);

        /**
         * Size immediately, then again next frame (viewport may not report fullscreen dimensions on the
         * exact tick fullscreenchange fires), and on every later resize while fullscreen is active.
         */
        syncFullScreenSize();
        requestAnimationFrame(syncFullScreenSize);
        win.addEventListener('resize', syncFullScreenSize);
      } else {
        cleanup();
        if (closeBtn) { closeBtn.remove(); closeBtn = null; }
        restoreCSS();
        restoreSize();
        requestAnimationFrame(() => {
          this.host.observeResizeObserver();
          this.host.fireEvent('exitFullScreen');
        });
      }
    };

    const onFullScreenChange = () => showFullScreen(
      doc.fullscreenElement === container || (doc as any).webkitFullscreenElement === container
    );

    if (coversPage) {
      const pageOverflow = doc.body.style.overflow;
      const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') this.leavePageCover?.(); };
      this.leavePageCover = () => {
        this.leavePageCover = null;
        doc.removeEventListener('keydown', onKeyDown);
        doc.body.style.overflow = pageOverflow;
        showFullScreen(false);
      };
      doc.addEventListener('keydown', onKeyDown);
      doc.body.style.overflow = 'hidden';
      showFullScreen(true);
      this.host.fireEvent('enterFullScreen');
      return;
    }

    doc.addEventListener('fullscreenchange', onFullScreenChange);
    doc.addEventListener('webkitfullscreenchange', onFullScreenChange);

    /**
     * Reset everything if entering fullscreen fails. requestFullscreen rejects ASYNCHRONOUSLY (e.g.
     * permission denied / no user gesture), so a plain try/catch misses it and would leave the
     * container stuck at 100vw/100vh.
     */
    const abort = () => {
      cleanup();
      restoreCSS();
      this.host.getRenderer().svg.style('width', null).style('height', null);
      restoreSize();
      this.host.observeResizeObserver();
    };

    try {
      const req = container.requestFullscreen
        ? container.requestFullscreen()
        : (container as any).webkitRequestFullscreen?.();
      if (req && typeof (req as Promise<void>).catch === 'function') {
        (req as Promise<void>).catch(abort);
      }
      this.host.fireEvent('enterFullScreen');
    } catch {
      abort();
    }
  }

  getSeriesDataForExport(): ExportSeries[] {
    const options = this.host.getOptions();
    const chartUseUTC = getUseUTC();
    setUseUTC(options.time?.useUTC ?? chartUseUTC);
    try {
      return this.host.getSeriesInstances().map(s => this.getExportSeries(s, options));
    } finally {
      setUseUTC(chartUseUTC);
    }
  }

  private getExportSeries(series: BaseSeries, options: InternalConfig): ExportSeries {
    const { config } = series;
    const xAxis = options.xAxis[config._xAxisIndex ?? 0];
    const yCategories = options.yAxis[config._yAxisIndex ?? 0]?.categories;
    const dateFormatStr = options.exporting.csv?.dateFormat ?? DEFAULT_CSV_DATE_FORMAT;
    const onCategories = !!xAxis?.categories || series.xAxis instanceof CategoryAxis;
    /** A name takes the first column, so the x it would push out gets a column of its own. */
    const xNeedsColumn = !onCategories && !NO_AXES_TYPES.has(config._internalType)
      && series.data.some((d, i) => d.name != null && d.x != null
        && (d.x !== i || FREE_X_TYPES.has(config._internalType)));
    const typeKeys = VALUE_KEYS[config._internalType];
    const valueKeys = xNeedsColumn ? ['x', ...(typeKeys ?? ['y'])] : typeKeys;

    const categoryOf = (x: any): string | undefined => {
      if (typeof x !== 'number') return undefined;
      if (xAxis?.type === 'datetime') return dateFormat(dateFormatStr, x);
      const axis = series.xAxis;
      /** Points spread around their category stand at fractions of its index. */
      const index = Math.round(x);
      const category = xAxis?.categories?.[index] ?? (axis instanceof CategoryAxis ? axis.getCategoryName(index) : undefined);
      // Categories padded to the data are zero-width text; the index says more.
      return String(category ?? '').replace(/\u200b/g, '') || undefined;
    };

    return {
      name: config.name || `Series ${config.index + 1}`,
      valueKeys,
      data: series.data.map((d): ExportPoint => {
        const point: ExportPoint = { x: d.x, name: d.name, category: categoryOf(d.x) };
        if (!typeKeys) {
          point.y = d.y !== undefined ? d.y : d.value ?? d.weight;
          return point;
        }
        for (const key of typeKeys) point[key] = d[key];
        if (typeKeys === HEATMAP_KEYS) {
          point.y = yCategories?.[d.y as number] ?? d.y;
          point.value = d.value ?? d.z;
        }
        if (typeKeys === FLOW_KEYS) point.weight = d.weight ?? d.value ?? d.y;
        return point;
      }),
    };
  }

  exportXLS(filename: string): void {
    const rows = ExportModule.getDataRows(this.getSeriesDataForExport());
    let html = '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:spreadsheet" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"/></head><body><table>';
    for (const row of rows) {
      html += '<tr>';
      for (const cell of row) {
        // Text a spreadsheet would run as a formula is marked as text.
        const isFormula = typeof cell === 'string' && /^\s*[=+\-@]/.test(cell) && isNaN(Number(cell));
        html += `<td${isFormula ? ` style="mso-number-format:'\\@'"` : ''}>${escapeHtml(cell ?? '')}</td>`;
      }
      html += '</tr>';
    }
    html += '</table></body></html>';
    const blob = new Blob([html], { type: 'application/vnd.ms-excel' });
    ExportModule.downloadBlob(blob, `${filename}.xls`);
  }

  getCSV(): string {
    return ExportModule.getCSV(this.getSeriesDataForExport(), this.host.getOptions().exporting.csv);
  }

  getTable(): string {
    return ExportModule.getTable(this.getSeriesDataForExport(), this.host.getOptions().exporting.tableCaption);
  }

  getDataRows(): (string | number | null)[][] {
    return ExportModule.getDataRows(this.getSeriesDataForExport());
  }

  exportChart(exportingOptions?: Partial<ExportingOptions>): void {
    const merged = { ...this.host.getOptions().exporting, ...exportingOptions };
    const svg = this.getInlinedSVG();
    const filename = merged.filename ?? 'chart';
    const scale = merged.scale ?? 2;

    switch (merged.type) {
      case 'image/jpeg':
        ExportModule.exportJPEG(svg, filename, scale);
        break;
      case 'image/svg+xml':
        ExportModule.exportSVG(svg, filename);
        break;
      case 'application/pdf':
        ExportModule.exportPDF(svg, filename, scale);
        break;
      case 'image/png':
      default:
        ExportModule.exportPNG(svg, filename, scale);
        break;
    }
  }

  print(): void {
    this.host.fireEvent('beforePrint');
    const svg = this.getInlinedSVG();
    ExportModule.print(svg, this.host.getOptions().exporting.printMaxWidth);
    this.host.fireEvent('afterPrint');
  }
}
