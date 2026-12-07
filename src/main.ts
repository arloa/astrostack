import * as Comlink from 'comlink';
import { decideMode, qualityScore } from './core/analyze';
import type { FrameAlignment, RunOptions } from './core/pipeline';
import { defaultParams, type PostParams } from './core/postprocess';
import type { FrameSummary, Mode } from './core/types';
import { extractFrames } from './io/video';
import type { PipelineAPI } from './workers/pipeline.worker';

const worker = Comlink.wrap<PipelineAPI>(
  new Worker(new URL('./workers/pipeline.worker.ts', import.meta.url), { type: 'module' }),
);

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const frames: (FrameSummary & { url: string })[] = [];
const excluded = new Set<number>();
let alignments: FrameAlignment[] | null = null;
let refIndex = -1;
let busy = false;

// ---------- Paso 1: carga ----------
const drop = $('drop');
const fileInput = $<HTMLInputElement>('file');
fileInput.addEventListener('change', () => fileInput.files && addFiles([...fileInput.files]));
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  if (e.dataTransfer?.files) addFiles([...e.dataTransfer.files]);
});
$('clear').addEventListener('click', async () => {
  await worker.reset();
  frames.forEach((f) => URL.revokeObjectURL(f.url));
  frames.length = 0;
  excluded.clear();
  alignments = null;
  renderGrid();
  $('step-frames').hidden = true;
  $('step-result').hidden = true;
  $<HTMLButtonElement>('clear').disabled = true;
  setStatus('load-status', '');
});

function setStatus(id: string, text: string, error = false) {
  const el = $(id);
  el.textContent = text;
  el.classList.toggle('error', error);
}

async function addFiles(files: File[]) {
  if (busy) return;
  busy = true;
  try {
    const items: { name: string; blob: Blob }[] = [];
    for (const f of files) {
      if (f.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(f.name)) {
        const max = Number($<HTMLInputElement>('max-frames').value) || 150;
        const fr = await extractFrames(f, max, (d, t) => setStatus('load-status', `Extrayendo cuadros de ${f.name}: ${d}/${t}`));
        items.push(...fr);
      } else if (f.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(f.name)) {
        items.push({ name: f.name, blob: f });
      }
    }
    if (!items.length) {
      setStatus('load-status', 'No se encontraron imágenes ni videos compatibles.', true);
      return;
    }
    const res = await worker.addFrames(
      items,
      Comlink.proxy((d: number, t: number) => setStatus('load-status', `Analizando ${d}/${t}…`)),
    );
    res.forEach((s, k) => frames.push({ ...s, url: URL.createObjectURL(items[k].blob) }));
    alignments = null;
    setStatus('load-status', `${frames.length} cuadro(s) cargado(s).`);
    $('step-frames').hidden = false;
    $<HTMLButtonElement>('clear').disabled = false;
    renderGrid();
  } catch (e) {
    setStatus('load-status', (e as Error).message, true);
  } finally {
    busy = false;
    fileInput.value = '';
  }
}

// ---------- Paso 2: cuadros y opciones ----------
const modeLabel: Record<Mode, string> = { deep: 'cielo profundo', planetary: 'Luna / planeta' };

function currentMode(): Mode {
  const m = $<HTMLSelectElement>('mode').value;
  if (m !== 'auto') return m as Mode;
  const c = frames.filter((f) => !excluded.has(f.index));
  return decideMode(c.length ? c : frames);
}

function renderGrid() {
  const grid = $('grid');
  grid.innerHTML = '';
  if (!frames.length) return;
  const mode = currentMode();
  const q = frames.map((f) => qualityScore(f, mode));
  const qmax = Math.max(...q, 1e-9);
  const auto = $<HTMLSelectElement>('mode').value === 'auto';
  $('mode-info').textContent =
    `${auto ? 'Modo detectado' : 'Modo'}: ${modeLabel[mode]}. ` +
    (mode === 'deep'
      ? 'Calidad = estrellas ÷ (FWHM × elongación): penaliza fotos movidas o desenfocadas.'
      : 'Calidad = nitidez (Laplaciano) alrededor del objeto.');
  frames.forEach((f, i) => {
    const al = alignments?.find((a) => a.index === f.index);
    const card = document.createElement('div');
    card.className = 'frame' + (excluded.has(f.index) ? ' off' : '') + (f.index === refIndex && al ? ' ref' : '');
    const stats =
      mode === 'deep'
        ? `${f.nStars} estrellas · FWHM ${f.fwhm.toFixed(1)} · elong. ${f.elong.toFixed(2)}`
        : `nitidez ${f.sharpness.toFixed(2)}`;
    let alText = '';
    if (al) {
      alText = al.used
        ? `Δ ${al.dx!.toFixed(1)}, ${al.dy!.toFixed(1)} px · rot ${al.rotDeg!.toFixed(2)}° · esc ${al.scale!.toFixed(3)}` +
          (al.rmsPx !== undefined ? ` · error ${al.rmsPx.toFixed(2)} px` : '')
        : `No usado: ${al.reason}`;
    }
    card.innerHTML = `
      <img src="${f.url}" alt="" loading="lazy" />
      <div class="meta">
        <label class="chk"><input type="checkbox" ${excluded.has(f.index) ? '' : 'checked'} /> <b></b></label>
        <div class="bar"><span style="width:${(100 * q[i]) / qmax}%"></span></div>
        <small>${stats}</small>
        ${al ? `<small class="${al.used ? 'ok' : 'warn'}"></small>` : ''}
      </div>`;
    card.querySelector('b')!.textContent = f.name + (f.index === refIndex && al ? ' (referencia)' : '');
    if (al) card.querySelector('small:last-child')!.textContent = alText;
    card.querySelector('input')!.addEventListener('change', (e) => {
      if ((e.target as HTMLInputElement).checked) excluded.delete(f.index);
      else excluded.add(f.index);
      renderGrid();
    });
    grid.appendChild(card);
  });
}

$('mode').addEventListener('change', renderGrid);
$('pct').addEventListener('input', () => ($('pct-out').textContent = $<HTMLInputElement>('pct').value));

function runOptions(): RunOptions {
  return {
    mode: $<HTMLSelectElement>('mode').value as RunOptions['mode'],
    selectPct: Number($<HTMLInputElement>('pct').value),
    excluded: [...excluded],
    method: $<HTMLSelectElement>('method').value as RunOptions['method'],
    kappa: Number($<HTMLInputElement>('kappa').value) || 2,
    weightByQuality: $<HTMLInputElement>('weight').checked,
    distortion: $<HTMLInputElement>('distortion').checked,
    chroma: $<HTMLInputElement>('chroma').checked,
    cropToCommon: $<HTMLInputElement>('crop').checked,
  };
}

const methodLabel = { sigma: 'sigma-clipping', mean: 'media', median: 'mediana' } as const;

$('run').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  const btn = $<HTMLButtonElement>('run');
  const prog = $<HTMLProgressElement>('progress');
  btn.disabled = true;
  prog.hidden = false;
  try {
    const t0 = performance.now();
    const res = await worker.run(
      runOptions(),
      Comlink.proxy((stage: string, p: number) => {
        prog.value = p;
        setStatus('run-status', `${stage}…`);
      }),
    );
    alignments = res.frames;
    refIndex = res.refIndex;
    renderGrid();
    const used = res.frames.filter((f) => f.used).length;
    setStatus('run-status', `Listo en ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
    const ch = res.chroma as Record<string, { dx: number; dy: number } | null> | null;
    $('summary').textContent =
      `${used} cuadro(s) apilado(s) con ${methodLabel[res.method]} en modo ${modeLabel[res.mode]}` +
      ` · ${res.w}×${res.h} px` +
      (res.method === 'sigma' ? ` · ${res.rejectedPct.toFixed(2)} % de muestras rechazadas` : '') +
      (ch?.r && ch?.b
        ? ` · aberración cromática corregida (R ${Math.hypot(ch.r.dx, ch.r.dy).toFixed(1)} px, B ${Math.hypot(ch.b.dx, ch.b.dy).toFixed(1)} px)`
        : '');
    $('step-result').hidden = false;
    await updatePreview();
    $('step-result').scrollIntoView({ behavior: 'smooth' });
  } catch (e) {
    setStatus('run-status', (e as Error).message, true);
  } finally {
    busy = false;
    btn.disabled = false;
    prog.hidden = true;
  }
});

// ---------- Paso 3: post-proceso y descarga ----------
const sliders = ['stretch', 'black', 'white', 'saturation', 'sharpen', 'sharpenRadius', 'gr', 'gg', 'gb'] as const;

function params(): PostParams {
  const v = (id: string) => Number($<HTMLInputElement>(id).value);
  return {
    neutralizeBg: $<HTMLInputElement>('neutral').checked,
    black: v('black'),
    white: v('white'),
    stretch: v('stretch'),
    saturation: v('saturation'),
    sharpen: v('sharpen'),
    sharpenRadius: v('sharpenRadius'),
    gains: [v('gr'), v('gg'), v('gb')],
  };
}

function syncOutputs() {
  for (const id of sliders) {
    const o = document.querySelector<HTMLOutputElement>(`output[data-for="${id}"]`);
    if (o) o.textContent = $<HTMLInputElement>(id).value;
  }
}

function draw(id: string, im: { w: number; h: number; data: Uint8ClampedArray }) {
  const cv = $<HTMLCanvasElement>(id);
  cv.width = im.w;
  cv.height = im.h;
  cv.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(im.data), im.w, im.h), 0, 0);
}

let previewPending = false, previewRunning = false;
async function updatePreview() {
  syncOutputs();
  if (previewRunning) { previewPending = true; return; }
  previewRunning = true;
  try {
    do {
      previewPending = false;
      const r = await worker.preview(params());
      draw('cv-stack', r.stack);
      draw('cv-ref', r.ref);
    } while (previewPending);
  } finally {
    previewRunning = false;
  }
}

for (const id of [...sliders, 'neutral']) $(id).addEventListener('input', updatePreview);
$('reset-post').addEventListener('click', () => {
  const d = defaultParams();
  const set = (id: string, v: number) => ($<HTMLInputElement>(id).value = String(v));
  set('stretch', d.stretch); set('black', d.black); set('white', d.white); set('saturation', d.saturation);
  set('sharpen', d.sharpen); set('sharpenRadius', d.sharpenRadius);
  set('gr', d.gains[0]); set('gg', d.gains[1]); set('gb', d.gains[2]);
  $<HTMLInputElement>('neutral').checked = d.neutralizeBg;
  updatePreview();
});

const split = $<HTMLInputElement>('split');
const applySplit = () => ($('ref-wrap').style.clipPath = `inset(0 ${100 - Number(split.value)}% 0 0)`);
split.addEventListener('input', applySplit);
applySplit();

async function download(depth: 8 | 16) {
  const btn = $<HTMLButtonElement>(depth === 16 ? 'dl16' : 'dl8');
  btn.disabled = true;
  const old = btn.textContent;
  btn.textContent = 'Generando…';
  try {
    const png = await worker.exportPNG(params(), depth);
    const url = URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `apilado-${depth}bits.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}
$('dl16').addEventListener('click', () => download(16));
$('dl8').addEventListener('click', () => download(8));
syncOutputs();
