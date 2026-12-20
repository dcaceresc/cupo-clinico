import type { ComponentProps, ReactNode } from 'react'
import { buttons } from '../../lib/button-config.ts'
import { Icon } from './Icon.tsx'

// Firefox puede restaurar disabled antes de la hidratación. React no tipa esta extensión para botones.
export const preventButtonRestore = { autoComplete: 'off' } as const

type Props = ComponentProps<'button'> & {
  action: keyof typeof buttons
  label?: string
  icon?: ReactNode
  iconOnly?: boolean
  placement?: 'left' | 'end'
}

export function Button({
  action,
  label,
  type = 'button',
  className = '',
  icon,
  iconOnly,
  placement = 'left',
  ...attrs
}: Props) {
  const config = buttons[action]
  const caption = label ?? config.label
  const size = 'size' in config ? config.size : 'md'
  const classes = ['btn', 'btn-' + config.variant, 'btn-' + size, iconOnly && 'btn-icon', className]
  return (
    <button
      {...preventButtonRestore}
      type={type}
      className={classes.filter(Boolean).join(' ')}
      aria-label={iconOnly ? caption : undefined}
      {...attrs}
    >
      {icon ?? <Icon name={config.icon} />}
      {iconOnly ? (
        <span className="btn-tooltip" data-placement={placement} role="tooltip">
          {caption}
        </span>
      ) : (
        <span className="btn-label">{caption}</span>
      )}
    </button>
  )
}

export function IconButton(props: Props) {
  return <Button {...props} iconOnly />
}
