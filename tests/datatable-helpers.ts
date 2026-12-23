import { afterEach } from 'vitest';
import { DataTable } from '../src/datatable';

const tables: DataTable[] = [];

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as any;

afterEach(() => {
  while (tables.length) tables.pop()!.destroy();
  document.body.innerHTML = '';
});

export function mount(options: any): { table: DataTable; host: HTMLElement } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const table = new DataTable(host, options);
  tables.push(table);
  return { table, host };
}

export const all = <T extends Element = HTMLElement>(root: ParentNode, selector: string) =>
  Array.from(root.querySelectorAll<T>(selector));

/** Text of every body row, cells joined with a comma. */
export const bodyRows = (host: HTMLElement) =>
  all<HTMLTableRowElement>(host, 'tbody tr').map(tr => Array.from(tr.cells).map(td => td.textContent).join(','));

export const cell = (host: HTMLElement, row: number, col: number) =>
  all<HTMLTableRowElement>(host, 'tr.katucharts-dt-row')[row].cells[col];

export const click = (el: Element, init: MouseEventInit = {}) =>
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));

export const press = (el: Element, key: string) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

/** Double-click a cell and return the editor's field. */
export function edit(host: HTMLElement, row: number, col: number): HTMLInputElement {
  const td = cell(host, row, col);
  td.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  return td.querySelector('input, select') as HTMLInputElement;
}

export const footer = (host: HTMLElement) => host.querySelector('.katucharts-dt-page-info')?.textContent;

export const seq = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, name: `n${i}` }));

export const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
