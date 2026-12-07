import * as Comlink from 'comlink';
import { encode } from 'fast-png';
import { analyzeFrame } from '../core/analyze';
import { runStack, type FrameAlignment, type RunOptions } from '../core/pipeline';
import { autoLevels, postprocess, toRGB16, toRGBA8, type Levels, type PostParams } from '../core/postprocess';
import type { FrameInfo, FrameSummary, Mode, RGBImage } from '../core/types';
import { downscale, fromRGBA } from '../core/util';

const blobs: Blob[] = [];
const infos: FrameInfo[] = [];
let result: { img: RGBImage; ref: RGBImage; levels: Levels; prevImg: RGBImage; prevRef: RGBImage } | null = null;

async function decode(blob: Blob): Promise<RGBImage> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return fromRGBA(data, canvas.width, canvas.height);
}

const summary = ({ stars: _s, ...rest }: FrameInfo): FrameSummary => rest;

const api = {
  async reset() {
    blobs.length = 0;
    infos.length = 0;
    result = null;
  },

  /** Agrega y analiza cuadros. Devuelve el resumen de cada uno. */
  async addFrames(items: { name: string; blob: Blob }[], onProgress?: (done: number, total: number) => void) {
    const out: FrameSummary[] = [];
    for (let k = 0; k < items.length; k++) {
      const index = blobs.length;
      blobs.push(items[k].blob);
      try {
        const info = analyzeFrame(await decode(items[k].blob), index, items[k].name);
        infos.push(info);
        out.push(summary(info));
      } catch (e) {
        blobs.pop();
        throw new Error(`No se pudo leer ${items[k].name}: ${(e as Error).message}`);
      }
      onProgress?.(k + 1, items.length);
    }
    return out;
  },

  async run(opts: RunOptions, onProgress?: (stage: string, p: number) => void) {
    result = null;
    const res = await runStack({ count: blobs.length, load: (i) => decode(blobs[i]) }, infos, opts, onProgress);
    const levels = autoLevels(res.img);
    result = {
      img: res.img,
      ref: res.ref,
      levels,
      prevImg: downscale(res.img, 1400),
      prevRef: downscale(res.ref, 1400),
    };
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
    };
  },

  /** Vista previa (reducida) del apilado y de la referencia con el mismo post-proceso. */
  async preview(p: PostParams) {
    if (!result) throw new Error('Primero hay que apilar.');
    const mk = (img: RGBImage) => {
      const o = postprocess(img, p, result!.levels);
      const data = toRGBA8(o);
      return { w: o.w, h: o.h, data };
    };
    const a = mk(result.prevImg), b = mk(result.prevRef);
    return Comlink.transfer({ stack: a, ref: b }, [a.data.buffer, b.data.buffer]);
  },

  /** Exporta a resolución completa: PNG de 16 bits (recomendado) u 8 bits. */
  async exportPNG(p: PostParams, depth: 8 | 16) {
    if (!result) throw new Error('Primero hay que apilar.');
    const o = postprocess(result.img, p, result.levels);
    const png =
      depth === 16
        ? encode({ width: o.w, height: o.h, data: toRGB16(o), depth: 16, channels: 3 })
        : encode({ width: o.w, height: o.h, data: toRGBA8(o), depth: 8, channels: 4 });
    return Comlink.transfer(png, [png.buffer as ArrayBuffer]);
  },
};

export type PipelineAPI = typeof api;
Comlink.expose(api);
