import paths from '../../lib/mdi-paths.json'

export function Icon({ name, className = '' }: { name: keyof typeof paths; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={'mdi mdi-' + name + ' ' + className} aria-hidden="true" focusable="false">
      <path d={paths[name]} />
    </svg>
  )
}
