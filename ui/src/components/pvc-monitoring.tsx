'use client'

import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts'

import { CustomTimeRange, usePVCMetrics } from '@/lib/api'
import { formatChartXTicks, formatDate } from '@/lib/utils'
import {
  ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart'

import {
  ChartStateWrapper,
  formatStorageBytes,
  getSeriesStats,
  isSameDay,
  toChartData,
} from './chart/chart-utils'
import { MonitoringToolbar } from './monitoring-toolbar'

interface PVCMonitoringProps {
  namespace: string
  pvcName: string
}

export function PVCMonitoring({ namespace, pvcName }: PVCMonitoringProps) {
  const { t } = useTranslation()
  const [timeRange, setTimeRange] = useState('1h')
  const [customRange, setCustomRange] = useState<CustomTimeRange | undefined>(
    undefined
  )
  const [refreshInterval, setRefreshInterval] = useState(30 * 1000)

  const { data, isLoading, error, refetch, isFetching } = usePVCMetrics(
    namespace,
    pvcName,
    timeRange,
    { refreshInterval, customRange }
  )

  const usedData = useMemo(
    () => toChartData(data?.usedBytes || [], 'used', (v) => Math.max(0, v)),
    [data?.usedBytes]
  )
  const sameDay = useMemo(() => isSameDay(usedData), [usedData])
  const usedStats = useMemo(
    () => getSeriesStats(data?.usedBytes),
    [data?.usedBytes]
  )
  const capStats = useMemo(
    () => getSeriesStats(data?.capacityBytes),
    [data?.capacityBytes]
  )

  const capacityBytes = capStats?.current
  const usagePct =
    usedStats && capacityBytes && capacityBytes > 0
      ? (usedStats.current / capacityBytes) * 100
      : null

  const volumeChartConfig = useMemo(
    () =>
      ({
        used: {
          label: t('monitoring.volumeUsed'),
          color: 'hsl(220, 70%, 50%)',
        },
      }) satisfies ChartConfig,
    [t]
  )

  const inodesData = useMemo(
    () =>
      toChartData(data?.inodesUsed || [], 'inodesUsed', (v) =>
        Math.max(0, Math.round(v))
      ),
    [data?.inodesUsed]
  )
  const inodesSameDay = useMemo(() => isSameDay(inodesData), [inodesData])
  const inodesStats = useMemo(
    () => getSeriesStats(data?.inodesUsed),
    [data?.inodesUsed]
  )
  const inodesTotalStats = useMemo(
    () => getSeriesStats(data?.inodesTotal),
    [data?.inodesTotal]
  )

  const inodesChartConfig = useMemo(
    () =>
      ({
        inodesUsed: {
          label: t('monitoring.inodesUsed'),
          color: 'hsl(262, 70%, 55%)',
        },
      }) satisfies ChartConfig,
    [t]
  )

  return (
    <div className="space-y-6">
      <MonitoringToolbar
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
        customRange={customRange}
        onCustomRangeChange={setCustomRange}
        refreshInterval={refreshInterval}
        onRefreshIntervalChange={setRefreshInterval}
        onRefresh={() => refetch()}
        isFetching={isFetching}
      />

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <ChartStateWrapper
          title={t('monitoring.volumeUsage')}
          headerRight={
            usedStats ? (
              <>
                <span>
                  {t('monitoring.used')}:{' '}
                  <strong className="text-foreground">
                    {formatStorageBytes(usedStats.current)}
                  </strong>
                </span>
                {capacityBytes !== undefined && capacityBytes > 0 && (
                  <span>
                    {t('monitoring.capacity')}:{' '}
                    <strong className="text-foreground">
                      {formatStorageBytes(capacityBytes)}
                    </strong>
                    {usagePct !== null && ` (${usagePct.toFixed(1)}%)`}
                  </span>
                )}
              </>
            ) : null
          }
          isLoading={isLoading}
          error={error}
          isEmpty={usedData.length === 0}
          emptyMessage={t('monitoring.noVolumeUsageData')}
        >
          <ChartContainer
            config={volumeChartConfig}
            className="aspect-auto h-[250px] w-full"
          >
            <AreaChart data={usedData} syncId="pvc-usage" syncMethod="value">
              <defs>
                <linearGradient id="fillPvcUsed" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="5%"
                    stopColor="var(--color-used)"
                    stopOpacity={0.35}
                  />
                  <stop
                    offset="95%"
                    stopColor="var(--color-used)"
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
                domain={[0, capacityBytes ? capacityBytes * 1.05 : 'auto']}
                tickFormatter={(value) => formatStorageBytes(Number(value))}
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
                          style={{ backgroundColor: 'var(--color-used)' }}
                        />
                        <span className="text-muted-foreground">
                          {t('monitoring.volumeUsed')}
                        </span>
                      </div>,
                      <span
                        key="val"
                        className="font-mono font-medium tabular-nums ml-auto pl-3"
                      >
                        {formatStorageBytes(Number(value))}
                      </span>,
                    ]}
                  />
                }
              />
              {capacityBytes !== undefined && capacityBytes > 0 && (
                <ReferenceLine
                  y={capacityBytes}
                  stroke="hsl(0, 72%, 51%)"
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                  label={{
                    value: `${t('monitoring.capacity')} ${formatStorageBytes(capacityBytes)}`,
                    position: 'insideTopRight',
                    fill: 'hsl(0, 72%, 51%)',
                    fontSize: 11,
                  }}
                />
              )}
              <Area
                isAnimationActive={false}
                dataKey="used"
                type="monotone"
                fill="url(#fillPvcUsed)"
                stroke="var(--color-used)"
                strokeWidth={2}
                dot={false}
              />
            </AreaChart>
          </ChartContainer>
        </ChartStateWrapper>

        {(isLoading || inodesData.length > 0) && (
          <ChartStateWrapper
            title={t('monitoring.inodesUsage')}
            headerRight={
              inodesStats ? (
                <>
                  <span>
                    {t('monitoring.used')}:{' '}
                    <strong className="text-foreground">
                      {Math.round(inodesStats.current).toLocaleString()}
                    </strong>
                  </span>
                  {inodesTotalStats && inodesTotalStats.current > 0 && (
                    <span>
                      {t('monitoring.total')}:{' '}
                      <strong className="text-foreground">
                        {Math.round(inodesTotalStats.current).toLocaleString()}
                      </strong>
                    </span>
                  )}
                </>
              ) : null
            }
            isLoading={isLoading}
            error={error}
            isEmpty={inodesData.length === 0}
            emptyMessage={t('monitoring.noDataAvailable')}
          >
            <ChartContainer
              config={inodesChartConfig}
              className="aspect-auto h-[250px] w-full"
            >
              <AreaChart
                data={inodesData}
                syncId="pvc-usage"
                syncMethod="value"
              >
                <defs>
                  <linearGradient
                    id="fillInodesUsed"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop
                      offset="5%"
                      stopColor="var(--color-inodesUsed)"
                      stopOpacity={0.35}
                    />
                    <stop
                      offset="95%"
                      stopColor="var(--color-inodesUsed)"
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
                  tickFormatter={(value) =>
                    formatChartXTicks(value, inodesSameDay)
                  }
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  width={64}
                  allowDecimals={false}
                  domain={[0, 'auto']}
                />
                <ChartTooltip
                  cursor={{ strokeDasharray: '3 3' }}
                  content={
                    <ChartTooltipContent
                      labelFormatter={(value) => formatDate(value)}
                      formatter={(value) => [
                        <div
                          key="indicator"
                          className="flex items-center gap-2"
                        >
                          <div
                            className="shrink-0 rounded-[2px] w-2 h-2"
                            style={{
                              backgroundColor: 'var(--color-inodesUsed)',
                            }}
                          />
                          <span className="text-muted-foreground">
                            {t('monitoring.inodesUsed')}
                          </span>
                        </div>,
                        <span
                          key="val"
                          className="font-mono font-medium tabular-nums ml-auto pl-3"
                        >
                          {Math.round(Number(value)).toLocaleString()}
                        </span>,
                      ]}
                    />
                  }
                />
                <Area
                  isAnimationActive={false}
                  dataKey="inodesUsed"
                  type="monotone"
                  fill="url(#fillInodesUsed)"
                  stroke="var(--color-inodesUsed)"
                  strokeWidth={2}
                  dot={false}
                />
              </AreaChart>
            </ChartContainer>
          </ChartStateWrapper>
        )}
      </div>
    </div>
  )
}
