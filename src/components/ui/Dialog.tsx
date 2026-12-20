import type { ReactNode } from 'react'
import { useLayoutEffect, useRef } from 'react'

interface Props {
  id: string
  title: string
  busy: boolean
  onDismiss: () => void
  children: ReactNode
}

export function Dialog({ id, title, busy, onDismiss, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      id={id}
      ref={ref}
      aria-labelledby={title}
      onCancel={event => {
        event.preventDefault()
        if (!busy) onDismiss()
      }}
    >
      {children}
    </dialog>
  )
}
