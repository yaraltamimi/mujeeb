/**
 * Dijkstra shortest path on a directed graph.
 * @param {Array<{from:number,to:number,weight:number}>} edges
 * @param {number} from
 * @param {number} to
 * @returns {{ path: number[], distance: number } | null}
 */
export function shortestPath(edges, from, to) {
  const adj = new Map();
  for (const e of edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from).push({ node: e.to, w: e.weight });
  }

  /** @type {Map<number, number>} */
  const dist = new Map([[from, 0]]);
  /** @type {Map<number, number>} */
  const prev = new Map();
  const visited = new Set();

  while (true) {
    let u = null;
    let best = Infinity;
    for (const [node, d] of dist.entries()) {
      if (visited.has(node)) continue;
      if (d < best) {
        best = d;
        u = node;
      }
    }
    if (u === null || best === Infinity) break;
    if (u === to) break;
    visited.add(u);
    for (const nb of adj.get(u) || []) {
      const alt = best + nb.w;
      if (!dist.has(nb.node) || alt < dist.get(nb.node)) {
        dist.set(nb.node, alt);
        prev.set(nb.node, u);
      }
    }
  }

  if (!dist.has(to)) return null;

  /** @type {number[]} */
  const path = [];
  let cur = to;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    path.push(cur);
    if (cur === from) break;
    const p = prev.get(cur);
    if (p === undefined) return null;
    cur = p;
  }
  path.reverse();
  return { path, distance: dist.get(to) };
}
