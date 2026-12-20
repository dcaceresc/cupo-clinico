# Plan de migración de Cupo Clínico

**Estado** — Arquitectura acordada. Las PR #3 a #14 indican el orden previsto después de la PR #2. GitHub asignará los números definitivos al abrirlas.

El objetivo es migrar a TypeScript, separar la API por casos de uso y cargar solo los datos necesarios para la vista activa. Cada merge debe dejar la demo operativa en Vercel, conservar el diseño actual, las reglas R1–R7, el aislamiento entre sesiones y el reloj controlado por el servidor.

**Decisión pendiente** — La entrega del desafío no exige el HTML autónomo. Se propone retirarlo en la PR #14 con confirmación previa. Mientras siga vigente, conservar su compilación, su persistencia en el navegador y sus pruebas. El entorno local con Docker ejecutará la aplicación completa con API y PostgreSQL.

## Hoja de ruta

| PR prevista | Fase | Entrega | Complejidad |
| --- | --- | --- | --- |
| #3 | Código | Migración completa a TypeScript | Alta |
| #4 | Código | Separación del dominio y la infraestructura | Alta |
| #5 | Datos | Docker, PostgreSQL y Drizzle | Media |
| #6 | Datos | Persistencia relacional y Neon | Muy alta |
| #7 | API | API REST nativa de Astro | Media |
| #8 | API | Consultas paginadas | Alta |
| #9 | API | Operaciones transaccionales | Muy alta |
| #10 | Interfaz | Componentes React | Muy alta |
| #11 | Interfaz | TanStack Query, carga diferida y caché | Alta |
| #12 | Interfaz | Sincronización temporal | Alta |
| #13 | Calidad | Pruebas, rendimiento e integración continua | Alta |
| #14 | Entrega | Limpieza, documentación y despliegue | Media |

## Arquitectura objetivo

```text
Vercel · Astro + TypeScript
├── Interfaz · React + Tailwind CSS
│   └── TanStack Query → Fetch → /api/v1/
└── API REST · Astro
    ├── OpenAPI + Scalar
    └── Validación · Zod
        └── Servicios y reglas R1–R7
            └── Repositorios · Drizzle ORM y migraciones
                └── PostgreSQL
                    ├── Docker · desarrollo y pruebas
                    └── Neon · producción
```

Desarrollo y producción compartirán el esquema, las migraciones y los servicios. Las credenciales de PostgreSQL se usarán exclusivamente en el servidor. El navegador solicitará datos a la API. Cada sesión de la demo mantendrá sus propios cambios sobre datos ficticios.

## Fase 1 — Modernización del código

### PR #3 — Migración completa a TypeScript

Rama `refactor/migracion-typescript`

- Configurar TypeScript en modo estricto y evitar `any` y tipos implícitos.
- Migrar los módulos JavaScript del frontend, backend, scripts y pruebas a `.ts`. Tipar también los componentes Astro.
- Definir tipos de dominio, estados y contratos de API. Conservar los campos existentes, incluido `paciente_id`.
- Adaptar importaciones, ejecución de pruebas, compilación y scripts de la demo sin conexión.
- Incorporar `astro check` y `tsc --noEmit` a la validación. Actualizar las convenciones de `AGENTS.md`.

**Criterio de cierre** — El proyecto compila sin errores de tipos. Las pruebas y ambas versiones de la demo conservan el comportamiento actual. React, PostgreSQL y los cambios de API quedan para las siguientes PR.

### PR #4 — Separación del dominio y la infraestructura

Rama `refactor/arquitectura-dominio`

- Dividir los módulos grandes y separar la interfaz, los servicios, las reglas de negocio y la persistencia.
- Mantener una única implementación de R1–R7 en funciones comprobables mediante pruebas unitarias.
- Definir repositorios para la persistencia y centralizar el manejo de errores.
- Aislar el reloj simulado de la infraestructura para poder probar los límites horarios con tiempos deterministas.

**Criterio de cierre** — Las pruebas del dominio se ejecutan sin base de datos. La API actual mantiene sus contratos y sigue funcionando con la persistencia existente.

## Fase 2 — PostgreSQL e infraestructura

### PR #5 — PostgreSQL local, Docker y Drizzle ORM

Rama `feat/postgresql-drizzle`

- Configurar Docker Compose con PostgreSQL para desarrollo y una base independiente para pruebas.
- Incorporar Drizzle ORM y Drizzle Kit, migraciones versionadas y scripts de carga de datos ficticios.
- Validar las variables de entorno con Zod y documentarlas sin incluir credenciales.

#### Modelo relacional inicial propuesto

| Tabla | Responsabilidad |
| --- | --- |
| `sessions` | Sesiones independientes de la demo |
| `simulation_clocks` | Configuración del reloj de cada sesión |
| `patients` | Pacientes |
| `professionals` | Profesionales |
| `specialties` | Especialidades |
| `centers` | Centros médicos |
| `boxes` | Boxes de atención |
| `appointments` | Citas |
| `waiting_list` | Lista de espera |
| `offers` | Ofertas de recuperación |
| `appointment_events` | Historial de eventos |
| `recoveries` | Recuperaciones de cupos |

**Criterio de cierre** — Se puede crear la base desde cero, aplicar las migraciones y reproducir los datos de la demo localmente sin credenciales de Neon.

### PR #6 — Persistencia relacional y conexión con Neon

Rama `feat/persistencia-postgresql`

- Implementar repositorios con Drizzle y configurar la conexión a Neon desde el servidor.
- Agregar transacciones, índices para filtros y búsquedas, y restricciones de solapamiento de horarios conforme a R6.
- Controlar las escrituras concurrentes, aislar las sesiones y definir la limpieza de sesiones antiguas.
- Conservar el reloj simulado y el historial de cada sesión. Evitar duplicar catálogos inmutables por visitante.
- Preparar y probar la transición desde Redis. Documentar cómo se tratarán las sesiones existentes y cómo revertir el cambio antes de activar PostgreSQL en producción.
- Mantener temporalmente la persistencia anterior para permitir la reversión.

**Criterio de cierre** — La aplicación actual funciona sobre PostgreSQL local y en un entorno de prueba con Neon. Verificar aislamiento, conflictos simultáneos, persistencia al recargar y reinicio de la demo antes del cambio en producción.

## Fase 3 — Rediseño de la API

### PR #7 — Infraestructura de API REST con Astro

Rama `feat/api-rest-astro`

- Configurar el adaptador de Astro para Vercel y rutas de servidor nativas bajo `src/pages/api/v1/`.
- Incorporar middleware de sesión, validaciones con Zod, respuestas consistentes y errores HTTP estandarizados.
- Mantener temporalmente `/api/agenda` para la interfaz y los consumidores actuales.
- Compartir los servicios y las reglas entre las rutas nuevas y la ruta anterior.

**Criterio de cierre** — Las rutas de servidor funcionan localmente y en una vista previa de Vercel. La interfaz existente sigue operativa.

### PR #8 — Endpoints de consulta y paginación

Rama `feat/api-consultas-paginadas`

| Método | Ruta | Función |
| --- | --- | --- |
| GET | `/api/v1/session` | Sesión actual |
| GET | `/api/v1/clock` | Reloj simulado |
| GET | `/api/v1/appointments` | Agenda filtrada y paginada |
| GET | `/api/v1/appointments/:id` | Detalle de cita |
| GET | `/api/v1/appointments/:id/events` | Historial de cita |
| GET | `/api/v1/waiting-list` | Lista de espera paginada |
| GET | `/api/v1/slots` | Cupos disponibles |
| GET | `/api/v1/slots/:id/candidates` | Candidatos elegibles |
| GET | `/api/v1/offers` | Ofertas |
| GET | `/api/v1/reports/metrics` | Indicadores de jefatura |
| GET | `/api/v1/reports/reminders` | Recordatorios priorizados |
| GET | `/api/v1/catalogs/specialties` | Especialidades |
| GET | `/api/v1/catalogs/professionals` | Profesionales |
| GET | `/api/v1/catalogs/centers` | Centros |
| GET | `/api/v1/catalogs/boxes` | Boxes |

- Aplicar filtros, ordenamiento estable y paginación directamente en PostgreSQL.
- Seleccionar únicamente las columnas requeridas y limitar el tamaño máximo de cada página.
- Documentar parámetros, respuestas y errores en OpenAPI y Scalar.
- Probar con 5.000 registros de espera y verificar el orden de prioridad y antigüedad entre páginas.

**Criterio de cierre** — Cada vista puede obtener sus datos de forma independiente. Consultar la agenda no devuelve la lista de espera ni los informes completos.

### PR #9 — Endpoints de escritura y reglas transaccionales

Rama `feat/api-operaciones-agenda`

| Método | Ruta | Función |
| --- | --- | --- |
| POST | `/api/v1/session/reset` | Reiniciar demo |
| PUT | `/api/v1/clock` | Configurar reloj |
| POST | `/api/v1/appointments/:id/confirm` | Confirmar cita |
| POST | `/api/v1/appointments/:id/arrival` | Registrar llegada |
| POST | `/api/v1/appointments/:id/attend` | Registrar atención |
| POST | `/api/v1/appointments/:id/cancel` | Cancelar cita |
| POST | `/api/v1/appointments/:id/no-show` | Registrar inasistencia |
| POST | `/api/v1/slots/:id/offers` | Generar oferta |
| POST | `/api/v1/offers/:id/response` | Responder oferta |

- Validar las transiciones de estado y mantener la autoridad temporal del servidor.
- Aplicar en una transacción cada operación junto con sus efectos en citas, ofertas, recuperaciones e historial.
- Evitar efectos duplicados ante reintentos y gestionar conflictos concurrentes.
- Actualizar OpenAPI y Scalar con ejemplos de éxito y rechazo para cada operación.

**Criterio de cierre** — Los flujos completos se pueden ejecutar desde la API nueva sin depender de la interfaz. Las pruebas cubren rechazos, concurrencia y límites horarios.

## Fase 4 — Migración del frontend

### PR #10 — Integración de React y estructura de componentes

Rama `refactor/interfaz-react`

- Integrar React con Astro y migrar progresivamente la interfaz a componentes `.tsx`.
- Separar componentes reutilizables y componentes de negocio.
- Conservar Tailwind CSS, ambos temas, diseño adaptable, navegación y accesibilidad.
- Mantener operativos los flujos existentes durante el cambio de interfaz.

#### Estructura propuesta

```text
src/
├── components/
│   ├── ui/
│   ├── layout/
│   ├── agenda/
│   ├── appointments/
│   ├── waiting-list/
│   ├── offers/
│   ├── reports/
│   └── simulation/
├── hooks/
├── lib/
├── pages/
│   └── api/
│       └── v1/
├── server/
│   ├── db/
│   ├── domain/
│   ├── repositories/
│   ├── services/
│   └── validators/
├── styles/
└── types/
```

**Criterio de cierre** — Comparar la interfaz anterior y la nueva en escritorio y móvil, en ambos temas y perfiles. Adjuntar capturas a la PR.

### PR #11 — TanStack Query, carga diferida y caché

Rama `perf/carga-diferida-consultas`

- Configurar `QueryClient` y hooks por recurso. Conectar React con la API v1 mediante Fetch.
- Cargar datos al entrar en cada sección y diferir el código de componentes secundarios con `React.lazy`.
- Mostrar indicadores de carga, estados vacíos y errores recuperables.
- Cancelar consultas obsoletas y evitar peticiones simultáneas duplicadas.
- Separar las claves de caché por sesión, recurso, fecha, pestaña, filtros y página según corresponda.
- Invalidar selectivamente las consultas afectadas por cada operación. Adaptar la compilación autónoma para que siga funcionando al abrir el HTML local.

| Acción | Datos que se solicitan |
| --- | --- |
| Abrir la aplicación | Sesión, reloj, agenda del día y catálogos necesarios |
| Abrir la lista de espera | Página de espera correspondiente |
| Abrir el detalle de cita | Detalle e historial de esa cita |
| Abrir jefatura | Indicadores y recordatorios |

#### Tiempos iniciales de frescura propuestos

| Recurso | Frescura |
| --- | --- |
| Especialidades | 24 horas |
| Profesionales y boxes | 1 hora |
| Agenda y lista de espera | 30 segundos |
| Historial | 1 minuto |
| Indicadores | 30 segundos |
| Detalle de cita | Bajo demanda |
| Reloj | Sin caché HTTP |

Estos valores orientan la reutilización de datos. Las operaciones y vencimientos invalidan las consultas afectadas aunque sigan dentro del intervalo de frescura.

**Criterio de cierre** — Verificar en la red del navegador que la interfaz deja de descargar el estado completo, carga solo la vista activa y descarta respuestas obsoletas al cambiar rápidamente de fecha o filtros.

### PR #12 — Sincronización del reloj y actualización automática

Rama `feat/sincronizacion-temporal`

- Integrar el reloj con TanStack Query. El servidor determina el tiempo y aplica los vencimientos.
- Actualizar visualmente los segundos sin consultar la API cada segundo.
- Resincronizar al recuperar el foco y al alcanzar vencimientos relevantes. Invalidar los datos afectados por cierres automáticos.
- Sincronizar las pestañas abiertas y limpiar la caché al reiniciar o cambiar de sesión.

| Situación | Comportamiento que se debe conservar |
| --- | --- |
| Cita agendada al término | Cancelación automática sin liberar cupo |
| Cita confirmada sin llegada al término | Inasistencia automática |
| Cita con llegada registrada | Conservar la llegada |
| Inasistencia manual | Desde el minuto siguiente al inicio hasta antes del término |
| Reinicio de la demo | Reloj activo desde el 16 de diciembre de 2026 a las 12:00 |
| Recarga de la página | Conservar el reloj y mostrar la fecha simulada |
| Oferta pendiente al inicio de la cita | Vencimiento automático con registro en el historial |

**Criterio de cierre** — Para una cita de 09:30 a 10:00, comprobar el registro manual desde las 09:31 y el cierre automático a las 10:00. Verificar el comportamiento al recargar, cambiar de día, reabrir una pestaña y reiniciar la demo.

## Fase 5 — Calidad, rendimiento y entrega

### PR #13 — Pruebas, rendimiento e integración continua

Rama `test/integracion-rendimiento`

- Consolidar las pruebas incorporadas en cada PR de reglas R1–R7, PostgreSQL, contratos de API y concurrencia.
- Cubrir componentes React, recorridos completos con Playwright y regresiones visuales.
- Ejecutar un benchmark con 5.000 pacientes en espera. Documentar el entorno, el volumen transferido, las consultas y los tiempos observados.
- Configurar GitHub Actions, ESLint y Prettier según las convenciones del repositorio.

| Métrica | Objetivo inicial |
| --- | --- |
| Respuesta inicial de agenda | Menos de 10 KB de JSON sin comprimir |
| Consultas periódicas para avanzar los segundos del reloj | 0 |
| Registros de espera enviados al abrir la agenda | 0 |
| Registros por página de agenda y espera | 7 |
| Peticiones simultáneas duplicadas para la misma consulta | 0 |
| Errores de TypeScript | 0 |

**Criterio de cierre** — La integración continua ejecuta las validaciones en cada PR. Comparar las mediciones con los objetivos e indicar cualquier desviación y su causa.

### PR #14 — Limpieza final, documentación y despliegue

Rama `chore/finalizar-migracion`

- Verificar que todos los consumidores usan la API v1 antes de eliminar `/api/agenda`.
- Tras validar la transición a PostgreSQL, retirar Upstash Redis y la persistencia de sesiones en archivos JSON.
- Eliminar código JavaScript reemplazado, dependencias y configuraciones obsoletas.
- Retirar la demo HTML autónoma únicamente si se confirma esa decisión. En ese caso, actualizar también scripts, pruebas, CI y documentación.
- Actualizar `README.md` y `AGENTS.md`. Documentar el modelo relacional, instalación con Docker, variables de entorno, migraciones y carga inicial.
- Finalizar la documentación de OpenAPI y Scalar. Verificar el despliegue en Vercel y Neon con datos ficticios.

**Criterio de cierre** — Una instalación limpia permite ejecutar la aplicación localmente siguiendo el README. La demo publicada, la documentación de la API y los flujos de ambos perfiles funcionan tras el despliegue.

## Método de trabajo para cada PR

1. Partir de `main` actualizado después del merge anterior y crear la rama indicada.
2. Limitar los cambios al alcance de la PR. Incluir las pruebas y documentación de la funcionalidad en el mismo commit.
3. Validar con Node.js 26.x y pnpm 12.29.0. Ejecutar `pnpm test`, `pnpm build` y, mientras siga disponible, `pnpm run build:offline`. Añadir las comprobaciones de tipos, integración y calidad conforme se incorporen.
4. Revisar el código y probar localmente. Para cambios de agenda, verificar `pnpm preview` y, mientras exista, `dist/demo-local.html`. Cubrir límites, rechazos y regresiones.
5. Preparar el commit y enviar la PR cuando se indique. Usar Conventional Commits con título en infinitivo y cuerpo en español. Documentar cambios incompatibles, validación, incidencias relacionadas y capturas para cambios visuales.
6. Verificar la compatibilidad antes del merge. Cada cambio en `main` despliega automáticamente en Vercel. Mantener fuera del repositorio las credenciales, las sesiones y `.cupo-data/`.
7. Comprobar el despliegue después del merge antes de comenzar la siguiente PR.
