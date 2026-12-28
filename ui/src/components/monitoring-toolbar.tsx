import React, { useState } from 'react'
import { Calendar, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { CustomTimeRange } from '@/lib/api'
import { cn } from '@/lib/utils'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import { DateTimeRangePicker } from './date-time-range-picker'

const TIME_RANGES = [
  { value: '15m', short: '15m', labelKey: 'monitoring.last15Minutes' },
  { value: '30m', short: '30m', labelKey: 'monitoring.last30Minutes' },
  { value: '1h', short: '1h', labelKey: 'monitoring.lastHour' },
  { value: '6h', short: '6h', labelKey: 'monitoring.last6Hours' },
  { value: '24h', short: '24h', labelKey: 'monitoring.last24Hours' },
  { value: '7d', short: '7d', labelKey: 'monitoring.last7Days' },
] as const

function formatCompactRange(startIso: string, endIso: string): string {
  const s = new Date(startIso)
  const e = new Date(endIso)
  const pad = (n: number) => String(n).padStart(2, '0')
  const sameDay = s.toDateString() === e.toDateString()
  const fmtTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const fmtDateTime = (d: Date) =>
    `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${fmtTime(d)}`
  if (sameDay) {
    return `${fmtDateTime(s)} ~ ${fmtTime(e)}`
  }
  return `${fmtDateTime(s)} ~ ${fmtDateTime(e)}`
}

interface MonitoringToolbarProps {
  timeRange: string
  onTimeRangeChange: (value: string) => void
  customRange?: CustomTimeRange
  onCustomRangeChange?: (range: CustomTimeRange | undefined) => void
  refreshInterval: number
  onRefreshIntervalChange: (value: number) => void
  onRefresh: () => void
  isFetching?: boolean
  refreshIntervals?: number[]
  children?: React.ReactNode
}

export function MonitoringToolbar({
  timeRange,
  onTimeRangeChange,
  customRange,
  onCustomRangeChange,
  refreshInterval,
  onRefreshIntervalChange,
  onRefresh,
  isFetching,
  refreshIntervals = [0, 10 * 1000, 30 * 1000, 60 * 1000],
  children,
}: MonitoringToolbarProps) {
  const { t } = useTranslation()
  const [popoverOpen, setPopoverOpen] = useState(false)

  return (
    <div
      className={cn(
        'flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center',
        children ? 'sm:justify-between' : 'sm:justify-start'
      )}
    >
      {children && (
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {/* Time range segmented quick presets + custom range picker */}
        <div
          role="group"
          aria-label={t('monitoring.selectTimeRange')}
          className="inline-flex h-8 items-center rounded-md border bg-muted/50 p-0.5"
        >
          {TIME_RANGES.map((range) => {
            const active = !customRange && timeRange === range.value
            return (
              <button
                key={range.value}
                type="button"
                title={t(range.labelKey)}
                onClick={() => {
                  onCustomRangeChange?.(undefined)
                  onTimeRangeChange(range.value)
                }}
                className={cn(
                  'h-full rounded-sm px-2.5 text-xs font-medium transition-all',
                  active
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {range.short}
              </button>
            )
          })}

          {onCustomRangeChange && (
            <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  title={t('monitoring.customTimeRange')}
                  className={cn(
                    'inline-flex h-full items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium transition-all',
                    customRange
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Calendar className="h-3.5 w-3.5 shrink-0" />
                  {customRange && (
                    <span className="font-mono tabular-nums">
                      {formatCompactRange(customRange.start, customRange.end)}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-auto p-3">
                <DateTimeRangePicker
                  value={customRange}
                  onApply={(range) => {
                    onCustomRangeChange(range)
                    setPopoverOpen(false)
                  }}
                  onReset={() => {
                    onCustomRangeChange(undefined)
                    setPopoverOpen(false)
                  }}
                />
              </PopoverContent>
            </Popover>
          )}
        </div>

        {/* Joined refresh + auto-refresh interval split control */}
        <div className="inline-flex h-8 items-center rounded-md border bg-background shadow-xs">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isFetching}
            title={t('common.actions.refresh')}
            aria-label={t('common.actions.refresh')}
            className="inline-flex h-full items-center justify-center rounded-l-md border-r px-2.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          >
            <RefreshCw
              className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')}
            />
          </button>
          <Select
            value={customRange ? '0' : refreshInterval.toString()}
            disabled={Boolean(customRange)}
            onValueChange={(value) => onRefreshIntervalChange(Number(value))}
          >
            <SelectTrigger
              aria-label={t('monitoring.selectRefreshInterval')}
              className="h-full data-[size=default]:h-full w-auto gap-1.5 rounded-none rounded-r-md border-0 bg-transparent px-2.5 py-0 text-xs font-medium shadow-none"
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 shrink-0 rounded-full',
                  !customRange && refreshInterval > 0
                    ? 'bg-emerald-500'
                    : 'bg-muted-foreground/40'
                )}
              />
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {refreshIntervals.map((ms) => (
                <SelectItem key={ms} value={ms.toString()}>
                  {ms === 0 ? t('monitoring.refreshOffShort') : `${ms / 1000}s`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  )
}
