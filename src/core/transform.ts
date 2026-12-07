/** Similitud: x' = a·x − b·y + tx ; y' = b·x + a·y + ty (rotación + escala + desplazamiento). */
export interface Similarity {
  kind: 'sim';
  a: number;
  b: number;
  tx: number;
  ty: number;
}

/** Polinomio de 2.º orden por eje, en coordenadas normalizadas ((x−ox)/s, (y−oy)/s). */
export interface Poly2 {
  kind: 'poly2';
  cx: number[];
  cy: number[];
  ox: number;
  oy: number;
  s: number;
}

export type Transform = Similarity | Poly2;
export type Pt = [number, number];

export const identity = (): Similarity => ({ kind: 'sim', a: 1, b: 0, tx: 0, ty: 0 });

export function applyT(T: Transform, x: number, y: number): Pt {
  if (T.kind === 'sim') return [T.a * x - T.b * y + T.tx, T.b * x + T.a * y + T.ty];
  const u = (x - T.ox) / T.s, v = (y - T.oy) / T.s;
  const f = [1, u, v, u * u, u * v, v * v];
  let px = 0, py = 0;
  for (let i = 0; i < 6; i++) { px += T.cx[i] * f[i]; py += T.cy[i] * f[i]; }
  return [px, py];
}

export function simParams(T: Similarity) {
  return {
    dx: T.tx,
    dy: T.ty,
    rotDeg: (Math.atan2(T.b, T.a) * 180) / Math.PI,
    scale: Math.hypot(T.a, T.b),
  };
}

/** Similitud por mínimos cuadrados (forma cerrada) que lleva P → Q. */
export function fitSimilarity(P: Pt[], Q: Pt[]): Similarity {
  const n = P.length;
  let pcx = 0, pcy = 0, qcx = 0, qcy = 0;
  for (let i = 0; i < n; i++) { pcx += P[i][0]; pcy += P[i][1]; qcx += Q[i][0]; qcy += Q[i][1]; }
  pcx /= n; pcy /= n; qcx /= n; qcy /= n;
  let num1 = 0, num2 = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const px = P[i][0] - pcx, py = P[i][1] - pcy, qx = Q[i][0] - qcx, qy = Q[i][1] - qcy;
    num1 += px * qx + py * qy;
    num2 += px * qy - py * qx;
    den += px * px + py * py;
  }
  const a = den > 0 ? num1 / den : 1, b = den > 0 ? num2 / den : 0;
  return { kind: 'sim', a, b, tx: qcx - (a * pcx - b * pcy), ty: qcy - (b * pcx + a * pcy) };
}

function solve(A: number[][], B: number[]): number[] {
  const n = B.length;
  const M = A.map((row, i) => [...row, B[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const piv = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / piv;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-12));
}

/** Polinomio de 2.º orden P → Q (corrige distorsión del ocular/lente). Requiere ≥ 6 puntos (recomendado ≥ 30). */
export function fitPoly2(P: Pt[], Q: Pt[]): Poly2 {
  let ox = 0, oy = 0;
  for (const p of P) { ox += p[0]; oy += p[1]; }
  ox /= P.length; oy /= P.length;
  let s = 0;
  for (const p of P) s = Math.max(s, Math.abs(p[0] - ox), Math.abs(p[1] - oy));
  s = s || 1;
  const AtA = Array.from({ length: 6 }, () => new Array(6).fill(0));
  const Atx = new Array(6).fill(0), Aty = new Array(6).fill(0);
  for (let i = 0; i < P.length; i++) {
    const u = (P[i][0] - ox) / s, v = (P[i][1] - oy) / s;
    const f = [1, u, v, u * u, u * v, v * v];
    for (let r = 0; r < 6; r++) {
      Atx[r] += f[r] * Q[i][0];
      Aty[r] += f[r] * Q[i][1];
      for (let c = 0; c < 6; c++) AtA[r][c] += f[r] * f[c];
    }
  }
  return { kind: 'poly2', cx: solve(AtA, Atx), cy: solve(AtA, Aty), ox, oy, s };
}

export function rms(T: Transform, P: Pt[], Q: Pt[]): number {
  if (P.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < P.length; i++) {
    const [x, y] = applyT(T, P[i][0], P[i][1]);
    s += (x - Q[i][0]) ** 2 + (y - Q[i][1]) ** 2;
  }
  return Math.sqrt(s / P.length);
}
