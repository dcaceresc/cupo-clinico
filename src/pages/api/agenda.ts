import type { APIRoute } from 'astro'
import { handleAgenda } from '../../../server/agenda-api.ts'

export const prerender = false
export const ALL: APIRoute = ({ request }) => handleAgenda(request)
