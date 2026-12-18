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

1. Selecciona la secretaria. En **Agenda**, filtra por fecha, especialidad, profesional o box. Abre una cita para registrar cambios de estado con la hora simulada.
2. En **Simular un cupo**, selecciona Cardiología y cancela la cita de las 10:00 con anticipación. Registra que **PAC-022** rechaza o no contesta. El sistema registra otra oferta para **PAC-014**, que puedes aceptar para confirmar su cita.
3. En Dermatología, la primera oferta va a **PAC-061** porque **PAC-060** tiene otra cita en ese horario. En Cardiología, la opción de cancelación tardía prueba una cancelación a las 09:30 para la cita de las 10:00.
4. En **Actividad**, revisa cada oferta con su paciente, hora, respuesta y secretaria. Reiniciar abre otra sesión y puedes volver a consultar el historial anterior desde el selector.
5. En **Panel de jefatura**, revisa cupos liberados, recuperados, motivos de pérdida y los recordatorios priorizados. **PAC-052** aparece con riesgo en la agenda del 16 de diciembre y en recordatorios.

## Stack y decisiones

- Astro, CSS y JavaScript para la interfaz. Una API Node.js en el mismo proyecto aplica las reglas y persiste el estado. Cada sesión tiene su propia agenda ficticia. La selección de secretaria se usa para identificar las acciones de demo.
- Las transiciones siguen el flujo del enunciado. El registro de inasistencia se habilita una vez pasada la hora de inicio. Una cancelación puede generar una oferta desde los 60 minutos de anticipación.
- Las ofertas se ordenan por prioridad e ingreso. Si hay empate exacto, se usa el identificador. Las citas de reemplazo conservan profesional, box, código de especialidad, código de consulta y horario. La aceptación valida de nuevo disponibilidad del paciente y el box, incluidos tramos que se superponen.
- Se conserva la cita cancelada y se crea otra al reasignar. El registro de ofertas guarda el momento de contacto y de respuesta con su secretaria. La API carece de operaciones para borrar ofertas. Si dos clientes intentan guardar sobre la misma versión de la sesión, una operación recibe un conflicto y actualiza su agenda.
- La alerta de riesgo usa la fecha de referencia fija y la ventana inclusiva de 90 días del historial, con un mínimo de dos inasistencias.
- El paquete asigna todas las citas de la agenda a CEN-01. Se preservan los códigos de la Norma Técnica N°231 presentes en los datos. El panel diferencia las cancelaciones ya incluidas en los archivos porque no traen una hora de cancelación.

## API

Abre [Scalar](http://localhost:4321/docs/) con el servidor local en ejecución. Puedes ejecutar los ejemplos de consulta, cancelación y respuesta desde la documentación interactiva. La especificación está en [OpenAPI JSON](http://localhost:4321/openapi.json). El componente `@scalar/astro` carga el visor precompilado de `@scalar/api-reference` desde el mismo servidor.

- `GET /api/agenda` devuelve la agenda inicial.
- `GET /api/agenda?workspace=<uuid>` devuelve la agenda, lista de espera, ofertas, actividad y versión de la sesión.
- `POST /api/agenda` crea una sesión al registrar la primera acción. Para editar una existente, usa `?workspace=<uuid>`. Envía JSON con `action` (`transition`, `cancel` o `respond`), `id` de cita, `actor` (Camila Soto o Valentina Rojas), `version`, y `at` (`AAAA-MM-DD HH:mm`, hora simulada). `transition` usa `status`; `respond` usa `reply` (`accepted`, `rejected` o `unanswered`). La API distingue entradas inválidas, conflictos de versión, transiciones inválidas y errores de almacenamiento.

## Publicar en Vercel

Importa esta carpeta como proyecto **Astro**. El comando de compilación es `pnpm run build` y la salida estática es `dist/`. Vercel ejecuta `api/agenda.js` con Node.js. Conecta una base de Upstash Redis y configura `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN` en Vercel. La API usa Redis para persistir y actualizar atómicamente cada sesión. La URL publicada queda pendiente de desplegar con una cuenta de Vercel y sus variables.

## Fuera de alcance y validación

El alcance se limita a datos ficticios y a elegir secretaria. Login real, llamadas, mensajes e integración con ficha clínica quedan fuera. El archivo local está pensado para el servidor de desarrollo y la demo sin conexión tiene su propia persistencia.

Se usó Codex para implementar la interfaz, la API, las reglas y las pruebas. Se contrastaron las salidas con el JSON de aceptación y los CSV de origen. Se añadieron pruebas de transiciones, cruces de box, ofertas sin respuesta, ventana de 90 días, y concurrencia y persistencia de la API. También se recorrió la interfaz compilada en un DOM simulado. La integración con Upstash queda por verificar en el despliegue.
