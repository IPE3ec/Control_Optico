# Léeme primero — Control Óptico

Guía para entender el flujo, ubicar cada implementación, iniciar los servicios y publicar cambios. No contiene credenciales. **No copies contraseñas, tokens, archivos `.env` ni datos de pacientes al repositorio.**

## 1. Arquitectura en una mirada

Control Óptico no es un único servidor: cada parte vive y se actualiza por separado.

| Componente | Dónde funciona | Responsabilidad |
| --- | --- | --- |
| Interfaz web | Render Static Site; localmente puede servirse desde `dist/` | HTML, CSS y JavaScript. No almacena las fichas clínicas en Render. |
| Inicio de sesión | Firebase Authentication | Autentica la cuenta y entrega el token de sesión. |
| Backend de negocio | Google Apps Script (`ControlOptico.gs`) | Valida sesión, licencia y permisos; guarda datos operativos y clínicos en hojas privadas de Google Drive. |
| Licencias | NUKLEO360, consultado por Apps Script | Determina si la óptica y la cuenta pueden usar el sistema. |
| Worker de consulta SRI | Cloudflare Workers | Verifica Firebase, licencia y permiso del módulo; firma una autorización breve y conecta con el servicio privado. |
| API del padrón | Node.js en Termux, teléfono Realme | Verifica la autorización y busca en PostgreSQL. Escucha solo en `127.0.0.1:3100`. |
| Base del padrón | PostgreSQL en Termux | Conserva el CSV importado; escucha solo en `127.0.0.1:5432`. |
| Conector privado | `cloudflared` en Termux | Conecta el teléfono con el servicio VPC de Cloudflare. No abre PostgreSQL a Internet. |

El recorrido de una consulta es:

```text
Navegador → Firebase → Cloudflare Worker → Apps Script (licencia/permisos)
                                      → VPC privado → API Node del teléfono → PostgreSQL
```

El Worker y Apps Script son servicios alojados en la nube: no se inician con `npm start` en la computadora. El teléfono sí necesita PostgreSQL, la API Node y el conector privado para que funcione la consulta SRI.

## 2. Alta de un paciente y consulta SRI

1. El usuario inicia sesión y abre **Pacientes** con permiso de clínica.
2. La ficha nueva comienza solicitando la cédula. Al consultar, la interfaz llama al Worker; no accede directamente al teléfono ni a PostgreSQL.
3. El Worker verifica la cuenta Firebase, la licencia y el permiso en Apps Script. Solo entonces llama a la API privada con un token firmado de corta duración.
4. La API localiza la cédula de 10 dígitos como RUC terminado en `001`, ordena primero registros activos/abiertos y el establecimiento principal, y devuelve hasta 20 coincidencias.
5. Pacientes toma automáticamente la primera coincidencia y usa solo `RAZON_SOCIAL`, nunca el nombre comercial. La regla elegida es **las primeras dos palabras son apellidos y el resto nombres**. Para dos palabras, se asigna la primera a apellidos y la segunda a nombres; para una palabra, se deja en nombres.
6. Parroquia/sector, cantón/ciudad y provincia se muestran en **cuadros distintos**. Calle y referencia se completa aparte. La cédula y los nombres/apellidos de una coincidencia SRI quedan de solo lectura; la ubicación se puede editar.
7. El SRI no aporta fecha de nacimiento, teléfono ni correo. Se completan manualmente junto con cualquier dato faltante y se guardan al pulsar **Guardar ficha**.
8. Consultar no crea ni modifica fichas. Si no hay coincidencia —o se ingresa un RUC o pasaporte— la interfaz permite continuar manualmente. En **Ventas**, la consulta conserva la selección manual de coincidencias.

Para mantener compatibilidad con fichas anteriores, Apps Script sigue guardando la dirección en el campo existente como texto separado por comas. La interfaz la divide al abrir una ficha y vuelve a combinarla al guardar; las tres ubicaciones permanecen en el orden parroquia, cantón, provincia.

## 3. Archivos importantes

| Archivo | Qué contiene |
| --- | --- |
| `gestion_paciente.html` | Formulario y flujo de alta/edición de pacientes. |
| `registry-lookup.js` | Consulta compartida del registro; la pantalla de pacientes separa nombres y ubicación. |
| `ventas.html` | Consulta SRI de clientes para ventas, con selección manual. |
| `ControlOptico.gs` | API de Apps Script, autenticación, permisos y persistencia en hojas. |
| `auth-client.js`, `module-access.js` | Sesión Firebase y permisos de los módulos en la interfaz. |
| `control-optico-config.js` | Configuración pública de la interfaz y URL de Apps Script; no poner secretos aquí. |
| `registry-api/server.cjs` | API local Node del padrón; solo loopback. |
| `registry-api/lib/`, `migrations/`, `scripts/import-sri.cjs` | Validación de tokens/identificaciones, esquema PostgreSQL e importador del CSV. |
| `registry-api/cloudflare-worker/` | Worker, configuración VPC y pruebas de la puerta de consulta. |
| `render.yaml`, `build.js`, `sw.js` | Publicación del frontend, generación de `dist` y caché del navegador. |
| `tests/`, `registry-api/test/`, `registry-api/cloudflare-worker/test/` | Pruebas de la aplicación, API, importador y Worker. |

Detalles del padrón e instalación inicial: [`registry-api/README.md`](./registry-api/README.md).

Detalles del backend, Firebase, licencias y hojas: [`README.md`](./README.md).

## 4. Iniciar la interfaz local

Desde la raíz del repositorio, instala dependencias la primera vez y construye el sitio:

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run build
```

En otra terminal, sirve el directorio generado:

```sh
python3 -m http.server 4173 --directory dist --bind 127.0.0.1
```

Abre `http://127.0.0.1:4173/`. Detén el servidor con `Ctrl+C`. El origen local `http://127.0.0.1:4173` ya está contemplado por la configuración de consulta; si se cambia el puerto u origen, revisa también los orígenes permitidos de la API y el Worker.

## 5. Iniciar el padrón en Termux

Ejecuta los comandos en Termux del teléfono, en terminales separadas. **No ejecutes `initdb` sobre una base existente.** Si el teléfono se reinicia, verifica primero el estado: no se configuró arranque automático para PostgreSQL y la API del padrón.

### Terminal 1: PostgreSQL

La primera vez solamente, inicializa el directorio si aún no existe y está vacío:

```sh
initdb "$PREFIX/var/lib/postgresql"
```

En los arranques siguientes, inicia la base y comprueba que escucha localmente:

```sh
pg_ctl -D "$PREFIX/var/lib/postgresql" status
pg_ctl -D "$PREFIX/var/lib/postgresql" -l "$PREFIX/var/lib/postgresql/postgresql.log" start
pg_isready -h 127.0.0.1 -p 5432
```

Si `pg_ctl status` ya indica que está activa, no ejecutes otro `start`. La migración, los roles de solo lectura/importación y la importación del CSV se explican en [`registry-api/README.md`](./registry-api/README.md).

### Terminal 2: API Node

En el clon del repositorio del teléfono, prepara `registry-api/.env` una sola vez usando `.env.example` como plantilla y completa los valores privados. El archivo debe tener permisos `600` y nunca se debe subir a Git.

```sh
cd /ruta/al/repositorio/Control_Optico/registry-api
npm ci
chmod 600 .env
set -a
. ./.env
set +a
npm start
```

`npm ci` se necesita al instalar por primera vez o después de cambiar `package-lock.json`. El servicio requiere `DATABASE_URL`, `SRI_REGISTRY_LOOKUP_SECRET` (mínimo 32 caracteres), `APP_ALLOWED_ORIGINS` y, opcionalmente, `PORT` (por defecto `3100`). `SRI_IMPORT_DATABASE_URL` se usa solo para importar el padrón. Comprueba la API desde otra terminal:

```sh
curl -fsS http://127.0.0.1:3100/healthz
```

Debe responder `{"success":true}`. Este endpoint es local; no lo publiques ni abras los puertos del router.

### Terminal 3: conector Cloudflare

Comprueba que no exista ya un conector activo. El túnel puede ser compartido con otros servicios del teléfono; no lo detengas ni dupliques sin verificar su estado. Para el túnel remoto configurado en el Realme:

```sh
TUNNEL_TOKEN="$(cat "$HOME/.cloudflared/ipe3-realme-server-token")" cloudflared tunnel run
```

El token se lee del archivo privado y no debe pegarse en el repositorio, en mensajes ni en comandos guardados con su valor literal. Mantén esta terminal activa. Si el archivo o el nombre del túnel cambia, consulta su configuración privada en Cloudflare antes de iniciar otro conector.

El Worker continúa ejecutándose en Cloudflare; no necesita una terminal abierta. Si la búsqueda devuelve “servidor privado no disponible”, revisa en este orden PostgreSQL, `/healthz`, API Node, conector `cloudflared` y VPC Service.

Para detener la API, usa `Ctrl+C` en su terminal. Para PostgreSQL:

```sh
pg_ctl -D "$PREFIX/var/lib/postgresql" stop
```

No detengas el conector compartido si otros servicios dependen de él.

## 6. Pruebas antes de publicar

Desde la raíz del repositorio:

```sh
node --test tests/*.test.js registry-api/test/*.test.cjs
```

Para el Worker:

```sh
cd registry-api/cloudflare-worker
npm ci
npm test
```

Vuelve a la raíz y valida el build:

```sh
corepack pnpm run build
```

Las pruebas locales no reemplazan una verificación de permisos en Firebase/Apps Script ni una consulta controlada en el entorno QA. No guardes pacientes, ventas ni datos clínicos reales para “probar”.

## 7. Qué actualizar y cómo desplegar

| Cambio | Acción necesaria |
| --- | --- |
| HTML, CSS o JavaScript del navegador | Ejecutar pruebas y build; enviar el cambio a `main`. Render construye y publica `dist` según `render.yaml`. Verificar el despliegue en el panel de Render. |
| `ControlOptico.gs` | Copiar/publicar una nueva versión de la Web App en Apps Script. Un push a GitHub **no** publica Apps Script. |
| `registry-api/cloudflare-worker/` | Ejecutar pruebas y `npm run deploy` dentro de esa carpeta. El secreto ya configurado en Cloudflare no se copia al repositorio ni se vuelve a cargar salvo rotación. |
| API, migración o importador dentro de `registry-api/` | Actualizar el teléfono, instalar dependencias si cambió el lockfile, aplicar migraciones respaldadas y reiniciar la API. No reemplazar la tabla con `--replace` salvo decisión expresa. |

La actualización de pacientes descrita en esta guía es del frontend; no requiere volver a publicar Apps Script ni el Worker mientras esos archivos no cambien. El despliegue estático de Render se hace desde la rama `main`. Antes de desplegar cambios de backend o datos, sigue las precauciones y respaldos del [`README.md`](./README.md) y [`registry-api/README.md`](./registry-api/README.md).
