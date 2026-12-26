/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { Cluster } from '@/types/api'
import { useCurrentClusterList } from '@/lib/api/cluster'
import {
  clearCurrentCluster,
  getCurrentCluster,
  setCurrentCluster as persistCurrentCluster,
} from '@/lib/current-cluster'
import { isDesktop } from '@/lib/desktop'

const EMPTY_CLUSTERS: Cluster[] = []

interface ClusterContextType {
  clusters: Cluster[]
  currentCluster: string | null
  setCurrentCluster: (clusterName: string) => void
  refreshClusters: () => Promise<void>
  isLoading: boolean
  isSwitching?: boolean
  error: Error | null
}

export const ClusterContext = createContext<ClusterContextType | undefined>(
  undefined
)

export const ClusterProvider: React.FC<{
  children: React.ReactNode
  initialCluster?: string
}> = ({ children, initialCluster }) => {
  const [currentCluster, setCurrentClusterState] = useState<string | null>(
    () => initialCluster || getCurrentCluster()
  )
  const [isSwitching, setIsSwitching] = useState(false)
  const queryClient = useQueryClient()

  const {
    data,
    isLoading,
    error: queryError,
    refetch: refetchClusters,
  } = useCurrentClusterList({
    refetchInterval: (query) => {
      const list = query.state.data
      if (!list?.some((cluster) => cluster.syncing)) {
        if (isDesktop) {
          return 3000
        }
        return list?.some((cluster) => cluster.error) ? 60_000 : false
      }
      if (query.state.status === 'error') {
        return 5000
      }
      return list.some((cluster) => !cluster.syncing) ? 2500 : 1000
    },
  })

  const clusters = data ?? EMPTY_CLUSTERS
  const selectedCluster = clusters.find(
    (cluster) => cluster.name === currentCluster
  )
  const error = data ? null : queryError instanceof Error ? queryError : null

  const updateCurrentCluster = useCallback((clusterName: string | null) => {
    if (clusterName) {
      persistCurrentCluster(clusterName)
    } else {
      clearCurrentCluster()
    }
    setCurrentClusterState(clusterName)
  }, [])

  const refreshClusters = useCallback(async () => {
    await refetchClusters()
  }, [refetchClusters])

  useEffect(() => {
    if (!data || (selectedCluster && !selectedCluster.error)) {
      return
    }
    if (isDesktop && currentCluster && !selectedCluster) {
      return
    }

    const nextCluster =
      data.find((cluster) => cluster.isDefault && !cluster.error) ??
      data.find((cluster) => !cluster.error && !cluster.syncing)
    const nextName =
      nextCluster && !nextCluster.syncing ? nextCluster.name : null
    if (nextName !== currentCluster) {
      updateCurrentCluster(nextName)
    }
  }, [data, currentCluster, selectedCluster, updateCurrentCluster])

  const setCurrentCluster = async (clusterName: string) => {
    if (clusterName === currentCluster || isSwitching) {
      return
    }

    setIsSwitching(true)
    updateCurrentCluster(clusterName)

    try {
      await queryClient.invalidateQueries({
        predicate: (query) => {
          const key = query.queryKey[0] as string
          return !['user', 'auth', 'clusters'].includes(key)
        },
      })
      toast.success(`Switched to cluster: ${clusterName}`, {
        id: 'cluster-switch',
      })
    } catch (switchError) {
      console.error('Failed to switch cluster:', switchError)
      toast.error('Failed to switch cluster', {
        id: 'cluster-switch',
      })
    } finally {
      setIsSwitching(false)
    }
  }

  const resolvedCurrentCluster = selectedCluster
    ? !selectedCluster.syncing && !selectedCluster.error
      ? selectedCluster.name
      : null
    : isDesktop
      ? currentCluster
      : null

  const value: ClusterContextType = {
    clusters,
    currentCluster: resolvedCurrentCluster,
    setCurrentCluster,
    refreshClusters,
    isLoading,
    isSwitching,
    error,
  }

  return (
    <ClusterContext.Provider value={value}>{children}</ClusterContext.Provider>
  )
}
