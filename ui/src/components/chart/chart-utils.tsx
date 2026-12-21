/* eslint-disable react-refresh/only-export-components */
import React from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'

import { NamedSeries, UsageDataPoint } from '@/types/api'

import { Alert, AlertDescription } from '../ui/alert'
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card'
import { Skeleton } from '../ui/skeleton'

export const SERIES_COLORS = [
  'hsl(220, 70%, 50%)',
  'hsl(142, 65%, 45%)',
  'hsl(28, 85%, 52%)',
  'hsl(280, 65%, 55%)',
  'hsl(345, 75%, 52%)',
  'hsl(190, 75%, 42%)',
  'hsl(48, 85%, 48%)',
  'hsl(250, 60%, 58%)',
]

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes)) return '0 B/s'
  const abs = Math.abs(bytes)
  if (abs === 0) return '0 B/s'
  const k = 1024
  const sizes = ['B/s', 'KB/s', 'MB/s', 'GB/s', 'TB/s']
  const i = Math.min(
    Math.max(0, Math.floor(Math.log(abs) / Math.log(k))),
    sizes.length - 1
  )
  const value = abs / Math.pow(k, i)
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${sizes[i]}`
}

export function formatStorageBytes(bytes: number) {
  if (!Number.isFinite(bytes)) return '0 B'
  const abs = Math.abs(bytes)
  if (abs === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(
    Math.max(0, Math.floor(Math.log(abs) / Math.log(k))),
    sizes.length - 1
  )
  const value = abs / Math.pow(k, i)
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${sizes[i]}`
}

export function formatCPU(cores: number): string {
  if (!Number.isFinite(cores) || cores <= 0) return '0m'
  if (cores < 1) {
    const milli = cores * 1000
    return milli >= 10 ? `${Math.round(milli)}m` : `${milli.toFixed(1)}m`
  }
  return `${cores.toFixed(2)} cores`
}

export function formatMemoryMB(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return '0 MB'
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`
  }
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`
}

export function getSeriesStats(points?: UsageDataPoint[]) {
  if (!points || points.length === 0) return null
  let max = -Infinity
  let sum = 0
  for (const p of points) {
    if (p.value > max) max = p.value
    sum += p.value
  }
  const current = points[points.length - 1].value
  const avg = sum / points.length
  return { current, max, avg }
}

export function isSameDay(data: Array<{ timestamp: string }>): boolean {
  if (data.length < 2) return true
  const first = new Date(data[0].timestamp)
  const last = new Date(data[data.length - 1].timestamp)
  return first.toDateString() === last.toDateString()
}

export function toChartData(
  data: UsageDataPoint[],
  metricKey: string,
  transform?: (value: number) => number
) {
  if (!data) return []
  return data
    .map((point) => {
      const time = new Date(point.timestamp).getTime()
      return {
        timestamp: new Date(time).toISOString(),
        time,
        [metricKey]: transform ? transform(point.value) : point.value,
      }
    })
    .sort((a, b) => a.time - b.time)
}

export function mergeDualSeries(
  series1: UsageDataPoint[],
  series2: UsageDataPoint[],
  key1: string,
  key2: string
) {
  if (!series1 || !series2) return []
  const combined = new Map<
    number,
    { timestamp: string; time: number; [k: string]: unknown }
  >()

  series1.forEach((point) => {
    const time = new Date(point.timestamp).getTime()
    combined.set(time, {
      timestamp: new Date(time).toISOString(),
      time,
      [key1]: point.value,
    })
  })

  series2.forEach((point) => {
    const time = new Date(point.timestamp).getTime()
    const existing = combined.get(time) || {
      timestamp: new Date(time).toISOString(),
      time,
    }
    ;(existing as Record<string, unknown>)[key2] = point.value
    combined.set(time, existing)
  })

  return Array.from(combined.values()).sort((a, b) => a.time - b.time)
}

export function mergeMultiSeries(
  seriesMap: Record<string, UsageDataPoint[] | undefined>
) {
  const combined = new Map<
    number,
    { timestamp: string; time: number; [k: string]: unknown }
  >()

  for (const [key, points] of Object.entries(seriesMap)) {
    if (!points) continue
    for (const point of points) {
      const time = new Date(point.timestamp).getTime()
      const existing = combined.get(time) || {
        timestamp: new Date(time).toISOString(),
        time,
      }
      ;(existing as Record<string, unknown>)[key] = point.value
      combined.set(time, existing)
    }
  }

  return Array.from(combined.values()).sort((a, b) => a.time - b.time)
}

export function mergeNamedSeries(
  seriesList: NamedSeries[],
  transform?: (value: number) => number
) {
  const combined = new Map<
    number,
    { timestamp: string; time: number; [k: string]: unknown }
  >()

  seriesList.forEach((series, idx) => {
    const key = `s_${idx}`
    for (const point of series.data) {
      const time = new Date(point.timestamp).getTime()
      const existing = combined.get(time) || {
        timestamp: new Date(time).toISOString(),
        time,
      }
      ;(existing as Record<string, unknown>)[key] = transform
        ? transform(point.value)
        : point.value
      combined.set(time, existing)
    }
  })

  return Array.from(combined.values()).sort((a, b) => a.time - b.time)
}

interface ChartStateWrapperProps {
  title: string
  headerRight?: React.ReactNode
  isLoading?: boolean
  error?: Error | null
  isEmpty?: boolean
  cardClassName?: string
  contentClassName?: string
  emptyMessage?: string
  children: React.ReactNode
}

export function ChartStateWrapper({
  title,
  headerRight,
  isLoading,
  error,
  isEmpty,
  cardClassName = '@container/card',
  contentClassName = 'px-2 sm:px-6',
  emptyMessage,
  children,
}: ChartStateWrapperProps) {
  if (isLoading) {
    return (
      <Card className={cardClassName}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            {title}
          </CardTitle>
        </CardHeader>
        <CardContent className={contentClassName}>
          <div className="space-y-3">
            <Skeleton className="h-[250px] w-full" />
          </div>
        </CardContent>
      </Card>
    )
  }

  if (error) {
    return (
      <Card className={cardClassName}>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent className={contentClassName}>
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>{error.message}</AlertDescription>
          </Alert>
        </CardContent>
      </Card>
    )
  }

  if (isEmpty) {
    return (
      <Card className={cardClassName}>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent className={contentClassName}>
          <div className="flex h-[250px] w-full items-center justify-center text-sm text-muted-foreground">
            <p>{emptyMessage || `No ${title.toLowerCase()} data available`}</p>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className={cardClassName}>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="text-base font-medium">{title}</CardTitle>
        {headerRight && (
          <div className="flex items-center gap-3 text-xs text-muted-foreground font-mono tabular-nums">
            {headerRight}
          </div>
        )}
      </CardHeader>
      <CardContent className={contentClassName}>{children}</CardContent>
    </Card>
  )
}
