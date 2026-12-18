import { readFile, writeFile } from 'node:fs/promises'

const dist = new URL('../dist/', import.meta.url)
const html = await readFile(new URL('index.html', dist), 'utf8')
const stylesheet = html.match(/<link rel="stylesheet" href="(\/_astro\/[^"]+\.css)">/)
const script = html.match(/<script type="module" src="(\/_astro\/[^"]+\.js)"><\/script>/)
if (!stylesheet || !script) throw new Error('No se encontraron los archivos compilados de la demo.')

const load = (match) => readFile(new URL(match[1].slice(1), dist), 'utf8')
const [css, js] = await Promise.all([load(stylesheet), load(script)])
const offline = html
  .replace(stylesheet[0], () => `<style>${css}</style>`)
  .replace(script[0], () => `<script type="module">${js.replaceAll(/<\/script/gi, '<\\/script')}</script>`)
await writeFile(new URL('demo-local.html', dist), offline)
