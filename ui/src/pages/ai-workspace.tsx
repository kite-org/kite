import { useAuth } from '@/contexts/auth-context'
import { Bot, PanelRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import {
  KiteAIRuntimeProvider,
  useAIWorkspace,
} from '@/components/ai-workspace/ai-runtime-provider'
import { WorkspaceInspector } from '@/components/ai-workspace/workspace-inspector'
import { WorkspaceSidebar } from '@/components/ai-workspace/workspace-sidebar'
import { WorkspaceThread } from '@/components/ai-workspace/workspace-thread'

function AIWorkspaceShell() {
  const { t } = useTranslation()
  const { inspectorOpen, setInspectorOpen, threads, currentThreadId } =
    useAIWorkspace()

  const currentThread = threads.find((th) => th.id === currentThreadId)

  return (
    <div className="flex h-[calc(100dvh-5.5rem)] min-h-[520px] flex-col overflow-hidden rounded-xl border bg-background shadow-xs">
      <div className="flex h-11 shrink-0 items-center justify-between border-b bg-muted/30 px-3">
        <div className="flex min-w-0 items-center text-sm font-semibold">
          <span className="truncate">
            {currentThread?.title || t('aiWorkspace.title', 'AI Workspace')}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="icon"
            variant={inspectorOpen ? 'secondary' : 'ghost'}
            className="h-7 w-7"
            onClick={() => setInspectorOpen(!inspectorOpen)}
            aria-label={t('aiWorkspace.inspectorTitle', 'Inspector')}
          >
            <PanelRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <WorkspaceSidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <WorkspaceThread />
        </div>
        {inspectorOpen && <WorkspaceInspector />}
      </div>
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
          {t('aiWorkspace.disabledTitle', 'AI Workspace is not enabled')}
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

  return (
    <KiteAIRuntimeProvider initialThreadId={threadId}>
      <AIWorkspaceShell />
    </KiteAIRuntimeProvider>
  )
}
