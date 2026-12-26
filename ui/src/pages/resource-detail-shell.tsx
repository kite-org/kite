import {
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { PluginNamespaceContext } from '@/plugins/namespace-context'
import { usePluginResourceTabs } from '@/plugins/resource-extensions'
import { resolveResourcePath } from '@kite-dev/plugin-sdk/navigation'
import type {
  ResourceDetailShellProps as PluginResourceDetailShellProps,
  ResourceDetailShellContext,
} from '@kite-dev/plugin-sdk/ui'
import {
  IconAlertTriangle,
  IconClipboardText,
  IconCopy,
  IconDots,
  IconLoader,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { type ResourceType } from '@/types/api'
import { getResourceDetailPath } from '@/lib/resource-catalog'
import { cn, translateError } from '@/lib/utils'
import { usePageTitle } from '@/hooks/use-page-title'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ResponsiveTabs } from '@/components/ui/responsive-tabs'
import { CloneResourceDialog } from '@/components/clone-resource-dialog'
import { DescribeDialog } from '@/components/describe-dialog'
import { ErrorMessage } from '@/components/error-message'
import { ResourceDeleteConfirmationDialog } from '@/components/resource-delete-confirmation-dialog'

const OVERFLOW_TAB_VALUES = ['containers', 'volumes', 'related', 'history']

interface ResourceDetailShellProps<T> extends Omit<
  PluginResourceDetailShellProps<T>,
  'resource'
> {
  resourceType: ResourceType
  resourceExtensions?: boolean
  // Extra DropdownMenuItems placed in the "more actions" menu, keeping the header to three buttons.
  menuActions?: ReactNode
}

export function ResourceDetailShell<T>({
  resourceType,
  resourceLabel,
  name,
  namespace,
  data,
  isLoading,
  error,
  onRefresh,
  onDeleted,
  tabs,
  headerActions,
  titleIcon,
  loadingMessage,
  showDescribe = true,
  showDelete = true,
  showClone = true,
  resourceExtensions = true,
  menuActions,
}: ResourceDetailShellProps<T>) {
  const { t } = useTranslation()
  const [refreshKey, setRefreshKey] = useState(0)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false)
  const [isCloneDialogOpen, setIsCloneDialogOpen] = useState(false)
  const [isDescribeDialogOpen, setIsDescribeDialogOpen] = useState(false)
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const pluginNamespace = useContext(PluginNamespaceContext)
  const isIframe = searchParams.get('iframe') === 'true'

  usePageTitle(name ? `${name} (${resourceLabel})` : resourceLabel)

  const handleRefresh = useCallback(async () => {
    setRefreshKey((prev) => prev + 1)
    setIsRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setIsRefreshing(false)
    }
  }, [onRefresh])

  const pluginTabs = usePluginResourceTabs({
    resourceType: resourceExtensions ? resourceType : undefined,
    resource: data,
    onRefresh: handleRefresh,
  })
  const handleNamespaceChange = (value: string) => {
    const separator = resourceType.indexOf('.')
    navigate(
      separator === -1
        ? getResourceDetailPath(resourceType, name, value)
        : resolveResourcePath(
            {
              resource: resourceType.slice(0, separator),
              group: resourceType.slice(separator + 1),
            },
            { name, namespace: value }
          )
    )
  }

  const shellContext = useMemo<ResourceDetailShellContext<T>>(
    () => ({ resource: data as T, refreshKey, onRefresh: handleRefresh }),
    [data, handleRefresh, refreshKey]
  )
  const errorMessage =
    error instanceof Error
      ? translateError(error, t)
      : error
        ? t('common.messages.error')
        : null

  if (isLoading) {
    return (
      <div className="p-6">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-center gap-2">
              <IconLoader className="animate-spin" />
              <span>
                {loadingMessage ||
                  t('detail.status.loading', { resource: resourceLabel })}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (!data) {
    if (!error) {
      return (
        <div className="p-6">
          <Card>
            <CardContent className="pt-6">
              <div className="flex items-center justify-center gap-2 text-muted-foreground">
                {t('common.messages.resourceNotFound', {
                  resource: resourceLabel,
                })}
              </div>
            </CardContent>
          </Card>
        </div>
      )
    }

    return (
      <ErrorMessage
        resourceName={resourceLabel}
        error={error}
        refetch={handleRefresh}
      />
    )
  }

  return (
    <PluginNamespaceContext.Provider
      value={
        pluginNamespace ?? {
          namespace: namespace ?? '_all',
          setNamespace: handleNamespaceChange,
        }
      }
    >
      <div
        className={cn(
          'flex min-h-0 flex-col',
          isIframe ? 'h-dvh px-4 py-3 lg:px-5' : 'h-full'
        )}
      >
        <ResponsiveTabs
          className={cn('min-h-0 flex-1', namespace ? 'gap-2' : 'gap-4')}
          contentClassName="min-h-0 flex-1 overflow-y-auto"
          stickyHeader={
            <>
              {error ? (
                <Alert variant="destructive" className="mb-2">
                  <IconAlertTriangle className="size-4" />
                  <AlertTitle>
                    {t('resourceTable.errorLoading', {
                      resourceName: resourceLabel,
                    })}
                  </AlertTitle>
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                    <span>{errorMessage}</span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleRefresh}
                      disabled={isRefreshing}
                    >
                      <IconRefresh className="size-4" />
                      {t('resourceTable.tryAgain')}
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : null}
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  {titleIcon}
                  <div className="min-w-0">
                    <h1 className="truncate text-lg font-semibold tracking-tight">
                      {name}
                    </h1>
                    {namespace ? (
                      <p className="text-xs text-muted-foreground">
                        {t('common.fields.namespace')}: {namespace}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex w-full flex-wrap gap-2 md:w-auto md:justify-end">
                  <Button
                    disabled={isRefreshing}
                    variant="outline"
                    size="sm"
                    onClick={handleRefresh}
                  >
                    <IconRefresh className="w-4 h-4" />
                    {t('common.actions.refresh')}
                  </Button>
                  {showDescribe ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setIsDescribeDialogOpen(true)}
                    >
                      <IconClipboardText className="size-4" />
                      {t('common.actions.describe')}
                    </Button>
                  ) : null}
                  {headerActions}
                  {menuActions || showClone || showDelete ? (
                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="outline"
                          size="sm"
                          className="px-2"
                          aria-label={t('common.actions.moreActions')}
                          title={t('common.actions.moreActions')}
                        >
                          <IconDots className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-40">
                        {menuActions}
                        {showClone ? (
                          <DropdownMenuItem
                            onSelect={() => setIsCloneDialogOpen(true)}
                          >
                            <IconCopy />
                            {t('common.actions.clone')}
                          </DropdownMenuItem>
                        ) : null}
                        {showDelete ? (
                          <>
                            {menuActions || showClone ? (
                              <DropdownMenuSeparator />
                            ) : null}
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => setIsDeleteDialogOpen(true)}
                            >
                              <IconTrash />
                              {t('common.actions.delete')}
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
              </div>
            </>
          }
          stickyHeaderClassName={cn(
            'sticky z-40 bg-background px-4',
            isIframe
              ? 'top-0 -mx-4 lg:-mx-5 lg:px-5'
              : 'top-(--header-height) -mx-4 -mt-4 pt-2 lg:-mx-5 lg:px-5'
          )}
          tabs={[...tabs, ...pluginTabs].map((tab) => ({
            value: tab.value,
            label: tab.label,
            content:
              typeof tab.content === 'function'
                ? tab.content(shellContext)
                : tab.content,
          }))}
          customizationKey={`resource-detail:${resourceType}`}
          overflowTabValues={OVERFLOW_TAB_VALUES}
        />

        {showDescribe ? (
          <DescribeDialog
            open={isDescribeDialogOpen}
            onOpenChange={setIsDescribeDialogOpen}
            resourceType={resourceType}
            namespace={namespace}
            name={name}
          />
        ) : null}

        {showDelete && (
          <ResourceDeleteConfirmationDialog
            open={isDeleteDialogOpen}
            onOpenChange={setIsDeleteDialogOpen}
            resourceName={name}
            resourceType={resourceType}
            namespace={namespace}
            onDeleted={onDeleted}
          />
        )}

        {showClone ? (
          <CloneResourceDialog
            open={isCloneDialogOpen}
            onOpenChange={setIsCloneDialogOpen}
            resourceType={resourceType}
            resourceLabel={resourceLabel}
            sourceName={name}
            namespace={namespace}
            resource={data}
          />
        ) : null}
      </div>
    </PluginNamespaceContext.Provider>
  )
}
