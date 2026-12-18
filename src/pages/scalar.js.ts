import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// Serve the browser bundle as a classic script in both Astro dev and static builds.
const entry = createRequire(import.meta.url).resolve('@scalar/api-reference')
const bundle = join(dirname(entry), 'browser', 'standalone.js')

export async function GET() {
  return new Response(await readFile(bundle), {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
  })
}
