# Nuestro Mapa — Guía de instalación

App de mapa para parejas: dejan recuerdos (foto, nota, canción) en lugares que visitan juntos y se mandan "misiones" (encargos de la vida real) con notificación push y ruta en el mapa.

Usa **Supabase** (gratis, sin tarjeta) como base de datos y tiempo real, y **GitHub Pages** para publicar el sitio.

## 1. Crear el proyecto en Supabase

1. Entra a https://supabase.com y crea una cuenta (no pide tarjeta en el plan gratis).
2. Crea un nuevo proyecto. Elige una contraseña para la base de datos y guárdala.
3. Espera a que termine de aprovisionarse (1-2 minutos).

## 2. Crear las tablas

1. En el panel del proyecto, ve a **SQL Editor**.
2. Abre el archivo `supabase/schema.sql` de este repositorio, copia todo su contenido y pégalo ahí.
3. Dale **Run**.

## 3. Crear el bucket de fotos

1. Ve a **Storage** → **New bucket**.
2. Nombra el bucket exactamente `memories`.
3. Actívalo como **Public bucket**.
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

## 6. Instalar el CLI de Supabase

```bash
npm install -g supabase
supabase login
```

Dentro de la carpeta del proyecto:

```bash
supabase link --project-ref TU-PROJECT-REF
```

`TU-PROJECT-REF` es el código que aparece en tu Project URL (`https://TU-PROJECT-REF.supabase.co`).

## 7. Desplegar la función que envía las notificaciones

1. Busca tu **service_role key** en **Project Settings → API** (es distinta a la anon key, no la expongas nunca en el frontend).
2. Configura los secretos de la función:

```bash
supabase secrets set \
  SUPABASE_URL=https://TU-PROYECTO.supabase.co \
  SERVICE_ROLE_KEY=TU-SERVICE-ROLE-KEY \
  VAPID_PUBLIC_KEY=BFuo71h7dAYncMYCXrrJbIfBLU37CBQ8pPlR6nFn6jdf5dk95zncDitHdKDBqVJWQmRLWb5KO2Jf0WG0unhAqWo \
  VAPID_PRIVATE_KEY=TU-LLAVE-PRIVADA-VAPID \
  VAPID_SUBJECT=mailto:tu-correo@ejemplo.com
```

3. Despliega la función:

```bash
supabase functions deploy send-push --no-verify-jwt
```

4. Copia la URL que te da (algo como `https://TU-PROYECTO.supabase.co/functions/v1/send-push`).

## 8. Conectar la base de datos con la función (Database Webhooks)

1. En Supabase ve a **Database → Webhooks → Create a new hook**.
2. Crea uno para la tabla `missions`, eventos **Insert** y **Update**, tipo **Supabase Edge Functions**, apuntando a la función `send-push`.
3. Crea otro igual para la tabla `memories`, evento **Insert**.

Con esto, cada vez que se crea o completa una misión, o se guarda un recuerdo, la función manda la notificación push al celular correspondiente.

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
5. Cada quien debe entrar a **Ajustes ⚙️** y activar las notificaciones push la primera vez.

### Nota importante para iPhone

En iOS, las notificaciones push de una página web **solo funcionan si la app se agrega a la pantalla de inicio** (Compartir → Agregar a pantalla de inicio) y se abre desde ahí, no desde Safari directamente. Es una restricción de Apple, no de esta app. En Android funciona directamente desde el navegador.

## Servicios externos (todos gratis y sin llave)

- **Mapa:** MapLibre GL con mapa vectorial de OpenFreeMap (datos de OpenStreetMap) y estilo oscuro propio: vegetación, zonas urbanas, edificios en 3D y relieve.
- **Globo 3D:** al alejarse se ve la Tierra con imágenes NASA Blue Marble (GIBS) y estrellas.
- **Relieve:** sombreado de montañas con AWS Terrain Tiles.
- **Nombre del lugar:** Nominatim (OpenStreetMap).
- **Ruta en el mapa:** OSRM de FOSSGIS (routing.openstreetmap.de), siguiendo calles reales, en modo auto o a pie. Si no responde se usa el servidor demo de OSRM, y si ninguno responde se dibuja una línea directa. El botón **Navegar** abre Google Maps / Apple Maps con la navegación paso a paso.
- **Canciones:** si pegan un link de Spotify o YouTube se muestra el reproductor dentro del recuerdo.

## Nota de privacidad

Esta app no tiene login con contraseña: el código de pareja funciona como llave compartida. Cualquiera que tenga el código y la URL de tu proyecto Supabase podría, en teoría, acceder a esos datos. Para un regalo o proyecto personal es un nivel de seguridad razonable, pero no la uses para algo sensible.
