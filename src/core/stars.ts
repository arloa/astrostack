import type { Star } from './types';
import { boxBlur, maxFilter, robustStats } from './util';

export interface StarOptions {
  /** Umbral en sigmas sobre el residuo (imagen − fondo). */
  k?: number;
  /** Radio del máximo local. */
  r?: number;
  /** Radio del filtro de fondo (resta nebulosidad y gradientes). */
  bgRadius?: number;
  maxStars?: number;
}

/**
 * Detección de estrellas: resta de fondo suavizado → máximos locales sobre k·σ →
 * centroide y momentos de 2.º orden (FWHM, elongación, ángulo).
 */
export function detectStars(L: Float32Array, w: number, h: number, opts: StarOptions = {}): Star[] {
  const k = opts.k ?? 8;
  const r = opts.r ?? 4;
  const bgR = opts.bgRadius ?? 25;
  const maxStars = opts.maxStars ?? 400;
  const bg = boxBlur(L, w, h, bgR);
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = L[i] - bg[i];
  const sigma = Math.max(robustStats(d).sigma, 1e-4);
  const sm = boxBlur(d, w, h, 1);
  const mx = maxFilter(sm, w, h, r);
  const thr = k * sigma;
  const R = 6;
  const cands: Star[] = [];
  for (let y = R; y < h - R; y++) {
    for (let x = R; x < w - R; x++) {
      const i = y * w + x;
      const v = sm[i];
      if (v <= thr || v !== mx[i]) continue;
      let f = 0, sx = 0, sy = 0;
      for (let dy = -R; dy <= R; dy++)
        for (let dx = -R; dx <= R; dx++) {
          const p = d[i + dy * w + dx];
          if (p > 0) { f += p; sx += p * dx; sy += p * dy; }
        }
      if (f <= 0) continue;
      const cx = sx / f, cy = sy / f;
      let mxx = 0, myy = 0, mxy = 0;
      for (let dy = -R; dy <= R; dy++)
        for (let dx = -R; dx <= R; dx++) {
          const p = d[i + dy * w + dx];
          if (p > 0) {
            const ex = dx - cx, ey = dy - cy;
            mxx += p * ex * ex; myy += p * ey * ey; mxy += p * ex * ey;
          }
        }
      mxx /= f; myy /= f; mxy /= f;
      const tr = mxx + myy, det = mxx * myy - mxy * mxy;
      const disc = Math.sqrt(Math.max((tr * tr) / 4 - det, 0));
      const l1 = tr / 2 + disc, l2 = Math.max(tr / 2 - disc, 1e-6);
      cands.push({
        x: x + cx,
        y: y + cy,
        flux: f,
        fwhm: 2.355 * Math.sqrt((l1 + l2) / 2),
        elong: Math.sqrt(l1 / l2),
        angle: (0.5 * Math.atan2(2 * mxy, mxx - myy) * 180) / Math.PI,
      });
      if (cands.length > 20000) break;
    }
  }
  cands.sort((a, b) => b.flux - a.flux);
  // eliminar duplicados (mesetas saturadas → varios máximos)
  const out: Star[] = [];
  const minD2 = (r + 1) * (r + 1);
  for (const s of cands) {
    if (out.some((o) => (o.x - s.x) ** 2 + (o.y - s.y) ** 2 < minD2)) continue;
    out.push(s);
    if (out.length >= maxStars) break;
  }
  return out;
}
