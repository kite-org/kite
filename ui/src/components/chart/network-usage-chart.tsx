'use client'

import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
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
  formatBytes,
  getSeriesStats,
  isSameDay,
  mergeDualSeries,
} from './chart-utils'

interface NetworkUsageChartProps {
  networkIn: UsageDataPoint[]
  networkOut: UsageDataPoint[]
  isLoading?: boolean
  error?: Error | null
  syncId?: string
}

const NetworkUsageChart = React.memo((prop: NetworkUsageChartProps) => {
  const { t } = useTranslation()
  const { networkIn, networkOut, isLoading, error, syncId } = prop
  const chartConfig = React.useMemo(
    () =>
      ({
        networkIn: {
          label: t('monitoring.incoming'),
          color: 'oklch(0.55 0.20 145)',
        },
        networkOut: {
          label: t('monitoring.outgoing'),
          color: 'oklch(0.55 0.22 235)',
        },
      }) satisfies ChartConfig,
    [t]
  )

  const chartData = React.useMemo(() => {
    const outbound = networkOut.map((point) => ({
      ...point,
      value: -Math.abs(point.value),
    }))
    return mergeDualSeries(networkIn, outbound, 'networkIn', 'networkOut')
  }, [networkIn, networkOut])

  const sameDay = React.useMemo(() => isSameDay(chartData), [chartData])
  const inStats = React.useMemo(() => getSeriesStats(networkIn), [networkIn])
  const outStats = React.useMemo(() => getSeriesStats(networkOut), [networkOut])

  const isAllZero = React.useMemo(
    () =>
      chartData.length > 0 &&
      chartData.every(
        (d) => Number(d.networkIn || 0) === 0 && Number(d.networkOut || 0) === 0
      ),
    [chartData]
  )

  const headerRight =
    inStats || outStats ? (
      <>
        {inStats && (
          <span>
            {t('monitoring.incoming')}:{' '}
            <strong className="text-foreground">
              {formatBytes(inStats.current)}
            </strong>
          </span>
        )}
        {outStats && (
          <span>
            {t('monitoring.outgoing')}:{' '}
            <strong className="text-foreground">
              {formatBytes(outStats.current)}
            </strong>
          </span>
        )}
      </>
    ) : null

  return (
    <ChartStateWrapper
      title={t('monitoring.networkUsage')}
      headerRight={headerRight}
      isLoading={isLoading}
      error={error}
      isEmpty={
        !networkIn ||
        !networkOut ||
        (networkIn.length === 0 && networkOut.length === 0)
      }
      emptyMessage={t('monitoring.noNetworkUsageData')}
    >
      <ChartContainer
        config={chartConfig}
        className="aspect-auto h-[250px] w-full"
      >
        <AreaChart data={chartData} syncId={syncId} syncMethod="value">
          <defs>
            <linearGradient id="fillNetworkIn" x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="5%"
                stopColor="var(--color-networkIn)"
                stopOpacity={0.35}
              />
              <stop
                offset="95%"
                stopColor="var(--color-networkIn)"
                stopOpacity={0.02}
              />
            </linearGradient>
            <linearGradient id="fillNetworkOut" x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="5%"
                stopColor="var(--color-networkOut)"
                stopOpacity={0.02}
              />
              <stop
                offset="95%"
                stopColor="var(--color-networkOut)"
                stopOpacity={0.35}
              />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <ReferenceLine y={0} stroke="#888" strokeDasharray="2 2" />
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
            domain={isAllZero ? [-1024, 1024] : undefined}
            ticks={isAllZero ? [0] : undefined}
            tickFormatter={(value) => formatBytes(Math.abs(Number(value)))}
          />
          <ChartTooltip
            cursor={{ strokeDasharray: '3 3' }}
            content={
              <ChartTooltipContent
                labelFormatter={(value) => formatDate(value)}
                formatter={(value, name) => [
                  <div key="indicator" className="flex items-center gap-2">
                    <div
                      className="shrink-0 rounded-[2px] w-2 h-2"
                      style={{
                        backgroundColor:
                          chartConfig[name as keyof typeof chartConfig]
                            ?.color || '#666',
                      }}
                    />
                    <span className="text-muted-foreground">
                      {chartConfig[name as keyof typeof chartConfig]?.label ||
                        name}
                    </span>
                  </div>,
                  <span
                    key="val"
                    className="font-mono font-medium tabular-nums ml-auto pl-3"
                  >
                    {formatBytes(Math.abs(Number(value)))}
                  </span>,
                ]}
              />
            }
          />
          <Area
            isAnimationActive={false}
            dataKey="networkIn"
            type="monotone"
            fill="url(#fillNetworkIn)"
            stroke="var(--color-networkIn)"
            strokeWidth={2}
            dot={false}
          />
          <Area
            isAnimationActive={false}
            dataKey="networkOut"
            type="monotone"
            fill="url(#fillNetworkOut)"
            stroke="var(--color-networkOut)"
            strokeWidth={2}
            dot={false}
          />
          <ChartLegend content={<ChartLegendContent />} />
        </AreaChart>
      </ChartContainer>
    </ChartStateWrapper>
  )
})

export default NetworkUsageChart
