import { Search as SearchIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

import { useGlobalSearch } from './global-search-provider'
import { Button } from './ui/button'

export function Search({ className }: { className?: string }) {
  const { openSearch } = useGlobalSearch()

  return (
    <Button
      variant="outline"
      className={cn(
        'flex h-8 w-64 items-center justify-start gap-2 px-3 text-muted-foreground',
        className
      )}
      onClick={openSearch}
    >
      <SearchIcon className="h-4 w-4" />
      <span className="flex-1 text-left">Search resources...</span>
      <div className="flex items-center gap-1 text-xs">
        <kbd className="bg-muted/50 text-muted-foreground pointer-events-none flex h-5 items-center justify-center gap-1 rounded-sm border px-1 font-sans text-2xs font-medium select-none [&_svg:not([class*='size-'])]:size-3">
          ⌘
        </kbd>
        <kbd className="bg-muted/50 text-muted-foreground pointer-events-none flex aspect-square h-5 items-center justify-center gap-1 rounded-sm border px-1 font-sans text-2xs font-medium select-none [&_svg:not([class*='size-'])]:size-3">
          K
        </kbd>
      </div>
    </Button>
  )
}
