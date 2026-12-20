import Swal from 'sweetalert2'
import { buttons } from '../../lib/button-config.ts'
import paths from '../../lib/mdi-paths.json'

// SweetAlert recibe únicamente los iconos y textos estáticos del catálogo local.
function content(action: 'cancel' | 'session') {
  const { icon, label } = buttons[action]
  return `<svg viewBox="0 0 24 24" class="mdi" aria-hidden="true"><path d="${paths[icon]}" /></svg><span class="btn-label">${label}</span>`
}

export async function confirmReset() {
  const { isConfirmed } = await Swal.fire({
    title: '¿Reiniciar la demo?',
    text: 'Se restaurará la agenda original y el reloj comenzará a correr el 16 de diciembre a las 12:00. Se limpiarán los filtros y el historial visible de ofertas.',
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    showCancelButton: true,
    cancelButtonText: content('cancel'),
    confirmButtonText: content('session'),
    focusCancel: true,
    reverseButtons: true,
    buttonsStyling: false,
    customClass: {
      popup: 'session-dialog',
      confirmButton: 'btn btn-md btn-' + buttons.session.variant,
      cancelButton: 'btn btn-md btn-' + buttons.cancel.variant,
    },
  })
  return isConfirmed
}
