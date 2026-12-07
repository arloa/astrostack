import type { FrameInfo, Mode, RGBImage } from './types';
import { detectStars } from './stars';
import { boxBlur, lum, median, percentile, robustStats } from './util';

/** Centroide y área del objeto brillante principal (planeta, Luna o núcleo brillante). */
export function brightObject(L: Float32Array, w: number, h: number) {
  const sm = boxBlur(L, w, h, 2);
  const { median: bg } = robustStats(sm);
  let mx = -Infinity;
  for (let i = 0; i < sm.length; i++) if (sm[i] > mx) mx = sm[i];
  const thr = bg + 0.25 * (mx - bg);
  let sw = 0, sx = 0, sy = 0, area = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = sm[y * w + x] - thr;
      if (v > 0) { sw += v; sx += v * x; sy += v * y; area++; }
    }
  if (sw === 0) return { cx: w / 2, cy: h / 2, area: 0 };
  return { cx: sx / sw, cy: sy / sw, area };
}

/** Píxeles por encima del 50 % del brillo máximo robusto (p99,99), sobre fondo restado. */
export function diskArea(L: Float32Array, w: number, h: number): number {
  const sm = boxBlur(L, w, h, 1);
  const { median: bg } = robustStats(sm);
  const top = percentile(sm, 99.99);
  const thr = bg + 0.5 * (top - bg);
  let n = 0;
  for (let i = 0; i < sm.length; i++) if (sm[i] > thr) n++;
  return n;
}

/** Recorta una ventana n×n centrada en (cx, cy) con bordes replicados. */
export function window(L: Float32Array, w: number, h: number, cx: number, cy: number, n: number): Float32Array {
  const out = new Float32Array(n * n);
  const x0 = Math.round(cx) - n / 2, y0 = Math.round(cy) - n / 2;
  for (let y = 0; y < n; y++) {
    const sy = Math.min(h - 1, Math.max(0, y0 + y));
    for (let x = 0; x < n; x++) out[y * n + x] = L[sy * w + Math.min(w - 1, Math.max(0, x0 + x))];
  }
  return out;
}

/** Nitidez normalizada: varianza del Laplaciano (alto-pasa) / brillo medio². */
export function sharpness(win: Float32Array, n: number): number {
  const bl = boxBlur(win, n, n, 1);
  let m = 0, s = 0, s2 = 0;
  for (let i = 0; i < win.length; i++) {
    m += win[i];
    const d = win[i] - bl[i];
    s += d; s2 += d * d;
  }
  m /= win.length;
  const mean = s / win.length;
  const v = s2 / win.length - mean * mean;
  return m > 0 ? (v / (m * m)) * 1000 : 0;
}

export function analyzeFrame(img: RGBImage, index: number, name: string): FrameInfo {
  const { w, h } = img;
  const L = lum(img);
  const stars = detectStars(L, w, h);
  const top = stars.slice(0, 15);
  const { cx, cy, area } = brightObject(L, w, h);
  const winN = Math.min(512, 2 ** Math.floor(Math.log2(Math.min(w, h))));
  const sharp = sharpness(window(L, w, h, cx, cy, winN), winN);
  // Planetario si hay un disco extenso CERCA DEL MÁXIMO de brillo (≥ 0,3 % del cuadro por encima del 50 %
  // del percentil 99,99) o muy pocas estrellas. Una nebulosa brillante (M42) es mucho más tenue que los
  // núcleos estelares y no cumple la condición, aunque ocupe mucha superficie.
  const modeGuess: Mode = diskArea(L, w, h) > 0.003 * w * h || stars.length < 15 ? 'planetary' : 'deep';
  return {
    index,
    name,
    w,
    h,
    stars,
    nStars: stars.length,
    fwhm: top.length ? median(top.map((s) => s.fwhm)) : 0,
    elong: top.length ? median(top.map((s) => s.elong)) : 0,
    sharpness: sharp,
    centroid: [cx, cy],
    brightArea: area,
    modeGuess,
  };
}

export function decideMode(infos: Pick<FrameInfo, 'modeGuess'>[]): Mode {
  const deep = infos.filter((i) => i.modeGuess === 'deep').length;
  return deep * 2 >= infos.length ? 'deep' : 'planetary';
}

/**
 * Puntuación de calidad (mayor = mejor).
 * Cielo profundo: estrellas / (FWHM × elongación) — validado con las fotos de M42: la varianza del
 * Laplaciano NO detectaba el cuadro movido. Planetario: nitidez del Laplaciano.
 */
export function qualityScore(info: Omit<FrameInfo, 'stars'>, mode: Mode): number {
  if (mode === 'deep') return info.fwhm > 0 ? info.nStars / (info.fwhm * Math.max(1, info.elong)) : 0;
  return info.sharpness;
}
