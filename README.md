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

Abrí http://localhost:5173, arrastrá tus fotos (JPG/PNG o **RAW**) o un video (MP4) y seguí los 3 pasos:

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

## Fotos RAW

Se aceptan DNG (celulares en modo RAW/Pro) y los RAW de cámaras (CR2/CR3, NEF, ARW, RAF, ORF, RW2, PEF…).
Se decodifican en el navegador con [LibRaw](https://www.libraw.org/) compilado a WebAssembly
(`libraw-wasm`, ~1,4 MB, que solo se descarga si cargás un RAW).

- Se apilan como **datos lineales de 16 bits**: sin la reducción de ruido, el enfoque ni la compresión
  JPG del celular. Es la mejor opción para cielo profundo.
- **Media resolución** (superpíxel 2×2): unas 4 veces más rápido y con menos ruido por píxel. Conviene
  si tenés muchos cuadros o poca memoria.
- **Balance de blancos de la cámara:** el que registró el celular. Si lo desactivás, el color del cielo
  igual se neutraliza en el post-proceso.
- El **estiramiento automático** se calcula a partir del ruido del fondo, porque los datos lineales
  necesitan mucho más estiramiento que un JPG.
- **PNG 16 bits lineal:** exporta el apilado sin ningún ajuste, para seguir procesándolo en Siril o
  PixInsight.
- No mezcles RAW con JPG en el mismo apilado: la app te avisa si lo hacés.

Para generar DNG sintéticos de prueba (campo estelar con desplazamiento, rotación y escala conocidos):

```bash
node scripts/make-test-dng.mjs samples-raw 6
```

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
src/io/        extracción de cuadros de video y lectura RAW (LibRaw)
src/main.ts    interfaz
tests/         Vitest: datos sintéticos + muestras reales
```

## Consejos para mejores tomas

- Más cuadros es mejor: 20 fotos o más, o un video de 20–60 s.
- Usá el modo Pro/RAW del celular (DNG) con más exposición o ISO. Un fondo casi negro (por ejemplo 3/255)
  produce posterización y bloques JPG que el apilado solo corrige en parte.
- Bloqueá el enfoque y el zoom para que la escala no cambie entre tomas.
- Usá el archivo original, no una copia comprimida por mensajería.
