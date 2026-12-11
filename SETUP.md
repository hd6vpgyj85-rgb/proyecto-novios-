# Nuestro Mapa — Guía de instalación

App de mapa para parejas: dejan recuerdos (foto, nota, canción) en lugares que visitan juntos y se mandan "misiones" (encargos de la vida real) con notificación push y ruta en el mapa.

Usa **Supabase** (gratis, sin tarjeta) como base de datos y tiempo real, y **GitHub Pages** para publicar el sitio.

## 1. Crear el proyecto en Supabase

1. Entra a https://supabase.com y crea una cuenta (no pide tarjeta en el plan gratis).
2. Crea un nuevo proyecto. Elige una contraseña para la base de datos y guárdala.
3. Espera a que termine de aprovisionarse (1-2 minutos).

## 2. Crear las tablas

0. Primero ve a **Authentication → Sign In / Providers** y activa **Allow anonymous sign-ins**. Dale **Save**. Cada teléfono recibe una sesión anónima e invisible: no hay que crear cuentas ni contraseñas.
1. En el panel del proyecto, ve a **SQL Editor**.
2. Abre el archivo `supabase/schema.sql` de este repositorio, copia todo su contenido y pégalo ahí.
3. Dale **Run**.

## 3. Crear el bucket de fotos

1. Ve a **Storage** → **New bucket**.
2. Nombra el bucket exactamente `memories`.
3. Déjalo **privado** (no actives **Public bucket**). La app pide links temporales que caducan en una hora.
4. Las políticas de acceso ya quedaron creadas por el SQL del paso anterior.

## 4. Conectar la app con tu proyecto

1. En Supabase ve a **Project Settings → API**.
2. Copia **Project URL** y **anon public key**.
3. Abre `config.js` en este repositorio y reemplaza:

```js
window.NP_CONFIG = {
  SUPABASE_URL: "https://TU-PROYECTO.supabase.co",
  SUPABASE_ANON_KEY: "TU-ANON-KEY-AQUI",
  VAPID_PUBLIC_KEY: "BFuo71h7dAYncMYCXrrJbIfBLU37CBQ8pPlR6nFn6jdf5dk95zncDitHdKDBqVJWQmRLWb5KO2Jf0WG0unhAqWo"
};
```

con tu URL y tu anon key. La llave pública VAPID ya viene lista (ver paso 5), no la cambies a menos que generes unas nuevas.

## 5. Notificaciones push (llaves VAPID)

La llave **pública** ya está en `config.js`. La llave **privada** correspondiente se entregó por separado y nunca debe subirse al repositorio: solo se usa en el paso 7 como secreto de Supabase.

Si quieres generar tu propio par nuevo:

```bash
npx web-push generate-vapid-keys --json
```

Pon la pública en `config.js` y en el paso 7, y la privada solo en el paso 7.

## 6. Crear la función que envía las notificaciones

Desde el panel de Supabase, sin instalar nada:

1. Ve a **Edge Functions → Deploy a new function → Via Editor**.
2. Nómbrala exactamente `send-push`.
3. Borra el código de ejemplo, pega el contenido de `supabase/functions/send-push/index.ts` y dale **Deploy function**.
4. Entra a la función → **Details** y apaga **Verify JWT with legacy secret** (o "Enforce JWT verification"). Guarda.

`SUPABASE_URL` y la service role key ya vienen incluidas en todas las funciones; no hace falta configurarlas.

## 7. Secretos de la función

Ve a **Edge Functions → Secrets** y agrega estos tres:

| Nombre | Valor |
|---|---|
| `VAPID_PUBLIC_KEY` | `BFuo71h7dAYncMYCXrrJbIfBLU37CBQ8pPlR6nFn6jdf5dk95zncDitHdKDBqVJWQmRLWb5KO2Jf0WG0unhAqWo` |
| `VAPID_PRIVATE_KEY` | tu llave privada VAPID (nunca en el repositorio) |
| `VAPID_SUBJECT` | `mailto:tu-correo@ejemplo.com` |

### Alternativa con la terminal

```bash
npm install -g supabase
supabase login
supabase link --project-ref TU-PROJECT-REF
supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:tu-correo@ejemplo.com
supabase functions deploy send-push --no-verify-jwt
```

## 8. Conectar la base de datos con la función (Database Webhooks)

1. En Supabase ve a **Database → Webhooks → Create a new hook**.
2. Crea uno para la tabla `missions`, eventos **Insert** y **Update**, tipo **Supabase Edge Functions**, apuntando a la función `send-push`, método **POST**.
3. Crea otro igual para la tabla `memories`, evento **Insert**.
4. Crea otro para la tabla `dates`, eventos **Insert** y **Update** (avisos de citas).
5. Crea otro para la tabla `snaps`, evento **Insert** (instantáneas y mensajes de la racha).

En el panel nuevo de Supabase los webhooks están en **Integrations → Database Webhooks**.

Con esto, cada vez que se crea o completa una misión, o se guarda un recuerdo, la función manda la notificación push al celular correspondiente.

## 8.1 Recordatorios automáticos (buenos días, buenas noches y "Un día como hoy")

Estas notificaciones no dependen de que alguien haga algo en la app: las manda una tarea programada que corre cada 15 minutos.

1. Ve a **SQL Editor**.
2. Copia todo el contenido de `supabase/cron.sql`, pégalo y dale **Run**.

Si usas otro proyecto de Supabase, cambia en ese archivo la URL `https://kjennjqfusieqgiomlrw.supabase.co` por la tuya antes de correrlo. Para revisarla después: **Integrations → Cron**, ahí aparece la tarea `np-tick`.

Qué manda:

- **Buenos días / Buenas noches:** a la hora que cada quien elija en **Ajustes → Recordatorios**. En la noche, si todavía no mandaste tu chispa del día, el aviso te recuerda que no pierdan la racha.
- **Un día como hoy:** a las 10 a.m. (hora de Juárez), si algún recuerdo cumple meses (durante el primer año) o años ese día. Al tocarla, el mapa vuela a ese lugar.

## 9. Publicar en GitHub Pages

1. Sube este repositorio a GitHub (rama `main`).
2. Ve a **Settings → Pages** del repositorio.
3. En **Source**, elige la rama `main` y la carpeta `/ (root)`.
4. Guarda. En un par de minutos la app estará en `https://tu-usuario.github.io/tu-repo/`.

## 10. Usarla

1. Uno de los dos abre el link y toca **Crear nuestro código**. Le llega un código de 6 caracteres.
2. Se lo manda a su pareja por WhatsApp o como quiera.
3. La otra persona abre el mismo link, toca **Ingresar código** y lo escribe.
4. Listo: ya comparten el mismo mapa.
5. Cada quien debe entrar a **Ajustes** y activar las notificaciones push la primera vez.
6. Toca cualquier restaurante, café, plaza, cine o parque del mapa para dejar un recuerdo, pedir una misión o agendar una cita en ese lugar.
7. Las citas se ven en el botón del calendario. La pareja invitada puede aceptarla o decir que no puede, y cualquiera la puede agregar a Google Calendar o al calendario del teléfono.
8. **Racha:** el botón de la flama (abajo a la izquierda) abre la racha. Un día cuenta cuando los dos se envían al menos una chispa: una instantánea (foto que se ve una sola vez y se borra) o un mensaje. Si un día alguno no envía nada, la racha vuelve a cero.
9. Toca la foto de un recuerdo para verla en grande (doble toque para acercar, desliza hacia abajo para cerrar).
10. **Nosotros** (botón de cuadritos arriba a la derecha) reúne la galería, los logros, la wishlist, la ruleta de cita y los ajustes.
11. **Mapa por descubrir:** la primera vez la app les pregunta cómo quieren su mapa. En modo descubrir, Juárez empieza a oscuras y cada lugar donde dejan un recuerdo o tienen una cita se ilumina; arriba a la izquierda ven el porcentaje de ciudad explorada. Se puede prender o apagar en **Ajustes → Mapa por descubrir** y cambia para los dos.
12. **Logros:** se desbloquean solos (primer recuerdo, 10 restaurantes, rachas de 7, 30 y 100 días, 5 cines, etc.) con una animación en los dos teléfonos.
13. **Ruleta de cita:** desde Nosotros o desde Citas. Eligen tipo de lugar y distancia, giran, y con un toque agendan la cita en el lugar que salió.
14. **Wishlist:** al tocar un lugar del mapa, **Guardar en wishlist**. Aparece con una estrella en el mapa; cuando vayan, **Ya fuimos** la marca como cumplida y les abre el recuerdo.
15. **Notas de voz:** se pueden agregar a un recuerdo o mandar como chispa de la racha (botón **Voz**).
16. **Galería:** dos vistas. **Fotos** muestra todas las fotos de sus recuerdos ordenadas por mes. **Álbum por ciudad** arma una página por cada ciudad donde dejaron una foto (por ejemplo "Veracruz") con sus fotos tipo polaroid, el rango de fechas y un botón para ver esa ciudad en el mapa; se cambia de página deslizando o con las flechas. Al abrir una foto, el botón del pin los lleva a ese lugar del mapa.
17. **Instantáneas:** el montoncito de fotos sobre la flama abre la cámara. Puedes escribir un texto antes, y la foto se envía al tomarla (tienes 4 segundos para **Deshacer**). Tu pareja la ve una sola vez y desaparece; si no la abre en 24 horas, expira. Al verla puede reaccionar, responder con texto o con otra instantánea. Cuando te llega una, el montoncito brilla y muestra cuántas tienes sin ver. Las que tú envías quedan en **Nosotros → Instantáneas**, un archivo que solo tú ves en tu celular durante un año, con un **recap** en mini video. Desde ahí también puedes deshacer el envío de una que todavía no ha abierto.
18. **Nivel de pareja:** junto a su nombre aparece su nivel con corazones. Ganan puntos de amor así: +25 por cada lugar nuevo que descubren juntos (los recuerdos a menos de 150 m cuentan como el mismo lugar), +10 por cada día de racha y +30 extra por cada 7 días seguidos, y +15 por cada misión confirmada (cuentan hasta 3 por día). Al llenar 5 corazones suben de nivel y cada nivel cuesta más: el nivel 2 sale en unos días y la leyenda toma varios meses. Cada nivel tiene su propio corazón animado (brote, chispa, doble, candado, alado, cristal, brújula, fuego, oro y legendario). Tócalo para ver el detalle y la colección de corazones por desbloquear.
19. **Confirmar misiones:** cuando alguien completa una misión, a quien la pidió le llega un aviso para **Confirmar** o decir **Todavía no**. Solo las confirmadas suman al nivel.
20. **Ubicación en vivo:** el botón de personitas del mapa (abajo a la derecha) abre **Ubicación en vivo**. Activa **Compartir mi ubicación** y tu pareja te verá en el mapa con tu inicial; cuando los dos la comparten se ven mutuamente, con distancia, **Cómo llegar** y **Ver a los dos**. Solo se actualiza mientras la app está abierta: si pasan unos minutos sin actualizarse, el marcador se ve gris con la hora de la última vez. También se apaga en **Ajustes → Compartir mi ubicación**.
21. **Sin notificaciones con la app abierta:** mientras la app está abierta en pantalla no llegan notificaciones al celular de esa persona; los avisos se ven dentro de la app. Al cerrarla o cambiar de app vuelven a llegar normalmente (puede tardar hasta 40 segundos). Requiere correr de nuevo `supabase/schema.sql` (crea la tabla `presence`) y volver a desplegar `send-push`.
22. **Al volver a la app:** cuando la abres desde segundo plano se actualiza sola con lo que hizo tu pareja mientras no estabas (recuerdos, misiones, citas, mensajes, racha y ubicación), sin recargar. Si publicaste una versión nueva del sitio, aparece un aviso para actualizar con un toque.
23. **Permisos de una sola vez:** para que el celular no pida ubicación, cámara y micrófono cada vez, en iPhone ve a **Ajustes → Apps → Safari → Configuración de sitios web** y pon **Ubicación**, **Cámara** y **Micrófono** en **Permitir**. También puedes hacerlo solo para la app: en Safari toca **aA → Configuración del sitio web**. En Android (Chrome) se recuerdan solos al aceptarlos.
24. Para desvincularse: **Ajustes → Desvincular pareja**. Se cierra el mapa en los dos teléfonos y se borran los recuerdos, fotos, notas de voz, misiones, citas, wishlist, instantáneas y ubicaciones de esa pareja.
25. **Fechas importantes** (en Nosotros): pongan la fecha en que empezaron y verán cuántos días llevan juntos (con años, meses y días). Agreguen cumpleaños (el suyo, el de su pareja o el de alguien más) y cualquier otra fecha. A los dos les llega aviso una semana antes, un día antes y el mismo día; cada mes, el día que cumplen meses, les llega "Feliz mesiversario".
26. **Cápsulas del tiempo** (en Nosotros): escriban una carta, agreguen una foto si quieren y elijan el día en que se abre (en 1 mes, 6 meses, 1 año, su próximo aniversario, 14 de febrero o cualquier fecha). Hasta ese día nadie puede leerla ni ver la foto, ni quien la escribió: la base de datos no la entrega antes de tiempo. A la pareja le llega aviso cuando se sella una, y a los dos cuando ya se puede abrir. Quien la selló puede romperla antes de tiempo.
27. **Su año juntos** (en Nosotros): un recap tipo historias con su año: recuerdos, su primer recuerdo con foto, ciudades donde dejaron recuerdos, el lugar al que más volvieron, misiones cumplidas, su racha más larga, citas, wishlist y mensajes. Toquen a la derecha para avanzar y a la izquierda para regresar. **Compartir** crea una imagen de esa tarjeta para mandarla por WhatsApp o subirla a historias (en computadora se descarga). En la primera tarjeta pueden elegir otro año. En enero muestra el año anterior.
28. **Retos del mes** (en Nosotros): cada mes les tocan 3 retos distintos (por ejemplo "Visiten 3 cafés nuevos", "Una semana encendida" o "Banda sonora") con su barra de avance. Cada reto cumplido se celebra y, si completan los 3 antes de que termine el mes, ganan la insignia de temporada de ese mes. Abajo ven su colección de insignias de meses anteriores. Los retos se calculan con lo que ya guardan en la app, no necesitan nada extra.
29. **Sus salidas** (en Nosotros): cuando guardan recuerdos en varios lugares el mismo día (por ejemplo café, parque, cine y tacos), la app arma solita el recorrido de esa salida. Al abrirlo se dibuja la ruta en el mapa con cada parada numerada; pueden avanzar lugar por lugar, deslizar la tarjeta o tocar reproducir para que el mapa los lleve por toda la cita. Lo que guarden después de medianoche y antes de las 5 a.m. cuenta como la misma salida. También aparece el botón "Ver el recorrido de ese día" dentro de cada recuerdo que forme parte de una salida.
30. **Modo sin conexión**: si se quedan sin señal (en un parque, en carretera, en un sótano), pueden seguir guardando recuerdos con foto, nota, audio o canción. Quedan en el teléfono con un pin punteado y arriba aparece "Sin conexión · N por subir". En cuanto vuelve la señal se suben solos, con la hora en que los guardaron, y su pareja los ve. Tocando el pin pendiente pueden reintentar o descartarlo. La app también abre sin internet mostrando el último mapa que vieron, con sus recuerdos, misiones y citas, y las zonas del mapa que ya habían visto. La primera vez que abran esta versión necesita señal para guardar todo en el teléfono.
31. **Bloqueo con PIN, Face ID o huella** (Ajustes → Privacidad): cada quien puede ponerle un PIN de 4 números a la app en su teléfono. Si el teléfono lo permite, también pueden entrar con Face ID, Touch ID o huella. Eligen si se pide siempre que vuelven a la app o después de 1 o 5 minutos fuera (no se bloquea mientras eligen una foto). Tras 5 intentos fallidos hay que esperar 30 segundos, y el tiempo aumenta si siguen fallando. Si alguien olvida su PIN, en la pantalla de bloqueo toca **Olvidé mi PIN** y escribe el código de pareja para quitarlo. El PIN se guarda cifrado solo en ese teléfono.
32. **Videos en recuerdos**: al dejar un recuerdo, toquen el recuadro y elijan una foto o un video (de la galería o grabándolo en ese momento). Los videos pueden durar hasta 30 segundos; si el video es más largo, aparece una barra para elegir qué 30 segundos guardar. Antes de subirlo, la app lo comprime a 720p (unos 3 a 8 MB por video) y le saca una portada. Mientras se prepara, el botón muestra el avance, así que no cierren la app hasta que termine. Los videos se ven dentro del recuerdo y en la Galería con un botón de play. También se pueden guardar sin señal y se suben solos después. Requiere correr de nuevo `supabase/schema.sql`: crea las columnas del video y, si su bucket `memories` tiene lista de tipos de archivo permitidos, le agrega los de video y sube el tamaño máximo a 50 MB.
33. **Borrar y liberar espacio**: dentro de cada recuerdo, abajo, está **Borrar o quitar archivos**. Ahí pueden quitar solo la foto, el video o la nota de voz (el recuerdo se queda en el mapa con lo demás) o borrar el recuerdo completo. Para ver todo junto: **Ajustes → Espacio → Liberar espacio**. Muestra todos sus videos, fotos y notas de voz (también las del chat) ordenados de más pesado a más ligero, con filtros por tipo. Elijan los que quieran, toquen **Borrar** y luego otra vez para confirmar. También aparecen los archivos que se quedaron a medias por una subida que falló, para que no ocupen espacio. Cuando el espacio está casi lleno, el aviso se puede tocar y abre esta pantalla directo. Todo lo que se borra desaparece en los dos teléfonos.
34. **Fotos y videos protegidos**: dentro de la app nadie puede guardar una foto o un video manteniéndolo presionado, con clic derecho ni arrastrándolo, y los videos no muestran la opción de descargar. Cuando la app pasa a segundo plano, las fotos y videos se ponen borrosos para que no se vean en el selector de apps. Para descargar: **Ajustes → Privacidad → Pedir permiso para descargar**. A la otra persona le llega un aviso y elige **Permitir por 24 horas**, **Permitir siempre** o **No permitir**. Con permiso aparece el botón de descarga al abrir una foto o un video. Cualquiera de los dos puede quitar el permiso cuando quiera desde la misma sección. Una página web no puede bloquear las capturas de pantalla del teléfono: esto evita guardar y descargar desde la app, pero no impide una captura. Requiere correr de nuevo `supabase/schema.sql` y volver a desplegar la función `send-push` (para los avisos del permiso).
35. **Mascota de racha**: junto al botón de la racha aparece un huevo. Tóquenlo para adoptarlo: le ponen nombre y color. Cada uno le da de comer una vez al día con **Darle de comer**; cuando los dos lo hacen el mismo día, nace y después crece un día más (Bebé, Pequeño a los 7 días, Grande a los 30 y Leyenda a los 100). Si un día no lo cuidan los dos se pone triste, y si pasan dos días o más se enferma; se recupera en cuanto los dos le vuelven a dar de comer. Darle de comer también cuenta para la racha. Al tocarlo le hacen mimos. Con los días desbloquean accesorios (moño, lentes, bufanda, flor, gorrito y corona) y pueden ponerle varios a la vez: uno en la cabeza, uno en la cara y uno en el cuello. Además pueden **pintar sus propios accesorios**: en **Pintados por ustedes**, toquen **Pintar uno**, dibujen encima de la mascota con el dedo (colores, tres grosores, bote de pintura para rellenar figuras cerradas, borrador, deshacer y ocultar la mascota; pellizquen con dos dedos o usen los botones + y − para acercar hasta 5× y pintar detalles) y al guardar se le pone justo donde lo pintaron; le llega también a la pareja. Pueden tener hasta 24 pintados y ponerle 3 a la vez; cualquiera de los dos puede borrarlos. La mascota tiene un escenario que cambia con la hora del día (día, tarde y noche) y con su ánimo, y un camino que muestra sus etapas. Pueden cambiarle el color o el nombre cuando quieran. Cuando uno le da de comer, al otro le llega un aviso, y a las 6 de la tarde llega un recordatorio si todavía no le das de comer (si tienen activado el recordatorio de buenas noches, el aviso va incluido en ese). Requiere correr de nuevo `supabase/schema.sql` y volver a desplegar `send-push`.
36. **Regalos**: en **Nosotros → Regalos** hay 27 regalos animados: de amor (corazón con listón, rosa, carta de amor, caja de regalo, ramo de flores, anillo, diamante), de comida (helado, palomitas, café, pastel, tacos, sushi), de ocasiones (globos, champaña, boleto de cine, luna, fuegos artificiales, avión, estrella fugaz) y peluches (osito, patito, gatito, perrito, conejita, osito panda y zorrito). No hay monedas ni precios: cada regalo se desbloquea para los dos cuando su racha llega a cierta cantidad de días seguidos (de 3 hasta 500 días; cada regalo muestra los días que necesita) o al canjear el peluche de verdad. Lo desbloqueado se queda aunque pierdan la racha. Un regalo desbloqueado se le puede regalar a la pareja con una nota (le llega una caja que abre con una animación) o mandar en el chat desde el botón junto al mensaje. La racha la valida Supabase: no se pueden registrar días viejos y no se puede enviar un regalo bloqueado. **Peluches NFC**: en el panel admin, en **Peluches NFC → Generar**, eliges el regalo (o aleatorio), la cantidad y un nombre de lote, y descargas el CSV con un enlace por peluche. Graba cada enlace en una etiqueta NFC (NTAG213 o NTAG215; se pegan dentro del peluche o en su etiqueta) con la app gratis NFC Tools: **Escribir → Agregar un registro → URL/URI**, pega el enlace y acerca la etiqueta. Al acercar el teléfono al peluche se abre la app y desbloquea ese regalo al instante; cada código sirve una sola vez. En Android también se puede escanear desde **Regalos → Canjear peluche**; en iPhone el enlace abre Safari y muestra el código para copiarlo y canjearlo dentro de la app. Si quieres, imprime el código en una tarjetita para quien no tenga NFC. Requiere correr de nuevo `supabase/schema.sql` y volver a desplegar `send-push` y `admin`.
37. **Regalos en el mapa y regalos del admin**: un regalo desbloqueado también sirve para marcar lugares. Al crear un recuerdo, una cita o un lugar de la wishlist aparece **Marcar con un regalo**: en el mapa de los dos ese lugar se ve con el regalo en 3D en vez del pin normal (se cambia después desde el detalle del lugar). Además, al tocar el mapa hay **Dejar un regalo**, o desde el regalo **En el mapa**: tu pareja ve una caja en ese punto, le llega un aviso y la abre ahí mismo; después queda el regalo marcando el lugar. En el panel admin, en **Regalar**, eliges el regalo (o aleatorio), una nota opcional y si va para una pareja o para todas; también desde el detalle de cada pareja. A cada uno le llega una caja de "Nuestro Mapa" con aviso push y el regalo queda desbloqueado para el chat y el mapa. Requiere correr de nuevo `supabase/schema.sql` y volver a desplegar `send-push` y `admin`.

### Nota importante para iPhone

En iOS, las notificaciones push de una página web **solo funcionan si la app se agrega a la pantalla de inicio** (Compartir → Agregar a pantalla de inicio) y se abre desde ahí, no desde Safari directamente. Es una restricción de Apple, no de esta app. En Android funciona directamente desde el navegador.

## 11. Panel de administración

Una página privada (`admin.html`) para ver todas las parejas: quiénes son, su actividad, y cada foto y nota de voz con lo que pesa. Los datos los entrega una función de Supabase que revisa un token secreto y tu nombre, así que nada de eso queda en el código.

1. **Edge Functions → Deploy a new function → Via Editor**, nómbrala `admin`, pega el contenido de `supabase/functions/admin/index.ts` y dale **Deploy function**.
2. En **Details** de la función apaga **Verify JWT** (igual que en `send-push`).
3. En **Edge Functions → Secrets** agrega:

| Nombre | Valor |
|---|---|
| `ADMIN_TOKEN` | una clave larga al azar (mínimo 24 caracteres; si es más corta la función no deja entrar a nadie) |
| `ADMIN_NAME` | el nombre con el que vas a entrar (no importan mayúsculas ni acentos) |

4. Tu link de acceso es `https://TU-USUARIO.github.io/TU-REPO/admin.html#k=TU_ADMIN_TOKEN`. Ábrelo, escribe tu nombre y listo.

Sin el token la página solo muestra "404". El token va después de `#`, así que no viaja al servidor de GitHub Pages, y la página lo quita de la barra de direcciones al abrirse. Si alguien más llega a tener el link, cambia `ADMIN_TOKEN` en Secrets y el link viejo deja de funcionar.

En el panel ves por pareja: nombres, código, fecha de creación, última actividad, notificaciones, recordatorios, si comparten ubicación, cuántos recuerdos, instantáneas, misiones, citas y wishlist, y el almacenamiento por tipo (fotos de recuerdos, instantáneas y chat, notas de voz y archivos sin usar). Toca una pareja para ver todos sus archivos ordenados por peso o por fecha; al abrir uno ves su peso, formato, dimensiones, fecha y a qué recuerdo o mensaje pertenece. Los textos del chat no se muestran.

**Eliminar una pareja:** entra a la pareja y hasta abajo toca **Eliminar pareja**. Para confirmar escribe su código. Se borran sus fotos y audios del bucket, todos sus datos (recuerdos, chat, misiones, citas, wishlist, ubicaciones y dispositivos) y sus usuarios anónimos de Authentication. En sus teléfonos el mapa se cierra y vuelven a la pantalla para vincularse.

**Liberar espacio:** si hay archivos sin usar, en la tarjeta de almacenamiento aparece **Liberar espacio**. Borra los archivos que ya no usa ningún recuerdo ni mensaje y las carpetas de parejas que ya no existen. Lo subido en la última hora se conserva.

**Límite de espacio por pareja:** para que una sola pareja no se acabe el GB gratis de Supabase, cada pareja tiene un tope de fotos y notas de voz (250 MB de inicio). En la lista de parejas, la tarjeta **Límite por pareja** te deja cambiarlo para todas (0 = sin límite). Dentro de una pareja, en su almacenamiento, **Cambiar** le pone un límite propio o la regresa al general. Las parejas que llegan al 90% o al 100% se marcan en la lista. En la app, cada pareja ve cuánto lleva en **Ajustes → Espacio**, recibe un aviso al pasar del 90% y, al llenarse, la app ya no deja subir fotos ni notas de voz hasta que borren algo (Supabase también lo bloquea, aunque alguien intente saltarse la app). Necesita correr de nuevo `schema.sql`.

Si ya tenías la función `admin` desplegada, vuelve a pegar `supabase/functions/admin/index.ts` y dale **Deploy** para que funcionen estos botones.

## Servicios externos (todos gratis y sin llave)

- **Mapa:** MapLibre GL con mapa vectorial de OpenFreeMap (datos de OpenStreetMap) y estilo oscuro propio: vegetación, zonas urbanas, edificios en 3D y relieve.
- **Globo 3D:** al alejarse se ve la Tierra con imágenes NASA Blue Marble (GIBS) y estrellas.
- **Relieve:** sombreado de montañas con AWS Terrain Tiles.
- **Lugares:** restaurantes, cafés, plazas comerciales, tiendas, cines, parques, museos y hoteles salen con su ubicación exacta de OpenStreetMap (en Juárez y El Paso hay más de 6,000 lugares con nombre).
- **Ruleta y porcentaje explorado:** `data/juarez-lugares.json` trae 689 lugares de Juárez (restaurantes, cafés, postres, bares, cines, parques, museos y plazas) y el porcentaje se calcula sobre una cuadrícula de la mancha urbana de Juárez (~400 km²), ambos sacados de OpenStreetMap. Fuera de Juárez la ruleta usa los lugares que estén cargados en el mapa.
- **Nombre del lugar y ciudad del álbum:** Nominatim (OpenStreetMap). La ciudad de cada foto se busca una sola vez y se guarda en el teléfono.
- **Ruta en el mapa:** OSRM de FOSSGIS (routing.openstreetmap.de), siguiendo calles reales, en modo auto o a pie. Si no responde se usa el servidor demo de OSRM, y si ninguno responde se dibuja una línea directa. El botón **Navegar** abre Google Maps / Apple Maps con la navegación paso a paso.
- **Canciones:** si pegan un link de Spotify o YouTube se muestra el reproductor dentro del recuerdo.

## 12. Seguridad

La base de datos está cerrada con Row Level Security:

- Cada teléfono tiene una sesión anónima de Supabase. Cada pareja solo puede leer y modificar sus propios recuerdos, misiones, citas, mensajes, racha, wishlist y ubicaciones. Con la llave pública de la app no se puede ver ni borrar nada de otras parejas.
- El código de pareja se genera en el servidor y ya no se puede listar desde fuera. Unirse con un código solo funciona si la pareja tiene un lugar libre, y después de 8 códigos incorrectos en 15 minutos se bloquea un rato.
- Cada persona solo puede cambiar los datos de su propio teléfono (nombre, recordatorios, notificaciones), no los de su pareja.
- En Storage solo se puede subir, ver o borrar dentro de la carpeta de tu pareja. El bucket es privado: la app pide links firmados que caducan en una hora, así que un link reenviado deja de funcionar.
- `send-push` ignora avisos falsos: solo manda una notificación si el registro existe de verdad en la base y es reciente.
- Desvincular borra todo en el servidor de una sola vez.

**Para activarlo en un proyecto que ya estaba funcionando:**

1. **Authentication → Sign In / Providers → Allow anonymous sign-ins**: actívalo y dale **Save**.
2. **SQL Editor**: corre otra vez todo `supabase/schema.sql`. No borra datos.
3. **Edge Functions → send-push → Code**: pega el código nuevo de `supabase/functions/send-push/index.ts` y dale **Deploy updates**.
4. Abran la app en los dos teléfonos. La primera vez cada teléfono se registra solo con su sesión; no hay que volver a vincularse.

Si un teléfono pierde su sesión (por ejemplo, al borrar los datos de Safari), la app lo avisa y hay que volver a vincularse con un código nuevo.

**Para hacer privado el bucket en un proyecto que ya estaba funcionando:** ve a **Storage → memories → Edit bucket**, apaga **Public bucket** y dale **Save**. La app ya usa links firmados; las fotos y audios existentes siguen funcionando.

### 12.1 CAPTCHA invisible (Cloudflare Turnstile)

Evita que un bot cree miles de sesiones o parejas falsas. Solo se usa la primera vez que un teléfono abre la app; quien ya está vinculado no lo nota.

1. Crea una cuenta gratis en **dash.cloudflare.com** y ve a **Turnstile → Add widget**.
2. **Widget name:** `Nuestro Mapa`. **Hostname:** `hd6vpgyj85-rgb.github.io`. **Widget Mode:** **Invisible**. Dale **Create**.
3. Copia la **Site Key** (es pública) y ponla en `config.js`, en `TURNSTILE_SITE_KEY`. Espera un minuto a que GitHub Pages publique el cambio.
4. Copia la **Secret Key** (es privada, nunca la subas al repositorio). En Supabase ve a **Authentication → Attack Protection**, activa **Enable Captcha protection**, elige **Turnstile by Cloudflare**, pega la Secret Key y dale **Save**.

Haz el paso 3 antes del 4: si activas el captcha en Supabase sin la Site Key en `config.js`, los teléfonos nuevos no podrán entrar.

### 12.2 Política de seguridad de contenido (CSP)

`index.html` y `admin.html` traen una etiqueta `Content-Security-Policy`: el navegador solo ejecuta el código de este sitio (`app.js`, `admin.js`, `config.js`) y de las librerías conocidas (MapLibre, Supabase, Turnstile), y solo se conecta a los servicios que usa la app. Si alguien lograra inyectar código, el navegador lo bloquearía y no podría mandar datos a otro servidor.

Si algún día agregas un servicio externo nuevo (otro mapa, otra API, otra fuente), hay que agregar su dominio a esa etiqueta o el navegador lo va a bloquear.

## Nota de privacidad

No hay login con contraseña: la sesión anónima vive en el navegador de cada teléfono. Si alguien toma tu teléfono desbloqueado puede ver el mapa, igual que cualquier otra app. Las fotos y audios solo se pueden abrir con links firmados que caducan en una hora.
