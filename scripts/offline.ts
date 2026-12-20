import { readFile, writeFile } from 'node:fs/promises'

const dist = new URL('../dist/client/', import.meta.url)
const html = await readFile(new URL('index.html', dist), 'utf8')
const stylesheet = html.match(/<link rel="stylesheet" href="(\/_astro\/[^"]+\.css)">/)
const script = html.match(/<script type="module" src="(\/_astro\/[^"]+\.js)"><\/script>/)
if (!stylesheet || !script) throw new Error('Compiled demo assets were not found.')

const load = (match: RegExpMatchArray) => readFile(new URL(match[1].slice(1), dist), 'utf8')
const [styles, js, font, ofl, mdi] = await Promise.all([
  load(stylesheet), load(script), readFile(new URL('fonts/montserrat.woff2', dist)),
  readFile(new URL('fonts/OFL.txt', dist), 'utf8'), readFile(new URL('mdi-LICENSE.txt', dist), 'utf8'),
])
const css = styles.replace('/fonts/montserrat.woff2', 'data:font/woff2;base64,' + font.toString('base64'))
const data = (await readFile(new URL('../src/data/demo.json', import.meta.url), 'utf8')).replaceAll('<', '\\u003c')
const offline = html
  .replace('</body>', () => `<template id="licenses">${ofl}
${mdi}</template></body>`)
  .replace(stylesheet[0], () => `<style>${css}</style>`)
  .replace(script[0], () => `<script id="offline-data" type="application/json">${data}</script><script type="module">${js.replaceAll(/<\/script/gi, '<\\/script')}</script>`)
await writeFile(new URL('../demo-local.html', dist), offline)
