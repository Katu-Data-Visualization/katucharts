/**
 * KatuCharts DataTable — main orchestrator.
 */

import type {
  DataTableOptions, InternalColumnDef, ColumnDefinition,
  ProcessedResult, ProcessedRow, PageInfo, SortState, SortDirection,
  PinDirection, DensityMode, DataTableLangOptions, ExportTableOptions,
} from '../types/datatable-options';
import { EventBus } from '../core/EventBus';
import { resolveContainer, createDiv, removeElement } from '../utils/dom';
import { deepMerge } from '../utils/deepMerge';
import { debounce } from '../utils/throttle';
import { DATA_TABLE_DEFAULTS } from './DataTableDefaults';
import {
  computePinnedOffsets, findColumn, inferColumnsFromData, normalizeColumns, resolveCellValue,
} from './columns/ColumnDef';
import { ColumnManager } from './columns/ColumnManager';
import { DataSource } from './data/DataSource';
import { DataProcessor, groupKey, type ProcessorState } from './data/DataProcessor';
import { compareUntyped } from './data/compare';
import { TableTheme } from './themes/TableTheme';
import { injectDataTableStyles } from './themes/styleSheet';
import { TableRenderer } from './render/TableRenderer';
import { VirtualLayout } from './render/VirtualLayout';
import { PaginationRenderer } from './render/PaginationRenderer';
import { ToolbarRenderer } from './render/ToolbarRenderer';
import { SelectionManager } from './selection/SelectionManager';
import { TableExport } from './export/TableExport';
import { CellEditor } from './editing/CellEditor';
import { createTableApi, type TableApi, type TableHost } from './api/TableApi';
import { resolveLocale } from './locales/resolveLocale';

/** Viewport assumed for a virtual body with no explicit numeric height. */
const DEFAULT_VIRTUAL_HEIGHT = 400;

const USER_EVENTS: Record<string, string> = {
  load: 'datatable:load',
  dataLoad: 'datatable:dataload',
  error: 'datatable:error',
  rowClick: 'row:click',
  cellClick: 'cell:click',
  rowDblClick: 'row:dblclick',
  selectionChange: 'selection:change',
  sortChange: 'sort:change',
  filterChange: 'filter:change',
  pageChange: 'page:changed',
  columnResize: 'column:resize',
  columnReorder: 'column:reorder',
  cellEdit: 'cell:edit:commit',
  cellEditCancel: 'cell:edit:cancel',
  groupToggle: 'group:toggle',
  searchChange: 'search:changed',
  scroll: 'scroll',
  destroy: 'datatable:destroy',
};

/** Fold the option aliases into the names the table reads. */
function normalizeOptions(raw: Partial<DataTableOptions>): Partial<DataTableOptions> {
  const { export: exportAlias, ...options } = raw;
  if (exportAlias) options.exporting = { ...exportAlias, ...options.exporting };

  if (options.selection) {
    const { enabled, mode } = options.selection;
    const resolved = mode === 'multiple' ? 'multi' : mode ?? (enabled ? 'multi' : undefined);
    options.selection = { ...options.selection, mode: enabled === false ? 'none' : resolved };
  }
  if (options.pagination?.pageSizeOptions && !options.pagination.pageSizes) {
    options.pagination = { ...options.pagination, pageSizes: options.pagination.pageSizeOptions };
  }
  return options;
}

export class DataTable implements TableHost {
  readonly container: HTMLElement;
  readonly events: EventBus;

  private options: DataTableOptions;
  private resolvedLang: Required<DataTableLangOptions>;
  private theme: TableTheme;
  private dataSource: DataSource;
  private processor: DataProcessor;
  private columnManager: ColumnManager;
  private selectionManager: SelectionManager;
  private cellEditor: CellEditor;
  private tableApi: TableApi;

  private tableRenderer: TableRenderer;
  private paginationRenderer: PaginationRenderer;
  private toolbarRenderer: ToolbarRenderer;

  private rootEl: HTMLDivElement;
  private tableArea: HTMLDivElement;
  private columns: InternalColumnDef[] = [];
  private currentResult: ProcessedResult | null = null;

  private currentPage = 1;
  private currentPageSize: number;
  private searchQuery = '';
  private sortState: SortState[] = [];
  private filterState: Record<string, any> = {};
  private groupExpanded = new Map<string, boolean>();
  private groupsExpanded: boolean | null = null;
  private nodeExpanded = new Map<any, boolean>();
  private nodesExpanded: boolean | null = null;
  private openDetails = new Set<any>();
  private resizeObserver: ResizeObserver | null = null;

  private destroyed = false;
  private lastResponsiveWidth = 0;
  private refreshing = false;
  private serverTotal = 0;
  private serverColumnsReady = false;
  private requestId = 0;
  private requestTimer: ReturnType<typeof setTimeout> | null = null;
  private requestAbort: AbortController | null = null;
  private loadingText: string | null = null;

  private virtualLayout = new VirtualLayout();
  private virtualRows: ProcessedRow[] | null = null;
  private scrollTop = 0;
  /** What the user asked for explicitly, which wins over the automatic virtual scrolling. */
  private explicit: { virtual?: boolean; threshold?: number; pager?: boolean } = {};

  private boundUserEvents: Array<[event: string, handler: (...args: any[]) => void]> = [];
  private appliedVariables: string[] = [];
  private closeContextMenu: (() => void) | null = null;
  private initialVisibility: Record<string, boolean> | null = null;

  constructor(containerOrId: string | HTMLElement, options: DataTableOptions = {}) {
    this.container = resolveContainer(containerOrId);
    const userOptions = normalizeOptions(options);
    this.noteExplicitOptions(userOptions);
    this.options = deepMerge(DATA_TABLE_DEFAULTS, userOptions);
    this.resolvedLang = resolveLocale({ locale: this.options.locale, langOverrides: this.options.lang });
    this.events = new EventBus();

    injectDataTableStyles(this.container.ownerDocument ?? document);
    this.applyInitialState();

    this.currentPageSize = this.options.initialState?.pagination?.pageSize
      ?? this.options.pagination?.pageSize ?? 25;

    this.theme = new TableTheme(this.options.style);
    this.tableApi = createTableApi(this);
    this.dataSource = new DataSource(this.options);
    this.processor = new DataProcessor();

    this.tableRenderer = new TableRenderer(this.theme, this.events, this.userFormatters(), this.resolvedLang);
    this.paginationRenderer = new PaginationRenderer(this.theme, this.events, this.resolvedLang);
    this.toolbarRenderer = new ToolbarRenderer(this.theme, this.events, this.resolvedLang);

    this.selectionManager = new SelectionManager(
      this.options.selection?.mode ?? 'none',
      this.events,
      () => this.dataSource.getData(),
      this.options.selection?.preserveOnFilter
    );

    this.cellEditor = new CellEditor(this.events, this.theme, this.options.editing ?? { enabled: false });

    this.rootEl = createDiv('katucharts-datatable', this.container);
    this.applyRootStyling();

    this.tableArea = createDiv('katucharts-dt-table-area', this.rootEl);

    this.columnManager = new ColumnManager([], this.events);

    this.wireEvents();

    if (this.options.sorting?.defaultSort?.length) {
      this.sortState = this.options.sorting.defaultSort.map(s => ({
        column: s.column,
        direction: s.direction,
      }));
    }

    const pageIndex = this.options.initialState?.pagination?.pageIndex;
    if (pageIndex != null) this.currentPage = Math.max(0, pageIndex) + 1;

    this.init();
  }

  private noteExplicitOptions(options: Partial<DataTableOptions>): void {
    const { virtualScroll, pagination } = options;
    this.explicit = {
      virtual: virtualScroll?.enabled ?? this.explicit.virtual,
      threshold: virtualScroll?.threshold ?? this.explicit.threshold,
      pager: pagination?.enabled ?? this.explicit.pager,
    };
  }

  private userFormatters(): Record<string, (v: any) => string> {
    const formatters: Record<string, (v: any) => string> = {};
    for (const [type, format] of Object.entries(this.options.formatters ?? {})) {
      if (format) formatters[type] = format;
    }
    return formatters;
  }

  /**
   * Fold a TanStack-style `initialState` block into the matching option
   * groups so the starting page size, sort, hidden columns and filters are
   * honoured on first render.
   */
  private applyInitialState(): void {
    const init = this.options.initialState;
    if (!init) return;

    if (init.pagination?.pageSize != null) {
      this.options.pagination = { ...this.options.pagination, pageSize: init.pagination.pageSize };
    }
    if (init.sorting?.length) {
      this.options.sorting = {
        ...this.options.sorting,
        defaultSort: init.sorting.map(s => ({
          column: (s.column ?? s.id)!,
          direction: s.direction ?? (s.desc ? 'desc' : 'asc'),
        })),
      };
    }
    if (init.columnVisibility) {
      this.initialVisibility = init.columnVisibility;
    }
    if (init.columnFilters) {
      const filters = Array.isArray(init.columnFilters)
        ? Object.fromEntries(init.columnFilters.map(f => [f.id, f.value]))
        : init.columnFilters;
      this.filterState = { ...filters };
    }
  }

  /** Apply theme variables, data flags, class hooks and explicit container style to the root. */
  private applyRootStyling(): void {
    const rootClass = this.options.classNames?.root;
    this.rootEl.className = `katucharts-datatable${rootClass ? ` ${rootClass}` : ''}`;

    const vars = this.theme.cssVariables(this.options.width, this.options.height);
    for (const name of this.appliedVariables) this.rootEl.style.removeProperty(name);
    for (const [k, v] of Object.entries(vars)) this.rootEl.style.setProperty(k, v);
    this.appliedVariables = Object.keys(vars);

    for (const flag of ['data-theme', 'data-striped']) this.rootEl.removeAttribute(flag);
    for (const [k, v] of Object.entries(this.theme.rootDataset())) {
      this.rootEl.setAttribute(k, v);
    }

    if (this.theme.userContainerStyle) Object.assign(this.rootEl.style, this.theme.userContainerStyle);
  }

  private init(): void {
    if (this.isServerSide()) {
      this.initServerSide();
      return;
    }

    const { data } = this.dataSource.loadSync();
    this.initColumns(data);
    this.columnManager.applyResponsiveHiding(this.responsiveWidth());
    this.renderFull();
    this.setupResponsive();
    this.bindUserEvents();
    this.events.emit('datatable:load', {});
  }

  private isServerSide(): boolean {
    return Boolean(this.options.serverSide?.enabled && this.options.serverSide.url);
  }

  private async initServerSide(): Promise<void> {
    this.initColumns([]);
    this.loadingText = this.serverLoadingText();
    this.renderFull();
    this.setupResponsive();
    this.bindUserEvents();
    if (await this.loadFromServer()) this.events.emit('datatable:load', {});
  }

  private serverLoadingText(): string {
    return this.options.serverSide?.loadingText ?? this.resolvedLang.loading;
  }

  /** Ask the server for the current page, sort, filters and search, joining calls made within `delay` ms. */
  private requestServer(delay = 0): void {
    if (this.requestTimer) clearTimeout(this.requestTimer);
    this.showLoading(this.serverLoadingText());
    this.requestTimer = setTimeout(() => {
      this.requestTimer = null;
      this.loadFromServer();
    }, delay);
  }

  /** Start a request, dropping the one in flight: only the latest response may be shown. */
  private beginRequest(): { id: number; signal: AbortSignal } {
    this.requestAbort?.abort();
    this.requestAbort = new AbortController();
    return { id: ++this.requestId, signal: this.requestAbort.signal };
  }

  private isCurrentRequest(id: number): boolean {
    return !this.destroyed && id === this.requestId;
  }

  private async loadFromServer(): Promise<boolean> {
    const { id, signal } = this.beginRequest();
    this.showLoading(this.serverLoadingText());
    try {
      const { data, total } = await this.dataSource.loadServerSide({
        page: this.currentPage,
        pageSize: this.currentPageSize,
        sort: this.sortState.map(s => ({ ...s })),
        filters: { ...this.filterState },
        search: this.searchQuery,
      }, signal);
      if (!this.isCurrentRequest(id)) return false;

      const lastPage = Math.max(1, Math.ceil(total / this.currentPageSize));
      if (this.currentPage > lastPage && total > 0) {
        this.currentPage = lastPage;
        return this.loadFromServer();
      }
      if (total === 0) this.currentPage = 1;
      this.hideLoading();
      this.showServerRows(data, total);
      return true;
    } catch (error) {
      if (!this.isCurrentRequest(id)) return false;
      this.hideLoading();
      this.refreshRows();
      console.error('DataTable: server request failed', error);
      this.events.emit('datatable:error', { error, url: this.options.serverSide?.url });
      return false;
    }
  }

  private showServerRows(data: any[], total: number): void {
    this.cellEditor.cancel();
    this.serverTotal = total;
    const rows = this.dataSource.setData(data).data;
    this.forgetRecords();
    this.processor.invalidateAll();

    if (this.serverColumnsReady) {
      this.refreshRows();
    } else {
      this.serverColumnsReady = rows.length > 0;
      this.initColumns(rows, true);
      this.columnManager.applyResponsiveHiding(this.responsiveWidth());
      this.renderFull();
    }
    this.selectionManager.clear();
    this.events.emit('datatable:dataload', { data: rows });
  }

  /** Drop the per-record state of rows that are being replaced. */
  private forgetRecords(): void {
    this.nodeExpanded.clear();
    this.openDetails.clear();
  }

  /** `keepState` carries over what the user hid, resized or pinned, for columns that remain. */
  private initColumns(data: any[], keepState = false): void {
    const previous = keepState ? this.columns : [];
    const userCols = this.options.columns;
    const colDefs = (userCols && userCols.length > 0)
      ? userCols
      : inferColumnsFromData(data, this.dataSource.hasArrayRows());
    const containerWidth = this.rootEl.clientWidth || 800;
    const reservedWidth = this.hasSelectionCheckbox() ? 44 : 0;
    this.columns = normalizeColumns(colDefs, containerWidth, data, reservedWidth);

    /**
     * Build select/faceted filter options from data when not supplied.
     */
    for (const col of this.columns) {
      const needsOptions = col.type === 'boolean'
        || col.filterType === 'select' || col.filterType === 'multiselect' || col.filterType === 'faceted';
      if (needsOptions && !col.filterOptions) {
        const unique = [...new Set(data.map(r => resolveCellValue(r, col)).filter(v => v != null))];
        col.filterOptions = unique.sort(compareUntyped);
      }
    }

    /**
     * Honour initialState.columnVisibility.
     */
    if (this.initialVisibility && this.columns.length) {
      for (const col of this.columns) {
        const want = this.initialVisibility[col.id ?? col.field];
        if (want !== undefined) { col._visible = want; col.visible = want; }
      }
      this.initialVisibility = null;
    }

    for (const old of previous) {
      const col = this.columns.find(c => c.field === old.field);
      if (!col) continue;
      col.visible = old.visible;
      col._visible = old._visible;
      col.pinned = old.pinned;
      if (old._resized) {
        col._resized = true;
        col._computedWidth = old._computedWidth;
      }
    }

    this.sortState = this.sortState.map(s => ({ ...s, column: this.resolveField(s.column) }));
    this.filterState = Object.fromEntries(
      Object.entries(this.filterState).map(([ref, value]) => [this.resolveField(ref), value]));
    for (const col of this.columns) col._filterValue = this.filterState[col.field] ?? null;

    computePinnedOffsets(this.columns);
    this.columnManager = new ColumnManager(this.columns, this.events);
    this.columnManager.setSortState(this.sortState);
  }

  /** Field of the column named by its field or its id. */
  private resolveField(ref: string): string {
    return findColumn(this.columns, ref)?.field ?? ref;
  }

  private hasSelectionCheckbox(): boolean {
    return this.options.selection?.checkbox === true && (this.options.selection.mode ?? 'none') !== 'none';
  }

  private renderFull(): void {
    this.cellEditor.finish();
    const scroller = this.tableRenderer.getBodyScrollContainer();
    const scrollLeft = scroller?.scrollLeft ?? 0;
    this.scrollTop = scroller?.scrollTop ?? this.scrollTop;
    this.virtualLayout.configure(
      this.options.virtualScroll?.rowHeight ?? this.theme.rowHeight,
      this.options.virtualScroll?.overscan ?? 10,
      typeof this.options.masterDetail?.height === 'number' ? this.options.masterDetail.height : 120
    );

    this.rootEl.innerHTML = '';
    this.tableArea = createDiv('katucharts-dt-table-area', this.rootEl);
    const cn = this.options.classNames;

    if (this.options.title?.text) {
      const titleEl = document.createElement('div');
      titleEl.className = 'katucharts-dt-title';
      if (cn?.title) titleEl.className += ` ${cn.title}`;
      titleEl.textContent = this.options.title.text;
      if (this.options.title.style) Object.assign(titleEl.style, this.options.title.style);
      this.rootEl.insertBefore(titleEl, this.tableArea);
    }

    if (this.options.toolbar?.enabled !== false) {
      const pendingQuery = this.toolbarRenderer.getSearchRenderer().getPending();
      this.toolbarRenderer.setActiveFilters(Object.keys(this.filterState).length > 0);
      this.toolbarRenderer.render(
        this.rootEl,
        { ...this.options.toolbar, items: this.resolveToolbarItems() },
        this.options.search ?? {},
        this.options.exporting ?? {},
        this.columns
      );
      const toolbarEl = this.rootEl.querySelector('.katucharts-dt-toolbar')!;
      if (cn?.toolbar) toolbarEl.className += ` ${cn.toolbar}`;
      this.rootEl.insertBefore(toolbarEl, this.tableArea);

      const search = this.toolbarRenderer.getSearchRenderer();
      search.setValue(pendingQuery ?? this.searchQuery);
      if (pendingQuery !== null) search.applySoon();
    }

    const result = this.processData();
    this.currentResult = result;

    this.tableRenderer.render(this.tableArea, this.columns, result, {
      ...this.rowOptions(),
      height: this.computeBodyHeight(),
      sortingEnabled: this.options.sorting?.enabled !== false,
      filteringEnabled: this.isFilteringEnabled(),
      filterPosition: this.options.filtering?.position ?? 'header',
      resizingEnabled: this.options.columnResizing?.enabled !== false,
      selectAll: this.options.selection?.selectAll !== false && this.options.selection?.mode !== 'single',
      headerGroups: this.options.headerGroups,
      loadingText: this.resolvedLang.loading,
      bodyClass: cn?.body,
      tableClass: cn?.table,
    });

    const body = this.tableRenderer.getBodyScrollContainer()!;
    body.scrollTop = this.scrollTop;
    body.scrollLeft = scrollLeft;
    this.moveVirtualWindow();

    this.renderPagination();
    this.syncSelection();
    if (this.loadingText !== null) this.tableRenderer.showLoading(this.loadingText);
  }

  private rowOptions() {
    return {
      selectionCheckbox: this.hasSelectionCheckbox(),
      grouping: this.options.grouping,
      masterDetail: this.options.masterDetail,
      treeData: this.options.treeData,
      virtual: this.isVirtualEnabled() ? this.virtualLayout : null,
      isSelected: (record: any) => this.selectionManager.isSelected(record),
      noDataText: this.loadingText === null ? this.resolvedLang.noData : '',
      api: this.tableApi,
      host: this,
    };
  }

  private renderPagination(): void {
    if (this.options.pagination?.enabled === false || this.isVirtualEnabled()) {
      this.paginationRenderer.destroy();
      return;
    }
    this.paginationRenderer.render(
      this.tableArea, this.getPageInfo(), this.options.pagination ?? {}, this.options.classNames?.footer);
  }

  private isFilteringEnabled(): boolean {
    if (this.options.filtering?.enabled === false) return false;
    return this.options.filtering?.showFilterRow !== false;
  }

  /**
   * Resolve which toolbar items to show. The column-toggle and export buttons
   * are opt-out via their feature flags (`columnVisibility.enabled` /
   * `exporting.enabled`), and a "reset filters" item is added automatically
   * when filtering is active and not opted out.
   */
  private resolveToolbarItems(): any[] {
    let items = [...(this.options.toolbar?.items ?? ['search', 'columnToggle', 'export'])];
    if (this.options.columnVisibility?.enabled === false) items = items.filter(i => i !== 'columnToggle');
    if (this.options.exporting?.enabled === false) items = items.filter(i => i !== 'export');
    const filteringOn = this.options.filtering?.enabled !== false;
    const wantReset = filteringOn && this.options.filtering?.showReset !== false;
    if (wantReset && !items.includes('reset' as any)) items.push('reset' as any);
    return items;
  }

  private processData(): ProcessedResult {
    const result = this.processor.process(this.dataSource.getData(), this.columns, this.processorState());
    this.currentPage = result.page;
    return result;
  }

  private processorState(): ProcessorState {
    return {
      search: this.searchQuery,
      searchColumns: this.options.search?.columns,
      caseSensitive: this.options.search?.caseSensitive ?? false,
      filters: this.filterState,
      sort: this.sortState,
      groupBy: this.options.grouping?.enabled ? (this.options.grouping.columns ?? []) : [],
      isGroupExpanded: (key) =>
        this.groupExpanded.get(key) ?? this.groupsExpanded ?? this.options.grouping?.expanded !== false,
      page: this.currentPage,
      pageSize: this.currentPageSize,
      paginationEnabled: this.options.pagination?.enabled !== false,
      server: this.isServerSide() ? { total: this.serverTotal } : undefined,
      virtualRange: this.isVirtualEnabled() ? (rows) => this.computeVirtualRange(rows) : undefined,
      treeData: this.options.treeData?.enabled ? this.options.treeData : undefined,
      isNodeExpanded: (record) =>
        this.nodeExpanded.get(record) ?? this.nodesExpanded ?? this.options.treeData?.expandAll !== false,
      isDetailOpen: (record) => this.options.masterDetail?.enabled === true && this.openDetails.has(record),
    };
  }

  private computeVirtualRange(rows: ProcessedRow[]): [start: number, end: number] {
    if (rows !== this.virtualRows) {
      this.virtualRows = rows;
      this.virtualLayout.setRows(rows);
    }
    /**
     * Before the first layout, or while a filter leaves only a few rows, the
     * element is shorter than it can become, so the configured height is the floor.
     */
    const height = this.computeBodyHeight();
    const floor = typeof height === 'number' ? height : DEFAULT_VIRTUAL_HEIGHT;
    const rendered = this.tableRenderer.getBodyScrollContainer()?.clientHeight ?? 0;
    return this.virtualLayout.range(this.scrollTop, Math.max(rendered, floor));
  }

  private isVirtualEnabled(): boolean {
    if (this.isServerSide()) return false;
    if (this.explicit.virtual !== undefined) return this.explicit.virtual;
    if (this.explicit.pager && this.explicit.threshold === undefined) return false;
    const threshold = this.options.virtualScroll?.threshold ?? 1000;
    return this.dataSource.getData().length >= threshold;
  }

  private computeBodyHeight(): number | string | undefined {
    if (this.options.height) {
      /**
       * Subtract estimated toolbar + pagination height.
       */
      const h = typeof this.options.height === 'number' ? this.options.height : undefined;
      if (h) return Math.max(100, h - 120);
    }
    if (this.isVirtualEnabled()) return DEFAULT_VIRTUAL_HEIGHT;
    return undefined as any;
  }

  private wireEvents(): void {
    this.events.on('header:sort', ({ field, shiftKey }: { field: string; shiftKey: boolean }) => {
      this.handleSort(field, shiftKey);
    });

    /**
     * Raw input event from the header; distinct from the public 'filter:change' event
     * so re-emitting it doesn't recurse.
     */
    this.events.on('filter:input', ({ field, value }: { field: string; value: any }) => {
      this.handleFilter(field, value);
    });

    this.events.on('search:change', ({ query }: { query: string }) => {
      this.handleSearch(query);
    });

    this.events.on('page:change', ({ page }: { page: number }) => {
      this.goToPage(page);
    });

    this.events.on('page:sizechange', ({ pageSize }: { pageSize: number }) => {
      this.setPageSize(pageSize);
    });

    this.events.on('row:click', ({ row, originalEvent }: any) => {
      if (this.cellEditor.contains(originalEvent.target)) return;
      this.selectionManager.handleRowClick(row, originalEvent, () => this.toRecords(this.processor.getDisplayRows()));
      const detail = this.options.masterDetail;
      if (detail?.enabled && detail.expandOnRowClick) this.toggleDetail(row);
    });

    this.events.on('selection:checkbox', ({ row, checked }: any) => {
      this.selectionManager.handleCheckboxToggle(row, checked);
    });

    this.events.on('selection:toggleAll', ({ checked }: { checked: boolean }) => {
      this.toggleAllPageSelected(checked);
      this.syncSelection();
    });

    this.events.on('selection:change', () => this.syncSelection());

    this.events.on('tree:toggle', ({ row, expanded }: any) => {
      this.nodeExpanded.set(row, expanded);
      this.processor.invalidate('group');
      this.refreshRows();
    });

    this.events.on('detail:toggle', ({ row }: any) => this.toggleDetail(row));

    this.events.on('column:visibility', ({ field, visible }: { field: string; visible: boolean }) => {
      this.columnManager.toggleColumn(field, visible);
      this.renderFull();
    });

    const resizeColumn = ({ field, width }: { field: string; width: number }) => {
      this.columnManager.resizeColumn(field, width);
      this.tableRenderer.updateColumnWidths();
    };
    this.events.on('column:resizing', resizeColumn);
    this.events.on('column:resize', resizeColumn);

    this.events.on('export:trigger', ({ format }: { format: 'csv' | 'json' | 'html' | 'clipboard' }) => {
      this.exportData(format);
    });

    this.events.on('density:change', ({ density }: { density: DensityMode }) => {
      this.theme.update({ density });
      this.rootEl.setAttribute('data-density', density);
      this.renderFull();
    });

    this.events.on('filters:reset', () => {
      this.clearFilter();
      this.renderFull();
    });

    this.events.on('cell:dblclick', (data: any) => {
      if (this.options.editing?.enabled) {
        this.cellEditor.startEditing(data.td, data.value, data.row, data.column, data.rowIndex);
      }
    });

    this.events.on('cell:edit:commit', ({ row, column, newValue }: any) => {
      row[column] = newValue;
      this.processor.invalidateAll();
      this.refreshRows();
    });

    this.events.on('group:toggle', ({ groupValue, groupColumn, expanded }: any) => {
      this.setGroupExpanded(groupColumn, groupValue, expanded);
    });

    this.events.on('virtual:scroll', ({ scrollTop }: { scrollTop: number }) => {
      this.scrollTop = scrollTop;
      this.moveVirtualWindow();
    });

    this.events.on('fullscreen:toggle', () => {
      if (document.fullscreenElement === this.rootEl) {
        document.exitFullscreen();
      } else {
        this.rootEl.requestFullscreen?.();
      }
    });

    this.events.on('row:contextmenu', (data: any) => {
      if (this.options.contextMenu?.enabled && this.options.contextMenu.items?.length) {
        data.originalEvent.preventDefault();
        this.showContextMenu(data);
      }
    });
  }

  private bindUserEvents(): void {
    for (const [event, handler] of this.boundUserEvents) this.events.off(event, handler);
    this.boundUserEvents = [];

    for (const [key, event] of Object.entries(USER_EVENTS)) {
      const handler = (this.options.events as any)?.[key];
      if (!handler) continue;
      const bound = handler.bind(this);
      this.events.on(event, bound);
      this.boundUserEvents.push([event, bound]);
    }
  }

  private toRecords(rows: ProcessedRow[]): any[] {
    return rows.filter(row => row._type === 'data').map(row => row._data);
  }

  /** The rows "select all" covers: the page, or everything that can be scrolled to when there are no pages. */
  private getSelectableRecords(): any[] {
    return this.toRecords(this.isVirtualEnabled()
      ? this.processor.getDisplayRows()
      : this.currentResult?.rows ?? []);
  }

  private syncSelection(): void {
    this.tableRenderer.updateSelection();
    this.tableRenderer.getHeaderRenderer()
      .updateSelectAllCheckbox(this.isAllPageSelected(), this.isSomePageSelected());
  }

  private toggleDetail(record: any): void {
    const open = !this.openDetails.has(record);
    if (this.options.masterDetail?.singleExpand) this.openDetails.clear();
    if (open) this.openDetails.add(record);
    else this.openDetails.delete(record);

    for (const row of this.processor.getDisplayRows()) row._detailOpen = this.openDetails.has(row._data);
    this.virtualLayout.updateDetails();
    this.tableRenderer.updateDetails();
  }

  private setGroupExpanded(column: string, value: any, expanded: boolean): void {
    this.groupExpanded.set(groupKey(column, value), expanded);
    this.processor.invalidate('group');
    this.refreshRows();
  }

  /** Redraw only the rows that scroll into the virtual window. */
  private moveVirtualWindow(): void {
    if (!this.isVirtualEnabled()) return;
    const process = () => {
      this.processor.invalidate('window');
      return this.processData();
    };

    let result = process();
    const editing = this.cellEditor.getActiveRecord();
    if (editing && !result.rows.some(row => row._data === editing)) {
      this.cellEditor.finish();
      result = process();
    }

    const { startIndex, rows } = this.currentResult ?? {};
    if (startIndex === result.startIndex && rows?.length === result.rows.length) return;
    this.currentResult = result;
    this.tableRenderer.updateWindow(result);
  }

  /** Show the first page after the sort, search or filters changed. */
  private applyQuery(stage: 'search' | 'filter' | 'sort', delay = 0): void {
    this.currentPage = 1;
    if (this.isServerSide()) {
      this.requestServer(delay);
      return;
    }
    if (this.isVirtualEnabled()) this.resetScroll();
    this.processor.invalidate(stage);
    this.refreshRows();
  }

  private resetScroll(): void {
    this.scrollTop = 0;
    const scroller = this.tableRenderer.getBodyScrollContainer();
    if (scroller) scroller.scrollTop = 0;
  }

  private typingDelay(): number {
    return this.options.serverSide?.debounceMs ?? 300;
  }

  private applySort(field: string): void {
    this.columnManager.setSortState(this.sortState);
    this.tableRenderer.getHeaderRenderer().updateSort(this.columns);
    this.applyQuery('sort');

    this.events.emit('sort:change', {
      column: field,
      direction: this.sortState.find(s => s.column === field)?.direction ?? null,
      multiSort: [...this.sortState],
    });
  }

  private handleSort(field: string, multiSort: boolean): void {
    if (multiSort && this.options.sorting?.multiSort) {
      const existing = this.sortState.findIndex(s => s.column === field);
      if (existing >= 0) {
        const current = this.sortState[existing].direction;
        if (current === 'asc') {
          this.sortState[existing].direction = 'desc';
        } else if (current === 'desc') {
          this.sortState.splice(existing, 1);
        }
      } else {
        this.sortState.push({ column: field, direction: 'asc' });
      }
    } else {
      const current = this.sortState.length === 1 && this.sortState[0].column === field
        ? this.sortState[0].direction
        : null;

      if (current === null) {
        this.sortState = [{ column: field, direction: 'asc' }];
      } else if (current === 'asc') {
        this.sortState = [{ column: field, direction: 'desc' }];
      } else {
        this.sortState = [];
      }
    }

    this.applySort(field);
  }

  private handleFilter(ref: string, value: any): void {
    const field = this.resolveField(ref);
    if (value == null || value === '') {
      delete this.filterState[field];
    } else {
      this.filterState[field] = value;
    }

    this.columnManager.setFilterValue(field, value);
    this.applyQuery('filter', this.typingDelay());
    this.selectionManager.clearOnFilter();
    this.toolbarRenderer.setResetVisible(Object.keys(this.filterState).length > 0);

    this.events.emit('filter:change', {
      column: field,
      value,
      allFilters: { ...this.filterState },
    });
  }

  private handleSearch(query: string): void {
    this.searchQuery = query;
    this.applyQuery('search', this.typingDelay());
    this.selectionManager.clearOnFilter();

    this.events.emit('search:changed', { query });
  }

  private refreshRows(): void {
    if (this.refreshing) return;
    this.cellEditor.finish();
    this.refreshing = true;
    try {
      this.scrollTop = this.tableRenderer.getBodyScrollContainer()?.scrollTop ?? this.scrollTop;
      const result = this.processData();
      this.currentResult = result;
      this.tableRenderer.updateRows(result, this.columns, this.rowOptions());
      this.renderPagination();
      this.syncSelection();
    } finally {
      this.refreshing = false;
    }
  }

  private getExportData(onlyVisible: boolean | undefined): any[] {
    return onlyVisible === false ? this.dataSource.getData() : this.getFilteredData();
  }

  private responsiveWidth(): number {
    return this.options.responsive === false ? 0 : this.rootEl.clientWidth;
  }

  private setupResponsive(): void {
    if (this.options.responsive === false) return;

    this.lastResponsiveWidth = this.rootEl.clientWidth;

    this.resizeObserver = new ResizeObserver(
      debounce(() => {
        if (this.destroyed) return;
        const width = this.rootEl.clientWidth;
        if (Math.abs(width - this.lastResponsiveWidth) < 2) return;
        this.lastResponsiveWidth = width;
        this.columnManager.applyResponsiveHiding(width);
        this.renderFull();
      }, 250)
    );

    this.resizeObserver.observe(this.container);
  }

  private showContextMenu(data: any): void {
    this.closeContextMenu?.();
    const items = this.options.contextMenu!.items!;
    const menu = document.createElement('div');
    menu.className = 'katucharts-dt-context-menu';
    menu.style.left = `${data.originalEvent.clientX}px`;
    menu.style.top = `${data.originalEvent.clientY}px`;

    for (const item of items) {
      if (item.separator) {
        const sep = document.createElement('hr');
        sep.className = 'katucharts-dt-context-menu-sep';
        menu.appendChild(sep);
        continue;
      }

      if (item.visible && !item.visible(data.row, data.column)) continue;

      const el = document.createElement('div');
      const disabled = item.disabled ? item.disabled(data.row, data.column) : false;
      el.className = 'katucharts-dt-context-menu-item';
      if (disabled) el.classList.add('is-disabled');
      el.textContent = item.label;

      if (!disabled) {
        el.addEventListener('click', () => {
          item.action(data.row, data.column, data.originalEvent);
          close();
        });
      }

      menu.appendChild(el);
    }

    document.body.appendChild(menu);

    const onOutside = (e: MouseEvent) => {
      if (!menu.contains(e.target as Node)) close();
    };
    const close = () => {
      removeElement(menu);
      document.removeEventListener('click', onOutside);
      if (this.closeContextMenu === close) this.closeContextMenu = null;
    };
    this.closeContextMenu = close;
    setTimeout(() => {
      if (this.closeContextMenu === close) document.addEventListener('click', onOutside);
    }, 0);
  }

  getInternalColumns(): InternalColumnDef[] {
    return this.columns;
  }

  getRawData(): any[] {
    return this.dataSource.getData();
  }

  toggleSort(field: string, desc?: boolean): void {
    if (desc === undefined) this.handleSort(field, false);
    else this.sort(field, desc ? 'desc' : 'asc');
  }

  setSort(field: string, dir: SortDirection): void {
    this.sort(field, dir);
  }

  clearColumnSort(field: string): void {
    this.sortState = this.sortState.filter(s => s.column !== field);
    this.applySort(field);
  }

  getSortDirection(field: string): SortDirection {
    return this.sortState.find(s => s.column === field)?.direction ?? null;
  }

  getFilterValue(field: string): any {
    return this.filterState[field] ?? null;
  }

  setColumnFilter(field: string, value: any): void {
    this.handleFilter(field, value);
    this.tableRenderer.getHeaderRenderer().updateFilters(this.columns);
  }

  isColumnVisible(field: string): boolean {
    return this.columns.find(c => c.field === field || c.id === field)?._visible ?? true;
  }

  setColumnVisible(field: string, visible: boolean): void {
    this.columnManager.toggleColumn(field, visible);
    this.renderFull();
  }

  isRowSelected(index: number): boolean {
    return this.selectionManager.isSelected(this.getRow(index));
  }

  setRowSelected(index: number, selected: boolean): void {
    if (selected) this.selectRow(index);
    else this.deselectRow(index);
  }

  isRecordSelected(record: any): boolean {
    return this.selectionManager.isSelected(record);
  }

  setRecordSelected(record: any, selected: boolean): void {
    if (selected) this.selectionManager.select([record]);
    else this.selectionManager.deselect([record]);
  }

  isAllPageSelected(): boolean {
    const records = this.getSelectableRecords();
    return records.length > 0 && records.every(record => this.selectionManager.isSelected(record));
  }

  isSomePageSelected(): boolean {
    return this.selectionManager.getCount() > 0
      && this.getSelectableRecords().some(record => this.selectionManager.isSelected(record));
  }

  toggleAllPageSelected(selected: boolean): void {
    if (selected) this.selectAll();
    else this.deselectAll();
  }

  setPageSizeValue(size: number): void {
    this.setPageSize(size);
  }

  /** The TanStack Table-compatible facade for use in custom integrations. */
  getTableApi(): TableApi {
    return this.tableApi;
  }

  /**
   * Replace all table data. Columns are re-detected if not explicitly set.
   * Use this to feed data from any source (your own fetch, websocket, etc.)
   * The selection is cleared, since the rows it held are gone.
   */
  setData(data: any[], columns?: ColumnDefinition[]): void {
    this.cancelRequests();
    this.replaceData(data, data.length, columns);
  }

  private replaceData(data: any[], total: number, columns?: ColumnDefinition[]): void {
    this.cellEditor.cancel();
    if (columns) this.options.columns = columns;
    this.serverTotal = total;
    const rows = this.dataSource.setData(data).data;
    this.forgetRecords();
    this.initColumns(rows, !columns);
    this.columnManager.applyResponsiveHiding(this.responsiveWidth());
    this.processor.invalidateAll();
    this.currentPage = 1;
    this.resetScroll();
    this.renderFull();
    this.selectionManager.clear();
    this.events.emit('datatable:dataload', { data });
  }

  /**
   * Load data from a URL. Fetches JSON and calls setData().
   * Supports GET/POST, custom headers, and response mapping.
   */
  async loadFromUrl(
    url: string,
    options?: {
      method?: 'GET' | 'POST';
      headers?: Record<string, string>;
      body?: any;
      responseMapper?: (json: any) => { data: any[]; total?: number };
    }
  ): Promise<void> {
    this.cancelRequests();
    const { id, signal } = this.beginRequest();
    this.showLoading();
    try {
      const method = options?.method ?? 'GET';
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(options?.headers ?? {}),
      };

      const fetchOpts: RequestInit = { method, headers, signal };
      if (method === 'POST' && options?.body) {
        fetchOpts.body = JSON.stringify(options.body);
      }

      const response = await fetch(url, fetchOpts);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const json = await response.json();
      if (!this.isCurrentRequest(id)) return;
      let data: any[];
      let total: number | undefined;

      if (options?.responseMapper) {
        const mapped = options.responseMapper(json);
        data = mapped.data;
        total = mapped.total;
      } else if (Array.isArray(json)) {
        data = json;
      } else if (json.data && Array.isArray(json.data)) {
        data = json.data;
        total = json.total ?? json.count ?? json.data.length;
      } else if (json.results && Array.isArray(json.results)) {
        data = json.results;
        total = json.total ?? json.count ?? json.results.length;
      } else {
        data = [json];
      }

      this.hideLoading();
      this.replaceData(data, total ?? data.length);
    } catch (err) {
      if (!this.isCurrentRequest(id)) return;
      this.hideLoading();
      console.error('DataTable: loadFromUrl failed', err);
      this.events.emit('datatable:error', { error: err, url });
    }
  }

  getData(): any[] {
    return this.dataSource.getData();
  }

  /** Forget the request in flight or about to start; its response would replace newer data. */
  private cancelRequests(): void {
    if (this.requestTimer) clearTimeout(this.requestTimer);
    this.requestTimer = null;
    this.requestAbort?.abort();
    this.requestAbort = null;
    this.requestId++;
    this.hideLoading();
  }

  /**
   * Every row that passes the search and the filters, on all pages, in display
   * order. Server-side tables only know the rows of the loaded page.
   */
  getFilteredData(): any[] {
    return this.processor.getFilteredRecords(this.columns, this.processorState());
  }

  getSelectedData(): any[] {
    return this.getSelectedRows();
  }

  /** The records and, for tree data, all their descendants. */
  private withDescendants(records: any[]): any[] {
    if (!this.options.treeData?.enabled) return records;
    const childrenField = this.options.treeData.childrenField ?? 'children';
    const visit = (items: any[]): any[] =>
      items.flatMap(record => [record, ...(Array.isArray(record?.[childrenField]) ? visit(record[childrenField]) : [])]);
    return visit(records);
  }

  addRow(row: any, index?: number): void {
    this.dataSource.addRow(row, index);
    this.processor.invalidateAll();
    this.refreshRows();
  }

  removeRow(indexOrPredicate: number | ((row: any) => boolean)): void {
    const removed = this.dataSource.removeRows(indexOrPredicate);
    this.processor.invalidateAll();
    this.refreshRows();
    this.selectionManager.deselect(this.withDescendants(removed));
  }

  updateRow(index: number, data: Partial<any>): void {
    this.dataSource.updateRow(index, data);
    this.processor.invalidateAll();
    this.refreshRows();
  }

  updateCell(rowIndex: number, column: string, value: any): void {
    this.dataSource.updateCell(rowIndex, this.resolveField(column), value);
    this.processor.invalidateAll();
    this.refreshRows();
  }

  getRow(index: number): any {
    return this.dataSource.getData()[index];
  }

  getRowCount(): number {
    return this.dataSource.getData().length;
  }

  getFilteredRowCount(): number {
    return this.currentResult?.totalFiltered ?? 0;
  }

  getColumns(): ColumnDefinition[] {
    return this.columns.map(c => ({
      field: c.field, title: c.title, type: c.type, width: c._computedWidth,
      visible: c._visible, pinned: c.pinned, align: c.align,
    }));
  }

  updateColumn(field: string, updates: Partial<ColumnDefinition>): void {
    this.columnManager.updateColumn(field, updates as Partial<InternalColumnDef>);
    this.renderFull();
  }

  showColumn(field: string): void {
    this.columnManager.showColumn(field);
    this.renderFull();
  }

  hideColumn(field: string): void {
    this.columnManager.hideColumn(field);
    this.renderFull();
  }

  pinColumn(field: string, direction: PinDirection): void {
    this.columnManager.pinColumn(field, direction);
    this.renderFull();
  }

  sort(column: string, direction?: SortDirection): void {
    const field = this.resolveField(column);
    if (!direction) {
      this.handleSort(field, false);
      return;
    }
    if (this.sortState.length === 1 && this.sortState[0].column === field && this.sortState[0].direction === direction) {
      return;
    }
    this.sortState = [{ column: field, direction }];
    this.applySort(field);
  }

  clearSort(): void {
    this.sortState = [];
    this.columnManager.setSortState([]);
    this.tableRenderer.getHeaderRenderer().updateSort(this.columns);
    this.applyQuery('sort');
  }

  getSortState(): SortState[] {
    return [...this.sortState];
  }

  setFilter(column: string, value: any): void {
    this.setColumnFilter(column, value);
  }

  /** Replace all column filters; an empty list clears them. */
  filter(filters: Array<{ column: string; value: any }>): void {
    this.clearFilter();
    for (const { column, value } of filters) this.setFilter(column, value);
  }

  clearFilter(column?: string): void {
    if (column) {
      delete this.filterState[this.resolveField(column)];
      this.columnManager.setFilterValue(column, null);
    } else {
      this.filterState = {};
      this.columnManager.clearFilters();
    }
    this.tableRenderer.getHeaderRenderer().updateFilters(this.columns);
    this.applyQuery('filter');
    this.toolbarRenderer.setResetVisible(Object.keys(this.filterState).length > 0);
  }

  getFilterState(): Record<string, any> {
    return { ...this.filterState };
  }

  search(query: string): void {
    this.handleSearch(query);
    this.toolbarRenderer.getSearchRenderer().setValue(query);
  }

  clearSearch(): void {
    this.search('');
  }

  goToPage(page: number): void {
    const info = this.getPageInfo();
    this.currentPage = Math.max(1, Math.min(page, info.totalPages));
    this.processor.invalidate('paginate');
    this.refreshRows();
    if (this.isServerSide()) this.requestServer();

    this.events.emit('page:changed', {
      page: this.currentPage,
      pageSize: this.currentPageSize,
      totalPages: info.totalPages,
    });
  }

  setPageSize(size: number): void {
    this.currentPageSize = size;
    this.currentPage = 1;
    this.processor.invalidate('paginate');
    this.refreshRows();
    if (this.isServerSide()) this.requestServer();
  }

  getPageInfo(): PageInfo {
    const totalRows = this.currentResult?.pageableRows ?? 0;
    const totalPages = Math.max(1, Math.ceil(totalRows / this.currentPageSize));
    const from = totalRows > 0 ? (this.currentPage - 1) * this.currentPageSize + 1 : 0;
    const to = Math.min(this.currentPage * this.currentPageSize, totalRows);

    return {
      page: this.currentPage,
      pageSize: this.currentPageSize,
      totalPages,
      totalRows,
      from,
      to,
    };
  }

  /** Select rows by their index in `getData()`. */
  selectRow(index: number | number[]): void {
    this.selectRows(index);
  }

  deselectRow(index: number | number[]): void {
    this.deselectRows(index);
  }

  /** Like `selectRow`; pass `false` to skip the `selectionChange` event. */
  selectRows(indices: number | number[], triggerEvent = true): void {
    this.selectionManager.select(this.recordsAt(indices), !triggerEvent);
    this.syncSelection();
  }

  /** Like `deselectRow`; without `indices` the whole selection is cleared. */
  deselectRows(indices?: number | number[], triggerEvent = true): void {
    if (indices === undefined) this.selectionManager.clear(!triggerEvent);
    else this.selectionManager.deselect(this.recordsAt(indices), !triggerEvent);
    this.syncSelection();
  }

  clearSelection(): void {
    this.deselectAll();
  }

  private recordsAt(indices: number | number[]): any[] {
    const data = this.dataSource.getData();
    return (Array.isArray(indices) ? indices : [indices]).filter(i => i in data).map(i => data[i]);
  }

  /** Select the rows of the page, or every filtered row when the table scrolls virtually. */
  selectAll(): void {
    if (this.options.selection?.mode === 'single') return;
    this.selectionManager.select(this.getSelectableRecords());
  }

  deselectAll(): void {
    this.selectionManager.clear();
  }

  /** The selected records, in data order. */
  getSelectedRows(): any[] {
    if (!this.selectionManager.getCount()) return [];
    return this.withDescendants(this.dataSource.getData())
      .filter(record => this.selectionManager.isSelected(record));
  }

  getSelectedIndices(): number[] {
    return this.selectionManager.getSelectedIndices();
  }

  groupBy(columns: string[]): void {
    this.options.grouping = { ...this.options.grouping, enabled: true, columns };
    this.resetGroups();
    this.processor.invalidateAll();
    this.renderFull();
  }

  ungroup(): void {
    this.options.grouping = { ...this.options.grouping, enabled: false, columns: [] };
    this.resetGroups();
    this.processor.invalidateAll();
    this.renderFull();
  }

  private resetGroups(): void {
    this.groupExpanded.clear();
    this.groupsExpanded = null;
  }

  expandGroup(value: any): void {
    this.setGroupExpanded(this.options.grouping?.columns?.[0] ?? '', value, true);
  }

  collapseGroup(value: any): void {
    this.setGroupExpanded(this.options.grouping?.columns?.[0] ?? '', value, false);
  }

  /** Open every group and tree node. */
  expandAll(): void {
    this.setAllExpanded(true);
  }

  /** Close every group and tree node. */
  collapseAll(): void {
    this.setAllExpanded(false);
  }

  private setAllExpanded(expanded: boolean): void {
    this.groupExpanded.clear();
    this.groupsExpanded = expanded;
    this.nodeExpanded.clear();
    this.nodesExpanded = expanded;
    this.processor.invalidate('group');
    this.refreshRows();
  }

  exportCSV(opts?: ExportTableOptions['csv'], filename = this.options.exporting?.filename): void {
    const csv = { ...this.options.exporting?.csv, ...opts };
    TableExport.exportCSV(this.getExportData(csv.onlyVisible), this.columns, csv, filename);
    this.events.emit('export:csv');
  }

  exportJSON(opts?: ExportTableOptions['json'], filename = this.options.exporting?.filename): void {
    const json = { ...this.jsonOptions(), ...opts };
    TableExport.exportJSON(this.getExportData(json.onlyVisible), this.columns, json, filename);
    this.events.emit('export:json');
  }

  exportHTML(filename = this.options.exporting?.filename): void {
    TableExport.exportHTML(this.getExportData(this.options.exporting?.csv?.onlyVisible), this.columns, filename);
  }

  copyToClipboard(): void {
    TableExport.copyToClipboard(this.getExportData(this.options.exporting?.csv?.onlyVisible), this.columns);
    this.events.emit('export:clipboard');
  }

  /** Export in the given format; the file formats are downloaded. */
  exportData(format: 'csv' | 'json' | 'html' | 'clipboard', filename?: string): void {
    switch (format) {
      case 'csv': this.exportCSV(undefined, filename); break;
      case 'json': this.exportJSON(undefined, filename); break;
      case 'html': this.exportHTML(filename); break;
      case 'clipboard': this.copyToClipboard(); break;
    }
  }

  /** `csv.onlyVisible: false` has always applied to JSON as well. */
  private jsonOptions(): ExportTableOptions['json'] {
    const { csv, json } = this.options.exporting ?? {};
    return { ...json, onlyVisible: csv?.onlyVisible !== false && json?.onlyVisible !== false };
  }

  getCSV(): string {
    const csv = this.options.exporting?.csv;
    return TableExport.toCSV(this.getExportData(csv?.onlyVisible), this.columns, csv);
  }

  getJSON(): string {
    const json = this.jsonOptions();
    return TableExport.toJSON(this.getExportData(json?.onlyVisible), this.columns, json);
  }

  getHTML(): string {
    return TableExport.toHTML(this.getExportData(this.options.exporting?.csv?.onlyVisible), this.columns);
  }

  update(changes: Partial<DataTableOptions>): void {
    this.cellEditor.finish();
    const options = normalizeOptions(changes);
    this.noteExplicitOptions(options);
    this.options = deepMerge(this.options, options);
    this.dataSource.updateOptions(this.options);

    if (options.locale !== undefined || options.lang !== undefined) {
      this.resolvedLang = resolveLocale({ locale: this.options.locale, langOverrides: this.options.lang });
      this.tableRenderer.setLang(this.resolvedLang);
      this.paginationRenderer.setLang(this.resolvedLang);
      this.toolbarRenderer.setLang(this.resolvedLang);
    }
    if (options.style) this.theme.update(options.style);
    this.applyRootStyling();
    this.applyDerivedState(options);

    if (options.data || options.chart) {
      if (options.data) this.dataSource.setData(options.data);
      else this.dataSource.loadSync();
      this.forgetRecords();
    }
    if (options.data || options.chart || options.columns) {
      this.initColumns(this.dataSource.getData(), !options.columns);
      this.columnManager.applyResponsiveHiding(this.responsiveWidth());
    }
    this.processor.invalidateAll();
    this.renderFull();
    if (options.data || options.chart) this.selectionManager.clear();
    if (this.isServerSide() && (options.serverSide || options.pagination || options.sorting)) this.requestServer();
  }

  /** Re-derive the state that comes from the options just passed, and only from those. */
  private applyDerivedState(options: Partial<DataTableOptions>): void {
    const { pagination, selection, sorting, editing, grouping, treeData } = options;

    if (pagination?.pageSize != null && pagination.pageSize !== this.currentPageSize) {
      this.currentPageSize = pagination.pageSize;
      this.currentPage = 1;
    }
    if (selection) {
      this.selectionManager.setMode(this.options.selection?.mode ?? 'none');
      this.selectionManager.setPreserveOnFilter(this.options.selection?.preserveOnFilter ?? false);
    }
    if (sorting?.defaultSort) {
      this.sortState = sorting.defaultSort.map(s => ({ ...s, column: this.resolveField(s.column) }));
      this.columnManager.setSortState(this.sortState);
    }
    if (editing) this.cellEditor.setOptions(this.options.editing ?? { enabled: false });
    if (grouping?.columns || grouping?.expanded !== undefined) this.resetGroups();
    if (treeData?.expandAll !== undefined) {
      this.nodeExpanded.clear();
      this.nodesExpanded = null;
    }
    if (options.formatters) this.tableRenderer.setFormatters(this.userFormatters());
    if (options.events) this.bindUserEvents();
  }

  /** Switch the active locale at runtime and redraw. Existing `lang` overrides are kept. */
  setLocale(locale: string): void {
    this.update({ locale });
  }

  redraw(): void {
    this.processor.invalidateAll();
    this.renderFull();
  }

  showLoading(text?: string): void {
    this.loadingText = text ?? this.resolvedLang.loading;
    this.tableRenderer.showLoading(this.loadingText);
  }

  hideLoading(): void {
    this.loadingText = null;
    this.tableRenderer.hideLoading();
  }

  scrollToRow(index: number): void {
    const displayIndex = this.isVirtualEnabled()
      ? this.processor.getDisplayRows().findIndex(row => row._originalIndex === index)
      : -1;
    this.tableRenderer.scrollToRow(index, displayIndex);
  }

  trigger(action: string, payload?: any): this {
    switch (action) {
      case 'sort':
        if (payload?.column) this.sort(payload.column, payload.direction);
        break;
      case 'filter':
        if (payload?.column) this.setFilter(payload.column, payload.value);
        break;
      case 'clearFilters':
        this.clearFilter();
        break;
      case 'search':
        this.search(payload?.query ?? '');
        break;
      case 'clearSearch':
        this.clearSearch();
        break;
      case 'goToPage':
        if (payload?.page) this.goToPage(payload.page);
        break;
      case 'nextPage':
        this.goToPage(this.currentPage + 1);
        break;
      case 'prevPage':
        this.goToPage(this.currentPage - 1);
        break;
      case 'firstPage':
        this.goToPage(1);
        break;
      case 'lastPage':
        this.goToPage(this.getPageInfo().totalPages);
        break;
      case 'setPageSize':
        if (payload?.size) this.setPageSize(payload.size);
        break;
      case 'selectAll':
        this.selectAll();
        break;
      case 'deselectAll':
        this.deselectAll();
        break;
      case 'selectRow':
        if (payload?.index != null) this.selectRow(payload.index);
        break;
      case 'deselectRow':
        if (payload?.index != null) this.deselectRow(payload.index);
        break;
      case 'addRow':
        if (payload?.row) this.addRow(payload.row, payload.index);
        break;
      case 'removeRow':
        if (payload?.index != null) this.removeRow(payload.index);
        break;
      case 'updateRow':
        if (payload?.index != null && payload?.data) this.updateRow(payload.index, payload.data);
        break;
      case 'updateCell':
        if (payload?.rowIndex != null && payload?.column) this.updateCell(payload.rowIndex, payload.column, payload.value);
        break;
      case 'exportCSV':
        this.exportCSV(payload);
        break;
      case 'exportJSON':
        this.exportJSON(payload);
        break;
      case 'copyToClipboard':
        this.copyToClipboard();
        break;
      case 'showColumn':
        if (payload?.field) this.showColumn(payload.field);
        break;
      case 'hideColumn':
        if (payload?.field) this.hideColumn(payload.field);
        break;
      case 'pinColumn':
        if (payload?.field) this.pinColumn(payload.field, payload.direction ?? null);
        break;
      case 'groupBy':
        if (payload?.columns) this.groupBy(payload.columns);
        break;
      case 'ungroup':
        this.ungroup();
        break;
      case 'expandAll':
        this.expandAll();
        break;
      case 'collapseAll':
        this.collapseAll();
        break;
      case 'showLoading':
        this.showLoading(payload?.text);
        break;
      case 'hideLoading':
        this.hideLoading();
        break;
      case 'scrollToRow':
        if (payload?.index != null) this.scrollToRow(payload.index);
        break;
      case 'redraw':
        this.redraw();
        break;
      case 'setDensity':
        if (payload?.density) {
          this.events.emit('density:change', { density: payload.density });
        }
        break;
      case 'setData':
        if (payload?.data) this.setData(payload.data);
        break;
      case 'loadFromUrl':
        if (payload?.url) this.loadFromUrl(payload.url, payload);
        break;
      default:
        this.events.emit(`action:${action}`, payload);
        break;
    }
    return this;
  }

  on(event: string, callback: (...args: any[]) => void): this {
    this.events.on(event, callback);
    return this;
  }

  off(event: string, callback?: (...args: any[]) => void): this {
    this.events.off(event, callback);
    return this;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cancelRequests();
    this.closeContextMenu?.();
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.cellEditor.destroy();
    this.selectionManager.destroy();
    this.tableRenderer.destroy();
    this.paginationRenderer.destroy();
    this.toolbarRenderer.destroy();
    this.columnManager.destroy();
    this.events.emit('datatable:destroy', {});
    this.events.removeAllListeners();

    removeElement(this.rootEl);
  }
}
