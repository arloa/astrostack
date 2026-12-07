import type { RGBImage } from './types';
import { detectStars } from './stars';
import { fitSimilarity, simParams, type Pt } from './transform';
import { warpChannel } from './warp';

/**
 * Corrección de aberración cromática lateral: alinea los canales R y B contra G usando las
 * estrellas detectadas en cada canal (similitud: corrige desplazamiento y diferencia de escala).
 */
export function correctChromatic(img: RGBImage) {
  const { w, h } = img;
  const G = detectStars(img.g, w, h, { maxStars: 200 });
  const info: Record<string, { pairs: number; dx: number; dy: number; scale: number } | null> = {};
  const out: RGBImage = { ...img };
  for (const key of ['r', 'b'] as const) {
    const C = detectStars(img[key], w, h, { maxStars: 300 });
    const P: Pt[] = [], Q: Pt[] = [];
    for (const s of G) {
      let best = -1, bd = 16;
      C.forEach((c, j) => {
        const d = (c.x - s.x) ** 2 + (c.y - s.y) ** 2;
        if (d < bd) { bd = d; best = j; }
      });
      if (best >= 0) { P.push([s.x, s.y]); Q.push([C[best].x, C[best].y]); }
    }
    if (P.length < 10) { info[key] = null; continue; }
    const T = fitSimilarity(P, Q); // coords G → coords del canal
    const p = simParams(T);
    info[key] = { pairs: P.length, dx: p.dx, dy: p.dy, scale: p.scale };
    out[key] = warpChannel(img[key], w, h, T);
  }
  return { img: out, info };
}
