/**
 * Shared primitives for series stacking math. The chart computes per-stack
 * totals and forward offsets in four places (series render, animated redraw,
 * axis-domain updates and stack labels); these helpers keep the stack-key
 * format and the accumulation loop in one place so the variants cannot drift.
 */

interface StackKeyConfig {
  _internalType: string;
  stack?: string | number;
  _yAxisIndex?: number;
}

interface StackPoint {
  x?: number | string;
  y?: number | null;
}

/**
 * Identity of a stack group: series of the same internal type, `stack` name and
 * y axis accumulate together.
 */
export function stackKey(cfg: StackKeyConfig): string {
  return `${cfg._internalType}__${cfg.stack ?? '_default'}__${cfg._yAxisIndex ?? 0}`;
}

export interface GroupSlot {
  /** Series, or stacks of series, drawn side by side at each x value. */
  count: number;
  /** Place of this series (or of its stack) among them. */
  index: number;
}

/**
 * Side-by-side placement of the series of each type: a stack takes one slot
 * whatever its number of series, while hidden series and those with `grouping:
 * false` take none. `panes` tells apart y axes that do not share the same strip
 * of the plot, whose series never meet.
 */
export function groupSlots(
  configs: ReadonlyArray<StackKeyConfig & { stacking?: unknown; grouping?: boolean }>,
  visible: ReadonlyArray<boolean>,
  panes: ReadonlyArray<string>
): GroupSlot[] {
  const groups = new Map<string, Map<string, number>>();
  const placed = configs.map((cfg, i) => {
    if (!visible[i] || cfg.grouping === false) return null;
    const groupKey = `${cfg._internalType}__${panes[i]}`;
    const slots = groups.get(groupKey) ?? new Map<string, number>();
    groups.set(groupKey, slots);
    const slotKey = cfg.stacking ? stackKey(cfg) : `series__${i}`;
    if (!slots.has(slotKey)) slots.set(slotKey, slots.size);
    return { slots, index: slots.get(slotKey)! };
  });
  return placed.map(p => (p ? { count: p.slots.size, index: p.index } : { count: 1, index: 0 }));
}

/**
 * Adds each point's `y` into `totals`, keyed by `x` (defaulting to 0). Mutates
 * and returns `totals` so callers can fold several series into one map.
 */
export function accumulateStackTotals(
  data: ReadonlyArray<StackPoint>,
  totals: Map<number | string, number>
): Map<number | string, number> {
  for (const d of data) {
    const xKey = d.x ?? 0;
    totals.set(xKey, (totals.get(xKey) || 0) + (d.y ?? 0));
  }
  return totals;
}

/**
 * Accumulates each point's `y` into separate positive and negative running
 * sums keyed by `x`. This is what enables diverging stacks (e.g. a population
 * pyramid): positive values stack one way from the zero baseline and negative
 * values the other, instead of being summed into a single signed total that
 * collapses them onto the same side. For all-positive stacks the negative map
 * stays empty, so the positive sums match the plain accumulator exactly.
 */
export function accumulateSignedStackTotals(
  data: ReadonlyArray<StackPoint>,
  pos: Map<number | string, number>,
  neg: Map<number | string, number>
): void {
  for (const d of data) {
    const xKey = d.x ?? 0;
    const v = d.y ?? 0;
    if (v < 0) {
      neg.set(xKey, (neg.get(xKey) || 0) + v);
    } else {
      pos.set(xKey, (pos.get(xKey) || 0) + v);
    }
  }
}

/** Absolute stack height at `xKey` = positive sum + magnitude of negative sum. */
export function absStackTotal(
  xKey: number | string,
  pos: Map<number | string, number>,
  neg: Map<number | string, number>
): number {
  return (pos.get(xKey) || 0) + Math.abs(neg.get(xKey) || 0);
}
