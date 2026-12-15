# Control Óptico

## Integración de licencias y datos por óptica

`ControlOptico.gs` es el backend de Apps Script. Cópialo a un proyecto de Apps Script y publícalo como Web App; no se puede desplegar directamente desde este repositorio.

El acceso y las páginas de inicio, dashboard, agenda, configuración, pacientes y usuarios usan Firebase Authentication y este backend. Antes de cada operación, el servidor valida el ID token, consulta la licencia vigente de la óptica en NUKLEO360 y verifica los permisos del correo autenticado. El correo de la licencia de NUKLEO360 identifica al administrador, quien tiene acceso total. Los empleados usan sus propias cuentas Firebase y solo acceden cuando el administrador los activa en `Usuarios y Roles`. La configuración y las citas se guardan en la hoja operativa; las fichas se guardan en la hoja clínica.

El panel [usuarios.html](./usuarios.html) permite al administrador agregar, editar y desactivar empleados, asignar los perfiles Optometrista, Vendedor o Finanzas, y ajustar permisos individuales de clínica, ventas, inventario y finanzas. Los permisos se verifican en el backend, no solo en la interfaz. El perfil Administrador pertenece al correo de la licencia de NUKLEO360 y no se puede asignar a otro usuario. Cada empleado crea su cuenta desde el enlace de su óptica, con `?cliente=<opticaId>`. La persona responsable de una óptica nueva crea una cuenta, verifica el correo e inicia sesión sin `cliente`; el backend registra una solicitud pendiente en NUKLEO360 para que el superadministrador la revise en **Desarrollo → Solicitudes nuevas de óptica**. El registro no activa la licencia automáticamente. La hoja `Usuarios y Roles` se amplía con la columna `Puede gestionar inventario` al guardar perfiles; empleados existentes conservan como permiso inicial de inventario el permiso previo de ventas.

El dashboard muestra el nombre de perfil del administrador autenticado; pacientes y agenda muestran el nombre de la cuenta activa. Los filtros de pacientes separan todos, registros de los últimos 30 días y pacientes con/sin una cita próxima. La ficha clínica incluye antecedentes, agudeza visual por ojo, refracción, presión intraocular, examen, impresión y plan. La edad se calcula a partir de la fecha de nacimiento; los teléfonos ecuatorianos se validan y guardan en formato `+593`. El listado solo envía datos identificativos mínimos; el historial completo se carga al abrir una ficha y las operaciones siguen protegidas por permisos de clínica verificados en el backend. El selector de tema claro/oscuro respeta inicialmente el tema del dispositivo y guarda la elección en ese navegador.

El diseño visual usa la paleta clínica teal/púrpura y tipografías de Stitch compartidas para escritorio y celular. La página `historia_clinica.html` muestra los datos reales de la ficha seleccionada y permite abrirla para editar; no contiene expedientes de muestra ni historial de consultas separado. `apiUrl` en `control-optico-config.js` apunta a la Web App activa de Control Óptico; esta URL es distinta de `NUKLEO_API_URL`, que se configura solo en Apps Script para validar licencias con NUKLEO360.

La fecha de nacimiento de las fichas se guarda como `AAAA-MM-DD`; el backend también normaliza valores ISO con hora antes de validarlos. Los cambios de `ControlOptico.gs` requieren volver a publicar la Web App de Apps Script.

Los paneles [ventas.html](./ventas.html), [inventario.html](./inventario.html) y [finanzas.html](./finanzas.html) guardan sus datos en hojas operativas privadas `Ventas`, `Inventario`, `Movimientos inventario` y `Gastos`, creadas automáticamente cuando se usan. Cada venta descuenta existencias bajo bloqueo de concurrencia, guarda un detalle de productos y calcula el impuesto configurado; la tasa inicial es 15% y el administrador puede ajustarla para nuevas ventas. Moneda: USD. Finanzas muestra ventas antes de impuesto, impuesto recaudado, gastos y balance bruto de caja. Estos registros son control interno y no son comprobantes tributarios electrónicos; tampoco integran pagos en línea.

Al aprobar la solicitud, NUKLEO360 inicia una prueba de 10 días y crea automáticamente la carpeta Drive y las hojas privadas de esa óptica. Hay acceso completo durante los días 1–10 y también durante el periodo de cortesía de los días 11–15; en esos cinco días el dashboard muestra un aviso diario con contacto de WhatsApp para elegir un plan. Desde el día 16, el backend de NUKLEO360 deniega las operaciones. La conversión a licencia anual se gestiona en NUKLEO360 después de confirmar el pago.

La carga de logotipos aún no está soportada. Las secciones administrativas antiguas no forman parte de esta integración y no deben usarse para aprobar licencias. Los archivos JSON de versiones anteriores no se migran ni eliminan automáticamente.

### Configuración del proyecto de Apps Script

En **Configuración del proyecto → Propiedades del script**, define:

- `FIREBASE_WEB_API_KEY`: clave web del proyecto Firebase compartido con NUKLEO360.
- `NUKLEO_API_URL`: URL `/exec` de la implementación activa de NUKLEO360. Para esta integración, usa `https://script.google.com/macros/s/AKfycbwf8PbvTfXHWYTYQjQ4ENkWSMJ4FQHGFTYDtfang7KhwW6asc9vvoii5a2wbuF0wSXLXA/exec`. Configúrala solo en las propiedades del Apps Script de Control Óptico; no guardes `CONTROL_OPTICO_LICENSE_SECRET` en el repositorio ni en el frontend.
- `CONTROL_OPTICO_LICENSE_SECRET`: el mismo secreto aleatorio (mínimo 32 caracteres) configurado en NUKLEO360. No lo pongas en archivos públicos.

La cuenta que implemente el Web App debe ser la cuenta de Óptica GM o tener permiso de edición en las dos hojas asignadas. Implementa con **Ejecutar como: yo** y acceso público al endpoint; cada solicitud exige un token Firebase válido y correo verificado. Autoriza UrlFetch y Google Sheets al desplegar. El correo del administrador debe coincidir con el de la licencia de NUKLEO360; cada empleado se autoriza por su correo activo en `Usuarios y Roles`.

Cada licencia en `ALMA_Desarrollo` debe guardar aplicación `IPE3 Control Óptico`, correo del administrador, `opticaId`, URL o ID de `driveFolderId`, `clinicalSpreadsheetId` y `operationsSpreadsheetId`. La prueba usa estado `Activa`, pago `Prueba` y fechas calculadas al aprobar; la licencia anual usa pago `Pagado` y fechas vigentes. Solo NUKLEO360 habilita o bloquea la licencia de la óptica; Control Óptico no cambia el estado de pago o vigencia. No se concede acceso si la licencia es ambigua o faltan IDs. La cuenta propietaria de las hojas puede ser distinta del correo de inicio de sesión.

### Pasos pendientes antes de producción

1. Verifica que el Web App de Control Óptico publicado en la URL de `apiUrl` contenga el `ControlOptico.gs` actualizado. Configura sus propiedades de script y despliega una nueva versión si hace falta.
2. Configura los proveedores Correo/contraseña y Google, además de la verificación de correo en Firebase Authentication. Si la cuenta se creó con Google en NUKLEO360, usa **Continuar con Google** en Control Óptico; si fue creada con correo/contraseña y la clave no funciona, usa **¿Olvidaste tu contraseña?**.
3. Prueba con cuentas de prueba los límites de los días 10, 11, 15 y 16; verifica el aviso de compra, el bloqueo desde el servidor y el registro de una licencia anual sobre la misma óptica. Confirma también el acceso de un empleado activo/inactivo y que la cuenta que ejecuta Apps Script pueda editar ambas hojas.
4. Comparte con cada empleado el enlace de su óptica. El empleado crea su cuenta y el administrador activa el mismo correo desde `Usuarios y roles`.
5. Desactiva los despliegues antiguos de Apps Script. El panel administrativo antiguo sigue apuntando a ellos.

La URL del endpoint ya está configurada en `control-optico-config.js`, pero falta confirmar que el despliegue activo y sus propiedades de script correspondan al código actualizado antes de usarlo con cuentas reales. La hoja compartida contiene cuentas antiguas con contraseñas visibles en texto: rótalas y deja de usarlas. No guardes nombres, diagnósticos ni historial clínico en NUKLEO360; allí solo se consultan correo, identificador, IDs de hojas y estado de licencia. Los datos clínicos quedan en la hoja clínica privada de cada óptica.
