// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { all, cleanUp, num, render, stubTextMeasuring, texts } from './helpers/series';
import '../src/finance';

beforeAll(stubTextMeasuring);
afterEach(cleanUp);

const DAY = 864e5;

describe('polar series', () => {
  const polar = (series: any[], extra: any = {}) => render({
    xAxis: { categories: ['N', 'E', 'S', 'W'] }, ...extra, chart: { polar: true }, series,
  });
  const columns = (...sets: number[][]) => sets.map(data => ({ type: 'column', data }));
  const stacked = (stacking: string) => ({ plotOptions: { series: { stacking } } });
  const rim = (el: Element) => num(el.querySelector('.katucharts-polar-grid circle')!, 'r');

  /** Radii and clockwise angles from the top (degrees) covered by every column, by series. */
  const sectors = (el: Element) => all(el, '.katucharts-series').map(s => all(s, '.katucharts-polar-bar').map(bar => {
    const d = bar.getAttribute('d')!;
    const points = [...d.matchAll(/A[^A-Z]*?,(-?[\d.e-]+),(-?[\d.e-]+)(?=[A-Z])/g), ...d.matchAll(/[ML](-?[\d.e-]+),(-?[\d.e-]+)/g)]
      .map(m => [Number(m[1]), Number(m[2])]);
    const radii = points.map(([x, y]) => Math.hypot(x, y));
    const outer = Math.max(...radii);
    const angles = points.filter((_, i) => radii[i] > outer - 0.1).map(([x, y]) => Math.atan2(x, -y) * 180 / Math.PI);
    return { inner: Math.min(...radii), outer, from: Math.min(...angles), to: Math.max(...angles) };
  }));

  it('put a single column around its spoke', () => {
    const [[north]] = sectors(polar(columns([1, 2, 3, 4])).el);
    expect(north.from).toBeCloseTo(-north.to, 1);
    expect(north.to).toBeGreaterThan(35);
  });

  it('put a column placed between two spokes after its own', () => {
    const [[north]] = sectors(polar([{ type: 'column', pointPlacement: 'between', data: [1, 2, 3, 4] }]).el);
    expect((north.from + north.to) / 2).toBeCloseTo(45, 1);
  });

  it('put the columns of several series side by side', () => {
    const [[a], [b], [c]] = sectors(polar(columns([1, 1, 1, 1], [4, 5, 4, 3], [2, 2, 2, 2])).el);
    expect(a.to).toBeLessThan(b.from);
    expect(b.to).toBeLessThan(c.from);
    expect(b.from).toBeCloseTo(-b.to, 1);
  });

  it('close the room of a hidden series and overlay without grouping', () => {
    const { chart, el } = polar(columns([1, 1, 1, 1], [4, 5, 4, 3]));
    chart.series[0].hide();
    expect(sectors(el)[1][0].from).toBeLessThan(-35);

    const overlaid = polar(columns([4, 5, 4, 3], [1, 1, 1, 1]), { plotOptions: { column: { grouping: false } } }).el;
    expect(sectors(overlaid)[0][0].from).toBeLessThan(-35);
    expect(sectors(overlaid)[1][0].from).toBeLessThan(-20);
  });

  it('give a stack one place', () => {
    const [[a], [b], [c]] = sectors(polar(columns([1, 1, 1, 1], [2, 2, 2, 2], [3, 3, 3, 3]).map((s, i) =>
      (i < 2 ? { ...s, stacking: 'normal' } : s))).el);
    expect(a.to).toBeLessThan(0);
    expect(b.to).toBeLessThan(0);
    expect(b.inner).toBeCloseTo(a.outer, 1);
    expect(c.from).toBeGreaterThan(0);
  });

  it('fill every sector when stacked to 100%', () => {
    const { el } = polar(columns([1, 20, 3, 4], [4, 30, 2, 1]), stacked('percent'));
    const [first, second] = sectors(el);
    second.forEach(s => expect(s.outer).toBeCloseTo(rim(el), 1));
    expect(first[0].outer).toBeCloseTo(rim(el) * 0.2, 1);
    expect(first[1].outer).toBeCloseTo(rim(el) * 0.4, 1);
    expect(texts(el, '.katucharts-polar-ticks text')).toEqual(['50', '100']);
  });

  it('draw negative columns inwards from zero', () => {
    const { el } = polar(columns([1, -2, 3, -4]));
    const [[one, minusTwo, , minusFour]] = sectors(el);
    expect(minusTwo.outer).toBeCloseTo(one.inner, 1);
    expect(minusFour.outer - minusFour.inner).toBeCloseTo(2 * (minusTwo.outer - minusTwo.inner), 1);
    expect(minusFour.inner).toBeGreaterThan(0);
  });

  it.each(['area', 'line'])('stack %s series', type => {
    const { el } = polar([{ type, data: [1, 2, 3, 4] }, { type, data: [1, 2, 3, 4] }], stacked('normal'));
    const radii = all(el, '.katucharts-polar-point').map(p => Math.hypot(num(p, 'cx'), num(p, 'cy')));
    [0, 1, 2, 3].forEach(i => expect(radii[i + 4]).toBeCloseTo(radii[i] * 2, 3));
  });

  it('draw no invalid path for a hidden series', () => {
    const { el } = polar([{ type: 'area', visible: false, data: [1, 2, 3, 4] }, { type: 'column', visible: false, data: [1, 2, 3, 4] }, { type: 'line', data: [1, null, 3, 4] }]);
    expect(el.innerHTML).not.toMatch(/NaN|undefined/);
  });
});

describe('treemap drill', () => {
  const cells = (el: Element) => all(el, '.katucharts-treemap-cell');
  const click = (target: Element) => target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const named = (el: Element, name: string) => cells(el).find((c: any) => c.__data__.data.name === name)!;
  const flat = [
    { id: 'A', name: 'A' }, { id: 'B', name: 'B' },
    { name: 'a1', parent: 'A', value: 1 }, { name: 'a2', parent: 'A', value: 3 }, { name: 'b1', parent: 'B', value: 2 },
  ];
  const nested = [{ name: 'A', children: [{ name: 'a1', value: 1 }, { name: 'a2', value: 3 }] }, { name: 'B', value: 2 }];

  it.each([['parent rows', flat], ['nested children', nested]])('fills the plot from %s, and goes back', (_, data) => {
    const { el } = render({ series: [{ type: 'treemap', allowDrillToNode: true, data }] });
    click(named(el, 'A'));
    expect(el.innerHTML).not.toContain('NaN');
    const area = (c: Element) => num(c, 'width') * num(c, 'height');
    expect(area(named(el, 'a2')) / area(named(el, 'a1'))).toBeCloseTo(3, 0);
    expect(area(named(el, 'a1'))).toBeGreaterThan(1000);

    click(all(el, '.katucharts-treemap-breadcrumbs text')[0]);
    expect(cells(el).map((c: any) => c.__data__.data.name).sort()).toEqual(['A', 'B']);
    expect(all(el, '.katucharts-treemap-breadcrumbs')).toHaveLength(0);
  });
});

describe('marks on an x axis with an explicit range', () => {
  const ohlc = Array.from({ length: 30 }, (_, i) => [i * DAY, 10, 14, 8, 12]);
  const range = { min: 5 * DAY, max: 10 * DAY };
  const draw = (type: string, xAxis: any, extra: any = {}) => {
    const data = type === 'columnrange' ? ohlc.map(([x, , high, low]) => [x, low, high])
      : type === 'volume' ? ohlc.map(([x, , y]) => [x, y]) : ohlc;
    return render({ xAxis: { type: 'datetime', ...xAxis }, chart: extra.chart, series: [{ type, data, ...extra.series }] });
  };

  it.each(['candlestick', 'ohlc', 'columnrange', 'volume'])('are cut at the plot edge (%s)', type => {
    const { chart, el } = draw(type, range);
    const marks = el.querySelector(`.katucharts-${type}-marks`)!;
    const clip = el.querySelector(marks.getAttribute('clip-path')!.slice(4, -1))!.querySelector('rect')!;
    expect(num(clip, 'x')).toBe(0);
    expect(num(clip, 'width')).toBe(chart.layout.plotArea.width);
  });

  it('are cut at the top and bottom when inverted', () => {
    const { chart, el } = draw('candlestick', range, { chart: { inverted: true } });
    const clip = el.querySelector('.katucharts-series clipPath rect')!;
    expect([num(clip, 'y'), num(clip, 'height')]).toEqual([0, chart.layout.plotArea.height]);
  });

  it('are left whole on an automatic range or with clip: false', () => {
    expect(draw('candlestick', {}).el.querySelector('[clip-path*="range-clip"]')).toBeNull();
    expect(draw('candlestick', range, { series: { clip: false } }).el.querySelector('[clip-path*="range-clip"]')).toBeNull();
  });

  it('leave no label where the candle is cut away', () => {
    const { el } = draw('candlestick', range, { series: { dataLabels: { enabled: true } } });
    expect(all(el, '.katucharts-candlestick-label')).toHaveLength(6);
  });
});

describe('gantt rows without categories', () => {
  it('start at the lowest one used', () => {
    const { chart, el } = render({
      xAxis: { type: 'datetime' },
      series: [{ type: 'gantt', data: [1, 2, 3].map(y => ({ name: `T${y}`, start: y * DAY, end: (y + 3) * DAY, y })) }],
    }, 600, 320);
    const row = chart.layout.plotArea.height / 3;
    all(el, '.katucharts-gantt-bar').forEach((bar, i) =>
      expect(num(bar, 'y') + num(bar, 'height') / 2).toBeCloseTo((i + 0.5) * row, 3));
  });
});

describe('inverted timeline', () => {
  it('keeps wrapped labels inside the plot', () => {
    const long = '1951: First dogs in space and some more words';
    const { chart, el } = render({
      chart: { type: 'timeline', inverted: true },
      series: [{ type: 'timeline', data: [{ name: 'First dogs in space ever', label: long }, { name: 'B' }, { name: 'Last dogs in space ever', label: long }] }],
    }, 320, 360);
    const lines = all(el, '.katucharts-timeline-label').map(l => all(l, 'tspan').map(t => num(t, 'y')));
    expect(lines[0].length).toBeGreaterThan(3);
    expect(lines[0][0]).toBeGreaterThan(8);
    expect(lines[2][lines[2].length - 1]).toBeLessThan(chart.layout.plotArea.height - 8);
  });
});
