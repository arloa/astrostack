import type { RGBImage } from './types';
import { newImage } from './types';

export function lum(img: RGBImage): Float32Array {
  const n = img.w * img.h;
  const out = new Float32Array(n);
  const { r, g, b } = img;
  for (let i = 0; i < n; i++) out[i] = 0.2126 * r[i] + 0.7152 * g[i] + 0.0722 * b[i];
  return out;
}

/** Desenfoque de caja separable (bordes replicados), O(n) independiente del radio. */
export function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r <= 0) return src.slice();
  const k = 2 * r + 1;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let s = 0;
    for (let i = -r; i <= r; i++) s += src[o + Math.min(Math.max(i, 0), w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = s / k;
      s += src[o + Math.min(x + r + 1, w - 1)] - src[o + Math.max(x - r, 0)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += tmp[Math.min(Math.max(i, 0), h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / k;
      s += tmp[Math.min(y + r + 1, h - 1) * w + x] - tmp[Math.max(y - r, 0) * w + x];
    }
  }
  return out;
}

/** Aproximación gaussiana: tres pasadas de caja. */
export function gaussBlur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.round(sigma * 0.85));
  return boxBlur(boxBlur(boxBlur(src, w, h, r), w, h, r), w, h, r);
}

/** Máximo en ventana cuadrada (separable). */
export function maxFilter(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      let m = -Infinity;
      const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
      for (let i = x0; i <= x1; i++) if (src[o + i] > m) m = src[o + i];
      tmp[o + x] = m;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = -Infinity;
      const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
      for (let i = y0; i <= y1; i++) if (tmp[i * w + x] > m) m = tmp[i * w + x];
      out[y * w + x] = m;
    }
  }
  return out;
}

function sample(arr: ArrayLike<number>, max = 250_000, mask?: Uint8Array): Float64Array {
  const n = arr.length;
  const step = Math.max(1, Math.floor(n / max));
  const out: number[] = [];
  for (let i = 0; i < n; i += step) if (!mask || mask[i]) out.push(arr[i]);
  const s = Float64Array.from(out);
  s.sort();
  return s;
}

/** Mediana y desviación robusta (MAD·1,4826), estimadas sobre una muestra. */
export function robustStats(arr: ArrayLike<number>, mask?: Uint8Array): { median: number; sigma: number } {
  const s = sample(arr, 250_000, mask);
  if (s.length === 0) return { median: 0, sigma: 0 };
  const median = s[s.length >> 1];
  const dev = s.map((v) => Math.abs(v - median));
  dev.sort();
  return { median, sigma: dev[dev.length >> 1] * 1.4826 };
}

export function percentile(arr: ArrayLike<number>, p: number, mask?: Uint8Array): number {
  const s = sample(arr, 400_000, mask);
  if (s.length === 0) return 0;
  return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))];
}

export function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function cropImage(img: RGBImage, x0: number, y0: number, w: number, h: number): RGBImage {
  const out = newImage(w, h);
  for (let y = 0; y < h; y++) {
    const so = (y + y0) * img.w + x0, d = y * w;
    out.r.set(img.r.subarray(so, so + w), d);
    out.g.set(img.g.subarray(so, so + w), d);
    out.b.set(img.b.subarray(so, so + w), d);
  }
  return out;
}

/** Reducción por promedio de área (para vistas previas). */
export function downscale(img: RGBImage, maxSide: number): RGBImage {
  const f = Math.max(img.w, img.h) / maxSide;
  if (f <= 1) return img;
  const w = Math.max(1, Math.round(img.w / f)), h = Math.max(1, Math.round(img.h / f));
  const out = newImage(w, h);
  const cnt = new Float32Array(w * h);
  for (let y = 0; y < img.h; y++) {
    const oy = Math.min(h - 1, Math.floor((y * h) / img.h)) * w;
    for (let x = 0; x < img.w; x++) {
      const o = oy + Math.min(w - 1, Math.floor((x * w) / img.w)), i = y * img.w + x;
      out.r[o] += img.r[i]; out.g[o] += img.g[i]; out.b[o] += img.b[i]; cnt[o]++;
    }
  }
  for (let i = 0; i < w * h; i++) {
    const c = cnt[i] || 1;
    out.r[i] /= c; out.g[i] /= c; out.b[i] /= c;
  }
  return out;
}

/** Convierte RGBA de 8 bits (ImageData) a RGBImage planar en 0..1. */
export function fromRGBA(data: ArrayLike<number>, w: number, h: number, channels = 4): RGBImage {
  const img = newImage(w, h);
  const n = w * h;
  for (let i = 0, j = 0; i < n; i++, j += channels) {
    img.r[i] = data[j] / 255;
    img.g[i] = data[j + 1] / 255;
    img.b[i] = data[j + 2] / 255;
  }
  return img;
}
