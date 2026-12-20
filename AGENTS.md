# Repository Guidelines

## Idioma y estilo

- **Todos los comentarios del código deben estar en español.** Aplica esta regla al escribir o modificar comentarios de línea, bloques y documentación en línea, incluidas las pruebas y los scripts.
- Escribe en inglés los identificadores, nombres de archivos, pruebas y mensajes técnicos. Conserva los campos existentes de la API, como `paciente_id`. Redacta en español los textos de interfaz.
- Usa importaciones de tipo con `import type` y extensiones `.ts` explícitas en rutas relativas de módulos TypeScript para la ejecución directa en Node.js. Usa módulos ES, dos espacios, comillas simples y TypeScript estricto sin punto y coma final. Usa PascalCase para componentes Astro, kebab-case para archivos de módulos y camelCase para funciones. Usa Prettier y ESLint según la configuración del repositorio.

## Estructura y reglas de negocio

- Organiza páginas en `src/pages/`, componentes en `src/components/`, estilos Tailwind en `src/styles/` y recursos en `src/assets/` o `public/`.
- Centraliza R1–R7 en `src/lib/agenda.ts` para compartir las reglas entre la API y la demo sin conexión. Mantén filtros y paginación en `src/lib/agenda-query.ts`.
- Mantén los cálculos temporales en `src/lib/simulation-time.ts`. El servidor y la demo sin conexión proporcionan el instante a las reglas.
- Astro expone las rutas de `src/pages/api/v1/`. Mantén el middleware de sesión en `src/middleware.ts`. `server/agenda-api.ts` conecta dependencias y `server/api/` gestiona HTTP. Mantén `public/openapi.json` y Scalar sincronizados con las rutas v1. Organiza los servicios en `server/services/` y los repositorios en `server/repositories/`.
- Mantén el acceso a datos del navegador en `src/lib/dashboard/agenda-client.ts` y los módulos de interfaz en `src/lib/dashboard/`.

## Desarrollo y validación

Usa Node.js 26.x y pnpm 12.29.0.

- Instala con `pnpm install --frozen-lockfile` y prepara PostgreSQL según el README antes de iniciar con `pnpm dev`.
- Antes de entregar, ejecuta `pnpm lint`, `pnpm run format:check`, `pnpm check`, `pnpm test`, `pnpm test:components`, `pnpm build` y `pnpm run build:offline`.
- Verifica los cambios de agenda con `pnpm preview` y `dist/demo-local.html`. Ejecuta `pnpm test:db` antes de `pnpm test:e2e` para preparar `cupo_test`.
- Usa `node:test` y `node:assert/strict` en `test/*.test.ts`. Identifica la regla o criterio correspondiente, por ejemplo R4 o CA5. Cubre límites horarios, rechazos y regresiones.

## PostgreSQL y Neon

- Define el esquema en `server/db/schema.ts` y versiona el SQL y los metadatos generados con `pnpm db:generate` en `drizzle/`.
- Para cambios de base de datos, ejecuta `pnpm test:db` con la instancia de pruebas de Compose. Mantén estas pruebas en `test/db/*.test.ts` y las pruebas sin base de datos en `test/*.test.ts`.
- Reserva `pnpm db:migrate` y `pnpm db:seed` para desarrollo. Conserva `.env.db` solo en local.
- Para Neon usa una rama de pruebas con prefijo `cupo-pr`. Mantén `.neon` y `.env.local` fuera de Git. Usa `pnpm neon:migrate` y `pnpm neon:seed` con la conexión directa y `pnpm dev:neon` con la agrupada.

## Ramas, commits y pull requests

Usa ramas descriptivas como `fix/disponibilidad-paciente`. Conserva los cambios ajenos. Agrupa cada funcionalidad con sus pruebas y documentación en un mismo commit.

Sigue Conventional Commits. Usa únicamente `feat`, `fix`, `refactor`, `docs`, `style`, `test`, `perf`, `build`, `ci`, `chore` o `revert`. Incluye un alcance cuando corresponda.

Escribe el título en español, con verbo en infinitivo, breve y sin punto final. **El cuerpo es obligatorio.** Sepáralo con una línea en blanco y explica en español qué cambió y por qué.

```text
fix(agenda): impedir atenciones anticipadas

Validar la hora de inicio para evitar que una atención anticipada
permita asignar otra cita en el mismo horario.
```

Para cambios incompatibles, añade `!` antes de los dos puntos y un pie `BREAKING CHANGE:` en español.

Redacta título y descripción del PR en español. Detalla la validación, vincula incidencias relacionadas y adjunta capturas para cambios visuales.

## Seguridad y despliegue

Usa datos ficticios. Nunca publiques credenciales, sesiones ni `.cupo-data/`. Recuerda que subir cambios a `main` despliega automáticamente en Vercel.
