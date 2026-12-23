// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import '../src/finance';
import { cleanUp, render, stubTextMeasuring } from './helpers/series';

beforeAll(stubTextMeasuring);
afterEach(cleanUp);

const draw = (type: string, series: any, options: any = {}) => render({
  ...options,
  chart: { type },
  series: [{ name: 'S', animation: false, ...series }],
});

const mouse = (el: Element, type: string) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 50, clientY: 60 }));
const tooltip = (el: HTMLElement) => el.querySelector('.katucharts-tooltip')?.textContent ?? '';

describe('mouseOver and mouseOut of points', () => {
  const cases: [string, any, string][] = [
    ['column', { data: [3, 5] }, '.katucharts-column'],
    ['heatmap', { data: [[0, 0, 7], [1, 0, 9]] }, '.katucharts-series rect'],
    ['item', { data: [{ name: 'A', y: 5 }, { name: 'B', y: 4 }] }, '.katucharts-series circle'],
    ['treemap', { data: [{ id: 'a', name: 'A', value: 6 }, { id: 'b', name: 'B', value: 3 }] }, '.katucharts-series rect'],
    ['candlestick', { data: [[0, 10, 14, 8, 12], [1, 12, 15, 9, 10]] }, '.katucharts-series g'],
    ['wordcloud', { data: [{ name: 'word', weight: 5 }] }, '.katucharts-wordcloud text'],
    ['treegraph', { data: [{ id: 'a', name: 'A' }, { id: 'b', parent: 'a', name: 'B' }] }, '.katucharts-treegraph circle'],
  ];

  it.each(cases)('%s fires one of each, for the point and for the series', (type, series, mark) => {
    const seen: string[] = [];
    const events = { mouseOver: () => seen.push('over'), mouseOut: () => seen.push('out') };
    const { el } = draw(type, { ...series, point: { events } });
    const target = [...el.querySelectorAll(mark)].find(e => {
      mouse(e, 'mouseover');
      return seen.length > 0;
    });
    expect(target, 'a mark that takes the hover').toBeTruthy();
    mouse(target!, 'mouseout');
    expect(seen).toEqual(['over', 'out']);
  });

  it('calls the handler of the point before the one of its series', () => {
    const seen: string[] = [];
    const { el } = draw('column', {
      data: [{ y: 3, events: { mouseOver: () => seen.push('point') } }],
      point: { events: { mouseOver: () => seen.push('series') } },
    });
    mouse(el.querySelector('.katucharts-column')!, 'mouseover');
    expect(seen).toEqual(['point', 'series']);
  });

  it('ends one hover before the next when no mouseout came in between', () => {
    const seen: string[] = [];
    const { chart } = draw('column', {
      data: [3, 5],
      point: { events: { mouseOver(this: any) { seen.push(`over ${this.x}`); }, mouseOut(this: any) { seen.push(`out ${this.x}`); } } },
    });
    const series = chart.series[0];
    const over = (index: number) => chart.events.emit('point:mouseover', {
      point: series.data[index], index, series, event: new MouseEvent('mousemove'), plotX: 1, plotY: 1,
    });
    over(0);
    over(0);
    over(1);
    chart.events.emit('point:mouseout', { point: series.data[1], index: 1, series, event: new MouseEvent('mouseout') });
    expect(seen).toEqual(['over 0', 'out 0', 'over 1', 'out 1']);
  });
});

describe('default tooltip text', () => {
  const show = (type: string, series: any, options: any = {}, index = 0): string => {
    const { chart, el } = draw(type, series, options);
    const s = chart.series[0];
    chart.events.emit('point:mouseover', { point: s.data[index], index, series: s, event: new MouseEvent('mouseover'), plotX: 5, plotY: 5 });
    return tooltip(el);
  };

  it('shows the value of a heatmap cell, not its row', () => {
    expect(show('heatmap', { data: [[0, 4, 77]] })).toContain('S: 77');
  });

  it('shows the estimate and interval of a forest plot study, not its row', () => {
    const data = [{ x: 1.3, y: 2, name: 'Jones', custom: { ciLower: 0.9, ciUpper: 1.9 } }];
    expect(show('forestplot', { data })).toContain('S: 1.3 [0.9, 1.9]');
  });

  it('shows the five numbers of a box', () => {
    const text = show('boxplot', { data: [[1, 2, 3, 4, 5]] });
    expect(text).toContain('Maximum: 5');
    expect(text).toContain('Median: 3');
    expect(text).toContain('Minimum: 1');
  });

  it.each(['columnrange', 'arearange', 'areasplinerange'])('shows both ends of a %s', type => {
    expect(show(type, { data: [[0, 2, 9], [1, 3, 8]] })).toContain('S: 2 - 9');
  });

  it('shows the value of a tree leaf, and just the name of a node without one', () => {
    expect(show('treemap', { data: [{ id: 'a', name: 'A', value: 6 }] })).toContain('S: 6');
    const text = show('treegraph', { data: [{ id: 'a', name: 'A' }] });
    expect(text).toContain('S');
    expect(text).not.toContain('S:');
  });

  it('applies the suffix and the decimals to them', () => {
    expect(show('heatmap', { data: [[0, 4, 77]], tooltip: { valueSuffix: ' kg', valueDecimals: 1 } })).toContain('S: 77.0 kg');
  });

  it('leaves a pointFormat of the chart alone', () => {
    expect(show('heatmap', { data: [[0, 4, 77]] }, { tooltip: { pointFormat: 'row {point.y}' } })).toContain('row 4');
  });

  it('prints names from the data as text', () => {
    const { chart, el } = draw('sequencelogo', { data: [{ x: 0, letters: [{ letter: '<img src=x>', height: 1 }] }] });
    const s = chart.series[0];
    chart.events.emit('point:mouseover', { point: s.data[0], index: 0, series: s, event: new MouseEvent('mouseover'), plotX: 5, plotY: 5 });
    expect(el.querySelector('.katucharts-tooltip img')).toBeNull();
    expect(tooltip(el)).toContain('<img src=x>');
  });
});

describe('hover of bands', () => {
  const band = { data: [[0, 2, 9], [1, 3, 8], [2, 4, 7]] };
  const targets = (el: HTMLElement) => el.querySelectorAll('.katucharts-hover-marker').length;

  it('tracks a band of its own but not one that accompanies a line', () => {
    expect(targets(draw('arearange', band).el)).toBe(1);
    expect(targets(draw('arearange', { ...band, linkedTo: ':previous' }).el)).toBe(0);
    expect(targets(draw('arearange', { ...band, enableMouseTracking: false }).el)).toBe(0);
  });

  it('tracks a baseline', () => {
    expect(targets(draw('baseline', { data: [3, -2, 5] }).el)).toBe(1);
  });
});
