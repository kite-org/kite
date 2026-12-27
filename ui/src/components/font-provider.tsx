/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState } from 'react'

import { remeasureMonacoFonts } from '@/lib/monaco-runtime'

export type FontOption = 'system' | 'inter' | 'maple' | 'jetbrains'
export type MonoFontOption = 'maple' | 'jetbrains' | 'system'

const VALID_FONTS: readonly FontOption[] = [
  'system',
  'inter',
  'maple',
  'jetbrains',
]
const VALID_MONO_FONTS: readonly MonoFontOption[] = [
  'maple',
  'jetbrains',
  'system',
]

const SYSTEM_MONO_STACK =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace"

// Keep in sync with the pre-render script in index.html.
function getSansFontStack(font: FontOption): string {
  switch (font) {
    case 'inter':
      return "'Inter', 'Inter Fallback', var(--font-sans)"
    case 'maple':
      return "'Maple Mono', 'Maple Mono Fallback', var(--font-sans)"
    case 'jetbrains':
      return "'JetBrains Mono', 'JetBrains Mono Fallback', var(--font-sans)"
    default:
      return 'var(--font-sans)'
  }
}

function getProseFontStack(font: FontOption): string {
  return font === 'inter'
    ? "'Inter', 'Inter Fallback', var(--font-sans)"
    : 'var(--font-sans)'
}

function getMonoFontStack(monoFont: MonoFontOption): string {
  switch (monoFont) {
    case 'jetbrains':
      return "'JetBrains Mono', 'JetBrains Mono Fallback', var(--font-mono-system)"
    case 'system':
      return 'var(--font-mono-system)'
    default:
      return "'Maple Mono', 'Maple Mono Fallback', var(--font-mono-system)"
  }
}

export function getEditorMonoFontFamily(monoFont: MonoFontOption): string {
  switch (monoFont) {
    case 'jetbrains':
      return `'JetBrains Mono', ${SYSTEM_MONO_STACK}`
    case 'system':
      return SYSTEM_MONO_STACK
    default:
      return `'Maple Mono', ${SYSTEM_MONO_STACK}`
  }
}

function parseFontOption(
  value: string | null,
  fallback: FontOption
): FontOption {
  return value && VALID_FONTS.includes(value as FontOption)
    ? (value as FontOption)
    : fallback
}

function parseMonoFontOption(
  value: string | null,
  fallback: MonoFontOption
): MonoFontOption {
  return value && VALID_MONO_FONTS.includes(value as MonoFontOption)
    ? (value as MonoFontOption)
    : fallback
}

type FontProviderProps = {
  children: React.ReactNode
  defaultFont?: FontOption
  storageKey?: string
  defaultMonoFont?: MonoFontOption
  monoStorageKey?: string
}

type FontProviderState = {
  font: FontOption
  setFont: (font: FontOption) => void
  monoFont: MonoFontOption
  setMonoFont: (monoFont: MonoFontOption) => void
  monoFontFamily: string
}

const initialState: FontProviderState = {
  font: 'system',
  setFont: () => null,
  monoFont: 'maple',
  setMonoFont: () => null,
  monoFontFamily: getEditorMonoFontFamily('maple'),
}

const FontProviderContext = createContext<FontProviderState>(initialState)

export function FontProvider({
  children,
  defaultFont = 'system',
  storageKey = 'vite-ui-font',
  defaultMonoFont = 'maple',
  monoStorageKey = 'kite-mono-font',
  ...props
}: FontProviderProps) {
  const [font, setFont] = useState<FontOption>(() =>
    parseFontOption(localStorage.getItem(storageKey), defaultFont)
  )
  const [monoFont, setMonoFont] = useState<MonoFontOption>(() =>
    parseMonoFontOption(localStorage.getItem(monoStorageKey), defaultMonoFont)
  )

  useEffect(() => {
    const root = window.document.documentElement
    root.dataset.font = font
    root.style.setProperty('--app-font-sans', getSansFontStack(font))
    root.style.setProperty('--app-font-prose', getProseFontStack(font))
    localStorage.setItem(storageKey, font)
  }, [font, storageKey])

  useEffect(() => {
    const root = window.document.documentElement
    root.style.setProperty('--app-font-mono', getMonoFontStack(monoFont))
    localStorage.setItem(monoStorageKey, monoFont)

    let cancelled = false
    const fontSpec = `14px ${getEditorMonoFontFamily(monoFont)}`
    if (document.fonts?.load && !document.fonts.check(fontSpec)) {
      void document.fonts
        .load(fontSpec)
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) {
            remeasureMonacoFonts()
          }
        })
    } else {
      remeasureMonacoFonts()
    }

    return () => {
      cancelled = true
    }
  }, [monoFont, monoStorageKey])

  const value = useMemo(
    () => ({
      font,
      setFont: (f: FontOption) => setFont(f),
      monoFont,
      setMonoFont: (m: MonoFontOption) => setMonoFont(m),
      monoFontFamily: getEditorMonoFontFamily(monoFont),
    }),
    [font, monoFont]
  )

  return (
    <FontProviderContext.Provider {...props} value={value}>
      {children}
    </FontProviderContext.Provider>
  )
}

export const useFont = () => {
  const context = useContext(FontProviderContext)
  if (context === undefined)
    throw new Error('useFont must be used within a FontProvider')
  return context
}
