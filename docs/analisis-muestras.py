"""Etapa 0: diagnóstico de las imágenes de test y prueba de algoritmos (solo numpy + PIL)."""
import sys, glob, os, itertools, json
import numpy as np
from PIL import Image

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
files = sorted(glob.glob(os.path.join(src, "*.jpg")))

def load(f):
    return np.asarray(Image.open(f).convert("RGB"), dtype=np.float32) / 255.0

def lum(a):
    return 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]

def box_blur(x, r):
    k = 2 * r + 1
    p = np.pad(x, r, mode="edge")
    c = p.cumsum(0).cumsum(1)
    c = np.pad(c, ((1, 0), (1, 0)))
    return (c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]) / (k * k)

def max_filter(x, r):
    p = np.pad(x, r, mode="constant", constant_values=-np.inf)
    out = np.full_like(x, -np.inf)
    H, W = x.shape
    for dy in range(2 * r + 1):
        for dx in range(2 * r + 1):
            out = np.maximum(out, p[dy:dy + H, dx:dx + W])
    return out

def bg_stats(L):
    med = np.median(L)
    mad = np.median(np.abs(L - med)) * 1.4826
    return med, mad

def detect_stars(L, k=8.0, r=4):
    # background: large box blur (subtracts nebula/gradients)
    bg = box_blur(L, 25)
    d = L - bg
    _, sig = bg_stats(d)
    sm = box_blur(d, 1)
    mx = max_filter(sm, r)
    ys, xs = np.nonzero((sm == mx) & (sm > k * sig))
    stars = []
    H, W = L.shape
    R = 6
    for y, x in zip(ys, xs):
        if y < R or x < R or y >= H - R or x >= W - R:
            continue
        w = np.clip(d[y - R:y + R + 1, x - R:x + R + 1], 0, None)
        f = w.sum()
        if f <= 0:
            continue
        yy, xx = np.mgrid[-R:R + 1, -R:R + 1]
        cy, cx = (w * yy).sum() / f, (w * xx).sum() / f
        myy = (w * (yy - cy) ** 2).sum() / f
        mxx = (w * (xx - cx) ** 2).sum() / f
        mxy = (w * (yy - cy) * (xx - cx)).sum() / f
        tr, det = mxx + myy, mxx * myy - mxy ** 2
        l1 = tr / 2 + np.sqrt(max(tr * tr / 4 - det, 0))
        l2 = max(tr / 2 - np.sqrt(max(tr * tr / 4 - det, 0)), 1e-6)
        ang = 0.5 * np.degrees(np.arctan2(2 * mxy, mxx - myy))
        stars.append((x + cx, y + cy, f, 2.355 * np.sqrt((l1 + l2) / 2), np.sqrt(l1 / l2), ang))
    stars.sort(key=lambda s: -s[2])
    return np.array(stars), sig

def similarity_from_pairs(P, Q):
    """Least squares similarity Q ≈ s R P + t. Returns (a, b, tx, ty) with x'=a x - b y + tx, y'=b x + a y + ty."""
    n = len(P)
    A = np.zeros((2 * n, 4)); B = np.zeros(2 * n)
    A[0::2] = np.c_[P[:, 0], -P[:, 1], np.ones(n), np.zeros(n)]
    A[1::2] = np.c_[P[:, 1], P[:, 0], np.zeros(n), np.ones(n)]
    B[0::2], B[1::2] = Q[:, 0], Q[:, 1]
    return np.linalg.lstsq(A, B, rcond=None)[0]

def apply(T, P):
    a, b, tx, ty = T
    return np.c_[a * P[:, 0] - b * P[:, 1] + tx, b * P[:, 0] + a * P[:, 1] + ty]

def match(ref, tgt, top=25, tol=3.0):
    """RANSAC sobre pares de estrellas con distancias compatibles (escala ~1). Mapea tgt -> ref."""
    R, T = ref[:top, :2], tgt[:top, :2]
    best = (0, None)
    for i, j in itertools.combinations(range(len(T)), 2):
        dt = np.hypot(*(T[i] - T[j]))
        if dt < 40:
            continue
        for k, l in itertools.permutations(range(len(R)), 2):
            dr = np.hypot(*(R[k] - R[l]))
            if abs(dr / dt - 1) > 0.02:
                continue
            Tr = similarity_from_pairs(T[[i, j]], R[[k, l]])
            M = apply(Tr, tgt[:, :2])
            dist = np.sqrt(((M[:, None, :] - ref[None, :, :2]) ** 2).sum(-1))
            inl = (dist.min(1) < tol).sum()
            if inl > best[0]:
                best = (inl, Tr)
    Tr = best[1]
    for _ in range(3):  # refine with all inliers
        M = apply(Tr, tgt[:, :2])
        dist = np.sqrt(((M[:, None, :] - ref[None, :, :2]) ** 2).sum(-1))
        nn, dmin = dist.argmin(1), dist.min(1)
        ok = dmin < tol
        Tr = similarity_from_pairs(tgt[ok, :2], ref[nn[ok], :2])
    M = apply(Tr, tgt[:, :2])
    dist = np.sqrt(((M[:, None, :] - ref[None, :, :2]) ** 2).sum(-1))
    ok = dist.min(1) < tol
    rms = np.sqrt((dist.min(1)[ok] ** 2).mean())
    return Tr, int(ok.sum()), rms

def warp(img, T):
    """Remuestrea img (en coords tgt) al marco ref usando la inversa de T (bilineal)."""
    a, b, tx, ty = T
    H, W = img.shape[:2]
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    det = a * a + b * b
    X, Y = xx - tx, yy - ty
    sx = (a * X + b * Y) / det
    sy = (-b * X + a * Y) / det
    valid = (sx >= 0) & (sy >= 0) & (sx <= W - 1) & (sy <= H - 1)
    x0 = np.clip(np.floor(sx).astype(int), 0, W - 2); y0 = np.clip(np.floor(sy).astype(int), 0, H - 2)
    fx = (sx - x0)[..., None]; fy = (sy - y0)[..., None]
    out = (img[y0, x0] * (1 - fx) * (1 - fy) + img[y0, x0 + 1] * fx * (1 - fy)
           + img[y0 + 1, x0] * (1 - fx) * fy + img[y0 + 1, x0 + 1] * fx * fy)
    return out, valid

def stretch(a, lo=None, hi=None):
    L = lum(a)
    lo = np.percentile(L, 5) if lo is None else lo
    hi = np.percentile(L, 99.9) if hi is None else hi
    x = np.clip((a - lo) / (hi - lo), 0, 1)
    return np.arcsinh(x * 30) / np.arcsinh(30), lo, hi

report = {"frames": []}
imgs, stars_all = [], []
for f in files:
    a = load(f); imgs.append(a)
    L = lum(a)
    st, sig = detect_stars(L)
    stars_all.append(st)
    med, mad = bg_stats(L)
    chan = [float(np.median(a[..., c])) for c in range(3)]
    sat = float((a.max(-1) >= 0.99).mean() * 100)
    bright = st[:15]
    lap = box_blur(L, 1) - L
    report["frames"].append(dict(
        file=os.path.basename(f), size=list(a.shape[1::-1]),
        bg_median=round(float(med) * 255, 2), bg_noise_mad=round(float(mad) * 255, 3),
        bg_rgb=[round(c * 255, 2) for c in chan], saturated_pct=round(sat, 4),
        stars=len(st), fwhm_px=round(float(np.median(bright[:, 3])), 2),
        elongation=round(float(np.median(bright[:, 4])), 2),
        elong_angle=round(float(np.median(bright[:, 5])), 1),
        sharpness=round(float(lap.var() * 1e6), 2)))

# referencia = mejor calidad (más estrellas, menor FWHM, menor elongación)
score = [fr["stars"] / (fr["fwhm_px"] * fr["elongation"]) for fr in report["frames"]]
ref_i = int(np.argmax(score))
report["reference"] = report["frames"][ref_i]["file"]
for i, fr in enumerate(report["frames"]):
    fr["quality_score"] = round(score[i], 2)

aligned, masks = [], []
for i, (a, st) in enumerate(zip(imgs, stars_all)):
    if i == ref_i:
        T, n, rms = np.array([1.0, 0, 0, 0]), len(st), 0.0
    else:
        T, n, rms = match(stars_all[ref_i], st)
    w, v = warp(a, T)
    aligned.append(w); masks.append(v)
    fr = report["frames"][i]
    fr["align"] = dict(dx=round(float(T[2]), 2), dy=round(float(T[3]), 2),
                       rot_deg=round(float(np.degrees(np.arctan2(T[1], T[0]))), 3),
                       scale=round(float(np.hypot(T[0], T[1])), 5), matched=n, rms_px=round(float(rms), 3))

A = np.stack(aligned); V = np.stack(masks).all(0)
mean = A.mean(0)
med = np.median(A, 0)
sd = A.std(0)
k = 2.0
clipm = np.abs(A - med) <= k * sd + 1e-6
clipped = (A * clipm).sum(0) / np.maximum(clipm.sum(0), 1)
# sin el peor cuadro (por calidad)
keep = [i for i in np.argsort(score)[::-1][:4]]
best4 = A[keep].mean(0)

def noise(img):
    L = lum(img)[V]
    m, s = bg_stats(L)
    return float(s * 255)

def stack_fwhm(img):
    L = lum(img); L[~V] = np.median(L[V])
    st, _ = detect_stars(L)
    return float(np.median(st[:15, 3])), float(np.median(st[:15, 4])), len(st)

report["stacks"] = {}
for name, img in [("referencia", imgs[ref_i]), ("media_5", mean), ("mediana_5", med),
                  ("sigma_clip_5", clipped), ("media_mejores_4", best4)]:
    fw, el, n = stack_fwhm(img)
    report["stacks"][name] = dict(bg_noise=round(noise(img), 3), fwhm=round(fw, 2), elongation=round(el, 2), stars=n)

# imágenes de salida (mismo estiramiento para comparar)
ys, xs = np.nonzero(V); y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max()
_, lo, hi = stretch(clipped)
for name, img in [("ref", imgs[ref_i]), ("stack_sigma", clipped), ("stack_best4", best4)]:
    s, _, _ = stretch(img, lo, hi)
    Image.fromarray((s[y0:y1, x0:x1] * 255).astype(np.uint8)).save(os.path.join(out, f"{name}.png"))
# recorte comparativo de la nebulosa (zona del Trapecio)
cy, cx = 1130, 1110
crop = lambda im: (stretch(im, lo, hi)[0][cy - 200:cy + 200, cx - 250:cx + 250] * 255).astype(np.uint8)
Image.fromarray(np.concatenate([crop(imgs[ref_i]), np.ones((400, 10, 3), np.uint8) * 255, crop(clipped)], 1)) \
    .resize((2020, 800), Image.LANCZOS).save(os.path.join(out, "comparacion_nebulosa.png"))
print(json.dumps(report, indent=1, ensure_ascii=False))
