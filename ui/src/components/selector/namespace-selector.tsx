import { useMemo, useState } from 'react'
import type { NamespaceSelectorProps } from '@kite-dev/plugin-sdk/ui'
import { Check, ChevronsUpDown, Loader2, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useResources } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'

const NAMESPACE_NAME_RE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/

export function NamespaceSelector({
  value,
  onChange,
  showAll = false,
  disabled = false,
  triggerClassName,
  multiple = false,
  modal = false,
}: NamespaceSelectorProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const { data, isLoading, isError } = useResources('namespaces')
  const selectedNamespaces = useMemo(() => {
    if (!value || value === '_all') return []
    return value.split(',').filter(Boolean)
  }, [value])

  const sortedNamespaceNames = useMemo(() => {
    const names = new Set<string>()
    if (!isError) {
      for (const ns of data ?? []) {
        const name = ns.metadata?.name
        if (name) names.add(name)
      }
    }
    for (const name of selectedNamespaces) {
      names.add(name)
    }
    return Array.from(names).sort((a, b) =>
      a.toLowerCase().localeCompare(b.toLowerCase())
    )
  }, [data, isError, selectedNamespaces])

  const allowManualInput =
    isError || (!isLoading && (!data || data.length === 0))
  const trimmedSearch = search.trim()
  const isSearchValidNamespace = NAMESPACE_NAME_RE.test(trimmedSearch)
  const canUseCustomNamespace =
    allowManualInput &&
    trimmedSearch !== '' &&
    isSearchValidNamespace &&
    !sortedNamespaceNames.includes(trimmedSearch)

  const triggerLabel =
    value === '_all'
      ? 'All Namespaces'
      : multiple && selectedNamespaces.length > 1
        ? `${selectedNamespaces.length} Namespaces`
        : value || `Select namespace${multiple ? 's' : ''}...`

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setSearch('')
    }
  }

  const selectNamespace = (namespace: string) => {
    onChange(namespace)
    setSearch('')
    setOpen(false)
  }

  const toggleNamespace = (namespace: string) => {
    if (value === '_all') {
      onChange(namespace)
      return
    }

    const nextNamespaces = selectedNamespaces.includes(namespace)
      ? selectedNamespaces.filter((name) => name !== namespace)
      : [...selectedNamespaces, namespace]

    onChange(nextNamespaces.length > 0 ? nextNamespaces.join(',') : '_all')
  }

  const handleNamespaceSelect = (namespace: string) => {
    if (multiple && selectedNamespaces.length >= 2) {
      toggleNamespace(namespace)
      setSearch('')
      return
    }

    selectNamespace(namespace)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange} modal={modal}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            'w-full min-w-0 justify-between sm:w-auto sm:min-w-[9rem] sm:max-w-[14rem]',
            triggerClassName
          )}
        >
          <span className="truncate">{triggerLabel}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>

      <PopoverContent
        className="w-[max(var(--radix-popover-trigger-width),18rem)] max-w-[min(300px,calc(100vw-1rem))] p-0"
        align="start"
      >
        <Command>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={
              allowManualInput
                ? t(
                    'namespaceSelector.enterPlaceholder',
                    'Enter namespace name...'
                  )
                : t('namespaceSelector.searchPlaceholder', 'Search...')
            }
            className="h-9"
          />
          <CommandList className="max-h-[min(50dvh,300px)] overflow-x-hidden overflow-y-auto overscroll-contain">
            {isLoading ? (
              <div className="flex items-center justify-center p-6 text-sm">
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Loading...
              </div>
            ) : (
              <>
                <CommandEmpty>
                  {allowManualInput && trimmedSearch && !isSearchValidNamespace
                    ? t(
                        'namespaceSelector.invalidName',
                        "Use lowercase letters, numbers, and '-' only."
                      )
                    : 'No results.'}
                </CommandEmpty>
                <CommandGroup>
                  {showAll && (
                    <CommandItem
                      value="_all"
                      onSelect={() => {
                        onChange('_all')
                        setSearch('')
                        setOpen(false)
                      }}
                    >
                      <Check
                        className={cn(
                          'mr-2 h-4 w-4 shrink-0',
                          value === '_all' ? 'opacity-100' : 'opacity-0'
                        )}
                      />
                      <span className="truncate">All Namespaces</span>
                    </CommandItem>
                  )}

                  {sortedNamespaceNames.map((name) => {
                    const selected = multiple
                      ? selectedNamespaces.includes(name)
                      : value === name

                    return (
                      <CommandItem
                        key={name}
                        value={name}
                        onSelect={() => handleNamespaceSelect(name)}
                        className="flex items-center"
                      >
                        {multiple ? (
                          <Checkbox
                            checked={selected}
                            onCheckedChange={() => toggleNamespace(name)}
                            onClick={(event) => event.stopPropagation()}
                            onKeyDown={(event) => event.stopPropagation()}
                            onPointerDown={(event) => event.stopPropagation()}
                            aria-label={`Toggle namespace ${name}`}
                            className="mr-2"
                          />
                        ) : (
                          <Check
                            className={cn(
                              'mr-2 h-4 w-4 shrink-0',
                              selected ? 'opacity-100' : 'opacity-0'
                            )}
                          />
                        )}
                        <span className="truncate flex-1 min-w-0" title={name}>
                          {name}
                        </span>
                      </CommandItem>
                    )
                  })}

                  {canUseCustomNamespace && (
                    <CommandItem
                      key={`custom:${trimmedSearch}`}
                      value={trimmedSearch}
                      onSelect={() => handleNamespaceSelect(trimmedSearch)}
                      className="flex items-center"
                    >
                      <Plus className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" />
                      <span
                        className="truncate flex-1 min-w-0"
                        title={trimmedSearch}
                      >
                        {t('namespaceSelector.useCustom', {
                          defaultValue: 'Use namespace "{{name}}"',
                          name: trimmedSearch,
                        })}
                      </span>
                    </CommandItem>
                  )}
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
