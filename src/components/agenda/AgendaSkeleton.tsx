export function AgendaSkeleton() {
  return (
    <tr aria-hidden="true" className="agenda-skeleton motion-safe:animate-pulse">
      <td>
        <span className="w-12"></span>
        <span className="mt-2 h-2.5 w-32"></span>
      </td>
      <td>
        <span className="w-20"></span>
      </td>
      <td>
        <span className="w-28"></span>
      </td>
      <td>
        <span className="w-16"></span>
        <span className="mt-2 h-2.5 w-10"></span>
      </td>
      <td>
        <span className="h-6 w-24 rounded-full"></span>
      </td>
      <td>
        <span className="size-8 rounded-lg"></span>
      </td>
    </tr>
  )
}
