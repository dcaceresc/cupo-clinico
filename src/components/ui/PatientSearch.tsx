import { Icon } from './Icon.tsx'

interface Props {
  id: string
  value: string
  onChange: (value: string) => void
}

export function PatientSearch({ id, value, onChange }: Props) {
  return (
    <label className="relative min-w-0 grow basis-64">
      <Icon name="magnify" className="pointer-events-none absolute top-3 left-3 size-4 text-muted" />
      <input
        id={id}
        className="control w-full pl-9"
        type="search"
        aria-label="Buscar por código de paciente"
        placeholder="Buscar paciente por código"
        autoComplete="off"
        value={value}
        onChange={event => onChange(event.target.value)}
      />
    </label>
  )
}
