// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { all, cleanUp, render, stubTextMeasuring } from './helpers/series';
import { ExportModule } from '../src/export/Export';

beforeAll(stubTextMeasuring);
afterEach(cleanUp);

/** Error bars drawn as one line: a null lifts the pen between the bars. */
const bars = [[0, 1], [0, 3], null, [1, 2], [1, 4]];
const strokes = (el: Element, cls = '.katucharts-line') =>
  (all(el, cls)[0].getAttribute('d')!.match(/M/g) ?? []).length;

describe('a null between points with their own x', () => {
  it.each(['line', 'spline'])('breaks a %s', type => {
    expect(strokes(render({ series: [{ type, data: bars }] }).el)).toBe(2);
  });

  it.each(['area', 'areaspline'])('breaks an %s', type => {
    const { el } = render({ series: [{ type, data: [[10, 1], [20, 3], null, [30, 2], [40, 4]] }] });
    const paths = all(el, '.katucharts-series path').map(p => p.getAttribute('d') ?? '');
    expect(paths.some(d => (d.match(/M/g) ?? []).length === 2)).toBe(true);
  });

  it('is joined when connectNulls is set', () => {
    expect(strokes(render({ series: [{ type: 'line', connectNulls: true, data: bars }] }).el)).toBe(1);
  });

  it('does not widen the x axis', () => {
    const data = [[1000, 1], [1010, 3], null, [1020, 2]];
    const range = (d: any[]) => { const a = render({ series: [{ type: 'line', data: d }] }).chart.xAxis[0]; const e = a.getExtremes(); return [e.min, e.max]; };
    expect(range(data)).toEqual(range(data.filter(Boolean)));
  });

  it('keeps working after setData and addPoint', () => {
    const { chart, el } = render({ series: [{ type: 'line', data: [[1000, 1], [1010, 2]] }] });
    const series = chart.series[0];
    series.addPoint(null, false);
    series.addPoint([1020, 3], true, false, false);
    expect(series.data.map((p: any) => [p.x, p.y])).toEqual([[1000, 1], [1010, 2], [1010, null], [1020, 3]]);
    expect(strokes(el)).toBe(2);
    series.setData(bars, true, false);
    expect(strokes(el)).toBe(2);
  });

  it('still takes the next index when points have no x', () => {
    const { chart } = render({ series: [{ type: 'line', data: [1, 2] }] });
    chart.series[0].addPoint(null);
    chart.series[0].addPoint(4);
    expect(chart.series[0].data.map((p: any) => p.x)).toEqual([0, 1, 2, 3]);
  });

  it('adds no row to the exported table', () => {
    const { chart } = render({ series: [{ type: 'line', name: 'a', data: [[10, 1], null, [20, 2]] }] });
    expect(ExportModule.getDataRows(chart.series).slice(1).map(r => r[1])).toEqual([1, 2]);
  });
});
