/** Node ids may be any text or number, `0` included. */
export function isNodeId(id: unknown): id is string | number {
  return id !== undefined && id !== null && id !== '' && !Number.isNaN(id);
}

/** `y` comes last: the parser may have filled it with something other than the weight. */
export function linkWeight(point: any): number {
  return point.weight ?? point.value ?? point.y ?? 1;
}
