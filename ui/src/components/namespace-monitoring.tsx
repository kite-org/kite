'use client'

import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CustomTimeRange, useNamespaceMetrics } from '@/lib/api'

import CPUUsageChart from './chart/cpu-usage-chart'
import DiskIOUsageChart from './chart/disk-io-usage-chart'
import MemoryUsageChart from './chart/memory-usage-chart'
import NetworkUsageChart from './chart/network-usage-chart'
import { MonitoringToolbar } from './monitoring-toolbar'

interface NamespaceMonitoringProps {
  namespace: string
}

export function NamespaceMonitoring({ namespace }: NamespaceMonitoringProps) {
  const { t } = useTranslation()
  const [timeRange, setTimeRange] = useState('1h')
  const [customRange, setCustomRange] = useState<CustomTimeRange | undefined>(
    undefined
  )
  const [refreshInterval, setRefreshInterval] = useState(30 * 1000)

  const { data, isLoading, error, refetch, isFetching } = useNamespaceMetrics(
    namespace,
    timeRange,
    { refreshInterval, customRange }
  )

  return (
    <div className="space-y-6">
      <MonitoringToolbar
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
        customRange={customRange}
        onCustomRangeChange={setCustomRange}
        refreshInterval={refreshInterval}
        onRefreshIntervalChange={setRefreshInterval}
        onRefresh={() => refetch()}
        isFetching={isFetching}
      />

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <CPUUsageChart
          data={data?.cpu || []}
          isLoading={isLoading}
          error={error}
          syncId="namespace-usage"
        />
        <MemoryUsageChart
          data={data?.memory || []}
          isLoading={isLoading}
          error={error}
          syncId="namespace-usage"
        />
        <NetworkUsageChart
          networkIn={data?.networkIn || []}
          networkOut={data?.networkOut || []}
          isLoading={isLoading}
          error={error}
          syncId="namespace-usage"
        />
        <DiskIOUsageChart
          diskRead={data?.diskRead || []}
          diskWrite={data?.diskWrite || []}
          isLoading={isLoading}
          error={error}
          syncId="namespace-usage"
        />
      </div>

      {((data?.topPodsCpu && data.topPodsCpu.length > 0) ||
        (data?.topPodsMemory && data.topPodsMemory.length > 0)) && (
        <div className="space-y-3">
          <h3 className="text-sm font-medium text-muted-foreground">
            {t('monitoring.topPods')}
          </h3>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {data?.topPodsCpu && data.topPodsCpu.length > 0 && (
              <CPUUsageChart
                data={data.cpu || []}
                podSeries={data.topPodsCpu}
                isLoading={isLoading}
                error={error}
                syncId="namespace-top-pods"
              />
            )}
            {data?.topPodsMemory && data.topPodsMemory.length > 0 && (
              <MemoryUsageChart
                data={data.memory || []}
                podSeries={data.topPodsMemory}
                isLoading={isLoading}
                error={error}
                syncId="namespace-top-pods"
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
