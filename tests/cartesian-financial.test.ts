// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanUp, polyfillSvg, render } from './cartesian-helpers';

beforeAll(polyfillSvg);
afterEach(cleanUp);

const line = (closes: number[]) => closes.map((y, x) => ({ x, y, close: y }));
const node = (chart: any) => chart.series[0].group.node() as SVGGElement;

describe('price-driven charts with fractional sizes', () => {
  it('renko draws every brick of a small size', () => {
    const { chart } = render({ series: [{ type: 'renko', brickSize: 0.1, data: line([1, 1.5]) }] });
    expect((chart.series[0] as any).bricks.map((b: any) => b.top)).toEqual([1.1, 1.2, 1.3, 1.4, 1.5]);
  });

  it('kagi honours a reversal amount below 1', () => {
    const { chart } = render({ series: [{ type: 'kagi', reversalAmount: 0.1, data: line([1, 1.15, 1.05, 1.2, 1.05]) }] });
    expect((chart.series[0] as any).segments.length).toBeGreaterThan(1);
  });

  it('point and figure reverses after the same number of boxes both ways', () => {
    const columns = (closes: number[]) =>
      (render({ series: [{ type: 'pointandfigure', boxSize: 1, reversalAmount: 3, data: line(closes) }] }).chart.series[0] as any).columns.length;
    expect(columns([10, 15, 13])).toBe(1);
    expect(columns([10, 15, 12])).toBe(2);
    expect(columns([15, 10, 12])).toBe(1);
    expect(columns([15, 10, 13])).toBe(2);
  });

  it('point and figure accepts a fractional box', () => {
    const { chart } = render({ series: [{ type: 'pointandfigure', boxSize: 0.5, data: line([1, 3]) }] });
    expect((chart.series[0] as any).columns[0].boxes).toEqual([1, 1.5, 2, 2.5, 3]);
  });
});

describe('gaps', () => {
  it('leave a heikin-ashi chart at the price level', () => {
    const p = [100, 105, 98, 103];
    const { chart } = render({ series: [{ type: 'heikinashi', data: [[0, ...p], [1, null, null, null, null], [2, ...p]] }] });
    expect(chart.yAxis[0].getExtremes().min).toBeGreaterThan(50);
    expect(chart.series[0].data[2].open).toBeGreaterThan(95);
  });

  it('keep the baseline axis and its clip paths as they are', () => {
    const { chart } = render({ series: [{ type: 'baseline', threshold: 100, data: [100, null, 104, 98] }] });
    expect(chart.yAxis[0].getExtremes().min).toBeGreaterThan(50);
    const before = document.querySelectorAll('clipPath').length;
    chart.series[0].setData([{ x: 0, y: 100 }, { x: 1, y: 103 }], true, false);
    expect(document.querySelectorAll('clipPath').length).toBeLessThanOrEqual(before);
  });

  it('split an area range unless nulls are connected', () => {
    const data = [[0, 1, 5], [1, 2, 6], [2, null, null], [3, 1, 5], [4, 2, 6]];
    const subpaths = (extra: object) => node(render({ series: [{ type: 'arearange', data, ...extra }] }).chart)
      .querySelector('path')!.getAttribute('d')!.split('M').length - 1;
    expect(subpaths({})).toBe(2);
    expect(subpaths({ connectNulls: true })).toBe(1);
  });
});

describe('flags', () => {
  it('sit on their series when it uses the second y axis', () => {
    const { chart, el } = render({
      yAxis: [{ min: 0, max: 10 }, { min: 0, max: 1000, opposite: true }],
      series: [
        { id: 'p', type: 'line', yAxis: 1, data: [[1, 400], [2, 500]] },
        { type: 'flags', onSeries: 'p', data: [{ x: 1, title: 'A' }] },
      ],
    });
    const anchor = parseFloat(el.querySelector('.katucharts-flag line')!.getAttribute('y1')!);
    expect(anchor).toBeCloseTo(chart.yAxis[1].getPixelForValue(400), 3);
  });
});
