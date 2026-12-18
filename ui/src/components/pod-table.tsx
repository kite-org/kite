import { useMemo, useState } from 'react'
import { IconLoader } from '@tabler/icons-react'
import {
  createColumnHelper,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type PaginationState,
  type SortingState,
} from '@tanstack/react-table'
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
        header: 'Name',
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
        header: 'Ready',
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
        header: 'Restart',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground tabular-nums">
            {getPodStatus(row.original).restartString || '0'}
          </span>
        ),
      }),
      columnHelper.accessor((row) => getPodStatus(row).reason, {
        id: 'status',
        header: 'Status',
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
        header: 'CPU',
        cell: ({ row }) => (
          <MetricCell metrics={row.original.metrics} type="cpu" />
        ),
      }),
      columnHelper.accessor((row) => row.metrics?.memoryUsage || 0, {
        id: 'memory',
        header: 'Memory',
        cell: ({ row }) => (
          <MetricCell metrics={row.original.metrics} type="memory" />
        ),
      }),
      columnHelper.accessor((row) => row.status?.podIP || '', {
        id: 'ip',
        header: 'IP',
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
              header: 'Node',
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
      columnHelper.accessor((row) => row.metadata?.creationTimestamp || '', {
        id: 'created',
        header: 'Created',
        cell: ({ getValue }) => {
          const timestamp = getValue()
          return (
            <span
              className="text-xs text-muted-foreground tabular-nums"
              title={timestamp ? formatDate(timestamp, true) : undefined}
            >
              {timestamp ? getAge(timestamp) : '-'}
            </span>
          )
        },
      }),
    ],
    [props.hiddenNode]
  )

  const table = useReactTable({
    data,
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getRowId: (row) => {
      const metadata = row.metadata
      return (
        metadata?.uid ||
        (metadata?.namespace
          ? `${metadata.namespace}/${metadata.name}`
          : metadata?.name || '')
      )
    },
  })

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-8">
        <IconLoader className="animate-spin mr-2" />
        Loading pods...
      </div>
    )
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pods</CardTitle>
      </CardHeader>
      <CardContent>
        <ResourceTableView
          table={table}
          columnCount={columns.length}
          isLoading={false}
          data={data}
          emptyState={null}
          hasActiveFilters={false}
          filteredRowCount={table.getFilteredRowModel().rows.length}
          totalRowCount={table.getFilteredRowModel().rows.length}
          searchQuery=""
          pagination={pagination}
          setPagination={setPagination}
        />
      </CardContent>
    </Card>
  )
}
