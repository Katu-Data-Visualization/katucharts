/**
 * Stock chart factory — a chart with navigator, range selector, shared tooltip
 * and a datetime x-axis enabled by default.
 */

import { Chart } from './core/Chart';
import type { AxisOptions, KatuChartsOptions } from './types/options';
import { deepMerge } from './utils/deepMerge';

const stockDefaults: Partial<KatuChartsOptions> = {
  navigator: { enabled: true },
  rangeSelector: { enabled: true },
  tooltip: { shared: true },
};

function withDatetimeType(axis?: AxisOptions): AxisOptions {
  return axis?.type || axis?.categories ? axis : { ...axis, type: 'datetime' };
}

export function stockChart(containerOrId: string | HTMLElement, options: KatuChartsOptions): Chart {
  const merged = deepMerge({} as any, stockDefaults, options) as KatuChartsOptions;
  merged.xAxis = Array.isArray(merged.xAxis)
    ? merged.xAxis.map(withDatetimeType)
    : withDatetimeType(merged.xAxis);
  return new Chart(containerOrId, merged);
}
