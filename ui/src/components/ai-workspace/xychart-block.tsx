import { useMemo, useState } from 'react'
import { Code2, LineChart as LineChartIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

export interface XYChartSeries {
  type: 'line' | 'bar'
  name: string
  values: (number | null)[]
}

export interface ParsedXYChart {
  title?: string
  xLabel?: string
  xCategories: string[]
  yLabel?: string
  yDomain?: [number, number]
  series: XYChartSeries[]
}

const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
]

function unquote(raw: string): string {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function splitBracketItems(inner: string): string[] {
  const items: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if (quote) {
      if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === ',') {
      items.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim() !== '') {
    items.push(current.trim())
  }
  return items
}

function parseNumberArray(inner: string): (number | null)[] {
  return splitBracketItems(inner).map((token) => {
    const cleaned = unquote(token)
    if (!cleaned || cleaned.toLowerCase() === 'null' || cleaned === '-') {
      return null
    }
    const n = Number(cleaned)
    return Number.isFinite(n) ? n : null
  })
}

function parseRange(text: string): [number, number] | undefined {
  const m = text.match(
    /([-+]?\d*\.?\d+)\s*(?:-+>|→+|—+>|–+>)\s*([-+]?\d*\.?\d+)/
  )
  if (!m) return undefined
  const min = Number(m[1])
  const max = Number(m[2])
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
    return undefined
  }
  return [min, max]
}

// eslint-disable-next-line react-refresh/only-export-components
export function isXYChartCode(code: string, className?: string): boolean {
  const firstNonEmpty = code
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l !== '' && !l.startsWith('%%'))
  if (!firstNonEmpty || !/^xychart-beta\b/i.test(firstNonEmpty)) {
    return false
  }
  if (!className) return true
  return /\blanguage-(?:mermaid|xychart-beta)\b/i.test(className)
}

// eslint-disable-next-line react-refresh/only-export-components
export function parseXYChart(source: string): ParsedXYChart | null {
  const lines = source
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('%%'))

  if (lines.length === 0 || !/^xychart-beta\b/i.test(lines[0])) {
    return null
  }

  let title: string | undefined
  let xLabel: string | undefined
  let xCategories: string[] = []
  let yLabel: string | undefined
  let yDomain: [number, number] | undefined
  const series: XYChartSeries[] = []

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]

    if (/^title\s+/i.test(line)) {
      title = unquote(line.replace(/^title\s+/i, ''))
      continue
    }

    if (/^x-axis\s+/i.test(line)) {
      const rest = line.replace(/^x-axis\s+/i, '').trim()
      const bracketMatch = rest.match(/\[([\s\S]*)\]/)
      if (bracketMatch) {
        const before = rest.slice(0, bracketMatch.index).trim()
        if (before) xLabel = unquote(before)
        xCategories = splitBracketItems(bracketMatch[1]).map(unquote)
      } else {
        const range = parseRange(rest)
        const labelPart = rest
          .replace(/[-+]?\d*\.?\d+\s*(?:-+>|→+|—+>|–+>)\s*[-+]?\d*\.?\d+/, '')
          .trim()
        if (labelPart) xLabel = unquote(labelPart)
        if (range && xCategories.length === 0) {
          const [min, max] = range
          const count = Math.min(Math.max(Math.round(max - min) + 1, 2), 60)
          const step = (max - min) / (count - 1)
          xCategories = Array.from({ length: count }, (_, idx) =>
            String(Number((min + step * idx).toFixed(2)))
          )
        }
      }
      continue
    }

    if (/^y-axis\s+/i.test(line)) {
      const rest = line.replace(/^y-axis\s+/i, '').trim()
      const range = parseRange(rest)
      if (range) yDomain = range
      const labelPart = rest
        .replace(/[-+]?\d*\.?\d+\s*(?:-+>|→+|—+>|–+>)\s*[-+]?\d*\.?\d+/, '')
        .trim()
      if (labelPart) yLabel = unquote(labelPart)
      continue
    }

    const seriesMatch = line.match(
      /^(line|bar)\s+(?:("[^"]*"|'[^']*')\s+)?\[([\s\S]*)\]$/i
    )
    if (seriesMatch) {
      const type = seriesMatch[1].toLowerCase() as 'line' | 'bar'
      const rawName = seriesMatch[2] ? unquote(seriesMatch[2]) : ''
      const values = parseNumberArray(seriesMatch[3])
      if (values.some((v) => v !== null)) {
        series.push({
          type,
          name: rawName || `Series ${series.length + 1}`,
          values,
        })
      }
    }
  }

  if (series.length === 0) {
    return null
  }

  const maxLen = Math.max(
    xCategories.length,
    ...series.map((s) => s.values.length)
  )
  if (xCategories.length < maxLen) {
    const padded = [...xCategories]
    for (let i = padded.length; i < maxLen; i++) {
      padded.push(String(i + 1))
    }
    xCategories = padded
  }

  return {
    title,
    xLabel,
    xCategories,
    yLabel,
    yDomain,
    series,
  }
}

export function XYChartBlock({
  source,
  parsed,
}: {
  source: string
  parsed: ParsedXYChart
}) {
  const { t } = useTranslation()
  const [showSource, setShowSource] = useState(false)

  const data = useMemo(
    () =>
      parsed.xCategories.map((label, idx) => {
        const row: Record<string, string | number | null> = { x: label }
        parsed.series.forEach((s, sIdx) => {
          row[`s${sIdx}`] = idx < s.values.length ? s.values[idx] : null
        })
        return row
      }),
    [parsed]
  )

  return (
    <div className="my-2.5 overflow-hidden rounded-lg border border-border/70 bg-card/50">
      <div className="flex items-center justify-between gap-2 border-b border-border/50 px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-medium text-foreground">
            {parsed.title || t('aiWorkspace.chartTitle', 'Chart')}
          </div>
          {parsed.yLabel && (
            <div className="text-[11px] text-muted-foreground">
              {parsed.yLabel}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!showSource && parsed.series.length > 1 && (
            <div className="hidden items-center gap-2.5 sm:flex">
              {parsed.series.map((s, idx) => (
                <span
                  key={`${s.name}-${idx}`}
                  className="flex items-center gap-1 text-[11px] text-muted-foreground"
                >
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{
                      backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
                    }}
                  />
                  <span>{s.name}</span>
                </span>
              ))}
            </div>
          )}
          <button
            type="button"
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            onClick={() => setShowSource((v) => !v)}
            title={
              showSource
                ? t('aiWorkspace.showChart', 'Show chart')
                : t('aiWorkspace.showSource', 'Show source')
            }
          >
            {showSource ? (
              <>
                <LineChartIcon className="h-3 w-3" />
                <span>{t('aiWorkspace.chart', 'Chart')}</span>
              </>
            ) : (
              <>
                <Code2 className="h-3 w-3" />
                <span>{t('aiWorkspace.source', 'Source')}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {showSource ? (
        <pre className="m-0 overflow-x-auto bg-muted/30 p-3 font-mono text-xs leading-relaxed text-foreground">
          <code>{source}</code>
        </pre>
      ) : (
        <div className="p-3 pt-4">
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={data}
                margin={{ top: 4, right: 12, left: 0, bottom: 4 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="var(--border)"
                  strokeOpacity={0.6}
                />
                <XAxis
                  dataKey="x"
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={{ stroke: 'var(--border)' }}
                />
                <YAxis
                  domain={parsed.yDomain ?? ['auto', 'auto']}
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                  width={44}
                />
                <Tooltip
                  contentStyle={{
                    fontSize: 12,
                    borderRadius: 8,
                    backgroundColor: 'var(--popover)',
                    borderColor: 'var(--border)',
                    color: 'var(--popover-foreground)',
                  }}
                />
                {parsed.series.map((s, idx) => {
                  const color = CHART_COLORS[idx % CHART_COLORS.length]
                  const dataKey = `s${idx}`
                  if (s.type === 'bar') {
                    return (
                      <Bar
                        key={dataKey}
                        dataKey={dataKey}
                        name={s.name}
                        fill={color}
                        radius={[4, 4, 0, 0]}
                        maxBarSize={32}
                        isAnimationActive={false}
                      />
                    )
                  }
                  return (
                    <Line
                      key={dataKey}
                      type="monotone"
                      dataKey={dataKey}
                      name={s.name}
                      stroke={color}
                      strokeWidth={2}
                      dot={{ r: 3, strokeWidth: 1.5, fill: 'var(--card)' }}
                      activeDot={{ r: 4.5 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  )
                })}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  )
}
