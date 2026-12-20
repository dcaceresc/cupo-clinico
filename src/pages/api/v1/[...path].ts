import type { APIRoute } from 'astro'
import { apiError } from '../../../../server/api/http.ts'

export const prerender = false
export const ALL: APIRoute = () => apiError('notFound')
