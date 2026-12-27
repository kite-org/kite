/* eslint-disable react-refresh/only-export-components */
import { useMemo, type ReactNode } from 'react'

import type { ColorTheme } from './color-theme-provider'
import { ColorThemeProvider, useColorTheme } from './color-theme-provider'
import { DisplayScaleProvider, useDisplayScale } from './display-scale-provider'
import {
  FontProvider,
  useFont,
  type FontOption,
  type MonoFontOption,
} from './font-provider'
import { ThemeProvider, useTheme } from './theme-provider'

type AppearanceProviderProps = {
  children: ReactNode
  // Theme
  defaultTheme?: 'dark' | 'light' | 'system'
  themeStorageKey?: string
  // Color theme
  defaultColorTheme?: ColorTheme
  colorThemeStorageKey?: string
  // Font
  defaultFont?: FontOption
  fontStorageKey?: string
  defaultMonoFont?: MonoFontOption
  monoFontStorageKey?: string
  // Display scale
  defaultDisplayScale?: number
  displayScaleStorageKey?: string
}

export function AppearanceProvider({
  children,
  defaultTheme = 'system',
  themeStorageKey = 'vite-ui-theme',
  defaultColorTheme = 'default',
  colorThemeStorageKey = 'vite-ui-color-theme',
  defaultFont = 'system',
  fontStorageKey = 'vite-ui-font',
  defaultMonoFont = 'maple',
  monoFontStorageKey = 'kite-mono-font',
  defaultDisplayScale = 100,
  displayScaleStorageKey = 'kite-display-scale',
}: AppearanceProviderProps) {
  return (
    <ThemeProvider defaultTheme={defaultTheme} storageKey={themeStorageKey}>
      <ColorThemeProvider
        defaultColorTheme={defaultColorTheme}
        storageKey={colorThemeStorageKey}
      >
        <DisplayScaleProvider
          defaultDisplayScale={defaultDisplayScale}
          storageKey={displayScaleStorageKey}
        >
          <FontProvider
            defaultFont={defaultFont}
            storageKey={fontStorageKey}
            defaultMonoFont={defaultMonoFont}
            monoStorageKey={monoFontStorageKey}
          >
            {children}
          </FontProvider>
        </DisplayScaleProvider>
      </ColorThemeProvider>
    </ThemeProvider>
  )
}

export default AppearanceProvider

// Unified hook for reading/updating all appearance settings in one place.
export function useAppearance() {
  const { theme, actualTheme, setTheme } = useTheme()
  const { colorTheme, setColorTheme, pluginThemes } = useColorTheme()
  const { displayScale, setDisplayScale } = useDisplayScale()
  const { font, setFont, monoFont, setMonoFont, monoFontFamily } = useFont()

  return useMemo(
    () => ({
      theme,
      actualTheme,
      setTheme,
      colorTheme,
      setColorTheme,
      pluginThemes,
      displayScale,
      setDisplayScale,
      font,
      setFont,
      monoFont,
      setMonoFont,
      monoFontFamily,
    }),
    [
      theme,
      actualTheme,
      colorTheme,
      pluginThemes,
      displayScale,
      font,
      monoFont,
      monoFontFamily,
      setTheme,
      setColorTheme,
      setDisplayScale,
      setFont,
      setMonoFont,
    ]
  )
}
