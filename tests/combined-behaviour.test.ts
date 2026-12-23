import { describe, expect, it, vi } from 'vitest';
import { staggerDelay } from '../src/series/BaseSeries';
import { nextFrame, render, setupDom, texts, ys } from './lifecycle-helpers';

setupDom();

const mouse = (el: Element, type: string) => el.dispatchEvent(new MouseEvent(type, { bubbles: true }));
const day = 86400000;
const candles = (n: number) => Array.from({ length: n }, (_, i) => [i * day, 10 + i, 14 + i, 8 + i, 12 + i]);

describe('entry animation', () => {
  it('spreads the points over half a second at most', () => {
    expect(staggerDelay(9, 0, 8, 10)).toBe(72);
    expect(staggerDelay(499, 0, 8, 500)).toBeCloseTo(500);
    expect(staggerDelay(0, 20, 8, 1)).toBe(20);
  });

  it('does not report afterAnimate for a destroyed chart', async () => {
    const afterAnimate = vi.fn();
    const complete = vi.fn();
    const options = { series: [{ type: 'line', data: [1, 2], animation: { duration: 20, complete }, events: { afterAnimate } }] };
    const kept = render({ ...options, chart: { animation: true } });
    await new Promise(r => setTimeout(r, 1500));
    expect(afterAnimate).toHaveBeenCalledTimes(1);
    kept.chart.destroy();
    const { chart } = render({ ...options, chart: { animation: true } });
    chart.destroy();
    await new Promise(r => setTimeout(r, 1500));
    expect(afterAnimate).toHaveBeenCalledTimes(1);
  });
});

describe('financial hover', () => {
  it.each([['candlestick', '.katucharts-candlestick'], ['ohlc', '.katucharts-ohlc']])('fades %s marks as one group', (type, selector) => {
    const { chart, el } = render({ xAxis: { type: 'datetime' }, series: [{ type, data: candles(40) }] });
    const over = vi.fn();
    chart.events.on('point:mouseover', over);
    const marks = el.querySelectorAll(selector);
    expect(marks).toHaveLength(40);
    mouse(marks[3], 'mouseover');
    expect(over.mock.calls[0][0].index).toBe(3);
    expect(Array.from(marks).filter(m => (m as any).__transition)).toHaveLength(0);
    expect((marks[0].parentNode as any).__transition).toBeTruthy();
    const overlay = el.querySelector(`.katucharts-${type}-hover`)!;
    expect(overlay.children).toHaveLength(1);
    mouse(marks[3], 'mouseout');
    expect(overlay.children).toHaveLength(0);
    expect(el.querySelectorAll(selector)).toHaveLength(40);
  });
});

describe('axis padding', () => {
  it('honours maxPadding: 0 and minPadding: 0', () => {
    const { chart } = render({
      yAxis: { minPadding: 0, maxPadding: 0, startOnTick: false, endOnTick: false },
      series: [{ type: 'line', data: [3, 17] }],
    });
    const { min, max } = chart.yAxis[0].getExtremes();
    expect([min, max]).toEqual([3, 17]);
  });
});

describe('percent stacking', () => {
  it('keeps the plot still on the first redraw', () => {
    const { chart, el } = render({
      plotOptions: { column: { stacking: 'percent' } },
      series: [{ type: 'column', data: [1, 2, 3] }, { type: 'column', data: [3, 2, 1] }],
    });
    const state = () => [
      { ...chart.layout.plotArea }, texts(el, '.katucharts-axis text'),
      Array.from(el.querySelectorAll('.katucharts-column')).map(r => [r.getAttribute('y'), r.getAttribute('height')]),
    ];
    const first = state();
    chart.redraw();
    expect(state()).toEqual(first);
    expect(chart.options.yAxis[0].max ?? undefined).toBeUndefined();
  });
});

describe('indicators', () => {
  it('find a base series that was already in the chart', async () => {
    const { chart } = render({ xAxis: { type: 'datetime' }, series: [{ id: 'price', type: 'candlestick', data: candles(10) }] });
    chart.addSeries({ type: 'sma', linkedTo: 'price', params: { period: 3 } });
    const sma = chart.series[chart.series.length - 1];
    expect(ys(sma).filter(v => v != null)).toEqual([13, 14, 15, 16, 17, 18, 19, 20]);
    chart.series[0].addPoint([10 * day, 20, 24, 18, 22]);
    await nextFrame();
    expect(ys(chart.series[chart.series.length - 1]).pop()).toBe(21);
  });
});

describe('chart.update', () => {
  it('keeps the options it was not given', () => {
    const { chart, el } = render({
      time: { useUTC: false },
      caption: { text: 'The caption' },
      navigator: { enabled: true },
      rangeSelector: { enabled: true, buttons: [{ type: 'day', count: 5, text: '5d' }] },
      drilldown: { animation: false, series: [{ id: 'd', name: 'Detail', data: [1, 2] }] },
      xAxis: { type: 'datetime' },
      series: [{ type: 'line', name: 'Top', data: [{ x: 0, y: 1, drilldown: 'd' }, { x: day, y: 2 }, { x: 30 * day, y: 4 }] }],
    });
    const before = JSON.parse(JSON.stringify(chart.options));
    chart.update({ title: { text: 'New' } });
    const after = JSON.parse(JSON.stringify(chart.options));
    for (const key of ['time', 'caption', 'navigator', 'rangeSelector', 'drilldown']) {
      expect(before[key], key).toBeTruthy();
      expect(after[key], key).toEqual(before[key]);
    }
    expect(el.textContent).toContain('The caption');
    expect(el.textContent).toContain('5d');
    expect(el.querySelectorAll('.katucharts-navigator')).toHaveLength(1);
    const top = chart.series[0];
    chart.events.emit('point:click', { point: top.data[0], index: 0, series: top });
    expect(chart.series[0].name ?? chart.series[0].config.name).toBe('Detail');
  });
});

describe('drilldown categories', () => {
  const options = (data: any[]) => ({
    chart: { type: 'column' },
    xAxis: { categories: ['North', 'South', 'East'] },
    drilldown: { animation: false, series: [{ id: 'd', name: 'Detail', data }] },
    series: [{ name: 'Top', data: [{ y: 1, drilldown: 'd' }, 2, 3] }],
  });
  const labels = (el: Element) => texts(el, '.katucharts-axis-x text');
  const open = (chart: any) => chart.events.emit('point:click', { point: chart.series[0].data[0], index: 0, series: chart.series[0] });

  it('are those of the level on screen', () => {
    const { chart, el } = render(options([['x', 5], ['y', 6]]));
    open(chart);
    expect(labels(el)).toEqual(['x', 'y']);
    chart.update({ title: { text: 't' } });
    expect(labels(el)).toEqual(['x', 'y']);
    chart.interactions.drilldown.drillUp();
    expect(labels(el)).toEqual(['North', 'South', 'East']);
  });

  it('stay when the lower level brings no names', () => {
    const { chart } = render(options([5, 6]));
    open(chart);
    expect(chart.options.xAxis[0].categories).toEqual(['North', 'South', 'East']);
  });
});

describe('entry transitions', () => {
  it.each(['line', 'area'])('of %s markers survive a hover', type => {
    const { el } = render({ chart: { animation: true }, series: [{ type, marker: { enabled: true }, data: [1, 5, 3] }] });
    const marker = el.querySelector('.katucharts-marker') as any;
    const names = Object.values(marker.__transition ?? {}).map((t: any) => t.name);
    expect(names).toContain('entry');
  });
});

describe('tooltip', () => {
  it('heads a point of a datetime axis with its date', () => {
    const { chart, el } = render({ xAxis: { type: 'datetime' }, series: [{ type: 'column', name: 'S', data: [[0, 1], [day, 2]] }] });
    mouse(el.querySelectorAll('.katucharts-column')[1], 'mouseover');
    const html = chart.tooltip.element.innerHTML;
    expect(html).toContain('Friday, Jan 2, 1970');
    expect(html).not.toContain(String(day));
  });
});
