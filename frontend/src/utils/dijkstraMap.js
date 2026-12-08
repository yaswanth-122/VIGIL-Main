/**
 * Dijkstra's Shortest-Path Algorithm on a weighted 2D road-network grid.
 * Maps real lat/lng bounds onto grid nodes so any Start, Current/Last Known Location,
 * and Destination can be routed and animated deterministically without external APIs.
 */

export const GRID_ROWS = 7;
export const GRID_COLS = 11;

export function nodeId(r, c) {
  return `${r},${c}`;
}

/**
 * Build a weighted undirected road grid graph.
 * Edges have distance + subtle urban traffic/safety weights so Dijkstra
 * computes realistic shortest routes.
 */
export function buildRoadGrid(rows = GRID_ROWS, cols = GRID_COLS) {
  const nodes = new Map();
  const adj = new Map();

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = nodeId(r, c);
      nodes.set(id, { id, r, c });
      adj.set(id, []);
    }
  }

  const addEdge = (a, b, weight) => {
    adj.get(a).push({ to: b, weight });
    adj.get(b).push({ to: a, weight });
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = nodeId(r, c);
      // Horizontal road segment
      if (c + 1 < cols) {
        const weight = 1 + (((r * 3 + c) % 4) * 0.15);
        addEdge(id, nodeId(r, c + 1), Number(weight.toFixed(2)));
      }
      // Vertical road segment
      if (r + 1 < rows) {
        const weight = 1 + (((r + c * 2) % 4) * 0.15);
        addEdge(id, nodeId(r + 1, c), Number(weight.toFixed(2)));
      }
    }
  }

  return { rows, cols, nodes, adj };
}

/**
 * Classic Dijkstra shortest-path algorithm.
 * Returns { path: string[], totalCost: number, visitedOrder: string[] }.
 */
export function runDijkstra(graph, startId, endId) {
  const dist = new Map();
  const prev = new Map();
  const visited = new Set();
  const visitedOrder = [];

  for (const id of graph.nodes.keys()) {
    dist.set(id, Infinity);
  }
  dist.set(startId, 0);

  // Simple priority queue (array-based; grid is 77 nodes so O(V^2) is < 0.1ms)
  const queue = [startId];

  while (queue.length > 0) {
    queue.sort((a, b) => dist.get(a) - dist.get(b));
    const current = queue.shift();

    if (visited.has(current)) continue;
    visited.add(current);
    visitedOrder.push(current);

    if (current === endId) break;

    const neighbors = graph.adj.get(current) || [];
    for (const { to, weight } of neighbors) {
      if (visited.has(to)) continue;
      const alt = dist.get(current) + weight;
      if (alt < dist.get(to)) {
        dist.set(to, alt);
        prev.set(to, current);
        queue.push(to);
      }
    }
  }

  const path = [];
  let curr = endId;
  while (curr !== undefined) {
    path.unshift(curr);
    curr = prev.get(curr);
  }

  if (path[0] !== startId) {
    return { path: [startId], totalCost: 0, visitedOrder };
  }

  return {
    path,
    totalCost: Number((dist.get(endId) || 0).toFixed(2)),
    visitedOrder
  };
}

/**
 * Project a lat/lng coordinate onto the nearest grid node given start & destination bounds.
 */
export function projectCoordToGridNode(coord, start, dest, rows = GRID_ROWS, cols = GRID_COLS) {
  const sLat = start?.lat ?? 12.9716;
  const sLng = start?.lng ?? 77.5946;
  const dLat = dest?.lat ?? 12.9352;
  const dLng = dest?.lng ?? 77.6245;

  const minLat = Math.min(sLat, dLat);
  const maxLat = Math.max(sLat, dLat);
  const minLng = Math.min(sLng, dLng);
  const maxLng = Math.max(sLng, dLng);

  const latSpan = Math.max(0.005, maxLat - minLat);
  const lngSpan = Math.max(0.005, maxLng - minLng);

  const lat = coord?.lat ?? sLat;
  const lng = coord?.lng ?? sLng;

  const normY = 1 - (lat - minLat) / latSpan; // higher lat = top row
  const normX = (lng - minLng) / lngSpan;

  const r = Math.min(rows - 1, Math.max(0, Math.round(normY * (rows - 2) + 0.5)));
  const c = Math.min(cols - 1, Math.max(0, Math.round(normX * (cols - 2) + 0.5)));
  return nodeId(r, c);
}
