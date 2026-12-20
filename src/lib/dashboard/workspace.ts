const storageKey = 'cupo-clinico-workspace-v2'

export function availableStorage() {
  try {
    return localStorage
  } catch {
    return null
  }
}

export function restoreWorkspace() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (typeof saved === 'string') return saved
  } catch {
    // Sin almacenamiento la sesión permanece en memoria.
  }
}

export function saveWorkspace(workspace?: string) {
  try {
    if (workspace) {
      localStorage.setItem(storageKey, JSON.stringify(workspace))
      rememberWorkspace(workspace)
    } else localStorage.removeItem(storageKey)
  } catch {
    // La sesión permanece en memoria mientras la página siga abierta.
  }
}

const archiveKey = 'cupo-clinico-archives-v2'
function archives(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(archiveKey) ?? 'null') || {}
  } catch {
    return {}
  }
}

function rememberWorkspace(id: string) {
  const saved = archives()
  if (!saved[id]) {
    saved[id] = new Date().toLocaleString('es-CL')
    localStorage.setItem(archiveKey, JSON.stringify(saved))
  }
}
