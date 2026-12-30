import { createDemoFetch, createDemoState } from './mock-fetch'
import { installDemoStreams } from './mock-streams'

declare global {
  interface Window {
    __KITE_DEMO_INSTALLED__?: boolean
  }
}

function autoOpenDiffInspector() {
  let attempts = 0
  const maxAttempts = 45

  const tick = () => {
    attempts += 1
    const diffBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      /Review YAML Diff|审查 YAML Diff/i.test(b.textContent || '')
    )
    if (diffBtn) {
      diffBtn.click()
      window.setTimeout(() => {
        const h3 = Array.from(document.querySelectorAll('h3')).find((el) =>
          el.textContent?.includes('Root Cause')
        )
        let scroller = h3?.parentElement ?? null
        while (scroller && scroller.scrollHeight <= scroller.clientHeight + 20) {
          scroller = scroller.parentElement
        }
        if (scroller) {
          scroller.scrollTop = scroller.scrollHeight
        }
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur()
        }
      }, 280)
      return
    }
    if (attempts < maxAttempts) {
      window.setTimeout(tick, 120)
    }
  }

  window.setTimeout(tick, 240)
}

function applyThemePreference(theme: 'light' | 'dark') {
  try {
    localStorage.setItem('vite-ui-theme', theme)
  } catch {
    // ignore storage errors
  }
  const wantDark = theme === 'dark'
  const currentlyDark = document.documentElement.classList.contains('dark')
  if (currentlyDark !== wantDark) {
    // Prefer clicking Kite's real theme toggle so React context & Monaco theme stay in sync.
    const toggleBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => {
        const label =
          b.getAttribute('aria-label') || b.textContent || ''
        return /toggle theme|切换主题/i.test(label)
      }
    )
    if (toggleBtn) {
      toggleBtn.click()
    } else {
      document.documentElement.classList.toggle('dark', wantDark)
    }
  }
}

if (!window.__KITE_DEMO_INSTALLED__) {
  window.__KITE_DEMO_INSTALLED__ = true

  const params = new URLSearchParams(window.location.search)
  const themeParam = params.get('theme')
  const langParam = params.get('lang')
  const autoDiff = params.get('diff') === '1'

  // Pre-seed demo defaults before Kite's React app mounts.
  try {
    if (!localStorage.getItem('settings-hint-dismissed')) {
      localStorage.setItem('settings-hint-dismissed', 'true')
    }
    if (themeParam === 'light' || themeParam === 'dark') {
      localStorage.setItem('vite-ui-theme', themeParam)
      document.documentElement.classList.toggle('dark', themeParam === 'dark')
    }
    if (langParam === 'zh' || langParam === 'en') {
      localStorage.setItem('i18nextLng', langParam)
    }
    for (const key of [
      'selectedNamespace',
      'prod-us-eastselectedNamespace',
      'staging-euselectedNamespace',
    ]) {
      if (!localStorage.getItem(key)) {
        localStorage.setItem(key, '_all')
      }
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '_all')
      }
    }
  } catch {
    // ignore storage restrictions
  }

  const state = createDemoState()
  const originalFetch = window.fetch.bind(window)
  window.fetch = createDemoFetch(state, originalFetch)
  installDemoStreams(state)

  if (autoDiff) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', autoOpenDiffInspector, {
        once: true,
      })
    } else {
      autoOpenDiffInspector()
    }
  }

  // Allow the parent Kite marketing site to coordinate theme & scene switches smoothly.
  window.addEventListener('message', (event) => {
    const data = event.data as
      | { type?: string; theme?: string; path?: string; openDiff?: boolean }
      | null
    if (!data || typeof data !== 'object') return

    if (
      data.type === 'kite-demo-theme' &&
      (data.theme === 'light' || data.theme === 'dark')
    ) {
      applyThemePreference(data.theme)
    } else if (
      data.type === 'kite-demo-navigate' &&
      typeof data.path === 'string' &&
      data.path.startsWith('/')
    ) {
      window.history.pushState({}, '', data.path)
      window.dispatchEvent(new PopStateEvent('popstate'))
      if (data.openDiff) {
        autoOpenDiffInspector()
      }
    }
  })
}
