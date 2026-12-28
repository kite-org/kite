import { RefreshCcw } from 'lucide-react'

export const ConnectionIndicator: React.FC<{
  isConnected: boolean
  onReconnect?: () => void
  children?: React.ReactNode
}> = ({ isConnected, onReconnect, children }) => {
  if (isConnected) {
    return (
      <div className="flex items-center gap-1.5">
        <div className="w-2.5 h-2.5 rounded-full bg-green-400 breathing-indicator" />
        {children}
      </div>
    )
  } else {
    return (
      <div className="flex items-center gap-1.5">
        <div className="w-2.5 h-2.5 rounded-full bg-red-400 breathing-indicator" />
        {children}
        {onReconnect && (
          <button
            type="button"
            onClick={onReconnect}
            aria-label="Reconnect"
            title="Reconnect"
            className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <RefreshCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    )
  }
}
