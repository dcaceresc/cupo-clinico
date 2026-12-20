# Calidad y rendimiento de la agenda

## Resultados locales

Medición del 20 de diciembre de 2026 en Linux x86-64, AMD Ryzen 5 5600X, Node.js 26.15.1, pnpm 12.29.0 y PostgreSQL 18.7 en Docker. Se usaron 153 citas de la demo y 5.000 pacientes ficticios en espera en una sesión de prueba.

| Operación | Respuestas | Bytes de JSON | Sentencias SQL | Mediana | P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Apertura del 16/12 | 6 | 1.923 | 6 | 3,04 ms | 5,04 ms |
| Agendadas del 17/12 | 1 | 2.256 | 1 | 1,75 ms | 1,82 ms |
| Primera página de espera | 1 | 1.640 | 1 | 27,61 ms | 28,05 ms |

La apertura consulta en paralelo la sesión y el reloj, y después solicita en paralelo las citas y los catálogos de especialidades, profesionales y boxes. El 16/12 solo hay una cita agendada. Su respuesta ocupa **459 bytes**. El 17/12 permite medir una página completa. La espera es la consulta más lenta de las tres. La API devuelve siete filas con el total de 5.000.

Cada escenario de `pnpm benchmark:db` hace una ejecución de calentamiento y 31 mediciones. La tabla recoge la serie local con una sentencia por recurso. La mediana y el percentil 95 corresponden a las posiciones 16 y 30 de la serie ordenada. Drizzle cuenta las sentencias, incluidas las de apertura y cierre de transacciones. Se miden los cuerpos UTF-8 sin comprimir y el tiempo desde la creación de la petición en Node hasta la lectura del JSON, con validación, consultas y serialización. Se excluyen la preparación de datos, el transporte HTTP, los recursos estáticos y el renderizado. La latencia de Vercel y el arranque de Neon requieren mediciones en esos entornos.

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
pnpm build
pnpm run build:offline
pnpm exec playwright install chromium --only-shell
pnpm test:e2e
```

Playwright inicia la vista previa en el puerto 4371 y abre también `dist/demo-local.html` con la red desactivada. Compara [ocho capturas](../test/e2e/screenshots/) de agenda y jefatura en modo claro y oscuro a 375 y 1366 píxeles. Se admite hasta un 0,2 % de píxeles diferentes por imagen. Para un cambio de diseño intencional, revisa las diferencias en `test-results/`, ejecuta `pnpm exec playwright test visual.spec.ts --update-snapshots` y revisa las imágenes nuevas antes de incluirlas.

[GitHub Actions](../.github/workflows/quality.yml) ejecuta los controles en cada PR y al actualizar main. Levanta únicamente el servicio de pruebas con una contraseña efímera. Ante una regresión visual conserva solo las imágenes de diferencias.
