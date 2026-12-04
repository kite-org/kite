import {
  ThreadListItemPrimitive,
  ThreadListPrimitive,
  useAuiState,
} from '@assistant-ui/react'
import { Loader2, MessageSquare, Plus, Server, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useCluster } from '@/hooks/use-cluster'
import { Button } from '@/components/ui/button'

import { useAIWorkspace } from './ai-runtime-provider'

function ThreadItem() {
  const { runningThreadIds } = useAIWorkspace()
  const threadId = useAuiState((s) => s.threadListItem.id)
  const isThreadRunning = Boolean(threadId && runningThreadIds.has(threadId))

  return (
    <ThreadListItemPrimitive.Root className="group flex items-center rounded-md pr-1 text-sm transition-colors hover:bg-muted/70 data-[active]:bg-muted data-[active]:font-medium">
      <ThreadListItemPrimitive.Trigger className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-2 pr-1 pl-2 text-left">
        {isThreadRunning ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
        ) : (
          <MessageSquare className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="truncate text-xs">
          <ThreadListItemPrimitive.Title fallback="New Investigation" />
        </span>
      </ThreadListItemPrimitive.Trigger>
      <ThreadListItemPrimitive.Delete asChild>
        <button
          type="button"
          className="shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
          aria-label="Delete thread"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </ThreadListItemPrimitive.Delete>
    </ThreadListItemPrimitive.Root>
  )
}

export function WorkspaceSidebar() {
  const { t } = useTranslation()
  const { currentCluster } = useCluster()
  const { threads, isLoadingThreads } = useAIWorkspace()

  return (
    <aside className="hidden h-full w-64 shrink-0 flex-col border-r bg-muted/20 md:flex">
      <div className="flex items-center justify-between border-b px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Server className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{currentCluster || 'Cluster'}</span>
        </div>
        <ThreadListPrimitive.New asChild>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 px-2 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            {t('aiWorkspace.newThread', 'New')}
          </Button>
        </ThreadListPrimitive.New>
      </div>

      <ThreadListPrimitive.Root className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-2">
        {isLoadingThreads && threads.length === 0 ? (
          <div className="px-2 py-6 text-center text-xs text-muted-foreground">
            {t('common.loading', 'Loading...')}
          </div>
        ) : threads.length === 0 ? (
          <div className="px-2 py-8 text-center text-xs text-muted-foreground">
            {t(
              'aiWorkspace.emptyThreads',
              'No investigations yet. Start a new thread to diagnose your cluster.'
            )}
          </div>
        ) : (
          <ThreadListPrimitive.Items
            components={{ ThreadListItem: ThreadItem }}
          />
        )}
      </ThreadListPrimitive.Root>
    </aside>
  )
}
