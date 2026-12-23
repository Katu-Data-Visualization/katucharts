/**
 * Table header rendering with sort indicators, filter inputs, and resize handles.
 */

import type {
  InternalColumnDef, FilterType,
  HeaderGroupDefinition, HeaderContext, DataTableLangOptions,
} from '../../types/datatable-options';
import type { TableTheme } from '../themes/TableTheme';
import type { EventBus } from '../../core/EventBus';
import type { TableApi, TableHost } from '../api/TableApi';
import { ICONS } from './icons';
import { openPopover, type PopoverHandle } from './popover';
import { toDateInputValue } from '../data/dates';

interface HeaderOptions {
  sortingEnabled: boolean;
  filteringEnabled: boolean;
  filterPosition: string;
  resizingEnabled: boolean;
  selectionCheckbox: boolean;
  selectAll: boolean;
  headerGroups?: HeaderGroupDefinition[];
  api?: TableApi | null;
  host?: TableHost | null;
}

export class HeaderRenderer {
  private theme: TableTheme;
  private events: EventBus;
  private lang: DataTableLangOptions;
  private thead: HTMLTableSectionElement | null = null;
  private headerRow: HTMLTableRowElement | null = null;
  private filterRow: HTMLTableRowElement | null = null;
  private popover: PopoverHandle | null = null;
  private resizing = false;
  private api: TableApi | null = null;
  private host: TableHost | null = null;

  constructor(theme: TableTheme, events: EventBus, lang: DataTableLangOptions = {}) {
    this.theme = theme;
    this.events = events;
    this.lang = lang;
  }

  /** Swap the active locale strings; takes effect on the next render. */
  setLang(lang: DataTableLangOptions): void {
    this.lang = lang;
  }

  render(
    table: HTMLTableElement,
    columns: InternalColumnDef[],
    options: HeaderOptions
  ): HTMLTableSectionElement {
    this.destroy();
    this.thead = document.createElement('thead');
    this.thead.className = 'katucharts-dt-header';
    this.api = options.api ?? null;
    this.host = options.host ?? null;

    if (options.headerGroups?.length) {
      this.renderHeaderGroups(options.headerGroups, columns, options.selectionCheckbox);
    }

    const headerRow = document.createElement('tr');
    headerRow.className = 'katucharts-dt-header-row';
    if (this.theme.userHeaderRowStyle) Object.assign(headerRow.style, this.theme.userHeaderRowStyle);

    const visible = columns.filter(c => c._visible);

    if (options.selectionCheckbox) {
      headerRow.appendChild(this.createCheckboxHeader(options.selectAll));
    }

    for (const col of visible) {
      headerRow.appendChild(this.createHeaderCell(col, options));
    }

    this.thead.appendChild(headerRow);
    this.headerRow = headerRow;

    if (options.filteringEnabled && options.filterPosition === 'header') {
      this.filterRow = this.createFilterRow(visible, options.selectionCheckbox);
      this.thead.appendChild(this.filterRow);
    }

    table.appendChild(this.thead);
    return this.thead;
  }

  private createHeaderCell(col: InternalColumnDef, options: HeaderOptions): HTMLTableCellElement {
    const th = document.createElement('th');
    th.className = 'katucharts-dt-th';
    th.setAttribute('data-field', col.field);
    if (col.align) th.setAttribute('data-align', col.headerAlign ?? col.align);
    if (col._computedWidth) th.style.width = `${col._computedWidth}px`;
    if (this.theme.userHeaderCellStyle) Object.assign(th.style, this.theme.userHeaderCellStyle);
    if (col.headerStyle) Object.assign(th.style, col.headerStyle);

    if (col.pinned) {
      th.classList.add('is-pinned');
      if (col.pinned === 'left') th.style.left = `${col._pinnedOffset}px`;
      else th.style.right = `${col._pinnedOffset}px`;
    }

    const sortable = options.sortingEnabled && col.sortable;
    this.applySortState(th, col);

    /**
     * A `header` callback owns its markup (including any sort button).
     * It is placed in a full-width block so the returned content controls
     * its own alignment (e.g. a right-aligned div lines up with right-aligned cells).
     */
    if (typeof col.header === 'function' && this.api && this.host) {
      const ctx: HeaderContext = { column: this.api.getColumn(col.id ?? col.field)!, table: this.api };
      const out = col.header(ctx);
      const inner = document.createElement('div');
      inner.className = 'katucharts-dt-th-custom';
      if (out instanceof Node) inner.appendChild(out);
      else inner.innerHTML = String(out ?? '');
      th.appendChild(inner);
    } else {
      const inner = document.createElement('span');
      inner.className = 'katucharts-dt-th-inner';

      const label = document.createElement('span');
      if (col.headerFormatter) label.innerHTML = col.headerFormatter.call({ column: col });
      else label.textContent = col.title ?? col.field;
      inner.appendChild(label);

      if (sortable) inner.appendChild(this.createSortIcon(col));
      th.appendChild(inner);

      if (sortable) {
        th.classList.add('is-sortable');
        th.tabIndex = 0;
        th.addEventListener('click', (e) => {
          if (this.resizing) return;
          const t = e.target as HTMLElement;
          if (t.tagName === 'INPUT' || t.tagName === 'SELECT') return;
          this.events.emit('header:sort', { field: col.field, shiftKey: e.shiftKey });
        });
        th.addEventListener('keydown', (e) => {
          if (e.target !== th || e.ctrlKey || e.altKey || e.metaKey) return;
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          if (!e.repeat) this.events.emit('header:sort', { field: col.field, shiftKey: e.shiftKey });
        });
      }
    }

    if (col.headerTooltip) th.title = col.headerTooltip;

    if (options.resizingEnabled && col.resizable) {
      th.appendChild(this.createResizeHandle(col));
    }

    return th;
  }

  /** The rows with one cell per visible column (after the checkbox cell). */
  getColumnRows(): HTMLTableRowElement[] {
    return [this.headerRow, this.filterRow].filter((row): row is HTMLTableRowElement => row !== null);
  }

  /** Show the columns' current sort without redrawing the header. */
  updateSort(columns: InternalColumnDef[]): void {
    for (const th of Array.from(this.headerRow?.cells ?? [])) {
      const col = columns.find(c => c.field === th.getAttribute('data-field'));
      if (!col) continue;
      this.applySortState(th, col);
      th.querySelector('.katucharts-dt-sort-icon')?.replaceWith(this.createSortIcon(col));
    }
  }

  private applySortState(th: HTMLTableCellElement, col: InternalColumnDef): void {
    th.classList.toggle('is-sorted', Boolean(col._sortDirection));
    if (col._sortDirection) th.setAttribute('aria-sort', col._sortDirection === 'asc' ? 'ascending' : 'descending');
    else th.removeAttribute('aria-sort');
  }

  /** Show filters that were set from code. A field being typed in is left alone. */
  updateFilters(columns: InternalColumnDef[]): void {
    for (const td of Array.from(this.filterRow?.cells ?? [])) {
      const col = columns.find(c => c.field === td.getAttribute('data-field'));
      if (!col?.filterable || td.contains(td.ownerDocument.activeElement)) continue;
      td.replaceChildren(this.createFilterInput(col));
    }
  }

  private createSortIcon(col: InternalColumnDef): HTMLSpanElement {
    const icon = document.createElement('span');
    icon.className = 'katucharts-dt-sort-icon';
    if (col._sortDirection === 'asc') icon.innerHTML = ICONS.sortAsc;
    else if (col._sortDirection === 'desc') icon.innerHTML = ICONS.sortDesc;
    else icon.innerHTML = ICONS.sortNone;

    if (col._sortPriority >= 0 && col._sortDirection) {
      const badge = document.createElement('span');
      badge.className = 'katucharts-dt-sort-badge';
      badge.textContent = String(col._sortPriority + 1);
      icon.appendChild(badge);
    }
    return icon;
  }

  private createResizeHandle(col: InternalColumnDef): HTMLDivElement {
    const handle = document.createElement('div');
    handle.className = 'katucharts-dt-resize-handle';

    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.resizing = true;
      const startX = e.clientX;
      const startWidth = col._computedWidth;

      const onMove = (me: MouseEvent) => {
        const delta = me.clientX - startX;
        const newWidth = Math.max(col.minWidth ?? 40, Math.min(col.maxWidth ?? 2000, startWidth + delta));
        col._computedWidth = newWidth;
        this.events.emit('column:resizing', { field: col.field, width: newWidth });
      };
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        setTimeout(() => { this.resizing = false; }, 50);
        this.events.emit('column:resize', { field: col.field, column: col.field, width: col._computedWidth });
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });

    return handle;
  }

  private createCheckboxHeader(selectAll: boolean): HTMLTableCellElement {
    const th = document.createElement('th');
    th.className = 'katucharts-dt-th katucharts-dt-checkbox-cell';
    if (!selectAll) return th;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'katucharts-dt-checkbox';
    checkbox.setAttribute('aria-label', this.lang.selectAllRows ?? 'Select all rows');
    checkbox.addEventListener('change', () => {
      this.events.emit('selection:toggleAll', { checked: checkbox.checked });
    });
    th.appendChild(checkbox);
    return th;
  }

  private createFilterRow(columns: InternalColumnDef[], hasCheckbox: boolean): HTMLTableRowElement {
    const row = document.createElement('tr');
    row.className = 'katucharts-dt-filter-row';

    if (hasCheckbox) {
      const td = document.createElement('td');
      td.className = 'katucharts-dt-checkbox-cell';
      row.appendChild(td);
    }

    for (const col of columns) {
      const td = document.createElement('td');
      td.setAttribute('data-field', col.field);
      if (col.pinned) {
        td.classList.add('is-pinned');
        td.style[col.pinned] = `${col._pinnedOffset}px`;
      }
      if (col.filterable) td.appendChild(this.createFilterInput(col));
      if (td.querySelector('.katucharts-dt-filter-range')) td.classList.add('katucharts-dt-filter-range-cell');
      row.appendChild(td);
    }

    return row;
  }

  private createFilterInput(col: InternalColumnDef): HTMLElement {
    const filterType = col.filterType ?? this.inferFilterType(col);
    switch (filterType) {
      case 'select': return this.createSelectFilter(col);
      case 'multiselect':
      case 'faceted': return this.createFacetedFilter(col);
      case 'boolean': return this.createBooleanFilter(col);
      case 'number':
      case 'numberrange': return this.createNumberFilter(col);
      case 'date':
      case 'daterange': return this.createDateFilter(col);
      default: return this.createTextFilter(col);
    }
  }

  private createTextFilter(col: InternalColumnDef): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'katucharts-dt-input katucharts-dt-filter-input';
    input.placeholder = this.lang.filterPlaceholder ?? 'Filter…';
    if (col._filterValue != null) input.value = String(col._filterValue);
    input.addEventListener('input', () => {
      this.events.emit('filter:input', { field: col.field, value: input.value || null });
    });
    return input;
  }

  private createNumberFilter(col: InternalColumnDef): HTMLDivElement {
    const container = document.createElement('div');
    container.className = 'katucharts-dt-filter-range';

    const min = document.createElement('input');
    min.type = 'number';
    min.placeholder = this.lang.rangeMin ?? 'Min';
    min.className = 'katucharts-dt-input katucharts-dt-filter-input';

    const max = document.createElement('input');
    max.type = 'number';
    max.placeholder = this.lang.rangeMax ?? 'Max';
    max.className = 'katucharts-dt-input katucharts-dt-filter-input';

    const active = col._filterValue;
    const bounds = active != null && typeof active === 'object' ? active : { min: active, max: active };
    if (bounds.min != null) min.value = String(bounds.min);
    if (bounds.max != null) max.value = String(bounds.max);

    const emit = () => {
      const val = (min.value || max.value)
        ? { min: min.value ? Number(min.value) : null, max: max.value ? Number(max.value) : null }
        : null;
      this.events.emit('filter:input', { field: col.field, value: val });
    };
    min.addEventListener('input', emit);
    max.addEventListener('input', emit);

    container.appendChild(min);
    container.appendChild(max);
    return container;
  }

  private createDateFilter(col: InternalColumnDef): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'date';
    input.className = 'katucharts-dt-input katucharts-dt-filter-input';
    input.value = toDateInputValue(col._filterValue);
    input.addEventListener('change', () => {
      this.events.emit('filter:input', { field: col.field, value: input.value || null });
    });
    return input;
  }

  private createSelectFilter(col: InternalColumnDef): HTMLElement {
    const options = [{ label: this.lang.filterAll ?? 'All', value: null as any }];
    for (const opt of col.filterOptions ?? []) options.push({ label: String(opt), value: opt });
    return this.createSingleSelectFilter(col, options);
  }

  private createBooleanFilter(col: InternalColumnDef): HTMLElement {
    return this.createSingleSelectFilter(col, [
      { label: this.lang.filterAll ?? 'All', value: null },
      { label: this.lang.filterTrue ?? 'True', value: true },
      { label: this.lang.filterFalse ?? 'False', value: false },
    ]);
  }

  /** A single-select column filter rendered as a themed dropdown (not a native <select>). */
  private createSingleSelectFilter(
    col: InternalColumnDef,
    options: Array<{ label: string; value: any }>
  ): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.style.position = 'relative';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'katucharts-dt-btn katucharts-dt-filter-input';
    btn.style.width = '100%';
    btn.style.justifyContent = 'space-between';

    const current = () => options.find(o =>
      o.value === col._filterValue || String(o.value) === String(col._filterValue)) ?? options[0];
    const renderLabel = () => {
      const label = document.createElement('span');
      label.textContent = current().label;
      btn.innerHTML = ICONS.chevronDown;
      btn.prepend(label);
    };
    renderLabel();

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.popover?.anchor === btn && this.popover.element.isConnected) { this.closePopover(); return; }
      this.closePopover();
      const menu = document.createElement('div');
      menu.className = 'katucharts-dt-menu';
      for (const opt of options) {
        const item = document.createElement('div');
        item.className = 'katucharts-dt-menu-item';
        if (opt === current()) item.classList.add('is-active');
        item.textContent = opt.label;
        item.addEventListener('click', () => {
          col._filterValue = opt.value;
          renderLabel();
          this.closePopover();
          this.events.emit('filter:input', { field: col.field, value: opt.value });
        });
        menu.appendChild(item);
      }
      this.popover = openPopover(btn, menu, { align: 'left' });
    });

    wrapper.appendChild(btn);
    return wrapper;
  }

  /** A faceted multi-select filter: button + checkbox menu. */
  private createFacetedFilter(col: InternalColumnDef): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.style.position = 'relative';

    const selected: Set<string> = new Set(
      Array.isArray(col._filterValue) ? col._filterValue.map(String) : []
    );

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'katucharts-dt-btn katucharts-dt-filter-input';
    btn.style.width = '100%';
    btn.style.justifyContent = 'space-between';

    const renderLabel = () => {
      btn.innerHTML = `<span style="display:inline-flex;align-items:center;gap:6px">${ICONS.plusCircle}<span></span></span>`;
      btn.querySelector('span > span')!.textContent = col.title ?? col.field;
      if (selected.size) {
        const badge = document.createElement('span');
        badge.className = 'katucharts-dt-facet-count';
        badge.textContent = String(selected.size);
        btn.appendChild(badge);
      }
    };
    renderLabel();

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.popover?.anchor === btn && this.popover.element.isConnected) { this.closePopover(); return; }
      this.closePopover();
      const menu = document.createElement('div');
      menu.className = 'katucharts-dt-menu';

      for (const opt of col.filterOptions ?? []) {
        const key = String(opt);
        const item = document.createElement('label');
        item.className = 'katucharts-dt-menu-item';
        if (selected.has(key)) item.classList.add('is-active');

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selected.has(key);
        cb.addEventListener('change', () => {
          if (cb.checked) { selected.add(key); item.classList.add('is-active'); }
          else { selected.delete(key); item.classList.remove('is-active'); }
          renderLabel();
          this.events.emit('filter:input', {
            field: col.field,
            value: selected.size ? [...selected] : null,
          });
        });

        const span = document.createElement('span');
        span.textContent = key;
        item.appendChild(cb);
        item.appendChild(span);
        menu.appendChild(item);
      }

      this.popover = openPopover(btn, menu, { align: 'left' });
    });

    wrapper.appendChild(btn);
    return wrapper;
  }

  /** One spanning cell per run of neighbouring columns that belong to the same group. */
  private renderHeaderGroups(
    headerGroups: HeaderGroupDefinition[],
    columns: InternalColumnDef[],
    hasCheckbox: boolean
  ): void {
    if (!this.thead) return;
    const row = document.createElement('tr');
    row.className = 'katucharts-dt-header-row';

    const addCell = () => {
      const th = document.createElement('th');
      th.className = 'katucharts-dt-th';
      row.appendChild(th);
      return th;
    };
    if (hasCheckbox) addCell();

    let previous: HeaderGroupDefinition | undefined;
    let th: HTMLTableCellElement | null = null;
    for (const col of columns.filter(c => c._visible)) {
      const group = headerGroups.find(g => g.columns.includes(col.field));
      if (th && group && group === previous) {
        th.colSpan++;
        continue;
      }
      th = addCell();
      previous = group;
      if (!group) continue;
      th.style.textAlign = 'center';
      th.textContent = group.title;
      if (group.style) Object.assign(th.style, group.style);
    }

    this.thead.appendChild(row);
  }

  private inferFilterType(col: InternalColumnDef): FilterType {
    switch (col.type) {
      case 'number': return 'number';
      case 'date': return 'date';
      case 'boolean': return 'boolean';
      default: return 'text';
    }
  }

  updateSelectAllCheckbox(allSelected: boolean, someSelected: boolean): void {
    if (!this.thead) return;
    const checkbox = this.thead.querySelector<HTMLInputElement>('.katucharts-dt-checkbox-cell > input');
    if (checkbox) {
      checkbox.checked = allSelected;
      checkbox.indeterminate = !allSelected && someSelected;
    }
  }

  private closePopover(): void {
    this.popover?.close();
    this.popover = null;
  }

  destroy(): void {
    this.closePopover();
    if (this.thead) {
      this.thead.remove();
      this.thead = null;
    }
    this.headerRow = null;
    this.filterRow = null;
  }
}
