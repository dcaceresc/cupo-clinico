import type { APIRoute } from 'astro'
import { readSession } from '../../../../server/api/session.ts'

export const prerender = false
export const ALL: APIRoute = ({ request, locals }) => readSession(request, locals.workspace)
