// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanUp, plot, polyfillSvg, rects, render } from './cartesian-helpers';

beforeAll(polyfillSvg);
afterEach(cleanUp);

/** Bounding box of an `M/L/H/V/Q/A/Z` path with absolute commands. */
function boxOf(d: string) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [, cmd, args] of d.matchAll(/([MLHVQA])([^MLHVQAZ]*)/g)) {
    const n = (args.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
    if (cmd === 'H') xs.push(...n);
    else if (cmd === 'V') ys.push(...n);
    else if (cmd === 'A') { xs.push(n[5]); ys.push(n[6]); } else n.forEach((v, i) => (i % 2 ? ys : xs).push(v));
  }
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, fill: null };
}

/** Rectangles of one series, whatever class the renderer gives them. */
function bars(chart: any, index = 0) {
  const g = chart.series[index].group.node() as HTMLElement;
  const own = rects(g, ':scope > rect');
  if (own.length) return own;
  /** Stacked columns are paths of straight and rounded corners: take their box. */
  const paths = Array.from(g.querySelectorAll('path'));
  if (paths.length && !g.querySelector('rect')) return paths.map(p => boxOf(p.getAttribute('d')!));
  return rects(g, 'rect');
}

describe('dense columns', () => {
  it('stay at least 1px wide', () => {
    const { chart } = render({ series: [{ type: 'column', data: Array.from({ length: 2000 }, (_, i) => 1 + (i % 7)) }] });
    expect(bars(chart).length).toBe(2000);
    expect(bars(chart).every(b => b.w >= 1)).toBe(true);
  });

  it('keep an explicit pointWidth of 0', () => {
    const { chart } = render({ series: [{ type: 'column', pointWidth: 0, data: [1, 2, 3] }] });
    expect(bars(chart).every(b => b.w === 0)).toBe(true);
  });
});

describe('bars on a numeric or date axis', () => {
  const day = 86400000;
  const t0 = Date.UTC(2024, 0, 1);
  const cases: [string, any][] = [
    ['linear', {}],
    ['datetime', { type: 'datetime' }],
  ];
  for (const [name, xAxis] of cases) {
    it(`fit inside the plot on a ${name} axis`, () => {
      const at = (i: number) => (name === 'datetime' ? t0 + i * day : 10 + i);
      const { chart } = render({ xAxis, series: [{ type: 'column', data: [0, 1, 2, 3, 4].map(i => [at(i), 5 + i]) }] });
      const list = bars(chart);
      expect(list[0].x).toBeGreaterThanOrEqual(0);
      expect(list[4].x + list[4].w).toBeLessThanOrEqual(plot(chart).width + 1);
      for (let i = 1; i < 5; i++) expect(list[i].x).toBeGreaterThan(list[i - 1].x + list[i - 1].w);
    });
  }

  it('take their width from the smallest gap', () => {
    const { chart } = render({ series: [{ type: 'column', data: [[0, 1], [10, 2], [11, 3], [12, 4]] }] });
    const list = bars(chart);
    expect(list[1].x + list[1].w).toBeLessThanOrEqual(list[2].x);
    expect(list[2].x + list[2].w).toBeLessThanOrEqual(list[3].x);
  });

  it('leave explicit axis limits alone', () => {
    const { chart } = render({ xAxis: { min: 0, max: 4 }, series: [{ type: 'column', data: [1, 2, 3, 4, 5] }] });
    const { min, max } = chart.xAxis[0].getExtremes();
    expect([min, max]).toEqual([0, 4]);
  });

  it('do not pad the axis of a line', () => {
    const { chart } = render({ xAxis: { type: 'datetime' }, series: [{ type: 'line', data: [[t0, 1], [t0 + day, 2]] }] });
    const { min, max } = chart.xAxis[0].getExtremes();
    expect([+min, +max]).toEqual([t0, t0 + day]);
  });

  it('keep candles and column ranges inside too', () => {
    for (const s of [
      { type: 'candlestick', data: [1, 2, 3].map(i => [t0 + i * day, 5, 8, 3, 6]) },
      { type: 'columnrange', data: [1, 2, 3].map(i => [t0 + i * day, 3, 8]) },
      { type: 'boxplot', data: [1, 2, 3].map(i => ({ x: t0 + i * day, low: 1, q1: 2, median: 3, q3: 4, high: 5 })) },
    ]) {
      const { chart } = render({ xAxis: { type: 'datetime' }, series: [s] });
      const list = bars(chart).filter(b => Number.isFinite(b.x) && b.w > 2);
      expect(list.length, s.type).toBeGreaterThan(0);
      for (const b of list) {
        expect(b.x, s.type).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w, s.type).toBeLessThanOrEqual(plot(chart).width + 1);
      }
    }
  });
});

describe('column grouping', () => {
  const categories = ['a', 'b'];

  it('puts stacks with different names side by side', () => {
    const { chart } = render({
      xAxis: { categories }, plotOptions: { column: { stacking: 'normal' } },
      series: [
        { type: 'column', data: [1, 2], stack: 'm' }, { type: 'column', data: [1, 2], stack: 'm' },
        { type: 'column', data: [3, 4], stack: 'f' },
      ],
    });
    const [a, b, c] = [0, 1, 2].map(i => bars(chart, i)[0]);
    expect(a.x).toBe(b.x);
    expect(c.x).toBeGreaterThanOrEqual(a.x + a.w);
  });

  it('centres the stack labels on their own stack', () => {
    const { chart, el } = render({
      xAxis: { categories }, yAxis: { stackLabels: { enabled: true } }, plotOptions: { column: { stacking: 'normal' } },
      series: [{ type: 'column', data: [1, 2], stack: 'm' }, { type: 'column', data: [3, 4], stack: 'f' }],
    });
    const x = Array.from(el.querySelectorAll('.katucharts-stack-label')).map(l => +l.getAttribute('x')!);
    const [a, b] = [bars(chart, 0)[0], bars(chart, 1)[0]];
    expect(x[0]).toBeCloseTo(a.x + a.w / 2, -0.5);
    expect(x[2]).toBeCloseTo(b.x + b.w / 2, -0.5);
  });

  it('does not add values of different y axes', () => {
    const { chart } = render({
      xAxis: { categories }, yAxis: [{}, { opposite: true }], plotOptions: { column: { stacking: 'normal' } },
      series: [{ type: 'column', data: [1, 2] }, { type: 'column', yAxis: 1, data: [1000, 2000] }],
    });
    expect(chart.yAxis[0].getExtremes().max).toBeLessThan(10);
    const second = bars(chart, 1)[0];
    expect(second.y + second.h).toBeCloseTo(plot(chart).height, 0);
  });

  it('reserves no room for a series that starts hidden', () => {
    const one = render({ xAxis: { categories }, series: [{ type: 'column', data: [1, 2] }] });
    const two = render({
      xAxis: { categories }, series: [{ type: 'column', data: [1, 2] }, { type: 'column', visible: false, data: [1, 2] }],
    });
    expect(bars(two.chart)[0].w).toBe(bars(one.chart)[0].w);
  });

  it('places column ranges side by side unless grouping is off', () => {
    const series = (grouping?: boolean) => [1, 2].map(() => ({ type: 'columnrange', grouping, data: [[1, 5], [2, 6]] }));
    const grouped = render({ xAxis: { categories }, series: series() }).chart;
    expect(bars(grouped, 1)[0].x).toBeGreaterThanOrEqual(bars(grouped, 0)[0].x + bars(grouped, 0)[0].w - 0.01);
    const overlaid = render({ xAxis: { categories }, series: series(false) }).chart;
    expect(bars(overlaid, 1)[0].x).toBe(bars(overlaid, 0)[0].x);
  });
});

describe('inverted charts', () => {
  it('draw columns as horizontal bars', () => {
    const { chart } = render({ chart: { inverted: true }, xAxis: { categories: ['a', 'b'] }, series: [{ type: 'column', data: [2, 4] }] });
    const [a, b] = bars(chart);
    expect(a.x).toBeCloseTo(0, 0);
    expect(b.w).toBeCloseTo(a.w * 2, 0);
    expect(a.y).not.toBe(b.y);
  });

  it('match the bar type', () => {
    const data = { xAxis: { categories: ['a', 'b', 'c'] } };
    const bar = bars(render({ ...data, series: [{ type: 'bar', data: [2, 4, 3] }] }).chart);
    const column = bars(render({ ...data, chart: { inverted: true }, series: [{ type: 'column', data: [2, 4, 3] }] }).chart);
    expect(column.map(({ x, y, w, h }) => [x, y, w, h])).toEqual(bar.map(({ x, y, w, h }) => [x, y, w, h]));
  });

  it('draw candles and boxes between their prices', () => {
    for (const [s, from, to] of [
      [{ type: 'candlestick', data: [[0, 10, 14, 8, 12], [1, 12, 16, 11, 15]] }, 10, 12],
      [{ type: 'boxplot', data: [[1, 2, 3, 4, 5], [2, 3, 4, 6, 7]] }, 2, 4],
    ] as [any, number, number][]) {
      const { chart } = render({ chart: { inverted: true }, series: [s] });
      const y = chart.series[0].context.yAxis;
      const [box] = bars(chart);
      /** The group swaps x and y, so the upright `y` is the horizontal start. */
      expect(box.y, s.type).toBeCloseTo(y.getPixelForValue(from), 3);
      expect(box.h, s.type).toBeCloseTo(y.getPixelForValue(to) - y.getPixelForValue(from), 3);
    }
  });

  it('swap the coordinates of scatter points', () => {
    const { chart } = render({ chart: { inverted: true }, series: [{ type: 'scatter', data: [[1, 10], [2, 20]] }] });
    const s = chart.series[0];
    const c = s.group.node().querySelector('circle:not(.katucharts-halo)');
    expect(+c.getAttribute('cx')).toBeCloseTo(s.context.yAxis.getPixelForValue(10), 3);
    expect(+c.getAttribute('cy')).toBeCloseTo(s.context.xAxis.getPixelForValue(1), 3);
  });
});

describe('waterfall', () => {
  const data = [{ name: 'a', y: 10 }, { name: 'b', y: -4 }, { name: 'Sum', isSum: true }];

  it('joins the bars with horizontal connectors', () => {
    const { el } = render({ xAxis: { type: 'category' }, series: [{ type: 'waterfall', data }] });
    const lines = Array.from(el.querySelectorAll('.katucharts-waterfall-connector'));
    expect(lines.length).toBe(2);
    for (const l of lines) expect(l.getAttribute('y1')).toBe(l.getAttribute('y2'));
  });

  it('labels a sum with its total and leaves the user data alone', () => {
    const own = data.map(d => ({ ...d }));
    const { el } = render({ xAxis: { type: 'category' }, series: [{ type: 'waterfall', dataLabels: { enabled: true }, data: own }] });
    const labels = Array.from(el.querySelectorAll('.katucharts-data-labels text')).map(t => t.textContent);
    expect(labels).toEqual(['10', '-4', '6']);
    expect('y' in own[2]).toBe(false);
  });
});

describe('value labels', () => {
  it('drop floating-point noise', () => {
    const { el } = render({ series: [{ type: 'column', dataLabels: { enabled: true }, data: [0.1 + 0.2, 5] }] });
    expect(el.querySelector('.katucharts-data-labels text')!.textContent).toBe('0.3');
  });

  it('hand the raw value to a formatter', () => {
    const seen: number[] = [];
    render({ series: [{ type: 'column', data: [0.1 + 0.2], dataLabels: { enabled: true, formatter(this: any) { seen.push(this.y); return 'x'; } } }] });
    expect(seen[0]).toBe(0.1 + 0.2);
  });

  it('go below a negative column', () => {
    const { chart, el } = render({ yAxis: { min: -10, max: 10 }, series: [{ type: 'column', dataLabels: { enabled: true }, data: [5, -5] }] });
    const [up, down] = Array.from(el.querySelectorAll('.katucharts-data-labels text')).map(t => +t.getAttribute('y')!);
    const [a, b] = bars(chart);
    expect(up).toBeLessThan(a.y);
    expect(down).toBeGreaterThan(b.y + b.h);
  });
});
