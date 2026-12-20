import { useState } from 'react'
import { slicePage } from '../lib/agenda-query.ts'
import { pageSize } from '../lib/dashboard/elements.ts'

export function usePage<T>(rows: T[]) {
  const [page, setPage] = useState(1)
  const { items, pagination } = slicePage(rows, { page, limit: pageSize })
  if (page !== pagination.page) setPage(pagination.page)
  return { items, reset: () => setPage(1), controls: { ...pagination, onChange: setPage } }
}
