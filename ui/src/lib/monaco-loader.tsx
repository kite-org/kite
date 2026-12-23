/* eslint-disable react-refresh/only-export-components */
import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react'
import type {
  DiffEditorProps,
  EditorProps,
  default as MonacoEditorComponent,
} from '@monaco-editor/react'

import { configureMonaco } from './monaco-runtime'

type ReactMonacoModule = typeof import('@monaco-editor/react')

type ThemeClaim = { theme: string }

const themeClaims: ThemeClaim[] = []
const themeListeners = new Set<() => void>()
let themeOverride: string | undefined

function notifyThemeOverride() {
  const nextTheme = themeClaims[themeClaims.length - 1]?.theme
  if (nextTheme === themeOverride) {
    return
  }
  themeOverride = nextTheme
  themeListeners.forEach((listener) => listener())
}

function subscribeThemeOverride(listener: () => void) {
  themeListeners.add(listener)
  return () => {
    themeListeners.delete(listener)
  }
}

function getThemeOverride() {
  return themeOverride
}

export function useMonacoThemeOverride(theme: string | undefined) {
  useLayoutEffect(() => {
    if (!theme) return
    const claim: ThemeClaim = { theme }
    themeClaims.push(claim)
    notifyThemeOverride()
    return () => {
      const index = themeClaims.indexOf(claim)
      if (index === -1) return
      themeClaims.splice(index, 1)
      notifyThemeOverride()
    }
  }, [theme])
}

function useReactMonacoModule() {
  const [module, setModule] = useState<ReactMonacoModule | null>(null)

  useEffect(() => {
    let cancelled = false

    void configureMonaco().then((loadedModule) => {
      if (!cancelled) {
        setModule(loadedModule)
      }
    })

    return () => {
      cancelled = true
    }
  }, [])

  return module
}

export function MonacoEditor(props: EditorProps) {
  const module = useReactMonacoModule()
  const theme = useSyncExternalStore(
    subscribeThemeOverride,
    getThemeOverride,
    getThemeOverride
  )

  if (!module) {
    return <>{props.loading || 'Loading...'}</>
  }

  const Editor = module.default as typeof MonacoEditorComponent
  return <Editor {...props} theme={theme ?? props.theme} />
}

export function MonacoDiffEditor(props: DiffEditorProps) {
  const module = useReactMonacoModule()
  const theme = useSyncExternalStore(
    subscribeThemeOverride,
    getThemeOverride,
    getThemeOverride
  )

  if (!module) {
    return <>{props.loading || 'Loading...'}</>
  }

  const DiffEditor = module.DiffEditor
  return <DiffEditor {...props} theme={theme ?? props.theme} />
}
