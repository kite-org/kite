import { useMemo, useState, type PropsWithChildren } from 'react'
import { useAuiState, type ToolCallMessagePartProps } from '@assistant-ui/react'
import {
  AlertTriangle,
  Box,
  Check,
  ChevronRight,
  Layers,
  Loader2,
  Network,
  Server,
  X,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import {
  isReadOnlyDiagnosticTool,
  resolveDiagnosticFinding,
} from './diagnostic-trace'
import { K8sToolCallCard } from './tool-call-card'
import type { K8sToolArtifact } from './types'

interface OverviewMetrics {
  nodes?: string
  pods?: string
  namespaces?: string
  services?: string
}

function parseClusterOverview(text: string): OverviewMetrics | null {
  const nodes = text.match(/Nodes:\s*([^\n]+)/)?.[1]?.trim()
  const pods = text.match(/Pods:\s*([^\n]+)/)?.[1]?.trim()
  const namespaces = text.match(/Namespaces:\s*([^\n]+)/)?.[1]?.trim()
  const services = text.match(/Services:\s*([^\n]+)/)?.[1]?.trim()
  if (!nodes && !pods && !namespaces && !services) return null
  return { nodes, pods, namespaces, services }
}

export function ClusterOverviewToolUI(
  props: ToolCallMessagePartProps & { compact?: boolean }
) {
  const { result, isError, compact } = props

  const metrics = useMemo(
    () =>
      typeof result === 'string' && !isError
        ? parseClusterOverview(result)
        : null,
    [isError, result]
  )

  if (!metrics || compact) {
    return <K8sToolCallCard {...props} />
  }

  const items = [
    { label: 'Nodes', value: metrics.nodes, icon: Server },
    { label: 'Pods', value: metrics.pods, icon: Box },
    { label: 'Namespaces', value: metrics.namespaces, icon: Layers },
    { label: 'Services', value: metrics.services, icon: Network },
  ].filter((item) => item.value)

  return (
    <div className="my-0.5">
      <K8sToolCallCard {...props} />
      <div className="ml-5 mt-1.5 mb-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {items.map((item) => {
          const Icon = item.icon
          return (
            <div
              key={item.label}
              className="rounded-md border border-border/70 bg-card/50 px-2.5 py-2"
            >
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Icon className="h-3 w-3" />
                <span>{item.label}</span>
              </div>
              <div className="mt-1 truncate font-mono text-xs font-semibold text-foreground">
                {item.value}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

interface PromPoint {
  name: string
  value: number
}

function parsePrometheusSamples(text: string): PromPoint[] {
  const points: PromPoint[] = []
  const lines = text.split('\n')
  for (const line of lines) {
    const m = line.match(/^-\s+(.+):\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s*$/)
    if (!m) continue
    const val = Number(m[2])
    if (!Number.isFinite(val)) continue
    let label = m[1].trim()
    const podMatch = label.match(/pod="([^"]+)"/)
    const nodeMatch = label.match(/(?:node|instance)="([^"]+)"/)
    const nsMatch = label.match(/namespace="([^"]+)"/)
    if (podMatch) label = podMatch[1]
    else if (nodeMatch) label = nodeMatch[1]
    else if (nsMatch) label = nsMatch[1]
    if (label.length > 22) label = `${label.slice(0, 22)}…`
    points.push({ name: label, value: Number(val.toFixed(4)) })
    if (points.length >= 12) break
  }
  return points
}

export function PrometheusToolUI(
  props: ToolCallMessagePartProps & { compact?: boolean }
) {
  const { result, isError, compact } = props

  const samples = useMemo(
    () =>
      typeof result === 'string' && !isError
        ? parsePrometheusSamples(result)
        : [],
    [isError, result]
  )

  if (samples.length < 2 || compact) {
    return <K8sToolCallCard {...props} />
  }

  return (
    <div className="my-0.5">
      <K8sToolCallCard {...props} />
      <div className="ml-5 mt-1.5 mb-2 rounded-md border border-border/70 bg-card/50 p-2.5">
        <div className="h-40 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={samples}
              margin={{ top: 4, right: 8, left: 0, bottom: 16 }}
            >
              <XAxis
                dataKey="name"
                tick={{ fontSize: 10 }}
                interval={0}
                angle={-15}
                textAnchor="end"
                height={36}
              />
              <YAxis tick={{ fontSize: 10 }} width={42} />
              <Tooltip
                contentStyle={{
                  fontSize: 11,
                  borderRadius: 8,
                }}
              />
              <Bar
                dataKey="value"
                fill="var(--primary)"
                radius={[4, 4, 0, 0]}
                maxBarSize={36}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}

const AUTO_EXPAND_STEP_LIMIT = 4

export function K8sToolGroup({
  startIndex,
  endIndex,
  children,
}: PropsWithChildren<{ startIndex: number; endIndex: number }>) {
  const { t } = useTranslation()
  const count = endIndex - startIndex + 1
  const parts = useAuiState((s) => s.message.parts)
  const groupParts = useMemo(
    () => parts.slice(startIndex, endIndex + 1),
    [endIndex, parts, startIndex]
  )

  const allReadOnlyTrace = groupParts.every(
    (part) =>
      part.type === 'tool-call' &&
      !part.interrupt &&
      isReadOnlyDiagnosticTool(part.toolName)
  )

  const { isAnyRunning, completedCount, warningCount, errorCount } =
    useMemo(() => {
      let running = false
      let completed = 0
      let warnings = 0
      let errors = 0
      for (const part of groupParts) {
        if (part.type !== 'tool-call') continue
        if (part.result === undefined) {
          running = true
          continue
        }
        completed++
        const finding = resolveDiagnosticFinding(
          part.toolName,
          part.result,
          part.isError,
          part.artifact as K8sToolArtifact | undefined
        )
        if (part.isError || finding?.severity === 'error') {
          errors++
        } else if (finding?.severity === 'warning') {
          warnings++
        }
      }
      return {
        isAnyRunning: running,
        completedCount: completed,
        warningCount: warnings,
        errorCount: errors,
      }
    }, [groupParts])

  const [userExpanded, setUserExpanded] = useState<boolean | null>(null)

  if (!allReadOnlyTrace) {
    return <>{children}</>
  }

  if (count <= 1) {
    return <div className="my-1">{children}</div>
  }

  const isExpanded =
    isAnyRunning ||
    (userExpanded !== null ? userExpanded : count <= AUTO_EXPAND_STEP_LIMIT)

  return (
    <div className="my-1.5">
      <button
        type="button"
        className="group/header flex items-center gap-1.5 rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        onClick={() => setUserExpanded(!isExpanded)}
      >
        {isAnyRunning ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
        ) : errorCount > 0 ? (
          <X className="h-3.5 w-3.5 shrink-0 text-destructive" />
        ) : warningCount > 0 ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
        ) : (
          <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
        )}
        <span className="font-medium">
          {isAnyRunning
            ? t('aiWorkspace.trace.runningSummary', {
                completed: completedCount,
                total: count,
                defaultValue: `Investigating (${completedCount}/${count})…`,
              })
            : t('aiWorkspace.trace.completedSummary', {
                count,
                defaultValue: `Checked ${count} steps`,
              })}
        </span>
        {!isAnyRunning && warningCount > 0 && (
          <span className="text-[11px] text-amber-600 dark:text-amber-400">
            ·{' '}
            {t('aiWorkspace.trace.signalsFound', {
              count: warningCount,
              defaultValue: `${warningCount} warning(s)`,
            })}
          </span>
        )}
        {!isAnyRunning && errorCount > 0 && (
          <span className="text-[11px] text-destructive">
            ·{' '}
            {t('aiWorkspace.trace.errorsFound', {
              count: errorCount,
              defaultValue: `${errorCount} failed`,
            })}
          </span>
        )}
        <ChevronRight
          className={`h-3 w-3 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
        />
      </button>

      {isExpanded && (
        <div className="ml-2 mt-1 border-l border-border/70 pl-2.5">
          {children}
        </div>
      )}
    </div>
  )
}
