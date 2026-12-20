import { asDate } from '../../lib/dashboard/elements.ts'

export function Clock({ time }: { time: string }) {
  return (
    <time data-clock>
      {asDate(time)} {time.slice(11)}
    </time>
  )
}

export function ClockCaption({ time }: { time: string }) {
  return (
    <p className="callout mt-4">
      Hora simulada ·{' '}
      <strong className="tabular-nums">
        <Clock time={time} />
      </strong>
    </p>
  )
}
