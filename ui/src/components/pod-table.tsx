import { useEffect, useMemo, useState } from 'react'
import {
  createColumnHelper,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type PaginationState,
  type SortingState,
} from '@tanstack/react-table'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { PodWithMetrics } from '@/types/api'
import { getPodStatus } from '@/lib/k8s'
import { formatDate, getAge } from '@/lib/utils'

import { MetricCell } from './metrics-cell'
import { PodStatusIcon } from './pod-status-icon'
import { ResourceTableView } from './resource-table-view'
import { Badge } from './ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'

const columnHelper = createColumnHelper<PodWithMetrics>()

export function PodTable(props: {
  pods?: PodWithMetrics[]
  labelSelector?: string
  isLoading?: boolean
  hiddenNode?: boolean
}) {
  const { pods, isLoading } = props
  const { t } = useTranslation()
  const data = useMemo(() => pods ?? [], [pods])
  const [sorting, setSorting] = useState<SortingState>([])
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  })

  const columns = useMemo(
    () => [
      columnHelper.accessor((row) => row.metadata?.name || '', {
        id: 'name',
        header: t('common.fields.name'),
        sortingFn: 'alphanumeric',
        cell: ({ row }) => {
          const meta = row.original.metadata
          if (!meta?.name) return '-'
          return (
            <Link
              to={`/pods/${meta.namespace}/${meta.name}`}
              className="app-link block truncate font-mono font-medium"
              title={meta.name}
            >
              {meta.name}
            </Link>
          )
        },
      }),
      columnHelper.accessor((row) => getPodStatus(row).readyContainers, {
        id: 'ready',
        header: t('common.fields.ready'),
        cell: ({ row }) => {
          const status = getPodStatus(row.original)
          return (
            <span className="tabular-nums">
              {status.readyContainers}/{status.totalContainers}
            </span>
          )
        },
      }),
      columnHelper.accessor((row) => getPodStatus(row).restarts, {
        id: 'restarts',
        header: t('common.fields.restarts'),
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground tabular-nums">
            {getPodStatus(row.original).restartString || '0'}
          </span>
        ),
      }),
      columnHelper.accessor((row) => getPodStatus(row).reason, {
        id: 'status',
        header: t('common.fields.status'),
        sortingFn: 'alphanumeric',
        cell: ({ row }) => {
          const status = getPodStatus(row.original)
          return (
            <Badge variant="outline" className="text-muted-foreground px-1.5">
              <PodStatusIcon status={status.reason} />
              {status.reason}
            </Badge>
          )
        },
      }),
      columnHelper.accessor((row) => row.metrics?.cpuUsage || 0, {
        id: 'cpu',
        header: t('common.fields.cpu'),
        cell: ({ row }) => (
          <MetricCell metrics={row.original.metrics} type="cpu" />
        ),
      }),
      columnHelper.accessor((row) => row.metrics?.memoryUsage || 0, {
        id: 'memory',
        header: t('common.fields.memory'),
        cell: ({ row }) => (
          <MetricCell metrics={row.original.metrics} type="memory" />
        ),
      }),
      columnHelper.accessor((row) => row.status?.podIP || '', {
        id: 'ip',
        header: 'IP',
        sortingFn: 'alphanumeric',
        cell: ({ getValue }) => (
          <span className="font-mono text-xs text-muted-foreground">
            {getValue() || '-'}
          </span>
        ),
      }),
      ...(props.hiddenNode
        ? []
        : [
            columnHelper.accessor((row) => row.spec?.nodeName || '', {
              id: 'node',
              header: t('common.fields.node'),
              sortingFn: 'alphanumeric',
              cell: ({ getValue }) => {
                const nodeName = getValue()
                if (!nodeName) return '-'
                return (
                  <Link
                    to={`/nodes/${nodeName}`}
                    className="app-link block max-w-40 truncate font-mono text-xs"
                    title={nodeName}
                  >
                    {nodeName}
                  </Link>
                )
              },
            }),
          ]),
      columnHelper.accessor(
        (row) => {
          const ts = row.metadata?.creationTimestamp
          return ts ? Date.parse(ts) || 0 : 0
        },
        {
          id: 'created',
          header: t('common.fields.created'),
          cell: ({ row }) => {
            const timestamp = row.original.metadata?.creationTimestamp
            return (
              <span
                className="text-xs text-muted-foreground tabular-nums"
                title={timestamp ? formatDate(timestamp, true) : undefined}
              >
                {timestamp ? getAge(timestamp) : '-'}
              </span>
            )
          },
        }
      ),
    ],
    [props.hiddenNode, t]
  )

  const table = useReactTable({
    data,
    columns,
    state: { sorting, pagination },
    onSortingChange: (updater) => {
      setSorting(updater)
      setPagination((prev) =>
        prev.pageIndex === 0 ? prev : { ...prev, pageIndex: 0 }
      )
    },
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    autoResetPageIndex: false,
    getRowId: (row, index) => {
      const metadata = row.metadata
      return (
        metadata?.uid ||
        (metadata?.namespace
          ? `${metadata.namespace}/${metadata.name}`
          : metadata?.name || String(index))
      )
    },
  })

  const lastPageIndex = Math.max(0, table.getPageCount() - 1)
  useEffect(() => {
    if (pagination.pageIndex > lastPageIndex) {
      setPagination((prev) => ({ ...prev, pageIndex: lastPageIndex }))
    }
  }, [lastPageIndex, pagination.pageIndex])

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="animate-spin mr-2" />
        {t('common.messages.loadingPods')}
      </div>
    )
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('common.tabs.pods')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ResourceTableView
          table={table}
          columnCount={columns.length}
          isLoading={false}
          data={data}
          emptyState={
            data.length === 0 ? (
              <div className="py-8 text-center text-sm text-muted-foreground">
                {t('common.messages.noPods')}
              </div>
            ) : null
          }
          hasActiveFilters={false}
          filteredRowCount={table.getFilteredRowModel().rows.length}
          totalRowCount={table.getFilteredRowModel().rows.length}
          searchQuery=""
          pagination={pagination}
          setPagination={setPagination}
          shrinkFirstColumn={false}
          getColumnClassName={(columnId) =>
            columnId === 'name' ? 'w-full max-w-0 min-w-48' : undefined
          }
          showAllPageSize={false}
        />
      </CardContent>
    </Card>
  )
}
