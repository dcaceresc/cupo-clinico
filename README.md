# Cupo Clínico

Agenda ambulatoria para el desafío «No-show, cupos que no se pierden». El conjunto de datos es ficticio y el reloj de la simulación parte el **16 de diciembre de 2026 a las 12:00**.

[Probar la demo publicada](https://cupo-clinico.vercel.app/) · [Documentación interactiva de la API](https://cupo-clinico.vercel.app/docs/)

[Cómo funciona el sistema, desde la pantalla hasta PostgreSQL](docs/system-flow.md)

La URL pública corresponde a la rama `main`. Para revisar cambios de otra rama, ejecuta esa versión localmente.

## Ejecutar

Usa Node.js 26.x y pnpm 12.29.0.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm run build
```

El proyecto usa TypeScript estricto. `pnpm check` ejecuta `astro check` y `tsc --noEmit` para revisar los componentes, la interfaz, la API, los scripts y las pruebas. Node.js 26 ejecuta los archivos `.ts` directamente.

Para usar la aplicación, prepara [PostgreSQL local](#postgresql-local) y ejecuta `pnpm dev`, o sigue los pasos de [Neon](#probar-con-neon). Abre la URL indicada por Astro. Detén el servidor de desarrollo antes de iniciar la vista previa en el mismo puerto. `pnpm run preview` sirve el compilado y la API local.

Para presentar sin conexión, ejecuta `pnpm run build:offline` y abre `dist/demo-local.html`. Esa versión usa el almacenamiento del navegador para la simulación. Usa la aplicación servida para evaluar la API y su persistencia.

## Calidad y pruebas

En una instalación nueva, `pnpm install --frozen-lockfile` activa Husky en el repositorio local. Si ya tenías las dependencias instaladas y el hook no se activa, ejecuta `pnpm run prepare`.

En cada commit, `lint-staged` ejecuta Prettier y después ESLint sobre los archivos preparados con `git add`. Incluye los archivos `.ts` de la raíz y los `.ts`, `.tsx` y `.astro` de `server/`, `scripts/`, `src/` y `test/`.

El formato se incorpora al commit automáticamente. Si ESLint detecta errores o advertencias, corrige los archivos indicados, vuelve a prepararlos y repite el commit. Para ejecutar el control manualmente usa `pnpm exec lint-staged`. GitHub Actions mantiene las comprobaciones completas del proyecto.

Usa `pnpm lint` y `pnpm run format:check` para validar el código. `pnpm run format` aplica Prettier a TypeScript, TSX y Astro. Las pruebas de React se ejecutan con `pnpm test:components`.

Consulta [las pruebas y mediciones de rendimiento](docs/performance.md) para reproducir los recorridos con Playwright, revisar las capturas y medir la API con 5.000 pacientes en espera.

## PostgreSQL local

La API requiere PostgreSQL. El desarrollo usa Docker por defecto. Las pruebas unitarias y la demo autónoma funcionan sin base de datos.

Para preparar las dos bases desde cero necesitas Docker Compose y permiso para usar el motor Docker. Ejecuta los comandos desde la raíz del proyecto. El primero genera una contraseña aleatoria y conserva cualquier archivo `.env.db` existente.

```sh
test -f .env.db || (umask 077 && node -e "console.log('CUPO_DB_PASSWORD=' + require('node:crypto').randomBytes(24).toString('hex'))" > .env.db)
pnpm db:up
pnpm db:migrate
pnpm db:seed
pnpm test:db
pnpm dev
```

Si Docker requiere privilegios, sustituye `pnpm db:up` por `sudo docker compose --env-file .env.db up -d --wait`. Ejecuta las migraciones y pruebas con tu usuario habitual.

| Entorno | Base | Dirección por defecto | Persistencia |
| --- | --- | --- | --- |
| Desarrollo | `cupo_dev` | `127.0.0.1:55432` | Volumen de Docker |
| Pruebas | `cupo_test` | `127.0.0.1:55433` | Temporal, se vacía al detener el contenedor |

Ambas instancias usan el usuario `cupo`. Zod valida `CUPO_DB_PASSWORD` y los puertos opcionales `CUPO_DB_PORT` y `CUPO_TEST_DB_PORT`, que deben ser distintos. Conserva la contraseña mientras exista el volumen de desarrollo. Git ignora `.env.db`. Los scripts locales se conectan únicamente a la dirección de bucle local y funcionan sin credenciales de Neon.

- `pnpm db:migrate` aplica en desarrollo las migraciones pendientes de `drizzle/`.
- `pnpm db:seed` crea una plantilla en una transacción. Si existe, la conserva. Carga 132 pacientes, 153 citas y 40 entradas de espera desde `src/data/demo.json`. Los 396 registros de asistencia previos se distinguen por fila de origen para conservar las visitas repetidas de R7.
- `pnpm test:db` aplica las migraciones y carga la plantilla en la base de pruebas. Comprueba que las filas coincidan con la demo, que la carga sea repetible y que las recuperaciones respeten los límites de cada sesión.
- `pnpm db:down` detiene las dos instancias y conserva el volumen de desarrollo. Si Docker requiere privilegios, usa `sudo docker compose --env-file .env.db down`.

Para cambiar el esquema, edita `server/db/schema.ts`, ejecuta `pnpm db:generate --name nombre_del_cambio` y revisa el SQL y los metadatos generados antes de incorporarlos al repositorio. Valida la migración con `pnpm test:db` antes de aplicarla en desarrollo.

Con las bases preparadas, ejecuta `pnpm dev:db` o `pnpm build && pnpm preview:db`. Ambas opciones seleccionan `CUPO_STORAGE=local`. La migración 0001 incluye SQL manual para habilitar `btree_gist` y evitar solapamientos de citas activas por sesión, centro y box (R6). Dos citas contiguas pueden compartir el límite horario.

## Probar con Neon

Vincula el proyecto con la CLI de Neon y selecciona una rama de pruebas, por ejemplo con `neon checkout cupo-pr-local --create`. Revisa la fecha de vencimiento. La política de `neon.ts` asigna siete días a las ramas nuevas de desarrollo. La CLI guarda la selección en `.neon` y las conexiones en `.env.local`. Ambos archivos son privados.

```sh
pnpm neon:migrate
pnpm neon:seed
pnpm dev:neon
```

Los scripts de administración requieren una rama con prefijo `cupo-pr` y comprueban la selección local y el identificador remoto antes de operar con `DATABASE_URL_UNPOOLED`. La API usa `DATABASE_URL` con agrupación de conexiones. Comprueba que el entorno de la terminal no tenga una URL de otro proyecto, pues tiene prioridad sobre el archivo local.

## Modelo relacional y sesiones

El esquema de [Drizzle](server/db/schema.ts) organiza los datos en 13 tablas.

| Tablas | Función |
| --- | --- |
| `sessions`, `simulation_clocks` | Identificador, versión, último cambio e instante de referencia del reloj. |
| `patients`, `attendance_history` | Pacientes ficticios y antecedentes para calcular el riesgo de inasistencia. |
| `centers`, `boxes`, `professionals`, `specialties` | Catálogos compartidos por la agenda y la espera. |
| `appointments`, `waiting_list` | Citas y lista de espera por sesión. |
| `recoveries`, `offers`, `appointment_events` | Cupos liberados, destinatarios, respuestas y trazabilidad de las citas. |

Las consultas sin identificador usan la plantilla. El primer cambio o el reinicio crea una sesión con UUID propio. La API guarda la versión y los cambios en una sola transacción. Cada consulta devuelve la proyección SQL de la vista solicitada.

La migración inicia sesiones nuevas. Redis y los antiguos archivos quedan como respaldo sin escrituras ni importación automática. Si el navegador conserva una sesión inexistente, descarta su identificador al recibir `missingSession` y abre la plantilla. Un fallo de conexión devuelve 503 y conserva el identificador. Para volver al almacenamiento anterior habría que restaurar el despliegue previo. Las sesiones creadas en PostgreSQL permanecerían en esa base.

`pnpm db:prune` y `pnpm neon:prune` cuentan las sesiones con más de 30 días desde su última escritura, excluida la plantilla. Solo al añadir `--apply` se eliminan esas sesiones y sus registros asociados. La limpieza es manual.

## Configurar el reloj simulado

Pulsa el reloj de la barra superior, elige un día del 16 al 18 de diciembre de 2026, ajusta la hora y los minutos y pulsa **Aceptar**. Al abrir la demo por primera vez, el reloj espera a que lo configures o reinicies la demo. Puedes comenzar por la mañana del día 16. Una vez iniciado, avanza en tiempo real desde el segundo 00, continúa al recargar y se detiene el día 18 a las 23:59:59. Volver a aceptar el minuto actual conserva los segundos transcurridos.

En la versión con API, el servidor calcula la hora de cada acción con precisión de segundos. El navegador muestra el tiempo transcurrido desde la última sincronización. Cada consulta de la sesión y cada operación válida procesan los vencimientos pendientes, incluso al regresar tras cerrar el navegador. Los cierres conservan la hora de término original. No hay un proceso en segundo plano mientras la sesión está cerrada.

La interfaz actualiza los segundos de forma local. Consulta el reloj de la API al recuperar el foco, volver de una suspensión, cruzar la medianoche o alcanzar el próximo cierre de cita o vencimiento de oferta. Una escritura avisa a las demás pestañas del mismo navegador mediante el almacenamiento local. Cada pestaña vuelve a consultar el reloj y actualiza las vistas afectadas si cambia la versión de la sesión.

Al reiniciar o cambiar de sesión se descartan las consultas pendientes, las páginas en caché y los diálogos de la sesión anterior. Las pestañas conservan el perfil elegido. Si el navegador bloquea el almacenamiento local, la sesión con API permanece en memoria en cada pestaña y la sincronización entre pestañas queda deshabilitada.

La demo sin conexión usa el reloj del dispositivo para medir el tiempo transcurrido. Antes de guardar, vuelve a leer la agenda y verifica si otra pestaña la modificó. En navegadores con Web Locks, las escrituras se procesan de una en una. Si el navegador no admite Web Locks, usa una sola pestaña para evitar escrituras simultáneas.

Al aceptar la configuración o recargar la página, la agenda muestra el día simulado. A medianoche avanza al nuevo día si estabas consultando el día actual. Navegar por el calendario solo cambia la fecha consultada. **Hoy** muestra el día del reloj. Para volver a un minuto anterior, confirma que quieres iniciar otra sesión. **Reiniciar demo** recupera los datos iniciales y arranca automáticamente el reloj el 16 de diciembre a las 12:00:00. Al recargar la página, los segundos siguen avanzando.

Al término exacto de cada cita, la demo cancela las agendadas que siguen sin confirmar. Estas cancelaciones no liberan cupos ni cuentan como cancelaciones tardías. Las confirmadas sin llegada quedan como inasistencias a la hora de término original. Se conservan las llegadas, atenciones y demás estados finales. Las ofertas pendientes vencen al comenzar la cita y permanecen en el historial. Estos cierres son decisiones de la simulación.

### Comprobar límites con PAC-200

Usa la cita del 17 a las 10:00 y reinicia entre recorridos independientes.

- Configura las 08:59 y cancela antes de las 09:00 para liberar el cupo. El último segundo válido es 09:00:00. Desde las 09:00:01 la cancelación es tardía.
- Registra la llegada a las 09:50. Ajusta el reloj a las 09:59 y abre el detalle. La atención se habilita al llegar a las 10:00.
- Sin registrar llegada, abre el detalle a las 10:00. Puedes marcar la inasistencia desde las 10:01 hasta las 10:29. A las 10:30 la demo registra automáticamente la inasistencia si la cita sigue confirmada sin llegada.

## Mostrar la demo

1. En la barra superior elige **Secretaria**. La agenda abre en **Agendadas** el 16 de diciembre. Usa el calendario o las flechas para elegir un día del 16 al 18 de diciembre. **Hoy** vuelve al día simulado. Las pestañas de citas conservan el día seleccionado y los filtros. Cambiar de día vuelve a la primera página. Reiniciar la demo restablece el día 16 y limpia la búsqueda. Busca por código de paciente, por ejemplo `PAC-052` o `052`, y filtra por especialidad, profesional o box. En Agenda y Lista de espera, **Limpiar filtros** borra la búsqueda y los filtros de la vista actual y vuelve a la primera página. La agenda conserva el día y la pestaña. **Historial** reúne las citas atendidas, canceladas y con inasistencia. Abre el detalle de la cita para registrar la llegada, la atención, la inasistencia o la cancelación según su estado.
2. Configura el reloj al 17 de diciembre de 2026 a las 08:55 y pulsa **Aceptar**. En **Confirmadas y llegadas**, filtra por Cardiología. Abre la cita de las 10:00 de **PAC-200** y pulsa **Cancelar cita**.
3. Al liberarse el cupo se abre **Gestión de cupos**. Pulsa **Cancelar** o Escape para dejar la oferta pendiente. La pestaña **★ Cupos disponibles** reúne todos los cupos pendientes de la sesión, incluso si hay filtros activos en la agenda. Pulsa **Ver ofertas** para retomar la llamada y revisa la prioridad y la fecha de ingreso de **PAC-022**. Registra el rechazo. El diálogo muestra solo la oferta vigente y reemplaza a **PAC-022** por **PAC-014**. Registra la aceptación de **PAC-014**. La nueva cita aparecerá confirmada en la agenda. La pestaña desaparece cuando se resuelve la última oferta.
4. Cambia el perfil a **Jefa** para revisar los cupos liberados y recuperados, las causas de pérdida y los recordatorios. Alterna entre **Recordatorios prioritarios** e **Historial de ofertas** con un clic o las flechas del teclado. Los indicadores permanecen visibles en ambas pestañas. El historial muestra cada paciente, la hora de la oferta y su respuesta. Filtra los recordatorios por paciente, especialidad y fecha de cita. Busca ofertas por cita, paciente o respuesta y filtra por fecha de oferta y respuesta. Los calendarios son opcionales. Deja la fecha vacía para ver todos los días. **Limpiar filtros** afecta solo a la pestaña abierta. Cada pestaña conserva su propia página y muestra hasta siete registros. Al buscar, el historial vuelve a la primera página.
5. Vuelve a **Secretaria** para continuar en la misma agenda. Desde cualquiera de los dos perfiles, **Reiniciar demo** solicita confirmación, conserva el perfil y restablece la agenda, las métricas, el historial visible y los filtros. Si registras la cancelación a las 09:30, el sistema la clasificará como tardía.

## Reglas y criterios de aceptación

| Regla | Comportamiento comprobable |
| --- | --- |
| R1 | Agendada → confirmada → llegó → atendida. Solo las dos primeras permiten cancelación o inasistencia. CA4 rechaza una inasistencia tras la atención. |
| R2 | El cupo se libera con 60 minutos de anticipación o más. CA3 verifica que con 30 minutos no se ofrece. La inasistencia tampoco libera el cupo. |
| R3 | Prioridad alta, media y baja, luego ingreso más antiguo y finalmente código de paciente. En CA1 encabeza PAC-022. |
| R4 | Se exige el mismo centro y código de especialidad. Se descartan citas superpuestas, incluidas las atendidas. PAC-070 pertenece a otro centro y PAC-060 tiene otra cita a las 11:00. |
| R5 | Cada oferta conserva paciente, hora y respuesta. En CA2 el rechazo de PAC-022 genera otra oferta a PAC-014 y se conservan ambas. Si no contesta, también se avanza. |
| R6 | Antes de confirmar, la API comprueba que el box del centro esté disponible durante todo el intervalo. Los horarios contiguos son compatibles. |
| R7 | Dos o más inasistencias en los últimos 90 días activan el indicador. En CA5, PAC-052 aparece con riesgo el 16 de diciembre por las faltas del 5 de octubre y 20 de noviembre. |

La llegada puede registrarse antes del inicio. La atención exige que haya llegado el paciente y que se alcance la hora programada. Ningún cambio puede preceder a la creación ni al último evento de esa cita.

La misma persona puede recibir ofertas para horas distintas que no se crucen. Rechazar o dejar sin respuesta una de ellas conserva las demás. Al aceptar, sale de la lista de ese centro y especialidad. El sistema registra como descartadas (`unavailable`) las otras ofertas pendientes de esa lista y las incompatibles por horario. Cada cupo afectado pasa al siguiente candidato si aún hay tiempo y personas elegibles.

## Defensa técnica con 5.000 personas

Ejecuta `node scripts/benchmark-waiting.ts`. El programa genera 5.000 candidatos del mismo centro y especialidad, conserva las 153 citas y comprueba el orden completo con una clave independiente en 31 ejecuciones. En una medición local con Node 26.15.1 la mediana fue **1,70 ms**. Se mide solo el filtrado y ordenamiento en memoria. El tiempo depende del equipo y excluye PostgreSQL, la red, la verificación del resultado y la interfaz.

La prioridad clínica y el desempate se mantienen. Para cada cupo se construye un conjunto de pacientes ya contactados u ocupados, se recorre la lista una vez y se ordenan los elegibles. Con A citas, F ofertas previas, N personas y K elegibles, el coste esperado es `O(A + F + N + K log K)` y el espacio adicional es `O(A + F + K)`.

La prueba CA1 de `pnpm test:db` inserta 5.000 pacientes ficticios en PostgreSQL y recorre 50 páginas de 100 entradas. Contrasta la secuencia completa con un orden independiente por prioridad, antigüedad y código de paciente. Cada prueba elimina sus propios datos al terminar.

Para comparar la navegación por cursor con los saltos por número de página, ejecuta `pnpm test:db` y luego `pnpm benchmark:pagination` en `cupo_test`. Consulta [los resultados con hasta 100.000 entradas](docs/performance.md#paginación-de-la-lista-de-espera).

En bases existentes, aplica la migración `0002_waiting_page` con `pnpm db:migrate` en desarrollo local o `pnpm neon:migrate` con la conexión directa de tu rama de pruebas `cupo-pr`. El índice sigue el orden clínico de la lista.

## Stack y decisiones

- Astro, React, TanStack Query, Tailwind CSS 4 y TypeScript para la interfaz. La demo incluye [Montserrat](https://github.com/google/fonts/tree/main/ofl/montserrat) en WOFF2 y una selección de [Material Design Icons de Pictogrammers](https://github.com/Templarian/MaterialDesign) en SVG. Ambos recursos funcionan sin conexión. Las licencias están en `public/fonts/OFL.txt` y `public/mdi-LICENSE.txt`. El complemento de Tailwind para Vite genera los estilos locales para ambos temas. Una API Node.js en el mismo proyecto aplica las reglas y persiste el estado. Cada sesión tiene su propia agenda ficticia. El perfil Secretaria gestiona las citas y ofertas. Jefa tiene acceso de consulta en la interfaz.
- La interfaz pide siete filas por página. La API filtra, ordena y pagina en SQL. La demo sin conexión comparte esas proyecciones en memoria.
- Las transiciones siguen el flujo del enunciado. La demo permite marcar una inasistencia desde el minuto siguiente al inicio hasta antes del término y guarda el minuto del registro manual. Solo se puede confirmar una cita antes de que termine. Una cancelación puede generar una oferta desde los 60 minutos de anticipación.
- Las ofertas se ordenan por prioridad e ingreso. Si hay empate exacto, se usa el identificador. Las citas de reemplazo conservan profesional, box, código de especialidad, código de consulta y horario. La aceptación valida de nuevo disponibilidad del paciente y el box, incluidos tramos que se superponen.
- Se conserva la cita cancelada y se crea otra al reasignar. El registro de ofertas guarda el momento de contacto y de respuesta con el perfil Secretaria. La API carece de operaciones para borrar ofertas. Si dos clientes intentan guardar sobre la misma versión de la sesión, una operación recibe un conflicto y actualiza su agenda.
- La alerta de riesgo usa la fecha de referencia fija y la ventana inclusiva de 90 días del historial, con un mínimo de dos inasistencias.
- El paquete asigna todas las citas de la agenda a CEN-01. Se preservan los códigos de la Norma Técnica N°231 presentes en los datos. El panel diferencia las cancelaciones ya incluidas en los archivos porque no traen una hora de cancelación.

### API REST v1

Astro sirve las rutas de `src/pages/api/` tanto en desarrollo como en la vista previa y Vercel. React usa `/api/v1/` en todas las vistas. La ruta `/api/agenda` se retiró. [Scalar](http://localhost:4321/docs/) y [OpenAPI](public/openapi.json) documentan las 15 consultas y 9 operaciones de escritura.

Al consultar `GET /api/v1/session` sin identificador, la respuesta contiene `data.workspace` nulo, `data.version` igual a cero y `data.serverNow` en milisegundos Unix. La consulta no crea una sesión. Para una sesión existente, el servicio procesa los vencimientos antes de responder. En PostgreSQL, la consulta de sesión devuelve los metadatos sin reconstruir la agenda. Cuando hay cierres pendientes o cambia el día, el servidor procesa únicamente las citas y ofertas vencidas, actualiza el día cuando corresponde y repite la consulta de la vista.

Las otras consultas GET devuelven `data` junto a `meta.version` y `meta.serverNow`. Las colecciones contienen `data.items` y `data.pagination` con `total`, `page` y `limit`. La primera página es 1. El tamaño predeterminado es 20 y el máximo 100. Una página superior a la última devuelve la última disponible. Cada consulta de PostgreSQL usa la misma instantánea para la versión, el recuento y las filas.

| Ruta bajo `/api/v1/` | Datos |
| --- | --- |
| `clock` | Reloj, hora simulada, próximo vencimiento y cantidad de cupos pendientes |
| `appointments` | Citas por grupo, fechas, centro, paciente, especialidad, profesional y box. Incluye los totales por grupo |
| `appointments/{id}` y `appointments/{id}/events` | Detalle con riesgo e historial independiente |
| `waiting-list` | Espera por centro, especialidad, prioridad y paciente |
| `slots` y `slots/{id}/candidates` | Cupos con destinatario y prioridad de la oferta vigente, y candidatos elegibles en orden de asignación |
| `offers` | Ofertas por cita, paciente, fechas y respuesta. El filtro `search` busca por código de cita, paciente o texto de respuesta sin distinguir tildes |
| `reports/metrics` y `reports/reminders` | Indicadores y recordatorios priorizados |
| `catalogs/specialties`, `catalogs/professionals`, `catalogs/centers` y `catalogs/boxes` | Catálogos paginados |

Por ejemplo, abre `/api/v1/appointments?desde=2026-12-17&hasta=2026-12-17&group=confirmed&limit=7` o `/api/v1/waiting-list?center=CEN-01&priority=Alta&page=1&limit=7`. Los parámetros son específicos de cada ruta y se documentan en Scalar. Omite los filtros vacíos.

El middleware valida con Zod que el identificador sea un único UUID v4 en minúsculas. La API v1 devuelve `data` en caso de éxito y `error.code` junto con `error.message` en caso de error. Las respuestas usan `Cache-Control: no-store`.

### Escrituras de la API v1

Las nueve operaciones se pueden probar en el grupo **Operaciones** de Scalar. Envía JSON con un máximo de 2.048 bytes. Para iniciar una demo usa `POST /api/v1/session/reset` sin parámetros de consulta. Genera un UUID v4 en minúsculas con `crypto.randomUUID()` y envíalo como `workspace` en el cuerpo. El reloj arranca el 16 de diciembre a las 12:00, o en el minuto indicado por `at` dentro de los tres días de la demo. El reinicio conserva las sesiones anteriores.

Si la primera acción es cambiar el estado de una cita sin iniciar el reloj, la interfaz envía `{"version":0,"create":true}` a la ruta de transición con un `workspace` nuevo en la URL. La API crea la sesión y registra el cambio en una sola operación. Reutilizar ese identificador con `create` devuelve un conflicto.

En todas las demás escrituras añade `?workspace=<uuid>` a la URL y usa el último `data.version` o `meta.version` recibido. Solo el reinicio y la configuración del reloj aceptan `at`. Las demás operaciones usan la hora del servidor aplicada a la simulación.

| Método y ruta bajo `/api/v1/` | Cuerpo JSON |
| --- | --- |
| `POST session/reset` | `workspace` nuevo y `at` opcional |
| `PUT clock` | `version` y `at` en formato `AAAA-MM-DD HH:mm` |
| `POST appointments/{id}/confirm`, `arrival`, `attend`, `cancel` o `no-show` | `version` |
| `POST slots/{id}/offers` | `version` |
| `POST offers/{id}/response` | `version` y `reply` con `accepted`, `rejected` o `unanswered` |

Para reproducir la reasignación de Cardiología desde una sesión nueva, configura el reloj en `2026-12-17 08:55` y cancela `CIT-0068`. La primera oferta se registra al cancelar. Los campos opcionales `pendingOffer` y `clockView` permiten mostrar el paciente y el contador al confirmar la escritura, y la agenda se refresca en segundo plano si faltan filas. Usa el valor completo de `data.offer.id` para rechazar la oferta de PAC-022 y aceptar la siguiente de PAC-014. Comprueba `data.replacement` y consulta `GET /api/v1/offers?workspace=<uuid>&appointment=CIT-0068` para revisar el historial.

Pedir la oferta de un cupo con oferta pendiente devuelve la vigente. Si se agotaron los candidatos y el cupo aún no empezó, la solicitud vuelve a evaluar la disponibilidad. Una oferta respondida no se puede reutilizar para responder en nombre de otra persona.

Conserva el mismo UUID y versión al reintentar una petición. Un reinicio repetido, una versión obsoleta o una respuesta reemplazada devuelven 409. Consulta la sesión y el recurso afectado antes de volver a actuar. Una transición fuera de horario devuelve 422. Los cierres automáticos pendientes pueden guardarse aunque se rechace la acción. En PostgreSQL, el bloqueo de la sesión, la comprobación de versión, las citas, el reloj, la espera, las recuperaciones, las ofertas y los eventos forman una sola transacción.

### Carga por vista y caché

Al [cancelar una cita](docs/screenshots/cancellation-loading.png), el detalle mantiene visibles el paciente y el horario mientras el servidor procesa el cambio. El diálogo de [gestión de cupos](docs/screenshots/offer-loading.png) muestra el estado de carga solo si falta información de la oferta. Las acciones vuelven a estar disponibles al terminar la operación. Los indicadores respetan la preferencia de movimiento reducido.

La primera visita consulta la sesión y el reloj. Con el día simulado resuelto, pide la página de citas y los catálogos de especialidades, profesionales y boxes. Tras 150 ms de puntero o foco se pueden [anticipar lecturas de navegación](docs/system-flow.md#precarga-al-navegar), incluida la página de espera y sus centros. El detalle reutiliza la fila de la agenda cuando su versión coincide. En línea, el historial se precarga al mantener el cursor o el foco sobre el botón de detalle. Si hay un único cupo disponible tras cancelar, la pestaña de cupos reutiliza la oferta recibida. Jefatura solicita indicadores y recordatorios, y carga el historial al seleccionar su pestaña.

React difiere las vistas secundarias con `React.lazy`. TanStack Query separa la caché en memoria por sesión, recurso y parámetros, comparte peticiones simultáneas y cancela los fetch obsoletos. Los resultados de agenda, espera, cupos, indicadores y recordatorios se mantienen frescos 30 segundos. Los eventos y ofertas duran un minuto, los profesionales, centros y boxes una hora, y las especialidades un día. La ficha se conserva vigente cinco segundos. El reloj se sincroniza bajo demanda. Al escribir se invalidan los recursos afectados y se reutilizan el estado, el reloj y los eventos que devuelva el servidor. El reinicio limpia la caché. Consulta [cómo medir cada solicitud](docs/performance.md#medir-una-solicitud-en-desarrollo).

### Recorrido de una operación de agenda

La interfaz usa `src/lib/dashboard/agenda-client.ts` para consultar la API o ejecutar la demo autónoma. Astro genera el HTML inicial de `src/components/Dashboard.tsx` y React lo hidrata en el navegador. Los componentes se organizan por vista en `src/components/`. Los hooks de sincronización y paginación están en `src/hooks/`. El controlador de `src/lib/dashboard/` conserva la sesión y descarta respuestas atrasadas. Para la demo local, `scripts/offline.ts` reúne los módulos de React y la aplicación en un solo HTML con Vite.

| Módulo | Responsabilidad |
| --- | --- |
| `server/agenda-api.ts` | Seleccionar la conexión PostgreSQL del entorno e inicializar el servicio. |
| `server/api/` | Validar las solicitudes de la API v1 y traducir los resultados a respuestas HTTP. |
| `server/services/postgres-agenda.ts` | Coordinar la transacción, la comprobación de versión y el guardado. |
| `server/services/appointment-actions.ts` | Preparar el estado de cada cita, aplicar las reglas compartidas y reunir los cambios de los cierres y las reasignaciones. |
| `server/services/resource-service.ts` | Solicitar el recurso y gestionar la repetición de la lectura si el reloj requiere cierres. |
| `server/repositories/` | Consultar los datos de cada operación y guardar sus efectos por lotes. |
| `src/lib/agenda.ts` y `src/lib/simulation-time.ts` | Aplicar R1–R7 y calcular los límites temporales con el instante recibido. |
| `src/lib/agenda-query.ts` | Preparar el índice, los filtros, la paginación y los datos del informe. |

La primera escritura copia las citas y la espera dentro de PostgreSQL. En una sesión existente, confirmar una cita sin vencimientos pendientes solo transfiere al servidor la versión, los datos de sincronización y la cita con sus antecedentes. La selección de candidatos usa un límite de una persona por cupo. Consulta [las mediciones de escritura](docs/performance.md#escrituras-en-postgresql).

Los 15 recursos de lectura obtienen sus datos, la versión y el reloj en una sola sentencia por intento. Cada intento de lectura o escritura usa un único instante para resolver los vencimientos y la acción solicitada. Si una cita vence al mismo tiempo que se intenta registrar su llegada, se guarda el cierre y la API rechaza la llegada. Una lectura puede repetirse hasta completar tres intentos si otra petición se anticipa al guardar. Las acciones de usuario devuelven un conflicto sin repetirse.

Para probar el comportamiento de referencia sin HTTP ni PostgreSQL, ejecuta `node --test test/agenda-service.test.ts`. Las pruebas controlan el tiempo y usan un repositorio en memoria. La demo sin conexión conserva su propia persistencia y comparte las reglas con el servidor.

## Identidad visual

La agenda es la vista inicial de Secretaría. La navegación horizontal permite pasar a la lista de espera y deja más espacio para comparar las columnas de la agenda. En pantallas pequeñas, la cabecera se organiza en varias filas y la barra se desplaza horizontalmente. El selector de perfil abre el panel de Jefatura sin reiniciar la sesión. El pie identifica los datos ficticios y ofrece acceso a la documentación de la API cuando se usa el servidor.

La cabecera muestra solo el logotipo de UC CHRISTUS. En modo claro usa azul y morado. En modo oscuro usa la versión blanca directamente sobre el fondo de la cabecera, según las referencias de marca compartidas. Astro incluye el [SVG del logotipo](https://github.com/josecastrod/Portafolio/blob/44f71ff102a91f61bb997250451e199acb1d0857/img/logo-ucchristus.svg) dentro del HTML para que se vea también sin conexión. La marca pertenece a UC CHRISTUS. Cupo Clínico es una demo independiente con datos ficticios. Consulta los [lineamientos de uso de marca](https://www.ucchristus.cl/informacion/uso-de-marca).

## Botones y acciones

Los componentes `Button`, `IconButton`, `Dialog`, `PatientSearch` y `Pagination` viven en `src/components/ui/`. El catálogo `src/lib/button-config.ts` define el texto, el nombre del icono MDI y la variante de cada acción. Los estilos de ambos temas se mantienen en `src/styles/buttons.css`. Las filas de citas y ofertas reutilizan los mismos controles de React.

La paleta sigue las muestras visuales del sistema de diseño UC CHRISTUS compartidas para la demo. Cuando una etiqueta hexadecimal difiere de la muestra, se usa el color observado. Los botones azules y morados cambian a texto oscuro al pasar el cursor. El tema oscuro y los textos de alerta con mayor contraste son adaptaciones de esta demo.

| Variante | Uso | Color base |
| --- | --- | --- |
| Azul sólido | Confirmar, aceptar, marcar atendida, registrar llegada, ver ofertas y reiniciar la demo | `#0A6BE4` |
| Morado sólido | Ver el detalle de una cita | `#872899` |
| Morado con borde | Registrar rechazo o llamada sin respuesta | `#872899` |
| Alerta con borde | Marcar inasistencia | `#A36C0C` |
| Rojo con borde | Cancelar una cita | `#F13F3F` |
| Gris con borde | Cancelar sin modificar la oferta o limpiar filtros | `#53565A` |
| Transparente | Cerrar | `#53565A` |

Los tamaños `sm`, `md` y `lg` tienen alturas mínimas de 32, 40 y 48 px. Durante el guardado, el botón activado indica que la operación sigue en curso y el diálogo bloquea los envíos repetidos.

## Publicar en Vercel

Importa la carpeta como proyecto Astro con Node.js 26.x. `vercel.json` instala las dependencias y compila con el adaptador de Vercel. En Vercel el servidor selecciona Neon automáticamente. Configura `DATABASE_URL` como secreto en cada entorno y vuelve a desplegar para aplicar los cambios.

| Entorno | Conexión |
| --- | --- |
| Production | URL agrupada de la rama `production`. |
| Preview | URL agrupada de una rama independiente de pruebas, por ejemplo `cupo-pr14`. |
| Local | `pnpm dev` usa Docker. `pnpm dev:neon` usa la URL agrupada de la rama seleccionada en `.env.local`. |

Antes de publicar, aplica las migraciones de `drizzle/` con una conexión directa a la rama correspondiente y carga la plantilla mediante `seedDemo` de `server/db/seed.ts`. Los comandos `pnpm neon:migrate` y `pnpm neon:seed` están restringidos a ramas de pruebas. El proceso de compilación no modifica la base. Valida `/api/v1/session`, `/docs/`, el reinicio, la recarga y ambos perfiles primero en Preview y después del merge en producción.

## Fuera de alcance y validación

El alcance se limita a datos ficticios y a elegir entre dos perfiles. Login real, llamadas, mensajes e integración con ficha clínica quedan fuera. La demo sin conexión tiene su propia persistencia en el navegador.

Codex ayudó a implementar la interfaz, API, reglas y pruebas. Para validar los resultados se contrastaron los CSV y el JSON de aceptación con los datos de la demo. Se reprodujeron conflictos de horarios, ofertas simultáneas y cambios fuera de secuencia. Las pruebas cubren además la concurrencia, la persistencia y los límites de tiempo.

- Ejecuta `node --test --test-isolation=none test/*.test.ts` para ver el resultado de cada caso individual.
- En Chromium se verificaron la vista previa con API local y la demo sin conexión en ancho móvil. El recorrido incluyó los tres días, filtros, la marca de riesgo, llegada anticipada, rechazo de atención prematura, atención al inicio y reinicio.
