export function $(id: string): HTMLElement
export function $<T extends HTMLElement>(id: string, type: new () => T): T
export function $(id: string, type = HTMLElement) {
  const element = document.getElementById(id)
  if (!(element instanceof type)) throw new Error(`Missing or invalid element: ${id}`)
  return element
}

export const pageSize = 7
export const esc = (value: unknown) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]!)
export const asDate = (date: string) => date.slice(0, 10).split('-').reverse().join('/')
export const asDateTime = (date: string) => `${asDate(date)} ${date.slice(11, 16)}`
export function renderPagination(prefix: string, index: number, total: number, empty: string) {
  const first = index * pageSize
  $(prefix + 'pages-caption').textContent = total ? `${first + 1}–${Math.min(first + pageSize, total)} de ${total}` : empty
  $(prefix + 'prev', HTMLButtonElement).disabled = first === 0
  $(prefix + 'next', HTMLButtonElement).disabled = first + pageSize >= total
}

export function clearFields(name: string) {
  for (const field of $(name + '-filters').querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) field.value = ''
}
