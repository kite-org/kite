'use client'

import React from 'react'
import { useTranslation } from 'react-i18next'
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts'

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
} from './chart-utils'

interface ResourceUtilizationChartProps {
  cpu: UsageDataPoint[]
  memory: UsageDataPoint[]
  isLoading?: boolean
  error?: Error | null
  syncId?: string
}

const ResourceUtilizationChart = React.memo(
  (prop: ResourceUtilizationChartProps) => {
    const { t } = useTranslation()
    const { cpu, memory, isLoading, error, syncId } = prop

    const chartConfig = React.useMemo(
      () =>
        ({
          cpu: {
            label: t('common.fields.cpu'),
            color: 'hsl(220, 70%, 50%)',
          },
          memory: {
            label: t('common.fields.memory'),
            color: 'hsl(142, 65%, 45%)',
          },
        }) satisfies ChartConfig,
      [t]
    )

    const chartData = React.useMemo(
      () =>
        mergeMultiSeries({
          cpu: cpu.map((p) => ({ ...p, value: Math.max(0, p.value) })),
          memory: memory.map((p) => ({ ...p, value: Math.max(0, p.value) })),
        }),
      [cpu, memory]
    )

    const sameDay = React.useMemo(() => isSameDay(chartData), [chartData])
    const cpuStats = React.useMemo(() => getSeriesStats(cpu), [cpu])
    const memStats = React.useMemo(() => getSeriesStats(memory), [memory])

    const headerRight =
      cpuStats || memStats ? (
        <>
          {cpuStats && (
            <span>
              {t('common.fields.cpu')}:{' '}
              <strong className="text-foreground">
                {cpuStats.current.toFixed(1)}%
              </strong>
            </span>
          )}
          {memStats && (
            <span>
              {t('common.fields.memory')}:{' '}
              <strong className="text-foreground">
                {memStats.current.toFixed(1)}%
              </strong>
            </span>
          )}
        </>
      ) : null

    return (
      <ChartStateWrapper
        title={t('monitoring.resourceUtilization')}
        headerRight={headerRight}
        isLoading={isLoading}
        error={error}
        isEmpty={!cpu || !memory || (cpu.length === 0 && memory.length === 0)}
        emptyMessage={t('monitoring.noResourceUtilizationData')}
      >
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-[250px] w-full"
        >
          <AreaChart data={chartData} syncId={syncId} syncMethod="value">
            <defs>
              <linearGradient id="fillCpuUtil" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-cpu)"
                  stopOpacity={0.4}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-cpu)"
                  stopOpacity={0.08}
                />
              </linearGradient>
              <linearGradient id="fillMemoryUtil" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-memory)"
                  stopOpacity={0.4}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-memory)"
                  stopOpacity={0.08}
                />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="timestamp"
              tickLine={false}
              axisLine={{ stroke: 'var(--border)' }}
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
              domain={[
                0,
                (dataMax: number) =>
                  dataMax > 100
                    ? Math.ceil(dataMax / 10) * 10
                    : Math.min(
                        100,
                        Math.max(10, Math.ceil((dataMax * 1.2) / 10) * 10)
                      ),
              ]}
              tickFormatter={(value) => `${Number(value).toFixed(0)}%`}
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
                        {Number(value).toFixed(1)}%
                      </span>,
                    ]
                  }}
                />
              }
            />
            <Area
              isAnimationActive={false}
              dataKey="cpu"
              type="monotone"
              fill="url(#fillCpuUtil)"
              stroke="var(--color-cpu)"
              strokeWidth={2}
              dot={false}
            />
            <Area
              isAnimationActive={false}
              dataKey="memory"
              type="monotone"
              fill="url(#fillMemoryUtil)"
              stroke="var(--color-memory)"
              strokeWidth={2}
              dot={false}
            />
            <ChartLegend content={<ChartLegendContent />} />
          </AreaChart>
        </ChartContainer>
      </ChartStateWrapper>
    )
  }
)

export default ResourceUtilizationChart
