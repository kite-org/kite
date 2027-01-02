import { useState } from 'react'
import { useAIChatContext } from '@/contexts/ai-chat-context'
import { useAuth } from '@/contexts/auth-context'
import { useTerminal } from '@/contexts/terminal-context'
import { Plus, Puzzle, Settings, Sparkles, TerminalSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'

import { cn } from '@/lib/utils'
import { useCluster } from '@/hooks/use-cluster'
import { useIsMobile } from '@/hooks/use-mobile'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { useAIWorkspace } from '@/components/ai-workspace/ai-runtime-provider'

import { CreateResourceDialog } from './create-resource-dialog'
import { DynamicBreadcrumb } from './dynamic-breadcrumb'
import { LanguageToggle } from './language-toggle'
import { ModeToggle } from './mode-toggle'
import { Search } from './search'
import { UserMenu } from './user-menu'

export function SiteHeader() {
  const { t } = useTranslation()
  const isMobile = useIsMobile()
  const navigate = useNavigate()
  const { user, capabilities } = useAuth()
  const { clusters, currentCluster } = useCluster()
  const { toggleTerminal, isOpen } = useTerminal()
  const {
    isAvailable: isAIChatAvailable,
    isOpen: isAIChatOpen,
    toggleChat: toggleAIChat,
  } = useAIChatContext()
  const { threadAttention } = useAIWorkspace()
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const isAdmin = user?.isAdmin() ?? false
  const isImpersonating =
    clusters.find((cluster) => cluster.name === currentCluster)?.impersonate ??
    false
  const kubectlEnabled = capabilities.kubectlEnabled && !isImpersonating
  const hasApprovalAttention = Array.from(threadAttention.values()).includes(
    'approval'
  )

  return (
    <>
      <header className="@container/header z-30 flex h-(--header-height) shrink-0 items-center gap-2 border-b bg-background transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-(--header-height)">
        <div className="flex w-full min-w-0 items-center gap-1 px-4 lg:gap-2 lg:px-5">
          <SidebarTrigger className="-ml-1 shrink-0" />
          <DynamicBreadcrumb />
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Search className="mr-1" />
            {isAIChatAvailable && (
              <Button
                variant="ghost"
                onClick={toggleAIChat}
                title={t('aiWorkspace.askAI', 'Ask AI')}
                aria-label={t('aiWorkspace.askAI', 'Ask AI')}
                aria-pressed={isAIChatOpen}
                aria-expanded={isAIChatOpen}
                className={cn(
                  'relative h-8 w-8 gap-1.5 px-0 text-sm font-medium @md/header:w-auto @md/header:px-2.5',
                  isAIChatOpen
                    ? 'bg-accent text-accent-foreground'
                    : 'text-foreground/85 hover:text-foreground'
                )}
              >
                <Sparkles className="size-4 shrink-0" />
                <span className="hidden @md/header:inline">
                  {t('aiWorkspace.askAI', 'Ask AI')}
                </span>
                {!isAIChatOpen && threadAttention.size > 0 ? (
                  <span
                    role="status"
                    aria-label={
                      hasApprovalAttention
                        ? t('aiWorkspace.approvalRequired')
                        : t('aiWorkspace.newReply')
                    }
                    className={cn(
                      'absolute top-1.5 right-1.5 size-1.5 rounded-full @md/header:static',
                      hasApprovalAttention ? 'bg-amber-500' : 'bg-primary'
                    )}
                  />
                ) : null}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setCreateDialogOpen(true)}
              title="Create new resource"
              aria-label="Create new resource"
            >
              <Plus className="size-4" />
            </Button>
            {isAdmin && kubectlEnabled && (
              <Button
                variant="ghost"
                size="icon"
                onClick={toggleTerminal}
                title="Kubectl Terminal"
                aria-label="Toggle Kubectl Terminal"
                aria-pressed={isOpen}
                className={
                  isOpen
                    ? 'bg-accent text-emerald-600 hover:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-400'
                    : undefined
                }
              >
                <TerminalSquare className="size-4" />
              </Button>
            )}
            {!isMobile && (
              <Separator
                orientation="vertical"
                className="mx-1 hidden data-[orientation=vertical]:h-4 @lg/header:block"
              />
            )}
            {!isMobile && isAdmin && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => navigate('/settings')}
                title="Settings"
                aria-label="Settings"
              >
                <Settings className="size-4" />
              </Button>
            )}
            {isAdmin && (
              <Button variant="ghost" size="icon" asChild>
                <Link
                  to="/plugins"
                  aria-label={t('plugins.title')}
                  title={t('plugins.title')}
                >
                  <Puzzle className="size-4" aria-hidden="true" />
                </Link>
              </Button>
            )}
            {!isMobile && (
              <div className="hidden items-center gap-1 @lg/header:flex">
                <LanguageToggle />
                <ModeToggle />
              </div>
            )}
            <UserMenu />
          </div>
        </div>
      </header>

      {createDialogOpen ? (
        <CreateResourceDialog
          open={createDialogOpen}
          onOpenChange={setCreateDialogOpen}
        />
      ) : null}
    </>
  )
}
