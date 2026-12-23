import { describe, it, expect, afterEach } from 'vitest';
import KatuCharts from '../src/index';
import { DataGrouping } from '../src/stock/DataGrouping';
import { escapeCsvCell, numberFormat, sanitizeColor, siFormat, stripHtmlTags, templateFormat } from '../src/utils/format';

(globalThis as any).SVGElement.prototype.getBBox ??= () => ({ x: 0, y: 0, width: 10, height: 10 });
(globalThis as any).SVGElement.prototype.getScreenCTM ??= () => null;
(globalThis as any).SVGElement.prototype.getComputedTextLength ??= () => 10;

let chart: any;
let el: HTMLElement;
function render(options: any): any {
  el = document.createElement('div');
  document.body.appendChild(el);
  chart = KatuCharts.chart(el, { ...options, chart: { animation: false, width: 600, height: 300, ...options.chart } });
  return chart;
}
afterEach(() => { chart?.destroy(); el?.remove(); chart = null; });

function hover(seriesIndex: number, index: number): HTMLElement {
  const series = chart.series[seriesIndex];
  chart.events.emit('point:mouseover', { point: series.data[index], index, series, plotX: 10, plotY: 10 });
  return document.querySelector('.katucharts-tooltip') as HTMLElement;
}

describe('shared tooltip', () => {
  it('uses the configured formats', () => {
    render({
      tooltip: { shared: true, headerFormat: 'H {point.key}!', pointFormat: '[{series.name}={point.y}]', footerFormat: 'F' },
      series: [{ name: 'A', data: [1, 2] }, { name: 'B', data: [1, 2] }],
    });
    expect(hover(0, 1).textContent).toBe('H 1![A=2][B=2]F');
  });

  it('decorates each value with its series options', () => {
    render({ tooltip: { shared: true }, series: [{ name: 'A', tooltip: { valueSuffix: ' kg', valueDecimals: 1 }, data: [1, 2, 3] }, { name: 'B', data: [4, 5, 6] }] });
    expect(hover(0, 1).textContent).toBe('1● A: 2.0 kg● B: 5');
  });

  it('leaves out series without a point at the hovered x', () => {
    render({ tooltip: { shared: true }, series: [{ name: 'A', data: [[0, 1], [1, 2], [2, 3]] }, { name: 'B', data: [[0, 100]] }] });
    expect(hover(0, 2).textContent).toBe('2● A: 3');
  });
});

describe('tooltip', () => {
  it('is hidden when the formatter returns false', () => {
    render({ tooltip: { formatter(this: any) { return this.y === 2 ? false : 'shown'; } }, series: [{ data: [1, 2] }] });
    expect(hover(0, 0).style.display).toBe('block');
    expect(hover(0, 1).style.display).toBe('none');
  });

  it('does not let a point color add styles', () => {
    render({ series: [{ data: [{ y: 3, color: 'red;position:fixed;inset:0' }] }] });
    expect(hover(0, 0).innerHTML).not.toContain('position:fixed');
  });

  it('formats the number itself when a specifier is given', () => {
    render({ tooltip: { valuePrefix: '$', pointFormat: '{point.y} {point.y:.2f}' , headerFormat: '' }, series: [{ data: [3] }] });
    expect(hover(0, 0).textContent).toBe('$3 3.00');
  });
});

describe('legend', () => {
  const click = () => el.querySelector('.katucharts-legend-item')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

  it.each([
    ['returning false', () => false],
    ['preventDefault', (e: Event) => { e.preventDefault(); }],
  ])('keeps the series visible when legendItemClick prevents it by %s', (_name, legendItemClick) => {
    render({ series: [{ name: 'A', data: [1, 2], events: { legendItemClick } }, { data: [1, 2] }] });
    click();
    expect(chart.series[0].visible).toBe(true);
  });

  it('pages a side legend taller than the chart', () => {
    render({ legend: { layout: 'vertical', align: 'right', verticalAlign: 'middle' }, series: Array.from({ length: 25 }, (_, i) => ({ name: `Series ${i}`, data: [i, i + 1] })) });
    const shown = () => [...el.querySelectorAll<SVGGElement>('.katucharts-legend-item')].filter(g => g.style.display !== 'none').map(g => g.textContent);
    const first = shown();
    expect(first.length).toBeLessThan(20);
    expect(first[0]).toBe('Series 0');
    el.querySelector('.katucharts-legend-nav-down')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(shown()[0]).toBe(`Series ${first.length}`);
  });
});

describe('text helpers', () => {
  it('strips tags but keeps comparisons', () => {
    expect(stripHtmlTags('p < 0.05')).toBe('p < 0.05');
    expect(stripHtmlTags('x<y and z>w')).toBe('x<y and z>w');
    expect(stripHtmlTags('a<b and c>d')).toBe('a<b and c>d');
    expect(stripHtmlTags('<b>Total</b><br/><span style="color: red">5</span>')).toBe('Total 5');
  });

  it('does not take numbers for formulas in CSV', () => {
    expect(escapeCsvCell(-1e-7)).toBe('-1e-7');
    expect(escapeCsvCell(-1.5e21)).toBe('-1.5e+21');
    expect(escapeCsvCell('-1+cmd')).toBe("'-1+cmd");
  });

  it('accepts modern colors and nothing that can end a declaration', () => {
    for (const c of ['hwb(194 0% 0%)', 'oklch(40.1% 0.123 21.57 / 50%)', 'var(--brand)', 'color(display-p3 1 0.5 0)', 'rgba(1,2,3,.5)', '#abc']) {
      expect(sanitizeColor(c)).toBe(c);
    }
    for (const c of ['red;position:fixed', 'url(http://x)', 'var(--x);a:b', 'rgb(0,0,0);x:url(y)', 'var(--x, url(y))']) {
      expect(sanitizeColor(c)).toBe('#333');
    }
  });

  it('formats dates and very small numbers', () => {
    expect(templateFormat('{x:%Y-%m-%d}', { x: 1704153600000 })).toBe('2024-01-02');
    expect(templateFormat('{x:.1%}', { x: 0.25 })).toBe('25.0%');
    expect(numberFormat(1e-7)).toBe('0.0000001');
    expect(siFormat(1e-7)).toBe('1e-7');
    expect(siFormat(1250)).toBe('1.25k');
  });
});

it('groups very large buckets', () => {
  const data = Array.from({ length: 200000 }, (_, i) => ({ x: i, y: i % 50 }));
  expect(DataGrouping.group(data, 1e9, 'high')[0].y).toBe(49);
  expect(DataGrouping.group(data, 1e9, 'ohlc')[0]).toMatchObject({ high: 49, low: 0 });
});
