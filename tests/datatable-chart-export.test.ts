// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import KatuCharts from '../src/index';
import { ExportModule } from '../src/export/Export';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as any;

(SVGElement.prototype as any).getBBox = () => ({ x: 0, y: 0, width: 0, height: 0 });
HTMLCanvasElement.prototype.getContext = () => null as any;

const charts: any[] = [];
const chart = (options: any) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const c = KatuCharts.chart(host, { chart: { animation: false, width: 400, height: 300 }, ...options });
  charts.push(c);
  return c as any;
};
const csv = (type: string, data: any[], options: any = {}) => chart({ series: [{ type, name: 'S', data }], ...options }).getCSV();

afterEach(() => {
  while (charts.length) charts.pop().destroy();
  document.body.innerHTML = '';
});

describe('ExportModule tables', () => {
  it('keeps points that share an x value', () => {
    expect(ExportModule.getCSV([{ name: 's', data: [{ x: 1, y: 10 }, { x: 1, y: 20 }, { x: 2, y: 5 }] }]))
      .toBe('Category,s\n1,10\n1,20\n2,5');
  });

  it('lines the series up and leaves gaps empty', () => {
    const series = [
      { name: 'a', data: [{ x: 1, y: 1 }, { x: 2, y: null }] },
      { name: 'b', data: [{ x: 2, y: 4 }, { x: 3, y: -1e-7 }, { name: 'n', y: 1.5 }] },
    ];
    expect(ExportModule.getCSV(series, { itemDelimiter: ';', decimalPoint: ',' }))
      .toBe('Category;a;b\n1;1;\n2;;4\n3;;-1e-7\nn;;1,5');
    expect(ExportModule.getDataRows(series)[1]).toEqual(['1', 1, null]);
    expect(ExportModule.getTable(series)).toContain('<tr><td>1</td><td>1</td><td></td></tr>');
  });

  it('asks the header formatter for every column', () => {
    const columnHeaderFormatter = vi.fn((s: any, key?: string) => (key === 'low' ? 'Min' : false));
    const series = [{ name: 's', valueKeys: ['low', 'high'], data: [{ x: 1, low: 2, high: 3 }] }];
    expect(ExportModule.getCSV(series, { columnHeaderFormatter })).toBe('Category,Min,s (high)\n1,2,3');
    expect(columnHeaderFormatter.mock.calls[0].slice(1)).toEqual(['low', 2]);
  });
});

describe('chart data export', () => {
  it('writes the values each series type has', () => {
    expect(csv('heatmap', [[0, 0, 5], [0, 1, 7]])).toBe('Category,S (y),S (value)\n0,0,5\n0,1,7');
    expect(csv('arearange', [[1, 2, 3]])).toBe('Category,S (low),S (high)\n1,2,3');
    expect(csv('boxplot', [[1, 2, 3, 4, 5]])).toBe('Category,S (low),S (q1),S (median),S (q3),S (high)\n0,1,2,3,4,5');
    expect(csv('candlestick', [[1, 2, 5, 1, 4]])).toBe('Category,S (open),S (high),S (low),S (close)\n1,2,5,1,4');
    expect(csv('bubble', [[1, 2, 3]])).toBe('Category,S (y),S (z)\n1,2,3');
    expect(csv('treemap', [{ name: 'a', value: 6 }])).toBe('Category,S\na,6');
    expect(csv('sankey', [['a', 'b', 5]])).toMatch(/^Category,S \(from\),S \(to\),S \(weight\)\n0?,a,b,5$/);
  });

  it('writes categories and dates instead of raw positions', () => {
    expect(csv('column', [1, 2], { xAxis: { categories: ['Jan', 'Feb'] } })).toBe('Category,S\nJan,1\nFeb,2');
    expect(csv('column', [1, 2], { xAxis: { categories: ['Jan'] } })).toBe('Category,S\nJan,1\n1,2');
    const time = { xAxis: { type: 'datetime' } };
    expect(csv('line', [[1704067200000, 1]], time)).toBe('Category,S\n2024-01-01 00:00:00,1');
    expect(csv('line', [[1704067200000, 1]], { ...time, exporting: { csv: { dateFormat: '%Y' } } })).toBe('Category,S\n2024,1');
  });

  it('puts named and unnamed points of a category in one row', () => {
    const named = { type: 'column', data: [{ name: 'a', y: 1 }, { name: 'b', y: 2 }] };
    const plain = { type: 'column', data: [3, 4] };
    const table = (series: any[], xAxis?: any) => chart({ series, xAxis }).getCSV().split('\n').slice(1).join(' ');
    const categories = ['a', 'b'];

    expect(table([named, plain], { categories })).toBe('a,1,3 b,2,4');
    expect(table([plain, named, named], { categories })).toBe('a,3,1,1 b,4,2,2');
    expect(table([named, plain], { type: 'category' })).toBe('a,1,3 b,2,4');
    const reversed = { type: 'column', data: [{ name: 'b', y: 3 }, { name: 'a', y: 4 }] };
    expect(table([named, reversed], { type: 'category' })).toBe('a,1,4 b,2,3');
    const own = { type: 'column', data: [{ name: 'Foo', y: 5 }] };
    expect(table([own], { categories })).toBe('Foo,5');
    expect(table([own, plain], { categories })).toBe('a,5,3 b,,4');
    expect(table([{ type: 'line', data: [[0, 1]] }, { type: 'scatter', data: [{ x: 0, y: 2, name: 'Event' }] }], { type: 'datetime' }))
      .toBe('1970-01-01 00:00:00,1,1970-01-01 00:00:00,2');
    expect(table([{ type: 'scatter', data: [{ x: 5, y: 1, name: 'P' }] }, { type: 'line', data: [[5, 3]] }])).toBe('P,5,1, 5,,,3');
  });

  it('escapes the spreadsheet and marks formulas as text', async () => {
    const blobs: Blob[] = [];
    const download = vi.spyOn(ExportModule, 'downloadBlob').mockImplementation(blob => { blobs.push(blob); });
    chart({ series: [{ type: 'column', name: '=1+1', data: [{ name: '<b>', y: -1 }] }] }).exporter.exportXLS('x');
    download.mockRestore();
    const html = await new Promise<string>(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blobs[0]);
    });
    expect(html).toContain(`<td style="mso-number-format:'\\@'">=1+1</td>`);
    expect(html).toContain('<td>&lt;b&gt;</td><td>-1</td>');
  });

  it('keeps the exporting options after an update', () => {
    const c = chart({ series: [{ type: 'line', data: [1] }], exporting: { filename: 'mine', scale: 4 } });
    c.update({ title: { text: 'new' } });
    expect(c.exporter.host.getOptions().exporting).toMatchObject({ filename: 'mine', scale: 4 });
  });
});

describe('named points on a numeric axis', () => {
  it('keep their x in a column of its own', () => {
    expect(csv('scatter', [{ x: -0.2, y: 0.5, name: 'a' }, { x: 1.5, y: 2, name: 'b' }])).toBe('Category,S (x),S (y)\na,-0.2,0.5\nb,1.5,2');
    expect(csv('scatter', [{ x: 0, y: 5, name: 'a' }])).toBe('Category,S (x),S (y)\na,0,5');
    expect(csv('bubble', [{ x: 1, y: 2, z: 3, name: 'a' }])).toBe('Category,S (x),S (y),S (z)\na,1,2,3');
    expect(csv('line', [{ x: 10, y: 2, name: 'a' }, { x: 20, y: 3 }])).toBe('Category,S (x),S (y)\na,10,2\n20,20,3');
  });

  it('keep the columns of each series apart', () => {
    const series = [
      { type: 'scatter', name: 'A', data: [{ x: 1.5, y: 2, name: 'p' }] },
      { type: 'scatter', name: 'B', data: [{ x: 3.5, y: 4, name: 'q' }] },
    ];
    expect(chart({ series }).getCSV()).toBe('Category,A (x),A (y),B (x),B (y)\np,1.5,2,,\nq,,,3.5,4');
  });

  it('write a date as a date', () => {
    expect(csv('line', [{ x: 1704067200000, y: 1, name: 'a' }], { time: { useUTC: true }, xAxis: { type: 'datetime' } }))
      .toBe('Category,S (x),S (y)\na,2024-01-01 00:00:00,1');
  });

  it('get no such column where x is only a position', () => {
    expect(csv('column', [{ y: 1, name: 'a' }, { y: 2, name: 'b' }])).toBe('Category,S\na,1\nb,2');
    expect(csv('pie', [{ y: 1, name: 'a' }, { y: 2, name: 'b' }])).toBe('Category,S\na,1\nb,2');
    expect(csv('scatter', [[1, 2]])).toBe('Category,S\n1,2');
  });

  it('list points spread around a category under its name', () => {
    expect(csv('scatter', [[0.08, 5], [0.93, 6]], { xAxis: { categories: ['Healthy', 'Sick'] } })).toBe('Category,S\nHealthy,5\nSick,6');
  });
});
