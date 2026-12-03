import { useAIChatContext } from '@/contexts/ai-chat-context'
import { Bot, ExternalLink, MessageSquarePlus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { withSubPath } from '@/lib/subpath'
import { useCluster } from '@/hooks/use-cluster'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  KiteAIRuntimeProvider,
  useAIWorkspace,
} from '@/components/ai-workspace/ai-runtime-provider'
import { WorkspaceThread } from '@/components/ai-workspace/workspace-thread'

function FloatingChatInner({
  standalone = false,
  showWindowContext = false,
  onClose,
}: {
  standalone?: boolean
  showWindowContext?: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { closeChat, pageContext } = useAIChatContext()
  const { currentCluster } = useCluster()
  const { currentThreadId, createNewThread, flushCurrentThread } =
    useAIWorkspace()

  const openWorkspace = async () => {
    const savedId = (await flushCurrentThread()) || currentThreadId
    const target = savedId
      ? `/workspace?threadId=${encodeURIComponent(savedId)}`
      : '/workspace'
    if (standalone) {
      window.open(withSubPath(target), 'kite-main')
      return
    }
    closeChat()
    navigate(target)
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center justify-between border-b bg-muted/50 px-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Bot className="h-4 w-4" />
          {t('aiWorkspace.title', 'AI Workspace')}
        </div>

        <div className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={createNewThread}
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {t('aiWorkspace.newThread', 'New')}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => void openWorkspace()}
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {t('aiWorkspace.openWorkspace', 'Open full AI Workspace')}
            </TooltipContent>
          </Tooltip>

          <Separator orientation="vertical" className="mx-0.5 h-4" />

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 hover:bg-destructive hover:text-destructive-foreground"
                onClick={onClose}
              >
                <X className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {t('common.actions.close', 'Close')}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {standalone && showWindowContext && (
        <p
          className="shrink-0 truncate border-b px-4 py-2 text-xs text-muted-foreground"
          title={t('aiChat.windowContextHint')}
        >
          {t('aiChat.windowContext', {
            context: [
              currentCluster,
              pageContext.namespace,
              [pageContext.resourceKind, pageContext.resourceName]
                .filter(Boolean)
                .join('/'),
            ]
              .filter(Boolean)
              .join(' · '),
          })}
        </p>
      )}

      <WorkspaceThread compact />
    </div>
  )
}

export function AIChatPanel({
  standalone = false,
  showWindowContext = false,
  onClose,
}: {
  standalone?: boolean
  showWindowContext?: boolean
  onClose: () => void
}) {
  return (
    <KiteAIRuntimeProvider>
      <FloatingChatInner
        standalone={standalone}
        showWindowContext={showWindowContext}
        onClose={onClose}
      />
    </KiteAIRuntimeProvider>
  )
}
