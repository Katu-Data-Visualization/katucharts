// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { all, cleanUp, num, pathNumbers, render, stubTextMeasuring, texts } from './helpers/series';

beforeAll(stubTextMeasuring);
afterEach(cleanUp);

const heatmap = (extra: any = {}, data: any = [[0, 0, 1], [1, 0, 2], [0, 1, 3], [1, 1, 4]]) => render({
  series: [{ type: 'heatmap', data, borderWidth: 0 }], ...extra,
});
const boxes = (el: Element) => all(el, '.katucharts-heatmap-cell').map(c => ({
  cx: num(c, 'x') + num(c, 'width') / 2, cy: num(c, 'y') + num(c, 'height') / 2, w: num(c, 'width'), h: num(c, 'height'),
}));

describe('heatmap cells', () => {
  it('sit on their categories, first row at the bottom unless the axis is reversed', () => {
    const axes = (reversed?: boolean) => ({ xAxis: { categories: ['a', 'b'] }, yAxis: { categories: ['r0', 'r1'], reversed } });
    for (const reversed of [undefined, true]) {
      const { chart, el } = heatmap(axes(reversed));
      const y = chart.yAxes?.[0] ?? chart.yAxis?.[0];
      const [r0, , r1] = boxes(el);
      expect(r0.cy > r1.cy).toBe(!reversed);
      expect(Math.abs(r0.cy - y.getPixelForValue(0))).toBeLessThan(1);
    }
  });

  it('are centred on numeric values and fill the axis', () => {
    const { chart, el } = heatmap({}, [[10, 5, 1], [12, 5, 2], [12, 7, 3]]);
    const x = chart.xAxes?.[0] ?? chart.xAxis?.[0];
    const [a, b] = boxes(el);
    expect(a.cx).toBeCloseTo(x.getPixelForValue(10), 1);
    expect(b.cx).toBeCloseTo(x.getPixelForValue(12), 1);
    expect(b.cx - a.cx).toBeCloseTo(a.w * 2, 1);
  });

  it('respect colsize', () => {
    const { el } = render({ series: [{ type: 'heatmap', colsize: 10, borderWidth: 0, data: [[0, 0, 1], [10, 0, 2]] }] });
    const [a, b] = boxes(el);
    expect(b.cx - a.cx).toBeCloseTo(a.w, 1);
  });

  it('beyond the given categories still get a row', () => {
    const { el } = heatmap({ xAxis: { categories: ['a', 'b'] }, yAxis: { categories: ['only'] } });
    const [r0, , r1] = boxes(el);
    expect(Math.abs(r0.cy - r1.cy)).toBeGreaterThan(20);
  });

  it('do not leave their axis settings behind when the type changes', () => {
    const { chart, el } = heatmap();
    chart.update({ series: [{ type: 'line', data: [1, 5, 3] }] });
    const cfg = (chart.yAxes?.[0] ?? chart.yAxis?.[0]).config;
    const fresh = render({ series: [{ type: 'line', data: [1, 5, 3] }] }).chart;
    const want = (fresh.yAxes?.[0] ?? fresh.yAxis?.[0]).config;
    for (const key of ['startOnTick', 'endOnTick', 'minPadding', 'maxPadding', 'reversed']) expect(cfg[key]).toBe(want[key]);
    expect(all(el, '.katucharts-heatmap-cell')).toHaveLength(0);
  });
});

describe('gantt rows', () => {
  const tasks = [{ name: 'B', y: 1, start: 1, end: 3 }, { name: 'A', y: 0, start: 0, end: 2 }];
  const gantt = (yAxis?: any, data: any = tasks) => render({ chart: { type: 'gantt' }, yAxis, series: [{ type: 'gantt', data }] });
  const barOf = (el: Element, i: number) => all(el, '.katucharts-gantt-bar')[i];
  const mid = (r: Element) => num(r, 'y') + num(r, 'height') / 2;

  it('match the category labels and run top down', () => {
    const { chart, el } = gantt({ categories: ['Design', 'Build'] });
    const y = chart.yAxes?.[0] ?? chart.yAxis?.[0];
    expect(mid(barOf(el, 0))).toBeCloseTo(y.getPixelForValue(1), 1);
    expect(mid(barOf(el, 1))).toBeCloseTo(y.getPixelForValue(0), 1);
    expect(mid(barOf(el, 1))).toBeLessThan(mid(barOf(el, 0)));
  });

  it('are found by name when tasks have no y, and an explicit direction wins', () => {
    const data = [{ name: 'Build', start: 1, end: 3 }, { name: 'Design', start: 0, end: 2 }];
    const { el } = gantt({ categories: ['Design', 'Build'] }, data);
    expect(mid(barOf(el, 1))).toBeLessThan(mid(barOf(el, 0)));
    const up = gantt({ categories: ['Design', 'Build'], reversed: false }, data).el;
    expect(mid(barOf(up, 1))).toBeGreaterThan(mid(barOf(up, 0)));
  });

  it('use y without categories too', () => {
    const { el } = gantt();
    expect(mid(barOf(el, 1))).toBeLessThan(mid(barOf(el, 0)));
  });
});

describe('timeline labels', () => {
  it('stay inside a narrow plot without covering each other', () => {
    const { el } = render({
      chart: { type: 'timeline' },
      series: [{ type: 'timeline', data: ['Company founded', 'First product released', 'International expansion', 'Public offering'].map(name => ({ name })) }],
    }, 320, 300);
    const lines = all(el, '.katucharts-timeline-label');
    expect(lines).toHaveLength(4);
    expect(lines.some(l => l.children.length > 1)).toBe(true);
    for (const l of lines) expect(num(l.children[0], 'x')).toBeGreaterThan(0);
  });
});
