'use client'

import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from 'recharts'

import { UsageDataPoint } from '@/types/api'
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
  getSeriesStats,
  isSameDay,
  mergeMultiSeries,
  toChartData,
} from './chart-utils'

interface NodeLoadChartProps {
  load1?: UsageDataPoint[]
  load5?: UsageDataPoint[]
  load15?: UsageDataPoint[]
  isLoading?: boolean
  error?: Error | null
  syncId?: string
}

export const NodeLoadChart = React.memo(
  ({ load1, load5, load15, isLoading, error, syncId }: NodeLoadChartProps) => {
    const { t } = useTranslation()
    const chartData = React.useMemo(
      () => mergeMultiSeries({ load1, load5, load15 }),
      [load1, load5, load15]
    )
    const sameDay = React.useMemo(() => isSameDay(chartData), [chartData])
    const stats1 = React.useMemo(() => getSeriesStats(load1), [load1])

    const chartConfig = React.useMemo(
      () =>
        ({
          load1: { label: '1m', color: 'hsl(220, 70%, 50%)' },
          load5: { label: '5m', color: 'hsl(142, 65%, 45%)' },
          load15: { label: '15m', color: 'hsl(28, 85%, 52%)' },
        }) satisfies ChartConfig,
      []
    )

    const headerRight = stats1 ? (
      <span>
        {t('monitoring.current')} (1m):{' '}
        <strong className="text-foreground">{stats1.current.toFixed(2)}</strong>
      </span>
    ) : null

    return (
      <ChartStateWrapper
        title={t('monitoring.loadAverage')}
        headerRight={headerRight}
        isLoading={isLoading}
        error={error}
        isEmpty={!chartData || chartData.length === 0}
        emptyMessage={t('monitoring.noDataAvailable')}
      >
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-[250px] w-full"
        >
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
              width={48}
              domain={[0, 'auto']}
              tickFormatter={(value) => Number(value).toFixed(1)}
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
                          Load {cfg?.label || name}
                        </span>
                      </div>,
                      <span
                        key="val"
                        className="font-mono font-medium tabular-nums ml-auto pl-3"
                      >
                        {Number(value).toFixed(2)}
                      </span>,
                    ]
                  }}
                />
              }
            />
            <Line
              isAnimationActive={false}
              dataKey="load1"
              type="monotone"
              stroke="var(--color-load1)"
              strokeWidth={2}
              dot={false}
            />
            <Line
              isAnimationActive={false}
              dataKey="load5"
              type="monotone"
              stroke="var(--color-load5)"
              strokeWidth={2}
              dot={false}
            />
            <Line
              isAnimationActive={false}
              dataKey="load15"
              type="monotone"
              stroke="var(--color-load15)"
              strokeWidth={2}
              dot={false}
            />
            <ChartLegend content={<ChartLegendContent />} />
          </LineChart>
        </ChartContainer>
      </ChartStateWrapper>
    )
  }
)

interface NodePercentChartProps {
  data?: UsageDataPoint[]
  isLoading?: boolean
  error?: Error | null
  syncId?: string
}

export const NodeDiskUsageChart = React.memo(
  ({ data = [], isLoading, error, syncId }: NodePercentChartProps) => {
    const { t } = useTranslation()
    const chartData = React.useMemo(
      () =>
        toChartData(data, 'diskUsage', (v) => Math.max(0, Math.min(100, v))),
      [data]
    )
    const sameDay = React.useMemo(() => isSameDay(chartData), [chartData])
    const stats = React.useMemo(() => getSeriesStats(data), [data])

    const chartConfig = React.useMemo(
      () =>
        ({
          diskUsage: {
            label: t('monitoring.diskUsage'),
            color: 'hsl(262, 70%, 55%)',
          },
        }) satisfies ChartConfig,
      [t]
    )

    const headerRight = stats ? (
      <>
        <span>
          {t('monitoring.current')}:{' '}
          <strong className="text-foreground">
            {stats.current.toFixed(1)}%
          </strong>
        </span>
        <span>
          {t('monitoring.peak')}:{' '}
          <strong className="text-foreground">{stats.max.toFixed(1)}%</strong>
        </span>
      </>
    ) : null

    return (
      <ChartStateWrapper
        title={t('monitoring.diskUsage')}
        headerRight={headerRight}
        isLoading={isLoading}
        error={error}
        isEmpty={!chartData || chartData.length === 0}
        emptyMessage={t('monitoring.noDataAvailable')}
      >
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-[250px] w-full"
        >
          <AreaChart data={chartData} syncId={syncId} syncMethod="value">
            <defs>
              <linearGradient id="fillNodeDisk" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-diskUsage)"
                  stopOpacity={0.35}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-diskUsage)"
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
              width={56}
              domain={[0, 100]}
              tickFormatter={(value) => `${Number(value).toFixed(0)}%`}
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
                        style={{ backgroundColor: 'var(--color-diskUsage)' }}
                      />
                      <span className="text-muted-foreground">
                        {t('monitoring.diskUsage')}
                      </span>
                    </div>,
                    <span
                      key="val"
                      className="font-mono font-medium tabular-nums ml-auto pl-3"
                    >
                      {Number(value).toFixed(1)}%
                    </span>,
                  ]}
                />
              }
            />
            <Area
              isAnimationActive={false}
              dataKey="diskUsage"
              type="monotone"
              fill="url(#fillNodeDisk)"
              stroke="var(--color-diskUsage)"
              strokeWidth={2}
              dot={false}
            />
          </AreaChart>
        </ChartContainer>
      </ChartStateWrapper>
    )
  }
)

export const NodePodCountChart = React.memo(
  ({ data = [], isLoading, error, syncId }: NodePercentChartProps) => {
    const { t } = useTranslation()
    const chartData = React.useMemo(
      () => toChartData(data, 'podCount', (v) => Math.max(0, Math.round(v))),
      [data]
    )
    const sameDay = React.useMemo(() => isSameDay(chartData), [chartData])
    const stats = React.useMemo(() => getSeriesStats(data), [data])

    const chartConfig = React.useMemo(
      () =>
        ({
          podCount: {
            label: t('monitoring.podCount'),
            color: 'hsl(190, 75%, 42%)',
          },
        }) satisfies ChartConfig,
      [t]
    )

    const headerRight = stats ? (
      <>
        <span>
          {t('monitoring.current')}:{' '}
          <strong className="text-foreground">
            {Math.round(stats.current)}
          </strong>
        </span>
        <span>
          {t('monitoring.peak')}:{' '}
          <strong className="text-foreground">{Math.round(stats.max)}</strong>
        </span>
      </>
    ) : null

    return (
      <ChartStateWrapper
        title={t('monitoring.podCount')}
        headerRight={headerRight}
        isLoading={isLoading}
        error={error}
        isEmpty={!chartData || chartData.length === 0}
        emptyMessage={t('monitoring.noDataAvailable')}
      >
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-[250px] w-full"
        >
          <AreaChart data={chartData} syncId={syncId} syncMethod="value">
            <defs>
              <linearGradient id="fillPodCount" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-podCount)"
                  stopOpacity={0.35}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-podCount)"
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
              width={48}
              allowDecimals={false}
              domain={[0, 'auto']}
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
                        style={{ backgroundColor: 'var(--color-podCount)' }}
                      />
                      <span className="text-muted-foreground">
                        {t('monitoring.podCount')}
                      </span>
                    </div>,
                    <span
                      key="val"
                      className="font-mono font-medium tabular-nums ml-auto pl-3"
                    >
                      {Math.round(Number(value))}
                    </span>,
                  ]}
                />
              }
            />
            <Area
              isAnimationActive={false}
              dataKey="podCount"
              type="stepAfter"
              fill="url(#fillPodCount)"
              stroke="var(--color-podCount)"
              strokeWidth={2}
              dot={false}
            />
          </AreaChart>
        </ChartContainer>
      </ChartStateWrapper>
    )
  }
)
