# Control Óptico

## Integración de licencias y datos por óptica

`ControlOptico.gs` es el backend de Apps Script. Cópialo a un proyecto de Apps Script y publícalo como Web App; no se puede desplegar directamente desde este repositorio.

El acceso y las páginas de inicio, dashboard, agenda, configuración, pacientes y usuarios usan Firebase Authentication y este backend. Antes de cada operación, el servidor valida el ID token, consulta la licencia vigente de la óptica en NUKLEO360 y verifica los permisos del correo autenticado. El correo de la licencia de NUKLEO360 identifica al administrador, quien tiene acceso total. Los empleados usan sus propias cuentas Firebase y solo acceden cuando el administrador los activa en `Usuarios y Roles`. La configuración y las citas se guardan en la hoja operativa; las fichas se guardan en la hoja clínica.

El panel [usuarios.html](./usuarios.html) permite al administrador agregar, editar y desactivar empleados, y asignar permisos de clínica, ventas y finanzas. La verificación de permisos se realiza en el backend, no solo en la interfaz. Cada empleado crea su cuenta desde el enlace de su óptica, con `?cliente=<opticaId>`. La persona responsable de una óptica nueva crea una cuenta, verifica el correo e inicia sesión sin `cliente`; el backend registra una solicitud pendiente en NUKLEO360 para que el superadministrador la revise en **Desarrollo → Solicitudes nuevas de óptica**. El registro no activa la licencia automáticamente. La hoja operativa debe tener una pestaña `Usuarios y Roles` con las columnas `ID usuario`, `Correo`, `Nombre`, `Rol`, `Sucursal`, `Puede ver clínica`, `Puede vender`, `Puede gestionar finanzas` y `Estado`.

Las pestañas clínicas y operativas adicionales son una estructura preparada; sus flujos aún no están implementados en la interfaz. Los permisos de ventas y finanzas quedan registrados para esos módulos, pero esos flujos no están implementados todavía. La carga de logotipos aún no está soportada. Las secciones administrativas antiguas no forman parte de esta integración y no deben usarse para aprobar licencias. Los archivos JSON de versiones anteriores no se migran ni eliminan automáticamente.

### Configuración del proyecto de Apps Script

En **Configuración del proyecto → Propiedades del script**, define:

- `FIREBASE_WEB_API_KEY`: clave web del proyecto Firebase compartido con NUKLEO360.
- `NUKLEO_API_URL`: URL `/exec` de la implementación activa de NUKLEO360. Para esta integración, usa `https://script.google.com/macros/s/AKfycbwf8PbvTfXHWYTYQjQ4ENkWSMJ4FQHGFTYDtfang7KhwW6asc9vvoii5a2wbuF0wSXLXA/exec`. Configúrala solo en las propiedades del Apps Script de Control Óptico; no guardes `CONTROL_OPTICO_LICENSE_SECRET` en el repositorio ni en el frontend.
- `CONTROL_OPTICO_LICENSE_SECRET`: el mismo secreto aleatorio (mínimo 32 caracteres) configurado en NUKLEO360. No lo pongas en archivos públicos.

La cuenta que implemente el Web App debe ser la cuenta de Óptica GM o tener permiso de edición en las dos hojas asignadas. Implementa con **Ejecutar como: yo** y acceso público al endpoint; cada solicitud exige un token Firebase válido y correo verificado. Autoriza UrlFetch y Google Sheets al desplegar. El correo del administrador debe coincidir con el de la licencia de NUKLEO360; cada empleado se autoriza por su correo activo en `Usuarios y Roles`.

Cada licencia en `ALMA_Desarrollo` debe guardar aplicación `IPE3 Control Óptico`, correo del administrador, `opticaId`, URL o ID de `driveFolderId`, `clinicalSpreadsheetId` y `operationsSpreadsheetId`, estado `Activa`, pago `Pagado` y fechas vigentes. Solo NUKLEO360 habilita o bloquea la licencia de la óptica; Control Óptico no cambia el estado de pago o vigencia. No se concede acceso si la licencia es ambigua o faltan IDs. La cuenta propietaria de las hojas puede ser distinta del correo de inicio de sesión.

### Pasos pendientes antes de producción

1. Verifica que el Web App de Control Óptico publicado en la URL de `apiUrl` contenga el `ControlOptico.gs` actualizado. Configura sus propiedades de script y despliega una nueva versión si hace falta.
2. Configura los proveedores Correo/contraseña y Google, además de la verificación de correo en Firebase Authentication. Si la cuenta se creó con Google en NUKLEO360, usa **Continuar con Google** en Control Óptico; si fue creada con correo/contraseña y la clave no funciona, usa **¿Olvidaste tu contraseña?**.
3. Completa la licencia con el correo del administrador y los enlaces/IDs de ambas hojas; confirma que la cuenta que ejecuta Apps Script puede editarlas. Prueba el login del administrador, el acceso de un empleado activo/inactivo y el bloqueo por pago/vigencia con cuentas de prueba.
4. Comparte con cada empleado el enlace de su óptica. El empleado crea su cuenta y el administrador activa el mismo correo desde `Usuarios y roles`.
5. Desactiva los despliegues antiguos de Apps Script. El panel administrativo antiguo sigue apuntando a ellos.

La URL del endpoint ya está configurada en `control-optico-config.js`, pero falta confirmar que el despliegue activo y sus propiedades de script correspondan al código actualizado antes de usarlo con cuentas reales. La hoja compartida contiene cuentas antiguas con contraseñas visibles en texto: rótalas y deja de usarlas. No guardes nombres, diagnósticos ni historial clínico en NUKLEO360; allí solo se consultan correo, identificador, IDs de hojas y estado de licencia. Los datos clínicos quedan en la hoja clínica privada de cada óptica.
