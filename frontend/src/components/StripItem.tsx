interface Props {
  label: string
  value: string | number
  onClick?: () => void
  title?: string
}

/** A stat card in the top strip. Renders as a real button when it's navigable. */
export function StripItem({ label, value, onClick, title }: Props) {
  if (onClick) {
    return (
      <button type="button" className="strip-item strip-item-clickable" onClick={onClick} title={title}>
        <strong>{value}</strong>
        <span>{label}</span>
      </button>
    )
  }
  return (
    <div className="strip-item">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  )
}
