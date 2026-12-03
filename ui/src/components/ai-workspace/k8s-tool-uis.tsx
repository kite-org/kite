import { useMemo, useState, type PropsWithChildren } from 'react'
import { useAuiState, type ToolCallMessagePartProps } from '@assistant-ui/react'
import {
  Activity,
  Box,
  CheckCircle2,
  ChevronRight,
  Layers,
  Loader2,
  Network,
  PanelRightOpen,
  Server,
  Wrench,
  XCircle,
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

import { useAIWorkspace } from './ai-runtime-provider'
import { K8sToolCallCard } from './tool-call-card'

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
  const { toolCallId, toolName, args, result, isError, compact } = props
  const { setInspectedTool, setInspectorOpen } = useAIWorkspace()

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
    <div className="my-2 rounded-lg border bg-card/60 p-3">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          <span className="font-mono">{toolName}</span>
        </div>
        <button
          type="button"
          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => {
            setInspectedTool({
              toolCallId,
              toolName,
              args: (args || {}) as Record<string, unknown>,
              result,
              isError,
            })
            setInspectorOpen(true)
          }}
        >
          <PanelRightOpen className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {items.map((item) => {
          const Icon = item.icon
          return (
            <div
              key={item.label}
              className="rounded-md border bg-background px-2.5 py-2"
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
  const { toolCallId, toolName, args, result, isError, compact } = props
  const { setInspectedTool, setInspectorOpen } = useAIWorkspace()
  const recordArgs = (args || {}) as Record<string, unknown>
  const query = typeof recordArgs.query === 'string' ? recordArgs.query : ''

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
    <div className="my-2 rounded-lg border bg-card/60 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          <Activity className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span
            className="truncate font-mono text-muted-foreground"
            title={query}
          >
            {query}
          </span>
        </div>
        <button
          type="button"
          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => {
            setInspectedTool({
              toolCallId,
              toolName,
              args: recordArgs,
              result,
              isError,
            })
            setInspectorOpen(true)
          }}
        >
          <PanelRightOpen className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="h-44 w-full">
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
  )
}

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

  const hasInteractiveOrVisual = groupParts.some((part) => {
    if (part.type !== 'tool-call') return false
    if (part.interrupt) return true
    if (
      part.toolName === 'get_cluster_overview' ||
      part.toolName === 'query_prometheus'
    ) {
      return true
    }
    return false
  })
  const isAnyRunning = groupParts.some(
    (part) => part.type === 'tool-call' && part.result === undefined
  )
  const hasError = groupParts.some(
    (part) => part.type === 'tool-call' && part.isError
  )

  const [expanded, setExpanded] = useState(false)

  if (count <= 1 || hasInteractiveOrVisual) {
    return <>{children}</>
  }

  return (
    <div className="my-1.5 rounded-lg border border-border/70 bg-muted/20">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        onClick={() => setExpanded((v) => !v)}
      >
        <div className="flex items-center gap-2">
          {isAnyRunning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          ) : hasError ? (
            <XCircle className="h-3.5 w-3.5 text-destructive" />
          ) : (
            <Wrench className="h-3.5 w-3.5 text-emerald-500" />
          )}
          <span className="font-medium">
            {isAnyRunning
              ? t('aiWorkspace.runningSteps', {
                  count,
                  defaultValue: `Running ${count} diagnostic steps...`,
                })
              : t('aiWorkspace.completedSteps', {
                  count,
                  defaultValue: `Completed ${count} diagnostic steps`,
                })}
          </span>
        </div>
        <ChevronRight
          className={`h-3.5 w-3.5 transition-transform ${expanded || isAnyRunning ? 'rotate-90' : ''}`}
        />
      </button>
      {(expanded || isAnyRunning) && (
        <div className="border-t px-2.5 py-1.5">{children}</div>
      )}
    </div>
  )
}
