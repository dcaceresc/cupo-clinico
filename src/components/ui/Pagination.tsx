import type { DashboardController } from '../../lib/dashboard/controller.ts'
import { pageSize } from '../../lib/dashboard/elements.ts'
import { IconButton } from './Button.tsx'

interface Props {
  prefix?: string
  label: string
  page: number
  total: number
  empty: string
  busy?: boolean
  caption?: string
  onIntent?: (page: number) => ReturnType<DashboardController['intent']>
  onChange: (page: number) => void
}

export function Pagination({ prefix = '', label, page, total, empty, busy, caption, onIntent, onChange }: Props) {
  const first = (page - 1) * pageSize
  const range = first + 1 + '–' + Math.min(first + pageSize, total) + ' de ' + total
  return (
    <div
      className="pagination flex items-center justify-between border-t border-line px-5 py-3 text-sm text-muted"
      role="group"
      aria-label={label}
    >
      <span id={prefix + 'pages-caption'} aria-live="polite">
        {caption ?? (busy ? 'Cargando…' : total ? range : empty)}
      </span>
      <div>
        <IconButton
          id={prefix + 'prev'}
          {...onIntent?.(page - 1)}
          action="previous"
          disabled={busy || page <= 1}
          onClick={() => onChange(page - 1)}
        />
        <IconButton
          id={prefix + 'next'}
          {...onIntent?.(page + 1)}
          action="next"
          disabled={busy || first + pageSize >= total}
          onClick={() => onChange(page + 1)}
        />
      </div>
    </div>
  )
}
