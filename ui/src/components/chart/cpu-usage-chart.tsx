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
  formatCPU,
  getSeriesStats,
  isSameDay,
  mergeNamedSeries,
  SERIES_COLORS,
  toChartData,
} from './chart-utils'

interface CpuUsageChartProps {
  data: UsageDataPoint[]
  podSeries?: NamedSeries[]
  requestCores?: number
  limitCores?: number
  isLoading?: boolean
  error?: Error | null
  syncId?: string
}

const CPUUsageChart = React.memo((prop: CpuUsageChartProps) => {
  const { t } = useTranslation()
  const {
    data,
    podSeries,
    requestCores,
    limitCores,
    isLoading,
    error,
    syncId,
  } = prop

  const [showThresholds, setShowThresholds] = React.useState(false)
  const showPerPod = Boolean(podSeries && podSeries.length > 0)
  const hasThresholds = Boolean(
    !showPerPod &&
    ((requestCores !== undefined && requestCores > 0) ||
      (limitCores !== undefined && limitCores > 0))
  )

  const chartData = React.useMemo(() => toChartData(data, 'cpu'), [data])
  const perPodData = React.useMemo(
    () => (showPerPod && podSeries ? mergeNamedSeries(podSeries) : []),
    [showPerPod, podSeries]
  )
  const activeData = showPerPod ? perPodData : chartData
  const sameDay = React.useMemo(() => isSameDay(activeData), [activeData])
  const stats = React.useMemo(() => getSeriesStats(data), [data])

  const cpuChartConfig = React.useMemo(() => {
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
      cpu: {
        label: t('common.fields.cpu'),
        theme: {
          light: 'hsl(220, 70%, 50%)',
          dark: 'hsl(210, 80%, 60%)',
        },
      },
    } satisfies ChartConfig
  }, [showPerPod, podSeries, t])

  const yDomainMax = React.useMemo(() => {
    const vals: number[] = []
    if (!showPerPod) {
      if (stats?.max != null) vals.push(stats.max)
      if (showThresholds) {
        if (requestCores && requestCores > 0) vals.push(requestCores)
        if (limitCores && limitCores > 0) vals.push(limitCores)
      }
    } else if (podSeries) {
      for (const s of podSeries) {
        for (const p of s.data) vals.push(p.value)
      }
    }
    const maxVal =
      vals.length > 0 ? vals.reduce((max, v) => Math.max(max, v), -Infinity) : 0
    if (maxVal === 0) return 0.01
    if (!showPerPod && showThresholds && hasThresholds) {
      return maxVal * 1.1
    }
    return undefined
  }, [
    showPerPod,
    showThresholds,
    hasThresholds,
    stats,
    requestCores,
    limitCores,
    podSeries,
  ])

  const headerRight =
    stats || hasThresholds ? (
      <>
        {stats && (
          <>
            <span>
              {t('monitoring.current')}:{' '}
              <strong className="text-foreground">
                {formatCPU(stats.current)}
              </strong>
            </span>
            <span>
              {t('monitoring.peak')}:{' '}
              <strong className="text-foreground">
                {formatCPU(stats.max)}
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
            {requestCores !== undefined && requestCores > 0 && (
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                Req {formatCPU(requestCores)}
              </span>
            )}
            {limitCores !== undefined && limitCores > 0 && (
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                Lim {formatCPU(limitCores)}
              </span>
            )}
          </button>
        )}
      </>
    ) : null

  return (
    <ChartStateWrapper
      title={t('monitoring.cpuUsage')}
      headerRight={headerRight}
      isLoading={isLoading}
      error={error}
      isEmpty={!activeData || activeData.length === 0}
      emptyMessage={t('monitoring.noCpuUsageData')}
    >
      <ChartContainer
        config={cpuChartConfig}
        className="aspect-auto h-[250px] w-full"
      >
        {showPerPod && podSeries ? (
          <LineChart data={perPodData} syncId={syncId} syncMethod="value">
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
              width={64}
              domain={yDomainMax ? [0, yDomainMax] : [0, 'auto']}
              tickFormatter={(value) => formatCPU(Number(value))}
            />
            <ChartTooltip
              cursor={{ strokeDasharray: '3 3' }}
              content={
                <ChartTooltipContent
                  labelFormatter={(value) => formatDate(value)}
                  formatter={(value, name) => {
                    const cfg =
                      cpuChartConfig[name as keyof typeof cpuChartConfig]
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
                        {formatCPU(Number(value))}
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
              <linearGradient id="fillCpuUsage" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-cpu)"
                  stopOpacity={0.35}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-cpu)"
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
              width={64}
              domain={yDomainMax ? [0, yDomainMax] : [0, 'auto']}
              tickFormatter={(value) => formatCPU(Number(value))}
            />
            <ChartTooltip
              cursor={{ strokeDasharray: '3 3' }}
              content={
                <ChartTooltipContent
                  labelFormatter={(value) => formatDate(value)}
                  formatter={(value) => [
                    <div key="indicator" className="flex items-center gap-2">
                      <div
                        className="shrink-0 rounded-[2px] w-2 h-2"
                        style={{ backgroundColor: 'var(--color-cpu)' }}
                      />
                      <span className="text-muted-foreground">
                        {t('common.fields.cpu')}
                      </span>
                    </div>,
                    <span
                      key="val"
                      className="font-mono font-medium tabular-nums ml-auto pl-3"
                    >
                      {formatCPU(Number(value))}
                    </span>,
                  ]}
                />
              }
            />
            {showThresholds &&
              requestCores !== undefined &&
              requestCores > 0 && (
                <ReferenceLine
                  y={requestCores}
                  ifOverflow="extendDomain"
                  stroke="hsl(38, 92%, 50%)"
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                  label={{
                    value: `${t('monitoring.requests')} ${formatCPU(requestCores)}`,
                    position: 'insideTopRight',
                    fill: 'hsl(38, 92%, 45%)',
                    fontSize: 11,
                  }}
                />
              )}
            {showThresholds && limitCores !== undefined && limitCores > 0 && (
              <ReferenceLine
                y={limitCores}
                ifOverflow="extendDomain"
                stroke="hsl(0, 72%, 51%)"
                strokeDasharray="4 4"
                strokeWidth={1.5}
                label={{
                  value: `${t('monitoring.limits')} ${formatCPU(limitCores)}`,
                  position: 'insideTopRight',
                  fill: 'hsl(0, 72%, 51%)',
                  fontSize: 11,
                }}
              />
            )}
            <Area
              isAnimationActive={false}
              dataKey="cpu"
              type="monotone"
              fill="url(#fillCpuUsage)"
              stroke="var(--color-cpu)"
              strokeWidth={2}
              dot={false}
            />
          </AreaChart>
        )}
      </ChartContainer>
    </ChartStateWrapper>
  )
})

export default CPUUsageChart
