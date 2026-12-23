// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { all, bodyRows, cell, click, edit, footer, mount, press, seq, wait } from './datatable-helpers';

describe('sorting and filtering values', () => {
  const sorted = (values: any[], column: any = {}) => {
    const { table } = mount({ data: values.map(v => ({ v })), columns: [{ field: 'v', ...column }] });
    table.sort('v', 'asc');
    return table.getFilteredData().map(r => r.v);
  };

  it('orders untyped columns by their values without reformatting them', () => {
    expect(sorted([10, 9, 100])).toEqual([9, 10, 100]);
    expect(sorted(['b', 10, 'a', 9, null])).toEqual([null, 9, 10, 'a', 'b']);
    expect(sorted([10, 9, 100], { type: 'string' })).toEqual([10, 100, 9]);
    expect(bodyRows(mount({ data: [{ v: 2024 }], columns: [{ field: 'v' }] }).host)).toEqual(['2024']);
  });

  it('keeps invalid values together at one end', () => {
    expect(sorted([3, 'N/A', 1, 2, 'x', '', 0, 5], { type: 'number' })).toEqual(['N/A', 'x', '', 0, 1, 2, 3, 5]);
    expect(sorted(['2024-03-01', 'n/a', '2024-01-01'], { type: 'date' })).toEqual(['n/a', '2024-01-01', '2024-03-01']);
  });

  it('leaves empty cells out of ranges', () => {
    const { table } = mount({
      data: [5, null, '', 50].map(v => ({ v })), columns: [{ field: 'v', type: 'number' }],
    });
    table.setFilter('v', { min: null, max: 10 });
    expect(table.getFilteredData()).toEqual([{ v: 5 }]);
    table.setFilter('v', { min: null, max: null });
    expect(table.getFilteredData()).toHaveLength(4);
  });

  it('reads plain dates as local days and includes the last day of a range', () => {
    const late = new Date(2024, 0, 15, 23, 0);
    const { table, host } = mount({
      data: [{ d: '2024-01-15' }, { d: late }, { d: null }],
      columns: [{ field: 'd', type: 'date', filterType: 'daterange' }],
    });
    expect(cell(host, 0, 0).textContent).toBe(new Date(2024, 0, 15).toLocaleDateString());
    table.setFilter('d', { from: '2024-01-15', to: '2024-01-15' });
    expect(table.getFilteredData()).toHaveLength(2);
    table.setFilter('d', '2024-01-15');
    expect(table.getFilteredData()).toHaveLength(2);
    table.setFilter('d', new Date(2024, 0, 16));
    expect(table.getFilteredData()).toHaveLength(0);
  });

  it('orders generated filter options by value', () => {
    const { host } = mount({ data: [10, 9, 1].map(v => ({ v })), columns: [{ field: 'v', filterType: 'select' }] });
    click(host.querySelector('button.katucharts-dt-filter-input')!);
    expect(all(document, '.katucharts-dt-menu-item').map(el => el.textContent)).toEqual(['All', '1', '9', '10']);
  });
});

describe('text reaching the DOM', () => {
  it('shows filter labels and column titles as text', () => {
    const markup = '<img src=x>';
    const { host } = mount({ data: [{ c: markup }], columns: [{ field: 'c', filterType: 'select' }] });
    click(host.querySelector('button.katucharts-dt-filter-input')!);
    click(all(document, '.katucharts-dt-menu-item')[1]);
    expect(host.querySelector('.katucharts-dt-filter-input')!.textContent).toBe(markup);

    const faceted = mount({ data: [{ c: 1 }], columns: [{ field: 'c', title: markup, filterType: 'faceted' }] });
    expect(faceted.host.querySelector('.katucharts-dt-filter-input')!.textContent).toBe(markup);
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('active search and filters', () => {
  const values = (host: HTMLElement, selector: string) => all<HTMLInputElement>(host, selector).map(i => i.value);

  it('stay visible after a redraw', () => {
    const { table, host } = mount({ data: seq(3), columns: [{ field: 'id' }, { field: 'name' }], search: { enabled: true } });
    table.search('n1');
    table.setFilter('name', 'n1');
    expect(values(host, '.katucharts-dt-filter-input')).toEqual(['', 'n1']);
    table.redraw();
    table.setData(seq(5));
    expect(values(host, '.katucharts-dt-filter-input')).toEqual(['', 'n1']);
    expect(values(host, '.katucharts-dt-search input')).toEqual(['n1']);
    table.clearFilter();
    expect(values(host, '.katucharts-dt-filter-input')).toEqual(['', '']);
  });

  it('are shown when they come from initialState', () => {
    const { host } = mount({ data: seq(3), initialState: { columnFilters: [{ id: 'name', value: 'n1' }] } });
    expect(values(host, '.katucharts-dt-filter-input')).toContain('n1');
  });

  it('drops a pending query on Escape', async () => {
    const { table, host } = mount({ data: seq(3), search: { enabled: true, debounceMs: 10 } });
    const input = host.querySelector<HTMLInputElement>('.katucharts-dt-search input')!;
    input.value = 'n1';
    input.dispatchEvent(new Event('input'));
    press(input, 'Escape');
    await wait(30);
    expect(table.getFilteredData()).toHaveLength(3);
  });
});

describe('cell editing', () => {
  it('changes nothing without an edit', () => {
    const cellEdit = vi.fn();
    const date = new Date(2024, 0, 5, 22);
    const { table, host } = mount({
      data: [{ s: null, d: date }], columns: [{ field: 's' }, { field: 'd', type: 'date' }],
      editing: { enabled: true }, events: { cellEdit },
    });
    for (const col of [0, 1]) press(edit(host, 0, col), 'Enter');
    expect(cellEdit).not.toHaveBeenCalled();
    expect(table.getData()).toEqual([{ s: null, d: date }]);
  });

  it('keeps the type of the value', () => {
    const { table, host } = mount({
      data: [{ n: 1, d: new Date(2024, 0, 5, 22, 30), t: 5 }],
      columns: [{ field: 'n', type: 'number', editor: 'select', editorOptions: [1, 2, 3] }, { field: 'd', type: 'date' }, { field: 't' }],
      editing: { enabled: true },
    });
    const select = edit(host, 0, 0) as unknown as HTMLSelectElement;
    select.selectedIndex = 2;
    select.dispatchEvent(new Event('change'));
    const date = edit(host, 0, 1);
    expect(date.value).toBe('2024-01-05');
    date.value = '2024-02-10';
    press(date, 'Enter');
    const text = edit(host, 0, 2);
    text.value = '6';
    press(text, 'Enter');
    expect(table.getData()).toEqual([{ n: 3, d: new Date(2024, 1, 10, 22, 30), t: 6 }]);
  });

  it('restores the formatted cell on cancel', () => {
    const { host } = mount({
      data: [{ v: 1234.5, b: true }], editing: { enabled: true },
      columns: [{ field: 'v', type: 'number', formatter(this: any) { return `$${this.value}`; } }, { field: 'b', type: 'boolean' }],
    });
    for (const col of [0, 1]) press(edit(host, 0, col), 'Escape');
    expect(bodyRows(host)).toEqual(['$1234.5,✔']);
  });

  it('keeps one editor open, cancelling an invalid one', () => {
    const { table, host } = mount({
      data: [{ a: 'x', b: 'y' }], columns: [{ field: 'a', validator: (v: any) => v !== '' }, { field: 'b' }],
      editing: { enabled: true },
    });
    edit(host, 0, 0).value = '';
    edit(host, 0, 1);
    expect(all(host, 'tbody input')).toHaveLength(1);
    expect(table.getData()[0].a).toBe('x');
  });
});

describe('export', () => {
  it('covers all filtered rows and reads accessors', () => {
    const { table } = mount({ data: seq(100) });
    expect(table.getFilteredData()).toHaveLength(100);
    expect(table.getCSV().split('\n')).toHaveLength(101);
    table.setFilter('name', 'n1');
    expect(JSON.parse(table.getJSON())).toHaveLength(11);

    const sums = mount({
      data: [{ a: 1.5, b: 2 }, { a: -1e-7, b: 0 }], columns: [{ id: 'sum', accessorFn: (r: any) => r.a + r.b }],
      exporting: { csv: { decimalPoint: ',', delimiter: ';' } },
    }).table;
    expect(sums.getCSV()).toBe('Sum\n3,5\n-1e-7');
    expect(JSON.parse(sums.getJSON())[0]).toEqual({ sum: 3.5 });
    expect(sums.getHTML()).toContain('<td>3.5</td>');
  });
});

describe('documented options and methods', () => {
  it('passes the value and the row to formatters and cell styles', () => {
    const { host } = mount({
      data: [{ name: 'a', value: 1 }],
      columns: [{ id: 'name', title: 'Name', type: 'string' }, {
        id: 'value', title: 'Value', type: 'number',
        formatter: (v: number, row: any) => `${row.name}${v.toFixed(2)}`, cellStyle: (v: number) => ({ order: String(v) }),
      }],
    });
    expect(bodyRows(host)).toEqual(['a,a1.00']);
    expect(cell(host, 0, 1).style.order).toBe('1');
  });

  it('accepts the aliases', () => {
    const { table, host } = mount({
      data: seq(5), selection: { enabled: true, mode: 'multiple' }, pagination: { pageSizeOptions: [1, 2] },
      export: { filename: 'x' },
    });
    click(cell(host, 0, 0));
    click(cell(host, 1, 0), { ctrlKey: true });
    expect(table.getSelectedRows()).toHaveLength(2);
    table.clearSelection();
    table.selectRows([1, 2, 99]);
    table.deselectRows([1]);
    expect(table.getSelectedIndices()).toEqual([2]);
    table.deselectRows();
    expect(table.getSelectedIndices()).toEqual([]);
    table.filter([{ column: 'name', value: 'n3' }]);
    expect(table.getFilteredData()).toEqual([{ id: 3, name: 'n3' }]);
    table.setData([{ x: 1 }], [{ field: 'x', title: 'X' }]);
    expect(table.getColumns().map(c => c.title)).toEqual(['X']);
  });

  it('does not notify for a silent selection', () => {
    const selectionChange = vi.fn();
    const { table, host } = mount({ data: seq(2), selection: { mode: 'multi' }, events: { selectionChange } });
    table.selectRows([0], false);
    expect(selectionChange).not.toHaveBeenCalled();
    expect(host.querySelectorAll('tr.is-selected')).toHaveLength(1);
  });
});

describe('update', () => {
  it('applies the options it is given', () => {
    const { table, host } = mount({ data: seq(30), columns: [{ field: 'id' }] });
    table.sort('id', 'desc');
    table.update({ pagination: { pageSize: 10 } });
    expect(all(host, 'tr.katucharts-dt-row')).toHaveLength(10);
    table.update({ columns: [{ field: 'name' }] });
    expect(bodyRows(host)[0]).toBe('n29');
    table.update({ selection: { mode: 'single' } });
    click(cell(host, 0, 0));
    expect(table.getSelectedRows()).toEqual([{ id: 29, name: 'n29' }]);
    table.update({ style: { theme: 'dark' }, editing: { enabled: true } });
    expect(host.querySelector('.katucharts-datatable')!.getAttribute('data-theme')).toBe('dark');
    expect(edit(host, 0, 0)).not.toBeNull();
  });

  it('keeps hidden and resized columns when only the data changes', () => {
    const { table, host } = mount({ data: seq(3) });
    table.hideColumn('id');
    table.update({ data: seq(2) });
    table.setData(seq(4));
    expect(bodyRows(host)[0]).toBe('n0');
  });

  it('opens on the initial page', () => {
    const { host } = mount({ data: seq(30), initialState: { pagination: { pageSize: 10, pageIndex: 1 } } });
    expect(footer(host)).toBe('Showing 11-20 of 30');
  });

  it('clamps the page when rows go away', () => {
    const { table, host } = mount({ data: seq(30) });
    table.goToPage(2);
    table.removeRow((r: any) => r.id >= 10);
    expect(footer(host)).toBe('Showing 1-10 of 10');
  });
});

describe('header', () => {
  it('follows a dragged column and keeps the table width in step', () => {
    const { table, host } = mount({ data: [{ a: 1, b: 2 }], columns: [{ field: 'a', width: 200 }, { field: 'b', width: 100, pinned: 'left' }] });
    const handle = host.querySelector('.katucharts-dt-resize-handle')!;
    handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 50 }));
    expect(all(host, 'col').map(c => c.style.width)).toEqual(['250px', '100px', '250px', '100px']);
    expect(all(host, 'table').map(t => t.style.width)).toEqual(['350px', '350px']);
    document.dispatchEvent(new MouseEvent('mouseup'));
    expect(table.getColumns()[0].width).toBe(250);
  });

  it('shows the sort after a click', () => {
    const { host } = mount({ data: seq(2) });
    const th = host.querySelector('th')!;
    click(th);
    expect([th.getAttribute('aria-sort'), th.classList.contains('is-sorted')]).toEqual(['ascending', true]);
  });

  it('sorts from the keyboard', () => {
    const { table, host } = mount({ data: seq(2), sorting: { multiSort: true } });
    const [first, second] = all<HTMLTableCellElement>(host, 'th');
    expect([first.tabIndex, second.tabIndex]).toEqual([0, 0]);
    press(first, 'Enter');
    press(first, ' ');
    press(first, 'a');
    expect(table.getSortState()).toEqual([{ column: 'id', direction: 'desc' }]);
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
    expect(table.getSortState()).toHaveLength(2);

    const repeated = new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true, cancelable: true });
    first.dispatchEvent(repeated);
    expect(repeated.defaultPrevented).toBe(true);
    press(first.firstElementChild!, 'Enter');
    expect(table.getSortState()).toHaveLength(2);
  });

  it('keeps headers that cannot be sorted out of the tab order', () => {
    const { host } = mount({ data: seq(1), columns: [{ field: 'id', sortable: false }, { field: 'name', header: () => '<b>N</b>' }] });
    expect(all(host, 'th').map(th => th.tabIndex)).toEqual([-1, -1]);
  });

  it('numbers the columns of array rows', () => {
    const titles = (host: HTMLElement) => all(host, 'th').map(th => th.textContent);
    const { table, host } = mount({ data: [[1, 'x'], [3, 'y']] });
    expect(titles(host)).toEqual(['Column 1', 'Column 2']);
    expect(table.getColumns().map(c => c.type)).toEqual(['number', 'string']);
    table.update({ data: [[1, 2, 3]] });
    expect(titles(host)).toEqual(['Column 1', 'Column 2', 'Column 3']);
    table.setData([{ 0: 1, b: 2 }]);
    expect(titles(host)).toEqual(['0', 'B']);
    table.setData([[1, 2], [3, 4]]);
    expect(titles(host)).toEqual(['Column 1', 'Column 2']);
  });

  it('puts header groups over their own columns', () => {
    const { host } = mount({
      data: [{ a: 1, b: 2, c: 3 }], selection: { mode: 'multi', checkbox: true },
      headerGroups: [{ title: 'BC', columns: ['b', 'c'] }],
    });
    const cells = Array.from(host.querySelector<HTMLTableRowElement>('thead tr')!.cells);
    expect(cells.map(th => [th.textContent, th.colSpan])).toEqual([['', 1], ['', 1], ['BC', 2]]);
  });
});

describe('locale', () => {
  it('falls back to the base language and translates the search box', () => {
    const { host } = mount({ data: seq(1), locale: 'es-MX', search: { enabled: true } });
    expect(host.querySelector<HTMLInputElement>('.katucharts-dt-search input')!.placeholder).toBe('Buscar...');
  });
});
