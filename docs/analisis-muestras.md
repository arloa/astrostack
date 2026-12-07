# Etapa 0 — Análisis de las imágenes de test (5 fotos de M42, Nebulosa de Orión)

## Datos de entrada
- 5 JPG de 1506×2000 px, **sin EXIF**. Probablemente el chat las redujo al subirlas; los originales del
  celular suelen ser de unos 3024×4032.
- Fondo **muy oscuro**: la mediana es 3,5/255 y el ruido equivale a 1 nivel digital. Eso significa
  posterización de 8 bits y bloques JPG de 8×8 bien visibles al estirar el histograma.
- Saturación mínima (0,02 % de los píxeles, solo en el núcleo de las estrellas brillantes).
- Aberración cromática: las estrellas tienen bordes rojo y azul desplazados.

## Por cuadro
| Foto | Estrellas | FWHM (px) | Elongación | Desplaz. vs ref (px) | Rotación | Escala | Residuo (px) | Calidad |
|---|---|---|---|---|---|---|---|---|
| 1 | 83 | 5,95 | 1,36 | (14,1; 29,7) | 0,002° | 1,0041 | 1,18 | 10,3 |
| 2 | 92 | 5,78 | 1,39 | (10,6; 21,6) | 0,002° | 1,0029 | 1,20 | 11,5 |
| 3 | 96 | 5,91 | 1,34 | (6,4; 13,0) | 0,011° | 1,0029 | 1,07 | 12,1 |
| 4 | 75 | 6,55 | 1,48 | (−6,0; −5,1) | 0,010° | **1,0139** | 1,30 | **7,7 (peor)** |
| 5 | 86 | 6,03 | **1,15** | referencia | — | — | — | **12,4 (mejor)** |

Calidad = estrellas / (FWHM × elongación).

## Apilado de prueba (alineación por estrellas + transformación de similitud)
| Método | Ruido del fondo | FWHM | Estrellas detectadas |
|---|---|---|---|
| Mejor foto individual | 1,48 | 6,03 | 86 |
| Media (5) | **0,84** | 6,01 | 114 |
| Mediana (5) | 0,91 | 5,99 | 106 |
| Sigma-clipping κ=2 (5) | 0,86 | **5,57** | 106 |
| Media de las 4 mejores | 0,89 | 5,77 | 114 |

- El ruido baja ×1,77 (el ideal sería √5 ≈ 2,24). La diferencia se debe a la cuantización de 8 bits y a la
  compresión JPG.
- Al apilar desaparecen la posterización y los bloques JPG. La estructura de la nebulosa se ve mucho más
  limpia (ver `comparacion_nebulosa.png`).

## Conclusiones → cambios en los algoritmos
1. **Modo cielo profundo por estrellas: confirmado.** Hay de 75 a 96 estrellas por foto, y el
   emparejamiento con RANSAC sobre pares de estrellas encontró de 60 a 74 correspondencias sin errores.
2. **La transformación debe incluir la escala.** La rotación es despreciable (0,01°), pero la escala varía
   hasta un 1,4 % entre fotos (zoom digital o reenfoque del celular). Se usa una transformación de similitud
   (desplazamiento + rotación + escala), no una rígida.
3. **Opción de corrección de distorsión:** un polinomio de 2.º orden baja el residuo de ~1,2 a ~0,9 px.
   Conviene usarlo cuando haya ≥ 30 estrellas emparejadas; el de 3.er orden sobreajusta.
4. **Puntuación de calidad:** la varianza del Laplaciano **no sirve** acá (puntuó alto a la foto 4, que
   está movida). En cielo profundo se usa estrellas / (FWHM × elongación), que identifica bien la peor foto.
   El Laplaciano queda solo para el modo planetario.
5. **Detección de estrellas:** restar un fondo suavizado (filtro de 51 px) es necesario para que la
   nebulosa no genere detecciones falsas. Umbral de 8σ sobre el residuo.
6. **Apilado:** el sigma-clipping (κ=2) da las estrellas más finas, así que queda como opción por defecto
   cuando hay ≥ 5 cuadros. Con menos de 5 se usa la media. La mediana queda como opción (más ruido).
   Además se agrega **ponderación por calidad**.
7. **Acumular en float32 y exportar en PNG de 16 bits** para no volver a cuantizar el resultado.
8. **Nueva opción: corregir la aberración cromática** alineando los canales R y B contra G.
9. **Datos de entrada:** la mejor mejora vendrá de la toma. Sugerencias para el usuario:
   - usar los archivos originales en lugar de los subidos al chat;
   - si el celular lo permite, modo Pro/RAW (DNG) con más exposición o ISO;
   - más fotos: 20 o más, o un video.
