/**
 * Regresión con las fotos reales de `samples/` (M42 desde celular, no se suben al repo).
 * Se omite si la carpeta no tiene imágenes.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { analyzeFrame } from '../src/core/analyze';
import { defaultRunOptions, runStack } from '../src/core/pipeline';
import { detectStars } from '../src/core/stars';
import { fromRGBA, lum, median, robustStats } from '../src/core/util';

const dir = join(import.meta.dirname, '..', 'samples');
const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.jpe?g$/i.test(f)).sort() : [];
const load = (f: string) => {
  const d = jpeg.decode(readFileSync(join(dir, f)), { useTArray: true });
  return fromRGBA(d.data, d.width, d.height);
};

describe.skipIf(files.length < 2)('muestras reales (samples/)', () => {
  it('alinea y apila: menos ruido y estrellas al menos igual de finas que la mejor foto', async () => {
    const imgs = files.map(load);
    const infos = imgs.map((img, i) => analyzeFrame(img, i, files[i]));
    const res = await runStack({ count: imgs.length, load: async (i) => imgs[i] }, infos, defaultRunOptions());
    console.table(res.frames.map((f) => ({ ...f, quality: +f.quality.toFixed(2) })));
    console.log({ mode: res.mode, method: res.method, ref: files[res.refIndex], crop: res.crop, rejectedPct: res.rejectedPct, chroma: res.chroma, ms: res.ms });

    expect(res.mode).toBe('deep');
    expect(res.frames.every((f) => f.used)).toBe(true);
    for (const f of res.frames) expect(f.rmsPx!).toBeLessThan(1.5);

    const noise = (img: typeof res.img) => robustStats(lum(img)).sigma;
    const fwhm = (img: typeof res.img) => median(detectStars(lum(img), img.w, img.h).slice(0, 15).map((s) => s.fwhm));
    const [nRef, nStack] = [noise(res.ref), noise(res.img)];
    const [fRef, fStack] = [fwhm(res.ref), fwhm(res.img)];
    console.log({ ruido_ref: nRef * 255, ruido_apilado: nStack * 255, fwhm_ref: fRef, fwhm_apilado: fStack });
    expect(nRef / nStack).toBeGreaterThan(1.5);
    expect(fStack).toBeLessThan(fRef * 1.05);
  });
});
