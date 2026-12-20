import { ApiError } from '../../lib/dashboard/agenda-client.ts'

interface Props {
  query: { isPending: boolean; error: Error | null; refetch: () => unknown }
}

export function QueryStatus({ query }: Props) {
  if (query.error)
    return (
      <div role="alert" className="api-feedback">
        {query.error instanceof ApiError ? query.error.message : 'No se pudieron cargar los datos.'}
        <button type="button" className="ml-3 underline" onClick={() => query.refetch()}>
          Reintentar
        </button>
      </div>
    )
  return query.isPending ? (
    <p className="p-4 text-muted" role="status">
      Cargando…
    </p>
  ) : null
}
