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

const K8S_QUANTITY_SUFFIXES: Record<string, number> = {
  '': 1,
  n: 1e-9,
  u: 1e-6,
  m: 1e-3,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  E: 1e18,
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
  Pi: 1024 ** 5,
  Ei: 1024 ** 6,
}

function parseK8sQuantity(raw?: string): number {
  if (!raw) return 0
  const trimmed = raw.trim()
  const match = trimmed.match(
    /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)([numkKMGTPE]i?)?$/
  )
  if (!match) return 0
  const val = Number(match[1])
  if (!Number.isFinite(val)) return 0
  const scale = K8S_QUANTITY_SUFFIXES[match[2] || '']
  if (scale === undefined) return 0
  return val * scale
}

function parseK8sCpuToCores(raw?: string): number {
  return parseK8sQuantity(raw)
}

function parseK8sMemoryToMB(raw?: string): number {
  return parseK8sQuantity(raw) / (1024 * 1024)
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
  const [selectedPod, setSelectedPod] = useState<string | undefined>(undefined)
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
    if (podName) return podName
    if (!selectedPod || !pods) return undefined
    return pods.some((p) => p.metadata?.name === selectedPod)
      ? selectedPod
      : undefined
  }, [selectedPod, podName, pods])

  const effectiveSelectedContainer = useMemo(() => {
    if (!selectedContainer) return undefined
    return containers.some((c) => c.name === selectedContainer)
      ? selectedContainer
      : undefined
  }, [selectedContainer, containers])

  const canComparePods = Boolean(
    pods && pods.length > 1 && !effectiveSelectedPod && !podName
  )
  const effectivePerPod = canComparePods && perPodMode

  const queryPodName = useMemo(() => {
    if (effectiveSelectedPod) return effectiveSelectedPod
    if (podName) return podName
    if (defaultQueryName) return defaultQueryName
    const gen = pods?.[0]?.metadata?.generateName
    if (!gen) return ''
    const parts = gen.replace(/-$/, '').split('-')
    return parts.length > 1 ? `${parts.slice(0, -1).join('-')}-` : gen
  }, [effectiveSelectedPod, podName, defaultQueryName, pods])

  const { data, isLoading, error, refetch, isFetching } = usePodMetrics(
    namespace,
    queryPodName,
    timeRange,
    {
      container: effectiveSelectedContainer,
      refreshInterval: refreshInterval,
      labelSelector:
        effectiveSelectedPod || podName ? undefined : labelSelector,
      perPod: effectivePerPod,
      customRange,
    }
  )

  // Compute aggregated CPU/Memory requests & limits for reference lines
  const resourceThresholds = useMemo(() => {
    const pickContainers = (
      regular: Container[],
      inits: Container[]
    ): Container[] => {
      if (effectiveSelectedContainer) {
        return [...regular, ...inits].filter(
          (c) => c.name === effectiveSelectedContainer
        )
      }
      return regular
    }

    let targetContainers: Container[] = []
    if (pods && pods.length > 0) {
      const relevantPods = effectiveSelectedPod
        ? pods.filter((p) => p.metadata?.name === effectiveSelectedPod)
        : pods
      for (const p of relevantPods) {
        targetContainers.push(
          ...pickContainers(
            p.spec?.containers || [],
            p.spec?.initContainers || []
          )
        )
      }
    } else {
      targetContainers = pickContainers(_containers, initContainers)
    }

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

    return {
      requestCores: reqCpu > 0 ? reqCpu : undefined,
      limitCores: limCpu > 0 ? limCpu : undefined,
      requestMB: reqMem > 0 ? reqMem : undefined,
      limitMB: limMem > 0 ? limMem : undefined,
    }
  }, [
    _containers,
    initContainers,
    effectiveSelectedContainer,
    effectiveSelectedPod,
    pods,
  ])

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
          selectedContainer={effectiveSelectedContainer}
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
