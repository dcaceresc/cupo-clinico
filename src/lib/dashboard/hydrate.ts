import { createElement } from 'react'
import { hydrateRoot } from 'react-dom/client'
import Dashboard from '../../components/Dashboard.tsx'

// Una sola entrada permite incluir la misma aplicación en el HTML sin conexión.
const root = document.getElementById('dashboard')!
hydrateRoot(root, createElement(Dashboard, { days: JSON.parse(root.dataset.days!) }))
