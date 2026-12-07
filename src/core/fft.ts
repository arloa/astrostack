/** FFT compleja radix-2 in-place. n debe ser potencia de 2. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** FFT 2D de una matriz n×n (fila mayor). */
export function fft2d(re: Float64Array, im: Float64Array, n: number, inverse = false): void {
  const rr = new Float64Array(n), ri = new Float64Array(n);
  for (let y = 0; y < n; y++) {
    const o = y * n;
    rr.set(re.subarray(o, o + n)); ri.set(im.subarray(o, o + n));
    fft(rr, ri, inverse);
    re.set(rr, o); im.set(ri, o);
  }
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) { rr[y] = re[y * n + x]; ri[y] = im[y * n + x]; }
    fft(rr, ri, inverse);
    for (let y = 0; y < n; y++) { re[y * n + x] = rr[y]; im[y * n + x] = ri[y]; }
  }
}

export const nextPow2 = (v: number) => 2 ** Math.ceil(Math.log2(Math.max(1, v)));
export const prevPow2 = (v: number) => 2 ** Math.floor(Math.log2(Math.max(1, v)));

/**
 * Correlación de fase entre dos ventanas n×n. Devuelve [dx, dy] con precisión subpíxel tal que
 * un detalle en p dentro de `a` aparece en p + d dentro de `b`. También devuelve la altura del pico
 * (0..1, confianza).
 */
export function phaseCorrelate(a: Float32Array, b: Float32Array, n: number): { dx: number; dy: number; peak: number } {
  const N = n * n;
  const ar = new Float64Array(N), ai = new Float64Array(N), br = new Float64Array(N), bi = new Float64Array(N);
  let ma = 0, mb = 0;
  for (let i = 0; i < N; i++) { ma += a[i]; mb += b[i]; }
  ma /= N; mb /= N;
  for (let y = 0; y < n; y++) {
    const wy = 0.5 - 0.5 * Math.cos((2 * Math.PI * y) / (n - 1));
    for (let x = 0; x < n; x++) {
      const w = wy * (0.5 - 0.5 * Math.cos((2 * Math.PI * x) / (n - 1)));
      const i = y * n + x;
      ar[i] = (a[i] - ma) * w;
      br[i] = (b[i] - mb) * w;
    }
  }
  fft2d(ar, ai, n);
  fft2d(br, bi, n);
  // R = B · conj(A) / |B · conj(A)|
  for (let i = 0; i < N; i++) {
    const re = br[i] * ar[i] + bi[i] * ai[i];
    const im = bi[i] * ar[i] - br[i] * ai[i];
    const m = Math.hypot(re, im) || 1e-20;
    ar[i] = re / m; ai[i] = im / m;
  }
  fft2d(ar, ai, n, true);
  let pi = 0;
  for (let i = 1; i < N; i++) if (ar[i] > ar[pi]) pi = i;
  const px = pi % n, py = Math.floor(pi / n);
  const at = (x: number, y: number) => ar[((y + n) % n) * n + ((x + n) % n)];
  const sub = (m1: number, c: number, p1: number) => {
    const den = m1 - 2 * c + p1;
    return Math.abs(den) < 1e-12 ? 0 : (0.5 * (m1 - p1)) / den;
  };
  const c = at(px, py);
  let dx = px + sub(at(px - 1, py), c, at(px + 1, py));
  let dy = py + sub(at(px, py - 1), c, at(px, py + 1));
  if (dx > n / 2) dx -= n;
  if (dy > n / 2) dy -= n;
  return { dx, dy, peak: c };
}
