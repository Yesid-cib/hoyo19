# Hoyo 19 · beta

> **Versión beta.** El juego sigue en desarrollo: puede tener errores, y la jugabilidad y el aspecto pueden cambiar entre versiones.

**Jugar en línea:** https://yesid-cib.github.io/hoyo19/

Golf en primera persona en 3D que se juega en el navegador. Ves el campo desde los ojos de tu golfista y el ratón (o el dedo) es el palo.

## Cómo jugar

Juega en https://yesid-cib.github.io/hoyo19/ o abre `index.html` en un navegador moderno (Chrome, Edge, Firefox o Safari). Hace falta conexión a internet para cargar Three.js y las fuentes.

| Acción | Ordenador | Móvil |
|---|---|---|
| Cambiar la dirección | ← → | ◀ ▶ |
| Mirar al hoyo o a la diana | mantener Shift | mantener «Mirar al hoyo» |
| Swing | mantén pulsado, lleva el ratón a la derecha (backswing) y vuelve rápido a la izquierda por la misma línea | desliza a la derecha y vuelve rápido |
| Elegir palo | teclas 1 a 9 o la fila de palos | la fila de palos |
| Vista de ojos o aérea | V | botón «Vista» |
| Tarjeta o zonas de práctica | C | botón de arriba a la derecha |
| Cancelar el swing | Esc | — |

El backswing y la velocidad de bajada dan la distancia: si bajas lento, la bola sale baja y corta. Si no vuelves por la misma línea le pegas mal: pesado, fino, slice o hook.

## Modos

- **Partida**: de 1 a 4 jugadores por turnos, 9 o 18 hoyos, con el campo del día o uno nuevo. Juega primero quien está más lejos del hoyo.
- **Campo de práctica**: cancha de tiro con dianas de 50 a 250 yd, y green de práctica con zonas de putt, approach y búnker. Cuenta tus dianas, putts a la primera, up & down y salidas de arena salvadas.

## Detalles

- Vuelo simulado con resistencia del aire, efecto y viento; botes según la pendiente y rodada con la fricción de cada superficie (tee, fairway, rough, búnker, green).
- Greens con caídas: la línea negra del putt muestra por dónde irá la bola.
- Todo el juego está en un único archivo, `index.html`, hecho con Three.js r128.
