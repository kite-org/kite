export interface UsageDataPoint {
  timestamp: string
  value: number
}

export function isoAgo(ms: number): string {
  return new Date(Date.now() - ms).toISOString()
}

export const MIN = 60 * 1000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR

export function makeSeries(
  points: number,
  stepMs: number,
  base: number,
  amplitude: number,
  phase = 0,
  min = 0,
  max = Infinity
): UsageDataPoint[] {
  const now = Date.now()
  const out: UsageDataPoint[] = []
  for (let i = points - 1; i >= 0; i--) {
    const t = now - i * stepMs
    const wave =
      Math.sin((points - i) * 0.42 + phase) * amplitude +
      Math.cos((points - i) * 0.19 + phase * 1.7) * (amplitude * 0.45)
    const val = Math.max(min, Math.min(max, base + wave))
    out.push({
      timestamp: new Date(t).toISOString(),
      value: Number(val.toFixed(2)),
    })
  }
  return out
}

export function makeTimeLabels(count: number, stepMinutes: number): string[] {
  const now = Date.now()
  const labels: string[] = []
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now - i * stepMinutes * MIN)
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    labels.push(`"${hh}:${mm}"`)
  }
  return labels
}

export function uid(seed: string): string {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0')
  const a = hex(h)
  const b = hex(Math.imul(h, 2654435761))
  const c = hex(Math.imul(h ^ 0x9e3779b9, 1597334677))
  const d = hex(Math.imul(h ^ 0x85ebca6b, 2246822519))
  return `${a}-${b.slice(0, 4)}-4${b.slice(5, 8)}-a${c.slice(1, 4)}-${c.slice(4)}${d.slice(0, 4)}`
}

export function toSimpleYaml(obj: unknown, indent = 0): string {
  const pad = '  '.repeat(indent)
  if (obj === null || obj === undefined) return 'null'
  if (typeof obj === 'boolean' || typeof obj === 'number') return String(obj)
  if (typeof obj === 'string') {
    if (obj.includes('\n')) {
      return `|\n${obj
        .split('\n')
        .map((line) => `${pad}  ${line}`)
        .join('\n')}`
    }
    if (
      obj === '' ||
      /^[\d.+-]/.test(obj) ||
      /[:#{}[\],&*!?|<>=%@`]/.test(obj) ||
      /^(true|false|null|yes|no)$/i.test(obj)
    ) {
      return JSON.stringify(obj)
    }
    return obj
  }
  if (Array.isArray(obj)) {
    if (obj.length === 0) return '[]'
    return obj
      .map((item) => {
        if (item && typeof item === 'object') {
          const rendered = toSimpleYaml(item, indent + 1)
          const lines = rendered.split('\n')
          return `${pad}- ${lines[0].trimStart()}${lines.length > 1 ? '\n' + lines.slice(1).join('\n') : ''}`
        }
        return `${pad}- ${toSimpleYaml(item, indent + 1)}`
      })
      .join('\n')
  }
  const entries = Object.entries(obj as Record<string, unknown>).filter(
    ([, v]) => v !== undefined
  )
  if (entries.length === 0) return '{}'
  return entries
    .map(([k, v]) => {
      const key = /[^a-zA-Z0-9_.-]/.test(k) ? JSON.stringify(k) : k
      if (v && typeof v === 'object') {
        if (Array.isArray(v) && v.length === 0) return `${pad}${key}: []`
        if (!Array.isArray(v) && Object.keys(v).length === 0) {
          return `${pad}${key}: {}`
        }
        return `${pad}${key}:\n${toSimpleYaml(v, indent + 1)}`
      }
      return `${pad}${key}: ${toSimpleYaml(v, indent + 1)}`
    })
    .join('\n')
}
