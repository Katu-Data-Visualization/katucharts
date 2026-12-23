import { describe, it, expect, beforeEach } from 'vitest';
import * as Namespace from '../src/index';
import * as Bio from '../src/bio';
import * as Finance from '../src/finance';
import { DataTableModule, DataTable } from '../src/datatable';
import type { AxisOptions, KatuChartsOptions } from '../src/types/options';

const { KatuCharts } = Namespace;

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as any;

(globalThis as any).SVGElement.prototype.getBBox ??= () => ({ x: 0, y: 0, width: 10, height: 10 });

let host: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
});

describe('named exports', () => {
  it('cover every member of the default export', () => {
    const missing = Object.keys(KatuCharts).filter((key) => !(key in Namespace));
    expect(missing).toEqual([]);
  });

  it('expose dataTable once its module is registered', () => {
    expect(Namespace.dataTable).toBeUndefined();
    Namespace.use(DataTableModule);
    expect(Namespace.dataTable).toBe(KatuCharts.dataTable);
    expect(Namespace.dataTable!(host, { data: [{ a: 1 }] })).toBeInstanceOf(DataTable);
  });
});

describe('plugin modules', () => {
  it('register their series types through use()', () => {
    const { ChartRegistry } = KatuCharts;
    ChartRegistry.types.delete('volcano');
    ChartRegistry.types.delete('renko');

    KatuCharts.use(Bio.BioModule);
    KatuCharts.use(Finance.FinanceModule);

    expect(ChartRegistry.getType('volcano')).toBe(Bio.VolcanoChart);
    expect(ChartRegistry.getType('renko')).toBe(Finance.RenkoChart);
  });
});

describe('stockChart', () => {
  const series = [{ data: [[0, 1], [86400000, 2], [172800000, 3]] as [number, number][] }];
  const config = (options: KatuChartsOptions): any =>
    (Namespace.stockChart(host, { series, ...options }) as any).options;

  it('is on the default export', () => {
    expect(KatuCharts.stockChart).toBe(Namespace.stockChart);
  });

  it('enables the stock components', () => {
    const { navigator, rangeSelector, tooltip, xAxis } = config({});
    expect([navigator.enabled, rangeSelector.enabled, tooltip.shared]).toEqual([true, true, true]);
    expect(xAxis[0].type).toBe('datetime');
  });

  it('keeps explicit options', () => {
    const options = config({ navigator: { enabled: false }, tooltip: { shared: false }, xAxis: { type: 'linear' } });
    expect([options.navigator.enabled, options.tooltip.shared]).toEqual([false, false]);
    expect(options.xAxis[0].type).toBe('linear');
  });

  it('applies the datetime default to each axis of an array', () => {
    const { xAxis } = config({ xAxis: [{ min: 0 }, { type: 'linear', opposite: true }] });
    expect(xAxis.map((axis: AxisOptions) => axis.type)).toEqual(['datetime', 'linear']);
  });

  it('does not change the options passed in', () => {
    const options: KatuChartsOptions = { series, xAxis: [{ min: 0 }] };
    const before = JSON.stringify(options);
    Namespace.stockChart(host, options);
    expect(JSON.stringify(options)).toBe(before);
  });
});
