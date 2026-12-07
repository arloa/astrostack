import type { RGBImage } from './types';
import { newImage } from './types';
import { applyT, type Transform } from './transform';

/**
 * Remuestreo bilineal: para cada píxel (x, y) de la salida se toma src en T(x, y).
 * Devuelve la imagen y una máscara de píxeles válidos (dentro del cuadro de origen).
 */
export function warp(src: RGBImage, T: Transform, outW: number, outH: number): { img: RGBImage; valid: Uint8Array } {
  const img = newImage(outW, outH);
  const valid = new Uint8Array(outW * outH);
  const { w, h, r, g, b } = src;
  const sim = T.kind === 'sim';
  for (let y = 0; y < outH; y++) {
    // para similitud, avance incremental por fila
    let sx = 0, sy = 0;
    if (sim) [sx, sy] = applyT(T, 0, y);
    for (let x = 0; x < outW; x++) {
      if (sim) {
        if (x > 0) { sx += T.a; sy += T.b; }
      } else [sx, sy] = applyT(T, x, y);
      if (sx < 0 || sy < 0 || sx > w - 1 || sy > h - 1) continue;
      const x0 = Math.min(Math.floor(sx), w - 2), y0 = Math.min(Math.floor(sy), h - 2);
      const fx = sx - x0, fy = sy - y0;
      const i = y0 * w + x0;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const o = y * outW + x;
      img.r[o] = r[i] * w00 + r[i + 1] * w10 + r[i + w] * w01 + r[i + w + 1] * w11;
      img.g[o] = g[i] * w00 + g[i + 1] * w10 + g[i + w] * w01 + g[i + w + 1] * w11;
      img.b[o] = b[i] * w00 + b[i + 1] * w10 + b[i + w] * w01 + b[i + w + 1] * w11;
      valid[o] = 1;
    }
  }
  return { img, valid };
}

/** Remuestrea un solo canal (usado por la corrección cromática). */
export function warpChannel(ch: Float32Array, w: number, h: number, T: Transform): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let [sx, sy] = applyT(T, x, y);
      sx = Math.min(Math.max(sx, 0), w - 1.001);
      sy = Math.min(Math.max(sy, 0), h - 1.001);
      const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0, i = y0 * w + x0;
      out[y * w + x] =
        ch[i] * (1 - fx) * (1 - fy) + ch[i + 1] * fx * (1 - fy) + ch[i + w] * (1 - fx) * fy + ch[i + w + 1] * fx * fy;
    }
  return out;
}
