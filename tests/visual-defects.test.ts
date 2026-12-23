// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import KatuCharts from '../src/index';
import '../src/bio';
import { colorAxisTicks } from '../src/utils/colorAxis';

const charts: any[] = [];

function render(options: any, width = 600, height = 400): { chart: any; el: HTMLElement } {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: width });
  Object.defineProperty(el, 'clientHeight', { value: height });
  document.body.appendChild(el);
  const chart = KatuCharts.chart(el, { ...options, chart: { animation: false, width, height, ...options.chart } } as any) as any;
  charts.push(chart);
  return { chart, el };
}

const texts = (el: Element, selector: string) => Array.from(el.querySelectorAll(selector)).map(t => t.textContent);
const fillOf = (el: Element, selector: string) => el.querySelector(selector)?.getAttribute('fill');

beforeAll(() => {
  const proto = SVGElement.prototype as any;
  proto.getBBox ??= () => ({ x: 0, y: 0, width: 10, height: 10 });
  proto.getComputedTextLength ??= function (this: SVGElement) { return (this.textContent ?? '').length * 6; };
});

afterEach(() => {
  while (charts.length) charts.pop().destroy?.();
  document.body.innerHTML = '';
});

describe('default title colors', () => {
  const base = { title: { text: 'T' }, subtitle: { text: 'S' }, series: [{ type: 'line', data: [1, 2] }] };
  const colors = (backgroundColor?: string, style?: any) => {
    const { el } = render({ ...base, title: { text: 'T', style }, chart: { backgroundColor } });
    return [fillOf(el, '.katucharts-title'), fillOf(el, '.katucharts-subtitle')];
  };

  it('stay as they were on unset, light and transparent backgrounds', () => {
    for (const bg of [undefined, '#fafafa', 'transparent', 'rgba(0,0,0,0.1)']) {
      expect(colors(bg)).toEqual(['#333333', '#666666']);
    }
  });

  it('turn light on a dark background, unless the user set one', () => {
    expect(colors('#14181f')).toEqual(['#f3f4f6', '#b8bfc7']);
    expect(colors('#14181f', { color: '#ff8800' })[0]).toBe('#ff8800');
  });
});

describe('row position labels', () => {
  const forest = (yAxis?: any) => ({
    chart: { type: 'forestplot' },
    ...(yAxis ? { yAxis } : {}),
    series: [{
      type: 'forestplot',
      data: [{ name: 'Study A', x: 1.2, y: 1, custom: { ciLower: 0.9, ciUpper: 1.6 } }],
    }],
  });

  it('are hidden for a forest plot and stay hidden after an update', () => {
    const { chart } = render(forest({ labels: { style: { color: '#123456' } } }));
    expect(chart.yAxes[0].config.labels.enabled).toBe(false);
    chart.update({ title: { text: 'New' } });
    expect(chart.yAxes[0].config.labels.enabled).toBe(false);
  });

  it('are kept when the user configured them', () => {
    for (const yAxis of [{ labels: { enabled: true } }, { tickInterval: 1 }, { tickPositions: [1] }, { categories: ['a', 'b'] }]) {
      const { chart } = render(forest(yAxis));
      expect(chart.yAxes[0].config.labels.enabled).not.toBe(false);
    }
  });

  it('can be switched on by an update', () => {
    const { chart } = render(forest());
    chart.update({ yAxis: { labels: { enabled: true } } });
    expect(chart.yAxes[0].config.labels.enabled).toBe(true);
    chart.update({ title: { text: 'New' } });
    expect(chart.yAxes[0].config.labels.enabled).toBe(true);
  });

  it('are hidden for a gantt chart but not for other types', () => {
    const gantt = render({ chart: { type: 'gantt' }, series: [{ type: 'gantt', data: [{ name: 'A', start: 0, end: 2 }] }] });
    expect(gantt.chart.yAxes[0].config.labels.enabled).toBe(false);
    const line = render({ series: [{ type: 'line', data: [1, 2] }] });
    expect(line.chart.yAxes[0].config.labels.enabled).not.toBe(false);
  });

  it('leave room for the study names and the estimates', () => {
    const { chart } = render(forest());
    const { plotArea } = chart.layout;
    expect(plotArea.x).toBeGreaterThan(7 * 6);
    expect(600 - plotArea.x - plotArea.width).toBeGreaterThan('1.20 [0.90, 1.60]'.length * 6);
  });
});

describe('gantt task names', () => {
  it('go beside a bar too short for them, or keep the full name on hover', () => {
    const long = 'x'.repeat(200);
    const { el } = render({
      chart: { type: 'gantt' },
      series: [{ type: 'gantt', data: [{ name: 'Research phase', start: 0, end: 1 }, { name: long, start: 1, end: 20 }] }],
    });
    const [beside, shortened] = Array.from(el.querySelectorAll('.katucharts-gantt-label'));
    expect(beside.textContent).toBe('Research phase');
    expect(beside.getAttribute('fill')).not.toBe('#fff');
    expect(shortened.querySelector('title')?.textContent).toBe(long);
  });
});

describe('polar charts', () => {
  const data = [90, 40, 80, 60];
  const polar = (series = [data, [10, 20, 30, 20]]) => render({
    chart: { polar: true, type: 'line' },
    xAxis: { categories: ['N', 'E', 'S', 'W'] },
    series: series.map((d, i) => ({ type: 'line', name: `s${i}`, data: d })),
  });

  it('draw the line through its markers', () => {
    const { el } = polar([data]);
    const line = Array.from(el.querySelectorAll('path'))
      .map(p => p.getAttribute('d') ?? '').find(d => /^M[^A]*L[^A]*L[^A]*L/.test(d))!;
    const vertices = line.match(/-?[\d.]+(?:e-?\d+)?,-?[\d.]+(?:e-?\d+)?/g)!.slice(0, 4).map(p => p.split(',').map(Number));
    expect(vertices[0][0]).toBeCloseTo(0, 1);
    expect(vertices[0][1]).toBeLessThan(0);
    expect(vertices[1][0]).toBeGreaterThan(0);
    expect(vertices[1][1]).toBeCloseTo(0, 1);
  });

  it('draw one grid for all series, on one scale', () => {
    const { el } = polar();
    expect(el.querySelectorAll('.katucharts-polar-grid')).toHaveLength(1);
    expect(texts(el, '.katucharts-polar-grid text')).toEqual(['N', 'E', 'S', 'W']);
    expect(el.querySelectorAll('.katucharts-polar-ticks')).toHaveLength(1);
    const layers = Array.from(el.querySelector('.katucharts-polar-grid')!.parentNode!.children);
    expect(layers[0].getAttribute('class')).toBe('katucharts-polar-grid');
    expect(layers[layers.length - 1].getAttribute('class')).toBe('katucharts-polar-ticks');
  });

  it('keep the grid when the first series is hidden', () => {
    const { chart, el } = polar();
    chart.series[0].hide();
    expect(el.querySelectorAll('.katucharts-polar-grid')).toHaveLength(1);
  });
});

describe('color axis legend', () => {
  const heatmap = (legend?: any) => render({
    chart: { type: 'heatmap' },
    ...(legend ? { legend } : {}),
    series: [{ type: 'heatmap', data: [{ x: 0, y: 0, value: 1 }, { x: 1, y: 0, value: 90 }] }],
  });

  it('is removed with the legend', () => {
    expect(heatmap({ enabled: false }).el.querySelector('.katucharts-color-axis')).toBeNull();
    expect(heatmap().el.querySelector('.katucharts-color-axis')).not.toBeNull();
  });

  it('fits below the plot', () => {
    const { chart } = heatmap();
    const { plotArea, colorAxisOffset } = chart.layout;
    expect(plotArea.y + plotArea.height + colorAxisOffset + 46).toBeLessThanOrEqual(400);
  });

  it('has a tick for a single-valued range', () => {
    expect(colorAxisTicks(5, 5).ticks).toEqual([5]);
  });
});

describe('axis label space', () => {
  it('is measured from the ticks of a fixed range', () => {
    const plotX = (max: number) => render({
      yAxis: { min: 0, max, title: { text: '' } }, series: [{ type: 'line', data: [0.2, 0.8] }],
    }).chart.layout.plotArea.x;
    expect(plotX(1)).toBeGreaterThanOrEqual(4 * 6 + 9);
  });
});
