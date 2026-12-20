# Cómo funciona Cupo Clínico

**Abrir una cita y guardar un cambio siguen caminos distintos.** Al abrir el detalle, React reutiliza la cita visible de la versión actual y el historial disponible en caché. Para confirmarla, envía el identificador y la versión de la sesión. El servidor verifica la versión y procesa solo los vencimientos y los datos necesarios para esa acción. Una confirmación ordinaria en una sesión existente no consulta la lista de espera.

La [plantilla de la demo](../src/data/demo.json) contiene **153 citas y 40 entradas en espera**. Las [5.000 entradas](../scripts/waiting-fixture.ts) pertenecen a una prueba de rendimiento. Las cantidades reales de cada sesión pueden cambiar.

## 1. Qué hace cada parte

```mermaid
flowchart LR
  U[Usuario] --> R[React]
  R <--> Q[Controlador y TanStack Query]
  Q <--> C[Cliente de agenda]
  C <-->|HTTP y JSON| A[Astro API v1]
  A --> L[Lecturas por recurso]
  A --> M[Operaciones de agenda]
  L -->|Si hay vencimientos| M
  L <--> P[(PostgreSQL)]
  M <--> P
  M <--> D[Reglas de agenda y tiempo]
  C <-->|Archivo local| O[Demo sin conexión]
  O <--> D
  O <--> S[(Almacenamiento del navegador)]
```

| Parte | Responsabilidad | Código |
| --- | --- | --- |
| Pantalla | Muestra agenda, espera, ofertas e informes. Recoge las acciones del usuario | [Dashboard](../src/components/Dashboard.tsx) |
| Controlador | Mantiene el estado compartido y una única caché. Coordina los cambios de sesión y reloj | [controller.ts](../src/lib/dashboard/controller.ts), [synchronization.ts](../src/lib/dashboard/synchronization.ts) |
| Consultas | Define claves, vigencia y recursos afectados. Anticipa lecturas de navegación | [query-keys.ts](../src/lib/dashboard/query-keys.ts), [prefetch.ts](../src/lib/dashboard/prefetch.ts) |
| Escrituras del navegador | Envía el cambio, gestiona conflictos y aplica la respuesta confirmada a la caché | [mutations.ts](../src/lib/dashboard/mutations.ts), [cache-updates.ts](../src/lib/dashboard/cache-updates.ts) |
| Cliente | Construye URL, parámetros y cuerpos JSON. Elige HTTP o modo local | [agenda-client.ts](../src/lib/dashboard/agenda-client.ts) |
| API | Valida sesión, método, parámetros y cuerpo. Devuelve JSON | [Middleware](../src/middleware.ts), [lecturas](../server/api/resources.ts), [escrituras](../server/api/mutations.ts) |
| Servicios | Coordinan consultas, cierres automáticos, reglas y persistencia | [Lectura](../server/services/resource-service.ts), [agenda](../server/services/postgres-agenda.ts) |
| Dominio | Decide si se puede ejecutar la acción y qué más cambia | [agenda.ts](../src/lib/agenda.ts), [simulation-time.ts](../src/lib/simulation-time.ts) |
| Base de datos | PostgreSQL local o Neon. Drizzle y SQL consultan las tablas y guardan cambios | [Conexión](../server/agenda-api.ts), [esquema](../server/db/schema.ts) |

## 2. Desde que abres la página hasta que ves las citas

1. [Astro](../src/pages/index.astro) entrega el HTML con las fechas disponibles. React activa los controles. La agenda en línea se obtiene por la API.
2. [useDashboard](../src/hooks/useDashboard.ts) busca en `localStorage` el identificador de la sesión anterior, llamado `workspace`. Sin identificador, la API consulta una plantilla compartida de solo lectura. Abrir la web por primera vez no crea una copia en PostgreSQL.
3. El navegador pide en paralelo `GET /api/v1/session` y `GET /api/v1/clock`. Si tiene sesión, añade `?workspace=<uuid>` a ambas. Si la sesión trae una versión más nueva, repite la lectura del reloj.
4. La sesión devuelve `workspace`, `version` y `serverNow`. El reloj devuelve su configuración, la hora simulada, el próximo cierre y el número de recuperaciones abiertas. Con esa información React elige el día inicial.
5. Ya sincronizado el reloj, [Agenda](../src/components/agenda/Agenda.tsx) solicita la página de citas y los catálogos de especialidades, profesionales y boxes. En una visita nueva sin caché son normalmente **seis peticiones de datos** contando las dos anteriores. La lista de espera tiene su propia pantalla.

Ejemplo de consulta inicial, con los parámetros ordenados para facilitar la lectura.

```http
GET /api/v1/appointments?group=scheduled&desde=2026-12-16&hasta=2026-12-16&page=1&limit=7
```

El servidor valida los filtros y aplica el rango de fechas, grupo y paginación en PostgreSQL. Devuelve `data.items` y `data.pagination` con página, límite, total y conteos por grupo. La interfaz muestra **7 filas por página**. La API usa 20 si se omite el límite y acepta hasta 100. Calcular el total puede requerir examinar más filas de las que se devuelven.

| Pestaña | Estados incluidos |
| --- | --- |
| Agendadas | `agendada` |
| Confirmadas | `confirmada`, `llego` |
| Historial | `atendida`, `cancelada`, `no_asistio` |

Al cambiar un filtro se vuelve a la primera página. Para buscar un paciente se normaliza su código y se esperan 200 ms mientras se escribe. TanStack Query identifica cada consulta por sesión, recurso y parámetros. Si tiene una respuesta vigente, puede reutilizarla.

### Precarga al navegar

Tras 150 ms de puntero o foco de teclado en un control habilitado, el navegador puede anticipar hasta dos operaciones simultáneas.

| Control | Qué se anticipa |
| --- | --- |
| Día anterior o siguiente | Primera página del día con el grupo y los filtros actuales |
| Paginación | Página contigua con los mismos parámetros de búsqueda |
| Lista de espera | Página y filtros de la última visita en esa sesión, o primera página, y catálogo de centros |
| Cupos disponibles | Primera página de cupos con las ofertas pendientes |
| Selector de perfil | Módulo JavaScript de informes antes de la primera visita a jefatura |

El clic reutiliza la misma clave aunque la petición siga en curso. Al salir del control se cancela la lectura anticipada si sigue sin usarse. Una descarga de JavaScript ya iniciada puede terminar. Se omite la precarga en la demo local, sin conexión, con ahorro de datos, durante una escritura y con la pestaña oculta. Ninguna interacción de precarga envía formularios ni solicita mutaciones.

## 3. Abrir una cita

Seguiremos la cita ficticia **CIT-0053**, del 17 de diciembre. Los ejemplos usan un UUID y una hora de servidor de ejemplo. La confirmación y la cancelación se reprodujeron con el servicio de agenda en memoria y los datos de la demo.

[AppointmentDetail](../src/components/appointments/AppointmentDetail.tsx) utiliza dos recursos. Si la página visible corresponde a la versión actual y no se ha invalidado, React muestra la ficha desde la fila y solo pide el historial que falte. Las acciones esperan al historial para comprobar sus límites horarios. En línea, mantener el cursor o el foco sobre el botón de detalle durante 150 ms adelanta la primera página del historial. El navegador omite la precarga si detecta ahorro de datos o si la pestaña está oculta y limita estas lecturas a dos simultáneas. Si falta la ficha se consulta por ID. Cada lectura requiere una sentencia SQL cuando no hay vencimientos pendientes.

```http
GET /api/v1/appointments/CIT-0053
GET /api/v1/appointments/CIT-0053/events?page=1&limit=7
```

El [repositorio de lectura](../server/repositories/postgres-resources.ts) consulta el recurso, la versión y el reloj en una sola sentencia. Las [proyecciones SQL](../server/repositories/resource-projections.ts) determinan las columnas y los filtros de cada recurso. Las lecturas y escrituras comparten los [fragmentos de SQL](../server/repositories/agenda-sql.ts) que calculan el próximo cierre y excluyen candidatos incompatibles.

Para una cita, PostgreSQL filtra por sesión e ID. Para el detalle también obtiene la especialidad, el tipo de identificador y el indicador de riesgo según las inasistencias previas. Para los eventos verifica que la cita exista y devuelve su historial paginado, del más reciente al más antiguo.

```json
{
  "data": {
    "cita_id": "CIT-0053",
    "fecha_hora": "2026-12-17 09:00",
    "duracion_min": 30,
    "profesional_id": "PROF-02",
    "box": "B2",
    "especialidad": "Cardiología",
    "especialidad_codigo": "3",
    "tipo_consulta_codigo": "1",
    "paciente_id": "PAC-111",
    "tipo_identificador": "7",
    "estado": "agendada",
    "centro_id": "CEN-01",
    "risk": false
  },
  "meta": { "version": 0, "serverNow": 1800000000000 }
}
```

React usa el estado, la hora y los eventos para habilitar acciones. El servidor vuelve a validar cada acción al recibirla.

**Excepción importante.** Las lecturas comprueban también la versión y el reloj. Con el reloj activo, PostgreSQL calcula el siguiente vencimiento entre las citas y recuperaciones de la sesión. Si ya venció algo o cambió el día, el servicio bloquea la sesión, vuelve a comprobar el reloj, procesa las filas vencidas y repite la lectura. Por eso incluso un GET de detalle puede provocar escrituras. Sin vencimientos, el detalle no carga la lista de espera.

## 4. Pulsar Confirmar

```mermaid
sequenceDiagram
    actor U as Usuario
    participant F as React
    participant A as API de Astro
    participant S as Servicio de agenda
    participant P as PostgreSQL
    U->>F: Confirmar CIT-0053
    F->>A: POST confirm con workspace y versión
    A->>S: transition a confirmada
    S->>P: Iniciar transacción
    alt Sesión existente
        S->>P: Bloquear sesión y consultar versión
        S->>S: Comprobar versión
    else Primera transición
        S->>P: Copiar plantilla dentro de PostgreSQL
    end
    S->>P: Leer reloj, CIT-0053 y antecedentes juntos
    opt Hay vencimientos
        S->>P: Procesar cierres y releer la cita si cambió
    end
    S->>S: Validar la acción
    S->>P: Guardar cambios, incrementar versión y confirmar
    P-->>S: Guardado correcto
    S-->>A: Resumen de la operación
    A-->>F: JSON con estado y versión
    F->>A: GET clock
    F->>A: Consultar vistas activas afectadas
    F-->>U: Actualizar detalle, historial y agenda
```

### Lo que envía el navegador

Si es la primera acción, el cliente genera un UUID. El cuerpo solicita crear la sesión desde la plantilla y confirmar la cita en la misma operación, sin iniciar el reloj.

```http
POST /api/v1/appointments/CIT-0053/confirm?workspace=11111111-1111-4111-8111-111111111111
Content-Type: application/json

{"version":0,"create":true}
```

En una sesión existente solo se envía la versión actual en el cuerpo, por ejemplo `{"version":7}`. La URL identifica la cita y la acción. El navegador no envía el paciente completo, el horario, la lista de espera ni el nuevo estado como texto libre.

### Lo que hace el servidor

1. El middleware comprueba que haya como máximo un `workspace` y que sea un UUID v4 en minúsculas. La ruta valida el método, el tipo JSON, el tamaño máximo de 2.048 bytes y los campos permitidos.
2. La API convierte `confirm` en la orden interna `{ action: 'transition', id: 'CIT-0053', status: 'confirmada', version: 0 }`. La creación se indica aparte.
3. El [servicio](../server/services/postgres-agenda.ts) abre una transacción. Para una sesión nueva reserva el UUID y copia las citas y la espera desde la plantilla mediante `INSERT ... SELECT` en PostgreSQL. Si se rechaza la primera acción, revierte la creación.
4. En una sesión existente, el [repositorio](../server/repositories/postgres-context.ts) bloquea la fila de sesión con `SELECT ... FOR UPDATE`. Si la versión es antigua, la operación termina con 409 antes de consultar la cita. Tras comprobar la versión, una sola sentencia lee el reloj y la cita con sus antecedentes.
5. Cuando hay vencimientos, se procesan en orden de agenda los que correspondan al instante del servidor. Se guardan por lotes, incluidos los que queden fuera de la página visible. Estos cierres pueden persistir aunque se rechace la acción del usuario.
6. El [servicio de acciones](../server/services/appointment-actions.ts) prepara la cita, su último evento, la recuperación y la oferta pendiente si existen. En un reemplazo se tiene en cuenta la aceptación que lo originó. Si un cierre modificó la cita, se vuelve a consultar antes de validar. Las reglas compartidas con la demo validan la transición.
7. El [repositorio de cambios](../server/repositories/postgres-changes.ts) actualiza el estado, agrega el evento y aumenta la versión una vez dentro de la misma transacción. El reloj solo se escribe cuando cambia su configuración o el día. Reaplicar el minuto actual conserva los segundos e incrementa la versión para mantener el contrato de la API.

### Lo que recibe React

```json
{
  "data": {
    "workspace": "11111111-1111-4111-8111-111111111111",
    "version": 1,
    "serverNow": 1800000000000,
    "cita_id": "CIT-0053",
    "estado": "confirmada",
    "recovery": null,
    "offer": null,
    "replacement": null
  }
}
```

El navegador conserva el nuevo UUID. Cuando la primera transición crea una sesión a partir de la plantilla, puede reutilizar sus vistas activas bajo la clave nueva. Si el usuario reinicia o cambia a otra sesión, se descarta la caché anterior. La cita sale de Agendadas y aparece en Confirmadas. El detalle queda abierto y muestra el resultado.

**Coste de una confirmación posterior.** En una sesión existente sin cierres pendientes, el servicio recibe dos filas de PostgreSQL. La primera contiene la versión y la segunda reúne los datos de sincronización y la cita con sus antecedentes. Este recuento excluye las consultas posteriores de React.

## 5. Cancelar y reasignar un cupo

Seguimos con la misma sesión, en la versión 1. Son las 12:00 simuladas del día 16 y la cita empieza el día 17 a las 09:00.

```http
POST /api/v1/appointments/CIT-0053/cancel?workspace=11111111-1111-4111-8111-111111111111
Content-Type: application/json

{"version":1}
```

La API marca la cita como cancelada, registra el evento y evalúa cuánto falta para el inicio.

```mermaid
flowchart TD
  C[Cancelación válida] --> H{¿Faltan al menos 60 minutos?}
  H -->|No| L[late · Sin oferta]
  H -->|Sí| B[Buscar siguiente candidato]
  B --> E{¿Hay candidato y queda tiempo?}
  E -->|No| X[exhausted · Sin reasignar]
  E -->|Sí| P[open · Oferta pendiente]
  P -->|Rechazo o sin respuesta| B
  P -->|Aceptación válida| A[assigned · Nueva cita confirmada]
  P -->|Llega la hora de inicio| X
```

La selección se hace en el servidor. Busca el mismo centro y especialidad, excluye a quienes ya recibieron esa oferta y a quienes tienen citas u ofertas pendientes superpuestas. Ordena por prioridad alta, media y baja, luego por fecha de ingreso más antigua y finalmente por código de paciente. Elige al primero.

```json
{
  "data": {
    "workspace": "11111111-1111-4111-8111-111111111111",
    "version": 2,
    "serverNow": 1800000000000,
    "cita_id": "CIT-0053",
    "estado": "cancelada",
    "recovery": "open",
    "offer": { "id": "CIT-0053:PAC-022", "paciente_id": "PAC-022" },
    "replacement": null
  }
}
```

El ejemplo muestra los campos obligatorios. Cuando se genera una oferta, `pendingOffer` incluye además su prioridad, fecha de ingreso, hora y actor. Si no hubo otros vencimientos, `clockView` contiene el reloj, la hora simulada, el próximo cierre y la cantidad de cupos pendientes. Ambos campos son opcionales.

React publica la versión confirmada, actualiza la ficha, guarda la oferta en la caché de esa sesión y abre [el diálogo de oferta](../src/components/offers/OfferDialog.tsx). Si hay que completar la página de agenda con otra fila, se solicita en segundo plano. Si el contador indica un solo cupo, la pestaña de cupos utiliza la oferta confirmada y los datos del horario. Si hay varios se consulta la página ordenada en PostgreSQL. Al rechazar o registrar una llamada sin respuesta se puede mostrar al siguiente paciente por la misma vía.

Si faltan datos o ya hay otro cierre pendiente, el controlador vuelve a sincronizar el reloj. El diálogo puede recuperar la cita y solicitar `GET /api/v1/offers?appointment=CIT-0053&reply=pending&page=1&limit=1` con el mismo `workspace`.

```http
POST /api/v1/offers/CIT-0053%3APAC-022/response?workspace=11111111-1111-4111-8111-111111111111
Content-Type: application/json

{"version":2,"reply":"accepted"}
```

El identificador une cita y paciente. `%3A` representa los dos puntos. El servidor comprueba que la respuesta corresponde a la oferta que sigue pendiente.

- **Acepta** (`accepted`). Se verifica la disponibilidad del box, del paciente y del horario. Si todo sigue válido, queda cancelada la original, se crea `CIT-0053-R` confirmada para `PAC-022` y se quita su entrada de esa lista. Se descartan otras ofertas incompatibles para la misma persona y se intenta avanzar en esos cupos. La respuesta indica `version: 3`, `recovery: "assigned"` y `replacement: "CIT-0053-R"`.
- **Rechaza** (`rejected`) o **no contesta** (`unanswered`). Se registra la respuesta y se busca al siguiente candidato. Si lo hay, el diálogo sigue abierto. Si se agota la lista, la recuperación termina en `exhausted`.
- **Ya no está disponible**. Una oferta descartada queda en `unavailable`. Si el horario ya empezó, no se genera una nueva. Una respuesta atrasada nunca se aplica al paciente siguiente.

## 6. Qué puede hacer cada pantalla

Todas las rutas de las tablas llevan el prefijo `/api/v1`. En una sesión propia, el cliente añade `workspace` en la URL salvo al reiniciar. Las lecturas admiten GET y HEAD. El [contrato OpenAPI](../public/openapi.json) detalla filtros y esquemas. Scalar lo presenta en `/docs/`.

### Consultas

| GET | Qué recibe el servidor | Qué devuelve |
| --- | --- | --- |
| `/session` | Sesión opcional | Identificador, versión y hora del servidor dentro de `data` |
| `/clock` | Sesión opcional | Reloj, hora simulada, próximo cierre y cantidad de cupos abiertos |
| `/appointments` | Día o rango, grupo, filtros y página | Citas con riesgo, paginación y conteos |
| `/appointments/{id}` | ID de cita | Una cita con riesgo |
| `/appointments/{id}/events` | ID y página | Hora, acción, detalle y actor de cada evento |
| `/waiting-list` | Centro, especialidad, prioridad, paciente, página, límite y cursor opcional | Entradas ordenadas, total y cursores disponibles |
| `/slots` | Filtros y página | Cupos con oferta pendiente, paciente y prioridad |
| `/slots/{id}/candidates` | ID de cupo abierto y página | Candidatos elegibles para ese cupo |
| `/offers` | Cita, respuesta, búsqueda, fechas o página | Ofertas, pacientes, horas, respuestas y actores |
| `/reports/metrics` | Sesión | Cupos liberados, asignados, tardíos, agotados, cancelaciones de plantilla e inasistencias |
| `/reports/reminders` | Fechas, paciente, especialidad o página | Citas agendadas o confirmadas desde la referencia con al menos dos inasistencias históricas en la ventana de 90 días |
| `/catalogs/specialties`, `/catalogs/professionals`, `/catalogs/boxes`, `/catalogs/centers` | Paginación | Opciones de filtros y datos de centros |

### Navegar por la lista de espera

La primera petición usa `page=1&limit=7`. Si hay más entradas, el servidor incluye `meta.nextCursor`. Para avanzar, el navegador envía `page=2&limit=7` y añade ese valor como `cursor`. Para volver usa `meta.previousCursor` con el número de página anterior. El cliente trata ambos valores como opacos.

La precarga y la navegación comparten la caché por sesión, filtros, límite y página. Cuando falta la página solicitada, el navegador busca un cursor en las páginas vecinas que sigan válidas. Si cambia un filtro o se salta a una página sin cursor disponible, basta con enviar el número de página. La demo sin conexión conserva la paginación en memoria.

El servidor responde con HTTP 400 si el cursor tiene un formato inválido o pertenece a otra sesión, página, combinación de filtros o límite. Si solo cambió la versión de la sesión, PostgreSQL recalcula la página por número y la ajusta al nuevo total. La respuesta conserva `data.pagination` para los clientes anteriores.

### Cambios

| Método y ruta | Cuerpo de ejemplo | Condición o efecto |
| --- | --- | --- |
| POST `/appointments/{id}/confirm` | `{"version":1}` | Agendada → confirmada |
| POST `/appointments/{id}/arrival` | `{"version":2}` | Confirmada → llegó |
| POST `/appointments/{id}/attend` | `{"version":3}` | Llegó → atendida, desde el inicio de la cita |
| POST `/appointments/{id}/cancel` | `{"version":1}` | Agendada o confirmada → cancelada. Evalúa la recuperación |
| POST `/appointments/{id}/no-show` | `{"version":1}` | Agendada o confirmada → no asistió, desde un minuto después del inicio y antes del cierre |
| POST `/slots/{id}/offers` | `{"version":2}` | Conserva la oferta pendiente o intenta generar otra si el cupo lo permite |
| POST `/offers/{id}/response` | `{"version":2,"reply":"rejected"}` | Registra la respuesta y continúa o finaliza la recuperación |
| PUT `/clock` | `{"version":3,"at":"2026-12-17 08:00"}` | Ajusta el reloj de una sesión existente y procesa cierres |
| POST `/session/reset` | `{"workspace":"22222222-2222-4222-8222-222222222222","at":"2026-12-16 12:00"}` | Crea una sesión nueva con reloj. El UUID va en el cuerpo. La anterior permanece en la base |

Las cinco acciones sobre citas permiten `{"version":0,"create":true}` como primera transición. Las versiones de la tabla son ilustrativas. La consulta de candidatos y la creación explícita de ofertas están expuestas por la API. El cliente React actual usa la selección automática al cancelar o responder.

## 7. Cómo avanza el tiempo

Sin reloj activo, la referencia permanece fija en **16 de diciembre de 2026 a las 12:00**. Al configurar la hora por primera vez sin sesión se usa `session/reset`. Con sesión existente se usa `PUT /clock`, salvo que el usuario decida empezar de nuevo.

El servidor guarda la hora simulada de partida y el instante real de inicio. El navegador usa `serverNow` en milisegundos y el tiempo transcurrido para mostrar los segundos localmente. **No consulta PostgreSQL cada segundo.** Al alcanzar `nextCloseAt` o cambiar de día solicita una sincronización. El servidor usa su propia hora para resolver las reglas.

| Momento | Efecto automático |
| --- | --- |
| Empieza una cita con oferta pendiente | Se descarta la oferta y se cierra la recuperación |
| Termina una cita agendada | Se cancela por falta de confirmación, sin generar una oferta |
| Termina una cita confirmada sin llegada | Se registra la inasistencia |
| Cambia el día | Se actualiza el día de simulación y se procesan los cierres pendientes |

Los cierres pueden afectar citas fuera de la página visible. Se ejecutan al procesar solicitudes. Al volver a una pestaña suspendida, el tiempo transcurrido permite ponerse al día. El reloj no admite retroceder en la sesión y la simulación termina el 18 de diciembre a las 23:59:59.

## 8. Por qué aparecen más solicitudes después de guardar

Al confirmar, registrar la llegada o cancelar, el detalle muestra el estado solicitado como provisional. Mientras la escritura está en curso se bloquean nuevas acciones y la caché conserva los datos confirmados. Si falla, se retira el estado provisional y se sincroniza la sesión. Los cupos y sus destinatarios solo aparecen tras la respuesta del servidor.

El controlador utiliza los campos opcionales `clockView` y `newEvents` junto con el estado confirmado para actualizar el reloj, la ficha y la primera página del historial. Si la versión coincide y la página de agenda puede quedar completa, actualiza también las filas y los contadores en memoria. Cuando falta una fila, un reemplazo puede entrar en el filtro o hay otras páginas del historial visibles, pide al servidor las vistas pendientes. Si faltan datos de sincronización, hay cierres o se reasignan otras ofertas, vuelve a consultar el reloj.

La tabla indica los recursos que se invalidan. Solo se recargan las vistas activas que siguen desactualizadas después de aplicar la respuesta.

| Cambio en la misma sesión | Consultas que se marcan para actualizar |
| --- | --- |
| Confirmar, registrar llegada o atender | Agenda, detalle e historial de esa cita y recordatorios |
| Marcar inasistencia | Las anteriores y métricas |
| Cancelar | Las de confirmación más cupos, ofertas y métricas |
| Rechazar o no contestar | Cupos, ofertas, eventos y métricas |
| Aceptar | Todos los recursos dinámicos, incluida la espera |
| Ajustar reloj | Recursos dinámicos salvo espera |
| Detectar otra versión o vencimiento | Todos los recursos dinámicos |

El detalle se mantiene vigente cinco segundos. El reloj se considera desactualizado de inmediato. Las páginas de agenda y espera se conservan vigentes 30 segundos, los eventos y ofertas un minuto y los catálogos entre una y 24 horas. Estos plazos permiten reutilizar resultados cuando se solicita un recurso. No programan consultas periódicas.

**Dos pestañas.** La versión pertenece a toda la sesión. Si ambas ven la versión 2 y una guarda la 3, la otra puede recibir un conflicto aunque estuviera editando otra cita. [El navegador](../src/lib/dashboard/workspace.ts) comunica el identificador y la versión mediante `localStorage`. Las demás pestañas consultan al servidor. También se sincronizan al recuperar el foco o la conexión cuando corresponde.

### Si algo falla

```json
{
  "error": {
    "code": "conflict",
    "message": "La agenda cambió. Revisa el estado actualizado."
  }
}
```

| HTTP | Qué ocurrió |
| --- | --- |
| 400, 405, 413, 415 | Parámetros, sesión, JSON, método, tamaño o tipo de contenido inválidos |
| 404 | Sesión, cita, cupo, oferta o ruta inexistente |
| 409 | Conflicto de versión, creación duplicada u oferta que ya cambió |
| 422 | El estado o el horario impiden la acción |
| 500, 503 | Fallo interno o problema de acceso al almacenamiento |

El cliente intenta sincronizar la pantalla y muestra el error. No reenvía automáticamente una acción del usuario. Si la escritura fue aceptada y luego falla la consulta del reloj, conserva la versión devuelta. Si al sincronizar descubre que la sesión ya no existe, vuelve a la plantilla.

## 9. Qué cambia al abrir la demo sin conexión

Al abrir `dist/demo-local.html` mediante `file:`, React lee los datos incluidos en el HTML. [offline-session.ts](../src/lib/offline-session.ts) mantiene el estado en memoria y lo guarda completo en `localStorage` cuando hay cambios, si está disponible. Usa bloqueos del navegador cuando existen. [memory-resources.ts](../src/lib/memory-resources.ts) filtra y pagina en memoria. Las reglas de agenda son compartidas con el servidor.

En este modo no hay peticiones a la API ni acceso a PostgreSQL. La copia local es independiente de las sesiones en línea. Abrir la web y perder la conexión no cambia automáticamente al modo de archivo.

## 10. Cómo verificar la optimización

En la pestaña Red del navegador, filtra por `/api/v1/`, abre una cita y confírmala. Verás el detalle, los eventos, el POST y las lecturas posteriores según la caché. El tamaño de las respuestas HTTP no permite deducir las filas que PostgreSQL envió al servidor.

Para medir el backend, ejecuta `pnpm benchmark:db` sobre `cupo_test`. El programa registra sentencias SQL y filas devueltas durante la confirmación, la cancelación, el rechazo y la aceptación. Usa tres tamaños de lista y valida los límites de cada operación. Consulta [las mediciones y su metodología](performance.md#escrituras-en-postgresql).
