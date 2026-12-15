import { useState, type ReactNode } from 'react'
import type { Container } from 'kubernetes-types/core/v1'
import { Edit3 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { ContainerEditDialog } from '@/components/container-edit-dialog'

export function WorkloadSummaryCard({
  label,
  value,
  detail,
  mono,
}: {
  label: ReactNode
  value: ReactNode
  detail?: ReactNode
  mono?: boolean
}) {
  return (
    <Card className="gap-0 rounded-lg border-border/70 py-0 shadow-none">
      <CardContent className="px-4 py-3">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div
          className={cn(
            'mt-1 min-w-0 truncate text-lg font-semibold tracking-tight tabular-nums',
            mono && 'font-mono'
          )}
          title={typeof value === 'string' ? value : undefined}
        >
          {value}
        </div>
        {detail ? (
          <div
            className="mt-0.5 truncate text-xs text-muted-foreground tabular-nums"
            title={typeof detail === 'string' ? detail : undefined}
          >
            {detail}
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

export function WorkloadInfoRow({
  label,
  children,
  mono,
  className,
  truncate = true,
  labelWidthClass = 'grid-cols-[10rem_minmax(0,1fr)]',
}: {
  label: ReactNode
  children: ReactNode
  mono?: boolean
  className?: string
  truncate?: boolean
  labelWidthClass?: string
}) {
  return (
    <div
      className={cn(
        'grid min-w-0 items-baseline gap-3 text-sm',
        labelWidthClass,
        className
      )}
    >
      <span className="text-xs font-normal text-muted-foreground">{label}</span>
      <span
        className={cn(
          'min-w-0 font-medium text-foreground tabular-nums',
          mono && 'font-mono',
          truncate && 'truncate'
        )}
      >
        {children}
      </span>
    </div>
  )
}

const COLLAPSED_SELECTOR_COUNT = 2

export function SelectorBadges({ entries }: { entries: [string, string][] }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)

  if (entries.length === 0) {
    return <span className="text-muted-foreground">-</span>
  }

  const hiddenCount = entries.length - COLLAPSED_SELECTOR_COUNT
  const visibleEntries =
    expanded || hiddenCount <= 0
      ? entries
      : entries.slice(0, COLLAPSED_SELECTOR_COUNT)

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {visibleEntries.map(([key, value]) => (
        <Badge
          key={key}
          variant="outline"
          className="max-w-full justify-start font-mono font-normal"
          title={`${key}=${value}`}
        >
          <span className="truncate">
            {key}={value}
          </span>
        </Badge>
      ))}
      {hiddenCount > 0 ? (
        <button
          type="button"
          className="rounded-sm px-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded
            ? t('common.actions.showLess')
            : t('common.actions.showMoreCount', { count: hiddenCount })}
        </button>
      ) : null}
    </div>
  )
}

export function ContainerImagesList({
  containers,
  initContainers = [],
  onContainerUpdate,
}: {
  containers: Container[]
  initContainers?: Container[]
  onContainerUpdate?: (
    updatedContainer: Container,
    init: boolean
  ) => Promise<void> | void
}) {
  const { t } = useTranslation()
  const [editingTarget, setEditingTarget] = useState<{
    container: Container
    init: boolean
  } | null>(null)

  const items = [
    ...initContainers.map((container) => ({ container, init: true })),
    ...containers.map((container) => ({ container, init: false })),
  ]

  if (items.length === 0) {
    return <span className="text-muted-foreground">-</span>
  }

  return (
    <>
      <div className="grid min-w-0 gap-1">
        {items.map(({ container, init }, index) => {
          const image = container.image || '-'
          const imagePullPolicy = container.imagePullPolicy || '-'
          const rowKey = `${init ? 'init' : 'main'}-${container.name}-${index}`

          if (onContainerUpdate) {
            return (
              <button
                key={rowKey}
                type="button"
                className="group -mx-1.5 grid w-[calc(100%+0.75rem)] min-w-0 cursor-pointer grid-cols-[minmax(6rem,11rem)_minmax(0,1fr)_6.5rem_0.875rem] items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                title={t('common.actions.editImage')}
                aria-label={`${t('common.actions.editImage')}: ${container.name}`}
                onClick={() => setEditingTarget({ container, init })}
              >
                <Badge
                  variant="secondary"
                  className="w-full justify-start truncate font-mono font-normal"
                  title={container.name}
                >
                  {container.name}
                </Badge>
                <span
                  className="min-w-0 truncate font-mono text-muted-foreground transition-colors group-hover:text-foreground"
                  title={image}
                >
                  {image}
                </span>
                <span
                  className="max-w-full justify-self-end truncate rounded border border-border/70 px-1 text-xs text-muted-foreground"
                  title={`imagePullPolicy: ${imagePullPolicy}`}
                >
                  {imagePullPolicy}
                </span>
                <Edit3 className="size-3.5 shrink-0 text-muted-foreground/70 transition-colors group-hover:text-foreground" />
              </button>
            )
          }

          return (
            <div
              key={rowKey}
              className="grid min-w-0 grid-cols-[minmax(6rem,11rem)_minmax(0,1fr)_6.5rem] items-center gap-2 text-xs"
            >
              <Badge
                variant="secondary"
                className="w-full justify-start truncate font-mono font-normal"
                title={container.name}
              >
                {container.name}
              </Badge>
              <span
                className="min-w-0 truncate font-mono text-muted-foreground"
                title={image}
              >
                {image}
              </span>
              <span
                className="max-w-full justify-self-end truncate rounded border border-border/70 px-1 text-xs text-muted-foreground"
                title={`imagePullPolicy: ${imagePullPolicy}`}
              >
                {imagePullPolicy}
              </span>
            </div>
          )
        })}
      </div>

      {onContainerUpdate && editingTarget ? (
        <ContainerEditDialog
          open={!!editingTarget}
          onOpenChange={(open) => {
            if (!open) setEditingTarget(null)
          }}
          container={editingTarget.container}
          onSave={(updatedContainer) =>
            onContainerUpdate(updatedContainer, editingTarget.init)
          }
        />
      ) : null}
    </>
  )
}
