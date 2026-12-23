/**
 * Row selection state management.
 *
 * The selection holds the source records themselves, so it follows a row through
 * sorting, filtering, paging, insertions and removals.
 */

import type { SelectionMode } from '../../types/datatable-options';
import type { EventBus } from '../../core/EventBus';

export class SelectionManager {
  private mode: SelectionMode;
  private selected = new Set<any>();
  private events: EventBus;
  private preserveOnFilter: boolean;
  private getRecords: () => any[];
  private lastClicked: any = null;

  constructor(mode: SelectionMode, events: EventBus, getRecords: () => any[], preserveOnFilter = false) {
    this.mode = mode;
    this.events = events;
    this.getRecords = getRecords;
    this.preserveOnFilter = preserveOnFilter;
  }

  /** `getDisplayed` supplies the records in the order the user sees them, for shift ranges. */
  handleRowClick(record: any, event: MouseEvent, getDisplayed: () => any[]): void {
    if (this.mode === 'none') return;

    const wasSelected = this.selected.has(record);
    const range = this.mode === 'multi' && event.shiftKey ? this.rangeTo(record, getDisplayed()) : null;
    let next: Set<any>;

    if (range) {
      next = new Set([...this.selected, ...range]);
    } else if (this.mode === 'multi' && (event.ctrlKey || event.metaKey)) {
      next = new Set(this.selected);
      if (wasSelected) next.delete(record);
      else next.add(record);
    } else {
      next = new Set(wasSelected ? [] : [record]);
    }

    this.lastClicked = record;
    this.replace(next);
  }

  handleCheckboxToggle(record: any, checked: boolean): void {
    this.lastClicked = record;
    if (checked) this.select([record]);
    else this.deselect([record]);
  }

  select(records: any[], silent = false): void {
    if (!records.length) return;
    this.replace(this.mode === 'single'
      ? new Set([records[records.length - 1]])
      : new Set([...this.selected, ...records]), silent);
  }

  deselect(records: any[], silent = false): void {
    const next = new Set(this.selected);
    for (const record of records) next.delete(record);
    this.replace(next, silent);
  }

  clear(silent = false): void {
    this.replace(new Set(), silent);
  }

  clearOnFilter(): void {
    if (!this.preserveOnFilter) this.clear();
  }

  isSelected(record: any): boolean {
    return this.selected.has(record);
  }

  getSelectedIndices(): number[] {
    const indices: number[] = [];
    if (!this.selected.size) return indices;
    this.getRecords().forEach((record, i) => { if (this.selected.has(record)) indices.push(i); });
    return indices;
  }

  getCount(): number {
    return this.selected.size;
  }

  setPreserveOnFilter(preserve: boolean): void {
    this.preserveOnFilter = preserve;
  }

  setMode(mode: SelectionMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === 'none') this.clear();
    if (mode === 'single' && this.selected.size > 1) {
      this.replace(new Set([this.selected.values().next().value]));
    }
  }

  private rangeTo(record: any, displayed: any[]): any[] | null {
    const from = displayed.indexOf(this.lastClicked);
    const to = displayed.indexOf(record);
    if (from < 0 || to < 0) return null;
    return displayed.slice(Math.min(from, to), Math.max(from, to) + 1);
  }

  private replace(next: Set<any>, silent = false): void {
    const previous = this.selected;
    const added = [...next].filter(record => !previous.has(record));
    const removed = [...previous].filter(record => !next.has(record));
    if (!added.length && !removed.length) return;

    this.selected = next;
    if (silent) return;
    this.events.emit('selection:change', { selected: this.getSelectedIndices(), added, removed });
  }

  destroy(): void {
    this.selected.clear();
    this.lastClicked = null;
  }
}
