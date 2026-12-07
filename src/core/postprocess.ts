import type { RGBImage } from './types';
import { newImage } from './types';
import { gaussBlur, lum, percentile, robustStats } from './util';

export interface PostParams {
  /** Restar el fondo de cada canal (también neutraliza el color del cielo). */
  neutralizeBg: boolean;
  /** Ajuste fino del punto negro (fracción del rango, puede ser negativo). */
  black: number;
  /** Multiplicador del punto blanco (1 = automático, p99,95). */
  white: number;
  /** Intensidad del estiramiento asinh (0 = lineal). */
  stretch: number;
  saturation: number;
  /** Máscara de enfoque: cantidad y radio (px). */
  sharpen: number;
  sharpenRadius: number;
  gains: [number, number, number];
}

export const defaultParams = (): PostParams => ({
  neutralizeBg: true,
  black: 0,
  white: 1,
  stretch: 20,
  saturation: 1.3,
  sharpen: 0,
  sharpenRadius: 1.5,
  gains: [1, 1, 1],
});

export interface Levels {
  bg: [number, number, number];
  white: number;
  /** Estiramiento asinh sugerido: lleva el nivel de ruido del fondo (3σ) a ~12 % de brillo. */
  stretch: number;
}

export function autoLevels(img: RGBImage): Levels {
  const bg = [img.r, img.g, img.b].map((c) => robustStats(c).median) as [number, number, number];
  const L = lum(img);
  const { sigma } = robustStats(L);
  const m = Math.min(...bg);
  const white = Math.max(percentile(L, 99.95) - m, 1e-4);
  // Datos lineales (RAW) necesitan mucho más estiramiento que un JPG (que ya trae curva gamma).
  const x0 = Math.max((3 * sigma) / white, 1e-6);
  const target = 0.12;
  let lo = 0.5, hi = 5000;
  for (let i = 0; i < 50; i++) {
    const s = Math.sqrt(lo * hi);
    if (Math.asinh(s * x0) / Math.asinh(s) < target) lo = s; else hi = s;
  }
  return { bg, white, stretch: Math.min(5000, Math.max(1, Math.sqrt(lo * hi))) };
}

/** Exportación lineal (sin estiramiento ni ajustes de color), para seguir procesando en Siril/PixInsight. */
export function linearParams(): PostParams {
  return { neutralizeBg: false, black: 0, white: 1, stretch: 0, saturation: 1, sharpen: 0, sharpenRadius: 1, gains: [1, 1, 1] };
}

/** Niveles para la exportación lineal: solo normaliza a 0..1 sin restar fondo. */
export function linearLevels(): Levels {
  return { bg: [0, 0, 0], white: 1, stretch: 0 };
}

/** Aplica niveles, estiramiento, saturación y enfoque. Salida en 0..1. */
export function postprocess(img: RGBImage, p: PostParams, lv: Levels): RGBImage {
  const { w, h } = img;
  const N = w * h;
  const out = newImage(w, h);
  const src = [img.r, img.g, img.b], dst = [out.r, out.g, out.b];
  const minBg = Math.min(...lv.bg);
  const white = lv.white * p.white;
  const s = p.stretch;
  const f = s > 0 ? (x: number) => Math.asinh(s * x) / Math.asinh(s) : (x: number) => x;
  for (let q = 0; q < 3; q++) {
    const bg = p.neutralizeBg ? lv.bg[q] : minBg;
    const g = p.gains[q];
    const sc = src[q], dc = dst[q];
    for (let i = 0; i < N; i++) {
      let v = ((sc[i] - bg) * g) / white;
      v = (v - p.black) / (1 - p.black);
      dc[i] = f(Math.min(Math.max(v, 0), 1));
    }
  }
  if (p.saturation !== 1) {
    for (let i = 0; i < N; i++) {
      const l = 0.2126 * out.r[i] + 0.7152 * out.g[i] + 0.0722 * out.b[i];
      out.r[i] = l + (out.r[i] - l) * p.saturation;
      out.g[i] = l + (out.g[i] - l) * p.saturation;
      out.b[i] = l + (out.b[i] - l) * p.saturation;
    }
  }
  if (p.sharpen > 0) {
    for (const c of dst) {
      const bl = gaussBlur(c, w, h, p.sharpenRadius);
      for (let i = 0; i < N; i++) c[i] = c[i] + p.sharpen * (c[i] - bl[i]);
    }
  }
  for (const c of dst) for (let i = 0; i < N; i++) c[i] = Math.min(Math.max(c[i], 0), 1);
  return out;
}

export function toRGBA8(img: RGBImage): Uint8ClampedArray {
  const N = img.w * img.h;
  const out = new Uint8ClampedArray(N * 4);
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    out[j] = img.r[i] * 255 + 0.5;
    out[j + 1] = img.g[i] * 255 + 0.5;
    out[j + 2] = img.b[i] * 255 + 0.5;
    out[j + 3] = 255;
  }
  return out;
}

export function toRGB16(img: RGBImage): Uint16Array {
  const N = img.w * img.h;
  const out = new Uint16Array(N * 3);
  for (let i = 0, j = 0; i < N; i++, j += 3) {
    out[j] = Math.round(img.r[i] * 65535);
    out[j + 1] = Math.round(img.g[i] * 65535);
    out[j + 2] = Math.round(img.b[i] * 65535);
  }
  return out;
}
