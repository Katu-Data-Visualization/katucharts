// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanUp, polyfillSvg, render } from './cartesian-helpers';

beforeAll(polyfillSvg);
afterEach(cleanUp);

const ys = (s: any) => s.data.map((d: any) => d.y);
const names = (chart: any) => chart.series.map((s: any) => s.config.name);
const price = { id: 'p', type: 'line', name: 'Price' };
const points = (values: number[]) => values.map((y, x) => ({ x, y }));

describe('indicators', () => {
  it('stay empty while there is not enough data', () => {
    for (const type of ['rsi', 'atr']) {
      for (const data of [[], [1], [1, 2, 3, 4, 5]]) {
        const { chart } = render({ series: [{ ...price, data }, { type, linkedTo: 'p' }] });
        expect(chart.series.length).toBe(2);
        expect(ys(chart.series[1]).every((y: any) => y === null)).toBe(true);
      }
    }
  });

  it('skip gaps in the price', () => {
    const { chart } = render({ series: [{ ...price, data: [100, 100, null, 100, 100, 100] }, { type: 'sma', linkedTo: 'p', params: { period: 2 } }] });
    expect(ys(chart.series[1])).toEqual([null, 100, null, 100, 100, 100]);
  });

  it('follow the data of their base', () => {
    const { chart } = render({ series: [{ ...price, data: [1, 2, 3, 4, 5] }, { type: 'sma', linkedTo: 'p', params: { period: 2 } }] });
    chart.series[0].setData(points([100, 200, 300, 400, 500]));
    expect(ys(chart.series[1])).toEqual([null, 150, 250, 350, 450]);
    chart.series[0].addPoint({ x: 5, y: 600 });
    expect(ys(chart.series[1])).toEqual([null, 150, 250, 350, 450, 550]);
  });

  it('keep their names over updates and show the current period', () => {
    const data = Array.from({ length: 60 }, (_, i) => i % 11);
    const options = { series: [{ ...price, data }, { type: 'macd', linkedTo: 'p' }, { type: 'sma', linkedTo: 'p', params: { period: 2 } }] };
    const { chart } = render(options);
    const before = names(chart);
    chart.update(options);
    chart.update(options);
    expect(names(chart)).toEqual(before);
    chart.update({ series: [{}, {}, { params: { period: 4 } }] });
    expect(names(chart)).toEqual([...before.slice(0, 4), 'SMA (4)']);
    expect(ys(chart.series[4])[3]).toBe(1.5);
  });

  it('can be linked to another indicator', () => {
    const data = Array.from({ length: 40 }, (_, i) => 50 + (i % 7));
    const { chart } = render({ series: [
      { type: 'sma', linkedTo: 'r', params: { period: 3 } },
      { ...price, data }, { id: 'r', type: 'rsi', linkedTo: 'p' },
    ] });
    expect(ys(chart.series[0]).filter((y: any) => y !== null).length).toBe(40 - 14 - 2);
  });

  it('keep a change made on the series itself', () => {
    const { chart } = render({ series: [{ ...price, data: [1, 2, 3, 4] }, { type: 'sma', linkedTo: 'p', params: { period: 2 } }] });
    chart.series[1].updateSeries({ color: '#123456' });
    chart.update({ title: { text: 'x' } });
    expect(chart.series[1].config.color).toBe('#123456');
  });

  it('understand the Highcharts parameter names', () => {
    const data = [1, 4, 2, 8, 5, 7, 3, 9];
    const run = (type: string, params: object) => render({ series: [{ ...price, data }, { type, linkedTo: 'p', params }] })
      .chart.series.slice(1).map((s: any) => s.data);
    expect(run('macd', { shortPeriod: 2, longPeriod: 4, signalPeriod: 2 })).toEqual(run('macd', { fastPeriod: 2, slowPeriod: 4, signalPeriod: 2 }));
    expect(run('bb', { period: 3, standardDeviation: 1 })).toEqual(run('bb', { period: 3, stdDev: 1 }));
  });
});
