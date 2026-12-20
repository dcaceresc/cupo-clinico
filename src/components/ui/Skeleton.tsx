import { pageSize } from '../../lib/dashboard/elements.ts'

export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={'block max-w-full rounded-md bg-muted/15 motion-safe:animate-pulse ' + className}
    />
  )
}

export function DetailSkeleton({ message, offer = false }: { message: string; offer?: boolean }) {
  return (
    <div className="space-y-4 py-5" role="status">
      <p className="text-sm font-semibold text-accent">{message}</p>
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-3 w-5/6" />
      <Skeleton className={offer ? 'h-16 w-full' : 'h-6 w-28'} />
      <Skeleton className="h-11 w-full" />
      <div className={offer ? 'flex flex-wrap gap-2' : 'grid gap-2'}>
        {[0, 1, 2].map(i => (
          <Skeleton key={i} className={offer ? 'h-10 grow basis-28 max-sm:basis-full' : 'h-10 w-full'} />
        ))}
      </div>
    </div>
  )
}

export function TableSkeleton({ columns, rows = pageSize }: { columns: number; rows?: number }) {
  return Array.from({ length: rows }, (_, i) => (
    <tr key={i} aria-hidden="true" className="loading-row">
      {Array.from({ length: columns }, (_, j) => (
        <td key={j}>
          <Skeleton className={j === 2 ? 'h-3 w-28' : 'h-3 w-20'} />
          {j === 0 && <Skeleton className="mt-2 h-2.5 w-12" />}
        </td>
      ))}
    </tr>
  ))
}
