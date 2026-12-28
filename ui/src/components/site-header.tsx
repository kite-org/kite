import { useState, type ReactNode } from 'react'
import { useAuth } from '@/contexts/auth-context'
import { useTerminal } from '@/contexts/terminal-context'
import { Plus, Puzzle, Settings, TerminalSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'

import { cn } from '@/lib/utils'
import { useIsMobile } from '@/hooks/use-mobile'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'

import { CreateResourceDialog } from './create-resource-dialog'
import { DynamicBreadcrumb } from './dynamic-breadcrumb'
import { LanguageToggle } from './language-toggle'
import { ModeToggle } from './mode-toggle'
import { Search } from './search'
import { UserMenu } from './user-menu'

export function SiteHeader({
  className,
  extraActions,
  openKubectl,
  userMenu,
}: {
  className?: string
  extraActions?: ReactNode
  openKubectl?: () => void
  userMenu?: ReactNode
}) {
  const { t } = useTranslation()
  const isMobile = useIsMobile()
  const navigate = useNavigate()
  const { user, capabilities } = useAuth()
  const { toggleTerminal, isOpen } = useTerminal()
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const isAdmin = user?.isAdmin() ?? false
  const kubectlEnabled = capabilities.kubectlEnabled

  return (
    <>
      <header
        className={cn(
          'z-30 flex h-(--header-height) shrink-0 items-center gap-2 border-b bg-background transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-(--header-height)',
          className
        )}
      >
        <div className="flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-5">
          <SidebarTrigger className="-ml-1" />
          <DynamicBreadcrumb />
          <div
            data-desktop-controls
            className="ml-auto flex items-center gap-1"
          >
            <Search className="mr-1" />
            {extraActions}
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
                onClick={openKubectl ?? toggleTerminal}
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
              <>
                <Separator
                  orientation="vertical"
                  className="mx-1 data-[orientation=vertical]:h-4"
                />
                {isAdmin && (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => navigate('/settings')}
                    title="Settings"
                    aria-label="Settings"
                    className="hidden sm:flex"
                  >
                    <Settings className="size-4" />
                  </Button>
                )}
              </>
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
              <>
                <LanguageToggle />
                <ModeToggle />
              </>
            )}
            {userMenu ?? <UserMenu />}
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
