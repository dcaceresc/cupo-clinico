import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// Servir el paquete del navegador como script clásico en desarrollo y en la compilación estática.
const entry = createRequire(import.meta.url).resolve('@scalar/api-reference')
const bundle = join(dirname(entry), 'browser', 'standalone.js')

export async function GET() {
  return new Response(await readFile(bundle), {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
  })
}
