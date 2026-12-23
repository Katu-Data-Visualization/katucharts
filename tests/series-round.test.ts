// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { all, cleanUp, num, pathNumbers, render, stubTextMeasuring, texts } from './helpers/series';

beforeAll(stubTextMeasuring);
afterEach(cleanUp);

const radarPath = (el: Element, sel: string) => all(el, sel).length;

describe('polar charts', () => {
  const polar = (series: any[], extra: any = {}) => render({ chart: { polar: true, ...extra.chart }, yAxis: extra.yAxis, series });

  it('draw cartesian series types as polar shapes, whichever way polar is requested', () => {
    for (const chart of [{ polar: true }, { polar: false, type: 'polar' }]) {
      const { el } = polar([{ type: 'area', data: [1, 2, 3] }, { type: 'line', data: [3, 2, 1] }, { type: 'column', data: [1, 1, 1] }], { chart });
      expect(radarPath(el, '.katucharts-polar-point')).toBe(6);
      expect(all(el, '.katucharts-area-series, .katucharts-line-series')).toHaveLength(0);
    }
  });

  it('start the radius at yAxis.min', () => {
    const { el } = polar([{ type: 'line', data: [50, 100, 75, 100] }], { yAxis: { min: 50, max: 100 } });
    const [a, b] = all(el, '.katucharts-polar-point').map(p => Math.hypot(num(p, 'cx'), num(p, 'cy')));
    expect(a).toBeCloseTo(0);
    expect(b).toBeGreaterThan(50);
  });
});

describe('gauge', () => {
  const needle = (series: any, extra: any = {}) => {
    const { el } = render({ chart: { type: 'gauge' }, yAxis: { min: 0, max: 100 }, ...extra, series: [{ type: 'gauge', ...series }] });
    const path = all(el, '.katucharts-series path').find(p => p.getAttribute('d')!.endsWith('Z') && !p.getAttribute('d')!.includes('A'))!;
    const n = pathNumbers(path.getAttribute('d'));
    return Math.round(Math.atan2((n[2] + n[4]) / 2, -(n[3] + n[5]) / 2) * 180 / Math.PI);
  };

  it('stops at the ends of a partial dial', () => {
    expect(needle({ data: [100] })).toBe(90);
    expect(needle({ data: [130] })).toBe(90);
    expect(needle({ data: [-5] })).toBe(-90);
  });

  it('goes past the end by at most the overshoot', () => {
    expect(needle({ data: [130], overshoot: 5 })).toBe(95);
  });

  it('wraps when asked to and on a full circle', () => {
    expect(needle({ data: [150], wrap: true })).toBe(0);
    expect(needle({ data: [100], wrap: true })).toBe(90);
    expect(needle({ data: [125] }, { pane: { startAngle: 0, endAngle: 360 } })).toBe(90);
  });

  it('uses the chart pane, refined by the series pane', () => {
    const pane = { startAngle: -45, endAngle: 45 };
    expect(needle({ data: [100] }, { pane })).toBe(45);
    expect(needle({ data: [100] }, { pane: [pane] })).toBe(45);
    expect(needle({ data: [100], pane: { endAngle: 60 } }, { pane })).toBe(60);
  });
});

describe('pie', () => {
  it('puts labels on the side of their slice with a negative start angle', () => {
    const { el } = render({ series: [{ type: 'pie', startAngle: -90, data: [{ name: 'Left', y: 1 }, { name: 'Right', y: 1 }, { name: 'Low', y: 2 }] }] });
    const label = all(el, 'text').find(t => t.textContent!.includes('Left'))!;
    expect(label.getAttribute('text-anchor')).toBe('end');
  });

  it('keeps the selected slice when an earlier one is hidden', () => {
    const { chart, el } = render({ series: [{ type: 'pie', allowPointSelect: true, data: [{ name: 'a', y: 1 }, { name: 'b', y: 1 }, { name: 'c', y: 1 }] }] });
    all(el, '.katucharts-pie-slice')[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const s = chart.series?.[0] ?? chart.seriesInstances[0];
    s.data[0].visible = false;
    s.redraw();
    const moved = all(el, '.katucharts-pie-slice').map((p: any) => [p.__data__.data.name, !!p.getAttribute('transform')]);
    expect(moved).toEqual([['b', true], ['c', false]]);
  });
});

describe('bar race', () => {
  const frames = (v: number) => [{ date: '2001', values: [{ name: 'A', value: v }] }, { date: '2002', values: [{ name: 'A', value: v * 2 }] }];
  const race = (data = frames(1.5)) => render({ chart: { type: 'barchartrace' }, series: [{ type: 'barchartrace', autoPlay: false, data }] });
  const controls = (el: Element) => all(el, 'input[type=range]').length;

  it('replaces its data and controls instead of adding to them', () => {
    const { chart, el } = race();
    const s = chart.series?.[0] ?? chart.seriesInstances[0];
    expect(texts(el, '.katucharts-race-value')).toEqual([(1.5).toLocaleString()]);
    s.setData(frames(7), true, false);
    expect(texts(el, '.katucharts-race-value')).toEqual(['7']);
    expect(controls(el)).toBe(1);
    chart.redraw();
    expect(controls(el)).toBe(1);
    chart.destroy();
    expect(controls(el)).toBe(0);
  });

  it('runs one timer however often it is drawn', () => {
    vi.useFakeTimers();
    const { chart } = render({ series: [{ type: 'barchartrace', data: frames(1) }] });
    const running = vi.getTimerCount();
    chart.redraw();
    chart.redraw();
    expect(vi.getTimerCount()).toBeLessThanOrEqual(running);
    chart.destroy();
    vi.useRealTimers();
  });
});
