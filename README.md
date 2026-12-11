# Hoyo 19 · beta

> **Versión beta.** El juego sigue en desarrollo: puede tener errores, y la jugabilidad y el aspecto pueden cambiar entre versiones.

**Jugar en línea:** https://hoyo19-uern.netlify.app

Golf en primera persona en 3D que se juega en el navegador. Ves el campo desde los ojos de tu golfista y el ratón (o el dedo) es el palo.

## Cómo jugar

Juega en https://hoyo19-uern.netlify.app o abre `index.html` en un navegador moderno (Chrome, Edge, Firefox o Safari). Hace falta conexión a internet para cargar Three.js y las fuentes.

| Acción | Ordenador | Móvil |
|---|---|---|
| Cambiar la dirección | ← → | ◀ ▶ |
| Mirar al hoyo o a la diana (no se golpea bien así: suéltalo antes del swing) | mantener Shift | mantener «Mirar al hoyo» |
| Vista del green (cuadrícula y caídas) | G | botón «Ver green» |
| Swing | mantén pulsado, lleva el ratón a la derecha (backswing) y vuelve rápido a la izquierda por la misma línea | desliza a la derecha y vuelve rápido |
| Elegir palo | teclas 1 a 9 o la fila de palos | la fila de palos |
| Vista de ojos o aérea | V | botón «Vista» |
| Tarjeta o zonas de práctica | C | botón de arriba a la derecha |
| Cancelar el swing | Esc | — |

El backswing y la velocidad de bajada dan la distancia: si bajas lento, la bola sale baja y corta. Si no vuelves por la misma línea le pegas mal: pesado, fino, slice o hook.

## Modos

- **Partida**: de 1 a 4 jugadores por turnos, 9 o 18 hoyos, con el campo del día o uno nuevo. Juega primero quien está más lejos del hoyo. Eliges la dificultad de los hoyos (variada, fácil, medio o difícil) y si el clima es variado o despejado.
- **Campo de práctica**: cancha de tiro con dianas de 50 a 250 yd, y green de práctica con zonas de putt, approach y búnker. Cuenta tus dianas, putts a la primera, up & down y salidas de arena salvadas.

## Detalles

- Vuelo simulado con resistencia del aire, efecto y viento; botes según la pendiente y rodada con la fricción de cada superficie (tee, fairway, rough, búnker, green).
- Hoyos de formas distintas (recto, dogleg, dogleg cerrado, en S, curva, lago al lado, agua cruzando, lago al frente, green isla, búnkers) y en tres niveles: fácil, medio y difícil, que cambian el ancho del fairway, los búnkers, el agua, los árboles, las colinas y lo rápidos y movidos que son los greens.
- Clima variable: despejado, nublado, ventoso, lluvia, tormenta (con relámpagos), niebla y atardecer. Afecta al viento, a la rodada y al bote de la bola.
- Greens con caídas. Al potear se ve una cuadrícula sobre el green y la vista del green (G) muestra flechas que apuntan cuesta abajo; al lado del hoyo se indica la distancia y si es cuesta arriba o abajo.
- Con la cabeza arriba (mirando el hoyo) el golpe sale mal.
- Todo el juego está en un único archivo, `index.html`, hecho con Three.js r128.
