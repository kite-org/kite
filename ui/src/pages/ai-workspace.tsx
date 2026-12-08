import { useEffect, useState } from 'react'
import { useAuth } from '@/contexts/auth-context'
import { Bot } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { useAIWorkspace } from '@/components/ai-workspace/ai-runtime-provider'
import { WorkspaceInspector } from '@/components/ai-workspace/workspace-inspector'
import { WorkspaceSidebar } from '@/components/ai-workspace/workspace-sidebar'
import { WorkspaceThread } from '@/components/ai-workspace/workspace-thread'

function AIWorkspaceShell({ initialThreadId }: { initialThreadId?: string }) {
  const { inspectorOpen, registerView, currentThreadId, selectThread } =
    useAIWorkspace()
  const [sidebarOpen, setSidebarOpen] = useState(true)

  useEffect(() => registerView(), [registerView])

  useEffect(() => {
    if (initialThreadId && initialThreadId !== currentThreadId) {
      void selectThread(initialThreadId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialThreadId])

  return (
    <div className="relative flex h-[calc(100dvh-5rem)] min-h-[520px] overflow-hidden rounded-xl border bg-background shadow-xs">
      <WorkspaceSidebar open={sidebarOpen} onOpenChange={setSidebarOpen} />
      <div className="flex min-w-0 flex-1 flex-col">
        <WorkspaceThread />
      </div>
      {inspectorOpen && <WorkspaceInspector />}
    </div>
  )
}

export function AIWorkspacePage() {
  const { t } = useTranslation()
  const { capabilities } = useAuth()
  const [searchParams] = useSearchParams()
  const threadId = searchParams.get('threadId')?.trim() || undefined

  if (!capabilities.aiEnabled) {
    return (
      <div className="flex h-[calc(100dvh-8rem)] flex-col items-center justify-center gap-3 text-center">
        <Bot className="h-10 w-10 text-muted-foreground" />
        <h2 className="text-lg font-semibold">
          {t('aiWorkspace.disabledTitle', 'AI is not enabled')}
        </h2>
        <p className="max-w-md text-sm text-muted-foreground">
          {t(
            'aiWorkspace.disabledDescription',
            'Configure an OpenAI or Anthropic provider in Settings to start diagnosing your Kubernetes clusters with Kite AI.'
          )}
        </p>
        <Button asChild size="sm">
          <Link to="/settings?tab=ai">{t('nav.settings', 'Settings')}</Link>
        </Button>
      </div>
    )
  }

  return <AIWorkspaceShell initialThreadId={threadId} />
}
