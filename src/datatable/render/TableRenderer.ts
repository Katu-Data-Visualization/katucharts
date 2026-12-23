/**
 * Main HTML table rendering engine with virtual scrolling support.
 */

import type {
  InternalColumnDef, ProcessedRow, ProcessedResult,
  GroupingOptions, MasterDetailOptions,
  TreeDataOptions, DataTableLangOptions,
} from '../../types/datatable-options';
import type { TableTheme } from '../themes/TableTheme';
import type { EventBus } from '../../core/EventBus';
import type { TableApi, TableHost } from '../api/TableApi';
import { CellRenderer } from './CellRenderer';
import { HeaderRenderer } from './HeaderRenderer';
import type { VirtualLayout } from './VirtualLayout';
import { throttle } from '../../utils/throttle';

interface UpdateOptions {
  selectionCheckbox: boolean;
  grouping?: GroupingOptions;
  masterDetail?: MasterDetailOptions;
  treeData?: TreeDataOptions;
  /** Set when the body scrolls virtually; owns the position of every row. */
  virtual?: VirtualLayout | null;
  isSelected: (record: any) => boolean;
  noDataText: string;
  api?: TableApi | null;
  host?: TableHost | null;
}

interface RenderOptions extends UpdateOptions {
  height?: number | string;
  sortingEnabled: boolean;
  filteringEnabled: boolean;
  filterPosition: string;
  resizingEnabled: boolean;
  selectAll: boolean;
  headerGroups?: any[];
  loadingText: string;
  bodyClass?: string;
  tableClass?: string;
}

interface RenderedRow {
  tr: HTMLTableRowElement;
  detail: HTMLTableRowElement | null;
}

const CHECKBOX_WIDTH = 44;

export class TableRenderer {
  private theme: TableTheme;
  private events: EventBus;
  private lang: DataTableLangOptions;
  private cellRenderer: CellRenderer;
  private headerRenderer: HeaderRenderer;

  private tableContainer: HTMLDivElement | null = null;
  private headerScrollContainer: HTMLDivElement | null = null;
  private bodyScrollContainer: HTMLDivElement | null = null;
  private headerTable: HTMLTableElement | null = null;
  private bodyTable: HTMLTableElement | null = null;
  private tbody: HTMLTableSectionElement | null = null;
  private colgroup: HTMLTableColElement | null = null;
  private headerColgroup: HTMLTableColElement | null = null;
  private spacer: HTMLDivElement | null = null;
  private loadingOverlay: HTMLDivElement | null = null;

  private rendered = new Map<ProcessedRow, RenderedRow>();
  private columns: InternalColumnDef[] = [];
  private options: UpdateOptions | null = null;
  private startIndex = 0;

  constructor(
    theme: TableTheme,
    events: EventBus,
    formatters?: Record<string, (value: any) => string>,
    lang: DataTableLangOptions = {}
  ) {
    this.theme = theme;
    this.events = events;
    this.lang = lang;
    this.cellRenderer = new CellRenderer(theme, formatters);
    this.headerRenderer = new HeaderRenderer(theme, events, lang);
  }

  /** Swap the active locale strings; takes effect on the next render. */
  setLang(lang: DataTableLangOptions): void {
    this.lang = lang;
    this.headerRenderer.setLang(lang);
  }

  setFormatters(formatters: Record<string, (value: any) => string>): void {
    this.cellRenderer.updateFormatters(formatters);
  }

  render(parent: HTMLElement, columns: InternalColumnDef[], result: ProcessedResult, options: RenderOptions): void {
    this.cleanup();
    this.cellRenderer.setApi(options.api ?? null, options.host ?? null);

    this.tableContainer = document.createElement('div');
    this.tableContainer.className = 'katucharts-dt-table-container';

    this.columns = columns;
    this.options = options;
    const virtual = options.virtual;
    const tableWidth = this.tableWidth();

    this.headerScrollContainer = document.createElement('div');
    this.headerScrollContainer.className = 'katucharts-dt-header-scroll';
    this.headerTable = document.createElement('table');
    this.headerTable.style.width = `${tableWidth}px`;
    if (options.tableClass) this.headerTable.className = options.tableClass;
    if (this.theme.userTableStyle) Object.assign(this.headerTable.style, this.theme.userTableStyle);

    this.headerColgroup = this.createColgroup(columns, options.selectionCheckbox);
    this.headerTable.appendChild(this.headerColgroup);

    this.headerRenderer.render(this.headerTable, columns, {
      sortingEnabled: options.sortingEnabled,
      filteringEnabled: options.filteringEnabled,
      filterPosition: options.filterPosition,
      resizingEnabled: options.resizingEnabled,
      selectionCheckbox: options.selectionCheckbox,
      selectAll: options.selectAll,
      headerGroups: options.headerGroups,
      api: options.api,
      host: options.host,
    });

    this.headerScrollContainer.appendChild(this.headerTable);
    this.tableContainer.appendChild(this.headerScrollContainer);

    this.bodyScrollContainer = document.createElement('div');
    this.bodyScrollContainer.className = 'katucharts-dt-body-scroll';
    if (options.bodyClass) this.bodyScrollContainer.className += ` ${options.bodyClass}`;
    if (this.theme.userBodyStyle) Object.assign(this.bodyScrollContainer.style, this.theme.userBodyStyle);
    if (options.height != null) {
      this.bodyScrollContainer.style.maxHeight =
        typeof options.height === 'number' ? `${options.height}px` : options.height;
    }

    if (virtual) {
      this.bodyScrollContainer.classList.add('katucharts-dt-virtual');
      this.spacer = document.createElement('div');
      this.spacer.style.width = `${tableWidth}px`;
      this.spacer.style.position = 'relative';
      this.bodyScrollContainer.appendChild(this.spacer);
    }

    this.bodyTable = document.createElement('table');
    this.bodyTable.style.width = `${tableWidth}px`;
    if (options.tableClass) this.bodyTable.className = options.tableClass;
    if (this.theme.userTableStyle) Object.assign(this.bodyTable.style, this.theme.userTableStyle);

    if (virtual) {
      this.bodyTable.style.position = 'absolute';
      this.bodyTable.style.top = '0';
      this.bodyTable.style.left = '0';
    }

    this.colgroup = this.createColgroup(columns, options.selectionCheckbox);
    this.bodyTable.appendChild(this.colgroup);

    this.tbody = document.createElement('tbody');
    this.bodyTable.appendChild(this.tbody);
    this.fillBody(result);

    (this.spacer ?? this.bodyScrollContainer).appendChild(this.bodyTable);

    this.tableContainer.appendChild(this.bodyScrollContainer);

    /**
     * Keep the header horizontally aligned with the scrolled body.
     */
    const scroller = this.bodyScrollContainer;
    scroller.addEventListener('scroll', () => {
      if (this.headerScrollContainer) this.headerScrollContainer.scrollLeft = scroller.scrollLeft;
      this.events.emit('scroll', { scrollTop: scroller.scrollTop, scrollLeft: scroller.scrollLeft });
    });

    /**
     * The browser scrolls the header to a focused cell that was out of view,
     * before or after the event; the body follows once that has happened. A body
     * with a vertical scrollbar reaches a little further than the header.
     */
    const header = this.headerScrollContainer;
    header.addEventListener('focusin', () => {
      requestAnimationFrame(() => {
        const aligned = Math.min(scroller.scrollLeft, header.scrollWidth - header.clientWidth);
        if (Math.abs(header.scrollLeft - aligned) > 1) scroller.scrollLeft = header.scrollLeft;
      });
    });

    if (virtual) {
      scroller.addEventListener('scroll', throttle(() => {
        if (this.bodyScrollContainer !== scroller) return;
        this.events.emit('virtual:scroll', {
          scrollTop: scroller.scrollTop,
          viewportHeight: scroller.clientHeight,
        });
      }, 16));
    }

    this.loadingOverlay = document.createElement('div');
    this.loadingOverlay.className = 'katucharts-dt-loading';
    this.loadingOverlay.style.display = 'none';
    this.loadingOverlay.innerHTML = `<span class="katucharts-dt-spinner"></span><span>${options.loadingText}</span>`;
    this.tableContainer.appendChild(this.loadingOverlay);

    parent.appendChild(this.tableContainer);
    this.placeVirtualRows();
  }

  /** Redraw every row. */
  updateRows(result: ProcessedResult, columns: InternalColumnDef[], options: UpdateOptions): void {
    if (!this.tbody) return;
    this.cellRenderer.setApi(options.api ?? null, options.host ?? null);
    this.columns = columns;
    this.options = options;
    this.fillBody(result);
    this.placeVirtualRows();
  }

  /**
   * Move the virtual window, keeping the rows that stay in it: rebuilding them
   * would drop the focus, an open editor and the hover state on every scroll.
   */
  updateWindow(result: ProcessedResult): void {
    if (!this.tbody || !result.rows.length) return;
    const keep = new Set(result.rows);
    const focused = this.tbody.ownerDocument.activeElement;

    for (const [row, { tr, detail }] of this.rendered) {
      if (keep.has(row)) continue;
      if (focused && (tr.contains(focused) || detail?.contains(focused))) {
        this.bodyScrollContainer!.tabIndex = -1;
        this.bodyScrollContainer!.focus({ preventScroll: true });
      }
      tr.remove();
      detail?.remove();
      this.rendered.delete(row);
    }

    this.startIndex = result.startIndex;
    let next: ChildNode | null = this.tbody.firstChild;
    for (const [i, row] of result.rows.entries()) {
      const existing = this.rendered.get(row);
      if (existing) next = (existing.detail ?? existing.tr).nextSibling;
      else this.insertRow(row, i, next);
    }
    this.placeVirtualRows();
  }

  /** Reflect the selection on the rows in place, so the elements being clicked survive. */
  updateSelection(): void {
    const isSelected = this.options?.isSelected;
    if (!isSelected) return;
    let i = -1;
    for (const [row, { tr }] of this.rendered) {
      i++;
      if (row._type !== 'data') continue;
      const selected = isSelected(row._data);
      if (tr.classList.contains('is-selected') === selected) continue;
      tr.classList.toggle('is-selected', selected);
      const checkbox = tr.querySelector<HTMLInputElement>(':scope > .katucharts-dt-checkbox-cell > input');
      if (checkbox) checkbox.checked = selected;
      this.refreshSelectionCells(row, tr, i);
    }
  }

  /** Redraw the cells whose callback shows whether the row is selected. */
  private refreshSelectionCells(row: ProcessedRow, tr: HTMLTableRowElement, position: number): void {
    const offset = this.options!.selectionCheckbox ? 1 : 0;
    this.visibleColumns().forEach((col, j) => {
      const td = tr.cells[j + offset];
      if (!td || !this.cellRenderer.dependsOnSelection(td) || td.classList.contains('is-editing')) return;
      const toggles = td.querySelectorAll(':scope > .katucharts-dt-toggle');
      const value = this.cellRenderer.resolveValue(row._data, col);
      this.cellRenderer.renderContent(td, value, row, col, this.rowPosition(row, position));
      td.prepend(...toggles);
    });
  }

  /** Open or close detail rows to match `_detailOpen`, leaving the rows themselves alone. */
  updateDetails(): void {
    for (const [row, entry] of this.rendered) {
      if (row._type !== 'data' || Boolean(row._detailOpen) === (entry.detail !== null)) continue;
      if (entry.detail) {
        entry.detail.remove();
        entry.detail = null;
      } else {
        entry.detail = this.createDetailRow(row);
        entry.tr.after(entry.detail);
      }
      const toggle = entry.tr.querySelector<HTMLElement>('.katucharts-dt-detail-toggle');
      if (toggle) this.setDetailToggle(toggle, Boolean(row._detailOpen));
    }
    this.placeVirtualRows();
  }

  /** Apply the columns' current widths and pinned offsets without redrawing. */
  updateColumnWidths(): void {
    const width = this.tableWidth();
    const visible = this.visibleColumns();
    const offset = this.options?.selectionCheckbox ? 1 : 0;

    for (const colgroup of [this.headerColgroup, this.colgroup]) {
      visible.forEach((col, i) => {
        const el = colgroup?.children[i + offset] as HTMLElement | undefined;
        if (el) el.style.width = `${col._computedWidth}px`;
      });
    }
    for (const el of [this.headerTable, this.bodyTable, this.spacer]) {
      if (el) el.style.width = `${width}px`;
    }

    const rows: HTMLTableRowElement[] = [...this.headerRenderer.getColumnRows()];
    for (const [row, { tr }] of this.rendered) if (row._type === 'data') rows.push(tr);
    for (const tr of rows) {
      visible.forEach((col, i) => {
        const cell = tr.cells[i + offset];
        if (!cell) return;
        if (cell.style.width) cell.style.width = `${col._computedWidth}px`;
        if (col.pinned === 'left') cell.style.left = `${col._pinnedOffset}px`;
        else if (col.pinned) cell.style.right = `${col._pinnedOffset}px`;
      });
    }
  }

  /**
   * Tables are sized to their columns (content width) rather than stretched to
   * fill, so short columns don't leave huge gaps and the selection column can't
   * push the total past the container into overflow.
   */
  private tableWidth(): number {
    return (this.options?.selectionCheckbox ? CHECKBOX_WIDTH : 0)
      + this.visibleColumns().reduce((sum, c) => sum + c._computedWidth, 0);
  }

  private visibleColumns(): InternalColumnDef[] {
    return this.columns.filter(c => c._visible);
  }

  /** Row number passed to formatters: stable while scrolling virtually, otherwise the place in the page. */
  private rowPosition(row: ProcessedRow, position: number): number {
    return this.options?.virtual ? row._index : position;
  }

  private fillBody(result: ProcessedResult): void {
    this.tbody!.replaceChildren();
    this.rendered.clear();
    this.startIndex = result.startIndex;
    if (result.rows.length === 0) this.renderNoData(this.options!.noDataText);
    else result.rows.forEach((row, i) => this.insertRow(row, i, null));
  }

  private insertRow(row: ProcessedRow, position: number, before: ChildNode | null): void {
    const tr = row._type === 'group-header' ? this.createGroupHeader(row) : this.createDataRow(row, position);
    if (this.options!.virtual) tr.style.height = `${this.options!.virtual.configuredRowHeight}px`;
    const detail = row._type === 'data' && row._detailOpen ? this.createDetailRow(row) : null;
    this.rendered.set(row, { tr, detail });
    this.tbody!.insertBefore(tr, before);
    if (detail) this.tbody!.insertBefore(detail, before);
  }

  /** Position the rendered rows, first adopting the heights they really have. */
  private placeVirtualRows(): void {
    const virtual = this.options?.virtual;
    if (!virtual || !this.spacer || !this.bodyTable) return;

    const details: Array<{ row: ProcessedRow; height: number }> = [];
    for (const [row, { detail }] of this.rendered) {
      if (detail) details.push({ row, height: detail.offsetHeight });
    }
    if (this.rendered.size) {
      const detailsHeight = details.reduce((sum, d) => sum + d.height, 0);
      const bodyHeight = this.tbody!.getBoundingClientRect().height;
      virtual.measure((bodyHeight - detailsHeight) / this.rendered.size, details);
    }

    this.spacer.style.height = `${virtual.totalHeight}px`;
    this.bodyTable.style.top = `${virtual.offsetOf(this.startIndex)}px`;
  }

  private createDataRow(row: ProcessedRow, position: number): HTMLTableRowElement {
    const options = this.options!;
    const rowIndex = row._originalIndex;
    const tr = document.createElement('tr');
    tr.className = 'katucharts-dt-row';
    const isSelected = options.isSelected(row._data);
    if (isSelected) tr.classList.add('is-selected');

    const userRowStyle = this.theme.rowStyle({ row: row._data, rowIndex });
    if (userRowStyle) Object.assign(tr.style, userRowStyle);

    if (options.selectionCheckbox) tr.appendChild(this.createCheckboxCell(row, isSelected));

    const visibleCols = this.visibleColumns();
    const firstCellIndent = (options.treeData?.enabled && row._depth > 0)
      ? row._depth * (options.treeData.indent ?? 20) : 0;

    visibleCols.forEach((col, j) => {
      const value = this.cellRenderer.resolveValue(row._data, col);
      const td = this.cellRenderer.createCell(tr, value, row, col, this.rowPosition(row, position));
      if (j === 0) {
        if (firstCellIndent > 0) td.style.paddingLeft = `${firstCellIndent + 16}px`;
        this.addToggles(td, row);
      }

      const payload = (originalEvent: MouseEvent) =>
        ({ value, row: row._data, column: col, rowIndex, colIndex: j, originalEvent });
      td.addEventListener('click', (e) => this.events.emit('cell:click', payload(e)));
      td.addEventListener('dblclick', (e) => this.events.emit('cell:dblclick', { ...payload(e), td }));
    });

    const emitRow = (event: string, extra: Record<string, any> = {}) =>
      this.events.emit(event, { row: row._data, rowIndex, ...extra });
    tr.addEventListener('mouseenter', () => emitRow('row:mouseenter'));
    tr.addEventListener('mouseleave', () => emitRow('row:mouseleave'));
    tr.addEventListener('click', (e) => emitRow('row:click', { originalEvent: e }));
    tr.addEventListener('dblclick', (e) => emitRow('row:dblclick', { originalEvent: e }));
    tr.addEventListener('contextmenu', (e) => {
      const offset = options.selectionCheckbox ? 1 : 0;
      const cellIndex = Array.from(tr.cells).findIndex(td => td.contains(e.target as Node));
      emitRow('row:contextmenu', { column: visibleCols[cellIndex - offset], originalEvent: e });
    });

    tr.setAttribute('data-row-index', row._rowId ?? String(rowIndex));
    return tr;
  }

  private createCheckboxCell(row: ProcessedRow, checked: boolean): HTMLTableCellElement {
    const td = document.createElement('td');
    td.className = 'katucharts-dt-td katucharts-dt-checkbox-cell';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'katucharts-dt-checkbox';
    checkbox.checked = checked;
    checkbox.setAttribute('aria-label', this.lang.selectRow ?? 'Select row');
    checkbox.addEventListener('click', (e) => e.stopPropagation());
    checkbox.addEventListener('change', () => {
      this.events.emit('selection:checkbox', {
        rowIndex: row._originalIndex, row: row._data, checked: checkbox.checked,
      });
    });
    td.appendChild(checkbox);
    return td;
  }

  /** Put the tree arrow and the detail arrow in front of the first cell's content. */
  private addToggles(td: HTMLTableCellElement, row: ProcessedRow): void {
    const toggles: HTMLElement[] = [];

    if (this.options!.treeData?.enabled && row._expanded !== undefined) {
      const toggle = this.createToggle(() => this.events.emit('tree:toggle', {
        rowIndex: row._originalIndex, row: row._data, expanded: !row._expanded,
      }));
      toggle.textContent = row._expanded ? '▼ ' : '▶ ';
      toggle.setAttribute('aria-expanded', String(row._expanded));
      toggles.push(toggle);
    }

    if (this.options!.masterDetail?.enabled) {
      const toggle = this.createToggle(() => this.events.emit('detail:toggle', {
        rowIndex: row._originalIndex, row: row._data, expanded: !row._detailOpen,
      }));
      toggle.classList.add('katucharts-dt-detail-toggle');
      this.setDetailToggle(toggle, Boolean(row._detailOpen));
      toggles.push(toggle);
    }

    td.prepend(...toggles);
  }

  private createToggle(onToggle: () => void): HTMLSpanElement {
    const toggle = document.createElement('span');
    toggle.className = 'katucharts-dt-toggle';
    toggle.setAttribute('role', 'button');
    toggle.tabIndex = 0;
    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      onToggle();
    });
    toggle.addEventListener('dblclick', (e) => e.stopPropagation());
    toggle.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      onToggle();
    });
    return toggle;
  }

  private setDetailToggle(toggle: HTMLElement, open: boolean): void {
    const { expandIcon, collapseIcon } = this.options!.masterDetail!;
    toggle.textContent = `${open ? collapseIcon ?? '▼' : expandIcon ?? '▶'} `;
    toggle.setAttribute('aria-expanded', String(open));
  }

  private createGroupHeader(row: ProcessedRow): HTMLTableRowElement {
    const options = this.options!;
    const tr = document.createElement('tr');
    tr.className = 'katucharts-dt-group-header';
    const td = document.createElement('td');
    td.colSpan = this.columnSpan();

    const icon = row._expanded ? '▼' : '▶';
    const count = options.grouping?.showCount !== false ? ` (${row._groupCount})` : '';

    if (options.grouping?.headerFormatter) {
      td.innerHTML = options.grouping.headerFormatter.call({
        value: row._groupValue, column: row._groupColumn!, count: row._groupCount!,
      });
    } else {
      td.textContent = `${icon} ${row._groupColumn}: ${row._groupValue}${count}`;
    }

    td.addEventListener('click', () => {
      this.events.emit('group:toggle', {
        groupValue: row._groupValue, groupColumn: row._groupColumn, expanded: !row._expanded,
      });
    });

    tr.appendChild(td);
    return tr;
  }

  private createDetailRow(row: ProcessedRow): HTMLTableRowElement {
    const masterDetail = this.options!.masterDetail!;
    const tr = document.createElement('tr');
    tr.className = 'katucharts-dt-detail';
    const td = document.createElement('td');
    td.colSpan = this.columnSpan();

    if (masterDetail.height && masterDetail.height !== 'auto') {
      td.style.height = `${masterDetail.height}px`;
      td.style.overflow = 'auto';
    }
    if (masterDetail.renderer) {
      const result = masterDetail.renderer(row._data, td);
      if (result instanceof HTMLElement) td.appendChild(result);
    }

    tr.appendChild(td);
    return tr;
  }

  private columnSpan(): number {
    return this.visibleColumns().length + (this.options!.selectionCheckbox ? 1 : 0) || 1;
  }

  private renderNoData(text: string): void {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.className = 'katucharts-dt-nodata';
    td.colSpan = this.columnSpan();
    td.textContent = text;
    tr.appendChild(td);
    this.tbody!.appendChild(tr);
  }

  private createColgroup(columns: InternalColumnDef[], hasCheckbox: boolean): HTMLTableColElement {
    const colgroup = document.createElement('colgroup');
    if (hasCheckbox) {
      const col = document.createElement('col');
      col.style.width = `${CHECKBOX_WIDTH}px`;
      colgroup.appendChild(col);
    }
    for (const c of columns) {
      if (!c._visible) continue;
      const col = document.createElement('col');
      col.style.width = `${c._computedWidth}px`;
      colgroup.appendChild(col);
    }
    return colgroup;
  }

  showLoading(text?: string): void {
    if (this.loadingOverlay) {
      this.loadingOverlay.style.display = 'flex';
      if (text) {
        const span = this.loadingOverlay.querySelector('span:last-child');
        if (span) span.textContent = text;
      }
    }
  }

  hideLoading(): void {
    if (this.loadingOverlay) this.loadingOverlay.style.display = 'none';
  }

  /** `displayIndex` is the row's place among all display rows, needed when scrolling virtually. */
  scrollToRow(index: number, displayIndex: number): void {
    if (!this.bodyScrollContainer) return;
    if (this.options?.virtual) {
      if (displayIndex >= 0) this.bodyScrollContainer.scrollTop = this.options.virtual.offsetOf(displayIndex);
    } else {
      const row = this.tbody?.querySelector(`[data-row-index="${index}"]`);
      if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  getHeaderRenderer(): HeaderRenderer {
    return this.headerRenderer;
  }

  getBodyScrollContainer(): HTMLDivElement | null {
    return this.bodyScrollContainer;
  }

  private cleanup(): void {
    this.headerRenderer.destroy();
    this.rendered.clear();
    if (this.tableContainer) {
      this.tableContainer.remove();
      this.tableContainer = null;
    }
    this.headerTable = null;
    this.bodyTable = null;
    this.tbody = null;
    this.colgroup = null;
    this.headerColgroup = null;
    this.spacer = null;
    this.bodyScrollContainer = null;
    this.headerScrollContainer = null;
    this.loadingOverlay = null;
  }

  destroy(): void {
    this.cleanup();
    this.options = null;
    this.columns = [];
  }
}
