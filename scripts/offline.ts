import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const dist = new URL('../dist/client/', import.meta.url)
const html = await readFile(new URL('index.html', dist), 'utf8')
const stylesheet = html.match(/<link rel="stylesheet" href="(\/_astro\/[^"]+\.css)">/)
const script = html.match(/<script type="module" src="(\/_astro\/[^"]+\.js)"><\/script>/)
if (!stylesheet || !script) throw new Error('Compiled demo assets were not found.')

const load = (match: RegExpMatchArray) => readFile(new URL(match[1].slice(1), dist), 'utf8')
// React comparte módulos con el cliente de Astro. Reunirlos para abrir la demo por file://.
async function bundle() {
  const result = await build({
    configFile: false,
    publicDir: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      write: false,
      rolldownOptions: {
        onwarn(warning, warn) {
          // Toda la demo se ejecuta en el navegador, incluidas las dependencias marcadas con «use client».
          if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.message.includes('use client')) return
          warn(warning)
        },
      },
      lib: {
        entry: fileURLToPath(new URL('../src/lib/dashboard/hydrate.ts', import.meta.url)),
        formats: ['iife'],
        name: 'Dashboard',
      },
    },
  })
  const generated = Array.isArray(result) ? result[0] : result
  if (!('output' in generated)) throw new Error('Missing offline output.')
  const { output } = generated
  if (output.length !== 1 || output[0].type !== 'chunk') throw new Error('Expected one offline script.')
  return output[0].code
}

const [styles, js, font, ofl, mdi] = await Promise.all([
  load(stylesheet),
  bundle(),
  readFile(new URL('fonts/montserrat.woff2', dist)),
  readFile(new URL('fonts/OFL.txt', dist), 'utf8'),
  readFile(new URL('mdi-LICENSE.txt', dist), 'utf8'),
])
const css = styles.replace('/fonts/montserrat.woff2', 'data:font/woff2;base64,' + font.toString('base64'))
const data = (await readFile(new URL('../src/data/demo.json', import.meta.url), 'utf8')).replaceAll('<', '\\u003c')
const offline = html
  .replace(
    '</body>',
    () => `<template id="licenses">${ofl}
${mdi}</template></body>`,
  )
  .replace(stylesheet[0], () => `<style>${css}</style>`)
  .replace(
    script[0],
    () =>
      `<script id="offline-data" type="application/json">${data}</script><script type="module">${js.replaceAll(/<\/script/gi, '<\\/script')}</script>`,
  )
await writeFile(new URL('../demo-local.html', dist), offline)
