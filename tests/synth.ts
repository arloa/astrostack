import type { RGBImage } from '../src/core/types';
import { newImage } from '../src/core/types';

/** PRNG determinista (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => {
    const u = Math.max(next(), 1e-12), v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { next, gauss };
}

export interface Sim { s: number; rotDeg: number; tx: number; ty: number }

/** Coordenadas del cielo → coordenadas del cuadro. */
export const simApply = (S: Sim, x: number, y: number): [number, number] => {
  const t = (S.rotDeg * Math.PI) / 180, a = S.s * Math.cos(t), b = S.s * Math.sin(t);
  return [a * x - b * y + S.tx, b * x + a * y + S.ty];
};

export function starCatalog(n: number, w: number, h: number, seed = 1) {
  const r = rng(seed);
  return Array.from({ length: n }, () => ({
    x: r.next() * w,
    y: r.next() * h,
    flux: 0.05 + 0.9 * r.next() ** 3,
  }));
}

export interface DeepOpts {
  w: number;
  h: number;
  S: Sim;
  fwhm: number;
  noise: number;
  bg?: number;
  seed: number;
  /** Línea brillante (satélite/avión) de (x0,y0) a (x1,y1) en coords del cuadro. */
  satellite?: [number, number, number, number];
}

export function renderDeep(cat: ReturnType<typeof starCatalog>, o: DeepOpts): RGBImage {
  const img = newImage(o.w, o.h);
  const bg = o.bg ?? 0.05;
  img.r.fill(bg); img.g.fill(bg); img.b.fill(bg);
  const sig = o.fwhm / 2.355, R = Math.ceil(sig * 4);
  for (const s of cat) {
    const [x, y] = simApply(o.S, s.x, s.y);
    if (x < -R || y < -R || x > o.w + R || y > o.h + R) continue;
    for (let yy = Math.floor(y - R); yy <= y + R; yy++)
      for (let xx = Math.floor(x - R); xx <= x + R; xx++) {
        if (xx < 0 || yy < 0 || xx >= o.w || yy >= o.h) continue;
        const v = s.flux * Math.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * sig * sig));
        const i = yy * o.w + xx;
        img.r[i] += v; img.g[i] += v; img.b[i] += v * 0.9;
      }
  }
  if (o.satellite) {
    const [x0, y0, x1, y1] = o.satellite;
    const L = Math.hypot(x1 - x0, y1 - y0);
    for (let t = 0; t <= L; t += 0.5) {
      const x = Math.round(x0 + ((x1 - x0) * t) / L), y = Math.round(y0 + ((y1 - y0) * t) / L);
      if (x < 0 || y < 0 || x >= o.w || y >= o.h) continue;
      const i = y * o.w + x;
      img.r[i] = img.g[i] = img.b[i] = 0.8;
    }
  }
  const r = rng(o.seed);
  for (const c of [img.r, img.g, img.b])
    for (let i = 0; i < c.length; i++) c[i] = Math.min(1, Math.max(0, c[i] + o.noise * r.gauss()));
  return img;
}

/** Disco planetario con bandas, desplazado (dx, dy) y con ruido. */
export function renderPlanet(w: number, h: number, cx: number, cy: number, radius: number, noise: number, seed: number, blur = 0): RGBImage {
  const img = newImage(w, h);
  const r = rng(seed);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = x - cx, dy = y - cy;
      const rr = Math.hypot(dx, dy);
      // borde suavizado + bandas + "mancha"
      const edge = 1 / (1 + Math.exp((rr - radius) / (0.7 + blur)));
      const bands = 0.75 + 0.2 * Math.sin((dy / radius) * 9) + 0.1 * Math.sin((dy / radius) * 23 + dx / radius);
      const spot = 0.25 * Math.exp(-((dx - radius * 0.3) ** 2 + (dy - radius * 0.35) ** 2) / (2 * (radius * 0.08) ** 2));
      const v = edge * (bands - spot) * 0.8;
      const i = y * w + x;
      img.r[i] = v + noise * r.gauss();
      img.g[i] = v * 0.85 + noise * r.gauss();
      img.b[i] = v * 0.7 + noise * r.gauss();
    }
  return img;
}

export const memorySource = (frames: RGBImage[]) => ({ count: frames.length, load: async (i: number) => frames[i] });
