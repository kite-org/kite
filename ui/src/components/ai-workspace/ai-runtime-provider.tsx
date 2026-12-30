import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useAIChatContext } from '@/contexts/ai-chat-context'
import { useAuth } from '@/contexts/auth-context'
import {
  AssistantRuntimeProvider,
  SimpleTextAttachmentAdapter,
  useExternalStoreRuntime,
  type AddToolResultOptions,
  type AppendMessage,
  type ExternalStoreThreadData,
  type ThreadAssistantMessagePart,
  type ThreadMessage,
  type ToolCallMessagePart,
} from '@assistant-ui/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { apiClient } from '@/lib/api-client'
import { useCluster } from '@/hooks/use-cluster'
import { readAIChatSSEStream } from '@/components/ai-chat/ai-chat-stream'

import type {
  AIEffort,
  AIMode,
  AIThreadSummary,
  DiagnosticSeverity,
  InspectorSelection,
  K8sInterruptPayload,
  K8sToolArtifact,
} from './types'

const MODEL_STORAGE_KEY = 'kite-ai-model'
const EFFORT_STORAGE_KEY = 'kite-ai-effort'

function loadStoredEffort(): AIEffort {
  try {
    const raw = localStorage.getItem(EFFORT_STORAGE_KEY)
    if (raw === 'low' || raw === 'medium' || raw === 'high') return raw
  } catch {
    // ignore storage errors
  }
  return ''
}

function loadStoredModel(): string {
  try {
    return (localStorage.getItem(MODEL_STORAGE_KEY) || '').trim()
  } catch {
    return ''
  }
}

function createId(prefix = 'msg') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

interface CachedThreadDetail {
  messages: ThreadMessage[]
  mode: AIMode
}

export type ThreadAttention = 'unread' | 'approval'

interface ActiveThreadRun {
  runId: number
  threadId: string
  clusterKey: string
  controller: AbortController
  messages: ThreadMessage[]
  mode: AIMode
}

function rehydrateMessages(raw: unknown): ThreadMessage[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (item): item is Record<string, unknown> =>
        !!item && typeof item === 'object'
    )
    .map((item) => {
      const createdAt = item.createdAt
        ? new Date(String(item.createdAt))
        : new Date()
      const role = item.role === 'assistant' ? 'assistant' : 'user'
      const content = Array.isArray(item.content) ? item.content : []
      if (role === 'assistant') {
        const rawMeta =
          item.metadata && typeof item.metadata === 'object'
            ? (item.metadata as Record<string, unknown>)
            : {}
        return {
          id: typeof item.id === 'string' ? item.id : createId('asst'),
          role: 'assistant' as const,
          createdAt,
          content: content as ThreadAssistantMessagePart[],
          status: (item.status as Extract<
            ThreadMessage,
            { role: 'assistant' }
          >['status']) || {
            type: 'complete' as const,
            reason: 'stop' as const,
          },
          metadata: {
            unstable_state: null,
            unstable_annotations: [],
            unstable_data: [],
            steps: [],
            custom: {},
            ...rawMeta,
          },
        }
      }
      return {
        id: typeof item.id === 'string' ? item.id : createId('user'),
        role: 'user' as const,
        createdAt,
        content: content as Extract<ThreadMessage, { role: 'user' }>['content'],
        attachments: [],
        metadata: { custom: {} },
      } as ThreadMessage
    })
}

// Display-only: hide inlined attachment blocks that leak into stored titles.
// eslint-disable-next-line react-refresh/only-export-components
export function formatThreadTitle(title: string): string {
  // Titles are truncated, so the last placeholder may be missing its "]".
  const fileName = title.match(/\[Attached file: ([^\]\n…]+)/)?.[1]?.trim()
  const text = title
    .replace(/\[Attached file:[^\]]*(\]|$)/g, ' ')
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text || fileName || 'New Investigation'
}

function deriveThreadTitle(messages: readonly ThreadMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user')
  if (!firstUser) return 'New Investigation'
  const textPart = firstUser.content.find((p) => p.type === 'text')
  const raw = textPart && 'text' in textPart ? textPart.text.trim() : ''
  if (!raw) return 'New Investigation'
  return raw.length > 56 ? `${raw.slice(0, 56)}…` : raw
}

interface AIWorkspaceContextValue {
  mode: AIMode
  allowAutoApprove: boolean
  setMode: (mode: AIMode) => void
  models: string[]
  defaultModel: string
  selectedModel: string
  setSelectedModel: (model: string) => void
  effort: AIEffort
  setEffort: (effort: AIEffort) => void
  threads: AIThreadSummary[]
  currentThreadId: string | null
  isRunning: boolean
  runningThreadIds: ReadonlySet<string>
  threadAttention: ReadonlyMap<string, ThreadAttention>
  isLoadingThreads: boolean
  isLoadingThread: boolean
  inspectedTool: InspectorSelection | null
  setInspectedTool: (selection: InspectorSelection | null) => void
  inspectorOpen: boolean
  setInspectorOpen: (open: boolean) => void
  messages: readonly ThreadMessage[]
  respondToTool: (
    toolCallId: string,
    action: 'confirm' | 'confirm_all' | 'deny' | 'submit',
    values?: Record<string, unknown>
  ) => Promise<void>
  refreshThreads: () => Promise<void>
  selectThread: (threadId: string) => Promise<void>
  createNewThread: () => void
  registerView: () => () => void
}

const AIWorkspaceContext = createContext<AIWorkspaceContextValue | undefined>(
  undefined
)

// eslint-disable-next-line react-refresh/only-export-components
export function useAIWorkspace() {
  const ctx = useContext(AIWorkspaceContext)
  if (!ctx) {
    throw new Error('useAIWorkspace must be used within KiteAIRuntimeProvider')
  }
  return ctx
}

export function KiteAIRuntimeProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation()
  const { currentCluster } = useCluster()
  const { pageContext } = useAIChatContext()
  const queryClient = useQueryClient()

  const { capabilities } = useAuth()
  const allowAutoApprove = capabilities.aiAutoApproveEnabled ?? true

  const clusterKey = currentCluster || ''
  const threadsQueryKey = useMemo(
    () => ['ai-threads', clusterKey] as const,
    [clusterKey]
  )

  const [activated, setActivated] = useState(false)
  const [currentThreadId, setCurrentThreadId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ThreadMessage[]>([])
  const [mode, setModeState] = useState<AIMode>('readwrite')
  const [selectedModel, setSelectedModelState] = useState<string>(() =>
    loadStoredModel()
  )
  const [effort, setEffortState] = useState<AIEffort>(() => loadStoredEffort())
  const [runningThreadIds, setRunningThreadIds] = useState<Set<string>>(
    () => new Set()
  )
  const [threadAttention, setThreadAttention] = useState<
    Map<string, ThreadAttention>
  >(() => new Map())
  const [titleBadge, setTitleBadge] = useState(false)
  const [isLoadingThread, setIsLoadingThread] = useState(false)
  const [inspectedTool, setInspectedTool] = useState<InspectorSelection | null>(
    null
  )
  const [inspectorOpen, setInspectorOpen] = useState(false)

  const messagesRef = useRef<ThreadMessage[]>(messages)
  const currentThreadIdRef = useRef<string | null>(currentThreadId)
  const modeRef = useRef<AIMode>(mode)
  const selectedModelRef = useRef<string>(selectedModel)
  const effortRef = useRef<AIEffort>(effort)
  const runsRef = useRef<Map<string, ActiveThreadRun>>(new Map())
  const activeRunIdRef = useRef(0)
  const selectSeqRef = useRef(0)
  const deletedThreadIdsRef = useRef<Set<string>>(new Set())
  const pendingSavesRef = useRef<Map<string, Promise<boolean>>>(new Map())
  const visibleViewsRef = useRef(0)
  const prevClusterKeyRef = useRef(clusterKey)

  const effectiveMode: AIMode =
    !allowAutoApprove && mode === 'auto' ? 'readwrite' : mode

  useEffect(() => {
    if (!allowAutoApprove && modeRef.current === 'auto') {
      modeRef.current = 'readwrite'
      setModeState('readwrite')
    }
  }, [allowAutoApprove])

  const isRunning = Boolean(
    currentThreadId && runningThreadIds.has(currentThreadId)
  )

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  useEffect(() => {
    currentThreadIdRef.current = currentThreadId
  }, [currentThreadId])

  useEffect(() => {
    modeRef.current = mode
  }, [mode])

  useEffect(() => {
    selectedModelRef.current = selectedModel
  }, [selectedModel])

  useEffect(() => {
    effortRef.current = effort
  }, [effort])

  const setSelectedModel = useCallback((nextModel: string) => {
    const trimmed = nextModel.trim()
    selectedModelRef.current = trimmed
    setSelectedModelState(trimmed)
    try {
      if (trimmed) {
        localStorage.setItem(MODEL_STORAGE_KEY, trimmed)
      } else {
        localStorage.removeItem(MODEL_STORAGE_KEY)
      }
    } catch {
      // ignore
    }
  }, [])

  const setEffort = useCallback((nextEffort: AIEffort) => {
    effortRef.current = nextEffort
    setEffortState(nextEffort)
    try {
      if (nextEffort) {
        localStorage.setItem(EFFORT_STORAGE_KEY, nextEffort)
      } else {
        localStorage.removeItem(EFFORT_STORAGE_KEY)
      }
    } catch {
      // ignore
    }
  }, [])

  const queriesEnabled = Boolean(capabilities.aiEnabled && activated)

  const modelsQuery = useQuery({
    queryKey: ['ai-models', clusterKey],
    queryFn: () =>
      apiClient.get<{ models?: unknown; defaultModel?: unknown }>('/ai/models'),
    enabled: queriesEnabled,
    staleTime: 2 * 60 * 1000,
    retry: false,
  })

  const models = useMemo(
    () =>
      Array.isArray(modelsQuery.data?.models)
        ? modelsQuery.data.models.filter(
            (m): m is string => typeof m === 'string'
          )
        : [],
    [modelsQuery.data]
  )
  const defaultModel =
    typeof modelsQuery.data?.defaultModel === 'string'
      ? modelsQuery.data.defaultModel
      : ''

  useEffect(() => {
    if (
      selectedModelRef.current &&
      models.length > 0 &&
      !models.includes(selectedModelRef.current)
    ) {
      setSelectedModel('')
    }
  }, [models, setSelectedModel])

  const threadsQuery = useQuery({
    queryKey: threadsQueryKey,
    queryFn: async () => {
      const data = await apiClient.get<{ threads?: AIThreadSummary[] }>(
        '/ai/threads'
      )
      return Array.isArray(data.threads) ? data.threads : []
    },
    enabled: queriesEnabled,
    staleTime: 30 * 1000,
  })

  const threads = useMemo(() => threadsQuery.data ?? [], [threadsQuery.data])
  const isLoadingThreads = threadsQuery.isLoading

  const syncRunningThreadIds = useCallback(() => {
    setRunningThreadIds(new Set(runsRef.current.keys()))
  }, [])

  const clearThreadAttention = useCallback((threadId: string) => {
    setThreadAttention((prev) => {
      if (!prev.has(threadId)) return prev
      const next = new Map(prev)
      next.delete(threadId)
      return next
    })
  }, [])

  // Flag finished runs the user is not looking at.
  const markThreadAttention = useCallback(
    (threadId: string, runMessages: ThreadMessage[]) => {
      if (
        currentThreadIdRef.current === threadId &&
        visibleViewsRef.current > 0 &&
        !document.hidden
      ) {
        return
      }
      const last = runMessages[runMessages.length - 1]
      const kind: ThreadAttention =
        last?.role === 'assistant' && last.status?.type === 'requires-action'
          ? 'approval'
          : 'unread'
      setThreadAttention((prev) => new Map(prev).set(threadId, kind))
      if (document.hidden) setTitleBadge(true)
    },
    []
  )

  const registerView = useCallback(() => {
    setActivated(true)
    visibleViewsRef.current += 1
    setTitleBadge(false)
    if (currentThreadIdRef.current) {
      clearThreadAttention(currentThreadIdRef.current)
    }
    return () => {
      visibleViewsRef.current = Math.max(0, visibleViewsRef.current - 1)
    }
  }, [clearThreadAttention])

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) return
      setTitleBadge(false)
      if (visibleViewsRef.current > 0 && currentThreadIdRef.current) {
        clearThreadAttention(currentThreadIdRef.current)
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [clearThreadAttention])

  useEffect(() => {
    if (!titleBadge) return
    const title = document.title
    document.title = `● ${title}`
    return () => {
      document.title = title
    }
  }, [titleBadge])

  const commitThreadMessages = useCallback(
    (
      threadId: string,
      updater: (prev: ThreadMessage[]) => ThreadMessage[]
    ): ThreadMessage[] => {
      const activeRun = runsRef.current.get(threadId)
      if (activeRun) {
        const next = updater(activeRun.messages)
        activeRun.messages = next
        if (currentThreadIdRef.current === threadId) {
          messagesRef.current = next
          setMessages(next)
        }
        return next
      }
      if (currentThreadIdRef.current === threadId) {
        const next = updater(messagesRef.current)
        messagesRef.current = next
        setMessages(next)
        return next
      }
      return []
    },
    []
  )

  const ensureOptimisticThread = useCallback(
    (
      threadId: string,
      initialMessages: ThreadMessage[],
      threadMode: AIMode
    ) => {
      const now = new Date().toISOString()
      const title = deriveThreadTitle(initialMessages)
      queryClient.setQueryData<AIThreadSummary[]>(
        threadsQueryKey,
        (prev = []) => {
          if (prev.some((item) => item.id === threadId)) return prev
          return [
            {
              id: threadId,
              clusterName: clusterKey,
              title,
              mode: threadMode,
              createdAt: now,
              updatedAt: now,
            },
            ...prev,
          ]
        }
      )
    },
    [clusterKey, queryClient, threadsQueryKey]
  )

  const refreshThreads = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: threadsQueryKey })
  }, [queryClient, threadsQueryKey])

  const persistThread = useCallback(
    async (
      threadId: string,
      nextMessages: ThreadMessage[],
      nextMode?: AIMode,
      explicitTitle?: string,
      targetClusterKey?: string,
      silent?: boolean
    ): Promise<boolean> => {
      if (deletedThreadIdsRef.current.has(threadId)) return false
      const title = explicitTitle ?? deriveThreadTitle(nextMessages)
      const resolvedMode = nextMode ?? modeRef.current
      const resolvedClusterKey = targetClusterKey ?? clusterKey
      const requestOptions = resolvedClusterKey
        ? {
            headers: {
              'x-cluster-name': encodeURIComponent(resolvedClusterKey),
            },
          }
        : undefined
      const prevSave = pendingSavesRef.current.get(threadId)
      const saveTask = (async () => {
        if (prevSave) await prevSave
        if (deletedThreadIdsRef.current.has(threadId)) return false
        try {
          const saved = await apiClient.put<AIThreadSummary>(
            `/ai/threads/${encodeURIComponent(threadId)}`,
            {
              title,
              mode: resolvedMode,
              messages: nextMessages,
            },
            requestOptions
          )
          if (!deletedThreadIdsRef.current.has(threadId)) {
            queryClient.setQueryData<CachedThreadDetail>(
              ['ai-thread', resolvedClusterKey, threadId],
              {
                messages: [...nextMessages],
                mode: resolvedMode,
              }
            )
            queryClient.setQueryData<AIThreadSummary[]>(
              ['ai-threads', resolvedClusterKey],
              (prev = []) => [saved, ...prev.filter((t) => t.id !== saved.id)]
            )
          }
          return true
        } catch {
          if (!silent) {
            toast.error('Failed to save AI conversation')
          }
          return false
        }
      })()
      pendingSavesRef.current.set(threadId, saveTask)
      try {
        return await saveTask
      } finally {
        if (pendingSavesRef.current.get(threadId) === saveTask) {
          pendingSavesRef.current.delete(threadId)
        }
      }
    },
    [clusterKey, queryClient]
  )

  const abortThreadRun = useCallback(
    (threadId: string) => {
      const run = runsRef.current.get(threadId)
      if (!run) return
      runsRef.current.delete(threadId)
      run.controller.abort()
      syncRunningThreadIds()
    },
    [syncRunningThreadIds]
  )

  const abortAllRuns = useCallback(() => {
    if (runsRef.current.size === 0) return
    const runs = Array.from(runsRef.current.values())
    runsRef.current.clear()
    for (const run of runs) {
      run.controller.abort()
      if (deletedThreadIdsRef.current.has(run.threadId)) continue
      const finalizedMessages: ThreadMessage[] = run.messages.map((msg) =>
        msg.role === 'assistant' && msg.status.type === 'running'
          ? {
              ...msg,
              status: { type: 'incomplete', reason: 'cancelled' },
            }
          : msg
      )
      void persistThread(
        run.threadId,
        finalizedMessages,
        run.mode,
        undefined,
        run.clusterKey,
        true
      )
    }
    syncRunningThreadIds()
  }, [persistThread, syncRunningThreadIds])

  const abortAllRunsRef = useRef(abortAllRuns)
  abortAllRunsRef.current = abortAllRuns

  useEffect(() => () => abortAllRunsRef.current(), [])

  useEffect(() => {
    if (prevClusterKeyRef.current === clusterKey) return
    prevClusterKeyRef.current = clusterKey
    abortAllRuns()
    selectSeqRef.current += 1
    setIsLoadingThread(false)
    setCurrentThreadId(null)
    currentThreadIdRef.current = null
    messagesRef.current = []
    setMessages([])
    setInspectedTool(null)
    setThreadAttention(new Map())
    setTitleBadge(false)
  }, [clusterKey, abortAllRuns])

  const selectThread = useCallback(
    async (threadId: string) => {
      const seq = ++selectSeqRef.current
      setCurrentThreadId(threadId)
      currentThreadIdRef.current = threadId
      setInspectedTool(null)
      clearThreadAttention(threadId)

      const activeRun = runsRef.current.get(threadId)
      if (activeRun && activeRun.clusterKey === clusterKey) {
        messagesRef.current = activeRun.messages
        setMessages(activeRun.messages)
        modeRef.current = activeRun.mode
        setModeState(activeRun.mode)
        setIsLoadingThread(false)
        return
      }

      const threadQueryKey = ['ai-thread', clusterKey, threadId] as const
      const cached =
        queryClient.getQueryData<CachedThreadDetail>(threadQueryKey)
      if (cached) {
        messagesRef.current = cached.messages
        setMessages(cached.messages)
        modeRef.current = cached.mode
        setModeState(cached.mode)
        setIsLoadingThread(false)
      } else {
        messagesRef.current = []
        setMessages([])
        setIsLoadingThread(true)
      }

      try {
        const detail = await queryClient.fetchQuery<CachedThreadDetail>({
          queryKey: threadQueryKey,
          queryFn: async () => {
            const data = await apiClient.get<{
              messages?: unknown
              mode?: string
            }>(`/ai/threads/${encodeURIComponent(threadId)}`)
            return {
              messages: rehydrateMessages(data.messages),
              mode:
                data.mode === 'readonly' || data.mode === 'auto'
                  ? data.mode
                  : 'readwrite',
            }
          },
          staleTime: 0,
        })
        if (selectSeqRef.current !== seq || runsRef.current.has(threadId)) {
          return
        }
        messagesRef.current = detail.messages
        setMessages(detail.messages)
        modeRef.current = detail.mode
        setModeState(detail.mode)
      } catch {
        // ignore fetch error when switching thread
      } finally {
        if (selectSeqRef.current === seq) {
          setIsLoadingThread(false)
        }
      }
    },
    [clearThreadAttention, clusterKey, queryClient]
  )

  const createNewThread = useCallback(() => {
    selectSeqRef.current += 1
    setIsLoadingThread(false)
    setCurrentThreadId(null)
    currentThreadIdRef.current = null
    messagesRef.current = []
    setMessages([])
    setInspectedTool(null)
    if (modeRef.current === 'auto') {
      modeRef.current = 'readwrite'
      setModeState('readwrite')
    }
  }, [])

  const setMode = useCallback(
    (nextMode: AIMode) => {
      const resolvedMode: AIMode =
        !allowAutoApprove && nextMode === 'auto' ? 'readwrite' : nextMode
      modeRef.current = resolvedMode
      setModeState(resolvedMode)
      const threadId = currentThreadIdRef.current
      if (threadId) {
        const activeRun = runsRef.current.get(threadId)
        if (activeRun) {
          activeRun.mode = resolvedMode
        }
      }
      if (
        threadId &&
        messagesRef.current.length > 0 &&
        !deletedThreadIdsRef.current.has(threadId)
      ) {
        queryClient.setQueryData<CachedThreadDetail>(
          ['ai-thread', clusterKey, threadId],
          (prev) => (prev ? { ...prev, mode: resolvedMode } : prev)
        )
        void apiClient
          .put(`/ai/threads/${encodeURIComponent(threadId)}`, {
            mode: resolvedMode,
          })
          .catch(() => {
            toast.error('Failed to update workspace mode')
          })
      }
    },
    [allowAutoApprove, clusterKey, queryClient]
  )

  const updateAssistantMessage = useCallback(
    (
      threadId: string,
      assistantId: string,
      updater: (
        parts: readonly ThreadAssistantMessagePart[]
      ) => readonly ThreadAssistantMessagePart[],
      status?: ThreadMessage['status']
    ) => {
      commitThreadMessages(threadId, (prev) =>
        prev.map((msg) => {
          if (msg.id !== assistantId || msg.role !== 'assistant') return msg
          return {
            ...msg,
            content: updater(msg.content),
            ...(status ? { status } : {}),
          }
        })
      )
    },
    [commitThreadMessages]
  )

  const handleStreamEvent = useCallback(
    (
      threadId: string,
      assistantId: string,
      eventType: string,
      data: Record<string, unknown>
    ) => {
      const isCurrentThread = currentThreadIdRef.current === threadId
      switch (eventType) {
        case 'message_delta': {
          const { block_type, content } = data as {
            block_type: 'text' | 'thinking'
            content: string
          }
          if (typeof content !== 'string' || !content) return
          const partType = block_type === 'thinking' ? 'reasoning' : 'text'
          updateAssistantMessage(threadId, assistantId, (parts) => {
            const last = parts[parts.length - 1]
            if (last && last.type === partType) {
              return [
                ...parts.slice(0, -1),
                { ...last, text: `${last.text}${content}` },
              ]
            }
            return [...parts, { type: partType, text: content }]
          })
          break
        }
        case 'tool_call': {
          const { tool_call } = data as {
            tool_call: {
              id: string
              name: string
              arguments?: Record<string, unknown>
            }
          }
          const args = tool_call.arguments || {}
          const nextPart: ToolCallMessagePart = {
            type: 'tool-call',
            toolCallId: tool_call.id,
            toolName: tool_call.name,
            args: args as ToolCallMessagePart['args'],
            argsText: JSON.stringify(args, null, 2),
          }
          updateAssistantMessage(threadId, assistantId, (parts) => [
            ...parts,
            nextPart,
          ])
          break
        }
        case 'tool_result': {
          const { tool_result } = data as {
            tool_result: {
              tool_call_id: string
              tool_name: string
              content: string
              is_error?: boolean
              summary?: string
              severity?: DiagnosticSeverity
              duration_ms?: number
            }
          }
          const mergeTraceArtifact = (
            existing: K8sToolArtifact | undefined
          ): K8sToolArtifact | undefined => {
            const hasMeta =
              Boolean(tool_result.summary) ||
              Boolean(tool_result.severity) ||
              typeof tool_result.duration_ms === 'number'
            if (!hasMeta) return existing
            return {
              kind: existing?.kind ?? 'k8s-trace',
              ...existing,
              ...(tool_result.summary ? { summary: tool_result.summary } : {}),
              ...(tool_result.severity
                ? { severity: tool_result.severity }
                : {}),
              ...(typeof tool_result.duration_ms === 'number'
                ? { durationMs: tool_result.duration_ms }
                : {}),
            }
          }
          updateAssistantMessage(threadId, assistantId, (parts) =>
            parts.map((part) => {
              if (
                part.type === 'tool-call' &&
                part.toolCallId === tool_result.tool_call_id
              ) {
                const nextArtifact = mergeTraceArtifact(
                  part.artifact as K8sToolArtifact | undefined
                )
                return {
                  ...part,
                  result: tool_result.content,
                  isError: Boolean(tool_result.is_error),
                  ...(nextArtifact ? { artifact: nextArtifact } : {}),
                  interrupt: undefined,
                }
              }
              return part
            })
          )
          if (isCurrentThread) {
            setInspectedTool((prev) =>
              prev && prev.toolCallId === tool_result.tool_call_id
                ? {
                    ...prev,
                    result: tool_result.content,
                    isError: Boolean(tool_result.is_error),
                    artifact: mergeTraceArtifact(prev.artifact),
                    interrupt: undefined,
                  }
                : prev
            )
          }
          break
        }
        case 'confirmation_required': {
          const { tool_call, session_id, artifact } = data as {
            session_id: string
            tool_call: {
              id: string
              name: string
              arguments?: Record<string, unknown>
            }
            artifact?: K8sToolArtifact
          }
          const payload: K8sInterruptPayload = {
            kind: 'confirmation',
            sessionId: session_id,
            artifact,
          }
          updateAssistantMessage(
            threadId,
            assistantId,
            (parts) =>
              parts.map((part) => {
                if (
                  part.type === 'tool-call' &&
                  part.toolCallId === tool_call.id
                ) {
                  return {
                    ...part,
                    artifact,
                    interrupt: { type: 'human' as const, payload },
                  }
                }
                return part
              }),
            { type: 'requires-action', reason: 'interrupt' }
          )
          if (isCurrentThread) {
            setInspectedTool({
              toolCallId: tool_call.id,
              toolName: tool_call.name,
              args: tool_call.arguments || {},
              artifact,
              interrupt: payload,
            })
            if (artifact?.kind === 'k8s-diff') {
              setInspectorOpen(true)
            }
          }
          break
        }
        case 'input_required': {
          const { tool_call, session_id, input } = data as {
            session_id: string
            tool_call: { id: string; name: string }
            input: {
              kind: 'choice' | 'form'
              name?: string
              title?: string
              description?: string
              submit_label?: string
              options?: Array<{
                label: string
                value: string
                description?: string
              }>
              fields?: Array<{
                name: string
                label: string
                type: 'text' | 'number' | 'textarea' | 'select' | 'switch'
                required?: boolean
                placeholder?: string
                description?: string
                default_value?: string
                options?: Array<{
                  label: string
                  value: string
                  description?: string
                }>
              }>
            }
          }
          const payload: K8sInterruptPayload = {
            kind: input.kind,
            sessionId: session_id,
            name: input.name,
            title: input.title || tool_call.name,
            description: input.description,
            submitLabel: input.submit_label,
            options: input.options,
            fields: input.fields?.map((f) => ({
              ...f,
              defaultValue: f.default_value,
            })),
          }
          updateAssistantMessage(
            threadId,
            assistantId,
            (parts) =>
              parts.map((part) => {
                if (
                  part.type === 'tool-call' &&
                  part.toolCallId === tool_call.id
                ) {
                  return {
                    ...part,
                    interrupt: { type: 'human' as const, payload },
                  }
                }
                return part
              }),
            { type: 'requires-action', reason: 'interrupt' }
          )
          break
        }
        case 'error': {
          const { message } = data as { message?: string }
          const errorText = message || 'Unknown AI error'
          updateAssistantMessage(
            threadId,
            assistantId,
            (parts) => [
              ...parts,
              { type: 'text', text: `\n\nError: ${errorText}` },
            ],
            { type: 'incomplete', reason: 'error', error: errorText }
          )
          break
        }
      }
    },
    [updateAssistantMessage]
  )

  const finalizeAssistantStatus = useCallback(
    (threadId: string, assistantId: string) => {
      commitThreadMessages(threadId, (prev) =>
        prev.map((msg) => {
          if (msg.id !== assistantId || msg.role !== 'assistant') return msg
          if (msg.status.type === 'running') {
            return {
              ...msg,
              status: { type: 'complete', reason: 'stop' },
            }
          }
          return msg
        })
      )
    },
    [commitThreadMessages]
  )

  const runChatStream = useCallback(
    async (
      threadId: string,
      requestMessages: ThreadMessage[],
      initialMessages: ThreadMessage[],
      assistantId: string
    ) => {
      const runId = ++activeRunIdRef.current
      const runMode = modeRef.current
      const controller = new AbortController()
      const run: ActiveThreadRun = {
        runId,
        threadId,
        clusterKey,
        controller,
        messages: initialMessages,
        mode: runMode,
      }
      runsRef.current.set(threadId, run)
      syncRunningThreadIds()
      ensureOptimisticThread(threadId, initialMessages, runMode)
      // Save the user turn up front so a reload mid-run keeps the thread.
      void persistThread(threadId, requestMessages, runMode)

      const isRunActive = () =>
        runsRef.current.get(threadId)?.runId === runId &&
        !deletedThreadIdsRef.current.has(threadId)

      const requestLanguage = (
        i18n.resolvedLanguage ||
        i18n.language ||
        'en'
      ).trim()

      try {
        const response = await apiClient.request('/ai/chat', {
          method: 'POST',
          headers: { 'Accept-Language': requestLanguage },
          body: JSON.stringify({
            messages: requestMessages,
            mode: runMode,
            model: selectedModelRef.current || undefined,
            effort: effortRef.current || undefined,
            language: requestLanguage,
            page_context: {
              page: pageContext.page,
              namespace: pageContext.namespace,
              resource_name: pageContext.resourceName,
              resource_kind: pageContext.resourceKind,
            },
          }),
          signal: controller.signal,
        })

        if (!response.ok) {
          const errData = await response.json().catch(() => ({}))
          throw new Error(errData.error || `HTTP ${response.status}`)
        }

        await readAIChatSSEStream(response, (eventType, data) => {
          if (!isRunActive()) return
          handleStreamEvent(threadId, assistantId, eventType, data)
        })
        if (isRunActive()) {
          finalizeAssistantStatus(threadId, assistantId)
        }
      } catch (error) {
        if (!isRunActive()) return
        if ((error as Error).name === 'AbortError') {
          updateAssistantMessage(threadId, assistantId, (parts) => parts, {
            type: 'incomplete',
            reason: 'cancelled',
          })
        } else {
          const msg = (error as Error).message || 'Request failed'
          updateAssistantMessage(
            threadId,
            assistantId,
            (parts) => [...parts, { type: 'text', text: `Error: ${msg}` }],
            { type: 'incomplete', reason: 'error', error: msg }
          )
        }
      } finally {
        if (runsRef.current.get(threadId)?.runId === runId) {
          runsRef.current.delete(threadId)
          syncRunningThreadIds()
          if (!deletedThreadIdsRef.current.has(threadId)) {
            markThreadAttention(threadId, run.messages)
            await persistThread(threadId, run.messages, run.mode)
          }
        }
      }
    },
    [
      clusterKey,
      ensureOptimisticThread,
      finalizeAssistantStatus,
      handleStreamEvent,
      markThreadAttention,
      i18n.language,
      i18n.resolvedLanguage,
      pageContext,
      persistThread,
      syncRunningThreadIds,
      updateAssistantMessage,
    ]
  )

  const buildUserTextFromAppend = useCallback(
    (appendMessage: AppendMessage): string => {
      const textParts = appendMessage.content
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
      const attachmentBlocks: string[] = []
      for (const att of appendMessage.attachments || []) {
        const attText = (att.content || [])
          .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
          .map((p) => p.text)
          .join('\n')
          .trim()
        if (attText) {
          attachmentBlocks.push(
            `[Attached file: ${att.name}]\n\`\`\`\n${attText.slice(0, 6000)}\n\`\`\``
          )
        } else if (att.name) {
          attachmentBlocks.push(`[Attached file: ${att.name}]`)
        }
      }
      return [...textParts, ...attachmentBlocks].join('\n\n').trim()
    },
    []
  )

  const onNew = useCallback(
    async (appendMessage: AppendMessage) => {
      const text = buildUserTextFromAppend(appendMessage)
      if (!capabilities.aiEnabled || !text || isRunning) return

      let threadId = currentThreadIdRef.current
      if (!threadId) {
        threadId = createId('thr')
        currentThreadIdRef.current = threadId
        setCurrentThreadId(threadId)
      }

      const userMsg: ThreadMessage = {
        id: createId('user'),
        role: 'user',
        createdAt: new Date(),
        content: [{ type: 'text', text }],
        attachments: [],
        metadata: { custom: {} },
      }
      const assistantId = createId('asst')
      const assistantMsg: ThreadMessage = {
        id: assistantId,
        role: 'assistant',
        createdAt: new Date(),
        content: [],
        status: { type: 'running' },
        metadata: {
          unstable_state: null,
          unstable_annotations: [],
          unstable_data: [],
          steps: [],
          custom: {},
        },
      }

      const requestMessages = [...messagesRef.current, userMsg]
      const nextMessages = [...requestMessages, assistantMsg]
      messagesRef.current = nextMessages
      setMessages(nextMessages)
      await runChatStream(threadId, requestMessages, nextMessages, assistantId)
    },
    [buildUserTextFromAppend, capabilities.aiEnabled, isRunning, runChatStream]
  )

  const onEdit = useCallback(
    async (appendMessage: AppendMessage) => {
      const text = buildUserTextFromAppend(appendMessage)
      if (!capabilities.aiEnabled || !text || isRunning) return

      let threadId = currentThreadIdRef.current
      if (!threadId) {
        threadId = createId('thr')
        currentThreadIdRef.current = threadId
        setCurrentThreadId(threadId)
      }

      const prev = messagesRef.current
      const parentIndex = appendMessage.parentId
        ? prev.findIndex((m) => m.id === appendMessage.parentId)
        : -1
      const baseHistory = parentIndex >= 0 ? prev.slice(0, parentIndex + 1) : []

      const userMsg: ThreadMessage = {
        id: createId('user'),
        role: 'user',
        createdAt: new Date(),
        content: [{ type: 'text', text }],
        attachments: [],
        metadata: { custom: {} },
      }
      const assistantId = createId('asst')
      const assistantMsg: ThreadMessage = {
        id: assistantId,
        role: 'assistant',
        createdAt: new Date(),
        content: [],
        status: { type: 'running' },
        metadata: {
          unstable_state: null,
          unstable_annotations: [],
          unstable_data: [],
          steps: [],
          custom: {},
        },
      }

      const requestMessages = [...baseHistory, userMsg]
      const nextMessages = [...requestMessages, assistantMsg]
      messagesRef.current = nextMessages
      setMessages(nextMessages)
      await runChatStream(threadId, requestMessages, nextMessages, assistantId)
    },
    [buildUserTextFromAppend, capabilities.aiEnabled, isRunning, runChatStream]
  )

  const onReload = useCallback(
    async (parentId: string | null) => {
      if (!capabilities.aiEnabled || isRunning) return
      const threadId = currentThreadIdRef.current
      if (!threadId) return

      const prev = messagesRef.current
      const parentIndex = parentId
        ? prev.findIndex((m) => m.id === parentId)
        : prev.length - 2
      if (parentIndex < 0) return

      const requestMessages = prev.slice(0, parentIndex + 1)
      const assistantId = createId('asst')
      const assistantMsg: ThreadMessage = {
        id: assistantId,
        role: 'assistant',
        createdAt: new Date(),
        content: [],
        status: { type: 'running' },
        metadata: {
          unstable_state: null,
          unstable_annotations: [],
          unstable_data: [],
          steps: [],
          custom: {},
        },
      }

      const nextMessages = [...requestMessages, assistantMsg]
      messagesRef.current = nextMessages
      setMessages(nextMessages)
      await runChatStream(threadId, requestMessages, nextMessages, assistantId)
    },
    [capabilities.aiEnabled, isRunning, runChatStream]
  )

  const respondToTool = useCallback(
    async (
      toolCallId: string,
      action: 'confirm' | 'confirm_all' | 'deny' | 'submit',
      values?: Record<string, unknown>
    ) => {
      if (!capabilities.aiEnabled || isRunning) return
      let targetAssistantId: string | null = null
      let sessionId = ''
      let targetToolName = ''

      for (const msg of messagesRef.current) {
        if (msg.role !== 'assistant') continue
        for (const part of msg.content) {
          if (part.type === 'tool-call' && part.toolCallId === toolCallId) {
            const payload = part.interrupt?.payload as
              K8sInterruptPayload | undefined
            if (payload?.sessionId) {
              targetAssistantId = msg.id
              sessionId = payload.sessionId
              targetToolName = part.toolName
            }
          }
        }
      }

      if (!targetAssistantId || !sessionId) return

      const isMCPTool = targetToolName.startsWith('mcp__')
      if (
        (action === 'confirm' || action === 'confirm_all') &&
        modeRef.current === 'readonly' &&
        !(action === 'confirm' && isMCPTool)
      ) {
        toast.error(
          'Switch to Operate mode before confirming cluster mutations'
        )
        return
      }

      if (action === 'confirm_all') {
        setMode('auto')
      }

      const threadId = currentThreadIdRef.current || createId('thr')
      if (!currentThreadIdRef.current) {
        currentThreadIdRef.current = threadId
        setCurrentThreadId(threadId)
      }

      const runId = ++activeRunIdRef.current
      const runMode = modeRef.current
      const initialMessages = messagesRef.current.map((msg) => {
        if (msg.id !== targetAssistantId || msg.role !== 'assistant') return msg
        return {
          ...msg,
          content: msg.content.map((part) =>
            part.type === 'tool-call' && part.toolCallId === toolCallId
              ? { ...part, interrupt: undefined }
              : part
          ),
          status: { type: 'running' as const },
        }
      })
      messagesRef.current = initialMessages
      setMessages(initialMessages)

      const controller = new AbortController()
      const run: ActiveThreadRun = {
        runId,
        threadId,
        clusterKey,
        controller,
        messages: initialMessages,
        mode: runMode,
      }
      runsRef.current.set(threadId, run)
      syncRunningThreadIds()

      const isRunActive = () =>
        runsRef.current.get(threadId)?.runId === runId &&
        !deletedThreadIdsRef.current.has(threadId)

      try {
        const response = await apiClient.request('/ai/continue', {
          method: 'POST',
          body: JSON.stringify({
            sessionId,
            action,
            model: selectedModelRef.current || undefined,
            effort: effortRef.current || undefined,
            ...(values ? { values } : {}),
          }),
          signal: controller.signal,
        })

        if (!response.ok) {
          const errData = await response.json().catch(() => ({}))
          throw new Error(errData.error || `HTTP ${response.status}`)
        }

        await readAIChatSSEStream(response, (eventType, data) => {
          if (!isRunActive()) return
          handleStreamEvent(threadId, targetAssistantId!, eventType, data)
        })
        if (isRunActive()) {
          finalizeAssistantStatus(threadId, targetAssistantId)
        }
      } catch (error) {
        if (!isRunActive()) return
        if ((error as Error).name !== 'AbortError') {
          const msg = (error as Error).message || 'Continue failed'
          updateAssistantMessage(
            threadId,
            targetAssistantId,
            (parts) => [...parts, { type: 'text', text: `\n\nError: ${msg}` }],
            { type: 'incomplete', reason: 'error', error: msg }
          )
        } else {
          updateAssistantMessage(
            threadId,
            targetAssistantId,
            (parts) => parts,
            {
              type: 'incomplete',
              reason: 'cancelled',
            }
          )
        }
      } finally {
        if (runsRef.current.get(threadId)?.runId === runId) {
          runsRef.current.delete(threadId)
          syncRunningThreadIds()
          if (!deletedThreadIdsRef.current.has(threadId)) {
            markThreadAttention(threadId, run.messages)
            await persistThread(threadId, run.messages, run.mode)
          }
        }
      }
    },
    [
      capabilities.aiEnabled,
      clusterKey,
      finalizeAssistantStatus,
      handleStreamEvent,
      isRunning,
      markThreadAttention,
      persistThread,
      setMode,
      syncRunningThreadIds,
      updateAssistantMessage,
    ]
  )

  const onAddToolResult = useCallback(
    async (options: AddToolResultOptions) => {
      const payload = options.result as
        | {
            action?: 'confirm' | 'confirm_all' | 'deny' | 'submit'
            values?: Record<string, unknown>
          }
        | undefined
      if (payload?.action) {
        await respondToTool(options.toolCallId, payload.action, payload.values)
      }
    },
    [respondToTool]
  )

  const onCancel = useCallback(async () => {
    const threadId = currentThreadIdRef.current
    if (!threadId) return
    runsRef.current.get(threadId)?.controller.abort()
  }, [])

  const threadListData = useMemo<ExternalStoreThreadData<'regular'>[]>(
    () =>
      threads.map((t) => ({
        status: 'regular' as const,
        id: t.id,
        title: formatThreadTitle(t.title || ''),
      })),
    [threads]
  )

  const onRenameThread = useCallback(
    async (threadId: string, newTitle: string) => {
      try {
        await apiClient.put(`/ai/threads/${encodeURIComponent(threadId)}`, {
          title: newTitle,
        })
        queryClient.setQueryData<AIThreadSummary[]>(
          threadsQueryKey,
          (prev = []) =>
            prev.map((t) => (t.id === threadId ? { ...t, title: newTitle } : t))
        )
      } catch {
        toast.error('Failed to rename AI conversation')
      }
    },
    [queryClient, threadsQueryKey]
  )

  const onDeleteThread = useCallback(
    async (threadId: string) => {
      deletedThreadIdsRef.current.add(threadId)
      abortThreadRun(threadId)
      clearThreadAttention(threadId)
      queryClient.removeQueries({
        queryKey: ['ai-thread', clusterKey, threadId],
      })
      if (currentThreadIdRef.current === threadId) {
        selectSeqRef.current += 1
        setIsLoadingThread(false)
        setCurrentThreadId(null)
        currentThreadIdRef.current = null
        messagesRef.current = []
        setMessages([])
        setInspectedTool(null)
      }
      queryClient.setQueryData<AIThreadSummary[]>(
        threadsQueryKey,
        (prev = []) => prev.filter((t) => t.id !== threadId)
      )

      const requestOptions = clusterKey
        ? { headers: { 'x-cluster-name': encodeURIComponent(clusterKey) } }
        : undefined
      const pendingSave = pendingSavesRef.current.get(threadId)
      if (pendingSave) {
        await pendingSave
      }

      try {
        await apiClient.delete(
          `/ai/threads/${encodeURIComponent(threadId)}`,
          requestOptions
        )
      } catch {
        deletedThreadIdsRef.current.delete(threadId)
        void refreshThreads()
      }
    },
    [
      abortThreadRun,
      clearThreadAttention,
      clusterKey,
      queryClient,
      refreshThreads,
      threadsQueryKey,
    ]
  )

  const attachmentAdapter = useMemo(() => new SimpleTextAttachmentAdapter(), [])

  const runtime = useExternalStoreRuntime<ThreadMessage>({
    isRunning,
    messages,
    onNew,
    onEdit,
    onReload,
    onCancel,
    onAddToolResult,
    adapters: {
      attachments: attachmentAdapter,
      threadList: {
        threadId: currentThreadId ?? undefined,
        isLoading: isLoadingThreads,
        threads: threadListData,
        onSwitchToNewThread: createNewThread,
        onSwitchToThread: selectThread,
        onRename: onRenameThread,
        onDelete: onDeleteThread,
      },
    },
  })

  const workspaceValue = useMemo<AIWorkspaceContextValue>(
    () => ({
      mode: effectiveMode,
      allowAutoApprove,
      setMode,
      models,
      defaultModel,
      selectedModel,
      setSelectedModel,
      effort,
      setEffort,
      threads,
      currentThreadId,
      isRunning,
      runningThreadIds,
      threadAttention,
      isLoadingThreads,
      isLoadingThread,
      inspectedTool,
      setInspectedTool,
      inspectorOpen,
      setInspectorOpen,
      messages,
      respondToTool,
      refreshThreads,
      selectThread,
      createNewThread,
      registerView,
    }),
    [
      createNewThread,
      currentThreadId,
      registerView,
      inspectedTool,
      inspectorOpen,
      isLoadingThreads,
      isLoadingThread,
      isRunning,
      runningThreadIds,
      threadAttention,
      messages,
      effectiveMode,
      allowAutoApprove,
      models,
      defaultModel,
      selectedModel,
      setSelectedModel,
      effort,
      setEffort,
      refreshThreads,
      respondToTool,
      selectThread,
      setMode,
      threads,
    ]
  )

  return (
    <AIWorkspaceContext.Provider value={workspaceValue}>
      <AssistantRuntimeProvider runtime={runtime}>
        {children}
      </AssistantRuntimeProvider>
    </AIWorkspaceContext.Provider>
  )
}
