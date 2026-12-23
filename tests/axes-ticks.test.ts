import { describe, it, expect, afterEach } from 'vitest';
import KatuCharts from '../src/index';
import { niceTicks } from '../src/axis/Axis';
import { timeTicksByInterval } from '../src/axis/timeTicks';

// jsdom has no SVG layout; text measuring only needs some box.
(globalThis as any).SVGElement.prototype.getBBox ??= () => ({ x: 0, y: 0, width: 10, height: 10 });
(globalThis as any).SVGElement.prototype.getScreenCTM ??= () => null;
(globalThis as any).SVGElement.prototype.getComputedTextLength ??= () => 10;

const DAY = 864e5;
let chart: any;
let el: HTMLElement;

function render(options: any, width = 600, height = 300): any {
  el = document.createElement('div');
  document.body.appendChild(el);
  chart = KatuCharts.chart(el, {
    ...options,
    chart: { animation: false, width, height, ...options.chart },
    plotOptions: { series: { animation: false } },
  });
  return chart;
}
afterEach(() => { chart?.destroy(); el?.remove(); chart = null; });

const labels = (axis: string, index = 0) =>
  [...el.querySelectorAll(`.katucharts-axis-${axis}[data-axis-index="${index}"] .tick text`)].map(t => t.textContent);
const gridCount = () => el.querySelectorAll('.katucharts-grid line').length;
const count = (selector: string) => el.querySelectorAll(selector).length;
const legendClick = (i: number) => el.querySelectorAll('.katucharts-legend-item')[i].dispatchEvent(new MouseEvent('click', { bubbles: true }));

describe('value axis ticks', () => {
  it.each([
    ['automatic ticks', {}, [50, 216, 95]],
    ['tickPositions', { tickPositions: [0, 15, 30] }, [1, 2, 30]],
    ['tickInterval', { tickInterval: 25 }, [-37, 40, 88]],
    ['tickAmount', { tickAmount: 4 }, [3, 8, 21]],
  ])('draws one grid line per label with %s', (_name, yAxis, data) => {
    render({ yAxis, series: [{ data }] });
    expect(gridCount()).toBe(labels('y').length);
    expect(gridCount()).toBeGreaterThan(2);
  });

  it('places tickInterval ticks on its multiples and rounds the range out to them', () => {
    render({ yAxis: { tickInterval: 100 }, series: [{ data: [49.9, 71.5, 216.4, 54.4] }] });
    expect(labels('y')).toEqual(['0', '100', '200', '300']);
    expect(chart.yAxis[0].getExtremes()).toMatchObject({ min: 0, max: 300 });
  });

  it('includes zero when negative data has a tickInterval', () => {
    render({ yAxis: { tickInterval: 25 }, series: [{ data: [-37, 40, 88] }] });
    expect(labels('y')).toEqual(['-50', '-25', '0', '25', '50', '75', '100']);
  });

  it('keeps an explicit min and starts at the first multiple above it', () => {
    render({ yAxis: { tickInterval: 25, min: 10, max: 90 }, series: [{ data: [20, 80] }] });
    expect(labels('y')).toEqual(['25', '50', '75']);
    expect(chart.yAxis[0].getExtremes()).toMatchObject({ min: 10, max: 90 });
  });

  it('keeps x ticks inside the data range', () => {
    render({ xAxis: { tickInterval: 2 }, series: [{ data: [[1, 1], [9, 2]] }] });
    expect(labels('x')).toEqual(['2', '4', '6', '8']);
  });

  it('extends the range to tickPositions', () => {
    render({ yAxis: { tickPositions: [0, 50, 100] }, series: [{ data: [10, 20, 98] }] });
    expect(labels('y')).toEqual(['0', '50', '100']);
    expect(chart.yAxis[0].getExtremes()).toMatchObject({ min: 0, max: 100 });
  });

  it('lets explicit min and max win over tickPositions', () => {
    render({ yAxis: { tickPositions: [0, 50, 100], min: 20, max: 80 }, series: [{ data: [30, 60] }] });
    expect(labels('y')).toEqual(['50']);
    expect(chart.yAxis[0].getExtremes()).toMatchObject({ min: 20, max: 80 });
  });

  it('uses whole numbers with allowDecimals: false', () => {
    render({ yAxis: { allowDecimals: false }, series: [{ data: [0, 1, 2] }] }, 600, 500);
    expect(labels('y').every(t => /^\d+$/.test(t!))).toBe(true);
    expect(new Set(labels('y')).size).toBe(labels('y').length);
    expect(niceTicks(0, 23, 9, false).every(Number.isInteger)).toBe(true);
  });

  it('labels very small values', () => {
    render({ series: [{ data: [1e-7, 3e-7] }] });
    expect(new Set(labels('y')).size).toBe(labels('y').length);
  });

  it('honours maxPadding: 0', () => {
    render({ xAxis: { maxPadding: 0, minPadding: 0 }, series: [{ data: [[1, 1], [9, 2]] }] });
    expect(chart.xAxis[0].getExtremes()).toMatchObject({ min: 1, max: 9 });
  });

  it('returns to the same axis after hiding and showing a series', () => {
    render({ series: [{ data: [29.9, 71.5, 216.4] }, { data: [83.6, 78.8, 98.5] }] });
    const before = { extremes: chart.yAxis[0].getExtremes(), ticks: labels('y'), grid: gridCount() };
    legendClick(0);
    legendClick(0);
    expect({ extremes: chart.yAxis[0].getExtremes(), ticks: labels('y'), grid: gridCount() }).toEqual(before);
  });

  it('keeps labels.step after a legend toggle', () => {
    render({ xAxis: { categories: ['a', 'b', 'c', 'd'], labels: { step: 2 } }, series: [{ data: [1, 2, 3, 4] }, { data: [1, 2, 3, 4] }] });
    legendClick(0);
    legendClick(0);
    expect(labels('x')).toEqual(['a', 'c']);
  });
});

describe('several axes', () => {
  const options = {
    yAxis: [{ title: { text: 'One' } }, { title: { text: 'Two' } }],
    series: [{ data: [1, 2] }, { yAxis: 1, data: [1000, 2000] }],
  };

  it('places axes of the same side next to each other', () => {
    render(options);
    const x = (i: number) => el.querySelector(`.katucharts-axis-y[data-axis-index="${i}"]`)!.getAttribute('transform');
    expect(x(0)).toBeNull();
    expect(parseFloat(x(1)!.match(/translate\((-?[\d.]+)/)![1])).toBeLessThan(-40);
  });

  it('uses a configured offset as it is', () => {
    render({ ...options, yAxis: [{}, { offset: 70 }] });
    expect(el.querySelector('.katucharts-axis-y[data-axis-index="1"]')!.getAttribute('transform')).toBe('translate(-70,0)');
  });

  it('keeps stock panes at the plot edge', () => {
    render({ ...options, yAxis: [{ height: '60%' }, { top: '65%', height: '35%' }] });
    expect(el.querySelector('.katucharts-axis-y[data-axis-index="1"]')!.getAttribute('transform')).toBeNull();
  });

  it('keeps the values of each axis after a legend toggle', () => {
    render(options);
    const before = [labels('y', 0), labels('y', 1)];
    legendClick(1);
    legendClick(1);
    expect([labels('y', 0), labels('y', 1)]).toEqual(before);
  });

  it('shows the title of an opposite axis beside it', () => {
    render({ yAxis: [{}, { opposite: true, title: { text: 'Rainfall' } }], series: [{ data: [1, 2] }, { yAxis: 1, data: [10, 20] }] });
    const x = parseFloat(el.querySelector('.katucharts-axis-title')!.getAttribute('x')!);
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(100);
  });
});

describe('plot lines and bands', () => {
  const jan = (d: number) => Date.UTC(2024, 0, d);
  it.each([
    ['datetime', { type: 'datetime', plotLines: [{ value: jan(2) }], plotBands: [{ from: jan(2), to: jan(3) }] }, [[jan(1), 1], [jan(10), 2]]],
    ['category', { categories: ['a', 'b', 'c'], plotLines: [{ value: 1 }], plotBands: [{ from: 0.5, to: 2.5 }] }, [1, 2, 3]],
    ['logarithmic', { type: 'logarithmic', plotLines: [{ value: 10 }], plotBands: [{ from: 0, to: 5 }] }, [[1, 1], [1000, 2]]],
  ])('are drawn on a %s axis', (_type, xAxis, data) => {
    render({ xAxis, series: [{ data }] });
    expect(count('.katucharts-plot-line')).toBe(1);
    expect(count('.katucharts-plot-band')).toBe(1);
  });

  it('span whole categories', () => {
    render({ xAxis: { categories: ['a', 'b', 'c', 'd'], plotBands: [{ from: 1.5, to: 3.5 }] }, series: [{ data: [1, 2, 3, 4] }] });
    const band = el.querySelector('.katucharts-plot-band')!;
    expect(parseFloat(band.getAttribute('width')!)).toBeCloseTo(chart.plotWidth / 2);
    expect(parseFloat(band.getAttribute('x')!)).toBeCloseTo(chart.plotWidth / 2);
  });

  it('follow the axis after a legend toggle, with a single label', () => {
    render({ yAxis: { plotLines: [{ value: 5, label: { text: 'Limit' } }] }, series: [{ data: [1, 2, 10] }, { data: [100, 200, 300] }] });
    legendClick(1);
    expect(parseFloat(el.querySelector('.katucharts-plot-line')!.getAttribute('y1')!)).toBeCloseTo(chart.yAxis[0].getPixelForValue(5));
    expect(count('.katucharts-plot-line-label')).toBe(1);
    chart.setSize(500, 280);
    expect(count('.katucharts-plot-line-label')).toBe(1);
  });
});

describe('datetime ticks', () => {
  it('honour tickInterval and tickPositions', () => {
    const data = [[Date.UTC(2024, 0, 1), 1], [Date.UTC(2024, 0, 10), 2]];
    const format = '{value:%d}';
    render({ xAxis: { type: 'datetime', tickInterval: 3 * DAY, labels: { format } }, series: [{ data }] });
    expect(labels('x')).toEqual(['01', '04', '07', '10']);
    chart.destroy(); el.remove();
    render({ xAxis: { type: 'datetime', tickPositions: [2, 5].map(d => Date.UTC(2024, 0, d)), labels: { format } }, series: [{ data }] });
    expect(labels('x')).toEqual(['02', '05']);
  });

  it('step by calendar months and by weeks from Monday', () => {
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const min = Date.UTC(2024, 0, 10), max = Date.UTC(2024, 11, 20);
    expect(timeTicksByInterval(min, max, 90 * DAY, true).map(iso)).toEqual(['2024-04-01', '2024-07-01', '2024-10-01']);
    expect(timeTicksByInterval(min, min + 15 * DAY, 7 * DAY, true).map(iso)).toEqual(['2024-01-15', '2024-01-22']);
  });

  it('keep the number of ticks bounded', () => {
    expect(timeTicksByInterval(0, 1e13, 1000, true).length).toBeLessThanOrEqual(1001);
    expect(timeTicksByInterval(0, 1e13, DAY, true).length).toBeLessThanOrEqual(1001);
  });
});

describe('labels.format', () => {
  it('applies to every axis type', () => {
    render({ xAxis: { categories: ['a', 'b'], labels: { format: '<{value}>' } }, yAxis: { labels: { format: '{value} °C' } }, series: [{ data: [50, 200] }] });
    expect(labels('x')).toEqual(['<a>', '<b>']);
    expect(labels('y').every(t => t!.endsWith(' °C'))).toBe(true);
    legendClick(0);
    legendClick(0);
    expect(labels('y').every(t => t!.endsWith(' °C'))).toBe(true);
  });

  it('formats the raw value when a specifier is given', () => {
    render({ yAxis: { type: 'logarithmic', labels: { format: '{value:.1e}' } }, series: [{ data: [1, 1000] }] });
    expect(labels('y')).toContain('1.0e+3');
  });

  it('yields to a formatter', () => {
    render({ yAxis: { labels: { format: 'x', formatter(this: any) { return `f${this.value}`; } } }, series: [{ data: [1, 2] }] });
    expect(labels('y').every(t => t!.startsWith('f'))).toBe(true);
  });
});

describe('bar charts', () => {
  const tops = () => [...el.querySelectorAll('.katucharts-axis-x .tick')].map(t => parseFloat(t.getAttribute('transform')!.match(/,(.+)\)/)![1]));
  const bar = (xAxis: any) => ({ chart: { type: 'bar' }, xAxis: { categories: ['First', 'Second', 'Third'], ...xAxis }, series: [{ data: [1, 2, 3] }] });

  it('list the first category on top', () => {
    render(bar({}));
    expect(tops()[0]).toBeLessThan(tops()[2]);
  });

  it('run bottom-up with reversed: false', () => {
    render(bar({ reversed: false }));
    expect(tops()[0]).toBeGreaterThan(tops()[2]);
  });
});

describe('logarithmic axis', () => {
  it('shows values below 0.001', () => {
    render({ yAxis: { type: 'logarithmic' }, series: [{ data: [1e-6, 1e-4, 1e-2] }] });
    const y = [1e-6, 1e-4, 1e-2].map(v => chart.yAxis[0].getPixelForValue(v));
    expect(y[0] - y[1]).toBeCloseTo(y[1] - y[2]);
  });
});

describe('percent stacking', () => {
  it('leaves the axis options alone', () => {
    render({ chart: { type: 'column' }, series: [{ stacking: 'percent', data: [1, 2] }, { stacking: 'percent', data: [3, 4] }] });
    expect(chart.yAxis[0].getExtremes()).toMatchObject({ min: 0, max: 100 });
    expect(chart.yAxis[0].config.max).toBeUndefined();
  });
});
