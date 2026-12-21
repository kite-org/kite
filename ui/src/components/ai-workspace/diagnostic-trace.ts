import type { TFunction } from 'i18next'

import type { DiagnosticSeverity, K8sToolArtifact } from './types'

const READONLY_DIAGNOSTIC_TOOLS = new Set([
  'get_resource',
  'describe_resource',
  'list_resources',
  'get_pod_logs',
  'get_cluster_overview',
  'query_prometheus',
])

export function isReadOnlyDiagnosticTool(toolName: string): boolean {
  return READONLY_DIAGNOSTIC_TOOLS.has(toolName)
}

export interface DiagnosticStepLabel {
  action: string
  target: string
}

function formatResourceTarget(args: Record<string, unknown>): string {
  const name = typeof args.name === 'string' ? args.name.trim() : ''
  const ns = typeof args.namespace === 'string' ? args.namespace.trim() : ''
  const selector =
    typeof args.label_selector === 'string' ? args.label_selector.trim() : ''
  if (name) return ns ? `${ns}/${name}` : name
  if (ns && selector) return `${ns} · ${selector}`
  if (ns) return ns
  if (selector) return selector
  return ''
}

function classifyPromQuery(
  query: string
): 'memory' | 'cpu' | 'network' | 'generic' {
  const lower = query.toLowerCase()
  if (
    lower.includes('memory') ||
    lower.includes('oom') ||
    lower.includes('rss')
  ) {
    return 'memory'
  }
  if (lower.includes('cpu') || lower.includes('throttl')) {
    return 'cpu'
  }
  if (
    lower.includes('network') ||
    lower.includes('http') ||
    lower.includes('latency') ||
    lower.includes('grpc')
  ) {
    return 'network'
  }
  return 'generic'
}

export function formatDiagnosticStep(
  toolName: string,
  args: Record<string, unknown>,
  isCompleted: boolean,
  t: TFunction
): DiagnosticStepLabel {
  const kind = typeof args.kind === 'string' ? args.kind.trim() : ''
  const kindLower = kind.toLowerCase()
  const target = formatResourceTarget(args)

  switch (toolName) {
    case 'get_resource': {
      const resourceKind = kind || 'Resource'
      return {
        action: isCompleted
          ? t('aiWorkspace.trace.getResourceDone', {
              kind: resourceKind,
              defaultValue: `Fetched ${resourceKind} status`,
            })
          : t('aiWorkspace.trace.getResourceRunning', {
              kind: resourceKind,
              defaultValue: `Fetching ${resourceKind} status…`,
            }),
        target,
      }
    }

    case 'describe_resource': {
      const resourceKind = kind || 'Resource'
      return {
        action: isCompleted
          ? t('aiWorkspace.trace.describeResourceDone', {
              kind: resourceKind,
              defaultValue: `Inspected ${resourceKind} details & events`,
            })
          : t('aiWorkspace.trace.describeResourceRunning', {
              kind: resourceKind,
              defaultValue: `Inspecting ${resourceKind} details & events…`,
            }),
        target,
      }
    }

    case 'list_resources': {
      const scope =
        target ||
        t('aiWorkspace.trace.allNamespaces', {
          defaultValue: 'all namespaces',
        })
      if (kindLower === 'event' || kindLower === 'events') {
        return {
          action: isCompleted
            ? t('aiWorkspace.trace.listEventsDone', {
                defaultValue: 'Checked cluster Events',
              })
            : t('aiWorkspace.trace.listEventsRunning', {
                defaultValue: 'Checking cluster Events…',
              }),
          target: scope,
        }
      }
      const resourceKind = kind || 'Resources'
      return {
        action: isCompleted
          ? t('aiWorkspace.trace.listResourcesDone', {
              kind: resourceKind,
              defaultValue: `Listed ${resourceKind}`,
            })
          : t('aiWorkspace.trace.listResourcesRunning', {
              kind: resourceKind,
              defaultValue: `Listing ${resourceKind}…`,
            }),
        target: scope,
      }
    }

    case 'get_pod_logs': {
      const container =
        typeof args.container === 'string' ? args.container.trim() : ''
      const previous = Boolean(args.previous)
      const podTarget =
        container && target ? `${target} · ${container}` : target
      if (previous) {
        return {
          action: isCompleted
            ? t('aiWorkspace.trace.getPreviousLogsDone', {
                defaultValue: 'Fetched previous container logs',
              })
            : t('aiWorkspace.trace.getPreviousLogsRunning', {
                defaultValue: 'Fetching previous container logs…',
              }),
          target: podTarget,
        }
      }
      return {
        action: isCompleted
          ? t('aiWorkspace.trace.getPodLogsDone', {
              defaultValue: 'Fetched container logs',
            })
          : t('aiWorkspace.trace.getPodLogsRunning', {
              defaultValue: 'Fetching container logs…',
            }),
        target: podTarget,
      }
    }

    case 'get_cluster_overview':
      return {
        action: isCompleted
          ? t('aiWorkspace.trace.clusterOverviewDone', {
              defaultValue: 'Checked cluster overview',
            })
          : t('aiWorkspace.trace.clusterOverviewRunning', {
              defaultValue: 'Checking cluster overview…',
            }),
        target: '',
      }

    case 'query_prometheus': {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      const queryType =
        typeof args.query_type === 'string' ? args.query_type : 'instant'
      const duration =
        typeof args.duration === 'string' && args.duration.trim()
          ? args.duration.trim()
          : '1h'
      const category = classifyPromQuery(query)
      const keyBase =
        category === 'memory'
          ? 'promMemory'
          : category === 'cpu'
            ? 'promCpu'
            : category === 'network'
              ? 'promNetwork'
              : 'promGeneric'
      const defaults: Record<string, [string, string]> = {
        promMemory: ['Querying memory metrics…', 'Queried memory metrics'],
        promCpu: ['Querying CPU metrics…', 'Queried CPU metrics'],
        promNetwork: ['Querying network metrics…', 'Queried network metrics'],
        promGeneric: [
          'Querying Prometheus metrics…',
          'Queried Prometheus metrics',
        ],
      }
      const [runningDefault, doneDefault] = defaults[keyBase]
      const promTarget =
        queryType === 'range'
          ? duration
          : query.length > 36
            ? `${query.slice(0, 36)}…`
            : query
      return {
        action: isCompleted
          ? t(`aiWorkspace.trace.${keyBase}Done`, {
              defaultValue: doneDefault,
            })
          : t(`aiWorkspace.trace.${keyBase}Running`, {
              defaultValue: runningDefault,
            }),
        target: promTarget,
      }
    }

    default:
      return {
        action: toolName,
        target,
      }
  }
}

export interface DiagnosticFinding {
  summary: string
  severity: DiagnosticSeverity
}

const ANOMALY_RE =
  /\b(OOMKilled|CrashLoopBackOff|ImagePullBackOff|ErrImagePull|CreateContainerConfigError|FailedScheduling|Unschedulable|Evicted|NodeNotReady)\b/

export function resolveDiagnosticFinding(
  toolName: string,
  result: unknown,
  isError: boolean | undefined,
  artifact?: K8sToolArtifact
): DiagnosticFinding | null {
  if (artifact?.summary) {
    return {
      summary: artifact.summary,
      severity: artifact.severity ?? (isError ? 'error' : 'ok'),
    }
  }

  if (result === undefined) return null
  const text = typeof result === 'string' ? result : ''
  if (!text) return null

  if (isError) {
    const lower = text.toLowerCase()
    if (lower.includes('forbidden') || lower.includes('permission')) {
      return { summary: 'Permission denied', severity: 'error' }
    }
    if (lower.includes('not found')) {
      return { summary: 'Not found', severity: 'error' }
    }
    const firstLine = text
      .split('\n')[0]
      .replace(/^Error:\s*/i, '')
      .trim()
    return {
      summary: firstLine.length > 64 ? `${firstLine.slice(0, 64)}…` : firstLine,
      severity: 'error',
    }
  }

  const anomaly = text.match(ANOMALY_RE)?.[1]
  if (anomaly) {
    const exitCode = text.match(/exit\s*code[:=]\s*(\d+)/i)?.[1]
    return {
      summary:
        exitCode && exitCode !== '0'
          ? `${anomaly}, Exit Code ${exitCode}`
          : anomaly,
      severity: 'warning',
    }
  }

  if (toolName === 'list_resources') {
    const m = text.match(/^Found\s+(\d+)\s+/i)
    if (m) {
      return { summary: `${m[1]} items`, severity: 'ok' }
    }
  }

  return null
}

export function formatDurationMs(ms?: number): string {
  if (typeof ms !== 'number' || ms <= 0) return ''
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}
