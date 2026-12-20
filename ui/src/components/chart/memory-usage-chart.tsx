'use client'

import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts'

import { NamedSeries, UsageDataPoint } from '@/types/api'
import { formatChartXTicks, formatDate } from '@/lib/utils'

import {
  ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '../ui/chart'
import {
  ChartStateWrapper,
  formatMemoryMB,
  getSeriesStats,
  isSameDay,
  mergeMultiSeries,
  mergeNamedSeries,
  SERIES_COLORS,
} from './chart-utils'

interface MemoryUsageChartProps {
  data: UsageDataPoint[]
  memoryRss?: UsageDataPoint[]
  memoryCache?: UsageDataPoint[]
  podSeries?: NamedSeries[]
  requestMB?: number
  limitMB?: number
  isLoading?: boolean
  error?: Error | null
  syncId?: string
}

const MemoryUsageChart = React.memo((prop: MemoryUsageChartProps) => {
  const { t } = useTranslation()
  const {
    data,
    memoryRss,
    memoryCache,
    podSeries,
    requestMB,
    limitMB,
    isLoading,
    error,
    syncId,
  } = prop

  const [showThresholds, setShowThresholds] = React.useState(false)
  const showPerPod = Boolean(podSeries && podSeries.length > 0)
  const hasThresholds = Boolean(
    !showPerPod &&
    ((requestMB !== undefined && requestMB > 0) ||
      (limitMB !== undefined && limitMB > 0))
  )
  const hasBreakdown = Boolean(
    !showPerPod &&
    ((memoryRss && memoryRss.length > 0) ||
      (memoryCache && memoryCache.length > 0))
  )

  const chartData = React.useMemo(() => {
    if (showPerPod && podSeries) {
      return mergeNamedSeries(podSeries, (v) => Math.max(0, v))
    }
    return mergeMultiSeries({
      memory: data.map((p) => ({ ...p, value: Math.max(0, p.value) })),
      ...(memoryRss && memoryRss.length > 0
        ? {
            memoryRss: memoryRss.map((p) => ({
              ...p,
              value: Math.max(0, p.value),
            })),
          }
        : {}),
      ...(memoryCache && memoryCache.length > 0
        ? {
            memoryCache: memoryCache.map((p) => ({
              ...p,
              value: Math.max(0, p.value),
            })),
          }
        : {}),
    })
  }, [data, memoryRss, memoryCache, showPerPod, podSeries])

  const sameDay = React.useMemo(() => isSameDay(chartData), [chartData])
  const stats = React.useMemo(() => getSeriesStats(data), [data])

  const chartConfig = React.useMemo(() => {
    if (showPerPod && podSeries) {
      const cfg: ChartConfig = {}
      podSeries.forEach((s, idx) => {
        cfg[`s_${idx}`] = {
          label: s.name,
          color: SERIES_COLORS[idx % SERIES_COLORS.length],
        }
      })
      return cfg
    }
    return {
      memory: {
        label: t('monitoring.memoryWorkingSet'),
        theme: {
          light: 'hsl(142, 65%, 45%)',
          dark: 'hsl(150, 75%, 55%)',
        },
      },
      memoryRss: {
        label: 'RSS',
        theme: {
          light: 'hsl(220, 70%, 50%)',
          dark: 'hsl(210, 80%, 60%)',
        },
      },
      memoryCache: {
        label: t('monitoring.memoryCache'),
        theme: {
          light: 'hsl(38, 85%, 50%)',
          dark: 'hsl(38, 85%, 60%)',
        },
      },
    } satisfies ChartConfig
  }, [showPerPod, podSeries, t])

  const yDomainMax = React.useMemo(() => {
    if (showPerPod || !showThresholds || !hasThresholds) return undefined
    const vals: number[] = []
    if (stats?.max != null) vals.push(stats.max)
    if (requestMB && requestMB > 0) vals.push(requestMB)
    if (limitMB && limitMB > 0) vals.push(limitMB)
    const maxVal = vals.length > 0 ? Math.max(...vals) : 0
    return maxVal > 0 ? maxVal * 1.1 : undefined
  }, [showPerPod, showThresholds, hasThresholds, stats, requestMB, limitMB])

  const headerRight =
    stats || hasThresholds ? (
      <>
        {stats && (
          <>
            <span>
              {t('monitoring.current')}:{' '}
              <strong className="text-foreground">
                {formatMemoryMB(stats.current)}
              </strong>
            </span>
            <span>
              {t('monitoring.peak')}:{' '}
              <strong className="text-foreground">
                {formatMemoryMB(stats.max)}
              </strong>
            </span>
          </>
        )}
        {hasThresholds && (
          <button
            type="button"
            onClick={() => setShowThresholds((v) => !v)}
            title={t('monitoring.toggleQuotaLines')}
            className={`inline-flex items-center gap-2 rounded border px-1.5 py-0.5 transition-colors hover:bg-muted ${
              showThresholds ? 'border-border' : 'border-dashed opacity-50'
            }`}
          >
            {requestMB !== undefined && requestMB > 0 && (
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                Req {formatMemoryMB(requestMB)}
              </span>
            )}
            {limitMB !== undefined && limitMB > 0 && (
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                Lim {formatMemoryMB(limitMB)}
              </span>
            )}
          </button>
        )}
      </>
    ) : null

  return (
    <ChartStateWrapper
      title={t('monitoring.memoryUsage')}
      headerRight={headerRight}
      isLoading={isLoading}
      error={error}
      isEmpty={!chartData || chartData.length === 0}
      emptyMessage={t('monitoring.noMemoryUsageData')}
    >
      <ChartContainer
        config={chartConfig}
        className="aspect-auto h-[250px] w-full"
      >
        {showPerPod && podSeries ? (
          <LineChart data={chartData} syncId={syncId} syncMethod="value">
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="timestamp"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={32}
              allowDataOverflow={true}
              tickFormatter={(value) => formatChartXTicks(value, sameDay)}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              width={72}
              domain={yDomainMax ? [0, yDomainMax] : [0, 'auto']}
              tickFormatter={(value) => formatMemoryMB(Number(value))}
            />
            <ChartTooltip
              cursor={{ strokeDasharray: '3 3' }}
              content={
                <ChartTooltipContent
                  labelFormatter={(value) => formatDate(value)}
                  formatter={(value, name) => {
                    const cfg = chartConfig[name as keyof typeof chartConfig]
                    return [
                      <div key="indicator" className="flex items-center gap-2">
                        <div
                          className="shrink-0 rounded-[2px] w-2 h-2"
                          style={{ backgroundColor: cfg?.color || '#666' }}
                        />
                        <span className="text-muted-foreground">
                          {cfg?.label || name}
                        </span>
                      </div>,
                      <span
                        key="val"
                        className="font-mono font-medium tabular-nums ml-auto pl-3"
                      >
                        {formatMemoryMB(Number(value))}
                      </span>,
                    ]
                  }}
                />
              }
            />
            {podSeries.map((_, idx) => (
              <Line
                key={`s_${idx}`}
                isAnimationActive={false}
                dataKey={`s_${idx}`}
                type="monotone"
                stroke={`var(--color-s_${idx})`}
                strokeWidth={2}
                dot={false}
              />
            ))}
            <ChartLegend
              content={<ChartLegendContent className="flex-wrap" />}
            />
          </LineChart>
        ) : (
          <AreaChart data={chartData} syncId={syncId} syncMethod="value">
            <defs>
              <linearGradient id="fillMemoryUsage" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-memory)"
                  stopOpacity={0.35}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-memory)"
                  stopOpacity={0.02}
                />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="timestamp"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={32}
              allowDataOverflow={true}
              tickFormatter={(value) => formatChartXTicks(value, sameDay)}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              width={72}
              domain={yDomainMax ? [0, yDomainMax] : [0, 'auto']}
              tickFormatter={(value) => formatMemoryMB(Number(value))}
            />
            <ChartTooltip
              cursor={{ strokeDasharray: '3 3' }}
              content={
                <ChartTooltipContent
                  labelFormatter={(value) => formatDate(value)}
                  formatter={(value, name) => {
                    const cfg = chartConfig[name as keyof typeof chartConfig]
                    const colorVar = `var(--color-${name})`
                    return [
                      <div key="indicator" className="flex items-center gap-2">
                        <div
                          className="shrink-0 rounded-[2px] w-2 h-2"
                          style={{ backgroundColor: colorVar }}
                        />
                        <span className="text-muted-foreground">
                          {cfg?.label || name}
                        </span>
                      </div>,
                      <span
                        key="val"
                        className="font-mono font-medium tabular-nums ml-auto pl-3"
                      >
                        {formatMemoryMB(Number(value))}
                      </span>,
                    ]
                  }}
                />
              }
            />
            {showThresholds && requestMB !== undefined && requestMB > 0 && (
              <ReferenceLine
                y={requestMB}
                ifOverflow="extendDomain"
                stroke="hsl(38, 92%, 50%)"
                strokeDasharray="4 4"
                strokeWidth={1.5}
                label={{
                  value: `${t('monitoring.requests')} ${formatMemoryMB(requestMB)}`,
                  position: 'insideTopRight',
                  fill: 'hsl(38, 92%, 45%)',
                  fontSize: 11,
                }}
              />
            )}
            {showThresholds && limitMB !== undefined && limitMB > 0 && (
              <ReferenceLine
                y={limitMB}
                ifOverflow="extendDomain"
                stroke="hsl(0, 72%, 51%)"
                strokeDasharray="4 4"
                strokeWidth={1.5}
                label={{
                  value: `${t('monitoring.limits')} ${formatMemoryMB(limitMB)}`,
                  position: 'insideTopRight',
                  fill: 'hsl(0, 72%, 51%)',
                  fontSize: 11,
                }}
              />
            )}
            <Area
              isAnimationActive={false}
              dataKey="memory"
              type="monotone"
              fill="url(#fillMemoryUsage)"
              stroke="var(--color-memory)"
              strokeWidth={2}
              dot={false}
            />
            {memoryRss && memoryRss.length > 0 && (
              <Area
                isAnimationActive={false}
                dataKey="memoryRss"
                type="monotone"
                fill="none"
                stroke="var(--color-memoryRss)"
                strokeWidth={1.5}
                strokeDasharray="3 3"
                dot={false}
              />
            )}
            {memoryCache && memoryCache.length > 0 && (
              <Area
                isAnimationActive={false}
                dataKey="memoryCache"
                type="monotone"
                fill="none"
                stroke="var(--color-memoryCache)"
                strokeWidth={1.5}
                strokeDasharray="2 2"
                dot={false}
              />
            )}
            {hasBreakdown && <ChartLegend content={<ChartLegendContent />} />}
          </AreaChart>
        )}
      </ChartContainer>
    </ChartStateWrapper>
  )
})

export default MemoryUsageChart
