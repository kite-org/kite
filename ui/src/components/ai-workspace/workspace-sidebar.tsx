import { createContext, useContext, useMemo, useState } from 'react'
import {
  ThreadListItemPrimitive,
  ThreadListPrimitive,
  useAuiState,
} from '@assistant-ui/react'
import {
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Trash2,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'
import { useIsMobile } from '@/hooks/use-mobile'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

import { useAIWorkspace } from './ai-runtime-provider'

type ThreadGroupKey = 'today' | 'yesterday' | 'previous7Days' | 'older'

const THREAD_GROUP_ORDER: ThreadGroupKey[] = [
  'today',
  'yesterday',
  'previous7Days',
  'older',
]

function getThreadGroup(updatedAt: string, now: Date): ThreadGroupKey {
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const time = new Date(updatedAt).getTime()
  const day = 24 * 60 * 60 * 1000
  if (Number.isNaN(time) || time >= startOfToday.getTime()) return 'today'
  if (time >= startOfToday.getTime() - day) return 'yesterday'
  if (time >= startOfToday.getTime() - 7 * day) return 'previous7Days'
  return 'older'
}

const CloseMobileDrawerContext = createContext<(() => void) | null>(null)

function ThreadItem() {
  const { t } = useTranslation()
  const { runningThreadIds, threadAttention } = useAIWorkspace()
  const closeMobileDrawer = useContext(CloseMobileDrawerContext)
  const threadId = useAuiState((s) => s.threadListItem.id)
  const isThreadRunning = Boolean(threadId && runningThreadIds.has(threadId))
  const attention = isThreadRunning ? undefined : threadAttention.get(threadId)

  return (
    <ThreadListItemPrimitive.Root className="group flex items-center rounded-md pr-1 text-sm transition-colors hover:bg-muted/70 data-[active]:bg-muted data-[active]:font-medium">
      <ThreadListItemPrimitive.Trigger
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1.5 pr-1 pl-2 text-left"
        onClick={() => closeMobileDrawer?.()}
      >
        {isThreadRunning ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
        ) : null}
        <span className={cn('truncate', attention && 'font-medium')}>
          <ThreadListItemPrimitive.Title fallback="New Investigation" />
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
              'ml-auto size-1.5 shrink-0 rounded-full',
              attention === 'approval' ? 'bg-amber-500' : 'bg-primary'
            )}
          />
        ) : null}
      </ThreadListItemPrimitive.Trigger>
      <ThreadListItemPrimitive.Delete asChild>
        <button
          type="button"
          className="shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
          aria-label="Delete thread"
        >
          <Trash2 className="size-3" />
        </button>
      </ThreadListItemPrimitive.Delete>
    </ThreadListItemPrimitive.Root>
  )
}

function IconButton({
  label,
  onClick,
  active,
  children,
}: {
  label: string
  onClick?: () => void
  active?: boolean
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          variant={active ? 'secondary' : 'ghost'}
          className="relative size-7 text-muted-foreground hover:text-foreground"
          onClick={onClick}
          aria-label={label}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function WorkspaceSidebar({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const isMobile = useIsMobile()
  const [mobileOpen, setMobileOpen] = useState(false)
  const { threads, isLoadingThreads, threadAttention } = useAIWorkspace()
  const showMobileDrawer = isMobile && mobileOpen
  const hasApprovalAttention = Array.from(threadAttention.values()).includes(
    'approval'
  )

  // Group by the runtime's own id list so ItemByIndex indexes always resolve.
  const threadIds = useAuiState((s) => s.threads.threadIds)
  const groups = useMemo(() => {
    const now = new Date()
    const updatedAtById = new Map(threads.map((th) => [th.id, th.updatedAt]))
    const byGroup = new Map<ThreadGroupKey, { id: string; index: number }[]>()
    threadIds.forEach((id, index) => {
      const key = getThreadGroup(updatedAtById.get(id) ?? '', now)
      byGroup.set(key, [...(byGroup.get(key) || []), { id, index }])
    })
    return THREAD_GROUP_ORDER.filter((key) => byGroup.has(key)).map((key) => ({
      key,
      items: byGroup.get(key)!,
    }))
  }, [threadIds, threads])

  const closeMobileDrawer = () => setMobileOpen(false)

  return (
    <CloseMobileDrawerContext.Provider
      value={showMobileDrawer ? closeMobileDrawer : null}
    >
      <aside
        className={cn(
          'h-full w-11 shrink-0 flex-col items-center gap-1 border-r bg-muted/20 py-2',
          showMobileDrawer ? 'hidden' : 'flex',
          open ? 'md:hidden' : 'md:flex'
        )}
      >
        <IconButton
          label={t('aiWorkspace.expandSidebar', 'Expand sidebar')}
          onClick={() => (isMobile ? setMobileOpen(true) : onOpenChange(true))}
        >
          <PanelLeftOpen className="size-4" />
          {threadAttention.size > 0 ? (
            <span
              className={cn(
                'absolute top-1 right-1 size-1.5 rounded-full',
                hasApprovalAttention ? 'bg-amber-500' : 'bg-primary'
              )}
            />
          ) : null}
        </IconButton>
        <Tooltip>
          <TooltipTrigger asChild>
            <ThreadListPrimitive.New asChild>
              <Button
                size="icon"
                variant="ghost"
                className="size-7 text-muted-foreground hover:text-foreground"
                aria-label={t('common.actions.newChat', 'New Chat')}
              >
                <Plus className="size-4" />
              </Button>
            </ThreadListPrimitive.New>
          </TooltipTrigger>
          <TooltipContent>
            {t('common.actions.newChat', 'New Chat')}
          </TooltipContent>
        </Tooltip>
      </aside>

      {showMobileDrawer ? (
        <div
          className="absolute inset-0 z-10 bg-background/60 md:hidden"
          onClick={closeMobileDrawer}
          aria-hidden="true"
        />
      ) : null}

      <aside
        className={cn(
          'h-full w-64 shrink-0 flex-col border-r',
          showMobileDrawer
            ? 'absolute inset-y-0 left-0 z-20 flex bg-background shadow-lg md:static md:z-auto md:bg-muted/20 md:shadow-none'
            : 'hidden bg-muted/20',
          open ? 'md:flex' : 'md:hidden'
        )}
      >
        <div className="flex items-center gap-1 px-2 py-2">
          <ThreadListPrimitive.New asChild>
            <Button
              size="sm"
              variant="outline"
              className="flex-1 justify-start gap-1.5 text-xs"
              onClick={showMobileDrawer ? closeMobileDrawer : undefined}
            >
              <Plus className="size-3.5" />
              {t('common.actions.newChat', 'New Chat')}
            </Button>
          </ThreadListPrimitive.New>
          <IconButton
            label={t('aiWorkspace.collapseSidebar', 'Collapse sidebar')}
            onClick={() =>
              isMobile ? setMobileOpen(false) : onOpenChange(false)
            }
          >
            <PanelLeftClose className="size-4" />
          </IconButton>
        </div>

        <ThreadListPrimitive.Root className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
          {isLoadingThreads && threads.length === 0 ? (
            <div className="px-2 py-6 text-center text-xs text-muted-foreground">
              {t('common.loading', 'Loading...')}
            </div>
          ) : threadIds.length === 0 ? (
            <div className="px-2 py-8 text-center text-xs text-muted-foreground">
              {t(
                'aiWorkspace.emptyThreads',
                'No investigations yet. Start a new thread to diagnose your cluster.'
              )}
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.key} className="flex flex-col gap-0.5">
                <div className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                  {t(`aiWorkspace.threadGroups.${group.key}`)}
                </div>
                {group.items.map(({ id, index }) => (
                  <ThreadListPrimitive.ItemByIndex
                    key={id}
                    index={index}
                    components={{ ThreadListItem: ThreadItem }}
                  />
                ))}
              </div>
            ))
          )}
        </ThreadListPrimitive.Root>
      </aside>
    </CloseMobileDrawerContext.Provider>
  )
}
