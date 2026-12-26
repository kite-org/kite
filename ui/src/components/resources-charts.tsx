import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { OverviewData } from '@/types/api'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

export interface ResourceChartsProps {
  data?: OverviewData['resource']
  isLoading: boolean
  error: Error | null
  isError: boolean
}

export function ResourceCharts(props: ResourceChartsProps) {
  const { t } = useTranslation()
  const { isLoading, error, isError } = props
  const chartData = useMemo(() => {
    const { cpu, memory } = props.data || {
      cpu: { requested: 0, allocatable: 0, limited: 0 },
      memory: { requested: 0, allocatable: 0, limited: 0 },
    }
    const cpuAlloc = cpu.allocatable || 0
    const memAlloc = memory.allocatable || 0
    return [
      {
        name: t('monitoring.cpuUsage'),
        request: cpu.requested / 1000,
        limit: cpu.limited / 1000,
        total: cpuAlloc / 1000,
        requestPercentage: cpuAlloc > 0 ? (cpu.requested / cpuAlloc) * 100 : 0,
        limitPercentage: cpuAlloc > 0 ? (cpu.limited / cpuAlloc) * 100 : 0,
        unit: 'cores',
      },
      {
        name: t('monitoring.memoryUsage'),
        request: memory.requested / 1000 / 1024 / 1024 / 1024,
        limit: memory.limited / 1000 / 1024 / 1024 / 1024,
        total: memAlloc / 1000 / 1024 / 1024 / 1024,
        requestPercentage:
          memAlloc > 0 ? (memory.requested / memAlloc) * 100 : 0,
        limitPercentage: memAlloc > 0 ? (memory.limited / memAlloc) * 100 : 0,
        unit: 'GiB',
      },
    ]
  }, [props, t])

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-4">
        {Array.from({ length: 2 }).map((_, i) => (
          <Card key={i} className="animate-pulse">
            <CardHeader>
              <div className="h-4  bg-muted rounded w-1/3 mb-2"></div>
              <div className="h-6  bg-muted rounded w-1/2"></div>
            </CardHeader>
            <CardContent>
              <div className="h-32  bg-muted rounded"></div>
            </CardContent>
          </Card>
        ))}
      </div>
    )
  }

  if (isError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <span>Resources Request</span>
          </CardTitle>
        </CardHeader>
        <div className="flex flex-col items-center justify-center h-64 gap-2">
          <p className="text-sm text-muted-foreground">
            {error instanceof Error ? error.message : 'Unknown error occurred'}
          </p>
        </div>
      </Card>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-4 ">
      {chartData.map((resource) => {
        const requestIsHigh = resource.requestPercentage > 90
        const requestIsMedium = resource.requestPercentage > 60
        const limitIsHigh = resource.limitPercentage > 90
        const limitIsMedium = resource.limitPercentage > 60

        return (
          <Card key={resource.name}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                <span>{resource.name}</span>
              </CardTitle>
              <CardDescription className="tabular-nums">
                Requests: {resource.request.toFixed(1)} / Limits:{' '}
                {resource.limit.toFixed(1)} / Total: {resource.total.toFixed(2)}{' '}
                {resource.unit}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                  <div>
                    <div className="flex justify-between text-xs text-muted-foreground mb-1">
                      <span className="font-medium text-blue-600">
                        Requests
                      </span>
                      <span className="tabular-nums">
                        {resource.request.toFixed(1)} {resource.unit}
                      </span>
                    </div>
                    <div className="w-full bg-muted rounded-full h-2">
                      <div
                        className={`h-2 rounded-full transition-all duration-300 ${
                          requestIsHigh
                            ? 'bg-red-500'
                            : requestIsMedium
                              ? 'bg-yellow-500'
                              : 'bg-blue-500'
                        }`}
                        style={{
                          width: `${Math.min(resource.requestPercentage, 100)}%`,
                        }}
                      />
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                      {resource.requestPercentage.toFixed(1)}% of capacity
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs text-muted-foreground mb-1">
                      <span className="font-medium text-orange-600">
                        Limits
                      </span>
                      <span className="tabular-nums">
                        {resource.limit.toFixed(1)} {resource.unit}
                      </span>
                    </div>
                    <div className="w-full bg-muted rounded-full h-2">
                      <div
                        className={`h-2 rounded-full transition-all duration-300 ${
                          limitIsHigh
                            ? 'bg-red-500'
                            : limitIsMedium
                              ? 'bg-yellow-500'
                              : 'bg-orange-500'
                        }`}
                        style={{
                          width: `${Math.min(resource.limitPercentage, 100)}%`,
                        }}
                      />
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                      {resource.limitPercentage.toFixed(1)}% of capacity
                    </div>
                  </div>
                </div>

                <div className="text-xs text-muted-foreground tabular-nums">
                  Available: {(resource.total - resource.request).toFixed(1)}{' '}
                  {resource.unit}
                </div>
              </div>
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}
