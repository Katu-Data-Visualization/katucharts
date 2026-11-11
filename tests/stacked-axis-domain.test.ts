import { describe, it, expect } from 'vitest';
import KatuCharts from '../src/index';

// jsdom has no SVG layout; text measuring only needs some box.
(globalThis as any).SVGElement.prototype.getBBox ??= () => ({ x: 0, y: 0, width: 10, height: 10 });

// A stacked column chart with yAxis.min set used to collapse to a 0..1 axis:
// all-positive stacks left yMin at Infinity, so the domain was never computed.
function yExtremes(yAxis: Record<string, unknown>, series: Array<{ name: string; data: number[] }>) {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: 600 });
  Object.defineProperty(el, 'clientHeight', { value: 300 });
  document.body.appendChild(el);
  const chart: any = KatuCharts.chart(el, {
    chart: { type: 'column', animation: false, width: 600, height: 300 },
    xAxis: { categories: ['a', 'b', 'c'] },
    yAxis,
    plotOptions: { column: { stacking: 'normal', animation: false } },
    series,
  } as any);
  const ext = chart.yAxes[0].getExtremes();
  chart.destroy?.();
  el.remove();
  return ext as { min: number; max: number };
}

const positive = [{ name: 'x', data: [1, 3, 17] }, { name: 'y', data: [2, 2, 20] }, { name: 'z', data: [0, 4, 21] }];

describe('stacked y-axis domain', () => {
  it('covers the tallest stack when yAxis.min is set', () => {
    const { min, max } = yExtremes({ min: 0 }, positive);
    expect(min).toBe(0);
    expect(max).toBeGreaterThanOrEqual(58);
  });

  it('matches the domain without yAxis.min', () => {
    const withMin = yExtremes({ min: 0 }, positive);
    const without = yExtremes({}, positive);
    expect(withMin.max).toBe(without.max);
  });

  it('keeps diverging stacks on both sides of zero', () => {
    const { min, max } = yExtremes({}, [{ name: 'in', data: [5, 2, 4] }, { name: 'out', data: [-3, -4, -2] }]);
    expect(min).toBeLessThanOrEqual(-4);
    expect(max).toBeGreaterThanOrEqual(5);
  });
});
