import * as Comlink from 'comlink';
import { encode } from 'fast-png';
import { analyzeFrame } from '../core/analyze';
import { runStack, type FrameAlignment, type RunOptions } from '../core/pipeline';
import {
  autoLevels, defaultParams, linearLevels, linearParams, postprocess, toRGB16, toRGBA8,
  type Levels, type PostParams,
} from '../core/postprocess';
import type { FrameInfo, FrameSummary, Mode, RGBImage } from '../core/types';
import { downscale, fromRGBA } from '../core/util';
import { decodeRaw, defaultRawOptions, isRaw, type RawOptions } from '../io/raw';

interface Item { name: string; blob: Blob; raw: boolean }
export interface FrameCard extends FrameSummary { thumb: Blob; raw: boolean; info: string }

const items: Item[] = [];
const infos: FrameInfo[] = [];
let rawOpts: RawOptions = defaultRawOptions();
let result: { img: RGBImage; ref: RGBImage; levels: Levels; prevImg: RGBImage; prevRef: RGBImage } | null = null;

// ---- Caché de cuadros decodificados (evita decodificar cada RAW 3 veces) ----
const CACHE_BYTES = 1200 * 1024 * 1024;
const cache = new Map<number, RGBImage>();
let cacheSize = 0;
const bytesOf = (img: RGBImage) => img.w * img.h * 12;
function cachePut(i: number, img: RGBImage) {
  const b = bytesOf(img);
  if (b > CACHE_BYTES / 2) return;
  while (cacheSize + b > CACHE_BYTES && cache.size) {
    const [k, v] = cache.entries().next().value!;
    cache.delete(k);
    cacheSize -= bytesOf(v);
  }
  cache.set(i, img);
  cacheSize += b;
}
function cacheClear() { cache.clear(); cacheSize = 0; }

async function decodeBitmap(blob: Blob): Promise<RGBImage> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return fromRGBA(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}

async function decodeItem(it: Item): Promise<{ img: RGBImage; info: string }> {
  if (it.raw) return decodeRaw(it.blob, rawOpts);
  return { img: await decodeBitmap(it.blob), info: '' };
}

async function load(i: number): Promise<RGBImage> {
  const c = cache.get(i);
  if (c) return c;
  const { img } = await decodeItem(items[i]);
  cachePut(i, img);
  return img;
}

/** Miniatura con estiramiento automático (sirve igual para JPG y RAW lineal). */
async function thumbnail(img: RGBImage): Promise<Blob> {
  const small = downscale(img, 320);
  const lv = autoLevels(small);
  const o = postprocess(small, { ...defaultParams(), stretch: lv.stretch }, lv);
  const canvas = new OffscreenCanvas(o.w, o.h);
  canvas.getContext('2d')!.putImageData(new ImageData(toRGBA8(o) as Uint8ClampedArray<ArrayBuffer>, o.w, o.h), 0, 0);
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
}

async function analyze(index: number): Promise<FrameCard> {
  const it = items[index];
  const { img, info } = await decodeItem(it);
  cachePut(index, img);
  const fi = analyzeFrame(img, index, it.name);
  infos[index] = fi;
  const { stars: _s, ...summary } = fi;
  return { ...summary, thumb: await thumbnail(img), raw: it.raw, info: info || `${img.w}×${img.h}` };
}

const api = {
  async reset() {
    items.length = 0;
    infos.length = 0;
    result = null;
    cacheClear();
  },

  /** Agrega y analiza cuadros (JPG/PNG o RAW). */
  async addFrames(newItems: { name: string; blob: Blob }[], onProgress?: (done: number, total: number) => void) {
    const out: FrameCard[] = [];
    for (let k = 0; k < newItems.length; k++) {
      const index = items.length;
      items.push({ ...newItems[k], raw: isRaw(newItems[k].name) });
      try {
        out.push(await analyze(index));
      } catch (e) {
        items.pop();
        infos.length = items.length;
        throw new Error(`No se pudo leer ${newItems[k].name}: ${(e as Error).message}`);
      }
      onProgress?.(k + 1, newItems.length);
    }
    return out;
  },

  /** Cambia las opciones RAW y vuelve a analizar los RAW ya cargados. */
  async setRawOptions(o: RawOptions, onProgress?: (done: number, total: number) => void) {
    const changed = JSON.stringify(o) !== JSON.stringify(rawOpts);
    rawOpts = o;
    if (!changed) return null;
    const raws = items.map((it, i) => (it.raw ? i : -1)).filter((i) => i >= 0);
    if (!raws.length) return null;
    result = null;
    for (const i of raws) {
      const c = cache.get(i);
      if (c) { cache.delete(i); cacheSize -= bytesOf(c); }
    }
    const out: FrameCard[] = [];
    for (let k = 0; k < raws.length; k++) {
      out.push(await analyze(raws[k]));
      onProgress?.(k + 1, raws.length);
    }
    return out;
  },

  async run(opts: RunOptions, onProgress?: (stage: string, p: number) => void) {
    result = null;
    const res = await runStack({ count: items.length, load }, infos, opts, onProgress);
    const levels = autoLevels(res.img);
    result = { img: res.img, ref: res.ref, levels, prevImg: downscale(res.img, 1400), prevRef: downscale(res.ref, 1400) };
    return {
      mode: res.mode as Mode,
      method: res.method,
      refIndex: res.refIndex,
      frames: res.frames as FrameAlignment[],
      crop: res.crop,
      rejectedPct: res.rejectedPct,
      chroma: res.chroma,
      ms: res.ms,
      w: res.img.w,
      h: res.img.h,
      autoStretch: levels.stretch,
      raw: res.frames.some((f) => f.used && items[f.index].raw),
    };
  },

  /** Vista previa reducida del apilado y de la referencia con el mismo post-proceso. */
  async preview(p: PostParams) {
    if (!result) throw new Error('Primero hay que apilar.');
    const mk = (img: RGBImage) => {
      const o = postprocess(img, p, result!.levels);
      return { w: o.w, h: o.h, data: toRGBA8(o) };
    };
    const a = mk(result.prevImg), b = mk(result.prevRef);
    return Comlink.transfer({ stack: a, ref: b }, [a.data.buffer, b.data.buffer]);
  },

  /** Exporta a resolución completa. `linear`: sin ajustes (para seguir en Siril/PixInsight). */
  async exportPNG(p: PostParams, depth: 8 | 16, linear = false) {
    if (!result) throw new Error('Primero hay que apilar.');
    const o = linear ? postprocess(result.img, linearParams(), linearLevels()) : postprocess(result.img, p, result.levels);
    const png =
      depth === 16
        ? encode({ width: o.w, height: o.h, data: toRGB16(o), depth: 16, channels: 3 })
        : encode({ width: o.w, height: o.h, data: toRGBA8(o), depth: 8, channels: 4 });
    return Comlink.transfer(png, [png.buffer as ArrayBuffer]);
  },
};

export type PipelineAPI = typeof api;
Comlink.expose(api);
