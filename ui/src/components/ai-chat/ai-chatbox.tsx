import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react'
import { useAIChatContext } from '@/contexts/ai-chat-context'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'
import { useIsMobile } from '@/hooks/use-mobile'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { AIChatPanel } from '@/components/ai-chat/ai-chat-panel'

const PANEL_WIDTH_STORAGE_KEY = 'kite-ai-panel-width'
const MIN_WIDTH = 360
const MIN_MAIN_WIDTH = 380
const MAX_WIDTH_RATIO = 0.65
const DEFAULT_WIDTH_RATIO = 0.44
const DEFAULT_MIN_WIDTH = 420
const DEFAULT_MAX_WIDTH = 600

function loadStoredWidth(): number | null {
  try {
    const raw = localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)
    if (!raw) return null
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed >= MIN_WIDTH ? parsed : null
  } catch {
    return null
  }
}

function getBounds(containerWidth: number) {
  const maxWidth = Math.max(
    MIN_WIDTH,
    Math.min(
      Math.floor(containerWidth * MAX_WIDTH_RATIO),
      Math.floor(containerWidth - MIN_MAIN_WIDTH)
    )
  )
  const minWidth = Math.min(MIN_WIDTH, maxWidth)
  const defaultWidth = Math.min(
    maxWidth,
    Math.max(
      minWidth,
      Math.min(
        DEFAULT_MAX_WIDTH,
        Math.max(
          DEFAULT_MIN_WIDTH,
          Math.round(containerWidth * DEFAULT_WIDTH_RATIO)
        )
      )
    )
  )
  return { minWidth, maxWidth, defaultWidth }
}

export function AIChatbox() {
  const { t } = useTranslation()
  const isMobile = useIsMobile()
  const { isAvailable, isOpen, closeChat } = useAIChatContext()

  const asideRef = useRef<HTMLElement>(null)
  const [containerWidth, setContainerWidth] = useState(() => window.innerWidth)
  const [storedWidth, setStoredWidth] = useState<number | null>(() =>
    loadStoredWidth()
  )
  const [isDragging, setIsDragging] = useState(false)

  const draggingRef = useRef(false)
  const startXRef = useRef(0)
  const startWidthRef = useRef(0)
  const latestWidthRef = useRef<number | null>(storedWidth)

  useEffect(() => {
    if (!isOpen || isMobile) return
    const parent = asideRef.current?.parentElement
    if (!parent) return

    const updateWidth = () => {
      if (parent.clientWidth > 0) {
        setContainerWidth(parent.clientWidth)
      }
    }

    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [isMobile, isOpen])

  useEffect(() => {
    if (!isDragging) return
    const prevUserSelect = document.body.style.userSelect
    document.body.style.userSelect = 'none'
    return () => {
      document.body.style.userSelect = prevUserSelect
    }
  }, [isDragging])

  const bounds = getBounds(containerWidth)
  const panelWidth =
    storedWidth !== null
      ? Math.min(bounds.maxWidth, Math.max(bounds.minWidth, storedWidth))
      : bounds.defaultWidth

  const stopDragging = useCallback(() => {
    if (!draggingRef.current) return
    draggingRef.current = false
    setIsDragging(false)
    if (latestWidthRef.current !== null) {
      try {
        localStorage.setItem(
          PANEL_WIDTH_STORAGE_KEY,
          String(Math.round(latestWidthRef.current))
        )
      } catch {
        // ignore storage errors
      }
    }
  }, [])

  const onResizePointerDown = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || isMobile) return
      draggingRef.current = true
      setIsDragging(true)
      startXRef.current = e.clientX
      startWidthRef.current = panelWidth
      latestWidthRef.current = panelWidth
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    [isMobile, panelWidth]
  )

  const onResizePointerMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current || isMobile) return
      const parentWidth =
        asideRef.current?.parentElement?.clientWidth || containerWidth
      const { minWidth, maxWidth } = getBounds(parentWidth)
      const nextWidth = Math.min(
        maxWidth,
        Math.max(
          minWidth,
          startWidthRef.current + (startXRef.current - e.clientX)
        )
      )
      latestWidthRef.current = nextWidth
      setStoredWidth(nextWidth)
    },
    [containerWidth, isMobile]
  )

  const onResizeDoubleClick = useCallback(() => {
    latestWidthRef.current = null
    setStoredWidth(null)
    try {
      localStorage.removeItem(PANEL_WIDTH_STORAGE_KEY)
    } catch {
      // ignore storage errors
    }
  }, [])

  if (!isAvailable || !isOpen) return null

  if (isMobile) {
    return (
      <Sheet open={isOpen} onOpenChange={(open) => !open && closeChat()}>
        <SheetContent
          side="right"
          className="w-full gap-0 p-0 sm:max-w-md [&>button]:hidden"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{t('aiWorkspace.askAI', 'Ask AI')}</SheetTitle>
            <SheetDescription>
              {t('aiWorkspace.welcomeSubtitle')}
            </SheetDescription>
          </SheetHeader>
          <AIChatPanel onClose={closeChat} />
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <aside
      ref={asideRef}
      aria-label={t('aiWorkspace.askAI', 'Ask AI')}
      className="relative flex h-full shrink-0 flex-col border-l bg-background"
      style={{ width: panelWidth }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize AI panel"
        className="group absolute inset-y-0 -left-1 z-20 flex w-2 cursor-col-resize items-stretch justify-center"
        onPointerDown={onResizePointerDown}
        onPointerMove={onResizePointerMove}
        onPointerUp={stopDragging}
        onPointerCancel={stopDragging}
        onDoubleClick={onResizeDoubleClick}
      >
        <div
          className={cn(
            'h-full w-0.5 transition-colors',
            isDragging
              ? 'bg-primary/60'
              : 'bg-transparent group-hover:bg-primary/35'
          )}
        />
      </div>

      <AIChatPanel onClose={closeChat} />
    </aside>
  )
}
