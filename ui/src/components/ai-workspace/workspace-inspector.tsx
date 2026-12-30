import { useMemo, useState } from 'react'
import { useAuth } from '@/contexts/auth-context'
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileDiff,
  Terminal,
  X,
  XCircle,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { MonacoDiffEditor } from '@/lib/monaco-loader'
import {
  getResourceDetailPath,
  resourceMetadataList,
} from '@/lib/resource-metadata'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useFont } from '@/components/font-provider'
import { useTheme } from '@/components/theme-provider'

import { useAIWorkspace } from './ai-runtime-provider'

interface TouchedResource {
  kind: string
  name: string
  namespace?: string
  toolName: string
}

export function WorkspaceInspector() {
  const { t } = useTranslation()
  const { capabilities } = useAuth()
  const aiEnabled = capabilities.aiEnabled
  const { actualTheme } = useTheme()
  const { monoFontFamily } = useFont()
  const {
    mode,
    allowAutoApprove,
    inspectedTool,
    messages,
    respondToTool,
    isRunning,
    setInspectorOpen,
  } = useAIWorkspace()
  const [copied, setCopied] = useState(false)

  const touchedResources = useMemo<TouchedResource[]>(() => {
    const seen = new Map<string, TouchedResource>()
    for (const msg of messages) {
      if (msg.role !== 'assistant') continue
      for (const part of msg.content) {
        if (part.type !== 'tool-call') continue
        const args = (part.args || {}) as Record<string, unknown>
        let kind = typeof args.kind === 'string' ? args.kind : ''
        const name = typeof args.name === 'string' ? args.name : ''
        const namespace =
          typeof args.namespace === 'string' ? args.namespace : undefined
        if (
          !kind &&
          (part.toolName === 'get_pod_logs' || part.toolName === 'exec_in_pod')
        ) {
          kind = 'Pod'
        }
        if (kind && name) {
          const key = `${kind.toLowerCase()}/${namespace || ''}/${name}`
          seen.set(key, { kind, name, namespace, toolName: part.toolName })
        }
      }
    }
    return Array.from(seen.values())
  }, [messages])

  const hasDiff = inspectedTool?.artifact?.kind === 'k8s-diff'
  const defaultTab = hasDiff ? 'diff' : inspectedTool ? 'output' : 'resources'

  const outputText = useMemo(() => {
    if (!inspectedTool) return ''
    if (inspectedTool.result !== undefined) {
      return typeof inspectedTool.result === 'string'
        ? inspectedTool.result
        : JSON.stringify(inspectedTool.result, null, 2)
    }
    return JSON.stringify(inspectedTool.args, null, 2)
  }, [inspectedTool])

  const copyOutput = async () => {
    if (!outputText) return
    await navigator.clipboard.writeText(outputText)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <aside className="absolute inset-y-0 right-0 z-30 flex h-full w-full max-w-[420px] shrink-0 flex-col border-l bg-background shadow-xl lg:static lg:w-[460px] lg:max-w-none lg:shadow-none">
      <Tabs
        key={`${inspectedTool?.toolCallId || 'none'}-${defaultTab}`}
        defaultValue={defaultTab}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <TabsList className="h-8 flex-1 justify-start">
            {hasDiff && (
              <TabsTrigger value="diff" className="gap-1.5 text-xs">
                <FileDiff className="h-3.5 w-3.5" />
                {t('aiWorkspace.tabs.diff', 'YAML Diff')}
              </TabsTrigger>
            )}
            <TabsTrigger value="output" className="gap-1.5 text-xs">
              <Terminal className="h-3.5 w-3.5" />
              {t('aiWorkspace.tabs.output', 'Tool Output')}
            </TabsTrigger>
            <TabsTrigger value="resources" className="gap-1.5 text-xs">
              <Box className="h-3.5 w-3.5" />
              {t('aiWorkspace.tabs.resources', 'Resources')}
              {touchedResources.length > 0 && (
                <span className="ml-1 rounded-full bg-muted px-1.5 text-xs">
                  {touchedResources.length}
                </span>
              )}
            </TabsTrigger>
          </TabsList>
          <Button
            size="icon"
            variant="ghost"
            className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
            onClick={() => setInspectorOpen(false)}
            aria-label={t('common.actions.close', 'Close')}
          >
            <X className="size-4" />
          </Button>
        </div>

        {hasDiff && inspectedTool?.artifact && (
          <TabsContent
            value="diff"
            className="mt-0 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
          >
            <div className="flex items-center justify-between border-b bg-muted/30 px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="truncate font-mono font-medium">
                  {inspectedTool.artifact.resourceKind}{' '}
                  {inspectedTool.artifact.namespace
                    ? `${inspectedTool.artifact.namespace}/`
                    : ''}
                  {inspectedTool.artifact.resourceName}
                </div>
                <div className="text-xs text-muted-foreground">
                  {t(
                    'aiWorkspace.diffSubtitle',
                    'Cluster live state (left) vs proposed change (right)'
                  )}
                </div>
              </div>
              <Badge
                variant="outline"
                className="text-2xs uppercase tracking-[0.06em]"
              >
                {inspectedTool.artifact.operation || 'apply'}
              </Badge>
            </div>

            {inspectedTool.artifact.dryRunError && (
              <div className="flex items-start gap-2 border-b bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{inspectedTool.artifact.dryRunError}</span>
              </div>
            )}

            <div className="min-h-0 flex-1">
              {inspectedTool.artifact.beforeYAML ||
              inspectedTool.artifact.afterYAML ? (
                <MonacoDiffEditor
                  height="100%"
                  language="yaml"
                  original={inspectedTool.artifact.beforeYAML || ''}
                  modified={inspectedTool.artifact.afterYAML || ''}
                  theme={actualTheme === 'dark' ? 'vs-dark' : 'vs'}
                  options={{
                    readOnly: true,
                    renderSideBySide: false,
                    minimap: { enabled: false },
                    scrollBeyondLastLine: false,
                    fontSize: 12,
                    fontFamily: monoFontFamily,
                    wordWrap: 'off',
                    maxComputationTime: 1500,
                  }}
                />
              ) : (
                <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
                  {inspectedTool.artifact.dryRunError
                    ? t(
                        'aiWorkspace.diffUnavailableOnError',
                        'Preview diff is unavailable because dry-run failed.'
                      )
                    : t(
                        'aiWorkspace.noDiffContent',
                        'No diff content to display.'
                      )}
                </div>
              )}
            </div>

            {inspectedTool.interrupt?.kind === 'confirmation' && (
              <div className="flex items-center justify-between gap-2 border-t bg-muted/30 px-3 py-2.5">
                <span className="text-xs text-muted-foreground">
                  {!aiEnabled
                    ? t('aiWorkspace.disabledTitle', 'AI is not enabled')
                    : t(
                        'aiWorkspace.confirmMutationHint',
                        'Review changes before applying to cluster'
                      )}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    disabled={!aiEnabled || isRunning}
                    onClick={() =>
                      void respondToTool(inspectedTool.toolCallId, 'deny')
                    }
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    {t('common.actions.cancel', 'Cancel')}
                  </Button>
                  {allowAutoApprove && mode !== 'readonly' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-7 gap-1 text-xs"
                      disabled={!aiEnabled || isRunning}
                      onClick={() =>
                        void respondToTool(
                          inspectedTool.toolCallId,
                          'confirm_all'
                        )
                      }
                    >
                      {t(
                        'aiWorkspace.confirmAllowSession',
                        'Confirm & allow for session'
                      )}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    className="h-7 gap-1 text-xs"
                    disabled={!aiEnabled || isRunning || mode === 'readonly'}
                    onClick={() =>
                      void respondToTool(inspectedTool.toolCallId, 'confirm')
                    }
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {t('common.actions.confirm', 'Confirm')}
                  </Button>
                </div>
              </div>
            )}
          </TabsContent>
        )}

        <TabsContent
          value="output"
          className="mt-0 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
        >
          {!inspectedTool ? (
            <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
              {t(
                'aiWorkspace.noToolSelected',
                'Click any tool step in the conversation to inspect its arguments, YAML, or logs here.'
              )}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center justify-between border-b bg-muted/30 px-3 py-2">
                <span className="font-mono text-xs font-medium">
                  {inspectedTool.toolName}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => void copyOutput()}
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                <div>
                  <div className="mb-1 text-2xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                    Arguments
                  </div>
                  <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs whitespace-pre-wrap break-all">
                    {JSON.stringify(inspectedTool.args, null, 2)}
                  </pre>
                </div>
                {inspectedTool.result !== undefined && (
                  <div>
                    <div className="mb-1 text-2xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                      Result
                    </div>
                    <pre
                      className={`overflow-x-auto rounded-md border p-2.5 font-mono text-xs whitespace-pre-wrap break-all ${
                        inspectedTool.isError
                          ? 'border-destructive/40 bg-destructive/5 text-destructive'
                          : 'bg-muted/40'
                      }`}
                    >
                      {typeof inspectedTool.result === 'string'
                        ? inspectedTool.result
                        : JSON.stringify(inspectedTool.result, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          )}
        </TabsContent>

        <TabsContent
          value="resources"
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-y-auto p-3 data-[state=inactive]:hidden"
        >
          {touchedResources.length === 0 ? (
            <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
              {t(
                'aiWorkspace.noResourcesTouched',
                'Kubernetes resources inspected during this investigation will appear here.'
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              {touchedResources.map((res) => {
                const lowerKind = res.kind.toLowerCase()
                const meta = resourceMetadataList.find(
                  (item) =>
                    item.singular.toLowerCase() === lowerKind ||
                    item.type.toLowerCase() === lowerKind ||
                    item.singularLabel.toLowerCase() === lowerKind
                )
                const href = meta
                  ? getResourceDetailPath(meta.type, res.name, res.namespace)
                  : null
                return (
                  <div
                    key={`${res.kind}-${res.namespace || ''}-${res.name}`}
                    className="flex items-center justify-between gap-2 rounded-md border bg-card px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="text-xs">
                          {res.kind}
                        </Badge>
                        <span className="truncate font-mono text-xs font-medium">
                          {res.name}
                        </span>
                      </div>
                      {res.namespace && (
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          ns: {res.namespace}
                        </div>
                      )}
                    </div>
                    {href && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 shrink-0"
                        asChild
                      >
                        <Link to={href} target="_blank" rel="noreferrer">
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      </Button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </aside>
  )
}
