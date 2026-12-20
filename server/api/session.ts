import { getAgendaService } from '../agenda-api.ts'
import { apiError, apiSuccess } from './http.ts'

export async function readSession(request: Request, workspace: string | null, service = getAgendaService) {
  if (!['GET', 'HEAD'].includes(request.method)) return apiError('method', 'GET, HEAD')
  const params = new URL(request.url).searchParams
  if (Array.from(params.keys()).some(key => key !== 'workspace')) return apiError('invalidQuery')

  try {
    const agenda = await service()
    if (!agenda || (workspace && !agenda.configured)) return apiError('unconfigured')
    const result = await agenda.session(workspace)
    if (typeof result === 'string') return apiError(result)
    return apiSuccess(result)
  } catch {
    return apiError('unavailable')
  }
}
