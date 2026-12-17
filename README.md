# Hoyo 19 · beta

> **Versión beta.** El juego sigue en desarrollo: puede tener errores, y la jugabilidad y el aspecto pueden cambiar entre versiones.

**Jugar en línea:** https://hoyo19-uern.netlify.app

Golf en primera persona en 3D que se juega en el navegador. Ves el campo desde los ojos de tu golfista y el ratón (o el dedo) es el palo.

## Cómo jugar

Juega en https://hoyo19-uern.netlify.app o abre `index.html` en un navegador moderno (Chrome, Edge, Firefox o Safari). Hace falta conexión a internet para cargar Three.js y las fuentes.

Al abrir el juego aparece la pantalla de bienvenida: crea tu cuenta con tu nombre (o juega como invitado) y pasa al menú: **Jugar**, **Reto del día**, **Práctica** y **Mis estadísticas**, además de **Cómo se juega** y **Ajustes**.

| Acción | Ordenador | Móvil |
|---|---|---|
| Cambiar la dirección | ← → | ◀ ▶ |
| Mirar al hoyo o a la diana (no se golpea bien así: suéltalo antes del swing) | mantener Shift | mantener «Mirar al hoyo» |
| Vista del green (cuadrícula y caídas) | G | botón «Ver green» |
| Swing | mantén pulsado, lleva el ratón a la derecha (backswing) y vuelve rápido a la izquierda por la misma línea | desliza a la derecha y vuelve rápido |
| Elegir palo | teclas 1 a 9 o la fila de palos | la fila de palos |
| Vista de ojos o aérea | V | botón «Vista» |
| Mulligan (si las reglas lo permiten) | M | botón «Mulligan» |
| Tarjeta, ajustes y salir al menú, o zonas de práctica | C | botón de arriba a la derecha |
| Cancelar el swing | Esc | — |

El backswing y la velocidad de bajada dan la distancia: si bajas lento, la bola sale baja y corta. Si no vuelves por la misma línea le pegas mal: pesado, fino, slice o hook. Un punto amarillo en la fila de palos marca el palo recomendado para la distancia.

## Modos

- **Partida**: de 1 a 4 jugadores por turnos, 3, 9 o 18 hoyos, con el campo del día o uno nuevo. Juega primero quien está más lejos del hoyo. Eliges la dificultad de los hoyos (variada, fácil, medio o difícil) y si el clima es variado o despejado.
- **Reglas** (en «Nueva vuelta»): salida de atrás, normal o adelantada; de 0 a 3 mulligans por jugador (repiten el último golpe sin contarlo); putts cortos dados (hasta 0,6 o 1,2 yd: cuentan un golpe y terminan el hoyo); y juego neto con hándicap, que da golpes en los hoyos más difíciles y gana el menor resultado neto.
- **Reto del día**: un hoyo y un objetivo (par o birdie), el mismo para todos ese día. Se puede repetir; con cuenta se guardan los intentos y la racha de días seguidos.
- **Campo de práctica**: cancha de tiro con dianas de 50 a 250 yd, y green de práctica con zonas de putt, approach y búnker. Cuenta tus dianas, putts a la primera, up & down y salidas de arena salvadas.

## Cuenta y estadísticas

La cuenta se guarda **en este dispositivo** (en el almacenamiento del navegador); se pueden tener varias y cambiar entre ellas. Guarda:

- Vueltas jugadas, hoyos, récord personal en 3, 9 y 18 hoyos y las últimas 30 vueltas.
- Resultado por hoyo (eagle, birdie, par, bogey…), fairways desde el tee, greens en regulación, putts por hoyo, drive más largo, putt más largo y hoyos en uno.
- Un hándicap estimado a partir de las mejores vueltas de 9 hoyos o más (como el oficial, pero adaptado al juego).
- La racha del reto del día y 16 logros.

Desde «Mis estadísticas» se puede **exportar** la cuenta a un archivo y **importarla** en otro dispositivo, o borrarla.

## Ajustes

- Cámara durante el golpe: desde los ojos o siguiendo la bola.
- Recorrido del swing: largo, normal o corto (cuánto hay que mover el ratón o el dedo).
- Calidad gráfica: automática, ahorro (más fluido y el móvil se calienta menos) o alta.
- Sonido y vibración al golpear (en los móviles que la tienen).

## El putt

- La fuerza del putt crece con el cuadrado del backswing: los putts cortos usan buena parte del recorrido y se dosifican mejor.
- Sobre la línea del swing aparecen marcas con las yardas que rueda la bola en un green llano (1, 3, 6, 10, 15, 20 y 28 yd).
- El juego «lee» el putt rodando la bola sobre el green real: la etiqueta dice la distancia, si es cuesta arriba o abajo, **cómo juega** (la fuerza que hace falta con esa pendiente) y **cuánto cae** a la derecha o a la izquierda. La marca amarilla del backswing ya tiene en cuenta la pendiente. Si la bandera no se ve, la lectura aparece encima de los controles.

## Detalles

- Vuelo simulado con resistencia del aire, efecto y viento; botes según la pendiente y rodada con la fricción de cada superficie (tee, fairway, rough, búnker, green).
- Hoyos de formas distintas (recto, dogleg, dogleg cerrado, en S, curva, lago al lado, agua cruzando, lago al frente, green isla, búnkers) y en tres niveles: fácil, medio y difícil, que cambian el ancho del fairway, los búnkers, el agua, los árboles, las colinas y lo rápidos y movidos que son los greens.
- Tres salidas en cada hoyo, con marcas azules (atrás), blancas (normal) y rojas (adelantada).
- Clima variable: despejado, nublado, ventoso, lluvia, tormenta (con relámpagos), niebla y atardecer. Afecta al viento, a la rodada y al bote de la bola.
- Greens con caídas. Al potear se ve una cuadrícula sobre el green y la vista del green (G) muestra flechas que apuntan cuesta abajo.
- Greens y búnkers de contorno irregular. Lo que se ve es lo que cuenta: el dibujo, el relieve y las reglas usan el mismo borde.
- Golfista hecho con formas sencillas (cabeza redonda, torso cilíndrico, brazos y piernas de tubo, manos esféricas), con polo, gorra, cinturón y zapatos, y las articulaciones unidas sin cortes.
- Sombras de los árboles y de los golfistas según el sol de cada clima, césped con relieve y marcas de siega, matas que mueve el viento, búnkers con labio y agua que refleja el cielo y los árboles.
- Vibración al golpear (distinta si el golpe sale mal), un toque al llegar al backswing objetivo y otro al llegar al 100 %.
- En móviles el juego dibuja menos píxeles y un sombreado más ligero, y cuando nada se mueve baja a unos 30 fotogramas por segundo para gastar menos batería. En ordenador la calidad baja sola si el equipo no llega a unos 45 fotogramas por segundo.
- Con la cabeza arriba (mirando el hoyo) el golpe sale mal.
- Todo el juego está en un único archivo, `index.html`, hecho con Three.js r128. No hay modelos ni imágenes que descargar: las texturas y las figuras se generan al arrancar.
