import { useMemo, useState } from 'react'
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isAfter,
  isBefore,
  isSameDay,
  isSameMonth,
  isToday,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { CustomTimeRange } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

interface DateTimeRangePickerProps {
  value?: CustomTimeRange
  onApply: (range: CustomTimeRange) => void
  onReset?: () => void
}

const WEEKDAYS_EN = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六']

function clampTimePart(raw: string, max: number, fallback: number): number {
  const n = parseInt(raw, 10)
  if (Number.isNaN(n)) return fallback
  return Math.max(0, Math.min(max, n))
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function DateTimeRangePicker({
  value,
  onApply,
  onReset,
}: DateTimeRangePickerProps) {
  const { t, i18n } = useTranslation()
  const isZh = i18n.language.startsWith('zh')

  const initialEnd = useMemo(
    () => (value ? new Date(value.end) : new Date()),
    [value]
  )
  const initialStart = useMemo(
    () =>
      value
        ? new Date(value.start)
        : new Date(initialEnd.getTime() - 60 * 60 * 1000),
    [value, initialEnd]
  )

  const [viewMonth, setViewMonth] = useState<Date>(() =>
    startOfMonth(initialEnd)
  )
  const [startDate, setStartDate] = useState<Date>(() =>
    startOfDay(initialStart)
  )
  const [endDate, setEndDate] = useState<Date | null>(() =>
    startOfDay(initialEnd)
  )
  const [startHour, setStartHour] = useState(() =>
    pad2(initialStart.getHours())
  )
  const [startMin, setStartMin] = useState(() =>
    pad2(initialStart.getMinutes())
  )
  const [endHour, setEndHour] = useState(() => pad2(initialEnd.getHours()))
  const [endMin, setEndMin] = useState(() => pad2(initialEnd.getMinutes()))
  const [error, setError] = useState('')

  const today = useMemo(() => startOfDay(new Date()), [])

  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(viewMonth))
    const end = endOfWeek(endOfMonth(viewMonth))
    return eachDayOfInterval({ start, end })
  }, [viewMonth])

  const handleDayClick = (day: Date) => {
    setError('')
    // Start a new range if both ends are already selected or clicking before startDate
    if (endDate !== null || isBefore(day, startDate)) {
      setStartDate(day)
      setEndDate(null)
    } else {
      setEndDate(day)
    }
  }

  const effectiveEndDate = endDate ?? startDate

  const handleApply = () => {
    const sh = clampTimePart(startHour, 23, 0)
    const sm = clampTimePart(startMin, 59, 0)
    const eh = clampTimePart(endHour, 23, 23)
    const em = clampTimePart(endMin, 59, 59)

    const start = new Date(startDate)
    start.setHours(sh, sm, 0, 0)

    const end = new Date(effectiveEndDate)
    end.setHours(eh, em, 0, 0)

    if (end.getTime() <= start.getTime()) {
      setError(t('monitoring.endMustBeAfterStart'))
      return
    }
    if (end.getTime() - start.getTime() > 30 * 24 * 60 * 60 * 1000) {
      setError(t('monitoring.maxTimeRangeExceeded'))
      return
    }

    setError('')
    onApply({
      start: start.toISOString(),
      end: end.toISOString(),
    })
  }

  const weekdays = isZh ? WEEKDAYS_ZH : WEEKDAYS_EN

  return (
    <div className="w-[300px] select-none space-y-3">
      {/* Month header */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => setViewMonth((m) => subMonths(m, 1))}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="text-sm font-medium tabular-nums">
          {isZh
            ? format(viewMonth, 'yyyy年 M月')
            : format(viewMonth, 'MMMM yyyy')}
        </div>
        <button
          type="button"
          aria-label="Next month"
          disabled={!isBefore(startOfMonth(viewMonth), startOfMonth(today))}
          onClick={() => setViewMonth((m) => addMonths(m, 1))}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {/* Calendar grid */}
      <div className="space-y-1">
        <div className="grid grid-cols-7 text-center">
          {weekdays.map((wd) => (
            <div
              key={wd}
              className="py-1 text-[11px] font-medium text-muted-foreground"
            >
              {wd}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-y-0.5 text-center">
          {days.map((day) => {
            const inMonth = isSameMonth(day, viewMonth)
            const future = isAfter(day, today)
            const isStart = isSameDay(day, startDate)
            const isEnd = isSameDay(day, effectiveEndDate)
            const isSingle = isStart && isEnd
            const inRange =
              !isSingle &&
              isAfter(day, startDate) &&
              isBefore(day, effectiveEndDate)

            return (
              <div
                key={day.toISOString()}
                className={cn(
                  'relative flex h-8 items-center justify-center',
                  inRange && 'bg-primary/10',
                  !isSingle && isStart && 'rounded-l-md bg-primary/10',
                  !isSingle && isEnd && 'rounded-r-md bg-primary/10'
                )}
              >
                <button
                  type="button"
                  disabled={future}
                  onClick={() => handleDayClick(day)}
                  className={cn(
                    'inline-flex h-8 w-8 items-center justify-center rounded-md text-xs tabular-nums transition-colors',
                    !inMonth && 'text-muted-foreground/40',
                    inMonth && !isStart && !isEnd && 'hover:bg-muted',
                    isToday(day) &&
                      !isStart &&
                      !isEnd &&
                      'font-semibold text-primary',
                    (isStart || isEnd) &&
                      'bg-primary text-primary-foreground font-medium hover:bg-primary/90',
                    future && 'pointer-events-none opacity-25'
                  )}
                >
                  {format(day, 'd')}
                </button>
              </div>
            )
          })}
        </div>
      </div>

      {/* Time inputs */}
      <div className="grid grid-cols-2 gap-2 border-t pt-3">
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-muted-foreground">
            {t('monitoring.startTime')}
          </div>
          <div className="flex h-8 items-center justify-between rounded-md border bg-background px-2 text-xs font-mono tabular-nums">
            <span className="text-muted-foreground">
              {format(startDate, 'MM-dd')}
            </span>
            <div className="flex items-center">
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                value={startHour}
                onChange={(e) =>
                  setStartHour(e.target.value.replace(/\D/g, ''))
                }
                onBlur={() =>
                  setStartHour(pad2(clampTimePart(startHour, 23, 0)))
                }
                className="w-5 bg-transparent text-center outline-none focus:text-primary"
                aria-label="Start hour"
              />
              <span className="text-muted-foreground">:</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                value={startMin}
                onChange={(e) => setStartMin(e.target.value.replace(/\D/g, ''))}
                onBlur={() => setStartMin(pad2(clampTimePart(startMin, 59, 0)))}
                className="w-5 bg-transparent text-center outline-none focus:text-primary"
                aria-label="Start minute"
              />
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[11px] font-medium text-muted-foreground">
            {t('monitoring.endTime')}
          </div>
          <div className="flex h-8 items-center justify-between rounded-md border bg-background px-2 text-xs font-mono tabular-nums">
            <span className="text-muted-foreground">
              {format(effectiveEndDate, 'MM-dd')}
            </span>
            <div className="flex items-center">
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                value={endHour}
                onChange={(e) => setEndHour(e.target.value.replace(/\D/g, ''))}
                onBlur={() => setEndHour(pad2(clampTimePart(endHour, 23, 23)))}
                className="w-5 bg-transparent text-center outline-none focus:text-primary"
                aria-label="End hour"
              />
              <span className="text-muted-foreground">:</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                value={endMin}
                onChange={(e) => setEndMin(e.target.value.replace(/\D/g, ''))}
                onBlur={() => setEndMin(pad2(clampTimePart(endMin, 59, 59)))}
                className="w-5 bg-transparent text-center outline-none focus:text-primary"
                aria-label="End minute"
              />
            </div>
          </div>
        </div>
      </div>

      {error && <p className="text-xs text-destructive">{error}</p>}

      {/* Footer actions */}
      <div className="flex items-center justify-end gap-2 pt-1">
        {value && onReset && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={onReset}
          >
            {t('monitoring.resetTimeRange')}
          </Button>
        )}
        <Button size="sm" className="h-7 px-3 text-xs" onClick={handleApply}>
          {t('common.actions.apply')}
        </Button>
      </div>
    </div>
  )
}
