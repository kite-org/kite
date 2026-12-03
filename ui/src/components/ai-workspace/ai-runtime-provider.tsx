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
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { appendCurrentClusterHeader } from '@/lib/current-cluster'
import { withSubPath } from '@/lib/subpath'
import { useCluster } from '@/hooks/use-cluster'
import { readAIChatSSEStream } from '@/components/ai-chat/ai-chat-stream'

import type {
  AIEffort,
  AIMode,
  AIThreadSummary,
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

function buildClusterHeaders(extra?: Record<string, string>) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  }
  appendCurrentClusterHeader(headers)
  return headers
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
  isLoadingThreads: boolean
  inspectedTool: InspectorSelection | null
  setInspectedTool: (selection: InspectorSelection | null) => void
  inspectorOpen: boolean
  setInspectorOpen: (open: boolean) => void
  messages: readonly ThreadMessage[]
  respondToTool: (
    toolCallId: string,
    action: 'confirm' | 'deny' | 'submit',
    values?: Record<string, unknown>
  ) => Promise<void>
  refreshThreads: () => Promise<void>
  selectThread: (threadId: string) => Promise<void>
  createNewThread: () => void
  flushCurrentThread: () => Promise<string | null>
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

export function KiteAIRuntimeProvider({
  initialThreadId,
  children,
}: {
  initialThreadId?: string
  children: ReactNode
}) {
  const { i18n } = useTranslation()
  const { currentCluster } = useCluster()
  const { pageContext } = useAIChatContext()

  const [threads, setThreads] = useState<AIThreadSummary[]>([])
  const [currentThreadId, setCurrentThreadId] = useState<string | null>(
    initialThreadId || null
  )
  const [messages, setMessages] = useState<ThreadMessage[]>([])
  const [mode, setModeState] = useState<AIMode>('readwrite')
  const [models, setModels] = useState<string[]>([])
  const [defaultModel, setDefaultModel] = useState<string>('')
  const [selectedModel, setSelectedModelState] = useState<string>(() =>
    loadStoredModel()
  )
  const [effort, setEffortState] = useState<AIEffort>(() => loadStoredEffort())
  const [isRunning, setIsRunning] = useState(false)
  const [isLoadingThreads, setIsLoadingThreads] = useState(false)
  const [inspectedTool, setInspectedTool] = useState<InspectorSelection | null>(
    null
  )
  const [inspectorOpen, setInspectorOpen] = useState(false)

  const messagesRef = useRef<ThreadMessage[]>(messages)
  const currentThreadIdRef = useRef<string | null>(currentThreadId)
  const modeRef = useRef<AIMode>(mode)
  const selectedModelRef = useRef<string>(selectedModel)
  const effortRef = useRef<AIEffort>(effort)
  const abortControllerRef = useRef<AbortController | null>(null)
  const activeRunIdRef = useRef(0)
  const selectSeqRef = useRef(0)
  const listSeqRef = useRef(0)
  const deletedThreadIdsRef = useRef<Set<string>>(new Set())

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

  useEffect(() => {
    let cancelled = false
    const loadModels = async () => {
      try {
        const res = await fetch(withSubPath('/api/v1/ai/models'), {
          credentials: 'include',
          headers: buildClusterHeaders(),
        })
        if (!res.ok || cancelled) return
        const data = await res.json()
        if (cancelled) return
        const list = Array.isArray(data.models)
          ? data.models.filter(
              (m: unknown): m is string => typeof m === 'string'
            )
          : []
        const def =
          typeof data.defaultModel === 'string' ? data.defaultModel : ''
        setModels(list)
        setDefaultModel(def)
        if (
          selectedModelRef.current &&
          list.length > 0 &&
          !list.includes(selectedModelRef.current)
        ) {
          setSelectedModel('')
        }
      } catch {
        // ignore model fetch error
      }
    }
    void loadModels()
    return () => {
      cancelled = true
    }
  }, [currentCluster, setSelectedModel])

  const commitMessages = useCallback(
    (updater: (prev: ThreadMessage[]) => ThreadMessage[]) => {
      const next = updater(messagesRef.current)
      messagesRef.current = next
      setMessages(next)
      return next
    },
    []
  )

  const refreshThreads = useCallback(async () => {
    const seq = ++listSeqRef.current
    setIsLoadingThreads(true)
    try {
      const res = await fetch(withSubPath('/api/v1/ai/threads'), {
        credentials: 'include',
        headers: buildClusterHeaders(),
      })
      if (!res.ok || listSeqRef.current !== seq) return
      const data = await res.json()
      if (listSeqRef.current !== seq) return
      setThreads(Array.isArray(data.threads) ? data.threads : [])
    } finally {
      if (listSeqRef.current === seq) {
        setIsLoadingThreads(false)
      }
    }
  }, [])

  const persistThread = useCallback(
    async (
      threadId: string,
      nextMessages: ThreadMessage[],
      nextMode?: AIMode,
      explicitTitle?: string
    ): Promise<boolean> => {
      if (deletedThreadIdsRef.current.has(threadId)) return false
      const title = explicitTitle ?? deriveThreadTitle(nextMessages)
      const resolvedMode = nextMode ?? modeRef.current
      try {
        const res = await fetch(
          withSubPath(`/api/v1/ai/threads/${encodeURIComponent(threadId)}`),
          {
            method: 'PUT',
            credentials: 'include',
            headers: buildClusterHeaders(),
            body: JSON.stringify({
              title,
              mode: resolvedMode,
              messages: nextMessages,
            }),
          }
        )
        if (!res.ok) {
          toast.error('Failed to save AI conversation')
          return false
        }
        if (!deletedThreadIdsRef.current.has(threadId)) {
          const saved = (await res.json()) as AIThreadSummary
          setThreads((prev) => {
            const filtered = prev.filter((t) => t.id !== saved.id)
            return [saved, ...filtered]
          })
        }
        return true
      } catch {
        toast.error('Failed to save AI conversation')
        return false
      }
    },
    []
  )

  const stopActiveRun = useCallback(
    (persistSnapshot: boolean) => {
      const wasRunning = abortControllerRef.current !== null
      const prevThreadId = currentThreadIdRef.current
      const prevMessages = messagesRef.current
      activeRunIdRef.current += 1
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
      setIsRunning(false)

      if (
        persistSnapshot &&
        wasRunning &&
        prevThreadId &&
        prevMessages.length > 0 &&
        !deletedThreadIdsRef.current.has(prevThreadId)
      ) {
        const snapshot = prevMessages.map((msg) =>
          msg.role === 'assistant' && msg.status.type === 'running'
            ? {
                ...msg,
                status: {
                  type: 'incomplete' as const,
                  reason: 'cancelled' as const,
                },
              }
            : msg
        )
        void persistThread(prevThreadId, snapshot)
      }
    },
    [persistThread]
  )

  useEffect(() => {
    stopActiveRun(false)
    selectSeqRef.current += 1
    listSeqRef.current += 1
    setThreads([])
    setCurrentThreadId(initialThreadId || null)
    currentThreadIdRef.current = initialThreadId || null
    messagesRef.current = []
    setMessages([])
    setInspectedTool(null)
    void refreshThreads()
  }, [currentCluster, initialThreadId, refreshThreads, stopActiveRun])

  const selectThread = useCallback(
    async (threadId: string) => {
      stopActiveRun(true)
      const seq = ++selectSeqRef.current
      setCurrentThreadId(threadId)
      currentThreadIdRef.current = threadId
      messagesRef.current = []
      setMessages([])
      setInspectedTool(null)

      const res = await fetch(
        withSubPath(`/api/v1/ai/threads/${encodeURIComponent(threadId)}`),
        {
          credentials: 'include',
          headers: buildClusterHeaders(),
        }
      )
      if (!res.ok || selectSeqRef.current !== seq) return
      const data = await res.json()
      if (selectSeqRef.current !== seq) return
      const loaded = rehydrateMessages(data.messages)
      messagesRef.current = loaded
      setMessages(loaded)
      const nextMode: AIMode =
        data.mode === 'readonly' ? 'readonly' : 'readwrite'
      modeRef.current = nextMode
      setModeState(nextMode)
    },
    [stopActiveRun]
  )

  useEffect(() => {
    if (initialThreadId) {
      void selectThread(initialThreadId)
    }
  }, [initialThreadId, selectThread])

  const createNewThread = useCallback(() => {
    stopActiveRun(true)
    selectSeqRef.current += 1
    setCurrentThreadId(null)
    currentThreadIdRef.current = null
    messagesRef.current = []
    setMessages([])
    setInspectedTool(null)
  }, [stopActiveRun])

  const setMode = useCallback((nextMode: AIMode) => {
    modeRef.current = nextMode
    setModeState(nextMode)
    const threadId = currentThreadIdRef.current
    if (
      threadId &&
      messagesRef.current.length > 0 &&
      !deletedThreadIdsRef.current.has(threadId)
    ) {
      void fetch(
        withSubPath(`/api/v1/ai/threads/${encodeURIComponent(threadId)}`),
        {
          method: 'PUT',
          credentials: 'include',
          headers: buildClusterHeaders(),
          body: JSON.stringify({ mode: nextMode }),
        }
      ).then((res) => {
        if (!res.ok) {
          toast.error('Failed to update workspace mode')
        }
      })
    }
  }, [])

  const flushCurrentThread = useCallback(async (): Promise<string | null> => {
    const threadId = currentThreadIdRef.current
    if (!threadId || messagesRef.current.length === 0) return null
    const ok = await persistThread(threadId, messagesRef.current)
    return ok ? threadId : null
  }, [persistThread])

  const updateAssistantMessage = useCallback(
    (
      assistantId: string,
      updater: (
        parts: readonly ThreadAssistantMessagePart[]
      ) => readonly ThreadAssistantMessagePart[],
      status?: ThreadMessage['status']
    ) => {
      commitMessages((prev) =>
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
    [commitMessages]
  )

  const handleStreamEvent = useCallback(
    (assistantId: string, eventType: string, data: Record<string, unknown>) => {
      switch (eventType) {
        case 'message_delta': {
          const { block_type, content } = data as {
            block_type: 'text' | 'thinking'
            content: string
          }
          if (typeof content !== 'string' || !content) return
          const partType = block_type === 'thinking' ? 'reasoning' : 'text'
          updateAssistantMessage(assistantId, (parts) => {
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
          updateAssistantMessage(assistantId, (parts) => [...parts, nextPart])
          break
        }
        case 'tool_result': {
          const { tool_result } = data as {
            tool_result: {
              tool_call_id: string
              tool_name: string
              content: string
              is_error?: boolean
            }
          }
          updateAssistantMessage(assistantId, (parts) =>
            parts.map((part) => {
              if (
                part.type === 'tool-call' &&
                part.toolCallId === tool_result.tool_call_id
              ) {
                return {
                  ...part,
                  result: tool_result.content,
                  isError: Boolean(tool_result.is_error),
                  interrupt: undefined,
                }
              }
              return part
            })
          )
          setInspectedTool((prev) =>
            prev && prev.toolCallId === tool_result.tool_call_id
              ? {
                  ...prev,
                  result: tool_result.content,
                  isError: Boolean(tool_result.is_error),
                  interrupt: undefined,
                }
              : prev
          )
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
    (assistantId: string) => {
      commitMessages((prev) =>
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
    [commitMessages]
  )

  const runChatStream = useCallback(
    async (
      threadId: string,
      requestMessages: ThreadMessage[],
      assistantId: string
    ) => {
      const runId = ++activeRunIdRef.current
      const isRunActive = () =>
        activeRunIdRef.current === runId &&
        currentThreadIdRef.current === threadId &&
        !deletedThreadIdsRef.current.has(threadId)

      setIsRunning(true)

      const requestLanguage = (
        i18n.resolvedLanguage ||
        i18n.language ||
        'en'
      ).trim()
      const controller = new AbortController()
      abortControllerRef.current = controller

      try {
        const response = await fetch(withSubPath('/api/v1/ai/chat'), {
          method: 'POST',
          credentials: 'include',
          headers: buildClusterHeaders({ 'Accept-Language': requestLanguage }),
          body: JSON.stringify({
            messages: requestMessages,
            mode: modeRef.current,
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
          handleStreamEvent(assistantId, eventType, data)
        })
        if (isRunActive()) {
          finalizeAssistantStatus(assistantId)
        }
      } catch (error) {
        if (!isRunActive()) return
        if ((error as Error).name === 'AbortError') {
          updateAssistantMessage(assistantId, (parts) => parts, {
            type: 'incomplete',
            reason: 'cancelled',
          })
        } else {
          const msg = (error as Error).message || 'Request failed'
          updateAssistantMessage(
            assistantId,
            (parts) => [...parts, { type: 'text', text: `Error: ${msg}` }],
            { type: 'incomplete', reason: 'error', error: msg }
          )
        }
      } finally {
        if (isRunActive()) {
          setIsRunning(false)
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null
          }
          await persistThread(threadId, messagesRef.current)
        }
      }
    },
    [
      finalizeAssistantStatus,
      handleStreamEvent,
      i18n.language,
      i18n.resolvedLanguage,
      pageContext,
      persistThread,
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
      if (!text || isRunning) return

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
      commitMessages((prev) => [...prev, userMsg, assistantMsg])
      await runChatStream(threadId, requestMessages, assistantId)
    },
    [buildUserTextFromAppend, commitMessages, isRunning, runChatStream]
  )

  const onEdit = useCallback(
    async (appendMessage: AppendMessage) => {
      const text = buildUserTextFromAppend(appendMessage)
      if (!text || isRunning) return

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
      commitMessages(() => [...requestMessages, assistantMsg])
      await runChatStream(threadId, requestMessages, assistantId)
    },
    [buildUserTextFromAppend, commitMessages, isRunning, runChatStream]
  )

  const onReload = useCallback(
    async (parentId: string | null) => {
      if (isRunning) return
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

      commitMessages(() => [...requestMessages, assistantMsg])
      await runChatStream(threadId, requestMessages, assistantId)
    },
    [commitMessages, isRunning, runChatStream]
  )

  const respondToTool = useCallback(
    async (
      toolCallId: string,
      action: 'confirm' | 'deny' | 'submit',
      values?: Record<string, unknown>
    ) => {
      if (isRunning) return
      if (action === 'confirm' && modeRef.current === 'readonly') {
        toast.error(
          'Switch to Operate mode before confirming cluster mutations'
        )
        return
      }
      let targetAssistantId: string | null = null
      let sessionId = ''

      for (const msg of messagesRef.current) {
        if (msg.role !== 'assistant') continue
        for (const part of msg.content) {
          if (part.type === 'tool-call' && part.toolCallId === toolCallId) {
            const payload = part.interrupt?.payload as
              K8sInterruptPayload | undefined
            if (payload?.sessionId) {
              targetAssistantId = msg.id
              sessionId = payload.sessionId
            }
          }
        }
      }

      if (!targetAssistantId || !sessionId) return

      const threadId = currentThreadIdRef.current
      const runId = ++activeRunIdRef.current
      const isRunActive = () =>
        activeRunIdRef.current === runId &&
        currentThreadIdRef.current === threadId &&
        (!threadId || !deletedThreadIdsRef.current.has(threadId))

      updateAssistantMessage(
        targetAssistantId,
        (parts) =>
          parts.map((part) =>
            part.type === 'tool-call' && part.toolCallId === toolCallId
              ? { ...part, interrupt: undefined }
              : part
          ),
        { type: 'running' }
      )
      setIsRunning(true)

      const controller = new AbortController()
      abortControllerRef.current = controller

      try {
        const response = await fetch(withSubPath('/api/v1/ai/continue'), {
          method: 'POST',
          credentials: 'include',
          headers: buildClusterHeaders(),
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
          handleStreamEvent(targetAssistantId!, eventType, data)
        })
        if (isRunActive()) {
          finalizeAssistantStatus(targetAssistantId)
        }
      } catch (error) {
        if (!isRunActive()) return
        if ((error as Error).name !== 'AbortError') {
          const msg = (error as Error).message || 'Continue failed'
          updateAssistantMessage(
            targetAssistantId,
            (parts) => [...parts, { type: 'text', text: `\n\nError: ${msg}` }],
            { type: 'incomplete', reason: 'error', error: msg }
          )
        } else {
          updateAssistantMessage(targetAssistantId, (parts) => parts, {
            type: 'incomplete',
            reason: 'cancelled',
          })
        }
      } finally {
        if (isRunActive()) {
          setIsRunning(false)
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null
          }
          if (threadId) {
            await persistThread(threadId, messagesRef.current)
          }
        }
      }
    },
    [
      finalizeAssistantStatus,
      handleStreamEvent,
      isRunning,
      persistThread,
      updateAssistantMessage,
    ]
  )

  const onAddToolResult = useCallback(
    async (options: AddToolResultOptions) => {
      const payload = options.result as
        | {
            action?: 'confirm' | 'deny' | 'submit'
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
    abortControllerRef.current?.abort()
  }, [])

  const threadListData = useMemo<ExternalStoreThreadData<'regular'>[]>(
    () =>
      threads.map((t) => ({
        status: 'regular' as const,
        id: t.id,
        title: t.title || 'New Investigation',
      })),
    [threads]
  )

  const onRenameThread = useCallback(
    async (threadId: string, newTitle: string) => {
      const res = await fetch(
        withSubPath(`/api/v1/ai/threads/${encodeURIComponent(threadId)}`),
        {
          method: 'PUT',
          credentials: 'include',
          headers: buildClusterHeaders(),
          body: JSON.stringify({ title: newTitle }),
        }
      )
      if (res.ok) {
        setThreads((prev) =>
          prev.map((t) => (t.id === threadId ? { ...t, title: newTitle } : t))
        )
      }
    },
    []
  )

  const onDeleteThread = useCallback(
    async (threadId: string) => {
      deletedThreadIdsRef.current.add(threadId)
      if (currentThreadIdRef.current === threadId) {
        stopActiveRun(false)
        selectSeqRef.current += 1
        setCurrentThreadId(null)
        currentThreadIdRef.current = null
        messagesRef.current = []
        setMessages([])
        setInspectedTool(null)
      }
      setThreads((prev) => prev.filter((t) => t.id !== threadId))

      const res = await fetch(
        withSubPath(`/api/v1/ai/threads/${encodeURIComponent(threadId)}`),
        {
          method: 'DELETE',
          credentials: 'include',
          headers: buildClusterHeaders(),
        }
      )
      if (!res.ok) {
        deletedThreadIdsRef.current.delete(threadId)
        void refreshThreads()
      }
    },
    [refreshThreads, stopActiveRun]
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
      mode,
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
      isLoadingThreads,
      inspectedTool,
      setInspectedTool,
      inspectorOpen,
      setInspectorOpen,
      messages,
      respondToTool,
      refreshThreads,
      selectThread,
      createNewThread,
      flushCurrentThread,
    }),
    [
      createNewThread,
      currentThreadId,
      flushCurrentThread,
      inspectedTool,
      inspectorOpen,
      isLoadingThreads,
      isRunning,
      messages,
      mode,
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
