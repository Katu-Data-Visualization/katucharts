// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { all, cleanUp, num, render, stubTextMeasuring, texts } from './helpers/series';
import { DEFAULT_CHART_TEXT_SIZE, measureTextWidth, parseFontSizePx, titleTextWidth, wrappedLineCount } from '../src/utils/chartText';

beforeAll(stubTextMeasuring);
afterEach(cleanUp);

const PHONE = 293;
const phone = (options: any) => render(options, PHONE, 330).el;
const names = Array.from({ length: 12 }, (_, i) => `Long_sample_name_${i + 1}`);

describe('stack totals', () => {
  const stacked = (stackLabels: any) => ({
    chart: { type: 'column' },
    xAxis: { categories: names },
    yAxis: { stackLabels: { enabled: true, format: '{total}', ...stackLabels } },
    plotOptions: { column: { stacking: 'normal' } },
    series: [{ name: 'A', data: names.map((_, i) => (i === 6 ? 9000000 : 5000000 + i)) }],
  });
  const totals = (el: HTMLElement) => all(el, '.katucharts-stack-label');

  it('leaves out the ones that would print over a larger total', () => {
    const shown = totals(phone(stacked({})));
    expect(shown.length).toBeGreaterThan(1);
    expect(shown.length).toBeLessThan(12);
    expect(shown.map(t => t.textContent)).toContain('9000000');
    const row = shown.filter(t => t.textContent !== '9000000').map(t => num(t, 'x')).sort((a, b) => a - b);
    const width = measureTextWidth('5000000', 11, 'bold');
    row.slice(1).forEach((x, i) => expect(x - row[i]).toBeGreaterThanOrEqual(width));
  });

  it('keeps them all with allowOverlap, when turned upright, or when there is room', () => {
    expect(totals(phone(stacked({ allowOverlap: true })))).toHaveLength(12);
    expect(totals(phone(stacked({ rotation: -90 })))).toHaveLength(12);
    expect(totals(render(stacked({}), 1400, 400).el)).toHaveLength(12);
  });
});

describe('heatmap', () => {
  const heat = (columns: number, value: (i: number) => number, extra: any = {}) => ({
    chart: { type: 'heatmap', ...extra.chart },
    title: extra.title, subtitle: extra.subtitle, legend: extra.legend,
    xAxis: { categories: Array.from({ length: columns }, (_, i) => `c${i}`) },
    yAxis: { categories: ['r'] },
    colorAxis: { min: 0, max: 100 },
    series: [{ name: 'h', data: Array.from({ length: columns }, (_, i) => [i, 0, value(i)]), dataLabels: { enabled: true, ...extra.dataLabels } }],
  });
  const written = (el: HTMLElement) => texts(el, '.katucharts-heatmap-label').filter(Boolean);

  it('writes no values when most are wider than their cells', () => {
    expect(written(phone(heat(20, i => (i === 3 ? 5 : 61.25))))).toEqual([]);
    expect(written(phone(heat(20, () => 61.25, { dataLabels: { allowOverlap: true } })))).toHaveLength(20);
  });

  it('leaves out only the odd one that does not fit', () => {
    expect(written(phone(heat(6, i => (i === 3 ? 1234567.125 : i))))).toEqual(['0', '1', '2', '4', '5']);
  });

  it('puts a vertical scale in the right margin the page set', () => {
    const el = phone(heat(4, i => i, { chart: { marginRight: 80 }, legend: { layout: 'vertical', align: 'right' } }));
    const cells = all(el, '.katucharts-series rect');
    const width = Math.max(...cells.map(c => num(c, 'x') + num(c, 'width'))) - Math.min(...cells.map(c => num(c, 'x')));
    expect(width).toBeGreaterThan(120);
  });

  it('centres titles and scale on the visible part of a plot that scrolls sideways', () => {
    const el = phone(heat(40, i => i, {
      chart: { scrollablePlotArea: { minWidth: 1100 } },
      title: { text: 'A title that is too long for one line of a phone screen' },
    }));
    const pinned = el.querySelector('svg[data-katu-fixed-overlay]')!;
    expect(num(pinned.querySelector('.katucharts-title')!, 'x')).toBeCloseTo(PHONE / 2);
    const scale = pinned.querySelector('.katucharts-color-axis')!;
    const shift = Number(/translate\(([-\d.]+)/.exec(scale.parentElement!.getAttribute('transform')!)![1]);
    const bars = all(scale, 'rect');
    const left = Math.min(...bars.map(b => num(b, 'x'))) + shift;
    const right = Math.max(...bars.map(b => num(b, 'x') + num(b, 'width'))) + shift;
    expect((left + right) / 2).toBeCloseTo(PHONE / 2, 0);
    expect(left).toBeGreaterThanOrEqual(0);
  });
});

describe('titles', () => {
  it('wrap clear of the export button unless the page sets the width', () => {
    expect(titleTextWidth({}, {}, 300)).toBe(216);
    expect(titleTextWidth({}, { align: 'left' }, 300)).toBe(248);
    expect(titleTextWidth({ exporting: { enabled: false } }, {}, 300)).toBe(256);
    expect(titleTextWidth({}, { widthAdjust: -10 }, 300)).toBe(290);
  });

  it('count their lines word by word', () => {
    const word = measureTextWidth('wordy', 12);
    expect(wrappedLineCount('wordy wordy wordy', word * 1.5, 12)).toBe(3);
    expect(wrappedLineCount('wordy', word / 2, 12)).toBe(1);
  });

  it('keep the unit of the value axis on a small chart', () => {
    const el = phone({ chart: { type: 'line' }, yAxis: { title: { text: 'Size (Mbp)' } }, series: [{ name: 's', data: [1, 2] }] });
    expect(el.textContent).toContain('Size (Mbp)');
  });
});

describe('names', () => {
  const box = (t: Element) => {
    const lines = Array.from(t.querySelectorAll('tspan')).map(s => s.textContent ?? '');
    const half = Math.max(...lines.map(l => measureTextWidth(l, parseFontSizePx(DEFAULT_CHART_TEXT_SIZE), 'bold'))) / 2;
    return { x1: num(t, 'x') - half, x2: num(t, 'x') + half, y: num(t, 'y') };
  };

  it('of Venn sets never print over each other', () => {
    const sets = names.map((name, i) => ({ sets: [name], value: 100 + i * 50, name: `${name} (${i})` }));
    const labels = all(phone({ chart: { type: 'venn' }, series: [{ data: sets }] }), '.katucharts-venn-set-label');
    expect(labels.length).toBeGreaterThan(2);
    expect(labels.map(l => l.textContent)).toContain('Long_sample_name_12(11)');
    const boxes = labels.map(box);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => {
      expect(a.x1 < b.x2 && a.x2 > b.x1 && Math.abs(a.y - b.y) < 24).toBe(false);
    }));
  });

  it('of two sets stay clear of the label of what they share', () => {
    const data = [
      { sets: ['Dysbiotic'], value: 911, name: 'Dysbiotic (911)' },
      { sets: ['Healthy'], value: 2227, name: 'Healthy (2227)' },
      { sets: ['Dysbiotic', 'Healthy'], value: 839, name: 'Shared (839)' },
    ];
    /** Without a real box for the shared part, its label goes to the centre the chart computes. */
    const proto = SVGElement.prototype as any;
    const { getBBox } = proto;
    proto.getBBox = () => ({ x: 0, y: 0, width: 0, height: 0 });
    const { el } = render({ chart: { type: 'venn' }, series: [{ data }] }, PHONE, 190);
    proto.getBBox = getBBox;
    const sets = all(el, '.katucharts-venn-set-label').map(box);
    const [shared] = all(el, '.katucharts-venn-inter-label').map(box);
    expect(sets).toHaveLength(2);
    for (const set of sets) expect(set.x1 < shared.x2 && set.x2 > shared.x1 && Math.abs(set.y - shared.y) < 24).toBe(false);
  });

  it('of a three-set Venn are all kept', () => {
    const sets = ['One', 'Two', 'Three'].map(name => ({ sets: [name], value: 10 }));
    expect(all(phone({ chart: { type: 'venn' }, series: [{ data: sets }] }), '.katucharts-venn-set-label')).toHaveLength(3);
  });

  it('of slices are shortened when one word is wider than its room', () => {
    const data = [['Short', 70], ['Averyveryverylongsinglewordname', 30]].map(([name, y]) => ({ name, y }));
    const label = all(phone({ chart: { type: 'pie' }, series: [{ data, dataLabels: { enabled: true, format: '{point.name}' } }] }), '.katucharts-pie-labels text')[1];
    expect(label.textContent).toMatch(/^Avery.*…$/);
  });

  it('of network nodes stay inside the plot', () => {
    const data = ['Eurotiomycetes', 'Dothideomycetes', 'Leotiomycetes', 'Tremellomycetes'].map(n => ['Hub', `${n}_Clade_VII_A`]);
    const el = phone({ chart: { type: 'networkgraph' }, series: [{ data }] });
    const labels = all(el, '.katucharts-network-label');
    expect(labels).toHaveLength(5);
    for (const t of labels) {
      const half = measureTextWidth(t.textContent!, parseFontSizePx(DEFAULT_CHART_TEXT_SIZE)) / 2;
      expect(num(t, 'x') - half).toBeGreaterThanOrEqual(-0.01);
      expect(num(t, 'x') + half).toBeLessThanOrEqual(PHONE);
    }
  });

  it('of slices all fit in the legend, or are reached with its arrows', () => {
    const pie = (slices: number) => phone({
      chart: { type: 'pie' }, legend: { enabled: true, layout: 'vertical' },
      series: [{ showInLegend: true, dataLabels: { enabled: false }, data: Array.from({ length: slices }, (_, i) => ({ name: `Slice ${i}`, y: 1 })) }],
    });
    const area = (el: HTMLElement) => Number(/,\s*([-\d.]+)/.exec(el.querySelector('.katucharts-legend')!.getAttribute('transform')!)![1]);
    const few = pie(5);
    expect(area(few)).toBeLessThan(330 - 5 * 16);
    expect(few.querySelector('.katucharts-legend-nav-page')).toBeNull();
    const many = pie(30);
    expect(area(many)).toBeGreaterThan(330 / 2 - 20);
    expect(many.querySelector('.katucharts-legend-nav-page')!.textContent).toMatch(/^1\/\d/);
  });

  it('of volcano points stay inside the plot', () => {
    const el = phone({ chart: { type: 'volcano' }, series: [{ labelTopN: 2, data: [{ x: 6, y: 9, name: 'Agathobacter rectalis' }, { x: -6, y: 5, name: 'Segatella copri clade' }] }] });
    for (const t of all(el, '.katucharts-volcano-labels text')) {
      const half = measureTextWidth(t.textContent!, 12) / 2;
      expect(num(t, 'x') - half).toBeGreaterThanOrEqual(0);
      expect(num(t, 'x') + half).toBeLessThanOrEqual(PHONE);
    }
  });

  it('of middle Sankey columns stop at the nodes beside them', () => {
    const data = [['A', 'B', 9], ['B', 'Gammaproteobacteriaceae', 9], ['Gammaproteobacteriaceae', 'C', 9], ['C', 'D', 9], ['D', 'Z', 9]];
    /** The names are weighed against each other by their real boxes, which jsdom does not have. */
    const proto = SVGElement.prototype as any;
    const { getBBox } = proto;
    proto.getBBox = function (this: SVGElement) {
      const width = measureTextWidth(this.textContent ?? '', 11, '600');
      return { x: num(this, 'x') - width / 2, y: num(this, 'y'), width, height: 11 };
    };
    const el = phone({ chart: { type: 'sankey' }, series: [{ keys: ['from', 'to', 'weight'], data }] });
    proto.getBBox = getBBox;
    const nodes = all(el, '.katucharts-sankey-node').map(n => [num(n, 'x'), num(n, 'x') + num(n, 'width')]);
    const long = all(el, '.katucharts-sankey-label').filter(t => t.firstChild?.textContent?.startsWith('Gamma'));
    expect(long).toHaveLength(1);
    expect(long[0].firstChild!.textContent).toContain('…');
    const x = num(long[0], 'x');
    const half = measureTextWidth(long[0].firstChild!.textContent!, 11, '600') / 2;
    for (const [left, right] of nodes) if (x < left || x > right) expect(x + half <= left + 2 || x - half >= right - 2).toBe(true);
  });
});
