/**
 * KatuCharts — D3.js charting library.
 */

import { Chart } from './core/Chart';
import { setGlobalOptions, getGlobalOptions } from './core/OptionsParser';
import { ChartRegistry, ModuleRegistry, type ModuleDefinition } from './core/Registry';
import { ExportModule } from './export/Export';
import { LicenseManager, type LicenseConfig } from './license/LicenseManager';
import { dateFormat, numberFormat, templateFormat, stripHtmlTags } from './utils/format';
import { parseColor, PALETTES, getPalette, THEMES, getTheme, THEME_NAMES } from './utils/color';
import { stockChart } from './stockcharts';
import type { DataTable } from './datatable/DataTable';
import type { KatuChartsOptions } from './types/options';
import type { DataTableOptions } from './types/datatable-options';
import { registerCoreSeriesTypes } from './core/registerCore';
import { registerGeneralSeriesTypes } from './core/registerGeneral';
import { registerFinancialSeriesTypes } from './core/registerFinancial';
import { registerFlowSeriesTypes } from './core/registerFlow';

registerCoreSeriesTypes();
registerGeneralSeriesTypes();
registerFinancialSeriesTypes();
registerFlowSeriesTypes();

/**
 * Array test re-exported so chart code can import it from the library
 * instead of reaching for the global.
 */
export const isArray = Array.isArray;

/**
 * Legacy extension points. Chart snippets written against other charting
 * APIs patch prototypes such as `Fx`, `SVGElement` and `Series` to customize
 * rendering; nothing in this library reads these objects, so such patches
 * become harmless no-ops while the snippet itself keeps working unchanged.
 */
export const Fx: any = { prototype: {} };
export const SVGElement: any = { prototype: {} };
export const Series: any = { prototype: {} };

/**
 * Replaces `obj[method]` with `wrapper`, passing the original implementation
 * (bound to the receiver, or a no-op when absent) as the first argument —
 * the conventional signature used by chart extension snippets.
 */
export function wrap(obj: any, method: string, wrapper: (...args: any[]) => any): void {
  const original = typeof obj?.[method] === 'function' ? obj[method] : function () {};
  obj[method] = function (this: any, ...args: any[]) {
    return wrapper.call(this, original.bind(this), ...args);
  };
}

type DataTableFactory = (container: string | HTMLElement, options: DataTableOptions) => DataTable;

export const KatuCharts = {
  chart(containerOrId: string | HTMLElement, options: KatuChartsOptions): Chart {
    return new Chart(containerOrId, options);
  },

  stockChart,

  /** Available once `DataTableModule` has been registered with {@link KatuCharts.use}. */
  dataTable: undefined as DataTableFactory | undefined,

  setOptions(options: Partial<KatuChartsOptions>): void {
    setGlobalOptions(options);
  },

  getOptions(): Partial<KatuChartsOptions> {
    return getGlobalOptions();
  },

  dateFormat,
  numberFormat,
  templateFormat,
  stripHtmlTags,

  isArray,
  wrap,
  Fx,
  SVGElement,
  Series,

  color(input: string) {
    return parseColor(input);
  },

  palettes: PALETTES,

  getPalette(name: string): string[] {
    return getPalette(name);
  },

  themes: THEMES,

  themeNames: THEME_NAMES,

  getTheme(name: string): any {
    return getTheme(name);
  },

  setTheme(name: string): void {
    const theme = THEMES[name];
    if (theme) setGlobalOptions(theme);
  },

  use(module: ModuleDefinition): void {
    ModuleRegistry.register(module);
    module.init(KatuCharts);
    dataTable = KatuCharts.dataTable;
  },

  setLicenseKey(key: string): boolean {
    return LicenseManager.setKey(key);
  },

  isLicensed(): boolean {
    return LicenseManager.isLicensed();
  },

  configureLicensing(config: LicenseConfig): void {
    LicenseManager.configure(config);
  },

  ChartRegistry,
};

export default KatuCharts;

/**
 * Namespace methods mirrored as named exports so namespace-style imports
 * (`import * as KatuCharts from 'katucharts'`) expose the same API surface
 * as the default export. The script-tag global is this same namespace.
 */
export const chart = KatuCharts.chart;
export const setOptions = KatuCharts.setOptions;
export const getOptions = KatuCharts.getOptions;
export const color = KatuCharts.color;
export const setTheme = KatuCharts.setTheme;
export const use = KatuCharts.use;
export const setLicenseKey = KatuCharts.setLicenseKey;
export const isLicensed = KatuCharts.isLicensed;
export const configureLicensing = KatuCharts.configureLicensing;
/** Live binding: set when `use(DataTableModule)` installs the factory. */
export let dataTable: DataTableFactory | undefined;
export { getPalette, getTheme, PALETTES as palettes, THEMES as themes, THEME_NAMES as themeNames } from './utils/color';
export { dateFormat, numberFormat, templateFormat, stripHtmlTags } from './utils/format';

export { Chart } from './core/Chart';
export { stockChart } from './stockcharts';
export { EventBus } from './core/EventBus';
export { SVGRenderer } from './core/SVGRenderer';
export { OptionsParser, setGlobalOptions, getGlobalOptions } from './core/OptionsParser';
export { ChartRegistry, ModuleRegistry } from './core/Registry';
export type { ModuleDefinition } from './core/Registry';
export { BaseSeries } from './series/BaseSeries';
export { ExportModule } from './export/Export';
export { ResponsiveEngine } from './responsive/ResponsiveEngine';
export { A11yModule } from './accessibility/A11yModule';
export { Drilldown } from './interaction/Drilldown';
export { Zoom } from './interaction/Zoom';
export { Tooltip } from './components/Tooltip';
export { Legend } from './components/Legend';
export { DataLabels } from './components/DataLabels';
export { Crosshair } from './components/Crosshair';
export { ExportButton } from './components/ExportButton';
export { LicenseManager } from './license/LicenseManager';
export type { LicenseConfig } from './license/LicenseManager';
export { Navigator } from './stock/Navigator';
export { RangeSelector } from './stock/RangeSelector';
export { DataGrouping } from './stock/DataGrouping';
export { registerCoreSeriesTypes } from './core/registerCore';
export { registerGeneralSeriesTypes } from './core/registerGeneral';
export { registerFinancialSeriesTypes } from './core/registerFinancial';
export { registerFlowSeriesTypes } from './core/registerFlow';
export { lttbDecimate, minMaxDecimate } from './utils/decimation';
export { CircularBuffer } from './utils/CircularBuffer';
export { UpdateScheduler, UpdateBatch } from './core/UpdateScheduler';
export { StreamAdapter } from './streaming/StreamAdapter';
export type { StreamSubscription } from './streaming/StreamAdapter';
export type { UpdateType, UpdateEntry } from './core/UpdateScheduler';

export type {
  KatuChartsOptions, ChartOptions, SeriesOptions, AxisOptions, TooltipOptions,
  LegendOptions, PlotOptions, PointOptions, MarkerOptions, DataLabelOptions,
  SeriesType, PlotArea, InternalConfig, ExportingOptions, StreamingOptions,
} from './types/options';
