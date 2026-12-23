/**
 * Data processing pipeline: search → filter → sort → group → aggregate → paginate → virtual window.
 *
 * Every row travels with its index in the source data, so a displayed row can
 * always be traced back to the record it came from.
 */

import type {
  InternalColumnDef, ProcessedRow, ProcessedResult,
  SortState, GroupInfo, TreeDataOptions,
} from '../../types/datatable-options';
import { findColumn, resolveCellValue } from '../columns/ColumnDef';
import { arrayMin, arrayMax } from '../../utils/math';
import { compareValues, createDateCompare } from './compare';
import { isDateOnly, toDate } from './dates';

type DirtyStage = 'search' | 'filter' | 'sort' | 'group' | 'aggregate' | 'paginate' | 'window';

const STAGE_ORDER: DirtyStage[] = ['search', 'filter', 'sort', 'group', 'aggregate', 'paginate', 'window'];

export interface ProcessorState {
  search: string;
  searchColumns: string[] | undefined;
  caseSensitive: boolean;
  filters: Record<string, any>;
  sort: SortState[];
  groupBy: string[];
  isGroupExpanded: (key: string) => boolean;
  page: number;
  pageSize: number;
  paginationEnabled: boolean;
  /** Rows the server already searched, filtered, sorted and paged; `total` counts all its matches. */
  server?: { total: number };
  /** Set when scrolling virtually: picks the slice of display rows to render. */
  virtualRange?: (rows: ProcessedRow[]) => [start: number, end: number];
  treeData?: TreeDataOptions;
  isNodeExpanded: (record: any) => boolean;
  isDetailOpen: (record: any) => boolean;
}

/** A source record and its index in the raw data. */
interface RowItem {
  data: any;
  index: number;
}

type ItemComparator = (a: RowItem, b: RowItem) => number;

export function groupKey(column: string, value: any): string {
  return `${column}:${value}`;
}

export class DataProcessor {
  private caches = new Map<DirtyStage, any>();
  private dirtyFrom: number = 0;

  invalidate(fromStage: DirtyStage): void {
    this.dirtyFrom = Math.min(this.dirtyFrom, STAGE_ORDER.indexOf(fromStage));
  }

  invalidateAll(): void {
    this.dirtyFrom = 0;
    this.caches.clear();
  }

  process(
    rawData: any[],
    columns: InternalColumnDef[],
    state: ProcessorState
  ): ProcessedResult {
    const searched: RowItem[] = this.stage('search', () => {
      const items = rawData.map((data, index) => ({ data, index }));
      return state.server ? items : this.applySearch(items, columns, state);
    });
    const filtered: RowItem[] = this.stage('filter', () =>
      state.server ? searched : this.applyFilters(searched, columns, state));

    const comparator = this.createComparator(columns, state);
    const sorted: RowItem[] = this.stage('sort', () =>
      comparator ? [...filtered].sort(comparator) : filtered);

    const rows: ProcessedRow[] = this.stage('group', () => {
      if (state.treeData?.enabled) return this.flattenTree(sorted, state, comparator);
      if (state.groupBy.length > 0) return this.applyGrouping(sorted, columns, state);
      return sorted.map((item, i) => this.makeDataRow(item, i, state));
    });

    const { aggregates, groups, pageableRows } = this.stage('aggregate', () => ({
      aggregates: this.computeAggregates(filtered.map(item => item.data), columns),
      groups: this.extractGroups(rows),
      pageableRows: rows.reduce((n, row) => n + (this.isPageable(row) ? 1 : 0), 0),
    }));

    const totalFiltered = state.server ? state.server.total : filtered.length;
    const total = state.server ? state.server.total : pageableRows;

    let page = state.page;
    let start = 0;
    let visible = rows;

    if (state.virtualRange) {
      const [from, to] = state.virtualRange(rows);
      start = from;
      visible = rows.slice(from, to);
    } else if (state.paginationEnabled) {
      // A server total of 0 may only mean that no response has arrived yet.
      if (!state.server || total > 0) page = Math.max(1, Math.min(page, Math.ceil(total / state.pageSize)));
      if (!state.server) visible = this.applyPagination(rows, (page - 1) * state.pageSize, state.pageSize);
    }

    this.dirtyFrom = STAGE_ORDER.length;

    return {
      rows: visible,
      totalFiltered,
      totalAll: rawData.length,
      aggregates,
      groups,
      pageableRows: total,
      page,
      startIndex: start,
    };
  }

  /** Every display row of the last run, across all pages and outside the virtual window. */
  getDisplayRows(): ProcessedRow[] {
    return this.caches.get('group') ?? [];
  }

  /**
   * Every record that passed the search and the filters in display order,
   * including those inside collapsed groups and tree nodes.
   */
  getFilteredRecords(columns: InternalColumnDef[], state: ProcessorState): any[] {
    const sorted: RowItem[] = this.caches.get('sort') ?? [];

    if (state.treeData?.enabled) {
      const childrenField = state.treeData.childrenField ?? 'children';
      const comparator = this.createComparator(columns, state);
      const records: any[] = [];
      const visit = (items: RowItem[]) => {
        for (const { data } of items) {
          records.push(data);
          visit(this.childItems(data, childrenField, comparator));
        }
      };
      visit(sorted);
      return records;
    }

    if (state.groupBy.length > 0) {
      return this.bucketByGroup(sorted, columns, state).flatMap(([, items]) => items.map(item => item.data));
    }
    return sorted.map(item => item.data);
  }

  private stage<T>(name: DirtyStage, run: () => T): T {
    if (STAGE_ORDER.indexOf(name) >= this.dirtyFrom || !this.caches.has(name)) {
      this.caches.set(name, run());
    }
    return this.caches.get(name);
  }

  private applySearch(
    items: RowItem[],
    columns: InternalColumnDef[],
    state: ProcessorState
  ): RowItem[] {
    const query = state.search.trim();
    if (!query) return items;

    const searchCols = state.searchColumns
      ? columns.filter(c => state.searchColumns!.includes(c.field))
      : columns.filter(c => c._visible && c.type !== 'html');

    const normalizedQuery = state.caseSensitive ? query : query.toLowerCase();

    return items.filter(({ data }) => {
      for (const col of searchCols) {
        const val = resolveCellValue(data, col);
        if (val == null) continue;
        const str = state.caseSensitive ? String(val) : String(val).toLowerCase();
        if (str.includes(normalizedQuery)) return true;
      }
      return false;
    });
  }

  private applyFilters(
    items: RowItem[],
    columns: InternalColumnDef[],
    state: ProcessorState
  ): RowItem[] {
    const activeFilters = Object.entries(state.filters)
      .filter(([_, v]) => v != null && v !== '')
      .map(([field, value]) => ({ field, value, col: findColumn(columns, field) }));
    if (!activeFilters.length) return items;

    return items.filter(({ data }) => {
      for (const { field, value: filterVal, col } of activeFilters) {
        if (!col) continue;

        /**
         * A custom filterFn takes precedence.
         */
        if (col.filterFn) {
          if (!col.filterFn(data, field, filterVal)) return false;
          continue;
        }

        const val = resolveCellValue(data, col);
        if (!this.matchesFilter(val, filterVal, col)) return false;
      }
      return true;
    });
  }

  private matchesFilter(value: any, filterVal: any, col: InternalColumnDef): boolean {
    if (filterVal == null || filterVal === '') return true;

    const filterType = col.filterType ?? this.inferFilterType(col);

    switch (filterType) {
      case 'text': {
        if (value == null) return false;
        const sv = String(value).toLowerCase();
        return sv.includes(String(filterVal).toLowerCase());
      }

      case 'number':
      case 'numberrange': {
        const isRange = typeof filterVal === 'object';
        const min = isRange && !this.isBlank(filterVal.min) ? Number(filterVal.min) : null;
        const max = isRange && !this.isBlank(filterVal.max) ? Number(filterVal.max) : null;
        if (isRange && min === null && max === null) return true;

        const num = this.isBlank(value) ? NaN : Number(value);
        if (isNaN(num)) return false;
        if (!isRange) return num === Number(filterVal);
        return (min === null || num >= min) && (max === null || num <= max);
      }

      case 'boolean': {
        if (typeof filterVal === 'boolean') return Boolean(value) === filterVal;
        return String(value) === String(filterVal);
      }

      case 'multiselect':
      case 'faceted': {
        if (Array.isArray(filterVal)) {
          return filterVal.length === 0 || filterVal.map(String).includes(String(value));
        }
        return String(value) === String(filterVal);
      }

      case 'select': {
        if (Array.isArray(filterVal)) {
          return filterVal.length === 0 || filterVal.includes(value);
        }
        return String(value) === String(filterVal);
      }

      case 'date':
      case 'daterange': {
        const isRange = typeof filterVal === 'object' && !(filterVal instanceof Date);
        if (isRange && !filterVal.from && !filterVal.to) return true;

        const date = toDate(value);
        const time = date.getTime();
        if (isNaN(time)) return false;
        if (!isRange) return date.toDateString() === toDate(filterVal).toDateString();

        const { from, to } = filterVal;
        if (from && time < toDate(from).getTime()) return false;
        if (to && time > (isDateOnly(to) ? this.endOfDay(to) : toDate(to).getTime())) return false;
        return true;
      }

      default:
        return true;
    }
  }

  private isBlank(value: any): boolean {
    return value == null || (typeof value === 'string' && value.trim() === '');
  }

  /** Last millisecond of a calendar day, so a "to" bound includes that day. */
  private endOfDay(value: any): number {
    const date = toDate(value);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime() - 1;
  }

  private inferFilterType(col: InternalColumnDef): string {
    switch (col.type) {
      case 'number': return 'number';
      case 'date': return 'date';
      case 'boolean': return 'boolean';
      default: return 'text';
    }
  }

  private createComparator(columns: InternalColumnDef[], state: ProcessorState): ItemComparator | null {
    if (state.server) return null;
    const keys = state.sort.filter(s => s.direction).map(({ column, direction }) => {
      const col = findColumn(columns, column);
      const type = col?._untyped ? undefined : col?.type;
      return {
        multiplier: direction === 'asc' ? 1 : -1,
        read: (row: any) => (col ? resolveCellValue(row, col) : row[column]),
        compare: col?.comparator
          ?? (type === 'date' ? createDateCompare() : (a: any, b: any) => compareValues(a, b, type)),
      };
    });
    if (!keys.length) return null;

    return (a, b) => {
      for (const { multiplier, read, compare } of keys) {
        const cmp = compare(read(a.data), read(b.data));
        if (cmp) return cmp * multiplier;
      }
      return 0;
    };
  }

  /**
   * Split sorted rows into groups. Groups keep the order they have in the source
   * data, unless the table is sorted by the grouping column itself.
   */
  private bucketByGroup(
    items: RowItem[],
    columns: InternalColumnDef[],
    state: ProcessorState
  ): Array<[value: any, items: RowItem[]]> {
    const groupCol = state.groupBy[0];
    const col = findColumn(columns, groupCol);
    const buckets = new Map<any, { value: any; items: RowItem[]; first: number }>();

    for (const item of items) {
      const value = col ? resolveCellValue(item.data, col) : item.data[groupCol];
      const id = value instanceof Date ? value.getTime() : value;
      let bucket = buckets.get(id);
      if (!bucket) buckets.set(id, bucket = { value, items: [], first: item.index });
      bucket.items.push(item);
      bucket.first = Math.min(bucket.first, item.index);
    }

    const groups = [...buckets.values()];
    const sortsGroups = state.sort.some(s => s.direction && findColumn(columns, s.column) === col && col);
    if (!sortsGroups) groups.sort((a, b) => a.first - b.first);
    return groups.map(g => [g.value, g.items]);
  }

  private applyGrouping(items: RowItem[], columns: InternalColumnDef[], state: ProcessorState): ProcessedRow[] {
    const groupCol = state.groupBy[0];
    const rows: ProcessedRow[] = [];

    for (const [value, groupItems] of this.bucketByGroup(items, columns, state)) {
      const expanded = state.isGroupExpanded(groupKey(groupCol, value));

      rows.push({
        _type: 'group-header',
        _index: rows.length,
        _originalIndex: -1,
        _data: {},
        _depth: 0,
        _groupValue: value,
        _groupColumn: groupCol,
        _groupCount: groupItems.length,
        _expanded: expanded,
        _visible: true,
      });

      if (expanded) {
        for (const item of groupItems) rows.push(this.makeDataRow(item, rows.length, state));
      }
    }

    return rows;
  }

  private childItems(record: any, childrenField: string, comparator: ItemComparator | null): RowItem[] {
    const children = record[childrenField];
    if (!Array.isArray(children)) return [];
    const items = children.map((data, index) => ({ data, index }));
    return comparator ? items.sort(comparator) : items;
  }

  private flattenTree(
    roots: RowItem[],
    state: ProcessorState,
    comparator: ItemComparator | null
  ): ProcessedRow[] {
    const childrenField = state.treeData!.childrenField ?? 'children';
    const rows: ProcessedRow[] = [];

    const flatten = (items: RowItem[], depth: number, parentKey: string) => {
      for (const item of items) {
        const children = item.data[childrenField];
        const hasChildren = Array.isArray(children) && children.length > 0;
        const expanded = hasChildren && state.isNodeExpanded(item.data);
        const key = parentKey ? `${parentKey}.${item.index}` : String(item.index);

        rows.push({
          ...this.makeDataRow(item, rows.length, state),
          _originalIndex: depth === 0 ? item.index : -1,
          _rowId: key,
          _depth: depth,
          _expanded: hasChildren ? expanded : undefined,
          _parentKey: parentKey,
        });

        if (expanded) flatten(this.childItems(item.data, childrenField, comparator), depth + 1, key);
      }
    };

    flatten(roots, 0, '');
    return rows;
  }

  /**
   * Whether a display row takes one of the page's slots. The header of an open
   * group is free, since its rows already count; a collapsed one stands for them.
   */
  private isPageable(row: ProcessedRow): boolean {
    return row._type === 'data' || (row._type === 'group-header' && !row._expanded);
  }

  /** Slice one page, repeating the header of a group that continues from the page before. */
  private applyPagination(rows: ProcessedRow[], start: number, pageSize: number): ProcessedRow[] {
    if (!rows.some(row => row._type === 'group-header')) return rows.slice(start, start + pageSize);

    const page: ProcessedRow[] = [];
    let header: ProcessedRow | null = null;
    let slot = 0;

    for (const row of rows) {
      if (!this.isPageable(row)) {
        header = row;
        continue;
      }
      if (slot >= start + pageSize) break;
      if (row._type === 'group-header') header = null;
      if (slot >= start) {
        if (header) page.push(header);
        header = null;
        page.push(row);
      }
      slot++;
    }
    return page;
  }

  private computeAggregates(
    data: any[],
    columns: InternalColumnDef[]
  ): Record<string, Record<string, any>> {
    const result: Record<string, Record<string, any>> = {};

    for (const col of columns) {
      if (!col.aggregate) continue;

      const values = data.map(row => resolveCellValue(row, col)).filter(v => v != null);
      const numValues = values.map(Number).filter(n => !isNaN(n));

      let aggResult: any;

      if (typeof col.aggregate === 'function') {
        aggResult = col.aggregate(values);
      } else {
        switch (col.aggregate) {
          case 'sum':
            aggResult = numValues.reduce((s, n) => s + n, 0);
            break;
          case 'avg':
            aggResult = numValues.length ? numValues.reduce((s, n) => s + n, 0) / numValues.length : 0;
            break;
          case 'count':
            aggResult = values.length;
            break;
          case 'min':
            aggResult = numValues.length ? arrayMin(numValues, Infinity) : null;
            break;
          case 'max':
            aggResult = numValues.length ? arrayMax(numValues, -Infinity) : null;
            break;
        }
      }

      result[col.field] = { value: aggResult, type: col.aggregate };
    }

    return result;
  }

  private extractGroups(rows: ProcessedRow[]): GroupInfo[] {
    const groups: GroupInfo[] = [];
    for (const row of rows) {
      if (row._type === 'group-header') {
        groups.push({
          column: row._groupColumn!,
          value: row._groupValue,
          count: row._groupCount!,
          expanded: row._expanded!,
          rows: [],
          aggregates: {},
        });
      }
    }
    return groups;
  }

  private makeDataRow({ data, index }: RowItem, displayIndex: number, state: ProcessorState): ProcessedRow {
    return {
      _type: 'data',
      _index: displayIndex,
      _originalIndex: index,
      _data: data,
      _depth: 0,
      _detailOpen: state.isDetailOpen(data),
      _visible: true,
    };
  }
}
