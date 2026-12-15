import { useState } from 'react'

import { CustomTimeRange, useResourceUsageHistory } from '@/lib/api'

import DiskIOUsageChart from './chart/disk-io-usage-chart'
import NetworkUsageChart from './chart/network-usage-chart'
import {
  NodeDiskUsageChart,
  NodeLoadChart,
  NodePodCountChart,
} from './chart/node-extended-charts'
import ResourceUtilizationChart from './chart/resource-utilization'
import { MonitoringToolbar } from './monitoring-toolbar'

interface NodeMonitoringProps {
  name: string
}

export function NodeMonitoring({ name }: NodeMonitoringProps) {
  const [timeRange, setTimeRange] = useState('1h')
  const [customRange, setCustomRange] = useState<CustomTimeRange | undefined>(
    undefined
  )
  const [refreshInterval, setRefreshInterval] = useState(30 * 1000)

  const {
    data: resourceUsage,
    isLoading: isLoadingResourceUsage,
    error: errorResourceUsage,
    refetch,
    isFetching,
  } = useResourceUsageHistory(timeRange, {
    instance: name,
    refreshInterval,
    customRange,
  })

  const hasLoad = Boolean(
    (resourceUsage?.load1 && resourceUsage.load1.length > 0) ||
    (resourceUsage?.load5 && resourceUsage.load5.length > 0) ||
    (resourceUsage?.load15 && resourceUsage.load15.length > 0)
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

      {/* Resource Usage Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <ResourceUtilizationChart
          cpu={resourceUsage?.cpu || []}
          memory={resourceUsage?.memory || []}
          isLoading={isLoadingResourceUsage}
          error={errorResourceUsage}
          syncId="node-usage"
        />

        <NetworkUsageChart
          networkIn={resourceUsage?.networkIn || []}
          networkOut={resourceUsage?.networkOut || []}
          isLoading={isLoadingResourceUsage}
          error={errorResourceUsage}
          syncId="node-usage"
        />

        <DiskIOUsageChart
          diskRead={resourceUsage?.diskRead || []}
          diskWrite={resourceUsage?.diskWrite || []}
          isLoading={isLoadingResourceUsage}
          error={errorResourceUsage}
          syncId="node-usage"
        />

        {resourceUsage?.diskUsage && resourceUsage.diskUsage.length > 0 && (
          <NodeDiskUsageChart
            data={resourceUsage.diskUsage}
            isLoading={isLoadingResourceUsage}
            error={errorResourceUsage}
            syncId="node-usage"
          />
        )}

        {hasLoad && (
          <NodeLoadChart
            load1={resourceUsage?.load1}
            load5={resourceUsage?.load5}
            load15={resourceUsage?.load15}
            isLoading={isLoadingResourceUsage}
            error={errorResourceUsage}
            syncId="node-usage"
          />
        )}

        {resourceUsage?.podCount && resourceUsage.podCount.length > 0 && (
          <NodePodCountChart
            data={resourceUsage.podCount}
            isLoading={isLoadingResourceUsage}
            error={errorResourceUsage}
            syncId="node-usage"
          />
        )}
      </div>
    </div>
  )
}
