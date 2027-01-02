import { useEffect, useState } from 'react'
import { useAuth } from '@/contexts/auth-context'
import { useSearchParams } from 'react-router-dom'

import { useAIWorkspace } from '@/components/ai-workspace/ai-runtime-provider'
import { WorkspaceInspector } from '@/components/ai-workspace/workspace-inspector'
import { WorkspaceSidebar } from '@/components/ai-workspace/workspace-sidebar'
import { WorkspaceThread } from '@/components/ai-workspace/workspace-thread'

function AIWorkspaceShell({ initialThreadId }: { initialThreadId?: string }) {
  const { capabilities } = useAuth()
  const { inspectorOpen, registerView, currentThreadId, selectThread } =
    useAIWorkspace()
  const [sidebarOpen, setSidebarOpen] = useState(true)

  useEffect(() => registerView(), [registerView])

  useEffect(() => {
    if (
      capabilities.aiEnabled &&
      initialThreadId &&
      initialThreadId !== currentThreadId
    ) {
      void selectThread(initialThreadId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capabilities.aiEnabled, initialThreadId])

  return (
    <div className="relative flex h-full min-h-[520px] overflow-hidden rounded-xl border bg-background shadow-xs">
      <WorkspaceSidebar open={sidebarOpen} onOpenChange={setSidebarOpen} />
      <div className="flex min-w-0 flex-1 flex-col">
        <WorkspaceThread />
      </div>
      {inspectorOpen && <WorkspaceInspector />}
    </div>
  )
}

export function AIWorkspacePage() {
  const [searchParams] = useSearchParams()
  const threadId = searchParams.get('threadId')?.trim() || undefined

  return <AIWorkspaceShell initialThreadId={threadId} />
}
