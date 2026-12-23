// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { StreamAdapter } from '../src/streaming/StreamAdapter';
import { nextFrame, render, setupDom, texts, ys } from './lifecycle-helpers';

setupDom();

const yMax = (chart: any, i = 0) => chart.yAxis[i].getExtremes().max;
const xRange = (chart: any) => {
  const { min, max } = chart.xAxis[0].getExtremes();
  return [min, max];
};

describe('data changes rescale the axes', () => {
  it('setData', () => {
    const { chart } = render({ chart: { type: 'column' }, series: [{ data: [1, 2, 3] }] });
    chart.series[0].setData([{ x: 0, y: 5 }, { x: 1, y: 500 }, { x: 2, y: 20 }]);
    expect(yMax(chart)).toBeGreaterThanOrEqual(500);
  });

  it('addPoint with a shift moves the x window along', () => {
    const { chart } = render({ series: [{ type: 'line', data: [0, 10, 20] }] });
    for (let i = 3; i < 8; i++) chart.series[0].addPoint({ x: i, y: i * 10 }, true, true);
    const [min, max] = xRange(chart);
    expect(min).toBeGreaterThan(3);
    expect(max).toBeGreaterThanOrEqual(7);
    expect(yMax(chart)).toBeGreaterThanOrEqual(70);
  });

  it('addPoints and removePoint', () => {
    const { chart } = render({ series: [{ type: 'line', data: [1, 2, 3] }] });
    chart.series[0].addPoints([[3, 90], [4, 4]]);
    expect(yMax(chart)).toBeGreaterThanOrEqual(90);
    chart.series[0].removePoint(3);
    expect(yMax(chart)).toBeLessThan(10);
  });

  it('without a redraw nothing is drawn until the next one', () => {
    const redraw = vi.fn();
    const { chart, el } = render({ chart: { events: { redraw } }, series: [{ type: 'column', data: [1, 2, 3] }] });
    chart.series[0].addPoint(400, false);
    expect(redraw).not.toHaveBeenCalled();
    expect(el.querySelectorAll('.katucharts-column')).toHaveLength(3);
    expect(ys(chart.series[0])).toEqual([1, 2, 3, 400]);
    chart.redraw();
    expect(yMax(chart)).toBeGreaterThanOrEqual(400);
    expect(el.querySelectorAll('.katucharts-column')).toHaveLength(4);
  });

  it('keeps the range the user zoomed to', () => {
    const { chart } = render({ series: [{ type: 'line', data: [1, 2, 3, 4, 5, 6] }] });
    chart.xAxis[0].setExtremes(1, 3);
    chart.series[0].addPoint(500);
    expect(xRange(chart)).toEqual([1, 3]);
  });

  it('draws a burst of changes once at once and once in the next frame', async () => {
    const redraw = vi.fn();
    const { chart } = render({ chart: { events: { redraw } }, series: [{ type: 'line', data: [1, 2, 3] }] });
    for (let i = 0; i < 50; i++) chart.series[0].addPoint(i);
    await nextFrame();
    expect(redraw).toHaveBeenCalledTimes(2);
    expect(yMax(chart)).toBeGreaterThanOrEqual(49);
  });

  it('a draw handler that changes the data does not loop', async () => {
    let chart: any;
    const redraw = vi.fn(() => chart?.series[0].addPoint(1));
    ({ chart } = render({ chart: { events: { redraw } }, series: [{ type: 'line', data: [1, 2, 3] }] }));
    chart.series[0].addPoint(4);
    await nextFrame();
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(ys(chart.series[0])).toEqual([1, 2, 3, 4, 1]);
  });

  it('gives points beyond the categories a band of their own', () => {
    const { chart } = render({ xAxis: { categories: ['a', 'b'] }, series: [{ type: 'column', data: [1, 2] }] });
    chart.series[0].addPoint(3);
    const pixels = [0, 1, 2].map(x => chart.xAxis[0].getPixelForValue(x));
    expect(pixels[2]).toBeGreaterThan(pixels[1]);
  });
});

describe('data changes read values like the initial data', () => {
  it('numbers, strings and arrays', () => {
    const { chart } = render({ series: [{ type: 'line', data: [1, 2, 3] }] });
    const [series] = chart.series;
    series.setData([5, '50', null, [7, 20]]);
    expect(series.data.map((p: any) => [p.x, p.y])).toEqual([[0, 5], [1, 50], [1, null], [7, 20]]);
    series.addPoint(9);
    expect(series.data.at(-1)).toMatchObject({ x: 8, y: 9 });
    series.addPoints([10, [20, 11], 12]);
    expect(series.data.slice(-3).map((p: any) => p.x)).toEqual([9, 20, 21]);
  });

  it('steps by pointInterval', () => {
    const { chart } = render({ series: [{ type: 'line', pointStart: 100, pointInterval: 10, data: [1, 2] }] });
    chart.series[0].addPoint(3);
    expect(chart.series[0].data.at(-1).x).toBe(120);
  });

  it('keeps the caller\'s complete point objects', () => {
    const { chart } = render({ series: [{ type: 'line', data: [1] }] });
    const point = { x: 0, y: 4, custom: 1 };
    const data = [point];
    chart.series[0].setData(data);
    expect(chart.series[0].data[0]).toBe(point);
    chart.series[0].addPoint(5);
    expect(data).toHaveLength(1);
  });

  it('name and value pairs of a pie', () => {
    const { chart, el } = render({ series: [{ type: 'pie', data: [['A', 1], ['B', 2]] }] });
    chart.series[0].setData([['A', 4], ['B', 5], ['C', 6]], true, false);
    expect(chart.series[0].data.map((p: any) => [p.name, p.y])).toEqual([['A', 4], ['B', 5], ['C', 6]]);
    expect(el.querySelectorAll('.katucharts-series path').length).toBeGreaterThanOrEqual(3);
  });

  it('cells of a heatmap', () => {
    const { chart } = render({ series: [{ type: 'heatmap', data: [[0, 0, 1], [1, 0, 2]] }] });
    const shape = Object.keys(chart.series[0].data[0]).sort();
    chart.series[0].setData([[0, 0, 5], [1, 0, 6]]);
    expect(Object.keys(chart.series[0].data[0]).filter(k => shape.includes(k)).sort()).toEqual(shape);
  });
});

describe('series that derive what they draw', () => {
  const candle = (v: number, x: number) => ({ x, open: v, high: v, low: v, close: v });

  it('renko rebuilds its bricks', () => {
    const { chart, el } = render({ series: [{ type: 'renko', brickSize: 10, data: [100, 110, 120].map(candle) }] });
    chart.series[0].setData([100, 110, 120, 130, 140, 150].map(candle), true, false);
    expect(el.querySelectorAll('.katucharts-series rect')).toHaveLength(5);
    chart.series[0].addPoint(candle(160, 6), true, false, false);
    expect(chart.series[0].getDataExtents().yMax).toBe(160);
  });

  it('heikin-ashi averages the same input to the same values', () => {
    const ohlc = [[0, 10, 14, 8, 12], [1, 12, 18, 11, 17], [2, 17, 19, 12, 13]]
      .map(([x, open, high, low, close]) => ({ x, open, high, low, close }));
    const { chart } = render({ series: [{ type: 'heikinashi', data: ohlc }] });
    const closes = () => chart.series[0].data.map((p: any) => p.close);
    const first = closes();
    chart.series[0].setData(ohlc);
    expect(closes()).toEqual(first);
    chart.series[0].addPoint({ x: 3, open: 13, high: 15, low: 12, close: 14 });
    const four = closes();
    expect(four.slice(0, 3)).toEqual(first);
    chart.setSize(700, 400);
    expect(closes()).toEqual(four);
  });

  it('indicators follow their series', () => {
    const { chart } = render({
      series: [{ type: 'line', id: 'main', data: [1, 2, 3, 4] }, { type: 'sma', linkedTo: 'main', params: { period: 2 } }],
    });
    chart.series[0].setData([10, 20, 30, 40]);
    expect(ys(chart.series[1]).filter(y => y != null)).toEqual([15, 25, 35]);
  });
});

describe('drawing after a legend toggle', () => {
  it('keeps the ticks of every axis its own', () => {
    const { chart, el } = render({
      yAxis: [{}, { opposite: true }],
      series: [{ data: [1, 2, 3] }, { yAxis: 1, data: [4000, 5000, 1000] }, { data: [2, 2, 2] }],
    });
    chart.series[2].hide();
    const values = texts(el.querySelector('.katucharts-axis-y')!, '.tick text').map(t => parseFloat(t!));
    expect(Math.max(...values)).toBeLessThan(10);
  });

  it('draws one label per plot line', () => {
    const { chart, el } = render({
      yAxis: { plotLines: [{ value: 2, label: { text: 'goal' } }] },
      series: [{ data: [1, 2, 3] }, { data: [3, 2, 1] }],
    });
    chart.series[1].hide();
    chart.series[1].show();
    expect(texts(el, 'text').filter(t => t === 'goal')).toHaveLength(1);
  });
});

describe('streaming into a series without addPoints', () => {
  it('adds every point once and redraws once per message', () => {
    const socket = new EventTarget();
    const added: [number, boolean | undefined][] = [];
    StreamAdapter.fromWebSocket(socket as any, { addPoint: (p, redraw) => { added.push([p.y as number, redraw]); } }, raw => raw);
    socket.dispatchEvent(new MessageEvent('message', { data: '[{"y":1},{"y":2},{"y":3}]' }));
    expect(added).toEqual([[1, false], [2, false], [3, true]]);
  });
});
