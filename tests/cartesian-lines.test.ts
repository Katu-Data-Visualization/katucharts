// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanUp, polyfillSvg, render } from './cartesian-helpers';

beforeAll(polyfillSvg);
afterEach(cleanUp);

const node = (chart: any, i = 0) => chart.series[i].group.node() as SVGGElement;

function clipRect(path: Element) {
  const id = path.getAttribute('clip-path')!.slice(5, -1);
  const r = document.getElementById(id)!.querySelector('rect')!;
  const n = (a: string) => parseFloat(r.getAttribute(a)!);
  return { x: n('x'), y: n('y'), w: n('width'), h: n('height') };
}

describe('zones', () => {
  const zones = [{ value: 5, color: 'red' }, { color: 'green' }];

  for (const [type, cls] of [['line', 'katucharts-line'], ['area', 'katucharts-area']]) {
    it(`change the colour of a ${type} exactly at the threshold`, () => {
      const { chart } = render({ series: [{ type, zones, lineWidth: 0, data: [0, 10, 0, null, 10] }] });
      const paths = Array.from(node(chart).querySelectorAll(`path.${cls}.katucharts-zone`));
      expect(paths.length).toBe(2);
      expect(paths[0].getAttribute('d')).toBe(paths[1].getAttribute('d'));
      const [low, high] = paths.map(p => clipRect(p));
      const px = chart.series[0].context.yAxis.getPixelForValue(5);
      expect(low.y).toBeCloseTo(px, 6);
      expect(high.y + high.h).toBeCloseTo(px, 6);
    });
  }

  it('run along the x axis when asked', () => {
    const { chart } = render({ series: [{ type: 'line', zoneAxis: 'x', zones: [{ value: 2, color: 'red' }, { color: 'green' }], data: [1, 2, 3, 4] }] });
    const paths = Array.from(node(chart).querySelectorAll('path.katucharts-zone'));
    const px = chart.series[0].context.xAxis.getPixelForValue(2);
    const first = clipRect(paths[0]);
    expect(first.x + first.w).toBeCloseTo(px, 6);
  });

  it('leave no clip path behind', () => {
    const { chart, el } = render({ series: [{ type: 'line', zones, data: [1, 9, 3] }] });
    const before = document.querySelectorAll('clipPath').length;
    chart.series[0].setData([{ x: 0, y: 1 }, { x: 1, y: 8 }], true, false);
    expect(document.querySelectorAll('clipPath').length).toBe(before);
    chart.destroy();
    expect(el.querySelectorAll('clipPath').length).toBe(0);
  });
});

describe('stacked lines and areas', () => {
  const data = [{ data: [1, 2, 3] }, { data: [10, 10, 10] }];

  for (const type of ['line', 'spline', 'area', 'areaspline']) {
    it(`put the markers and labels of a ${type} on the stacked value`, () => {
      const { chart, el } = render({
        plotOptions: { [type]: { stacking: 'normal', marker: { enabled: true }, dataLabels: { enabled: true } } },
        series: data.map(d => ({ type, ...d })),
      });
      const top = chart.series[1];
      const c = node(chart, 1).querySelector('.katucharts-markers circle, circle.katucharts-marker') as Element;
      expect(+c.getAttribute('cy')!).toBeCloseTo(top.context.yAxis.getPixelForValue(11), 3);
      const label = node(chart, 1).querySelector('.katucharts-data-labels text') ?? el.querySelectorAll('.katucharts-data-labels text')[3];
      expect(label.textContent).toBe('10');
      expect(+label.getAttribute('y')!).toBeCloseTo(top.context.yAxis.getPixelForValue(11) - 10, 0);
    });
  }

  it('draw percent lines as shares', () => {
    const { chart } = render({
      plotOptions: { line: { stacking: 'percent', marker: { enabled: true } } },
      series: [{ type: 'line', data: [1, 1] }, { type: 'line', data: [3, 3] }],
    });
    const y = chart.series[0].context.yAxis;
    const c = node(chart, 0).querySelector('.katucharts-markers circle, circle.katucharts-marker') as Element;
    expect(+c.getAttribute('cy')!).toBeCloseTo(y.getPixelForValue(25), 3);
  });
});

describe('inverted area', () => {
  it('runs down the plot', () => {
    const { chart } = render({ chart: { inverted: true }, series: [{ type: 'area', data: [1, 5, 3] }] });
    const s = chart.series[0].context;
    const d = node(chart).querySelector('path.katucharts-area-line, path[fill="none"]')!.getAttribute('d')!;
    const [x, y] = d.slice(1).split(/[LC]/)[0].split(',').map(Number);
    expect(x).toBeCloseTo(s.yAxis.getPixelForValue(1), 2);
    expect(y).toBeCloseTo(s.xAxis.getPixelForValue(0), 2);
  });
});

describe('hover elements', () => {
  it('do not grow with the number of points', () => {
    const count = (type: string, n: number) =>
      node(render({ series: [{ type, data: Array.from({ length: n }, (_, i) => i % 9) }] }).chart).querySelectorAll('*').length;
    expect(count('area', 400)).toBe(count('area', 40));
    expect(count('scatter', 400) - count('scatter', 40)).toBe(360);
  });

  it('keep one halo and live events on scatter points after a redraw', () => {
    const over: number[] = [];
    const { chart } = render({
      series: [{ type: 'scatter', data: [[1, 1], [2, 2]], point: { events: { mouseOver(this: any) { over.push(this.x); } } } }],
    });
    chart.series[0].setData([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }]);
    expect(node(chart).querySelectorAll('.katucharts-halo').length).toBe(1);
    const points = node(chart).querySelectorAll('circle:not(.katucharts-halo)');
    points[points.length - 1].dispatchEvent(new MouseEvent('mouseover'));
    expect(over).toEqual([3]);
  });
});
