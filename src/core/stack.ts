import type { RGBImage } from './types';
import { newImage } from './types';

export type StackMethod = 'mean' | 'sigma' | 'median';

export interface AlignedFrame {
  img: RGBImage;
  valid: Uint8Array;
  weight: number;
}

export type FrameProvider = (k: number) => Promise<AlignedFrame>;

export interface StackResult {
  img: RGBImage;
  /** Cantidad de cuadros que cubrieron cada píxel. */
  coverage: Uint16Array;
  /** Fracción de muestras rechazadas por sigma-clipping. */
  rejected: number;
}

/** Límite de memoria para la mediana (todas las muestras en RAM). */
export const MEDIAN_MAX_BYTES = 800 * 1024 * 1024;

/**
 * Apilado en streaming. `get(k)` puede llamarse dos veces por cuadro (sigma-clipping usa dos
 * pasadas) para no tener todos los cuadros en memoria a la vez.
 */
export async function stack(
  n: number,
  w: number,
  h: number,
  get: FrameProvider,
  method: StackMethod,
  kappa = 2,
  onProgress?: (p: number) => void,
): Promise<StackResult> {
  const N = w * h;
  if (method === 'median') {
    if (n * N * 3 * 4 > MEDIAN_MAX_BYTES) method = 'sigma';
    else return medianStack(n, w, h, get, onProgress);
  }
  const passes = method === 'sigma' ? 2 : 1;
  const ch = (img: RGBImage) => [img.r, img.g, img.b];
  // Pasada 1: media y varianza ponderadas (Welford/West).
  const mean = [new Float64Array(N), new Float64Array(N), new Float64Array(N)];
  const m2 = method === 'sigma' ? [new Float64Array(N), new Float64Array(N), new Float64Array(N)] : null;
  const wsum = new Float64Array(N);
  const coverage = new Uint16Array(N);
  for (let k = 0; k < n; k++) {
    const f = await get(k);
    const c = ch(f.img);
    for (let i = 0; i < N; i++) {
      if (!f.valid[i]) continue;
      coverage[i]++;
      const ws = wsum[i] + f.weight;
      for (let q = 0; q < 3; q++) {
        const v = c[q][i];
        const d = v - mean[q][i];
        const r = (d * f.weight) / ws;
        mean[q][i] += r;
        if (m2) m2[q][i] += f.weight * d * (v - mean[q][i]);
      }
      wsum[i] = ws;
    }
    onProgress?.((k + 1) / (n * passes));
  }
  const out = newImage(w, h);
  const oc = ch(out);
  let rejected = 0, total = 0;
  if (!m2) {
    for (let q = 0; q < 3; q++) for (let i = 0; i < N; i++) oc[q][i] = mean[q][i];
    return { img: out, coverage, rejected: 0 };
  }
  // Pasada 2: media ponderada descartando |v − μ| > κσ (por canal).
  const sd = m2.map((m, q) => {
    const s = new Float32Array(N);
    for (let i = 0; i < N; i++) s[i] = wsum[i] > 0 ? Math.sqrt(m[i] / wsum[i]) : 0;
    return s;
  });
  const acc = [new Float64Array(N), new Float64Array(N), new Float64Array(N)];
  const accw = [new Float64Array(N), new Float64Array(N), new Float64Array(N)];
  for (let k = 0; k < n; k++) {
    const f = await get(k);
    const c = ch(f.img);
    for (let i = 0; i < N; i++) {
      if (!f.valid[i]) continue;
      for (let q = 0; q < 3; q++) {
        const v = c[q][i];
        total++;
        // 1e-3 ≈ 1/4 de nivel de 8 bits: evita rechazar todo cuando σ ≈ 0
        if (Math.abs(v - mean[q][i]) <= kappa * sd[q][i] + 1e-3) {
          acc[q][i] += v * f.weight;
          accw[q][i] += f.weight;
        } else rejected++;
      }
    }
    onProgress?.((n + k + 1) / (n * passes));
  }
  for (let q = 0; q < 3; q++)
    for (let i = 0; i < N; i++) oc[q][i] = accw[q][i] > 0 ? acc[q][i] / accw[q][i] : mean[q][i];
  return { img: out, coverage, rejected: total ? rejected / total : 0 };
}

async function medianStack(n: number, w: number, h: number, get: FrameProvider, onProgress?: (p: number) => void) {
  const N = w * h;
  const frames: AlignedFrame[] = [];
  for (let k = 0; k < n; k++) {
    frames.push(await get(k));
    onProgress?.((k + 1) / (n + 1));
  }
  const out = newImage(w, h);
  const coverage = new Uint16Array(N);
  const buf = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < N; i++) {
    let m = 0;
    for (const f of frames) {
      if (!f.valid[i]) continue;
      buf[0][m] = f.img.r[i]; buf[1][m] = f.img.g[i]; buf[2][m] = f.img.b[i]; m++;
    }
    coverage[i] = m;
    if (!m) continue;
    const med = (a: Float32Array) => {
      const s = a.subarray(0, m).sort();
      return m % 2 ? s[m >> 1] : (s[(m >> 1) - 1] + s[m >> 1]) / 2;
    };
    out.r[i] = med(buf[0]); out.g[i] = med(buf[1]); out.b[i] = med(buf[2]);
  }
  onProgress?.(1);
  return { img: out, coverage, rejected: 0 };
}

/** Rectángulo más grande (aprox.) cubierto por todos los cuadros: recorta los bordes del apilado. */
export function fullCoverageRect(coverage: Uint16Array, w: number, h: number, need: number) {
  let x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1;
  const bad = (i: number) => coverage[i] < need;
  const rowBad = (y: number) => { let c = 0; for (let x = x0; x <= x1; x++) if (bad(y * w + x)) c++; return c; };
  const colBad = (x: number) => { let c = 0; for (let y = y0; y <= y1; y++) if (bad(y * w + x)) c++; return c; };
  while (x1 - x0 > 8 && y1 - y0 > 8) {
    const t = rowBad(y0), b = rowBad(y1), l = colBad(x0), r = colBad(x1);
    const m = Math.max(t / (x1 - x0 + 1), b / (x1 - x0 + 1), l / (y1 - y0 + 1), r / (y1 - y0 + 1));
    if (m === 0) break;
    if (m === t / (x1 - x0 + 1)) y0++;
    else if (m === b / (x1 - x0 + 1)) y1--;
    else if (m === l / (y1 - y0 + 1)) x0++;
    else x1--;
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
