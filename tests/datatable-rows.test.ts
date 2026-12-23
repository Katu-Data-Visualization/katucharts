// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { all, bodyRows, cell, click, edit, footer, mount, press, seq } from './datatable-helpers';

const headerBox = (host: HTMLElement) => host.querySelector<HTMLInputElement>('thead .katucharts-dt-checkbox-cell input')!;
const rowBoxes = (host: HTMLElement) => all<HTMLInputElement>(host, 'tbody .katucharts-dt-checkbox-cell input');

describe('row identity', () => {
  const fruit = [{ n: 'apple', q: 1 }, { n: 'pear', q: 2 }, { n: 'plum', q: 3 }];

  it('edits the visible row when a filter is active', () => {
    const { table, host } = mount({
      data: fruit, columns: [{ field: 'n' }, { field: 'q', type: 'number' }], editing: { enabled: true },
    });
    table.setFilter('n', 'plum');
    const input = edit(host, 0, 1);
    input.value = '99';
    press(input, 'Enter');
    expect(table.getData().map(r => r.q)).toEqual([1, 2, 99]);
  });

  it('selects the visible row when searching or grouping', () => {
    const { table, host } = mount({ data: fruit, selection: { mode: 'multi', checkbox: true } });
    table.search('plum');
    rowBoxes(host)[0].click();
    expect(table.getSelectedRows()).toEqual([fruit[2]]);
    expect(table.getSelectedIndices()).toEqual([2]);

    const grouped = mount({
      data: [{ g: 'a', n: 1 }, { g: 'b', n: 2 }, { g: 'a', n: 3 }],
      grouping: { enabled: true, columns: ['g'] }, selection: { mode: 'multi' },
    });
    click(cell(grouped.host, 1, 1));
    expect(grouped.table.getSelectedRows()).toEqual([{ g: 'a', n: 3 }]);
  });

  it('keeps identical rows apart', () => {
    const row = { n: 1 };
    const { table, host } = mount({ data: [row, row, row], selection: { mode: 'multi' } });
    click(cell(host, 1, 0));
    expect(table.getSelectedIndices()).toEqual([1]);
  });

  it('follows the record when rows are added or removed, and forgets replaced data', () => {
    const { table } = mount({ data: seq(4), selection: { mode: 'multi' } });
    table.selectRow(2);
    table.removeRow(0);
    expect(table.getSelectedRows()).toEqual([{ id: 2, name: 'n2' }]);
    table.addRow({ id: 9, name: 'n9' }, 0);
    expect(table.getSelectedIndices()).toEqual([2]);
    table.removeRow((r: any) => r.id === 2);
    expect(table.getSelectedRows()).toEqual([]);
    table.selectRow(0);
    table.setData(seq(3));
    expect(table.getSelectedRows()).toEqual([]);
  });

  it('selects and edits tree children', () => {
    const { table, host } = mount({
      data: [{ n: 'root', children: [{ n: 'kid' }] }, { n: 'other' }], columns: [{ field: 'n' }],
      treeData: { enabled: true, expandAll: true }, selection: { mode: 'multi' }, editing: { enabled: true },
    });
    click(cell(host, 1, 0));
    expect(table.getSelectedRows()).toEqual([{ n: 'kid' }]);
    const input = edit(host, 1, 0);
    input.value = 'child';
    press(input, 'Enter');
    expect(table.getData()[0].children[0].n).toBe('child');
    expect(table.getData()[1].n).toBe('other');
  });
});

describe('selection', () => {
  it('extends a shift range over the displayed order', () => {
    const { table, host } = mount({ data: [3, 1, 4, 2].map(n => ({ n })), selection: { mode: 'multi' } });
    table.sort('n', 'asc');
    click(cell(host, 0, 0));
    click(cell(host, 1, 0), { shiftKey: true });
    expect(table.getSelectedRows().map(r => r.n).sort()).toEqual([1, 2]);
  });

  it('keeps one row in single mode', () => {
    const { table, host } = mount({ data: seq(3), selection: { mode: 'single', checkbox: true } });
    rowBoxes(host)[0].click();
    rowBoxes(host)[1].click();
    expect(table.getSelectedIndices()).toEqual([1]);
    expect(rowBoxes(host).map(b => b.checked)).toEqual([false, true, false]);
    expect(headerBox(host)).toBeNull();
  });

  it('checks the header box for a fully selected page', () => {
    const { table, host } = mount({ data: seq(30), selection: { mode: 'multi', checkbox: true } });
    headerBox(host).click();
    expect(table.getSelectedIndices()).toHaveLength(25);
    expect([headerBox(host).checked, headerBox(host).indeterminate]).toEqual([true, false]);
    expect(table.getTableApi().getIsAllPageRowsSelected()).toBe(true);
    table.goToPage(2);
    expect([headerBox(host).checked, headerBox(host).indeterminate]).toEqual([false, false]);
    table.goToPage(1);
    rowBoxes(host)[0].click();
    expect([headerBox(host).checked, headerBox(host).indeterminate]).toEqual([false, true]);
  });

  it('reports the rows cleared by a filter', () => {
    const selectionChange = vi.fn();
    const { table, host } = mount({
      data: seq(3), selection: { mode: 'multi', checkbox: true }, events: { selectionChange },
    });
    table.selectAll();
    table.setFilter('name', 'n1');
    expect(selectionChange).toHaveBeenCalledTimes(2);
    expect(selectionChange.mock.calls[1][0]).toMatchObject({ selected: [], removed: seq(3) });
    expect(headerBox(host).checked).toBe(false);
  });

  it('updates rows in place, including cells that show the selection', () => {
    const { host } = mount({
      data: seq(2), selection: { mode: 'multi' },
      columns: [{ field: 'id' }, { field: 'name', cell: ({ row }: any) => (row.getIsSelected() ? 'yes' : 'no') }],
    });
    const td = cell(host, 0, 0);
    click(td);
    expect(td.isConnected).toBe(true);
    expect(cell(host, 0, 1).textContent).toBe('yes');
  });
});

describe('grouped and tree rows', () => {
  const groupedOf = (data: any[], extra: any = {}) =>
    mount({ data, ...extra, grouping: { enabled: true, columns: ['g'], ...extra.grouping } });

  it('reaches every row and repeats the header on the next page', () => {
    const data = Array.from({ length: 25 }, (_, i) => ({ g: `g${i % 5}`, n: i }));
    const { table, host } = groupedOf(data, { pagination: { pageSize: 7 } });
    expect(table.getPageInfo()).toMatchObject({ totalPages: 4, totalRows: 25 });
    expect(bodyRows(host).slice(0, 2)).toEqual(['▼ g: g0 (5)', 'g0,0']);
    table.goToPage(2);
    expect(bodyRows(host)[0]).toBe('▼ g: g1 (5)');
    const seen = [1, 2, 3, 4].flatMap(p => {
      table.goToPage(p);
      return all(host, 'tr.katucharts-dt-row').map(tr => (tr as HTMLTableRowElement).cells[1].textContent);
    });
    expect(new Set(seen).size).toBe(25);
  });

  it('sorts inside the groups and keeps collapsed headers', () => {
    const { table, host } = groupedOf([{ g: 'b', n: 4 }, { g: 'a', n: 2 }, { g: 'b', n: 1 }, { g: 'a', n: 3 }]);
    table.sort('n', 'asc');
    expect(bodyRows(host)).toEqual(['▼ g: b (2)', 'b,1', 'b,4', '▼ g: a (2)', 'a,2', 'a,3']);
    click(host.querySelector('.katucharts-dt-group-header td')!);
    expect(bodyRows(host)).toEqual(['▶ g: b (2)', '▼ g: a (2)', 'a,2', 'a,3']);
    table.sort('g', 'asc');
    expect(bodyRows(host)[0]).toBe('▼ g: a (2)');
  });

  it('starts collapsed when asked and responds to the expand methods', () => {
    const { table, host } = groupedOf([{ g: 'a', n: 1 }, { g: 'b', n: 2 }], { grouping: { expanded: false } });
    expect(bodyRows(host)).toHaveLength(2);
    expect(table.getFilteredData()).toHaveLength(2);
    table.expandGroup('a');
    expect(bodyRows(host)).toHaveLength(3);
    table.expandAll();
    expect(bodyRows(host)).toHaveLength(4);
    table.collapseAll();
    expect(bodyRows(host)).toHaveLength(2);
    expect(footer(host)).toBe('Showing 1-2 of 2');
  });

  it('sorts siblings under their parent', () => {
    const { table, host } = mount({
      data: [{ n: 'c', children: [{ n: 'z' }, { n: 'a' }] }, { n: 'b' }], columns: [{ field: 'n' }],
      treeData: { enabled: true, expandAll: true },
    });
    table.sort('n', 'asc');
    expect(bodyRows(host)).toEqual(['b', '▼ c', 'a', 'z']);
  });

  it('opens tree nodes from the arrow and counts the rows they add', () => {
    const { table, host } = mount({
      data: [{ n: 'root', children: seq(3).map(r => ({ n: r.name })) }], columns: [{ field: 'n' }],
      treeData: { enabled: true, expandAll: false }, pagination: { pageSize: 2 },
    });
    expect(bodyRows(host)).toEqual(['▶ root']);
    host.querySelector<HTMLElement>('tbody span')!.click();
    expect(bodyRows(host)).toEqual(['▼ root', 'n0']);
    expect(table.getPageInfo()).toMatchObject({ totalPages: 2, totalRows: 4 });
  });

  it('opens and closes detail rows', () => {
    const renderer = (row: any) => Object.assign(document.createElement('p'), { textContent: `detail ${row.id}` });
    const { host } = mount({
      data: seq(2), masterDetail: { enabled: true, expandOnRowClick: true, singleExpand: true, renderer },
    });
    const details = () => all(host, '.katucharts-dt-detail').map(el => el.textContent);
    click(cell(host, 0, 1));
    expect(details()).toEqual(['detail 0']);
    click(cell(host, 1, 1));
    expect(details()).toEqual(['detail 1']);
    host.querySelectorAll<HTMLElement>('.katucharts-dt-detail-toggle')[1].click();
    expect(details()).toEqual([]);
  });
});

describe('virtual scrolling', () => {
  it('moves the window and covers the whole result', async () => {
    const { table, host } = mount({ data: seq(1000), selection: { mode: 'multi' } });
    const body = host.querySelector<HTMLElement>('.katucharts-dt-body-scroll')!;
    const ids = () => all<HTMLTableRowElement>(host, 'tr.katucharts-dt-row').map(tr => Number(tr.cells[0].textContent));
    const kept = cell(host, 12, 0);
    body.scrollTop = 72;
    body.dispatchEvent(new Event('scroll'));
    expect(kept.isConnected).toBe(true);
    await new Promise(r => setTimeout(r, 30));
    body.scrollTop = 20000;
    body.dispatchEvent(new Event('scroll'));
    expect(ids()).toContain(560);
    expect(ids()).not.toContain(0);
    expect(ids()).toEqual([...ids()].sort((a, b) => a - b));

    expect(table.getFilteredData()).toHaveLength(1000);
    expect(table.getCSV().split('\n')).toHaveLength(1001);
    table.selectAll();
    expect(table.getSelectedRows()).toHaveLength(1000);

    table.sort('id', 'desc');
    expect(ids()[0]).toBe(999);
    table.setFilter('name', 'n99');
    expect(ids()).toEqual([999, 998, 997, 996, 995, 994, 993, 992, 991, 990, 99]);
  });

  it('gives way to paging that was asked for', () => {
    const { host } = mount({ data: seq(1000), pagination: { enabled: true, pageSize: 10 } });
    expect(footer(host)).toBe('Showing 1-10 of 1,000'.replace(',', ''));
    expect(mount({ data: seq(1000), virtualScroll: { enabled: false } }).host.querySelector('.katucharts-dt-footer')).not.toBeNull();
  });
});
