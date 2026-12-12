import { useMemo, useState } from 'react'
import { Container, Pod } from 'kubernetes-types/core/v1'
import { Layers } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CustomTimeRange, usePodMetrics } from '@/lib/api'
import { toSimpleContainer } from '@/lib/k8s'
import { Button } from '@/components/ui/button'
import { ContainerSelector } from '@/components/selector/container-selector'

import CPUUsageChart from './chart/cpu-usage-chart'
import DiskIOUsageChart from './chart/disk-io-usage-chart'
import MemoryUsageChart from './chart/memory-usage-chart'
import NetworkUsageChart from './chart/network-usage-chart'
import {
  CPUThrottlingChart,
  FilesystemUsageChart,
  NetworkErrorsChart,
  PodRestartsChart,
} from './chart/pod-extended-charts'
import { MonitoringToolbar } from './monitoring-toolbar'
import { PodSelector } from './selector/pod-selector'

interface PodMonitoringProps {
  namespace: string
  podName?: string
  defaultQueryName?: string
  pods?: Pod[]
  containers?: Container[]
  initContainers?: Container[]
  labelSelector?: string
}

function parseK8sCpuToCores(raw?: string): number {
  if (!raw) return 0
  if (raw.endsWith('n')) return parseFloat(raw.slice(0, -1)) / 1e9 || 0
  if (raw.endsWith('u')) return parseFloat(raw.slice(0, -1)) / 1e6 || 0
  if (raw.endsWith('m')) return parseFloat(raw.slice(0, -1)) / 1000 || 0
  return parseFloat(raw) || 0
}

function parseK8sMemoryToMB(raw?: string): number {
  if (!raw) return 0
  const match = raw.match(/^([\d.]+)([KMGTP]i?|[kMGTPE])?$/)
  if (!match) return 0
  const val = parseFloat(match[1])
  if (!Number.isFinite(val)) return 0
  const unit = match[2] || ''
  const bytesMap: Record<string, number> = {
    '': 1,
    Ki: 1024,
    Mi: 1024 ** 2,
    Gi: 1024 ** 3,
    Ti: 1024 ** 4,
    Pi: 1024 ** 5,
    k: 1e3,
    K: 1e3,
    M: 1e6,
    G: 1e9,
    T: 1e12,
    P: 1e15,
  }
  const bytes = val * (bytesMap[unit] ?? 1)
  return bytes / (1024 * 1024)
}

export function PodMonitoring({
  namespace,
  podName,
  defaultQueryName,
  pods,
  containers: _containers = [],
  initContainers = [],
  labelSelector,
}: PodMonitoringProps) {
  const { t } = useTranslation()
  const containers = useMemo(() => {
    return toSimpleContainer(initContainers, _containers)
  }, [_containers, initContainers])
  const [selectedPod, setSelectedPod] = useState<string | undefined>(
    podName || undefined
  )
  const [timeRange, setTimeRange] = useState('30m')
  const [customRange, setCustomRange] = useState<CustomTimeRange | undefined>(
    undefined
  )
  const [selectedContainer, setSelectedContainer] = useState<
    string | undefined
  >(undefined)
  const [refreshInterval, setRefreshInterval] = useState(30 * 1000)
  const [perPodMode, setPerPodMode] = useState(false)

  const effectiveSelectedPod = useMemo(() => {
    if (!selectedPod) return undefined
    if (podName || !pods) return selectedPod
    return pods.some((p) => p.metadata?.name === selectedPod)
      ? selectedPod
      : undefined
  }, [selectedPod, podName, pods])

  const canComparePods = Boolean(
    pods && pods.length > 1 && !effectiveSelectedPod && !podName
  )
  const effectivePerPod = canComparePods && perPodMode

  const queryPodName = useMemo(() => {
    return (
      effectiveSelectedPod ||
      podName ||
      defaultQueryName ||
      pods?.[0]?.metadata?.generateName?.split('-').slice(0, -2).join('-') ||
      ''
    )
  }, [effectiveSelectedPod, podName, defaultQueryName, pods])

  const { data, isLoading, error, refetch, isFetching } = usePodMetrics(
    namespace,
    queryPodName,
    timeRange,
    {
      container: selectedContainer,
      refreshInterval: refreshInterval,
      labelSelector:
        effectiveSelectedPod || podName ? undefined : labelSelector,
      perPod: effectivePerPod,
      customRange,
    }
  )

  // Compute aggregated CPU/Memory requests & limits for reference lines
  const resourceThresholds = useMemo(() => {
    const targetContainers = selectedContainer
      ? _containers.filter((c) => c.name === selectedContainer)
      : _containers

    let reqCpu = 0
    let limCpu = 0
    let reqMem = 0
    let limMem = 0

    for (const c of targetContainers) {
      reqCpu += parseK8sCpuToCores(c.resources?.requests?.cpu)
      limCpu += parseK8sCpuToCores(c.resources?.limits?.cpu)
      reqMem += parseK8sMemoryToMB(c.resources?.requests?.memory)
      limMem += parseK8sMemoryToMB(c.resources?.limits?.memory)
    }

    const podMultiplier =
      !effectiveSelectedPod && !podName && pods && pods.length > 0
        ? pods.length
        : 1

    return {
      requestCores: reqCpu > 0 ? reqCpu * podMultiplier : undefined,
      limitCores: limCpu > 0 ? limCpu * podMultiplier : undefined,
      requestMB: reqMem > 0 ? reqMem * podMultiplier : undefined,
      limitMB: limMem > 0 ? limMem * podMultiplier : undefined,
    }
  }, [_containers, selectedContainer, effectiveSelectedPod, podName, pods])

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
        refreshIntervals={[0, 5 * 1000, 10 * 1000, 30 * 1000, 60 * 1000]}
      >
        {pods && pods.length > 1 && (
          <PodSelector
            pods={pods}
            showAllOption={true}
            selectedPod={effectiveSelectedPod}
            onPodChange={(podName) => {
              setSelectedPod(podName)
            }}
          />
        )}

        <ContainerSelector
          containers={containers}
          selectedContainer={selectedContainer}
          onContainerChange={setSelectedContainer}
        />

        {canComparePods && (
          <Button
            variant={effectivePerPod ? 'default' : 'outline'}
            size="sm"
            className="h-9"
            onClick={() => setPerPodMode((v) => !v)}
          >
            <Layers className="mr-1.5 h-3.5 w-3.5" />
            {t('monitoring.perPodBreakdown')}
          </Button>
        )}
      </MonitoringToolbar>

      {/* Core Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {data?.fallback && (
          <div className="xl:col-span-2 rounded-md bg-yellow-500/10 text-yellow-800 dark:text-yellow-300 px-4 py-2.5 text-sm border border-yellow-500/30">
            {t('monitoring.metricsServerFallbackNotice')}
          </div>
        )}
        <CPUUsageChart
          data={data?.cpu || []}
          podSeries={effectivePerPod ? data?.cpuByPod : undefined}
          requestCores={
            effectivePerPod ? undefined : resourceThresholds.requestCores
          }
          limitCores={
            effectivePerPod ? undefined : resourceThresholds.limitCores
          }
          isLoading={isLoading}
          syncId="resource-usage"
          error={error}
        />
        <MemoryUsageChart
          data={data?.memory || []}
          memoryRss={effectivePerPod ? undefined : data?.memoryRss}
          memoryCache={effectivePerPod ? undefined : data?.memoryCache}
          podSeries={effectivePerPod ? data?.memoryByPod : undefined}
          requestMB={effectivePerPod ? undefined : resourceThresholds.requestMB}
          limitMB={effectivePerPod ? undefined : resourceThresholds.limitMB}
          isLoading={isLoading}
          syncId="resource-usage"
          error={error}
        />
        {!data?.fallback && (
          <>
            <NetworkUsageChart
              networkIn={data?.networkIn || []}
              networkOut={data?.networkOut || []}
              isLoading={isLoading}
              syncId="resource-usage"
              error={error}
            />
            <DiskIOUsageChart
              diskRead={data?.diskRead || []}
              diskWrite={data?.diskWrite || []}
              isLoading={isLoading}
              syncId="resource-usage"
              error={error}
            />
            {data?.cpuThrottling && data.cpuThrottling.length > 0 && (
              <CPUThrottlingChart
                data={data.cpuThrottling}
                isLoading={isLoading}
                error={error}
                syncId="resource-usage"
              />
            )}
            {data?.restarts && data.restarts.length > 0 && (
              <PodRestartsChart
                data={data.restarts}
                isLoading={isLoading}
                error={error}
                syncId="resource-usage"
              />
            )}
            {data?.filesystemUsage && data.filesystemUsage.length > 0 && (
              <FilesystemUsageChart
                data={data.filesystemUsage}
                isLoading={isLoading}
                error={error}
                syncId="resource-usage"
              />
            )}
            {((data?.networkDropsIn && data.networkDropsIn.length > 0) ||
              (data?.networkDropsOut && data.networkDropsOut.length > 0) ||
              (data?.networkErrorsIn && data.networkErrorsIn.length > 0) ||
              (data?.networkErrorsOut && data.networkErrorsOut.length > 0)) && (
              <NetworkErrorsChart
                dropsIn={data.networkDropsIn}
                dropsOut={data.networkDropsOut}
                errorsIn={data.networkErrorsIn}
                errorsOut={data.networkErrorsOut}
                isLoading={isLoading}
                error={error}
                syncId="resource-usage"
              />
            )}
          </>
        )}
      </div>
    </div>
  )
}
