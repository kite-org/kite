import { useEffect, useState } from 'react'
import { useAuth } from '@/contexts/auth-context'
import type { ToolCallMessagePartProps } from '@assistant-ui/react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronRight,
  FileDiff,
  Loader2,
  PanelRightOpen,
  Terminal,
  Wrench,
  X,
  XCircle,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  describeAction,
  parseMCPToolName,
} from '@/components/ai-chat/ai-chat-utils'

import { useAIWorkspace } from './ai-runtime-provider'
import {
  formatDiagnosticStep,
  formatDurationMs,
  isReadOnlyDiagnosticTool,
  resolveDiagnosticFinding,
} from './diagnostic-trace'
import type { K8sInterruptPayload, K8sToolArtifact } from './types'

function summarizeToolTarget(
  toolName: string,
  args: Record<string, unknown>
): string {
  const kind = typeof args.kind === 'string' ? args.kind : ''
  const name = typeof args.name === 'string' ? args.name : ''
  const ns = typeof args.namespace === 'string' ? args.namespace : ''
  if (toolName === 'query_prometheus' && typeof args.query === 'string') {
    return args.query.length > 48 ? `${args.query.slice(0, 48)}…` : args.query
  }
  if (toolName === 'get_pod_logs') {
    return ns ? `${ns}/${name}` : name
  }
  if (toolName === 'exec_in_pod') {
    const pod = ns ? `${ns}/${name}` : name
    return pod
  }
  if (
    toolName === 'get_helm_release' ||
    toolName === 'get_helm_release_history' ||
    toolName === 'install_helm_release' ||
    toolName === 'upgrade_helm_release' ||
    toolName === 'rollback_helm_release' ||
    toolName === 'uninstall_helm_release'
  ) {
    return ns ? `${ns}/${name}` : name
  }
  if (toolName === 'list_helm_releases') {
    return ns || 'all namespaces'
  }
  if (toolName === 'search_helm_charts') {
    const query = typeof args.query === 'string' ? args.query : ''
    const repo = typeof args.repository === 'string' ? args.repository : ''
    if (query && repo) return `${repo}: ${query}`
    return query || repo
  }
  if (toolName === 'get_helm_chart_values') {
    const repo = typeof args.repository === 'string' ? args.repository : ''
    const chart = typeof args.chart === 'string' ? args.chart : ''
    const path = typeof args.path === 'string' ? args.path : ''
    const search = typeof args.search === 'string' ? args.search : ''
    const base = repo && chart ? `${repo}/${chart}` : chart || repo
    const filter = path || (search ? `?${search}` : '')
    return filter ? `${base} (${filter})` : base
  }
  if (kind && name) return ns ? `${kind} ${ns}/${name}` : `${kind} ${name}`
  if (kind) return ns ? `${kind} (${ns})` : kind
  return ''
}

function buildDefaults(payload?: K8sInterruptPayload) {
  const values: Record<string, string | boolean> = {}
  if (!payload || payload.kind !== 'form') return values
  for (const field of payload.fields || []) {
    if (field.type === 'switch') {
      values[field.name] = field.defaultValue === 'true'
    } else {
      values[field.name] = field.defaultValue || ''
    }
  }
  return values
}

export function K8sToolCallCard({
  toolCallId,
  toolName,
  args,
  result,
  isError,
  artifact,
  interrupt,
  addResult,
  compact = false,
}: ToolCallMessagePartProps & { compact?: boolean }) {
  const { t } = useTranslation()
  const { capabilities } = useAuth()
  const aiEnabled = capabilities.aiEnabled
  const {
    mode,
    allowAutoApprove,
    setInspectedTool,
    setInspectorOpen,
    inspectedTool,
  } = useAIWorkspace()
  const recordArgs = (args || {}) as Record<string, unknown>
  const k8sArtifact = artifact as K8sToolArtifact | undefined
  const interruptPayload = interrupt?.payload as K8sInterruptPayload | undefined

  const [expanded, setExpanded] = useState(false)
  const [formValues, setFormValues] = useState<
    Record<string, string | boolean>
  >(() => buildDefaults(interruptPayload))
  const [formErrors, setFormErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    setFormValues(buildDefaults(interruptPayload))
    setFormErrors({})
  }, [interruptPayload, toolCallId])

  const mcpTool = parseMCPToolName(toolName)
  const targetSummary = summarizeToolTarget(toolName, recordArgs)
  const isSelected = inspectedTool?.toolCallId === toolCallId
  const isPending = Boolean(interruptPayload)
  const isCompleted = result !== undefined
  const isTraceStep = isReadOnlyDiagnosticTool(toolName) && !isPending
  const traceStep = isTraceStep
    ? formatDiagnosticStep(toolName, recordArgs, isCompleted, t)
    : null
  const traceFinding = isTraceStep
    ? resolveDiagnosticFinding(toolName, result, isError, k8sArtifact)
    : null
  const durationText = formatDurationMs(k8sArtifact?.durationMs)

  const openInInspector = () => {
    setInspectedTool({
      toolCallId,
      toolName,
      args: recordArgs,
      result,
      isError,
      artifact: k8sArtifact,
      interrupt: interruptPayload,
    })
    setInspectorOpen(true)
  }

  const statusIcon = () => {
    if (isPending) {
      return <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
    }
    if (!isCompleted) {
      return (
        <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
      )
    }
    if (isError) {
      return <XCircle className="h-3.5 w-3.5 text-destructive" />
    }
    return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
  }

  const handleSubmitForm = () => {
    if (!interruptPayload || interruptPayload.kind !== 'form') return
    const nextErrors: Record<string, string> = {}
    for (const field of interruptPayload.fields || []) {
      if (!field.required || field.type === 'switch') continue
      const val = formValues[field.name]
      if (typeof val !== 'string' || val.trim() === '') {
        nextErrors[field.name] = t('common.values.required', 'Required')
      }
    }
    if (Object.keys(nextErrors).length > 0) {
      setFormErrors(nextErrors)
      return
    }
    addResult({ action: 'submit', values: formValues })
  }

  if (isTraceStep && traceStep) {
    const severity = !isCompleted
      ? 'running'
      : isError || traceFinding?.severity === 'error'
        ? 'error'
        : traceFinding?.severity === 'warning'
          ? 'warning'
          : 'ok'

    const traceIcon =
      severity === 'running' ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
      ) : severity === 'error' ? (
        <X className="h-3.5 w-3.5 shrink-0 text-destructive" />
      ) : severity === 'warning' ? (
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
      ) : (
        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
      )

    const findingClass =
      severity === 'error'
        ? 'text-destructive'
        : severity === 'warning'
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-muted-foreground/80'

    return (
      <div className="my-0.5">
        <button
          type="button"
          className={`group/trace flex w-full items-baseline justify-between gap-2 rounded-md px-1.5 py-1 text-left text-xs transition-colors ${
            isSelected ? 'bg-primary/8 text-foreground' : 'hover:bg-muted/50'
          }`}
          onClick={() => {
            if (compact) {
              setExpanded((v) => !v)
            } else {
              openInInspector()
            }
          }}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {traceIcon}
            <span className="min-w-0 truncate">
              <span
                className={
                  isCompleted
                    ? 'text-foreground/85'
                    : 'text-foreground font-medium'
                }
              >
                {traceStep.action}
              </span>
              {traceStep.target && (
                <span className="ml-1.5 font-mono text-xs text-muted-foreground">
                  ({traceStep.target})
                </span>
              )}
              {traceFinding?.summary && (
                <span className={`ml-1.5 text-xs ${findingClass}`}>
                  · {traceFinding.summary}
                </span>
              )}
            </span>
          </span>
          {durationText && (
            <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground/60">
              {durationText}
            </span>
          )}
        </button>

        {compact && expanded && (
          <div className="ml-5 mt-1 space-y-1.5 rounded-md border bg-muted/20 p-2 text-xs">
            {Object.keys(recordArgs).length > 0 && (
              <pre className="max-h-32 overflow-auto rounded bg-background/80 p-1.5 font-mono text-xs whitespace-pre-wrap break-all">
                {JSON.stringify(recordArgs, null, 2)}
              </pre>
            )}
            {isCompleted && (
              <pre className="max-h-48 overflow-auto rounded bg-background/80 p-1.5 font-mono text-xs whitespace-pre-wrap break-all">
                {typeof result === 'string'
                  ? result
                  : JSON.stringify(result, null, 2)}
              </pre>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="my-1.5">
      <div
        className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
          isSelected
            ? 'border-primary/50 bg-primary/5'
            : 'border-border/70 bg-muted/30 hover:bg-muted/60'
        }`}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          onClick={() => {
            if (compact) {
              setExpanded((v) => !v)
            } else {
              openInInspector()
            }
          }}
        >
          {toolName === 'exec_in_pod' ? (
            <Terminal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          ) : k8sArtifact?.kind === 'k8s-diff' ? (
            <FileDiff className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          ) : (
            <Wrench className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
          {mcpTool ? (
            <>
              <Badge variant="outline" className="shrink-0 font-mono text-2xs">
                MCP: {mcpTool.server}
              </Badge>
              <span className="font-mono font-medium text-foreground">
                {mcpTool.tool}
              </span>
            </>
          ) : (
            <span className="font-mono font-medium text-foreground">
              {toolName}
            </span>
          )}
          {targetSummary && (
            <span className="truncate font-mono text-muted-foreground">
              {targetSummary}
            </span>
          )}
          {statusIcon()}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {!compact && (
            <button
              type="button"
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={openInInspector}
              title={t('aiWorkspace.inspectOutput', 'Inspect in side panel')}
            >
              <PanelRightOpen className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => setExpanded((v) => !v)}
          >
            <ChevronRight
              className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-90' : ''}`}
            />
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-1 space-y-1.5 rounded-md border bg-muted/20 p-2.5 text-xs">
          {Object.keys(recordArgs).length > 0 && (
            <div>
              <div className="mb-1 text-2xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                Arguments
              </div>
              <pre className="max-h-40 overflow-auto rounded bg-background/80 p-2 font-mono text-xs whitespace-pre-wrap break-all">
                {JSON.stringify(recordArgs, null, 2)}
              </pre>
            </div>
          )}
          {isCompleted && (
            <div>
              <div className="mb-1 text-2xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                Result
              </div>
              <pre className="max-h-56 overflow-auto rounded bg-background/80 p-2 font-mono text-xs whitespace-pre-wrap break-all">
                {typeof result === 'string'
                  ? result
                  : JSON.stringify(result, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}

      {interruptPayload?.kind === 'confirmation' && (
        <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                {t('aiWorkspace.approvalRequired', 'Approval Required')}
              </div>
              <p className="mt-1 text-xs text-foreground">
                {describeAction(toolName, recordArgs)}
              </p>
            </div>
            {k8sArtifact?.kind === 'k8s-diff' && !compact && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1.5 text-xs"
                onClick={openInInspector}
              >
                <FileDiff className="h-3.5 w-3.5" />
                {t('aiWorkspace.reviewDiff', 'Review YAML Diff')}
              </Button>
            )}
          </div>

          {k8sArtifact?.dryRunError && (
            <div className="mt-2 rounded border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
              Dry-run warning: {k8sArtifact.dryRunError}
            </div>
          )}

          {k8sArtifact?.kind === 'k8s-exec' && k8sArtifact.command && (
            <div className="mt-2 flex items-center gap-1.5 rounded bg-background/80 px-2.5 py-1.5 font-mono text-xs">
              <Badge variant="outline" className="text-xs">
                exec
              </Badge>
              <span className="truncate">{k8sArtifact.command.join(' ')}</span>
            </div>
          )}

          {mcpTool && Object.keys(recordArgs).length > 0 && (
            <pre className="mt-2 max-h-32 overflow-auto rounded bg-background/80 p-2 font-mono text-xs whitespace-pre-wrap break-all">
              {JSON.stringify(recordArgs, null, 2)}
            </pre>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="h-7 gap-1 px-3 text-xs"
              disabled={!aiEnabled || (mode === 'readonly' && !mcpTool)}
              title={
                !aiEnabled
                  ? t('aiWorkspace.disabledTitle', 'AI is not enabled')
                  : mode === 'readonly' && !mcpTool
                    ? t(
                        'aiWorkspace.readonlyTooltip',
                        'Read-only diagnostics: mutations and pod exec are disabled'
                      )
                    : undefined
              }
              onClick={() => addResult({ action: 'confirm' })}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {t('common.actions.confirm', 'Confirm')}
            </Button>
            {allowAutoApprove && mode !== 'readonly' && (
              <Button
                size="sm"
                variant="secondary"
                className="h-7 gap-1 px-2.5 text-xs"
                disabled={!aiEnabled}
                title={
                  !aiEnabled
                    ? t('aiWorkspace.disabledTitle', 'AI is not enabled')
                    : undefined
                }
                onClick={() => addResult({ action: 'confirm_all' })}
              >
                {t(
                  'aiWorkspace.confirmAllowSession',
                  'Confirm & allow for session'
                )}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-3 text-xs"
              disabled={!aiEnabled}
              title={
                !aiEnabled
                  ? t('aiWorkspace.disabledTitle', 'AI is not enabled')
                  : undefined
              }
              onClick={() => addResult({ action: 'deny' })}
            >
              <XCircle className="h-3.5 w-3.5" />
              {t('common.actions.cancel', 'Cancel')}
            </Button>
          </div>
        </div>
      )}

      {interruptPayload &&
        (interruptPayload.kind === 'choice' ||
          interruptPayload.kind === 'form') && (
          <div className="mt-2 rounded-lg border border-primary/25 bg-primary/5 p-3">
            <p className="text-sm font-medium text-foreground">
              {interruptPayload.title}
            </p>
            {interruptPayload.description && (
              <p className="mt-1 text-xs text-muted-foreground">
                {interruptPayload.description}
              </p>
            )}

            {interruptPayload.kind === 'choice' && (
              <div className="mt-3 flex flex-col gap-2">
                {interruptPayload.options?.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    disabled={!aiEnabled}
                    title={
                      !aiEnabled
                        ? t('aiWorkspace.disabledTitle', 'AI is not enabled')
                        : undefined
                    }
                    className="rounded-md border bg-background px-3 py-2 text-left transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-background"
                    onClick={() =>
                      addResult({
                        action: 'submit',
                        values: {
                          [interruptPayload.name || 'value']: option.value,
                        },
                      })
                    }
                  >
                    <div className="text-sm font-medium text-foreground">
                      {option.label}
                    </div>
                    {option.description && (
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {option.description}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}

            {interruptPayload.kind === 'form' && (
              <div className="mt-3 space-y-3">
                {interruptPayload.fields?.map((field) => {
                  const val = formValues[field.name]
                  const updateVal = (next: string | boolean) => {
                    setFormValues((prev) => ({ ...prev, [field.name]: next }))
                    setFormErrors((prev) => {
                      if (!prev[field.name]) return prev
                      const copy = { ...prev }
                      delete copy[field.name]
                      return copy
                    })
                  }
                  return (
                    <div key={field.name} className="space-y-1.5">
                      {field.type === 'switch' ? (
                        <div className="flex items-center justify-between rounded-md border bg-background px-3 py-2">
                          <div className="pr-3">
                            <Label htmlFor={`${toolCallId}-${field.name}`}>
                              {field.label}
                            </Label>
                            {field.description && (
                              <p className="mt-1 text-xs text-muted-foreground">
                                {field.description}
                              </p>
                            )}
                          </div>
                          <Switch
                            id={`${toolCallId}-${field.name}`}
                            checked={val === true}
                            onCheckedChange={updateVal}
                          />
                        </div>
                      ) : (
                        <>
                          <Label htmlFor={`${toolCallId}-${field.name}`}>
                            {field.label}
                            {field.required ? ' *' : ''}
                          </Label>
                          {field.type === 'textarea' ? (
                            <Textarea
                              id={`${toolCallId}-${field.name}`}
                              value={typeof val === 'string' ? val : ''}
                              placeholder={field.placeholder}
                              className="min-h-20 bg-background"
                              onChange={(e) => updateVal(e.target.value)}
                            />
                          ) : field.type === 'select' ? (
                            <Select
                              value={
                                typeof val === 'string' && val !== ''
                                  ? val
                                  : undefined
                              }
                              onValueChange={updateVal}
                            >
                              <SelectTrigger className="w-full bg-background">
                                <SelectValue
                                  placeholder={
                                    field.placeholder || 'Select an option'
                                  }
                                />
                              </SelectTrigger>
                              <SelectContent>
                                {field.options?.map((option) => (
                                  <SelectItem
                                    key={option.value}
                                    value={option.value}
                                  >
                                    {option.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              id={`${toolCallId}-${field.name}`}
                              type={field.type === 'number' ? 'number' : 'text'}
                              value={typeof val === 'string' ? val : ''}
                              placeholder={field.placeholder}
                              className="bg-background"
                              onChange={(e) => updateVal(e.target.value)}
                            />
                          )}
                          {formErrors[field.name] && (
                            <p className="text-xs text-destructive">
                              {formErrors[field.name]}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  )
                })}
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    className="h-8"
                    disabled={!aiEnabled}
                    title={
                      !aiEnabled
                        ? t('aiWorkspace.disabledTitle', 'AI is not enabled')
                        : undefined
                    }
                    onClick={handleSubmitForm}
                  >
                    {interruptPayload.submitLabel || 'Continue'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8"
                    disabled={!aiEnabled}
                    title={
                      !aiEnabled
                        ? t('aiWorkspace.disabledTitle', 'AI is not enabled')
                        : undefined
                    }
                    onClick={() => addResult({ action: 'deny' })}
                  >
                    {t('common.actions.cancel', 'Cancel')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
    </div>
  )
}
