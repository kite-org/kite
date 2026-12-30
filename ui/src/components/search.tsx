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
        'flex h-8 w-8 shrink-0 items-center justify-center gap-2 px-0 text-muted-foreground @2xl/header:w-52 @2xl/header:justify-start @2xl/header:px-3 @3xl/header:w-64',
        className
      )}
      onClick={openSearch}
      aria-label="Search resources"
      title="Search resources (⌘K)"
    >
      <SearchIcon className="h-4 w-4 shrink-0" />
      <span className="hidden flex-1 truncate text-left @2xl/header:inline">
        Search resources...
      </span>
      <div className="hidden items-center gap-1 text-xs @2xl/header:flex">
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
