# Registro SRI privado

Para entender el flujo completo y arrancar los servicios en orden, empieza por la [guía Léeme primero](../LEEME_PRIMERO.md).

El CSV de RUC de Pichincha se importa por streaming a PostgreSQL en Termux, en el Realme. El sitio de Control Óptico no contiene el padrón: consulta una API local del teléfono a través de un Cloudflare Worker y una conexión VPC privada.

## Flujo de consulta

1. El navegador envía al Worker un token Firebase y la identificación a consultar.
2. El Worker valida la sesión y pregunta a Apps Script por la licencia y los permisos actuales de la óptica y del módulo.
3. Si el usuario está autorizado, el Worker firma un token de consulta válido por 120 segundos y envía la búsqueda por VPC a `127.0.0.1:3100` en el Realme.
4. La API local consulta PostgreSQL y devuelve coincidencias para que la persona elija manualmente. No crea ni guarda automáticamente pacientes o ventas.

Las identificaciones transitan por Cloudflare; Cloudflare no es el almacenamiento del padrón. El código del Worker no registra cuerpos ni respuestas, y todas las respuestas llevan `Cache-Control: no-store`. PostgreSQL y el API no se deben exponer directamente a Internet.

Una cédula de 10 dígitos se busca como RUC terminado en `001`; un RUC de 13 dígitos se busca exacto. Control Óptico usa únicamente `RAZON_SOCIAL` para mostrar y completar el nombre del cliente; no usa `NOMBRE_FANTASIA_COMERCIAL`. El SRI entrega la razón social en un solo campo, no separa nombres y apellidos. El padrón también incluye estado, establecimiento y ubicación por provincia/cantón/parroquia, pero no calle, teléfono, correo ni fecha de nacimiento.

## Preparar Termux

Instala Node.js y PostgreSQL desde los repositorios de Termux. Mantén PostgreSQL enlazado a `127.0.0.1`, puerto `5432`, y crea una base exclusiva con dos roles: `registry_api` de solo lectura y `registry_importer` para cargas. No abras el puerto 5432 ni guardes credenciales en el repositorio.

Ejecuta la migración:

```sh
psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -f registry-api/migrations/001_sri_registry.sql
```

Concede al rol de API solo `CONNECT`, `USAGE` y `SELECT` sobre `public.sri_registry_pichincha`. El importador requiere `CONNECT`, `USAGE`, `TEMP`, `SELECT`, `INSERT`, `TRUNCATE` y `USAGE` sobre la secuencia identity.

Configura el servicio Node con estas variables en un archivo privado, con permisos `600`:

```sh
DATABASE_URL=postgres://registry_api:...@127.0.0.1:5432/sri_registry
SRI_REGISTRY_LOOKUP_SECRET=...
APP_ALLOWED_ORIGINS=https://corp360-opticas.onrender.com,http://127.0.0.1:4173
PORT=3100
```

El secreto debe tener al menos 32 bytes aleatorios y coincidir con el secreto `SRI_REGISTRY_LOOKUP_SECRET` del Worker. No lo pongas en JavaScript, HTML, `.env.example`, Git ni en Apps Script. El servidor Node escucha solo en `127.0.0.1`; el VPC Service `control-optico-sri-registry` apunta a ese host y puerto usando el túnel privado existente del Realme.

## Instalar y desplegar el Worker

Desde `registry-api/cloudflare-worker`:

```sh
npm ci
npx wrangler secret put SRI_REGISTRY_LOOKUP_SECRET
npm test
npm run deploy
```

El Worker verifica Firebase, consulta `licenseStatus` en el Apps Script existente para comprobar licencia y permisos, y solo entonces firma el token corto que acepta la API. Si cambia la URL `/exec` del Apps Script, actualiza `CONTROL_OPTICO_APPS_SCRIPT_URL` en `wrangler.jsonc` y vuelve a desplegar.

El conector `cloudflared` del túnel `ipe3-realme-server` debe estar activo en Termux para que Cloudflare VPC alcance el API local. No uses Funnel, no abras puertos del router y no reutilices los puertos 8000, 8001 ni 8765.

## Arranque diario en Termux

Después de reiniciar el teléfono, abre terminales separadas y sigue el orden **PostgreSQL → API Node → conector Cloudflare**. No se configuró el arranque automático para PostgreSQL ni para la API SRI; verifica el estado antes de iniciar procesos para evitar duplicados.

1. Comprueba e inicia PostgreSQL:

   ```sh
   pg_ctl -D "$PREFIX/var/lib/postgresql" status
   pg_ctl -D "$PREFIX/var/lib/postgresql" -l "$PREFIX/var/lib/postgresql/postgresql.log" start
   pg_isready -h 127.0.0.1 -p 5432
   ```

   Si ya está activo, no ejecutes otro `start`. `initdb` solo se usa una vez, antes de crear/importar datos.

2. Inicia la API con las variables privadas de `.env`:

   ```sh
   cd /ruta/al/repositorio/Control_Optico/registry-api
   set -a
   . ./.env
   set +a
   npm start
   ```

   Crea `.env` desde `.env.example` una sola vez, completa los valores fuera de Git y aplica `chmod 600 .env`. La API debe responder localmente:

   ```sh
   curl -fsS http://127.0.0.1:3100/healthz
   ```

3. Verifica que el túnel compartido no esté ya activo y, si está detenido, levántalo con el token guardado fuera del repositorio:

   ```sh
   TUNNEL_TOKEN="$(cat "$HOME/.cloudflared/ipe3-realme-server-token")" cloudflared tunnel run
   ```

   No pegues el valor del token en el comando, el historial de la terminal ni Git. El conector puede dar servicio a otros proyectos; no lo detengas sin comprobar dependencias.

Para detener la API, usa `Ctrl+C` en su terminal. PostgreSQL se detiene con:

```sh
pg_ctl -D "$PREFIX/var/lib/postgresql" stop
```

Mantén activa la terminal del conector mientras se necesite la consulta SRI. Firebase, Apps Script y el Worker son servicios remotos y no se arrancan con estos comandos.

## Importar el CSV

Copia `SRI_RUC_Pichincha.csv` al almacenamiento privado del Realme por USB/ADB. No lo pongas en este repositorio ni lo envíes a Cloudflare. Instala las dependencias del API:

```sh
cd registry-api
npm ci
SRI_IMPORT_DATABASE_URL='postgres://registry_importer:...@127.0.0.1:5432/sri_registry' \
  npm run import -- /ruta/privada/SRI_RUC_Pichincha.csv
```

La importación valida la cabecera exacta, procesa el archivo por streaming y persiste solo las columnas necesarias. Si la tabla ya tiene datos, se detiene; usa `--replace` únicamente para sustituir deliberadamente el conjunto existente. No se imprimen identificaciones ni filas.

## Verificación

Comprueba `GET /healthz` únicamente desde el teléfono y valida después una consulta autorizada desde Control Óptico. El cliente debe seleccionar manualmente una coincidencia; si no hay datos, calle y contactos se completan a mano. El padrón de esta carga cubre solo Pichincha.
