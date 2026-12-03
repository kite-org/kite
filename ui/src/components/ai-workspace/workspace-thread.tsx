import { useCallback, useEffect, useState } from 'react'
import { useAIChatContext } from '@/contexts/ai-chat-context'
import {
  ActionBarPrimitive,
  AttachmentPrimitive,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  type ReasoningMessagePartComponent,
  type TextMessagePartComponent,
} from '@assistant-ui/react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Copy,
  FileText,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  X,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { appendCurrentClusterHeader } from '@/lib/current-cluster'
import { withSubPath } from '@/lib/subpath'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'

import { useAIWorkspace } from './ai-runtime-provider'
import {
  ClusterOverviewToolUI,
  K8sToolGroup,
  PrometheusToolUI,
} from './k8s-tool-uis'
import { K8sToolCallCard } from './tool-call-card'
import type { AIEffort } from './types'

interface SearchResultItem {
  id: string
  name: string
  namespace?: string
  resourceType: string
}

const MarkdownText: TextMessagePartComponent = ({ text }) => {
  if (!text) return null
  return (
    <div className="ai-markdown min-w-0 overflow-x-auto pl-1 text-sm leading-relaxed text-pretty [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  )
}

const ReasoningBlock: ReasoningMessagePartComponent = ({ text }) => {
  const [open, setOpen] = useState(false)
  if (!text) return null
  return (
    <div className="mb-2">
      <button
        type="button"
        className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRight
          className={`h-3 w-3 transition-transform ${open ? 'rotate-90' : ''}`}
        />
        Thinking
      </button>
      {open && (
        <div className="mt-1 rounded-md border border-dashed bg-muted/30 p-2.5 text-xs text-muted-foreground whitespace-pre-wrap break-words">
          {text}
        </div>
      )}
    </div>
  )
}

function createUserMessage(compact: boolean) {
  return function UserMessage() {
    return (
      <MessagePrimitive.Root
        className={`group flex w-full flex-col items-end px-4 py-2 ${
          compact ? '' : 'mx-auto max-w-4xl'
        }`}
      >
        <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-sm text-primary-foreground whitespace-pre-wrap break-words">
          <MessagePrimitive.Parts />
        </div>
        <ActionBarPrimitive.Root
          hideWhenRunning
          autohide="not-last"
          className="mt-1 flex items-center gap-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
        >
          <ActionBarPrimitive.Edit asChild>
            <Button variant="ghost" size="icon" className="h-6 w-6">
              <Pencil className="h-3 w-3" />
            </Button>
          </ActionBarPrimitive.Edit>
        </ActionBarPrimitive.Root>
      </MessagePrimitive.Root>
    )
  }
}

function createEditComposer(compact: boolean) {
  return function EditComposer() {
    const { t } = useTranslation()
    return (
      <div
        className={`flex w-full px-4 py-2 ${compact ? '' : 'mx-auto max-w-4xl'}`}
      >
        <ComposerPrimitive.Root className="flex w-full flex-col rounded-xl border bg-muted/20 p-2.5">
          <ComposerPrimitive.Input className="min-h-[48px] w-full resize-none bg-transparent px-2 py-1 text-sm focus:outline-none" />
          <div className="mt-2 flex items-center justify-end gap-2">
            <ComposerPrimitive.Cancel asChild>
              <Button size="sm" variant="ghost" className="h-7 text-xs">
                {t('common.actions.cancel', 'Cancel')}
              </Button>
            </ComposerPrimitive.Cancel>
            <ComposerPrimitive.Send asChild>
              <Button size="sm" className="h-7 text-xs">
                {t('common.actions.send', 'Send')}
              </Button>
            </ComposerPrimitive.Send>
          </div>
        </ComposerPrimitive.Root>
      </div>
    )
  }
}

function createAssistantMessage(compact: boolean) {
  return function AssistantMessage() {
    return (
      <MessagePrimitive.Root
        className={`group flex w-full flex-col px-4 py-3 ${
          compact ? '' : 'mx-auto max-w-4xl'
        }`}
      >
        <div className="min-w-0 w-full">
          <MessagePrimitive.Parts
            components={{
              Text: MarkdownText,
              Reasoning: ReasoningBlock,
              ToolGroup: compact ? undefined : K8sToolGroup,
              tools: {
                by_name: {
                  get_cluster_overview: (props) => (
                    <ClusterOverviewToolUI {...props} compact={compact} />
                  ),
                  query_prometheus: (props) => (
                    <PrometheusToolUI {...props} compact={compact} />
                  ),
                },
                Fallback: (props) => (
                  <K8sToolCallCard {...props} compact={compact} />
                ),
              },
            }}
          />
          <ActionBarPrimitive.Root
            hideWhenRunning
            autohide="not-last"
            className="mt-1.5 flex items-center gap-1 text-muted-foreground"
          >
            <ActionBarPrimitive.Copy asChild>
              <Button variant="ghost" size="icon" className="h-6 w-6">
                <Copy className="h-3 w-3" />
              </Button>
            </ActionBarPrimitive.Copy>
            <ActionBarPrimitive.Reload asChild>
              <Button variant="ghost" size="icon" className="h-6 w-6">
                <RefreshCw className="h-3 w-3" />
              </Button>
            </ActionBarPrimitive.Reload>
          </ActionBarPrimitive.Root>
        </div>
      </MessagePrimitive.Root>
    )
  }
}

function ResourceMentionPicker({
  onInsert,
}: {
  onInsert: (mention: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResultItem[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!open) return
    const trimmed = query.trim()
    const timer = window.setTimeout(async () => {
      setLoading(true)
      try {
        const headers: Record<string, string> = {}
        appendCurrentClusterHeader(headers)
        const res = await fetch(
          withSubPath(
            `/api/v1/search?q=${encodeURIComponent(trimmed || 'a')}&limit=12`
          ),
          { credentials: 'include', headers }
        )
        if (!res.ok) return
        const data = await res.json()
        setResults(Array.isArray(data.results) ? data.results : [])
      } finally {
        setLoading(false)
      }
    }, 180)
    return () => window.clearTimeout(timer)
  }, [open, query])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          title={t('aiWorkspace.mentionResource', 'Attach Kubernetes resource')}
        >
          <Plus className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t(
            'aiWorkspace.searchResourcesPlaceholder',
            'Search pods, deployments, services...'
          )}
          className="mb-2 w-full rounded-md border bg-background px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
          autoFocus
        />
        <div className="max-h-52 overflow-y-auto">
          {loading ? (
            <div className="py-4 text-center text-xs text-muted-foreground">
              {t('common.loading', 'Loading...')}
            </div>
          ) : results.length === 0 ? (
            <div className="py-4 text-center text-xs text-muted-foreground">
              {t('aiWorkspace.noMatchingResources', 'No matching resources')}
            </div>
          ) : (
            results.map((item) => {
              const ref = item.namespace
                ? `@${item.resourceType}/${item.namespace}/${item.name}`
                : `@${item.resourceType}/${item.name}`
              return (
                <button
                  key={`${item.resourceType}-${item.namespace || ''}-${item.name}`}
                  type="button"
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs hover:bg-muted"
                  onClick={() => {
                    onInsert(ref)
                    setOpen(false)
                    setQuery('')
                  }}
                >
                  <span className="truncate font-mono">{item.name}</span>
                  <span className="ml-2 shrink-0 text-[10px] text-muted-foreground">
                    {item.resourceType}
                    {item.namespace ? ` · ${item.namespace}` : ''}
                  </span>
                </button>
              )
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function ModelPicker() {
  const { t } = useTranslation()
  const { models, defaultModel, selectedModel, setSelectedModel } =
    useAIWorkspace()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const activeModel = selectedModel || defaultModel
  if (!activeModel && models.length === 0) return null

  const filtered = query.trim()
    ? models.filter((m) => m.toLowerCase().includes(query.trim().toLowerCase()))
    : models

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 max-w-[200px] items-center rounded-md px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
          title={activeModel}
        >
          <span className="truncate">
            {activeModel || t('aiWorkspace.selectModel', 'Model')}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-2">
        {models.length > 6 && (
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(
              'aiWorkspace.searchModelsPlaceholder',
              'Search models...'
            )}
            className="mb-2 w-full rounded-md border bg-background px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
            autoFocus
          />
        )}
        <div className="max-h-60 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="py-4 text-center text-xs text-muted-foreground">
              {t('aiWorkspace.noMatchingModels', 'No matching models')}
            </div>
          ) : (
            filtered.map((modelId) => {
              const isSelected = activeModel === modelId
              const isDefault = modelId === defaultModel
              return (
                <button
                  key={modelId}
                  type="button"
                  className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted"
                  onClick={() => {
                    setSelectedModel(isDefault ? '' : modelId)
                    setOpen(false)
                    setQuery('')
                  }}
                >
                  <span className="truncate font-mono">{modelId}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    {isDefault && (
                      <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">
                        {t('aiWorkspace.effortDefault', 'Default')}
                      </span>
                    )}
                    {isSelected && (
                      <Check className="h-3.5 w-3.5 text-primary" />
                    )}
                  </span>
                </button>
              )
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function EffortPicker() {
  const { t } = useTranslation()
  const { effort, setEffort } = useAIWorkspace()
  const [open, setOpen] = useState(false)

  const options: Array<{ value: AIEffort; label: string }> = [
    { value: '', label: t('aiWorkspace.effortDefault', 'Default') },
    { value: 'low', label: t('aiWorkspace.effortLow', 'Low') },
    { value: 'medium', label: t('aiWorkspace.effortMedium', 'Medium') },
    { value: 'high', label: t('aiWorkspace.effortHigh', 'High') },
  ]

  const currentLabel =
    options.find((opt) => opt.value === effort)?.label || options[0].label

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 items-center rounded-md px-1.5 text-xs text-muted-foreground/80 transition-colors hover:bg-muted/70 hover:text-foreground"
          title={t('aiWorkspace.effort', 'Effort')}
        >
          <span>{currentLabel}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-32 p-1">
        {options.map((opt) => (
          <button
            key={opt.value || 'default'}
            type="button"
            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs hover:bg-muted"
            onClick={() => {
              setEffort(opt.value)
              setOpen(false)
            }}
          >
            <span>{opt.label}</span>
            {effort === opt.value && (
              <Check className="h-3.5 w-3.5 text-primary" />
            )}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  )
}

function ComposerAttachmentItem() {
  return (
    <AttachmentPrimitive.Root className="flex items-center gap-1.5 rounded-md border bg-muted/50 px-2 py-1 text-xs">
      <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="max-w-[160px] truncate font-mono text-[11px]">
        <AttachmentPrimitive.Name />
      </span>
      <AttachmentPrimitive.Remove asChild>
        <button
          type="button"
          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-3 w-3" />
        </button>
      </AttachmentPrimitive.Remove>
    </AttachmentPrimitive.Root>
  )
}

function WorkspaceComposer({ compact }: { compact: boolean }) {
  const { t } = useTranslation()
  const { mode, setMode, isRunning } = useAIWorkspace()
  const aui = useAui()

  const handleInsertMention = useCallback(
    (mention: string) => {
      const current = aui.composer().getState().text
      const next = current.trim() ? `${current} ${mention} ` : `${mention} `
      aui.composer().setText(next)
    },
    [aui]
  )

  return (
    <div
      className={`shrink-0 bg-background ${compact ? 'border-t p-2.5' : 'px-4 pb-4 pt-2'}`}
    >
      <ComposerPrimitive.Root
        className={`flex w-full flex-col rounded-2xl border bg-background shadow-xs focus-within:border-ring/60 focus-within:ring-1 focus-within:ring-ring/30 ${
          compact ? '' : 'mx-auto max-w-4xl'
        }`}
      >
        <div className="flex flex-wrap gap-1.5 px-3.5 pt-2 empty:hidden">
          <ComposerPrimitive.Attachments
            components={{ Attachment: ComposerAttachmentItem }}
          />
        </div>
        <ComposerPrimitive.Input
          rows={compact ? 1 : 2}
          autoFocus
          placeholder={t(
            'aiWorkspace.composerPlaceholder',
            'Ask Kite AI to diagnose pods, inspect logs, query metrics, or draft YAML changes...'
          )}
          className={`max-h-48 w-full resize-none bg-transparent px-4 pt-2.5 pb-1.5 text-sm placeholder:text-muted-foreground/70 focus:outline-none ${
            compact ? 'min-h-[40px]' : 'min-h-[52px]'
          }`}
        />

        <div className="flex items-center justify-between gap-2 px-3 pb-2">
          <div className="flex items-center gap-1">
            <ResourceMentionPicker onInsert={handleInsertMention} />

            <ComposerPrimitive.AddAttachment asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                title={t(
                  'aiWorkspace.attachFile',
                  'Attach YAML, log, or text file'
                )}
              >
                <Paperclip className="h-3.5 w-3.5" />
              </Button>
            </ComposerPrimitive.AddAttachment>

            <button
              type="button"
              onClick={() =>
                setMode(mode === 'readonly' ? 'readwrite' : 'readonly')
              }
              className={`inline-flex h-7 items-center rounded-md px-2 text-xs font-medium transition-colors hover:bg-muted/70 ${
                mode === 'readonly'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-800/85 dark:text-amber-300/90'
              }`}
              title={
                mode === 'readonly'
                  ? t(
                      'aiWorkspace.readonlyTooltip',
                      'Read-only diagnostics: mutations and pod exec are disabled'
                    )
                  : t(
                      'aiWorkspace.readwriteTooltip',
                      'Operate mode: mutations allowed with explicit YAML diff approval'
                    )
              }
            >
              {mode === 'readonly'
                ? t('aiWorkspace.modeReadonly', 'Read-only')
                : t('aiWorkspace.modeOperate', 'Operate')}
            </button>
          </div>

          <div className="flex items-center gap-1">
            <ModelPicker />
            <EffortPicker />
            {isRunning ? (
              <ComposerPrimitive.Cancel asChild>
                <Button
                  size="icon"
                  variant="destructive"
                  className="ml-1 h-7 w-7 rounded-full"
                >
                  <Square className="h-3 w-3 fill-current" />
                </Button>
              </ComposerPrimitive.Cancel>
            ) : (
              <ComposerPrimitive.Send asChild>
                <Button size="icon" className="ml-1 h-7 w-7 rounded-full">
                  <ArrowUp className="h-4 w-4" />
                </Button>
              </ComposerPrimitive.Send>
            )}
          </div>
        </div>
      </ComposerPrimitive.Root>
    </div>
  )
}

function EmptyState({ compact }: { compact: boolean }) {
  const { t } = useTranslation()
  const { pageContext } = useAIChatContext()

  const suggestions =
    pageContext.resourceKind && pageContext.resourceName
      ? [
          t('aiChat.suggestedPrompts.detail.summary', {
            resourceKind: pageContext.resourceKind,
            resourceName: pageContext.resourceName,
            namespace: pageContext.namespace || 'default',
          }),
          t('aiChat.suggestedPrompts.detail.anomaly', {
            resourceKind: pageContext.resourceKind,
            resourceName: pageContext.resourceName,
            namespace: pageContext.namespace || 'default',
          }),
          t('aiChat.suggestedPrompts.detail.nextSteps', {
            resourceKind: pageContext.resourceKind,
            resourceName: pageContext.resourceName,
            namespace: pageContext.namespace || 'default',
          }),
        ]
      : [
          t('aiChat.suggestedPrompts.overview.clusterHealth'),
          t('aiChat.suggestedPrompts.overview.errorPods'),
          t('aiChat.suggestedPrompts.overview.namespaceSummary'),
        ]

  return (
    <div
      className={`my-auto flex w-full flex-col items-center justify-center text-center ${
        compact ? 'px-4 py-8' : 'mx-auto max-w-4xl px-6 py-12'
      }`}
    >
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border bg-muted/50">
        <Sparkles className="h-5 w-5 text-primary" />
      </div>
      <h2 className="text-base font-semibold text-foreground">Kite AI</h2>
      <div className="mt-5 grid w-full grid-cols-1 gap-2 sm:grid-cols-3">
        {suggestions.map((prompt) => (
          <ThreadPrimitive.Suggestion key={prompt} prompt={prompt} send asChild>
            <button
              type="button"
              className="flex flex-col justify-between rounded-lg border bg-card p-3 text-left text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:bg-muted/40 hover:text-foreground"
            >
              <span>{prompt}</span>
            </button>
          </ThreadPrimitive.Suggestion>
        ))}
      </div>
    </div>
  )
}

const FullUserMessage = createUserMessage(false)
const CompactUserMessage = createUserMessage(true)
const FullEditComposer = createEditComposer(false)
const CompactEditComposer = createEditComposer(true)
const FullAssistantMessage = createAssistantMessage(false)
const CompactAssistantMessage = createAssistantMessage(true)

export function WorkspaceThread({ compact = false }: { compact?: boolean }) {
  return (
    <ThreadPrimitive.Root className="relative flex min-h-0 flex-1 flex-col bg-background">
      <ThreadPrimitive.Viewport className="flex flex-1 flex-col overflow-y-auto py-2">
        <ThreadPrimitive.Empty>
          <EmptyState compact={compact} />
        </ThreadPrimitive.Empty>
        <ThreadPrimitive.Messages
          components={{
            UserMessage: compact ? CompactUserMessage : FullUserMessage,
            EditComposer: compact ? CompactEditComposer : FullEditComposer,
            AssistantMessage: compact
              ? CompactAssistantMessage
              : FullAssistantMessage,
          }}
        />
      </ThreadPrimitive.Viewport>
      <div className="pointer-events-none relative flex justify-center">
        <ThreadPrimitive.ScrollToBottom asChild>
          <Button
            size="icon"
            variant="outline"
            className="pointer-events-auto absolute -top-10 h-8 w-8 rounded-full bg-background/90 shadow-sm backdrop-blur disabled:hidden"
          >
            <ArrowDown className="h-4 w-4" />
          </Button>
        </ThreadPrimitive.ScrollToBottom>
      </div>
      <WorkspaceComposer compact={compact} />
    </ThreadPrimitive.Root>
  )
}
