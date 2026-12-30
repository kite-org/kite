import {
  isValidElement,
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useAIChatContext } from '@/contexts/ai-chat-context'
import { useAuth } from '@/contexts/auth-context'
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
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  HeartPulse,
  LayoutGrid,
  ListChecks,
  Loader2,
  Paperclip,
  Pencil,
  RefreshCw,
  ScanSearch,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  TriangleAlert,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown, { type Components } from 'react-markdown'
import { Link } from 'react-router-dom'
import remarkGfm from 'remark-gfm'

import { apiClient } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { useCluster } from '@/hooks/use-cluster'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

import { useAIWorkspace } from './ai-runtime-provider'
import {
  ClusterOverviewToolUI,
  K8sToolGroup,
  PrometheusToolUI,
} from './k8s-tool-uis'
import { K8sToolCallCard } from './tool-call-card'
import type { AIEffort } from './types'
import { isXYChartCode, parseXYChart, XYChartBlock } from './xychart-block'

interface SearchResultItem {
  id: string
  name: string
  namespace?: string
  resourceType: string
}

function extractTextContent(node: ReactNode): string {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractTextContent).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractTextContent(node.props.children)
  }
  return ''
}

const markdownComponents: Components = {
  pre({ children, ...props }) {
    if (
      isValidElement<{ className?: string; children?: ReactNode }>(children)
    ) {
      const code = extractTextContent(children.props.children).trim()
      if (isXYChartCode(code, children.props.className)) {
        const parsed = parseXYChart(code)
        if (parsed) {
          return <XYChartBlock source={code} parsed={parsed} />
        }
      }
    }
    return <pre {...props}>{children}</pre>
  },
  table({ children, ...props }) {
    return (
      <div className="overflow-x-auto">
        <table {...props}>{children}</table>
      </div>
    )
  },
}

const MarkdownText: TextMessagePartComponent = memo(function MarkdownText({
  text,
}) {
  if (!text) return null
  return (
    <div className="ai-markdown min-w-0 text-md text-pretty">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={markdownComponents}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})

const ReasoningBlock: ReasoningMessagePartComponent = ({ text }) => {
  const [open, setOpen] = useState(false)
  if (!text) return null
  return (
    <div className="mb-2">
      <button
        type="button"
        className="flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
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
    const { capabilities } = useAuth()
    return (
      <MessagePrimitive.Root
        className={`group flex w-full flex-col items-end px-4 py-2 ${
          compact ? '' : 'mx-auto max-w-3xl'
        }`}
      >
        <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-md leading-relaxed text-primary-foreground whitespace-pre-wrap break-words">
          <MessagePrimitive.Parts />
        </div>
        {capabilities.aiEnabled && (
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
        )}
      </MessagePrimitive.Root>
    )
  }
}

function createEditComposer(compact: boolean) {
  return function EditComposer() {
    const { t } = useTranslation()
    const { capabilities } = useAuth()
    const aiEnabled = capabilities.aiEnabled
    return (
      <div
        className={`flex w-full px-4 py-2 ${compact ? '' : 'mx-auto max-w-3xl'}`}
      >
        <ComposerPrimitive.Root className="flex w-full flex-col rounded-xl border bg-muted/20 p-2.5">
          <ComposerPrimitive.Input
            disabled={!aiEnabled}
            className="min-h-[48px] w-full resize-none bg-transparent px-2 py-1 text-md focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          />
          <div className="mt-2 flex items-center justify-end gap-2">
            <ComposerPrimitive.Cancel asChild>
              <Button size="sm" variant="ghost" className="h-7 text-xs">
                {t('common.actions.cancel', 'Cancel')}
              </Button>
            </ComposerPrimitive.Cancel>
            <ComposerPrimitive.Send asChild>
              <Button size="sm" disabled={!aiEnabled} className="h-7 text-xs">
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
    const { capabilities } = useAuth()
    return (
      <MessagePrimitive.Root
        className={`group flex w-full flex-col px-4 py-3 ${
          compact ? '' : 'mx-auto max-w-3xl'
        }`}
      >
        <div className="min-w-0 w-full">
          <MessagePrimitive.Parts
            components={{
              Text: MarkdownText,
              Reasoning: ReasoningBlock,
              ToolGroup: K8sToolGroup,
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
            {capabilities.aiEnabled && (
              <ActionBarPrimitive.Reload asChild>
                <Button variant="ghost" size="icon" className="h-6 w-6">
                  <RefreshCw className="h-3 w-3" />
                </Button>
              </ActionBarPrimitive.Reload>
            )}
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
        const data = await apiClient.get<{ results?: SearchResultItem[] }>(
          `/search?q=${encodeURIComponent(trimmed || 'a')}&limit=12`
        )
        setResults(Array.isArray(data.results) ? data.results : [])
      } catch {
        setResults([])
      } finally {
        setLoading(false)
      }
    }, 180)
    return () => window.clearTimeout(timer)
  }, [open, query])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={t(
                'aiWorkspace.mentionResource',
                'Mention resource (@)'
              )}
            >
              <AtSign className="size-4" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>
          {t('aiWorkspace.mentionResource', 'Mention resource (@)')}
        </TooltipContent>
      </Tooltip>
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
                  <span className="ml-2 shrink-0 text-xs text-muted-foreground">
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
          className="inline-flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[state=open]:bg-muted"
          title={activeModel}
        >
          <span className="truncate">
            {activeModel || t('aiWorkspace.selectModel', 'Model')}
          </span>
          <ChevronDown className="size-3 shrink-0 opacity-60" />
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
                      <span className="rounded bg-muted px-1 text-xs text-muted-foreground">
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

function ModePicker() {
  const { t } = useTranslation()
  const { mode, allowAutoApprove, setMode } = useAIWorkspace()
  const [confirmAutoOpen, setConfirmAutoOpen] = useState(false)
  const options = [
    {
      value: 'readonly' as const,
      icon: ShieldCheck,
      label: t('aiWorkspace.modeReadonly', 'Read-only'),
      description: t(
        'aiWorkspace.readonlyTooltip',
        'Read-only diagnostics: mutations and pod exec are disabled'
      ),
    },
    {
      value: 'readwrite' as const,
      icon: Zap,
      label: t('aiWorkspace.modeOperate', 'Operate'),
      description: t(
        'aiWorkspace.readwriteTooltip',
        'Operate mode: mutations allowed with explicit YAML diff approval'
      ),
    },
    ...(allowAutoApprove
      ? [
          {
            value: 'auto' as const,
            icon: ShieldAlert,
            label: t('aiWorkspace.modeAuto', 'Auto-approve'),
            description: t(
              'aiWorkspace.autoTooltip',
              'Auto-approve for this session: runs mutations without confirmation (RBAC still enforced)'
            ),
          },
        ]
      : []),
  ]
  const current = options.find((opt) => opt.value === mode) ?? options[0]
  const CurrentIcon = current.icon

  return (
    <>
      <DropdownMenu modal={false}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              {/* Narrow composer: tinted icon pill; wide: plain icon + label. */}
              <button
                type="button"
                aria-label={current.label}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-0.5 rounded-full px-2 text-xs whitespace-nowrap transition-colors @lg/composer:gap-1 @lg/composer:rounded-md @lg/composer:px-1.5',
                  mode === 'auto'
                    ? 'bg-orange-500/15 text-orange-600 hover:bg-orange-500/20 dark:text-orange-400'
                    : mode === 'readonly'
                      ? 'bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400 @lg/composer:bg-transparent @lg/composer:text-muted-foreground @lg/composer:hover:bg-muted @lg/composer:hover:text-foreground @lg/composer:data-[state=open]:bg-muted'
                      : 'bg-amber-500/10 text-amber-600 hover:bg-amber-500/15 dark:text-amber-400 @lg/composer:bg-transparent @lg/composer:text-muted-foreground @lg/composer:hover:bg-muted @lg/composer:hover:text-foreground @lg/composer:data-[state=open]:bg-muted'
                )}
              >
                <CurrentIcon
                  className={
                    mode === 'auto'
                      ? 'size-3.5 text-orange-600 dark:text-orange-400'
                      : mode === 'readonly'
                        ? 'size-3.5 text-emerald-600 dark:text-emerald-400'
                        : 'size-3.5 text-amber-600 dark:text-amber-400'
                  }
                />
                <span className="hidden @lg/composer:inline">
                  {current.label}
                </span>
                <ChevronDown className="size-3 opacity-70" />
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{current.description}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="start" className="w-72">
          {options.map((opt) => {
            const Icon = opt.icon
            return (
              <DropdownMenuItem
                key={opt.value}
                onSelect={() => {
                  if (opt.value === 'auto' && mode !== 'auto') {
                    setConfirmAutoOpen(true)
                    return
                  }
                  setMode(opt.value)
                }}
                className="items-start gap-2"
              >
                <Icon className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{opt.label}</div>
                  <div className="text-xs text-muted-foreground">
                    {opt.description}
                  </div>
                </div>
                {mode === opt.value ? (
                  <Check className="mt-0.5 text-primary" />
                ) : null}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirmAutoOpen} onOpenChange={setConfirmAutoOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-orange-500" />
              {t(
                'aiWorkspace.autoConfirmDialog.title',
                'Enable Auto-approve for this session?'
              )}
            </DialogTitle>
            <DialogDescription>
              {t(
                'aiWorkspace.autoConfirmDialog.description',
                'In Auto-approve mode, Kite AI will execute mutations (including resource deletions, pod exec, and external MCP write tools) without asking for confirmation. Your Kubernetes RBAC permissions and audit logs remain enforced, and new threads will reset to Operate mode.'
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmAutoOpen(false)}
            >
              {t('common.actions.cancel', 'Cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setMode('auto')
                setConfirmAutoOpen(false)
              }}
            >
              {t(
                'aiWorkspace.autoConfirmDialog.confirm',
                'Enable Auto-approve'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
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
          className="hidden h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[state=open]:bg-muted @lg/composer:inline-flex"
          title={t('aiWorkspace.effort', 'Effort')}
        >
          <span>{currentLabel}</span>
          <ChevronDown className="size-3 shrink-0 opacity-60" />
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
      <span className="max-w-[160px] truncate font-mono text-xs">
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

interface ActiveMention {
  start: number
  end: number
  query: string
}

function findActiveMention(text: string, cursor: number): ActiveMention | null {
  if (cursor < 0 || cursor > text.length) return null
  const before = text.slice(0, cursor)
  const match = before.match(/(?:^|\s)@([^\s@]*)$/)
  if (!match) return null
  const query = match[1]
  const start = cursor - query.length - 1
  return { start, end: cursor, query }
}

function formatResourceMention(item: SearchResultItem): string {
  return item.namespace
    ? `@${item.resourceType}/${item.namespace}/${item.name}`
    : `@${item.resourceType}/${item.name}`
}

function WorkspaceComposer({ compact }: { compact: boolean }) {
  const { t } = useTranslation()
  const { user, capabilities } = useAuth()
  const { isRunning } = useAIWorkspace()
  const aiEnabled = capabilities.aiEnabled
  const isAdmin = user?.isAdmin() ?? false
  const aui = useAui()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const [mention, setMention] = useState<ActiveMention | null>(null)
  const [mentionResults, setMentionResults] = useState<SearchResultItem[]>([])
  const [mentionLoading, setMentionLoading] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const searchSeqRef = useRef(0)

  const syncMentionFromInput = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) {
      setMention(null)
      return
    }
    const cursor = el.selectionStart ?? el.value.length
    setMention(findActiveMention(el.value, cursor))
  }, [])

  useEffect(() => {
    if (!mention) {
      setMentionResults([])
      setMentionLoading(false)
      return
    }
    const seq = ++searchSeqRef.current
    const trimmed = mention.query.trim()
    const timer = window.setTimeout(async () => {
      setMentionLoading(true)
      try {
        const data = await apiClient.get<{ results?: SearchResultItem[] }>(
          `/search?q=${encodeURIComponent(trimmed || 'a')}&limit=10`
        )
        if (searchSeqRef.current !== seq) return
        setMentionResults(Array.isArray(data.results) ? data.results : [])
        setActiveIndex(0)
      } catch {
        if (searchSeqRef.current === seq) {
          setMentionResults([])
        }
      } finally {
        if (searchSeqRef.current === seq) {
          setMentionLoading(false)
        }
      }
    }, 150)
    return () => window.clearTimeout(timer)
  }, [mention])

  const handleSelectMention = useCallback(
    (item: SearchResultItem) => {
      if (!mention) return
      const refText = `${formatResourceMention(item)} `
      const current = aui.composer().getState().text
      const next =
        current.slice(0, mention.start) + refText + current.slice(mention.end)
      const nextCursor = mention.start + refText.length
      aui.composer().setText(next)
      setMention(null)
      window.requestAnimationFrame(() => {
        const el = inputRef.current
        if (el) {
          el.focus()
          el.setSelectionRange(nextCursor, nextCursor)
        }
      })
    },
    [aui, mention]
  )

  const handleInputKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (!mention || e.nativeEvent.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setMention(null)
        return
      }
      if (mentionResults.length === 0) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIndex((prev) => (prev + 1) % mentionResults.length)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIndex(
          (prev) => (prev - 1 + mentionResults.length) % mentionResults.length
        )
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        const target = mentionResults[activeIndex] ?? mentionResults[0]
        if (target) {
          handleSelectMention(target)
        }
      }
    },
    [activeIndex, handleSelectMention, mention, mentionResults]
  )

  const handleInsertMention = useCallback(
    (mentionText: string) => {
      const current = aui.composer().getState().text
      const next = current.trim()
        ? `${current} ${mentionText} `
        : `${mentionText} `
      aui.composer().setText(next)
      inputRef.current?.focus()
    },
    [aui]
  )

  return (
    <div
      className={`shrink-0 bg-background ${compact ? 'px-3 pb-3 pt-2' : 'px-4 pb-4 pt-2'}`}
    >
      {!aiEnabled && (
        <div
          className={`mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 text-sm ${
            compact ? '' : 'mx-auto max-w-3xl'
          }`}
        >
          <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
            <Sparkles className="mt-0.5 size-4 shrink-0 text-amber-600 sm:mt-0 dark:text-amber-400" />
            <div className="min-w-0 text-left">
              <span className="font-medium text-foreground">
                {t('aiWorkspace.disabledTitle', 'AI is not enabled')}
              </span>
              <span className="mx-1.5 text-muted-foreground">·</span>
              <span className="text-xs text-muted-foreground">
                {isAdmin
                  ? t(
                      'aiWorkspace.disabledDescription',
                      'Configure an OpenAI or Anthropic provider in Settings to start diagnosing your Kubernetes clusters with Kite AI.'
                    )
                  : t(
                      'aiWorkspace.disabledDescriptionNonAdmin',
                      'Ask an administrator to configure an AI provider in Settings to start diagnosing your Kubernetes clusters with Kite AI.'
                    )}
              </span>
            </div>
          </div>
          {isAdmin && (
            <Button asChild size="sm" className="h-7 shrink-0 gap-1.5 text-xs">
              <Link to="/settings?tab=ai">
                <Settings className="size-3.5" />
                {t('aiWorkspace.goToSettings', 'Go to Settings')}
              </Link>
            </Button>
          )}
        </div>
      )}
      <ComposerPrimitive.Root
        className={cn(
          '@container/composer relative flex w-full flex-col rounded-2xl border bg-background shadow-xs focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/15',
          !compact && 'mx-auto max-w-3xl',
          !aiEnabled && 'opacity-60'
        )}
      >
        {mention && (
          <div className="absolute right-0 bottom-full left-0 z-40 mb-1.5 max-w-sm overflow-hidden rounded-xl border bg-popover p-1.5 shadow-lg">
            <div className="max-h-56 overflow-y-auto">
              {mentionLoading && mentionResults.length === 0 ? (
                <div className="py-3 text-center text-xs text-muted-foreground">
                  {t('common.loading', 'Loading...')}
                </div>
              ) : mentionResults.length === 0 ? (
                <div className="py-3 text-center text-xs text-muted-foreground">
                  {t(
                    'aiWorkspace.noMatchingResources',
                    'No matching resources'
                  )}
                </div>
              ) : (
                mentionResults.map((item, idx) => (
                  <button
                    key={`${item.resourceType}-${item.namespace || ''}-${item.name}`}
                    type="button"
                    className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                      idx === activeIndex
                        ? 'bg-accent text-accent-foreground'
                        : 'hover:bg-muted'
                    }`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      handleSelectMention(item)
                    }}
                  >
                    <span className="truncate font-mono">{item.name}</span>
                    <span className="ml-2 shrink-0 text-xs text-muted-foreground">
                      {item.resourceType}
                      {item.namespace ? ` · ${item.namespace}` : ''}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-1.5 px-3.5 pt-2 empty:hidden">
          <ComposerPrimitive.Attachments
            components={{ Attachment: ComposerAttachmentItem }}
          />
        </div>
        <ComposerPrimitive.Input
          ref={inputRef}
          rows={compact ? 1 : 2}
          autoFocus={aiEnabled}
          disabled={!aiEnabled}
          onChange={(e) => syncMentionFromInput(e.currentTarget)}
          onClick={(e) => syncMentionFromInput(e.currentTarget)}
          onKeyUp={(e) => {
            if (
              e.key === 'ArrowLeft' ||
              e.key === 'ArrowRight' ||
              e.key === 'Home' ||
              e.key === 'End'
            ) {
              syncMentionFromInput(e.currentTarget)
            }
          }}
          onKeyDown={handleInputKeyDown}
          onBlur={() => setMention(null)}
          placeholder={t(
            'aiWorkspace.composerPlaceholder',
            'Ask anything... Type @ to mention a resource'
          )}
          className={`max-h-48 w-full resize-none bg-transparent px-4 pt-2.5 pb-1.5 text-md placeholder:text-muted-foreground/70 focus:outline-none disabled:cursor-not-allowed ${
            compact ? 'min-h-[40px]' : 'min-h-[52px]'
          }`}
        />

        <div className="flex items-center justify-between gap-2 px-3 pb-2">
          <div
            className={cn(
              'flex shrink-0 items-center gap-1',
              !aiEnabled && 'pointer-events-none'
            )}
          >
            <ResourceMentionPicker onInsert={handleInsertMention} />

            <Tooltip>
              <TooltipTrigger asChild>
                <ComposerPrimitive.AddAttachment asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label={t('aiWorkspace.attachFile', 'Attach file')}
                  >
                    <Paperclip className="size-3.5" />
                  </Button>
                </ComposerPrimitive.AddAttachment>
              </TooltipTrigger>
              <TooltipContent>
                {t('aiWorkspace.attachFile', 'Attach file')}
              </TooltipContent>
            </Tooltip>

            <ModePicker />
          </div>

          <div className="flex min-w-0 items-center gap-1">
            <div
              className={cn(
                'flex min-w-0 items-center gap-1',
                !aiEnabled && 'pointer-events-none'
              )}
            >
              <ModelPicker />
              <EffortPicker />
            </div>
            {isRunning ? (
              <ComposerPrimitive.Cancel asChild>
                <Button
                  size="icon"
                  className="ml-1 h-7 w-7 rounded-full bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                >
                  <Square className="size-2.5 fill-current" />
                </Button>
              </ComposerPrimitive.Cancel>
            ) : (
              <ComposerPrimitive.Send asChild>
                <Button
                  size="icon"
                  disabled={!aiEnabled}
                  className="ml-1 h-7 w-7 rounded-full"
                >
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
  const { capabilities } = useAuth()
  const { pageContext } = useAIChatContext()
  const { isLoadingThread } = useAIWorkspace()
  const { currentCluster } = useCluster()
  const aiEnabled = capabilities.aiEnabled

  if (isLoadingThread) {
    return (
      <div className="my-auto flex w-full items-center justify-center py-12 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    )
  }

  const resourceParams = {
    resourceKind: pageContext.resourceKind,
    resourceName: pageContext.resourceName,
    namespace: pageContext.namespace || 'default',
  }
  const suggestions: { key: string; icon: LucideIcon; prompt: string }[] =
    pageContext.resourceKind && pageContext.resourceName
      ? [
          {
            key: 'summary',
            icon: FileText,
            prompt: t('aiChat.suggestedPrompts.detail.summary', resourceParams),
          },
          {
            key: 'anomaly',
            icon: ScanSearch,
            prompt: t('aiChat.suggestedPrompts.detail.anomaly', resourceParams),
          },
          {
            key: 'nextSteps',
            icon: ListChecks,
            prompt: t(
              'aiChat.suggestedPrompts.detail.nextSteps',
              resourceParams
            ),
          },
        ]
      : [
          {
            key: 'clusterHealth',
            icon: HeartPulse,
            prompt: t('aiChat.suggestedPrompts.overview.clusterHealth'),
          },
          {
            key: 'errorPods',
            icon: TriangleAlert,
            prompt: t('aiChat.suggestedPrompts.overview.errorPods'),
          },
          {
            key: 'namespaceSummary',
            icon: LayoutGrid,
            prompt: t('aiChat.suggestedPrompts.overview.namespaceSummary'),
          },
        ]

  return (
    <div
      className={`my-auto flex w-full flex-col items-center justify-center text-center ${
        compact ? 'px-4 py-8' : 'mx-auto max-w-3xl px-6 py-12'
      }`}
    >
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border bg-muted/50">
        <Sparkles className="h-5 w-5 text-primary" />
      </div>
      <h2 className="text-base font-semibold text-foreground">Kite AI</h2>
      {currentCluster ? (
        <p className="mt-1 text-sm text-muted-foreground">
          {t('aiWorkspace.emptyContext', { cluster: currentCluster })}
        </p>
      ) : null}
      <div
        className={
          compact
            ? 'mt-6 flex w-full max-w-md flex-col gap-2'
            : 'mt-5 grid w-full grid-cols-1 gap-2 sm:grid-cols-3'
        }
      >
        {suggestions.map(({ key, icon: Icon, prompt }) => (
          <ThreadPrimitive.Suggestion key={key} prompt={prompt} send asChild>
            <button
              type="button"
              disabled={!aiEnabled}
              className={cn(
                compact
                  ? 'group flex items-start gap-3 rounded-xl border bg-card px-3.5 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40'
                  : 'group flex flex-col gap-1.5 rounded-lg border bg-card p-3 text-left transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:bg-muted/40 hover:shadow-sm',
                !aiEnabled &&
                  'cursor-not-allowed opacity-60 hover:translate-y-0 hover:border-border hover:bg-card hover:shadow-none'
              )}
            >
              {compact ? (
                <>
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-medium text-foreground">
                      {t(`aiChat.suggestedPrompts.titles.${key}`)}
                    </span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">
                      {prompt}
                    </span>
                  </span>
                </>
              ) : (
                <>
                  <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <Icon className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" />
                    {t(`aiChat.suggestedPrompts.titles.${key}`)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {prompt}
                  </span>
                </>
              )}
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
