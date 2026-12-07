import type { Star } from './types';
import { applyT, fitSimilarity, rms, type Pt, type Similarity } from './transform';

export interface MatchResult {
  /** Transformación tgt → ref. */
  T: Similarity;
  /** Pares [índice ref, índice tgt]. */
  pairs: [number, number][];
  rms: number;
}

export interface MatchOptions {
  top?: number;
  tol?: number;
  scaleTol?: number;
  minPairDist?: number;
}

class Grid {
  private cells = new Map<number, number[]>();
  constructor(private pts: Pt[], private cell: number) {
    pts.forEach((p, i) => {
      const key = this.key(Math.floor(p[0] / cell), Math.floor(p[1] / cell));
      const c = this.cells.get(key);
      if (c) c.push(i); else this.cells.set(key, [i]);
    });
  }
  private key(cx: number, cy: number) { return cx * 100003 + cy; }
  /** Vecino más cercano dentro de `tol` (o −1). */
  nearest(x: number, y: number, tol: number): [number, number] {
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    let best = -1, bd = tol * tol;
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cy - 1; j <= cy + 1; j++) {
        const c = this.cells.get(this.key(i, j));
        if (!c) continue;
        for (const k of c) {
          const d = (this.pts[k][0] - x) ** 2 + (this.pts[k][1] - y) ** 2;
          if (d < bd) { bd = d; best = k; }
        }
      }
    return [best, Math.sqrt(bd)];
  }
}

function inliers(T: Similarity, tgt: Pt[], grid: Grid, tol: number, limit = Infinity) {
  const pairs: [number, number][] = [];
  const used = new Set<number>();
  const n = Math.min(limit, tgt.length);
  for (let i = 0; i < n; i++) {
    const [x, y] = applyT(T, tgt[i][0], tgt[i][1]);
    const [k] = grid.nearest(x, y, tol);
    if (k >= 0 && !used.has(k)) { used.add(k); pairs.push([k, i]); }
  }
  return pairs;
}

/**
 * Emparejamiento de estrellas tgt → ref robusto a desplazamientos grandes, rotación y
 * pequeños cambios de escala: hipótesis a partir de pares de estrellas con distancias
 * compatibles (RANSAC) + refinamiento por mínimos cuadrados.
 */
export function matchStars(ref: Star[], tgt: Star[], opts: MatchOptions = {}): MatchResult | null {
  const top = opts.top ?? 25;
  const tol = opts.tol ?? 3;
  const scaleTol = opts.scaleTol ?? 0.03;
  const minPairDist = opts.minPairDist ?? 30;
  const R: Pt[] = ref.map((s) => [s.x, s.y]);
  const T: Pt[] = tgt.map((s) => [s.x, s.y]);
  if (R.length < 3 || T.length < 3) return null;
  const grid = new Grid(R, Math.max(tol, 4));
  const nr = Math.min(top, R.length), nt = Math.min(top, T.length);

  const refPairs: { d: number; k: number; l: number }[] = [];
  for (let k = 0; k < nr; k++)
    for (let l = k + 1; l < nr; l++) refPairs.push({ d: Math.hypot(R[k][0] - R[l][0], R[k][1] - R[l][1]), k, l });
  refPairs.sort((p, q) => p.d - q.d);
  const lower = (v: number) => {
    let lo = 0, hi = refPairs.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (refPairs[m].d < v) lo = m + 1; else hi = m; }
    return lo;
  };

  const countLimit = Math.min(T.length, 80);
  const target = Math.min(countLimit, R.length);
  let best: { n: number; T: Similarity | null } = { n: 0, T: null };
  outer: for (let i = 0; i < nt; i++)
    for (let j = i + 1; j < nt; j++) {
      const dt = Math.hypot(T[i][0] - T[j][0], T[i][1] - T[j][1]);
      if (dt < minPairDist) continue;
      for (let p = lower(dt * (1 - scaleTol)); p < refPairs.length && refPairs[p].d <= dt * (1 + scaleTol); p++) {
        const { k, l } = refPairs[p];
        for (const [a, b] of [[k, l], [l, k]]) {
          const H = fitSimilarity([T[i], T[j]], [R[a], R[b]]);
          const n = inliers(H, T, grid, tol, countLimit).length;
          if (n > best.n) {
            best = { n, T: H };
            if (n >= 0.8 * target) break outer;
          }
        }
      }
    }
  if (!best.T || best.n < 5) return null;

  let H = best.T;
  let pairs: [number, number][] = [];
  for (let it = 0; it < 4; it++) {
    pairs = inliers(H, T, grid, tol);
    if (pairs.length < 3) return null;
    H = fitSimilarity(pairs.map((p) => T[p[1]]), pairs.map((p) => R[p[0]]));
  }
  pairs = inliers(H, T, grid, tol);
  return { T: H, pairs, rms: rms(H, pairs.map((p) => T[p[1]]), pairs.map((p) => R[p[0]])) };
}
