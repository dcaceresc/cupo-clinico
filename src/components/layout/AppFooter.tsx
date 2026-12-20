import { Icon } from '../ui/Icon.tsx'

export function AppFooter({ offline }: { offline: boolean }) {
  return (
    <footer className="border-t border-line bg-panel text-sm text-muted">
      <div className="page-width flex flex-wrap items-center justify-between gap-3 py-5">
        <p>Cupo Clínico · Datos ficticios</p>
        <a
          id="api-docs-link"
          href="/docs/"
          hidden={offline}
          className="flex items-center gap-2 font-medium text-accent hover:underline"
        >
          <Icon name="code-tags" />
          Documentación de la API
        </a>
      </div>
    </footer>
  )
}
