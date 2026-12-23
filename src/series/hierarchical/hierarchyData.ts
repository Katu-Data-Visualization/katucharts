/**
 * Tree building shared by treemap and sunburst: accepts nested `children`, flat
 * rows linked by `parent`, or a plain list.
 */

import { hierarchy, stratify } from 'd3-hierarchy';

interface FlatRow {
  key: string;
  parentKey: string | null;
  point: any;
}

const SYNTHETIC_ROOT = 'root';

function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

export function isFlatTree(data: any[]): boolean {
  return data.some(d => isPresent(d?.parent)) && !data.some(d => d?.children?.length > 0);
}

/** Every node's value is the total of its leaves; leaves without a value count 1. */
export function buildTree(data: any[]): any {
  const root = isFlatTree(data) ? fromFlatRows(data) : hierarchy({ children: withValues(data) } as any);
  root.eachAfter((node: any) => {
    node.value = node.children
      ? node.children.reduce((sum: number, child: any) => sum + child.value, 0)
      : Math.max(0, node.data.value || 0);
  });
  return root;
}

function withValues(data: any[]): any[] {
  return data.map(d => {
    const item: any = { ...d, value: d.y ?? d.value ?? (d.children?.length ? 0 : 1) };
    if (item.children) item.children = withValues(item.children);
    return item;
  });
}

/**
 * Rows are keyed by position so duplicate or missing ids cannot break the tree.
 * A `parent` refers to an id, or to a name when no row has that id; rows whose
 * parent does not exist, or that loop back on themselves, hang from the top.
 */
function fromFlatRows(data: any[]): any {
  const byId = new Map<string, number>();
  const byName = new Map<string, number>();
  data.forEach((d, i) => {
    if (isPresent(d.id) && !byId.has(String(d.id))) byId.set(String(d.id), i);
    if (isPresent(d.name) && !byName.has(String(d.name))) byName.set(String(d.name), i);
  });
  const parents: (number | null)[] = data.map(d => {
    if (!isPresent(d.parent)) return null;
    return byId.get(String(d.parent)) ?? byName.get(String(d.parent)) ?? null;
  });
  breakCycles(parents);

  const hasChildren = new Set(parents);
  const tops = parents.reduce((count: number, parent) => count + (parent === null ? 1 : 0), 0);
  const explicitRoot = tops === 1 && !isPresent(data[parents.indexOf(null)].parent);
  const rows: FlatRow[] = data.map((d, i) => ({
    key: `row-${i}`,
    parentKey: parents[i] !== null ? `row-${parents[i]}` : explicitRoot ? null : SYNTHETIC_ROOT,
    point: { ...d, id: d.id ?? d.name, value: d.y ?? d.value ?? (hasChildren.has(i) ? 0 : 1) },
  }));
  if (!explicitRoot) rows.push({ key: SYNTHETIC_ROOT, parentKey: null, point: {} });

  const root: any = stratify<FlatRow>().id(row => row.key).parentId(row => row.parentKey)(rows);
  root.each((node: any) => { node.data = node.data.point; });
  return root;
}

function breakCycles(parents: (number | null)[]): void {
  const seenIn = new Array<number>(parents.length).fill(-1);
  for (let start = 0; start < parents.length; start++) {
    let current: number | null = start;
    while (current !== null && seenIn[current] === -1) {
      seenIn[current] = start;
      current = parents[current];
    }
    if (current !== null && seenIn[current] === start) parents[current] = null;
  }
}

/** The node of a rebuilt tree that stands where `previous` stood, if it still exists. */
export function findSameNode(root: any, previous: any): any | null {
  const path = (node: any): string => JSON.stringify(
    node.ancestors().map((n: any) => n.data?.id ?? n.data?.name ?? null)
  );
  const wanted = path(previous);
  let match: any = null;
  root.each((node: any) => {
    if (!match && node.children && node.depth === previous.depth && path(node) === wanted) match = node;
  });
  return match;
}
