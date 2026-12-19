# Cupo Clínico

Agenda ambulatoria para el desafío «No-show, cupos que no se pierden». El conjunto de datos es ficticio y el reloj de la simulación parte el **16 de diciembre de 2026 a las 12:00**.

## Ejecutar

Usa Node.js 22.23.4 o superior y pnpm 12.29.0.

```sh
pnpm install --frozen-lockfile
pnpm run dev
pnpm test
pnpm run build
```

Abre la URL indicada por Astro. `pnpm run preview` sirve el compilado y la API local. Por defecto, la API guarda una copia por sesión en `.cupo-data/`. El servidor local admite una sola instancia de escritura sobre ese directorio.

Para presentar sin conexión, ejecuta `pnpm run build:offline` y abre `dist/demo-local.html`. Esa versión usa el almacenamiento del navegador para la simulación. Usa la aplicación servida para evaluar la API y su persistencia.

## Mostrar la demo

1. En la barra superior elige **Secretaria**. La agenda abre en **Agendadas**. Todas las pestañas incluyen todas las fechas por defecto. Puedes indicar solo **Desde**, solo **Hasta** o ambos límites. Si eliges un rango personalizado, se conserva entre pestañas hasta restablecer las fechas. Busca por código de paciente, por ejemplo `PAC-052` o `052`, y filtra por rango de fechas, especialidad, profesional o box. **Historial** reúne las citas atendidas, canceladas y con inasistencia. Abre el detalle de la cita para registrar la llegada, la atención, la inasistencia o la cancelación según su estado.
2. En **Confirmadas y llegadas**, selecciona el 17 de diciembre de 2026 en **Desde** y **Hasta** y filtra por Cardiología. Abre la cita de las 10:00 de **PAC-200**, indica el 17 de diciembre a las 08:55 y pulsa **Cancelar cita**.
3. Al liberarse el cupo se abre **Gestión de cupos**. Pulsa **Cancelar** o Escape para dejar la oferta pendiente. La pestaña **★ Cupos disponibles** reúne todos los cupos pendientes de la sesión, incluso si hay filtros activos en la agenda. Pulsa **Ver ofertas** para retomar la llamada y revisa la prioridad y la fecha de ingreso de **PAC-022**. Registra el rechazo y después la aceptación de **PAC-014**. La nueva cita aparecerá confirmada en la agenda. La pestaña desaparece cuando se resuelve la última oferta.
4. Cambia el perfil a **Jefa** para revisar los cupos liberados y recuperados, las causas de pérdida y los recordatorios. En **Actividad**, consulta las ofertas y las respuestas registradas.
5. Vuelve a **Secretaria** para continuar en la misma agenda. Para repetir el recorrido, elige **Nueva sesión**. Si registras la cancelación a las 09:30, el sistema la clasificará como tardía.

## Stack y decisiones

- Astro, Tailwind CSS 4 y JavaScript para la interfaz. Los iconos de `@lucide/astro` se generan como SVG durante la compilación y funcionan sin conexión. El complemento de Tailwind para Vite genera los estilos locales para ambos temas. Una API Node.js en el mismo proyecto aplica las reglas y persiste el estado. Cada sesión tiene su propia agenda ficticia. El perfil Secretaria gestiona las citas y ofertas. Jefa tiene acceso de consulta en la interfaz.
- La API indexa las citas por día en memoria y reutiliza el índice de la agenda inicial y de la última sesión consultada mientras su contenido siga igual. La interfaz solicita siete citas por página. Los indicadores y las ofertas abarcan toda la sesión. La versión sin conexión aplica la misma consulta localmente. El almacenamiento de la demo todavía lee el JSON completo de cada sesión guardada. Para producción convendría consultar por centro y fecha con un índice de base de datos.
- Las transiciones siguen el flujo del enunciado. La inasistencia requiere una hora posterior al inicio de la cita. Si la hora inicial de la demo es anterior o igual al inicio, el botón muestra y usa la hora de término. Puedes indicar otra hora posterior al inicio. Una cancelación puede generar una oferta desde los 60 minutos de anticipación.
- Las ofertas se ordenan por prioridad e ingreso. Si hay empate exacto, se usa el identificador. Las citas de reemplazo conservan profesional, box, código de especialidad, código de consulta y horario. La aceptación valida de nuevo disponibilidad del paciente y el box, incluidos tramos que se superponen.
- Se conserva la cita cancelada y se crea otra al reasignar. El registro de ofertas guarda el momento de contacto y de respuesta con el perfil Secretaria. La API carece de operaciones para borrar ofertas. Si dos clientes intentan guardar sobre la misma versión de la sesión, una operación recibe un conflicto y actualiza su agenda.
- La alerta de riesgo usa la fecha de referencia fija y la ventana inclusiva de 90 días del historial, con un mínimo de dos inasistencias.
- El paquete asigna todas las citas de la agenda a CEN-01. Se preservan los códigos de la Norma Técnica N°231 presentes en los datos. El panel diferencia las cancelaciones ya incluidas en los archivos porque no traen una hora de cancelación.

## Botones y acciones

Los componentes `Button`, `IconButton` y `Tooltip` viven en `src/components/ui/`. El catálogo `src/lib/button-config.mjs` define el texto, el icono Lucide y la variante de cada acción. Los estilos de ambos temas se mantienen en `src/styles/buttons.css`. La agenda reutiliza plantillas compiladas por Astro al redibujar citas y ofertas.

| Variante | Uso | Iconos de ejemplo |
| --- | --- | --- |
| Verde sólido | Confirmar, aceptar y marcar atendida | CalendarCheck, Check, CircleCheck |
| Azul sólido | Registrar llegada, ver ofertas e iniciar sesión nueva | UserCheck, PhoneCall, RotateCcw |
| Ámbar con borde | Marcar inasistencia o registrar una llamada sin respuesta | UserX, PhoneOff |
| Rojo con borde | Cancelar una cita o registrar un rechazo | CalendarX, X |
| Gris con borde | Cancelar sin modificar la oferta o elegir hora | X, Clock |
| Morado suave | Ver el detalle de una cita | FileSearch |
| Transparente | Cerrar o restablecer fechas | X, FunnelX |

Los tamaños `sm`, `md` y `lg` tienen alturas mínimas de 32, 40 y 48 px. Durante el guardado, el botón activado indica que la operación sigue en curso y el diálogo bloquea los envíos repetidos.

## API

Abre [Scalar](http://localhost:4321/docs/) con el servidor local en ejecución. Puedes ejecutar los ejemplos de consulta, cancelación y respuesta desde la documentación interactiva. La especificación está en [OpenAPI JSON](http://localhost:4321/openapi.json). El componente `@scalar/astro` carga el visor precompilado de `@scalar/api-reference` desde el mismo servidor.

- `GET /api/agenda` devuelve la primera página de agendadas de todas las fechas. Prueba `GET /api/agenda?desde=2026-12-16&hasta=2026-12-18&page=1&limit=20`.
- Los límites de fecha son inclusivos. Usa `group=scheduled`, `confirmed` o `history`. Los filtros opcionales son `patient`, `specialty`, `professional` y `box`. La primera página es 1 y el límite por defecto es 20, con un máximo de 100. GET y POST devuelven la página solicitada en `state.agenda` y los totales por grupo en `pagination.counts`.
- `GET /api/agenda?workspace=<uuid>` devuelve la página de citas, lista de espera, ofertas, actividad y versión de la sesión.
- `POST /api/agenda` crea una sesión al registrar la primera acción. Para editar una existente, usa `?workspace=<uuid>`. Envía JSON con `action` (`transition`, `cancel` o `respond`), `id` de cita, `version`, y `at` (`AAAA-MM-DD HH:mm`, hora simulada). `transition` usa `status`; `respond` usa `reply` (`accepted`, `rejected` o `unanswered`). La API distingue entradas inválidas, conflictos de versión, transiciones inválidas y errores de almacenamiento.

## Publicar en Vercel

Importa esta carpeta como proyecto **Astro**. El comando de compilación es `pnpm run build` y la salida estática es `dist/`. Vercel ejecuta `api/agenda.js` con Node.js. Conecta una base de Upstash Redis y configura `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN` en Vercel. La API usa Redis para persistir y actualizar atómicamente cada sesión. La URL publicada queda pendiente de desplegar con una cuenta de Vercel y sus variables.

## Fuera de alcance y validación

El alcance se limita a datos ficticios y a elegir entre dos perfiles. Login real, llamadas, mensajes e integración con ficha clínica quedan fuera. El archivo local está pensado para el servidor de desarrollo y la demo sin conexión tiene su propia persistencia.

Se usó Codex para implementar la interfaz, la API, las reglas y las pruebas. Se contrastaron las salidas con el JSON de aceptación y los CSV de origen. Se añadieron pruebas de transiciones, cruces de box, ofertas sin respuesta, ventana de 90 días, y concurrencia y persistencia de la API. También se recorrió la interfaz compilada en un DOM simulado. La integración con Upstash queda por verificar en el despliegue.
