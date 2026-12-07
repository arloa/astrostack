/** Imagen RGB en coma flotante (0..1), canales planos. */
export interface RGBImage {
  w: number;
  h: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

export interface Star {
  x: number;
  y: number;
  flux: number;
  /** FWHM aproximado (px) a partir de los momentos de segundo orden. */
  fwhm: number;
  /** Relación entre eje mayor y menor (1 = redonda). */
  elong: number;
  /** Ángulo del eje mayor (grados). */
  angle: number;
}

export type Mode = 'deep' | 'planetary';

/** Resultado del análisis de un cuadro (independiente del modo). */
export interface FrameInfo {
  index: number;
  name: string;
  w: number;
  h: number;
  stars: Star[];
  nStars: number;
  /** Mediana de FWHM de las 15 estrellas más brillantes. */
  fwhm: number;
  /** Mediana de elongación de las 15 estrellas más brillantes. */
  elong: number;
  /** Nitidez (Laplaciano) alrededor del objeto brillante; útil en planetas/Luna. */
  sharpness: number;
  /** Centroide del objeto brillante principal. */
  centroid: [number, number];
  /** Área (px) del objeto brillante principal. */
  brightArea: number;
  /** Modo sugerido por este cuadro. */
  modeGuess: Mode;
}

export type FrameSummary = Omit<FrameInfo, 'stars'>;

export function newImage(w: number, h: number): RGBImage {
  const n = w * h;
  return { w, h, r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n) };
}
