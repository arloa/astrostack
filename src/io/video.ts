/**
 * Extrae cuadros de un video (MP4/MOV/WebM que el navegador pueda reproducir) como PNG sin pérdida.
 * Se distribuyen uniformemente a lo largo del video, hasta `maxFrames`.
 */
export async function extractFrames(
  file: File,
  maxFrames: number,
  onProgress?: (done: number, total: number) => void,
): Promise<{ name: string; blob: Blob }[]> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await new Promise<void>((res, rej) => {
      video.onloadedmetadata = () => res();
      video.onerror = () => rej(new Error('El navegador no puede leer este video (probá MP4 H.264).'));
    });
    const dur = video.duration;
    if (!isFinite(dur) || dur <= 0) throw new Error('Duración de video inválida.');
    const estFps = 30;
    const total = Math.max(1, Math.min(maxFrames, Math.floor(dur * estFps)));
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d')!;
    const base = file.name.replace(/\.[^.]+$/, '');
    const out: { name: string; blob: Blob }[] = [];
    for (let k = 0; k < total; k++) {
      const t = ((k + 0.5) / total) * dur;
      await new Promise<void>((res) => {
        video.onseeked = () => res();
        video.currentTime = Math.min(t, dur - 0.001);
      });
      ctx.drawImage(video, 0, 0);
      const blob = await new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), 'image/png'));
      out.push({ name: `${base}#${String(k + 1).padStart(3, '0')}`, blob });
      onProgress?.(k + 1, total);
    }
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}
