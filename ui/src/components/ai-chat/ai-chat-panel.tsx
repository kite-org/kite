import { useEffect, useMemo } from 'react'
import { useAIChatContext } from '@/contexts/ai-chat-context'
import { Check, ChevronDown, Loader2, Maximize2, Plus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  formatThreadTitle,
  useAIWorkspace,
} from '@/components/ai-workspace/ai-runtime-provider'
import { WorkspaceThread } from '@/components/ai-workspace/workspace-thread'

export function AIChatPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { closeChat } = useAIChatContext()
  const {
    threads,
    currentThreadId,
    runningThreadIds,
    threadAttention,
    isLoadingThreads,
    selectThread,
    createNewThread,
    registerView,
  } = useAIWorkspace()

  useEffect(() => registerView(), [registerView])

  const activeThreadTitle = useMemo(() => {
    if (!currentThreadId) return null
    const match = threads.find((thread) => thread.id === currentThreadId)
    return match ? formatThreadTitle(match.title || '') : null
  }, [currentThreadId, threads])

  const openWorkspace = () => {
    closeChat()
    navigate('/ai')
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-(--header-height) shrink-0 items-center justify-between gap-2 border-b bg-background px-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 min-w-0 max-w-[70%] justify-start gap-1.5 px-2 text-sm font-medium text-foreground"
              aria-label={t(
                'aiWorkspace.switchConversation',
                'Switch conversation'
              )}
            >
              <span className="truncate">
                {activeThreadTitle ||
                  t('aiWorkspace.newConversation', 'New conversation')}
              </span>
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="max-h-80 w-72 overflow-y-auto"
          >
            {isLoadingThreads && threads.length === 0 ? (
              <div className="px-2 py-4 text-center text-xs text-muted-foreground">
                {t('common.loading', 'Loading...')}
              </div>
            ) : threads.length === 0 ? (
              <div className="px-2 py-4 text-center text-xs text-muted-foreground">
                {t(
                  'aiWorkspace.emptyThreads',
                  'No investigations yet. Start a new thread to diagnose your cluster.'
                )}
              </div>
            ) : (
              threads.map((thread) => {
                const isActive = thread.id === currentThreadId
                const isRunning = runningThreadIds.has(thread.id)
                const attention = isRunning
                  ? undefined
                  : threadAttention.get(thread.id)
                return (
                  <DropdownMenuItem
                    key={thread.id}
                    onSelect={() => {
                      void selectThread(thread.id)
                    }}
                    className="flex items-center gap-2 py-1.5"
                  >
                    {isRunning ? (
                      <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
                    ) : isActive ? (
                      <Check className="size-3.5 shrink-0 text-primary" />
                    ) : (
                      <span className="size-3.5 shrink-0" />
                    )}
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate text-xs',
                        (isActive || attention) && 'font-medium'
                      )}
                    >
                      {formatThreadTitle(thread.title || '')}
                    </span>
                    {attention ? (
                      <span
                        role="status"
                        aria-label={
                          attention === 'approval'
                            ? t('aiWorkspace.approvalRequired')
                            : t('aiWorkspace.newReply')
                        }
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          attention === 'approval'
                            ? 'bg-amber-500'
                            : 'bg-primary'
                        )}
                      />
                    ) : null}
                  </DropdownMenuItem>
                )
              })
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:text-foreground"
                onClick={createNewThread}
                aria-label={t('aiWorkspace.newThread', 'New')}
              >
                <Plus className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {t('aiWorkspace.newThread', 'New')}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:text-foreground"
                onClick={openWorkspace}
                aria-label={t('aiWorkspace.openWorkspace', 'Open full view')}
              >
                <Maximize2 className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {t('aiWorkspace.openWorkspace', 'Open full view')}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:text-foreground"
                onClick={onClose}
                aria-label={t('common.actions.close', 'Close')}
              >
                <X className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {t('common.actions.close', 'Close')}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      <WorkspaceThread compact />
    </div>
  )
}
