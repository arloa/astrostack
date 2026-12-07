import { describe, expect, it } from 'vitest';
import { analyzeFrame } from '../src/core/analyze';
import { fft, phaseCorrelate } from '../src/core/fft';
import { matchStars } from '../src/core/match';
import { defaultRunOptions, runStack } from '../src/core/pipeline';
import { stack } from '../src/core/stack';
import { applyT, fitPoly2, fitSimilarity, type Pt } from '../src/core/transform';
import { robustStats, lum } from '../src/core/util';
import { memorySource, renderDeep, renderPlanet, simApply, starCatalog, type Sim } from './synth';

describe('fft', () => {
  it('ida y vuelta recupera la señal', () => {
    const re = Float64Array.from({ length: 64 }, (_, i) => Math.sin(i) + i * 0.1);
    const im = new Float64Array(64);
    const orig = re.slice();
    fft(re, im); fft(re, im, true);
    re.forEach((v, i) => expect(v).toBeCloseTo(orig[i], 9));
  });

  it('correlación de fase: desplazamiento subpíxel y signo', () => {
    const a = renderPlanet(128, 128, 64, 64, 30, 0, 1);
    const b = renderPlanet(128, 128, 64 + 5.3, 64 - 2.6, 30, 0, 1);
    const r = phaseCorrelate(lum(a), lum(b), 128);
    expect(r.dx).toBeCloseTo(5.3, 0);
    expect(r.dy).toBeCloseTo(-2.6, 0);
    expect(Math.abs(r.dx - 5.3)).toBeLessThan(0.3);
    expect(Math.abs(r.dy + 2.6)).toBeLessThan(0.3);
  });
});

describe('transformaciones', () => {
  it('similitud y polinomio recuperan el modelo exacto', () => {
    const S: Sim = { s: 1.01, rotDeg: 3, tx: 12, ty: -7 };
    const P: Pt[] = Array.from({ length: 40 }, (_, i) => [(i * 37) % 500, (i * 91) % 400]);
    const Q = P.map(([x, y]) => simApply(S, x, y));
    const T = fitSimilarity(P, Q);
    const [x, y] = applyT(T, 100, 200);
    const [ex, ey] = simApply(S, 100, 200);
    expect(Math.hypot(x - ex, y - ey)).toBeLessThan(1e-6);
    // distorsión cuadrática
    const Qd: Pt[] = Q.map(([x, y]) => [x + 1e-4 * (x - 250) ** 2, y - 5e-5 * x * y]);
    const T2 = fitPoly2(P, Qd);
    const [px, py] = applyT(T2, 300, 100);
    expect(Math.hypot(px - (simApply(S, 300, 100)[0] + 1e-4 * (simApply(S, 300, 100)[0] - 250) ** 2), py - (simApply(S, 300, 100)[1] - 5e-5 * simApply(S, 300, 100)[0] * simApply(S, 300, 100)[1]))).toBeLessThan(1e-3);
  });
});

describe('cielo profundo (sintético)', () => {
  const W = 640, H = 480;
  const cat = starCatalog(120, 800, 700, 7);
  const truths: Sim[] = [
    { s: 1, rotDeg: 0, tx: -60, ty: -80 },
    { s: 1.012, rotDeg: 1.5, tx: -40, ty: -95 },
    { s: 0.995, rotDeg: -2.2, tx: -85, ty: -60 },
    { s: 1.004, rotDeg: 0.4, tx: -20, ty: -110 },
    { s: 1, rotDeg: -0.8, tx: -70, ty: -70 },
    { s: 1.008, rotDeg: 2.5, tx: -55, ty: -100 },
  ];

  it('las estrellas se emparejan pese a desplazamiento, rotación y escala', () => {
    const f0 = analyzeFrame(renderDeep(cat, { w: W, h: H, S: truths[0], fwhm: 3, noise: 0.01, seed: 1 }), 0, 'a');
    const f1 = analyzeFrame(renderDeep(cat, { w: W, h: H, S: truths[2], fwhm: 3.5, noise: 0.01, seed: 2 }), 1, 'b');
    expect(f0.nStars).toBeGreaterThan(40);
    expect(f0.modeGuess).toBe('deep');
    const m = matchStars(f0.stars, f1.stars)!;
    expect(m).not.toBeNull();
    expect(m.pairs.length).toBeGreaterThan(30);
    expect(m.rms).toBeLessThan(0.5);
  });

  it('alineación: error < 0,5 px y < 0,2° respecto de la verdad', async () => {
    const frames = truths.map((S, i) => renderDeep(cat, { w: W, h: H, S, fwhm: i === 0 ? 2.8 : 3.4, noise: 0.02, seed: 10 + i }));
    const infos = frames.map((f, i) => analyzeFrame(f, i, `f${i}`));
    const res = await runStack(memorySource(frames), infos, { ...defaultRunOptions(), distortion: false, chroma: false });
    expect(res.mode).toBe('deep');
    const ref = truths[res.refIndex];
    // inversa de la similitud de la referencia (cuadro → cielo)
    const toSky = (x: number, y: number): Pt => {
      const t = (-ref.rotDeg * Math.PI) / 180, s = 1 / ref.s;
      const u = x - ref.tx, v = y - ref.ty;
      return [s * (Math.cos(t) * u - Math.sin(t) * v), s * (Math.sin(t) * u + Math.cos(t) * v)];
    };
    for (let i = 0; i < truths.length; i++) {
      if (i === res.refIndex) continue;
      const fr = res.frames[i];
      expect(fr.used).toBe(true);
      // verdad: ref → cuadro i = S_i ∘ S_ref⁻¹; comparar en varios puntos
      for (const [x, y] of [[50, 50], [600, 60], [320, 240], [60, 430], [600, 430]] as Pt[]) {
        const sky = toSky(x, y);
        const [ex, ey] = simApply(truths[i], sky[0], sky[1]);
        const t = (fr.rotDeg! * Math.PI) / 180;
        const a = fr.scale! * Math.cos(t), b = fr.scale! * Math.sin(t);
        const gx = a * x - b * y + fr.dx!, gy = b * x + a * y + fr.dy!;
        expect(Math.hypot(gx - ex, gy - ey)).toBeLessThan(0.5);
      }
      expect(Math.abs(fr.rotDeg! - (truths[i].rotDeg - ref.rotDeg))).toBeLessThan(0.2);
    }
  });

  it('una nebulosa extensa y brillante con estrellas chicas sigue siendo cielo profundo', () => {
    const img = renderDeep(cat, { w: W, h: H, S: truths[0], fwhm: 2, noise: 0.004, seed: 3 });
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const v = 0.06 * Math.exp(-((x - 350) ** 2 + (y - 220) ** 2) / (2 * 90 ** 2));
        const i = y * W + x;
        img.r[i] += v; img.g[i] += v; img.b[i] += v * 1.3;
      }
    expect(analyzeFrame(img, 0, 'neb').modeGuess).toBe('deep');
  });

  it('apilar N cuadros reduce el ruido ≈ √N', async () => {
    const N = 9;
    const frames = Array.from({ length: N }, (_, i) => renderDeep(cat, { w: 320, h: 240, S: truths[0], fwhm: 3, noise: 0.03, seed: 100 + i }));
    const st = await stack(N, 320, 240, async (k) => ({ img: frames[k], valid: new Uint8Array(320 * 240).fill(1), weight: 1 }), 'mean');
    const n1 = robustStats(frames[0].g).sigma, nN = robustStats(st.img.g).sigma;
    expect(n1 / nN).toBeGreaterThan(Math.sqrt(N) * 0.85);
    expect(n1 / nN).toBeLessThan(Math.sqrt(N) * 1.15);
  });

  it('sigma-clipping elimina un satélite presente en un solo cuadro', async () => {
    const N = 8, w = 320, h = 240;
    const frames = Array.from({ length: N }, (_, i) =>
      renderDeep(cat, { w, h, S: truths[0], fwhm: 3, noise: 0.02, seed: 200 + i, satellite: i === 3 ? [0, 120, 319, 140] : undefined }));
    const all = new Uint8Array(w * h).fill(1);
    const get = async (k: number) => ({ img: frames[k], valid: all, weight: 1 });
    const mean = await stack(N, w, h, get, 'mean');
    const sig = await stack(N, w, h, get, 'sigma', 2);
    const onLine = (img: typeof mean.img) => { let s = 0; for (let x = 10; x < 310; x++) s += img.g[Math.round(120 + (20 * x) / 319) * w + x]; return s / 300; };
    const bg = robustStats(sig.img.g).median;
    expect(onLine(mean.img) - bg).toBeGreaterThan(0.06); // la media muestra la estela
    expect(onLine(sig.img) - bg).toBeLessThan(0.02); // sigma-clipping la elimina
  });
});

describe('planetario (sintético)', () => {
  it('detecta modo planetario y alinea por correlación de fase (< 0,5 px)', async () => {
    const shifts = [[0, 0], [23.4, -11.2], [-15.7, 30.1], [40.2, 8.6], [-8.3, -26.9]];
    const frames = shifts.map(([dx, dy], i) => renderPlanet(480, 360, 200 + dx, 180 + dy, 60, 0.03, 50 + i, i === 0 ? 0 : 0.6));
    const infos = frames.map((f, i) => analyzeFrame(f, i, `p${i}`));
    expect(infos[0].modeGuess).toBe('planetary');
    const res = await runStack(memorySource(frames), infos, { ...defaultRunOptions(), chroma: false });
    expect(res.mode).toBe('planetary');
    const ref = shifts[res.refIndex];
    for (const fr of res.frames) {
      const [sx, sy] = shifts[fr.index];
      expect(Math.abs(fr.dx! - (sx - ref[0]))).toBeLessThan(0.5);
      expect(Math.abs(fr.dy! - (sy - ref[1]))).toBeLessThan(0.5);
    }
    // el ruido del apilado es menor que el de un cuadro
    const sigRef = robustStats(res.ref.g.map((v, i) => v - res.img.g[i])).sigma;
    expect(sigRef).toBeGreaterThan(0.015);
  });
});
