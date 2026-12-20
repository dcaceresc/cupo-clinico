import { useEffect, useState } from 'react'
import type { DashboardController } from '../../lib/dashboard/controller.ts'
import logo from '../../assets/uc-christus.svg?raw'
import { Clock } from '../simulation/Clock.tsx'
import { Button, IconButton, preventButtonRestore } from '../ui/Button.tsx'
import { Icon } from '../ui/Icon.tsx'

interface Props {
  time: string
  ready: boolean
  busy: boolean
  manager: boolean
  profileIntent?: ReturnType<DashboardController['intent']>
  onProfile: (manager: boolean) => void
  onClock: () => void
  onReset: () => void
}

export function AppHeader({ time, ready, busy, manager, profileIntent, onProfile, onClock, onReset }: Props) {
  const [dark, setDark] = useState(false)
  useEffect(() => setDark(document.documentElement.dataset.theme === 'dark'), [])
  function toggle() {
    const theme = dark ? 'light' : 'dark'
    setDark(!dark)
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('cupo-clinico-theme', theme)
    } catch {
      /* El tema seleccionado sigue activo en esta página. */
    }
  }

  return (
    <header className="app-header bg-panel">
      <div className="page-width">
        <div className="institution" role="img" aria-label="UC CHRISTUS" dangerouslySetInnerHTML={{ __html: logo }} />
        <strong className="text-base tracking-tight text-accent sm:text-2xl">Cupo Clínico</strong>
        <div className="profile-controls">
          <button
            id="simulation-clock"
            {...preventButtonRestore}
            className="btn btn-secondary-outline tabular-nums"
            aria-haspopup="dialog"
            title="Configurar simulación"
            disabled={!ready || busy}
            onClick={onClock}
          >
            <Icon name="clock-outline" />
            <span className="sr-only">Configurar simulación</span>
            <Clock time={time} />
          </button>
          <Button id="reset-demo" action="session" disabled={busy} onClick={onReset} />
          <label className="select-field">
            <span className="max-[26rem]:sr-only">Perfil</span>
            <select
              {...profileIntent}
              id="profile"
              disabled={busy}
              value={manager ? 'jefa' : 'secretaria'}
              onChange={event => onProfile(event.target.value === 'jefa')}
              aria-label="Perfil de usuario"
            >
              <option value="secretaria">Secretaria</option>
              <option value="jefa">Jefa</option>
            </select>
          </label>
          <IconButton
            id="theme-toggle"
            action="theme"
            aria-pressed={dark}
            placement="end"
            onClick={toggle}
            label={dark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            icon={
              <>
                <Icon name="weather-night" className="moon" />
                <Icon name="white-balance-sunny" className="sun" />
              </>
            }
          />
        </div>
      </div>
    </header>
  )
}
