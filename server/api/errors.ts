export const errors = {
  missingAppointment: [404, 'Cita inexistente.'],
  missingOffer: [404, 'Oferta inexistente.'],
  missingSlot: [404, 'Cupo no disponible.'],
  notFound: [404, 'Ruta de API inexistente.'],
  internal: [500, 'No se pudo completar la solicitud.'],
  invalidQuery: [400, 'Revisa las fechas, el grupo y la paginación.'],
  invalidSession: [400, 'Identificador de sesión inválido.'],
  invalidJson: [400, 'JSON inválido.'],
  invalidAction: [400, 'Acción inválida.'],
  missingSession: [404, 'Sesión de demostración inexistente.'],
  method: [405, 'Método no permitido.'],
  conflict: [409, 'La agenda cambió. Revisa el estado actualizado.'],
  tooLarge: [413, 'Solicitud demasiado grande.'],
  contentType: [415, 'Usa application/json.'],
  rejected: [422, 'El estado de la cita o el horario no permite este cambio.'],
  unconfigured: [503, 'Configura el almacenamiento de la API.'],
  unavailable: [503, 'No se pudo acceder al almacenamiento de la agenda.'],
} as const

export type ErrorCode = keyof typeof errors
