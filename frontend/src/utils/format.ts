export function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function fmtTimeRange(startIso: string, endIso: string) {
  const start = new Date(startIso)
  const end = new Date(endIso)
  const date = start.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  const t = (d: Date) => d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return `${date}, ${t(start)}–${t(end)}`
}

export function toLocalInputValue(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export const ROUNDS = [
  'SCREENING',
  'TECHNICAL',
  'SYSTEM_DESIGN',
  'HIRING_MANAGER',
  'HR_ROUND',
] as const

export const STAGE_ORDER = [
  'APPLIED',
  'SCREENING',
  'TECHNICAL',
  'SYSTEM_DESIGN',
  'HIRING_MANAGER',
  'OFFER',
  'HIRED',
] as const

export function prettify(value: string) {
  if (value === 'HR_ROUND') return 'HR Round'
  return value.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
}
