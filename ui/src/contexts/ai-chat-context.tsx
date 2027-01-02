import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { useAuth } from '@/contexts/auth-context'
import { useLocation, useParams } from 'react-router-dom'

import { toSingularResource } from '@/components/ai-chat/ai-chat-utils'
import { PageContext } from '@/components/ai-workspace/types'

interface AIChatContextType {
  isAvailable: boolean
  isOpen: boolean
  openChat: () => void
  closeChat: () => void
  toggleChat: () => void
  pageContext: PageContext
}

const AIChatContext = createContext<AIChatContextType | undefined>(undefined)

export function AIChatProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false)
  const { capabilities } = useAuth()
  const location = useLocation()
  const params = useParams()

  const isOnAIWorkspace = /^\/ai\/?$/.test(location.pathname)
  const isAvailable = Boolean(
    capabilities.aiEnabled &&
    (capabilities.aiFloatingEnabled ?? true) &&
    !isOnAIWorkspace
  )

  useEffect(() => {
    if (isOnAIWorkspace) {
      setIsOpen(false)
    }
  }, [isOnAIWorkspace])

  const openChat = useCallback(() => {
    setIsOpen(true)
  }, [])

  const closeChat = useCallback(() => {
    setIsOpen(false)
  }, [])

  const toggleChat = useCallback(() => {
    setIsOpen((prev) => !prev)
  }, [])

  const pageContext = useMemo<PageContext>(() => {
    const path = location.pathname
    const resource = params.resource || ''
    const name = params.name || ''
    const namespace = params.namespace || ''
    const normalizedKind = toSingularResource(resource)

    let page = 'overview'
    if (path === '/' || path === '/dashboard') {
      page = 'overview'
    } else if (name) {
      page = `${normalizedKind}-detail`
    } else if (resource) {
      page = `${resource}-list`
    }

    return {
      page,
      namespace,
      resourceName: name,
      resourceKind: normalizedKind,
    }
  }, [location.pathname, params.resource, params.name, params.namespace])

  return (
    <AIChatContext.Provider
      value={{
        isAvailable,
        isOpen,
        openChat,
        closeChat,
        toggleChat,
        pageContext,
      }}
    >
      {children}
    </AIChatContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAIChatContext() {
  const context = useContext(AIChatContext)
  if (context === undefined) {
    throw new Error('useAIChatContext must be used within an AIChatProvider')
  }
  return context
}
