import type { FrameInfo, Mode, RGBImage } from './types';
import { brightObject, decideMode, qualityScore, window } from './analyze';
import { correctChromatic } from './chroma';
import { phaseCorrelate, nextPow2, prevPow2 } from './fft';
import { matchStars } from './match';
import { stack, fullCoverageRect, type StackMethod } from './stack';
import { applyT, fitPoly2, fitSimilarity, identity, rms, simParams, type Pt, type Similarity, type Transform } from './transform';
import { cropImage, lum } from './util';
import { warp } from './warp';

export interface FrameSource {
  count: number;
  load(i: number): Promise<RGBImage>;
}

export interface RunOptions {
  mode: 'auto' | Mode;
  /** Porcentaje (1..100) de los mejores cuadros a usar. */
  selectPct: number;
  /** Índices excluidos a mano. */
  excluded: number[];
  method: 'auto' | StackMethod;
  kappa: number;
  weightByQuality: boolean;
  /** Corrección de distorsión (polinomio de 2.º orden) cuando hay ≥ 30 estrellas emparejadas. */
  distortion: boolean;
  chroma: boolean;
  cropToCommon: boolean;
}

export const defaultRunOptions = (): RunOptions => ({
  mode: 'auto',
  selectPct: 100,
  excluded: [],
  method: 'auto',
  kappa: 2,
  weightByQuality: true,
  distortion: true,
  chroma: true,
  cropToCommon: true,
});

export interface FrameAlignment {
  index: number;
  name: string;
  quality: number;
  used: boolean;
  reason?: string;
  weight?: number;
  dx?: number;
  dy?: number;
  rotDeg?: number;
  scale?: number;
  pairs?: number;
  rmsPx?: number;
  model?: 'sim' | 'poly2' | 'traslación';
}

export interface RunResult {
  img: RGBImage;
  /** Cuadro de referencia recortado igual que el apilado (para comparar antes/después). */
  ref: RGBImage;
  mode: Mode;
  method: StackMethod;
  refIndex: number;
  frames: FrameAlignment[];
  crop: { x: number; y: number; w: number; h: number };
  rejectedPct: number;
  chroma: unknown;
  ms: number;
}

export type Progress = (stage: string, p: number) => void;

export async function runStack(src: FrameSource, infos: FrameInfo[], opts: RunOptions, onProgress: Progress = () => {}): Promise<RunResult> {
  const t0 = Date.now();
  const excluded = new Set(opts.excluded);
  const cands = infos.filter((f) => !excluded.has(f.index));
  if (cands.length === 0) throw new Error('No hay cuadros seleccionados.');
  const mode = opts.mode === 'auto' ? decideMode(cands) : opts.mode;
  const scored = cands
    .map((f) => ({ f, q: qualityScore(f, mode) }))
    .sort((a, b) => b.q - a.q);
  const nSel = Math.max(1, Math.ceil((scored.length * opts.selectPct) / 100));
  const selected = scored.slice(0, nSel);
  const ref = selected[0].f;
  const qmax = selected[0].q || 1;

  const frames: FrameAlignment[] = infos.map((f) => ({
    index: f.index,
    name: f.name,
    quality: qualityScore(f, mode),
    used: false,
    reason: excluded.has(f.index) ? 'excluido a mano' : 'fuera del % seleccionado',
  }));
  const byIndex = (i: number) => frames.find((fr) => fr.index === i)!;

  // ---- Alineación ----
  const transforms = new Map<number, Transform>();
  let outW = ref.w, outH = ref.h;
  if (mode === 'deep') {
    const tol = Math.max(3, 1.5 * ref.fwhm);
    selected.forEach(({ f }, k) => {
      onProgress('Alineando estrellas', k / selected.length);
      const fr = byIndex(f.index);
      if (f.index === ref.index) {
        transforms.set(f.index, identity());
        Object.assign(fr, { dx: 0, dy: 0, rotDeg: 0, scale: 1, pairs: f.nStars, rmsPx: 0, model: 'sim' });
        return;
      }
      const m = matchStars(ref.stars, f.stars, { tol });
      if (!m || m.pairs.length < 6) {
        fr.reason = 'no se pudieron emparejar estrellas';
        return;
      }
      let P: Pt[] = m.pairs.map(([r]) => [ref.stars[r].x, ref.stars[r].y]);
      let Q: Pt[] = m.pairs.map(([, t]) => [f.stars[t].x, f.stars[t].y]);
      const usePoly = opts.distortion && P.length >= 30;
      const fit = (P: Pt[], Q: Pt[]): Transform => (usePoly ? fitPoly2(P, Q) : fitSimilarity(P, Q));
      let T = fit(P, Q); // ref → cuadro (lo que necesita el remuestreo)
      // Rechazo de pares atípicos (estrellas movidas/deformadas): residuo > 2,5·RMS.
      for (let it = 0; it < 3; it++) {
        const lim = Math.max(2.5 * rms(T, P, Q), 1);
        const keep = P.map((p, i) => {
          const [x, y] = applyT(T, p[0], p[1]);
          return Math.hypot(x - Q[i][0], y - Q[i][1]) <= lim;
        });
        if (keep.every(Boolean) || keep.filter(Boolean).length < 8) break;
        P = P.filter((_, i) => keep[i]);
        Q = Q.filter((_, i) => keep[i]);
        T = fit(P, Q);
      }
      const sim = fitSimilarity(P, Q);
      transforms.set(f.index, T);
      const sp = simParams(sim);
      Object.assign(fr, {
        dx: sp.dx, dy: sp.dy, rotDeg: sp.rotDeg, scale: sp.scale,
        pairs: P.length, rmsPx: rms(T, P, Q), model: usePoly ? 'poly2' : 'sim',
      });
    });
  } else {
    // Planetario / Luna: recentrado por centroide + correlación de fase subpíxel.
    const refImg = await src.load(ref.index);
    const Lr = lum(refImg);
    const { cx, cy, area } = brightObject(Lr, ref.w, ref.h);
    const d = Math.max(16, 2 * Math.sqrt(area / Math.PI));
    outW = Math.min(ref.w, Math.max(256, Math.round(d * 2.5)));
    outH = Math.min(ref.h, Math.max(256, Math.round(d * 2.5)));
    const ox = Math.round(Math.min(Math.max(cx - outW / 2, 0), ref.w - outW));
    const oy = Math.round(Math.min(Math.max(cy - outH / 2, 0), ref.h - outH));
    const n = Math.min(512, prevPow2(Math.min(ref.w, ref.h)), Math.max(128, nextPow2(d * 1.5)));
    const rcx = Math.round(cx), rcy = Math.round(cy);
    const a = window(Lr, ref.w, ref.h, rcx, rcy, n);
    for (let k = 0; k < selected.length; k++) {
      const f = selected[k].f;
      onProgress('Alineando (correlación de fase)', k / selected.length);
      const fr = byIndex(f.index);
      let icx = rcx, icy = rcy, dd = { dx: 0, dy: 0 };
      if (f.index !== ref.index) {
        const img = await src.load(f.index);
        const L = lum(img);
        const c = brightObject(L, img.w, img.h);
        icx = Math.round(c.cx); icy = Math.round(c.cy);
        dd = phaseCorrelate(a, window(L, img.w, img.h, icx, icy, n), n);
      }
      const T: Similarity = { kind: 'sim', a: 1, b: 0, tx: ox - rcx + icx + dd.dx, ty: oy - rcy + icy + dd.dy };
      transforms.set(f.index, T);
      Object.assign(fr, { dx: icx - rcx + dd.dx, dy: icy - rcy + dd.dy, rotDeg: 0, scale: 1, model: 'traslación' });
    }
  }

  const used = selected.filter(({ f }) => transforms.has(f.index));
  for (const { f, q } of used) {
    const fr = byIndex(f.index);
    fr.used = true;
    fr.reason = undefined;
    fr.weight = opts.weightByQuality ? Math.max(0.05, q / qmax) : 1;
  }

  // ---- Apilado ----
  const method: StackMethod = opts.method === 'auto' ? (used.length >= 5 ? 'sigma' : 'mean') : opts.method;
  const get = async (k: number) => {
    const { f } = used[k];
    const img = await src.load(f.index);
    const { img: wimg, valid } = warp(img, transforms.get(f.index)!, outW, outH);
    return { img: wimg, valid, weight: byIndex(f.index).weight! };
  };
  const st = await stack(used.length, outW, outH, get, method, opts.kappa, (p) => onProgress('Apilando', p));

  // ---- Recorte, corrección cromática y referencia ----
  const crop = opts.cropToCommon
    ? fullCoverageRect(st.coverage, outW, outH, used.length)
    : { x: 0, y: 0, w: outW, h: outH };
  let img = cropImage(st.img, crop.x, crop.y, crop.w, crop.h);
  let chroma: unknown = null;
  if (opts.chroma && mode === 'deep') {
    onProgress('Corrigiendo aberración cromática', 0);
    const c = correctChromatic(img);
    img = c.img;
    chroma = c.info;
  }
  const refWarp = warp(await src.load(ref.index), transforms.get(ref.index)!, outW, outH).img;
  const refCrop = cropImage(refWarp, crop.x, crop.y, crop.w, crop.h);
  onProgress('Listo', 1);
  return {
    img,
    ref: refCrop,
    mode,
    method,
    refIndex: ref.index,
    frames,
    crop,
    rejectedPct: st.rejected * 100,
    chroma,
    ms: Date.now() - t0,
  };
}
