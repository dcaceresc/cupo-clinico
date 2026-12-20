export const workspaceKey = 'cupo-clinico-workspace-v2'
export const changeKey = 'cupo-clinico-change-v1'

// Las demás pestañas consultan el servidor. El aviso no contiene datos de citas.
export function publishChange(workspace: string, version: number) {
  try {
    if (restoreWorkspace() === workspace) localStorage.setItem(changeKey, JSON.stringify({ workspace, version }))
  } catch {
    // Si se bloquea el almacenamiento, se vuelve a consultar al recuperar el foco.
  }
}

export function availableStorage() {
  try {
    return localStorage
  } catch {
    return null
  }
}

export function restoreWorkspace() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(workspaceKey) ?? 'null')
    if (typeof saved === 'string') return saved
  } catch {
    // Sin almacenamiento la sesión permanece en memoria.
  }
}

export function saveWorkspace(workspace?: string) {
  try {
    if (workspace) {
      localStorage.setItem(workspaceKey, JSON.stringify(workspace))
      rememberWorkspace(workspace)
    } else localStorage.removeItem(workspaceKey)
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
