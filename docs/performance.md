# Calidad y rendimiento de la agenda

## Medir una solicitud en desarrollo

Con `pnpm dev` o `pnpm dev:neon`, abre la pestaña Red del navegador, filtra por `/api/v1/` y selecciona una petición. El encabezado de respuesta `Server-Timing` indica duraciones en milisegundos. La vista previa y la compilación de producción omiten estas métricas.

| Métrica | Qué incluye |
| --- | --- |
| `total` | Tiempo dentro del middleware de la API hasta obtener la respuesta |
| `body` | Lectura y decodificación del JSON de entrada |
| `read` | Lectura del recurso, incluida la sincronización que requiera |
| `write` | Obtención del servicio y ejecución de la mutación |
| `transaction` | Transacción de PostgreSQL, incluida la espera de conexión y los viajes de red a la base |
| `json` | Construcción de la respuesta JSON satisfactoria |

Las mediciones se superponen. Por ejemplo, la transacción forma parte de la escritura. No sumes las columnas. El total excluye el transporte al navegador y el renderizado. Para comparar ejecuciones separa la primera solicitud en frío de las siguientes.

## Resultados locales

Medición del 20 de diciembre de 2026 en Linux x86-64, AMD Ryzen 5 5600X, Node.js 26.15.1, pnpm 12.29.0 y PostgreSQL 18.7 en Docker. Se usaron 153 citas de la demo y 5.000 pacientes ficticios en espera en una sesión de prueba.

| Operación | Respuestas | Bytes de JSON | Sentencias SQL | Mediana | P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Apertura del 16/12 | 6 | 1.923 | 6 | 3,04 ms | 5,04 ms |
| Agendadas del 17/12 | 1 | 2.256 | 1 | 1,75 ms | 1,82 ms |
| Primera página de espera antes de la migración `0002` | 1 | 1.640 | 1 | 27,61 ms | 28,05 ms |

La apertura consulta en paralelo la sesión y el reloj, y después solicita en paralelo las citas y los catálogos de especialidades, profesionales y boxes. El 16/12 solo hay una cita agendada. Su respuesta ocupa **459 bytes**. El 17/12 permite medir una página completa. La espera es la consulta más lenta de las tres. La API devuelve siete filas con el total de 5.000.

Cada escenario de lectura de `pnpm benchmark:db` hace una ejecución de calentamiento y 31 mediciones. La tabla recoge la serie local con una sentencia por recurso. La mediana y el percentil 95 corresponden a las posiciones 16 y 30 de la serie ordenada. Drizzle cuenta las sentencias, incluidas las de apertura y cierre de transacciones. Se miden los cuerpos UTF-8 sin comprimir y el tiempo desde la creación de la petición en Node hasta la lectura del JSON, con validación, consultas y serialización. Se excluyen la preparación de datos, el transporte HTTP, los recursos estáticos y el renderizado. La latencia de Vercel y el arranque de Neon requieren mediciones en esos entornos.

### Lecturas por recurso

La prueba de PostgreSQL cuenta las sentencias de los 15 recursos de lectura de la API v1. Con una sesión sin vencimientos, cada uno utiliza una sentencia. Los indicadores y los recordatorios antes requerían cuatro, incluidos el inicio y el cierre de la transacción. La consulta de candidatos también pasó de cuatro a una en el caso de un cupo inexistente. Para un cupo abierto, la consulta actual incorpora la selección de candidatos en la misma sentencia y devuelve la página solicitada.

La medición cuenta sentencias enviadas a PostgreSQL. El motor puede consultar varias tablas para responder. Si hay vencimientos, se procesan dentro de una transacción y el servicio repite la lectura con la nueva versión.

## Paginación de la lista de espera

Ejecuta `pnpm benchmark:pagination` sobre `cupo_test`. El programa aplica las migraciones, prepara la demo y revierte cada muestra ficticia al terminar. Compara páginas de siete entradas sin filtros en PostgreSQL 18.7 local. Ambos recorridos usan el índice `waiting_page_idx` y calculan el total exacto en la misma sentencia. PostgreSQL limita las filas antes de consultar los datos de pacientes y especialidades.

| Entradas | Página | Mediana con OFFSET (ms) | Mediana con cursor (ms) | P95 con OFFSET (ms) | P95 con cursor (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 5.000 | 1 | 1,89 | — | 3,06 | — |
| 5.000 | 358 | 2,18 | 1,90 | 3,21 | 2,37 |
| 5.000 | 715 | 2,80 | 1,80 | 3,99 | 2,77 |
| 50.000 | 1 | 4,31 | — | 5,19 | — |
| 50.000 | 3.572 | 10,63 | 4,62 | 14,36 | 6,85 |
| 50.000 | 7.143 | 17,84 | 4,48 | 22,04 | 5,46 |
| 100.000 | 1 | 8,01 | — | 11,20 | — |
| 100.000 | 7.143 | 25,05 | 9,48 | 28,82 | 13,00 |
| 100.000 | 14.286 | 41,18 | 8,67 | 56,29 | 12,90 |

Tras el calentamiento se alterna el orden de ejecución de los dos métodos y se toman 31 muestras por método. Se comprueban las entradas, el orden, la página y el total. La medición incluye la validación de parámetros, la consulta y la generación de cursores. Excluye obtener la página anterior, el transporte HTTP y el renderizado. La primera página se pide sin cursor.

Con 100.000 entradas, la mediana de la última página bajó un 79 %. El cursor permite continuar desde la última combinación de prioridad, fecha de ingreso, paciente, centro y especialidad. El coste del recuento exacto aún crece con la cantidad de entradas que cumplen los filtros. Estos tiempos locales no permiten predecir la latencia de Neon.

## Escrituras en PostgreSQL

En una sesión con 5.000 pacientes en espera, **confirmar una cita pasó de transferir 5.155 filas a transferir 2**. La primera contiene la versión bloqueada y la segunda reúne el reloj y la cita con sus antecedentes. La consulta de confirmación no accede a la lista de espera. Para seleccionar al siguiente candidato se pide una sola fila elegible por cupo.

### Cómo reproducir la comparación

Ejecuta `pnpm test:db` y después `pnpm benchmark:db` en la base de pruebas. La línea base corresponde al commit `41a2daa`, con el mismo instrumento de medición y el repositorio anterior. Ambas series usaron PostgreSQL 18.7 local en una instancia temporal independiente de Docker, Node.js 26.15.1 y 153 citas. No se midió Neon.

Cada tamaño de espera se prueba con 31 recorridos de la misma cita ficticia, sin reloj activo ni vencimientos. Cada recorrido confirma, cancela, rechaza la primera oferta y acepta la segunda. Se restaura la sesión entre recorridos fuera del intervalo medido. Los tiempos cubren el servicio y PostgreSQL, sin HTTP ni actualizaciones posteriores de la interfaz. La primera creación de una sesión, los cierres y la reasignación de ofertas incompatibles pueden requerir trabajo adicional.

La flecha separa la línea base del resultado nuevo. Las sentencias incluyen el inicio y el cierre de la transacción. El controlador de PostgreSQL cuenta mensajes `DataRow` devueltos a Node.js. Este valor no indica cuántas filas examinó internamente el motor. Se muestran máximos para ambos recuentos y percentiles en milisegundos para la duración.

| Espera | Acción | Sentencias | Filas | Mediana (ms) | P95 (ms) |
| ---: | --- | ---: | ---: | ---: | ---: |
| 40 | Confirmar | 14 → 5 | 195 → 2 | 5,37 → 3,06 | 12,16 → 5,48 |
| 40 | Cancelar | 16 → 6 | 196 → 3 | 6,32 → 4,75 | 12,36 → 6,89 |
| 40 | Rechazar | 15 → 6 | 200 → 3 | 5,96 → 4,17 | 9,91 → 7,31 |
| 40 | Aceptar | 17 → 6 | 203 → 3 | 5,98 → 4,08 | 11,29 → 6,90 |
| 5.000 | Confirmar | 14 → 5 | 5.155 → 2 | 24,59 → 2,14 | 32,62 → 2,77 |
| 5.000 | Cancelar | 16 → 6 | 5.156 → 3 | 31,06 → 3,53 | 37,47 → 4,47 |
| 5.000 | Rechazar | 15 → 6 | 5.160 → 3 | 28,91 → 3,52 | 35,09 → 5,11 |
| 5.000 | Aceptar | 17 → 6 | 5.163 → 3 | 30,65 → 3,29 | 41,36 → 4,42 |
| 50.000 | Confirmar | 14 → 5 | 50.155 → 2 | 212,61 → 1,98 | 258,08 → 3,67 |
| 50.000 | Cancelar | 16 → 6 | 50.156 → 3 | 254,33 → 3,43 | 338,24 → 5,45 |
| 50.000 | Rechazar | 15 → 6 | 50.160 → 3 | 263,74 → 3,41 | 323,78 → 4,97 |
| 50.000 | Aceptar | 17 → 6 | 50.163 → 3 | 254,41 → 2,94 | 309,22 → 4,62 |

Frente a la versión intermedia `b2e26e8`, confirmar pasó de 6 a 5 sentencias, cancelar y rechazar de 7 a 6 y aceptar de 8 a 6.

El benchmark exige al menos un 50 % menos de sentencias por operación y un máximo de 2 filas al confirmar o 3 en las demás acciones de este recorrido. También informa la mediana de la variación de memoria de JavaScript en bytes (`heapDelta`). Con 50.000 entradas, la variación al confirmar pasó de 32.708.488 a 128.184 bytes. La recolección de basura puede producir valores negativos, por lo que esta diferencia no mide el máximo de memoria ni se usa como requisito de aprobación.

Con 50.000 pacientes, `EXPLAIN (ANALYZE, BUFFERS)` mostró un recorrido del índice `waiting_candidates_idx` para encontrar al siguiente candidato y de `appointments_patient_idx` para excluir solapamientos. Se conservaron los índices existentes.

## Detalle y gestión de cupos en Neon

Se midieron cuatro lecturas por recurso sobre la plantilla de una rama de pruebas en São Paulo con la conexión agrupada abierta. Los rangos incluyen el viaje a PostgreSQL y el procesamiento del repositorio. La medición de ofertas y cupos usa la plantilla sin ofertas pendientes.

| Recurso | Sentencias anteriores | Sentencias actuales | Antes | Después |
| --- | ---: | ---: | ---: | ---: |
| Detalle | 4 | 1 | 248–320 ms | 65–67 ms |
| Historial | 5 | 1 | 288–330 ms | 64–87 ms |
| Ofertas | 4 | 1 | 241–291 ms | 65–73 ms |
| Cupos | 4 | 1 | 228–301 ms | 67–68 ms |

Antes de añadir la precarga, en una prueba de lectura con `pnpm dev:neon` y Chromium, la ficha de CIT-0068 apareció en 32 ms desde el clic. El historial terminó de cargar a los 214 ms. La segunda apertura usó solo la caché. Estos valores dependen de la red y del estado del servidor. En desarrollo con Neon, las conexiones inactivas del proceso se conservan hasta 60 segundos para facilitar su reutilización durante la revisión de la ficha.

En la medición original el umbral de precarga del historial era de 100 ms. Ahora se usan 150 ms para todos los controles de navegación. En otra prueba con la misma cita y 350 ms de espera sobre el botón antes del clic, la ficha apareció a los 37 ms y el historial a los 40 ms desde el clic. Tanto la apertura como la reapertura aprovecharon la precarga sin nuevas solicitudes. Un clic inmediato puede tener que esperar el historial.

La cancelación se validó en PostgreSQL local con Playwright. La prueba retiene la respuesta de cancelación y comprueba que no se muestra un cupo hasta que el servidor lo confirma. Con la agenda filtrada por el paciente original, supervisa las peticiones durante la cancelación, el rechazo y la aceptación. Con un solo cupo pendiente se reutiliza la oferta al abrir la pestaña de cupos. Con varios se solicita la página ordenada al servidor. Confirmar y luego registrar la llegada con el detalle abierto requiere dos POST en el caso probado. Cada escritura todavía requiere una transacción. No se midieron escrituras remotas.

## Latencia de red

La API se ejecuta en São Paulo (`gru1`), junto a la región de Neon (`aws-sa-east-1`). Antes del cambio, Vercel ejecutaba la función en Washington (`iad1`). Cada consulta SQL secuencial añadía un viaje entre regiones. Para verificar la ubicación después de desplegar, revisa la región de la función en Vercel y el encabezado `x-vercel-id` de una respuesta de la API.

La apertura pasó de 26 a 6 sentencias SQL. El reloj, la sesión, los catálogos, la agenda y la espera leen sus datos y la versión de sesión en una sola sentencia por petición. Si vence una cita, el servidor sigue procesando el cambio y vuelve a leer los datos. El benchmark comprueba la cantidad de sentencias sin vencimientos pendientes.

## Criterios del plan

| Métrica | Objetivo | Observación local |
| --- | --- | --- |
| JSON inicial sin comprimir | Menos de 10.000 bytes | 1.923 bytes en conjunto |
| Peticiones para avanzar los segundos | 0 | 0 durante el avance de las 08:55 sin cierres pendientes |
| Pacientes en espera enviados al abrir | 0 | 0 identificadores de la muestra y ninguna petición a la lista |
| Filas por página completa | 7 | 7 en agenda y 7 en espera |
| Peticiones idénticas simultáneas | 0 | 0 en el recorrido de navegación |
| Errores de TypeScript | 0 | 0 |

Playwright observa las peticiones de Chromium contra la vista previa con PostgreSQL en la base temporal `cupo_test`. En una apertura sin sesión previa, los seis cuerpos sumaron 1.889 bytes. El benchmark de PostgreSQL incluye en la respuesta de sesión un UUID de 36 caracteres en lugar de `null`, lo que explica los 34 bytes adicionales. Comprueba la carga inicial, el cambio al día siguiente, el regreso desde caché, la espera, los informes y el avance del reloj. La prueba de PostgreSQL verifica por separado el contenido y orden de las 50 páginas de 100 pacientes. Los tiempos varían con la carga del equipo y se informan sin imponer un umbral en CI.

## Reproducción

Prepara `.env.db` y levanta PostgreSQL como se explica en [el README](../README.md#postgresql-local). Las pruebas y el benchmark usan exclusivamente `cupo_test`. La prueba de paginación y el benchmark eliminan sus propios datos. Las sesiones ficticias de Playwright permanecen hasta detener el contenedor de pruebas.

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm run format:check
pnpm check
pnpm test
pnpm test:components
pnpm test:db
pnpm benchmark:db
pnpm benchmark:pagination
pnpm build
pnpm run build:offline
pnpm exec playwright install chromium --only-shell
pnpm test:e2e
```

Playwright inicia la vista previa en el puerto 4371 y abre también `dist/demo-local.html` con la red desactivada. Compara [ocho capturas](../test/e2e/screenshots/) de agenda y jefatura en modo claro y oscuro a 375 y 1366 píxeles. Se admite hasta un 0,2 % de píxeles diferentes por imagen. Para un cambio de diseño intencional, revisa las diferencias en `test-results/`, ejecuta `pnpm exec playwright test visual.spec.ts --update-snapshots` y revisa las imágenes nuevas antes de incluirlas.

[GitHub Actions](../.github/workflows/quality.yml) ejecuta los controles en cada PR y al actualizar main. Levanta únicamente el servicio de pruebas con una contraseña efímera. Ante una regresión visual conserva solo las imágenes de diferencias.
