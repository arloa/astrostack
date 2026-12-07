#!/usr/bin/env node
/**
 * Genera DNG sintéticos (mosaico Bayer RGGB, 12 bits, sin compresión) de un campo estelar con
 * desplazamiento/rotación/escala conocidos, para probar la lectura RAW de la app.
 *
 *   node scripts/make-test-dng.mjs <carpeta_salida> [n=6] [ancho=1200] [alto=900]
 *
 * Imprime en JSON la transformación verdadera (cielo → cuadro) de cada archivo.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [out = 'samples-raw', n = '6', W = '1200', H = '900'] = process.argv.slice(2);
const N = +n, w = +W, h = +H;
mkdirSync(out, { recursive: true });

function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(Math.max(next(), 1e-12))) * Math.cos(2 * Math.PI * next());
  return { next, gauss };
}

const BLACK = 64, WHITE = 4095;
const cat = (() => {
  const r = rng(42);
  return Array.from({ length: 220 }, () => ({
    x: r.next() * w * 1.3 - w * 0.15, y: r.next() * h * 1.3 - h * 0.15,
    flux: 0.02 + 0.6 * r.next() ** 3, col: [0.8 + 0.4 * r.next(), 1, 0.7 + 0.5 * r.next()],
  }));
})();

const truths = [];
for (let k = 0; k < N; k++) {
  const r = rng(1000 + k);
  const S = k === 0 ? { s: 1, rotDeg: 0, tx: 0, ty: 0 }
    : { s: 1 + (r.next() - 0.5) * 0.02, rotDeg: (r.next() - 0.5) * 4, tx: (r.next() - 0.5) * 80, ty: (r.next() - 0.5) * 80 };
  truths.push({ file: `frame${k + 1}.dng`, ...S });
  const t = (S.rotDeg * Math.PI) / 180, a = S.s * Math.cos(t), b = S.s * Math.sin(t);
  // imagen lineal RGB (fondo + nebulosa tenue + estrellas)
  const rgb = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  const [ncx, ncy] = [a * w * 0.6 - b * h * 0.5 + S.tx, b * w * 0.6 + a * h * 0.5 + S.ty];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const neb = 0.03 * Math.exp(-((x - ncx) ** 2 + (y - ncy) ** 2) / (2 * 90 ** 2));
      const i = y * w + x;
      rgb[0][i] = 0.012 + neb * 0.9; rgb[1][i] = 0.015 + neb; rgb[2][i] = 0.02 + neb * 1.3;
    }
  const fwhm = k === 0 ? 3.0 : 3.4 + r.next(), sig = fwhm / 2.355, R = Math.ceil(sig * 4);
  for (const s of cat) {
    const x = a * s.x - b * s.y + S.tx, y = b * s.x + a * s.y + S.ty;
    if (x < -R || y < -R || x > w + R || y > h + R) continue;
    for (let yy = Math.floor(y - R); yy <= y + R; yy++)
      for (let xx = Math.floor(x - R); xx <= x + R; xx++) {
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const v = s.flux * Math.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * sig * sig));
        for (let c = 0; c < 3; c++) rgb[c][yy * w + xx] += v * s.col[c];
      }
  }
  // mosaico RGGB + ruido + nivel de negro, 12 bits
  const mosaic = new Uint16Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = (y & 1) === 0 ? ((x & 1) === 0 ? 0 : 1) : ((x & 1) === 0 ? 1 : 2);
      const v = rgb[c][y * w + x] + 0.004 * r.gauss();
      mosaic[y * w + x] = Math.max(0, Math.min(WHITE, Math.round(BLACK + v * (WHITE - BLACK))));
    }
  writeFileSync(join(out, `frame${k + 1}.dng`), dng(mosaic, w, h));
}
console.log(JSON.stringify(truths, null, 1));

/** DNG mínimo válido (TIFF little-endian, una tira sin comprimir). */
function dng(mosaic, w, h) {
  const SHORT = 3, LONG = 4, ASCII = 2, BYTE = 1, RATIONAL = 5, SRATIONAL = 10;
  // XYZ(D65) → sRGB lineal: así el "color de cámara" es sRGB lineal.
  const cm = [3.2406, -1.5372, -0.4986, -0.9689, 1.8758, 0.0415, 0.0557, -0.204, 1.057];
  const tags = [
    [254, LONG, [0]], [256, LONG, [w]], [257, LONG, [h]], [258, SHORT, [16]], [259, SHORT, [1]],
    [262, SHORT, [32803]], [271, ASCII, 'AstroStack'], [272, ASCII, 'Synthetic'], [273, LONG, [0]],
    [274, SHORT, [1]], [277, SHORT, [1]], [278, LONG, [h]], [279, LONG, [w * h * 2]], [284, SHORT, [1]],
    [33421, SHORT, [2, 2]], [33422, BYTE, [0, 1, 1, 2]], [50706, BYTE, [1, 4, 0, 0]], [50707, BYTE, [1, 1, 0, 0]],
    [50708, ASCII, 'AstroStack Synthetic'], [50714, LONG, [BLACK]], [50717, LONG, [WHITE]],
    [50721, SRATIONAL, cm.map((v) => [Math.round(v * 10000), 10000])], [50728, RATIONAL, [[1, 1], [1, 1], [1, 1]]],
    [50778, SHORT, [21]],
  ].sort((p, q) => p[0] - q[0]);
  const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 10: 8 };
  const count = (t) => (t[1] === ASCII ? t[2].length + 1 : t[2].length);
  const ifdLen = 2 + tags.length * 12 + 4;
  let extra = 0;
  for (const t of tags) { const s = count(t) * size[t[1]]; if (s > 4) extra += s + (s & 1); }
  const dataOff = 8 + ifdLen + extra;
  const buf = Buffer.alloc(dataOff + w * h * 2);
  buf.write('II', 0); buf.writeUInt16LE(42, 2); buf.writeUInt32LE(8, 4);
  buf.writeUInt16LE(tags.length, 8);
  let p = 10, ext = 8 + ifdLen;
  const writeVals = (t, at) => {
    const [, type, vals] = t;
    if (type === ASCII) { buf.write(vals, at, 'latin1'); buf[at + vals.length] = 0; return; }
    vals.forEach((v, i) => {
      const o = at + i * size[type];
      if (type === BYTE) buf[o] = v;
      else if (type === SHORT) buf.writeUInt16LE(v, o);
      else if (type === LONG) buf.writeUInt32LE(t[0] === 273 ? dataOff : v, o);
      else if (type === RATIONAL) { buf.writeUInt32LE(v[0], o); buf.writeUInt32LE(v[1], o + 4); }
      else if (type === SRATIONAL) { buf.writeInt32LE(v[0], o); buf.writeInt32LE(v[1], o + 4); }
    });
  };
  for (const t of tags) {
    buf.writeUInt16LE(t[0], p); buf.writeUInt16LE(t[1], p + 2); buf.writeUInt32LE(count(t), p + 4);
    const s = count(t) * size[t[1]];
    if (s <= 4) writeVals(t, p + 8);
    else { buf.writeUInt32LE(ext, p + 8); writeVals(t, ext); ext += s + (s & 1); }
    p += 12;
  }
  buf.writeUInt32LE(0, p);
  Buffer.from(mosaic.buffer, mosaic.byteOffset, mosaic.byteLength).copy(buf, dataOff);
  return buf;
}
