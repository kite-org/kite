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
  formatMemoryMB,
  getSeriesStats,
  isSameDay,
  mergeMultiSeries,
  toChartData,
} from './chart-utils'

interface SingleMetricChartProps {
  data: UsageDataPoint[]
  isLoading?: boolean
  error?: Error | null
  syncId?: string
}

export const CPUThrottlingChart = React.memo(
  ({ data, isLoading, error, syncId }: SingleMetricChartProps) => {
    const { t } = useTranslation()
    const chartData = React.useMemo(
      () =>
        toChartData(data, 'throttling', (v) => Math.max(0, Math.min(100, v))),
      [data]
    )
    const sameDay = React.useMemo(() => isSameDay(chartData), [chartData])
    const stats = React.useMemo(() => getSeriesStats(data), [data])
    const isAllZero = React.useMemo(
      () =>
        chartData.length > 0 &&
        chartData.every((d) => Number(d.throttling || 0) === 0),
      [chartData]
    )

    const chartConfig = React.useMemo(
      () =>
        ({
          throttling: {
            label: t('monitoring.cpuThrottling'),
            color: 'hsl(25, 90%, 52%)',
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
        title={t('monitoring.cpuThrottling')}
        headerRight={headerRight}
        isLoading={isLoading}
        error={error}
        isEmpty={!chartData || chartData.length === 0}
        emptyMessage={t('monitoring.noDataAvailable')}
      >
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-[220px] w-full"
        >
          <AreaChart data={chartData} syncId={syncId} syncMethod="value">
            <defs>
              <linearGradient id="fillCpuThrottle" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-throttling)"
                  stopOpacity={0.35}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-throttling)"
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
              domain={isAllZero ? [0, 100] : [0, 'auto']}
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
                        style={{ backgroundColor: 'var(--color-throttling)' }}
                      />
                      <span className="text-muted-foreground">
                        {t('monitoring.cpuThrottling')}
                      </span>
                    </div>,
                    <span
                      key="val"
                      className="font-mono font-medium tabular-nums ml-auto pl-3"
                    >
                      {Number(value).toFixed(2)}%
                    </span>,
                  ]}
                />
              }
            />
            <Area
              isAnimationActive={false}
              dataKey="throttling"
              type="monotone"
              fill="url(#fillCpuThrottle)"
              stroke="var(--color-throttling)"
              strokeWidth={2}
              dot={false}
            />
          </AreaChart>
        </ChartContainer>
      </ChartStateWrapper>
    )
  }
)

export const PodRestartsChart = React.memo(
  ({ data, isLoading, error, syncId }: SingleMetricChartProps) => {
    const { t } = useTranslation()
    const chartData = React.useMemo(
      () => toChartData(data, 'restarts', (v) => Math.max(0, Math.round(v))),
      [data]
    )
    const sameDay = React.useMemo(() => isSameDay(chartData), [chartData])
    const stats = React.useMemo(() => getSeriesStats(data), [data])

    const chartConfig = React.useMemo(
      () =>
        ({
          restarts: {
            label: t('monitoring.containerRestarts'),
            color: 'hsl(0, 72%, 51%)',
          },
        }) satisfies ChartConfig,
      [t]
    )

    const headerRight = stats ? (
      <span>
        {t('monitoring.total')}:{' '}
        <strong className="text-foreground">{Math.round(stats.current)}</strong>
      </span>
    ) : null

    return (
      <ChartStateWrapper
        title={t('monitoring.containerRestarts')}
        headerRight={headerRight}
        isLoading={isLoading}
        error={error}
        isEmpty={!chartData || chartData.length === 0}
        emptyMessage={t('monitoring.noDataAvailable')}
      >
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-[220px] w-full"
        >
          <AreaChart data={chartData} syncId={syncId} syncMethod="value">
            <defs>
              <linearGradient id="fillRestarts" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-restarts)"
                  stopOpacity={0.3}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-restarts)"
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
              domain={[0, (dataMax: number) => Math.max(1, dataMax)]}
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
                        style={{ backgroundColor: 'var(--color-restarts)' }}
                      />
                      <span className="text-muted-foreground">
                        {t('monitoring.containerRestarts')}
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
              dataKey="restarts"
              type="stepAfter"
              fill="url(#fillRestarts)"
              stroke="var(--color-restarts)"
              strokeWidth={2}
              dot={false}
            />
          </AreaChart>
        </ChartContainer>
      </ChartStateWrapper>
    )
  }
)

export const FilesystemUsageChart = React.memo(
  ({ data, isLoading, error, syncId }: SingleMetricChartProps) => {
    const { t } = useTranslation()
    const chartData = React.useMemo(
      () => toChartData(data, 'fsUsage', (v) => Math.max(0, v)),
      [data]
    )
    const sameDay = React.useMemo(() => isSameDay(chartData), [chartData])
    const stats = React.useMemo(() => getSeriesStats(data), [data])

    const chartConfig = React.useMemo(
      () =>
        ({
          fsUsage: {
            label: t('monitoring.filesystemUsage'),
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
    ) : null

    return (
      <ChartStateWrapper
        title={t('monitoring.filesystemUsage')}
        headerRight={headerRight}
        isLoading={isLoading}
        error={error}
        isEmpty={!chartData || chartData.length === 0}
        emptyMessage={t('monitoring.noDataAvailable')}
      >
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-[220px] w-full"
        >
          <AreaChart data={chartData} syncId={syncId} syncMethod="value">
            <defs>
              <linearGradient id="fillFsUsage" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-fsUsage)"
                  stopOpacity={0.35}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-fsUsage)"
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
              domain={[0, 'auto']}
              tickFormatter={(value) => formatMemoryMB(Number(value))}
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
                        style={{ backgroundColor: 'var(--color-fsUsage)' }}
                      />
                      <span className="text-muted-foreground">
                        {t('monitoring.filesystemUsage')}
                      </span>
                    </div>,
                    <span
                      key="val"
                      className="font-mono font-medium tabular-nums ml-auto pl-3"
                    >
                      {formatMemoryMB(Number(value))}
                    </span>,
                  ]}
                />
              }
            />
            <Area
              isAnimationActive={false}
              dataKey="fsUsage"
              type="monotone"
              fill="url(#fillFsUsage)"
              stroke="var(--color-fsUsage)"
              strokeWidth={2}
              dot={false}
            />
          </AreaChart>
        </ChartContainer>
      </ChartStateWrapper>
    )
  }
)

interface NetworkErrorsChartProps {
  dropsIn?: UsageDataPoint[]
  dropsOut?: UsageDataPoint[]
  errorsIn?: UsageDataPoint[]
  errorsOut?: UsageDataPoint[]
  isLoading?: boolean
  error?: Error | null
  syncId?: string
}

export const NetworkErrorsChart = React.memo(
  ({
    dropsIn,
    dropsOut,
    errorsIn,
    errorsOut,
    isLoading,
    error,
    syncId,
  }: NetworkErrorsChartProps) => {
    const { t } = useTranslation()
    const chartData = React.useMemo(
      () =>
        mergeMultiSeries({
          dropsIn,
          dropsOut,
          errorsIn,
          errorsOut,
        }),
      [dropsIn, dropsOut, errorsIn, errorsOut]
    )
    const sameDay = React.useMemo(() => isSameDay(chartData), [chartData])
    const isAllZero = React.useMemo(
      () =>
        chartData.length > 0 &&
        chartData.every(
          (d) =>
            Number(d.dropsIn || 0) === 0 &&
            Number(d.dropsOut || 0) === 0 &&
            Number(d.errorsIn || 0) === 0 &&
            Number(d.errorsOut || 0) === 0
        ),
      [chartData]
    )

    const chartConfig = React.useMemo(
      () =>
        ({
          dropsIn: {
            label: t('monitoring.dropsIn'),
            color: 'hsl(38, 92%, 50%)',
          },
          dropsOut: {
            label: t('monitoring.dropsOut'),
            color: 'hsl(25, 90%, 52%)',
          },
          errorsIn: {
            label: t('monitoring.errorsIn'),
            color: 'hsl(0, 72%, 51%)',
          },
          errorsOut: {
            label: t('monitoring.errorsOut'),
            color: 'hsl(330, 75%, 52%)',
          },
        }) satisfies ChartConfig,
      [t]
    )

    return (
      <ChartStateWrapper
        title={t('monitoring.networkDropsAndErrors')}
        isLoading={isLoading}
        error={error}
        isEmpty={!chartData || chartData.length === 0}
        emptyMessage={t('monitoring.noDataAvailable')}
      >
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-[220px] w-full"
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
              width={64}
              domain={isAllZero ? [0, 1] : [0, 'auto']}
              ticks={isAllZero ? [0] : undefined}
              tickFormatter={(value) => `${Number(value).toFixed(1)}/s`}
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
                        {Number(value).toFixed(2)}/s
                      </span>,
                    ]
                  }}
                />
              }
            />
            <Line
              isAnimationActive={false}
              dataKey="dropsIn"
              type="monotone"
              stroke="var(--color-dropsIn)"
              strokeWidth={2}
              dot={false}
            />
            <Line
              isAnimationActive={false}
              dataKey="dropsOut"
              type="monotone"
              stroke="var(--color-dropsOut)"
              strokeWidth={2}
              dot={false}
            />
            <Line
              isAnimationActive={false}
              dataKey="errorsIn"
              type="monotone"
              stroke="var(--color-errorsIn)"
              strokeWidth={2}
              dot={false}
            />
            <Line
              isAnimationActive={false}
              dataKey="errorsOut"
              type="monotone"
              stroke="var(--color-errorsOut)"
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
