import type { PointOptions } from '../types/options';

/** Rows beyond this are read as bad data, not as a chart with that many rows. */
const MAX_GANTT_ROWS = 10000;

/**
 * Row a gantt task is drawn on: its `y`, else the category carrying its name,
 * else its position in the data. Shared by the options parser, which gives every
 * row a category slot, and the series.
 */
export function ganttRow(point: PointOptions, index: number, categories?: string[]): number {
  const y = point.y;
  if (typeof y === 'number' && Number.isInteger(y) && y >= 0 && y < MAX_GANTT_ROWS) return y;
  const named = point.name != null ? categories?.indexOf(String(point.name)) ?? -1 : -1;
  return named >= 0 ? named : index;
}
