// Imported only by Astro. The browser reuses the rendered button templates.
import ArrowLeft from '@lucide/astro/icons/arrow-left'
import CalendarCheck from '@lucide/astro/icons/calendar-check'
import CalendarX from '@lucide/astro/icons/calendar-x'
import Check from '@lucide/astro/icons/check'
import ChevronLeft from '@lucide/astro/icons/chevron-left'
import ChevronRight from '@lucide/astro/icons/chevron-right'
import CircleCheck from '@lucide/astro/icons/circle-check'
import Clock from '@lucide/astro/icons/clock'
import FileSearch from '@lucide/astro/icons/file-search'
import FunnelX from '@lucide/astro/icons/funnel-x'
import Moon from '@lucide/astro/icons/moon'
import PanelLeft from '@lucide/astro/icons/panel-left'
import PhoneCall from '@lucide/astro/icons/phone-call'
import PhoneOff from '@lucide/astro/icons/phone-off'
import RotateCcw from '@lucide/astro/icons/rotate-ccw'
import Save from '@lucide/astro/icons/save'
import UserCheck from '@lucide/astro/icons/user-check'
import UserX from '@lucide/astro/icons/user-x'
import X from '@lucide/astro/icons/x'

export const buttons = {
  confirmada: { label: 'Confirmar cita', icon: CalendarCheck, variant: 'success' },
  llego: { label: 'Registrar llegada', icon: UserCheck, variant: 'primary' },
  atendida: { label: 'Marcar atendida', icon: CircleCheck, variant: 'success' },
  no_asistio: { label: 'Marcar inasistencia', icon: UserX, variant: 'warning' },
  cancelada: { label: 'Cancelar cita', icon: CalendarX, variant: 'danger' },
  detail: { label: 'Ver detalle de la cita', icon: FileSearch, variant: 'soft', size: 'sm' },
  accepted: { label: 'Acepta', icon: Check, variant: 'success' },
  rejected: { label: 'Rechaza', icon: X, variant: 'danger' },
  unanswered: { label: 'No contesta', icon: PhoneOff, variant: 'warning' },
  offers: { label: 'Ver ofertas', icon: PhoneCall, variant: 'primary', size: 'sm' },
  cancel: { label: 'Cancelar', icon: X, variant: 'neutral' },
  close: { label: 'Cerrar', icon: X, variant: 'ghost' },
  session: { label: 'Nueva sesión', icon: RotateCcw, variant: 'primary' },
  clearDates: { label: 'Restablecer fechas', icon: FunnelX, variant: 'ghost', size: 'sm' },
  time: { label: 'Al terminar la cita', icon: Clock, variant: 'neutral', size: 'sm' },
  back: { label: 'Volver', icon: ArrowLeft, variant: 'neutral' },
  save: { label: 'Guardar', icon: Save, variant: 'primary' },
  previous: { label: 'Página anterior', icon: ChevronLeft, variant: 'neutral', size: 'sm' },
  next: { label: 'Página siguiente', icon: ChevronRight, variant: 'neutral', size: 'sm' },
  sidebar: { label: 'Colapsar barra lateral', icon: PanelLeft, variant: 'neutral' },
  theme: { label: 'Cambiar a modo oscuro', icon: Moon, variant: 'neutral' },
}
