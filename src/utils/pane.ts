import type { PaneOptions } from '../types/options';

/** Series-level pane settings refine the chart's pane (the first one when several are given). */
export function resolvePane(
  chartPane: PaneOptions | PaneOptions[] | undefined,
  seriesPane: PaneOptions | undefined
): PaneOptions {
  return { ...(Array.isArray(chartPane) ? chartPane[0] : chartPane), ...seriesPane };
}
