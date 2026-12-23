import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import '../src/finance';
import { all, cleanUp, pathNumbers, render, stubTextMeasuring, texts } from './helpers/series';
import { colorAxisTicks, mapColorAxisLabels } from '../src/utils/colorAxis';
import { fixedOrSignificant, formatTotal, scaleLabels, templateFormat } from '../src/utils/format';
import { forestEstimateText } from '../src/utils/forestPlotLabels';

beforeAll(stubTextMeasuring);
afterEach(cleanUp);

const CATEGORIES = ['a', 'b', 'c', 'd'];
const VALUES = [12, 45, 31, 77];
const CLOSES = [100, 104, 99, 107, 101, 110, 96, 105];

/** Charts whose shapes depend only on the proportions of their values. */
const CHARTS: Record<string, (k: number) => any> = {
  line: k => ({ series: [{ type: 'line', data: VALUES.map(v => v * k) }] }),
  area: k => ({ series: [{ type: 'area', data: VALUES.map(v => v * k) }] }),
  column: k => ({ xAxis: { categories: CATEGORIES }, series: [{ type: 'column', data: VALUES.map(v => v * k) }] }),
  bar: k => ({ xAxis: { categories: CATEGORIES }, series: [{ type: 'bar', data: VALUES.map(v => v * k) }] }),
  'negative column': k => ({ series: [{ type: 'column', data: [-12 * k, 45 * k, -31 * k] }] }),
  'logarithmic column': k => ({ yAxis: { type: 'logarithmic' }, series: [{ type: 'column', data: [10, 100, 1000, 10000].map(v => v * k) }] }),
  bubble: k => ({ series: [{ type: 'bubble', data: [[1, 1, 5], [2, 2, 25], [3, 3, 50]].map(([x, y, z]) => ({ x, y, z: z * k })) }] }),
  pie: k => ({ series: [{ type: 'pie', dataLabels: { enabled: false }, data: VALUES.map(v => v * k) }] }),
  funnel: k => ({ series: [{ type: 'funnel', dataLabels: { enabled: false }, data: [80, 40, 20, 10].map(v => v * k) }] }),
  polar: k => ({ chart: { polar: true }, series: [{ type: 'line', data: VALUES.map(v => v * k) }] }),
  'polar column': k => ({ chart: { polar: true }, series: [{ type: 'column', data: VALUES.map(v => v * k) }] }),
  gauge: k => ({ yAxis: { min: 0, max: 100 * k }, series: [{ type: 'gauge', data: [30 * k] }] }),
  solidgauge: k => ({ yAxis: { min: 0, max: 100 * k }, series: [{ type: 'solidgauge', data: [30 * k] }] }),
  boxplot: k => ({ series: [{ type: 'boxplot', data: [[1, 2, 3, 4, 5].map(v => v * k)] }] }),
  candlestick: k => ({ series: [{ type: 'candlestick', data: [[1, 10, 14, 8, 12], [2, 12, 16, 11, 15]].map(([x, ...p]) => [x, ...p.map(v => v * k)]) }] }),
  sankey: k => ({ series: [{ type: 'sankey', data: [['a', 'c', 40 * k], ['b', 'c', 10 * k], ['c', 'd', 30 * k]] }] }),
  treemap: k => ({ series: [{ type: 'treemap', data: VALUES.map((v, i) => ({ name: CATEGORIES[i], value: v * k })) }] }),
};

const SHAPES = ['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'd', 'x1', 'y1', 'x2', 'y2'];

function drawnShapes(options: any): { kind: string; numbers: number[] }[] {
  const { el } = render({ ...options, chart: { margin: [40, 40, 60, 60], ...options.chart } });
  return all(el, '.katucharts-series :is(path, rect, circle, line)')
    .filter(node => !node.closest('defs'))
    .map(node => ({ kind: node.tagName, numbers: SHAPES.flatMap(name => pathNumbers(node.getAttribute(name))) }));
}

describe('the size of the values', () => {
  const sizes = [1e-6, 1e6, 1e9, 1e12];
  it.each(Object.keys(CHARTS).flatMap(name => sizes.map(k => [name, k] as const)))('draws the same %s when its values are multiplied by %d', (name, k) => {
    const expected = drawnShapes(CHARTS[name](1));
    const actual = drawnShapes(CHARTS[name](k));
    expect(expected.length).toBeGreaterThan(0);
    expect(actual.map(s => s.kind)).toEqual(expected.map(s => s.kind));
    actual.forEach((shape, i) => {
      expect(shape.numbers).toHaveLength(expected[i].numbers.length);
      shape.numbers.forEach((n, j) => expect(Math.abs(n - expected[i].numbers[j])).toBeLessThan(0.5));
    });
  });
});

describe('price charts built from steps', () => {
  const chartOf = (type: string, k: number, options = {}): any =>
    render({ series: [{ type, data: CLOSES.map(c => c * k), ...options }] }).chart.series[0];

  it('keeps bricks of one unit for ordinary prices', () => {
    expect(chartOf('renko', 1).bricks[0].top - chartOf('renko', 1).bricks[0].bottom).toBe(1);
  });

  it.each([1e-6, 0.01, 1e3, 1e6, 1e12])('renko picks a brick that shows the moves of prices times %d', k => {
    const { bricks } = chartOf('renko', k);
    expect(bricks.length).toBeGreaterThan(20);
    expect(bricks.length).toBeLessThan(1000);
    expect(new Set(bricks.map((b: any) => b.direction)).size).toBe(2);
  });

  it('renko does not draw part of the prices when the brick is far too small', () => {
    const { bricks } = chartOf('renko', 1e9, { brickSize: 1 });
    expect(bricks.length).toBeLessThan(1000);
    expect(bricks.at(-1).top / 1e9).toBeCloseTo(105, 0);
  });

  it.each([1e-6, 0.01, 1e3, 1e9])('point and figure turns with prices times %d', k => {
    expect(chartOf('pointandfigure', k).columns.length).toBeGreaterThan(3);
  });
});

describe('labels of large and small numbers', () => {
  it('shortens large numbers on a scale and leaves ordinary ones alone', () => {
    expect(scaleLabels([0, 5e10, 1e11], String)).toEqual(['0', '50G', '100G']);
    expect(scaleLabels([0, 40, 80], String)).toEqual(['0', '40', '80']);
  });

  it('never prints two different numbers the same', () => {
    expect(scaleLabels([1e9, 1e9 + 50, 1e9 + 100], String)).toEqual(['1,000,000,000', '1,000,000,050', '1,000,000,100']);
    expect(mapColorAxisLabels({}, 0, 1)).toEqual(['0', '0.5', '1']);
    expect(mapColorAxisLabels({}, 0, 1e-4)).toEqual(['0', '0.00005', '0.0001']);
    expect(mapColorAxisLabels({}, 0, 100)).toEqual(['0', '50', '100']);
  });

  it('labels the ticks of a color axis at any size', () => {
    expect(colorAxisTicks(0, 120).labels).toEqual(['0', '20', '40', '60', '80', '100', '120']);
    expect(colorAxisTicks(0, 120e9).labels).toEqual(['0', '20G', '40G', '60G', '80G', '100G', '120G']);
    const small = colorAxisTicks(0, 120e-6);
    expect(small.ticks).toHaveLength(7);
    expect(new Set(small.labels).size).toBe(7);
  });

  it('leaves out heatmap color axis labels that would run into each other', () => {
    const { el } = render({
      xAxis: { categories: CATEGORIES }, yAxis: { categories: ['r'] },
      series: [{ type: 'heatmap', data: [0, 1, 2, 3].map(i => [i, 0, 1e9 + i * 20]) }],
    });
    const labels = texts(el, '.katucharts-color-axis text');
    expect(labels.length).toBeLessThan(all(el, '.katucharts-color-axis line').length);
    expect(labels[0]).toBe('1,000,000,000');
    expect(labels.at(-1)).toBe('1,000,000,060');
  });

  it('gives a gauge readable ticks', () => {
    const ticksOf = (type: string, max: number) => texts(render({ yAxis: { min: 0, max }, series: [{ type, dataLabels: { enabled: false }, data: [0] }] }).el, '.katucharts-series text');
    for (const type of ['gauge', 'solidgauge']) {
      expect(ticksOf(type, 2e11)).toEqual(['0', '40G', '80G', '120G', '160G', '200G']);
      expect(ticksOf(type, 200)).toEqual(['0', '40', '80', '120', '160', '200']);
      expect(ticksOf(type, 1e-3)).toEqual(['0', '0.0002', '0.0004', '0.0006', '0.0008', '0.001']);
    }
  });

  it('writes forest plot estimates of any size', () => {
    const study = (k: number) => ({ x: 1.2 * k, custom: { ciLower: 0.8 * k, ciUpper: 2 * k } });
    expect(forestEstimateText(study(1))).toBe('1.20 [0.80, 2.00]');
    expect(forestEstimateText(study(1e9))).toBe('1.2G [800M, 2G]');
    expect(forestEstimateText(study(1e-6))).toBe('0.0000012 [0.0000008, 0.000002]');
    expect(fixedOrSignificant(0, 2, String)).toBe('0.00');
  });

  it('keeps the decimals of a stack total', () => {
    expect(formatTotal(62.5)).toBe('62.5');
    expect(formatTotal(0.1 + 0.2)).toBe('0.3');
    expect(formatTotal(90)).toBe('90');
    expect(formatTotal(62_500_000_000)).toBe('62,500,000,000');
    const { el } = render({ yAxis: { stackLabels: { enabled: true } }, plotOptions: { series: { stacking: 'normal' } }, series: [{ type: 'column', data: [0.1] }, { type: 'column', data: [0.2] }] });
    expect(el.textContent).toContain('0.3');
  });

  it('hides the rounding noise of a value in a text template', () => {
    expect(templateFormat('{point.close}', { point: { close: 15 * 1e-6 } })).toBe('0.000015');
    expect(templateFormat('{y}', { y: 0.1 + 0.2 })).toBe('0.3');
  });

  it('starts a logarithmic column axis from the data, not from a fixed small number', () => {
    const { chart } = render({ yAxis: { type: 'logarithmic' }, series: [{ type: 'column', data: [1e10, 1e12, 0] }] });
    const [min] = chart.yAxis[0].scale.domain();
    expect(min).toBeLessThan(1e10);
    expect(min).toBeGreaterThanOrEqual(1e8);
  });

  it('shows small and very large values in a bar race', () => {
    const race = (k: number) => render({ series: [{ type: 'barchartrace', data: [{ date: '1', values: [{ name: 'x', value: 5 * k }, { name: 'y', value: 3 * k }] }] }] }).el;
    expect(texts(race(1e-6), '.katucharts-race-value')).not.toContain('0');
    expect(race(1e12).textContent).toContain('5.0T');
    expect(race(1e12).textContent).not.toContain('000.0B');
  });
});

describe('labels drawn outside the plot', () => {
  it('leaves room for the chromosome names of a manhattan plot', () => {
    const bottom = (showChromosomeLabels: boolean): number => {
      const { chart } = render({ series: [{ type: 'manhattan', showChromosomeLabels, data: [{ x: 1, y: 2, custom: { chr: '1' } }, { x: 2, y: 3, custom: { chr: '2' } }] }] });
      return chart.plotArea?.height ?? chart.layout.plotArea.height;
    };
    expect(bottom(true)).toBe(bottom(false));
  });

  it('keeps the row labels of a circos heatmap inside the plot', () => {
    const { chart, el } = render({ series: [{ type: 'circosHeatmap', data: [1], columns: ['a', 'b'], rows: [0, 1, 2, 3].map(i => ({ id: `Long row label ${i}`, values: [i, 1] })) }] });
    const half = Math.min((chart.plotArea ?? chart.layout.plotArea).width, (chart.plotArea ?? chart.layout.plotArea).height) / 2;
    const [x, y] = pathNumbers(all(el, '.katucharts-circos-hm-row-label')[0].getAttribute('transform'));
    expect(Math.hypot(x, y)).toBeLessThan(half * 0.8);
  });
});
