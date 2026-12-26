import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { FontProvider, useFont } from './font-provider'

function createStorage() {
  let store: Record<string, string> = {}

  return {
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(store, key)
        ? store[key]
        : null
    },
    setItem(key: string, value: string) {
      store[key] = value
    },
    removeItem(key: string) {
      delete store[key]
    },
    clear() {
      store = {}
    },
  }
}

vi.stubGlobal('localStorage', createStorage())
vi.stubGlobal('sessionStorage', createStorage())

function FontConsumer() {
  const { font, setFont, monoFont, setMonoFont } = useFont()

  return (
    <div>
      <span data-testid="state">{font}</span>
      <span data-testid="mono-state">{monoFont}</span>
      <button type="button" onClick={() => setFont('system')}>
        set system
      </button>
      <button type="button" onClick={() => setFont('inter')}>
        set inter
      </button>
      <button type="button" onClick={() => setFont('jetbrains')}>
        set jetbrains
      </button>
      <button type="button" onClick={() => setMonoFont('jetbrains')}>
        set mono jetbrains
      </button>
    </div>
  )
}

describe('FontProvider', () => {
  it('syncs the app font variables and persists font changes', async () => {
    localStorage.clear()

    render(
      <FontProvider
        defaultFont="maple"
        storageKey="font-theme-key"
        monoStorageKey="mono-font-key"
      >
        <FontConsumer />
      </FontProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('state')).toHaveTextContent('maple')
    })
    expect(
      document.documentElement.style.getPropertyValue('--app-font-sans')
    ).toBe("'Maple Mono', 'Maple Mono Fallback', var(--font-sans)")
    expect(
      document.documentElement.style.getPropertyValue('--app-font-mono')
    ).toBe("'Maple Mono', 'Maple Mono Fallback', var(--font-mono-system)")
    expect(localStorage.getItem('font-theme-key')).toBe('maple')

    fireEvent.click(screen.getByRole('button', { name: 'set inter' }))

    await waitFor(() => {
      expect(screen.getByTestId('state')).toHaveTextContent('inter')
    })
    expect(document.documentElement.dataset.font).toBe('inter')
    expect(
      document.documentElement.style.getPropertyValue('--app-font-sans')
    ).toBe("'Inter', 'Inter Fallback', var(--font-sans)")
    expect(
      document.documentElement.style.getPropertyValue('--app-font-prose')
    ).toBe("'Inter', 'Inter Fallback', var(--font-sans)")
    expect(localStorage.getItem('font-theme-key')).toBe('inter')

    fireEvent.click(screen.getByRole('button', { name: 'set system' }))

    await waitFor(() => {
      expect(screen.getByTestId('state')).toHaveTextContent('system')
    })
    expect(
      document.documentElement.style.getPropertyValue('--app-font-sans')
    ).toBe('var(--font-sans)')
    expect(localStorage.getItem('font-theme-key')).toBe('system')

    fireEvent.click(screen.getByRole('button', { name: 'set jetbrains' }))

    await waitFor(() => {
      expect(screen.getByTestId('state')).toHaveTextContent('jetbrains')
    })
    expect(
      document.documentElement.style.getPropertyValue('--app-font-sans')
    ).toBe("'JetBrains Mono', 'JetBrains Mono Fallback', var(--font-sans)")
    expect(localStorage.getItem('font-theme-key')).toBe('jetbrains')

    fireEvent.click(screen.getByRole('button', { name: 'set mono jetbrains' }))

    await waitFor(() => {
      expect(screen.getByTestId('mono-state')).toHaveTextContent('jetbrains')
    })
    expect(
      document.documentElement.style.getPropertyValue('--app-font-mono')
    ).toBe(
      "'JetBrains Mono', 'JetBrains Mono Fallback', var(--font-mono-system)"
    )
    expect(localStorage.getItem('mono-font-key')).toBe('jetbrains')
  })
})
