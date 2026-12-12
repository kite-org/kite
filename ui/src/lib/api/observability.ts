import { useCallback, useEffect, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'

import {
  NamespaceMetrics,
  OverviewData,
  PodMetrics,
  PVCMetrics,
  ResourceUsageHistory,
} from '@/types/api'
import { useCluster } from '@/hooks/use-cluster'

import {
  appendCurrentClusterParam,
  withCurrentClusterPath,
} from '../current-cluster'
import { getWebSocketUrl } from '../subpath'
import useWebSocket, { WebSocketMessage } from '../useWebSocket'
import { fetchAPI } from './shared'

// Overview API
const fetchOverview = (cluster?: string | null): Promise<OverviewData> => {
  return fetchAPI<OverviewData>(withCurrentClusterPath('/overview', cluster))
}

export const useOverview = (options?: { staleTime?: number }) => {
  const { currentCluster } = useCluster()
  return useQuery({
    queryKey: ['overview', currentCluster],
    queryFn: () => fetchOverview(currentCluster),
    enabled: !!currentCluster,
    staleTime: options?.staleTime || 30000, // 30 seconds cache
    refetchInterval: 30000, // Auto refresh every 30 seconds
  })
}

export interface CustomTimeRange {
  start: string
  end: string
}

function appendCustomRange(endpoint: string, customRange?: CustomTimeRange) {
  if (!customRange?.start || !customRange?.end) return endpoint
  const sep = endpoint.includes('?') ? '&' : '?'
  return `${endpoint}${sep}start=${encodeURIComponent(customRange.start)}&end=${encodeURIComponent(customRange.end)}`
}

// Resource Usage History API
export const fetchResourceUsageHistory = (
  duration: string,
  instance?: string,
  cluster?: string | null,
  customRange?: CustomTimeRange
): Promise<ResourceUsageHistory> => {
  let endpoint = `/prometheus/resource-usage-history?duration=${duration}`
  if (instance) {
    endpoint += `&instance=${encodeURIComponent(instance)}`
  }
  endpoint = appendCustomRange(endpoint, customRange)
  return fetchAPI<ResourceUsageHistory>(
    withCurrentClusterPath(endpoint, cluster)
  )
}

export const useResourceUsageHistory = (
  duration: string,
  options?: {
    staleTime?: number
    instance?: string
    enabled?: boolean
    refreshInterval?: number
    customRange?: CustomTimeRange
  }
) => {
  const { currentCluster } = useCluster()
  return useQuery({
    queryKey: [
      'resource-usage-history',
      currentCluster,
      duration,
      options?.instance,
      options?.customRange?.start,
      options?.customRange?.end,
    ],
    queryFn: () =>
      fetchResourceUsageHistory(
        duration,
        options?.instance,
        currentCluster,
        options?.customRange
      ),
    enabled: !!currentCluster && options?.enabled !== false,
    staleTime: options?.staleTime || 10000, // 10 seconds cache
    refetchInterval:
      options?.customRange || options?.refreshInterval === 0
        ? false
        : (options?.refreshInterval ?? 30000),
    retry: 0,
    placeholderData: (prevData, previousQuery) =>
      previousQuery?.queryKey[1] === currentCluster ? prevData : undefined,
  })
}

// Pod monitoring API functions
export const fetchPodMetrics = (
  namespace: string,
  podName: string,
  duration: string,
  container?: string,
  labelSelector?: string,
  perPod?: boolean,
  cluster?: string | null,
  customRange?: CustomTimeRange
): Promise<PodMetrics> => {
  let endpoint = `/prometheus/pods/${namespace}/${podName}/metrics?duration=${duration}`
  if (container) {
    endpoint += `&container=${encodeURIComponent(container)}`
  }
  if (labelSelector) {
    endpoint += `&labelSelector=${encodeURIComponent(labelSelector)}`
  }
  if (perPod) {
    endpoint += '&perPod=true'
  }
  endpoint = appendCustomRange(endpoint, customRange)
  return fetchAPI<PodMetrics>(withCurrentClusterPath(endpoint, cluster))
}

export const usePodMetrics = (
  namespace: string,
  podName: string,
  duration: string,
  options?: {
    staleTime?: number
    container?: string
    refreshInterval?: number
    labelSelector?: string
    perPod?: boolean
    customRange?: CustomTimeRange
  }
) => {
  const { currentCluster } = useCluster()
  return useQuery({
    queryKey: [
      'pod-metrics',
      currentCluster,
      namespace,
      podName,
      duration,
      options?.container,
      options?.labelSelector,
      options?.perPod,
      options?.customRange?.start,
      options?.customRange?.end,
    ],
    queryFn: () =>
      fetchPodMetrics(
        namespace,
        podName,
        duration,
        options?.container,
        options?.labelSelector,
        options?.perPod,
        currentCluster,
        options?.customRange
      ),
    enabled: !!currentCluster && !!namespace && !!podName,
    staleTime: options?.staleTime || 10000, // 10 seconds cache
    refetchInterval:
      options?.customRange || options?.refreshInterval === 0
        ? false
        : (options?.refreshInterval ?? 30 * 1000),
    retry: 0,
    placeholderData: (prevData, previousQuery) =>
      previousQuery?.queryKey[1] === currentCluster ? prevData : undefined,
  })
}

export const usePVCMetrics = (
  namespace: string,
  pvcName: string,
  duration: string,
  options?: {
    refreshInterval?: number
    enabled?: boolean
    customRange?: CustomTimeRange
  }
) => {
  const { currentCluster } = useCluster()
  return useQuery({
    queryKey: [
      'pvc-metrics',
      currentCluster,
      namespace,
      pvcName,
      duration,
      options?.customRange?.start,
      options?.customRange?.end,
    ],
    queryFn: () =>
      fetchAPI<PVCMetrics>(
        withCurrentClusterPath(
          appendCustomRange(
            `/prometheus/pvcs/${namespace}/${pvcName}/metrics?duration=${duration}`,
            options?.customRange
          ),
          currentCluster
        )
      ),
    enabled:
      !!currentCluster &&
      !!namespace &&
      !!pvcName &&
      options?.enabled !== false,
    staleTime: 10000,
    refetchInterval:
      options?.customRange || options?.refreshInterval === 0
        ? false
        : (options?.refreshInterval ?? 30 * 1000),
    retry: 0,
    placeholderData: (prevData, previousQuery) =>
      previousQuery?.queryKey[1] === currentCluster ? prevData : undefined,
  })
}

export const useNamespaceMetrics = (
  namespace: string,
  duration: string,
  options?: {
    refreshInterval?: number
    enabled?: boolean
    customRange?: CustomTimeRange
  }
) => {
  const { currentCluster } = useCluster()
  return useQuery({
    queryKey: [
      'namespace-metrics',
      currentCluster,
      namespace,
      duration,
      options?.customRange?.start,
      options?.customRange?.end,
    ],
    queryFn: () =>
      fetchAPI<NamespaceMetrics>(
        withCurrentClusterPath(
          appendCustomRange(
            `/prometheus/namespaces/${namespace}/metrics?duration=${duration}`,
            options?.customRange
          ),
          currentCluster
        )
      ),
    enabled: !!currentCluster && !!namespace && options?.enabled !== false,
    staleTime: 10000,
    refetchInterval:
      options?.customRange || options?.refreshInterval === 0
        ? false
        : (options?.refreshInterval ?? 30 * 1000),
    retry: 0,
    placeholderData: (prevData, previousQuery) =>
      previousQuery?.queryKey[1] === currentCluster ? prevData : undefined,
  })
}

export const useLogsWebSocket = (
  namespace: string,
  podName: string,
  options?: {
    container?: string
    tailLines?: number
    timestamps?: boolean
    previous?: boolean
    follow?: boolean
    sinceSeconds?: number
    enabled?: boolean
    labelSelector?: string
    onNewLog?: (log: string) => void
    onClear?: () => void
    onStreamError?: (error: Error) => void
    onStreamEnd?: (podName: string) => void
  }
) => {
  const { currentCluster } = useCluster()
  const {
    enabled = true,
    container,
    tailLines,
    timestamps,
    previous,
    follow,
    sinceSeconds,
    labelSelector,
    onNewLog,
    onClear,
    onStreamError,
    onStreamEnd,
  } = options ?? {}

  // Build WebSocket URL
  const buildWebSocketUrl = useCallback(() => {
    if (!enabled || !namespace || !podName) return ''

    const params = new URLSearchParams()

    if (container) {
      params.append('container', container)
    }
    if (tailLines !== undefined) {
      params.append('tailLines', tailLines.toString())
    }
    if (timestamps !== undefined) {
      params.append('timestamps', timestamps.toString())
    }
    if (previous !== undefined) {
      params.append('previous', previous.toString())
    }
    if (follow !== undefined) {
      params.append('follow', follow.toString())
    }
    if (sinceSeconds !== undefined) {
      params.append('sinceSeconds', sinceSeconds.toString())
    }
    if (labelSelector) {
      params.append('labelSelector', labelSelector)
    }

    appendCurrentClusterParam(params, currentCluster)

    const wsPath = `/api/v1/logs/${namespace}/${podName}/ws?${params.toString()}`
    return getWebSocketUrl(wsPath)
  }, [
    namespace,
    podName,
    container,
    tailLines,
    timestamps,
    previous,
    follow,
    sinceSeconds,
    enabled,
    labelSelector,
    currentCluster,
  ])

  // WebSocket event handlers
  const handleMessage = useCallback(
    (message: WebSocketMessage) => {
      switch (message.type) {
        case 'log':
          if (message.data && onNewLog) {
            onNewLog(message.data)
          }
          break
        case 'error':
          onStreamError?.(new Error(message.data))
          console.error('Log streaming error:', message.data)
          break
        case 'close':
          if (message.data) {
            onStreamEnd?.(JSON.parse(message.data).pod)
          }
          console.log('Log stream closed:', message.data)
          break
      }
    },
    [onNewLog, onStreamError, onStreamEnd]
  )

  const handleOpen = useCallback(() => {
    console.debug('WebSocket connection opened')
    // Intentionally do NOT call options.onClear here.
    // The historical log buffer (tailLines) is delivered by the server right
    // after the WebSocket opens. Clearing on every onopen races with that
    // delivery and wipes out the tail history (especially on reconnects).
    // The component is responsible for explicitly clearing the editor when
    // the user changes pod / container / tailLines parameters.
  }, [])

  const handleClose = useCallback(() => {
    console.debug('WebSocket connection closed')
  }, [])

  const handleError = useCallback((event: Event) => {
    console.debug('WebSocket error:', event)
  }, [])

  // Use the generic WebSocket hook
  const [wsState, wsActions] = useWebSocket(
    buildWebSocketUrl,
    {
      onMessage: handleMessage,
      onOpen: handleOpen,
      onClose: handleClose,
      onError: handleError,
    },
    {
      enabled,
      reconnectOnClose: true,
      maxReconnectAttempts: 3,
      reconnectInterval: 5000,
    }
  )

  useEffect(() => {
    onClear?.()
  }, [currentCluster, onClear])

  const refetch = useCallback(() => {
    wsActions.reconnect()
    onClear?.()
  }, [wsActions, onClear])

  const stopStreaming = useCallback(() => {
    wsActions.disconnect()
  }, [wsActions])

  const clearLogs = useCallback(() => {
    onClear?.()
  }, [onClear])

  return useMemo(
    () => ({
      isLoading: wsState.isConnecting,
      error: wsState.error,
      isConnected: wsState.isConnected,
      downloadSpeed: wsState.networkStats.downloadSpeed,
      refetch,
      stopStreaming,
      clearLogs,
    }),
    [
      wsState.isConnecting,
      wsState.error,
      wsState.isConnected,
      wsState.networkStats.downloadSpeed,
      refetch,
      stopStreaming,
      clearLogs,
    ]
  )
}
