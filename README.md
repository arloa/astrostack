# AstroStack

Web app para **apilar fotos o video de un mismo objeto celeste** tomados con un celular a través de un
telescopio, para reducir el ruido y revelar detalle. Todo corre en el navegador: las imágenes no se suben
a ningún servidor.

## Uso local

Requisitos: Node.js 20 o superior.

```bash
npm install
npm run dev
```

Abrí http://localhost:5173, arrastrá tus fotos (JPG/PNG) o un video (MP4) y seguí los 3 pasos:

1. **Cargar:** cada cuadro se analiza (estrellas, FWHM, elongación, nitidez).
2. **Cuadros y opciones:** el modo se detecta solo (cielo profundo o Luna/planeta). Podés desmarcar
   cuadros, quedarte con el mejor X % y elegir el método de apilado.
3. **Resultado:** ajustá el estiramiento, los puntos negro y blanco, la saturación y el enfoque. Compará
   con la mejor foto usando el deslizador y descargá en PNG de 16 bits.

Otros comandos:

```bash
npm test          # tests (sintéticos + fotos reales de samples/ si existen)
npm run build     # versión estática en dist/ (se puede servir con `npm run preview`)
```

Para el test de regresión, copiá tus fotos de prueba en `samples/` (esa carpeta no se sube al repo).

## Cómo funciona

| Etapa | Cielo profundo | Luna / planeta |
|---|---|---|
| Calidad | estrellas ÷ (FWHM × elongación) | varianza del Laplaciano |
| Alineación | estrellas → emparejamiento RANSAC por pares → similitud (desplazamiento, rotación, escala) o polinomio de 2.º orden si hay ≥ 30 estrellas; rechazo de pares atípicos | centroide del disco + correlación de fase subpíxel (FFT) |
| Apilado | sigma-clipping ponderado por calidad (κ = 2) con ≥ 5 cuadros; si hay menos, media. También mediana | igual |
| Extras | recorte al área común, corrección de aberración cromática (R y B contra G) | recorte alrededor del objeto |

El apilado se hace en streaming (dos pasadas), así que no hace falta tener todos los cuadros en memoria.
El resultado se acumula en float32 y se exporta en PNG de 16 bits.

La decisión de cada algoritmo se tomó analizando fotos reales de M42 tomadas con celular. Los detalles
están en `docs/analisis-muestras.md`.

## Estructura

```
src/core/      algoritmos (TypeScript puro, sin DOM: testeables en Node)
src/workers/   Web Worker con el pipeline (comlink)
src/io/        extracción de cuadros de video
src/main.ts    interfaz
tests/         Vitest: datos sintéticos + muestras reales
```

## Consejos para mejores tomas

- Más cuadros es mejor: 20 fotos o más, o un video de 20–60 s.
- Usá el modo Pro/RAW del celular con más exposición o ISO. Un fondo casi negro (por ejemplo 3/255)
  produce posterización y bloques JPG que el apilado solo corrige en parte.
- Bloqueá el enfoque y el zoom para que la escala no cambie entre tomas.
- Usá el archivo original, no una copia comprimida por mensajería.
