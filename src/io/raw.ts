import LibRaw from 'libraw-wasm';
import type { RGBImage } from '../core/types';
import { newImage } from '../core/types';

export { RAW_EXT, isRaw } from './raw-ext';

export interface RawOptions {
  /** Superpíxel 2×2: mitad de resolución, ~4× más rápido y menos ruido. */
  halfSize: boolean;
  /** Balance de blancos registrado por la cámara (si no, sin balance: el fondo se neutraliza después). */
  cameraWb: boolean;
}

export const defaultRawOptions = (): RawOptions => ({ halfSize: false, cameraWb: true });

let lr: LibRaw | null = null;

export interface RawDecoded {
  img: RGBImage;
  /** Descripción corta: cámara, ISO, exposición. */
  info: string;
}

/**
 * Decodifica un RAW a RGB **lineal** (sin curva gamma ni auto-brillo) en 0..1, que es lo que
 * conviene apilar: conserva la proporcionalidad con la luz recibida y los 12–14 bits del sensor.
 */
export async function decodeRaw(blob: Blob, opts: RawOptions): Promise<RawDecoded> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  lr ??= new LibRaw();
  try {
    await lr.open(bytes, {
      outputBps: 16,
      gamm: [1, 1],
      noAutoBright: true,
      useCameraWb: opts.cameraWb,
      useAutoWb: false,
      halfSize: opts.halfSize,
      userQual: 3, // AHD
      outputColor: 1, // primarios sRGB (lineal por gamm = 1)
      highlight: 0,
    });
    const meta = await lr.metadata();
    const d = await lr.imageData();
    if (!d || !d.data) throw new Error('LibRaw no devolvió datos de imagen');
    const { width: w, height: h, colors } = d;
    const max = d.bits === 16 ? 65535 : 255;
    const img = newImage(w, h);
    const src = d.data;
    for (let i = 0, j = 0; i < w * h; i++, j += colors) {
      img.r[i] = src[j] / max;
      img.g[i] = src[j + (colors > 1 ? 1 : 0)] / max;
      img.b[i] = src[j + (colors > 2 ? 2 : 0)] / max;
    }
    const parts: string[] = [];
    if (meta) {
      const cam = `${meta.camera_make ?? ''} ${meta.camera_model ?? ''}`.trim();
      if (cam) parts.push(cam);
      if (meta.iso_speed) parts.push(`ISO ${Math.round(meta.iso_speed)}`);
      if (meta.shutter) parts.push(meta.shutter >= 1 ? `${meta.shutter.toFixed(1)} s` : `1/${Math.round(1 / meta.shutter)} s`);
    }
    return { img, info: parts.join(' · ') };
  } catch (e) {
    // una instancia con error puede quedar inutilizable: crear otra la próxima vez
    lr?.dispose();
    lr = null;
    throw e;
  }
}
