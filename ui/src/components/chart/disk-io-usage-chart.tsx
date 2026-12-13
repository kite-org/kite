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

interface DiskIOUsageChartProps {
  diskRead: UsageDataPoint[]
  diskWrite: UsageDataPoint[]
  isLoading?: boolean
  error?: Error | null
  syncId?: string
}

const DiskIOUsageChart = React.memo((prop: DiskIOUsageChartProps) => {
  const { t } = useTranslation()
  const { diskRead, diskWrite, isLoading, error, syncId } = prop

  const chartConfig = React.useMemo(
    () =>
      ({
        diskRead: {
          label: t('monitoring.read'),
          color: 'oklch(0.55 0.20 145)',
        },
        diskWrite: {
          label: t('monitoring.write'),
          color: 'oklch(0.55 0.22 235)',
        },
      }) satisfies ChartConfig,
    [t]
  )

  const chartData = React.useMemo(() => {
    const writes = diskWrite.map((point) => ({
      ...point,
      value: -Math.abs(point.value),
    }))
    return mergeDualSeries(diskRead, writes, 'diskRead', 'diskWrite')
  }, [diskRead, diskWrite])

  const sameDay = React.useMemo(() => isSameDay(chartData), [chartData])
  const readStats = React.useMemo(() => getSeriesStats(diskRead), [diskRead])
  const writeStats = React.useMemo(() => getSeriesStats(diskWrite), [diskWrite])

  const isAllZero = React.useMemo(
    () =>
      chartData.length > 0 &&
      chartData.every(
        (d) => Number(d.diskRead || 0) === 0 && Number(d.diskWrite || 0) === 0
      ),
    [chartData]
  )

  const headerRight =
    readStats || writeStats ? (
      <>
        {readStats && (
          <span>
            {t('monitoring.read')}:{' '}
            <strong className="text-foreground">
              {formatBytes(readStats.current)}
            </strong>
          </span>
        )}
        {writeStats && (
          <span>
            {t('monitoring.write')}:{' '}
            <strong className="text-foreground">
              {formatBytes(writeStats.current)}
            </strong>
          </span>
        )}
      </>
    ) : null

  return (
    <ChartStateWrapper
      title={t('monitoring.diskIOUsage')}
      headerRight={headerRight}
      isLoading={isLoading}
      error={error}
      isEmpty={
        !diskRead ||
        !diskWrite ||
        (diskRead.length === 0 && diskWrite.length === 0)
      }
      emptyMessage={t('monitoring.noDiskIOUsageData')}
    >
      <ChartContainer
        config={chartConfig}
        className="aspect-auto h-[250px] w-full"
      >
        <AreaChart data={chartData} syncId={syncId} syncMethod="value">
          <defs>
            <linearGradient id="fillDiskRead" x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="5%"
                stopColor="var(--color-diskRead)"
                stopOpacity={0.35}
              />
              <stop
                offset="95%"
                stopColor="var(--color-diskRead)"
                stopOpacity={0.02}
              />
            </linearGradient>
            <linearGradient id="fillDiskWrite" x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="5%"
                stopColor="var(--color-diskWrite)"
                stopOpacity={0.02}
              />
              <stop
                offset="95%"
                stopColor="var(--color-diskWrite)"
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
            dataKey="diskRead"
            type="monotone"
            fill="url(#fillDiskRead)"
            stroke="var(--color-diskRead)"
            strokeWidth={2}
            dot={false}
          />
          <Area
            isAnimationActive={false}
            dataKey="diskWrite"
            type="monotone"
            fill="url(#fillDiskWrite)"
            stroke="var(--color-diskWrite)"
            strokeWidth={2}
            dot={false}
          />
          <ChartLegend content={<ChartLegendContent />} />
        </AreaChart>
      </ChartContainer>
    </ChartStateWrapper>
  )
})

DiskIOUsageChart.displayName = 'DiskIOUsageChart'

export default DiskIOUsageChart
