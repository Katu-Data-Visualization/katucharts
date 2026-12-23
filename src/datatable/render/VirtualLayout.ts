/**
 * Geometry of a virtually scrolled body: where each display row sits and which
 * ones a scroll position shows.
 *
 * All rows share one height, which starts as the configured value and is replaced
 * by the rendered one (cell padding or content can make rows taller than asked).
 * Open detail rows add their own height below the row they belong to.
 */

import type { ProcessedRow } from '../../types/datatable-options';

export class VirtualLayout {
  private rows: ProcessedRow[] = [];
  private details: Array<{ index: number; height: number }> = [];
  private detailHeights = new WeakMap<any, number>();

  private rowHeight = 0;
  private overscan = 0;
  private defaultDetailHeight = 0;
  private configured = 0;

  configure(rowHeight: number, overscan: number, defaultDetailHeight: number): void {
    if (rowHeight !== this.configured) this.rowHeight = this.configured = rowHeight;
    this.overscan = overscan;
    this.defaultDetailHeight = defaultDetailHeight;
  }

  /** Height asked for each row, before measuring what was rendered. */
  get configuredRowHeight(): number {
    return this.configured;
  }

  setRows(rows: ProcessedRow[]): void {
    this.rows = rows;
    this.updateDetails();
  }

  /** Re-read which rows have their detail open. */
  updateDetails(): void {
    this.details = [];
    this.rows.forEach((row, index) => {
      if (row._detailOpen) this.details.push({ index, height: this.detailHeight(row) });
    });
  }

  /** Adopt rendered heights; returns whether any of them changed the layout. */
  measure(rowHeight: number, details: Array<{ row: ProcessedRow; height: number }>): boolean {
    let changed = false;
    if (rowHeight > 0 && Math.abs(rowHeight - this.rowHeight) > 0.1) {
      this.rowHeight = rowHeight;
      changed = true;
    }
    for (const { row, height } of details) {
      if (height <= 0 || Math.abs(height - this.detailHeight(row)) <= 0.5) continue;
      this.detailHeights.set(row._data, height);
      changed = true;
    }
    if (changed) this.updateDetails();
    return changed;
  }

  /** Distance from the top of the body to a display row. */
  offsetOf(index: number): number {
    let offset = index * this.rowHeight;
    for (const detail of this.details) {
      if (detail.index >= index) break;
      offset += detail.height;
    }
    return offset;
  }

  get totalHeight(): number {
    return this.offsetOf(this.rows.length);
  }

  /** Slice of display rows covering a viewport, with the overscan on both sides. */
  range(scrollTop: number, viewportHeight: number): [start: number, end: number] {
    const visible = Math.ceil(viewportHeight / this.rowHeight) + 1;
    const first = Math.min(this.indexAt(scrollTop), Math.max(0, this.rows.length - visible));
    let start = Math.max(0, first - this.overscan);
    /** An even start keeps `:nth-child` striping on the same rows while scrolling. */
    start -= start % 2;
    return [start, Math.min(this.rows.length, first + visible + this.overscan)];
  }

  private indexAt(y: number): number {
    let extra = 0;
    for (const { index, height } of this.details) {
      const detailTop = (index + 1) * this.rowHeight + extra;
      if (y < detailTop) break;
      if (y < detailTop + height) return index;
      extra += height;
    }
    return Math.max(0, Math.floor((y - extra) / this.rowHeight));
  }

  private detailHeight(row: ProcessedRow): number {
    return this.detailHeights.get(row._data) ?? this.defaultDetailHeight;
  }
}
