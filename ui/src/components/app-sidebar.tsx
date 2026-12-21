import * as React from 'react'
import { useCallback, useMemo, useState } from 'react'
import Icon from '@/assets/icon.svg'
import { useAuth } from '@/contexts/auth-context'
import { useSidebarConfig } from '@/contexts/sidebar-config-context'
import {
  AI_WORKSPACE_ITEM_ID,
  GENERAL_GROUP_ID,
  PLUGINS_ITEM_ID,
} from '@/contexts/sidebar-config-defaults'
import { CollapsibleContent } from '@radix-ui/react-collapsible'
import { CustomResourceDefinition } from 'kubernetes-types/apiextensions/v1'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'

import { SidebarCustomResourceItem, SidebarItem } from '@/types/sidebar'
import { useResources, useVersionInfo } from '@/lib/api'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from '@/components/ui/sidebar'

import { ClusterSelector } from './cluster-selector'
import { PluginIndicator } from './plugins/plugin-indicator'
import { SidebarItemIcon } from './sidebar-item-icon'
import { Collapsible, CollapsibleTrigger } from './ui/collapsible'
import { VersionInfo } from './version-info'

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { t } = useTranslation()
  const { user, capabilities } = useAuth()
  const location = useLocation()
  const { isMobile, setOpenMobile } = useSidebar()
  const { config, isLoading } = useSidebarConfig()
  const { data: versionInfo } = useVersionInfo()
  const [openAPIGroupItems, setOpenAPIGroupItems] = useState<
    Record<string, boolean>
  >({})
  const hasConfiguredCRDItems = useMemo(
    () =>
      config?.groups.some((group) =>
        group.items.some(
          (item) => item.type === 'apiGroup' || item.type === 'customResource'
        )
      ) || false,
    [config]
  )
  const { data: crds } = useResources('crds', undefined, {
    disable: !hasConfiguredCRDItems,
  })
  const { apiGroupItems, availableCRDURLs } = useMemo(() => {
    const groups = new Map<string, SidebarCustomResourceItem[]>()
    const urls = new Set<string>()

    for (const crd of (crds || []) as CustomResourceDefinition[]) {
      const apiGroup = crd.spec.group
      const name = crd.metadata?.name
      const kind = crd.spec.names.kind
      if (!apiGroup || !name || !kind) continue

      const items = groups.get(apiGroup) || []
      const url = `/crds/${name}`
      urls.add(url)
      items.push({
        id: `api-group:${encodeURIComponent(apiGroup)}:${encodeURIComponent(name)}`,
        type: 'customResource',
        titleKey: kind,
        url,
        icon: 'IconCode',
        visible: true,
        pinned: false,
        order: items.length,
      })
      groups.set(apiGroup, items)
    }

    for (const items of groups.values()) {
      items.sort((a, b) => a.titleKey.localeCompare(b.titleKey))
    }

    return { apiGroupItems: groups, availableCRDURLs: urls }
  }, [crds])
  const isItemAvailable = useCallback(
    (item: SidebarItem) => {
      if (item.id === PLUGINS_ITEM_ID) return !!user?.isAdmin()
      if (item.id === AI_WORKSPACE_ITEM_ID) return !!capabilities.aiEnabled
      if (crds === undefined || item.type === 'link') return true
      if (item.type === 'apiGroup') {
        return apiGroupItems.has(item.apiGroup)
      }
      return availableCRDURLs.has(item.url)
    },
    [apiGroupItems, availableCRDURLs, capabilities.aiEnabled, crds, user]
  )

  const pinnedItems = useMemo(() => {
    if (!config) return []
    return config.groups
      .flatMap((group) => group.items)
      .filter((item) => config.pinnedItems.includes(item.id))
      .filter((item) => !config.hiddenItems.includes(item.id))
      .filter(isItemAvailable)
  }, [config, isItemAvailable])

  const visibleGroups = useMemo(() => {
    if (!config) return []
    return config.groups
      .filter((group) => group.visible)
      .sort((a, b) => a.order - b.order)
      .map((group) => ({
        ...group,
        items: group.items
          .filter((item) => !config.hiddenItems.includes(item.id))
          .filter((item) => !config.pinnedItems.includes(item.id))
          .filter(isItemAvailable)
          .sort((a, b) => a.order - b.order),
      }))
      .filter((group) => group.items.length > 0)
  }, [config, isItemAvailable])

  const activeURL = useMemo(() => {
    let active = location.pathname === '/' ? '/' : undefined
    const visit = (items: SidebarItem[]) => {
      for (const item of items) {
        if (item.type === 'apiGroup') {
          visit(apiGroupItems.get(item.apiGroup) ?? [])
        } else if (item.type === 'link' && item.children) {
          visit(item.children)
        } else {
          const { url } = item
          const matches =
            location.pathname === url ||
            (url !== '/' &&
              url !== '/crds' &&
              location.pathname.startsWith(`${url}/`))
          if (matches && (!active || url.length > active.length)) active = url
        }
      }
    }
    visit(config?.groups.flatMap((group) => group.items) ?? [])
    return active
  }, [apiGroupItems, config, location.pathname])

  const isActive = (url: string) => url === activeURL

  // Handle menu item click on mobile - close sidebar
  const handleMenuItemClick = () => {
    if (isMobile) {
      setOpenMobile(false)
    }
  }

  const isSidebarItemActive = (item: SidebarItem): boolean =>
    item.type === 'apiGroup'
      ? (apiGroupItems.get(item.apiGroup) ?? []).some(isSidebarItemActive)
      : item.type === 'link' && item.children
        ? item.children.some(isSidebarItemActive)
        : isActive(item.url)

  const renderSidebarItem = (item: SidebarItem): React.ReactNode => {
    const title = item.titleKey
      ? t(item.titleKey, { defaultValue: item.titleKey })
      : ''
    if (item.type === 'apiGroup' || (item.type === 'link' && item.children)) {
      const children =
        item.type === 'apiGroup'
          ? apiGroupItems.get(item.apiGroup) || []
          : item.children || []
      const hasActiveChild = children.some(isSidebarItemActive)

      return (
        <Collapsible
          key={item.id}
          asChild
          open={openAPIGroupItems[item.id] || false}
          onOpenChange={(open) =>
            setOpenAPIGroupItems((current) => ({
              ...current,
              [item.id]: open,
            }))
          }
          className="group/submenu"
        >
          <SidebarMenuItem>
            <CollapsibleTrigger asChild>
              <SidebarMenuButton tooltip={title} isActive={hasActiveChild}>
                <SidebarItemIcon item={item} className="text-sidebar-primary" />
                <span className="truncate">{title}</span>
                <PluginIndicator pluginId={item.pluginId} />
                <ChevronRight className="ml-auto group-data-[state=open]/submenu:rotate-90" />
              </SidebarMenuButton>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <SidebarMenuSub>
                {children.map((child) => {
                  if (child.type === 'link' && child.children)
                    return renderSidebarItem(child)
                  const childTitle = child.titleKey
                    ? t(child.titleKey, { defaultValue: child.titleKey })
                    : ''

                  return (
                    <SidebarMenuSubItem key={child.id}>
                      <SidebarMenuSubButton
                        asChild
                        isActive={isActive(child.url)}
                      >
                        <Link
                          to={child.url}
                          onClick={handleMenuItemClick}
                          title={childTitle}
                        >
                          <span className="truncate">{childTitle}</span>
                          <PluginIndicator pluginId={child.pluginId} />
                        </Link>
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                  )
                })}
              </SidebarMenuSub>
            </CollapsibleContent>
          </SidebarMenuItem>
        </Collapsible>
      )
    }

    return (
      <SidebarMenuItem key={item.id}>
        <SidebarMenuButton
          tooltip={title}
          asChild
          isActive={isActive(item.url)}
        >
          <Link to={item.url} onClick={handleMenuItemClick}>
            <SidebarItemIcon item={item} className="text-sidebar-primary" />
            <span className="truncate">{title}</span>
            <PluginIndicator pluginId={item.pluginId} />
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    )
  }

  const pinnedGroup = pinnedItems.length > 0 && (
    <SidebarGroup>
      <SidebarGroupLabel className="text-xs font-medium uppercase tracking-wide text-muted-foreground/80">
        {t('sidebar.pinned', 'Pinned')}
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>{pinnedItems.map(renderSidebarItem)}</SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )

  if (isLoading || !config) {
    return (
      <Sidebar collapsible="offcanvas" {...props}>
        <SidebarHeader className="py-1.5">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                className="h-auto data-[slot=sidebar-menu-button]:!p-1"
              >
                <Link to="/" onClick={handleMenuItemClick}>
                  <img src={Icon} alt="Kite Logo" className="ml-0.5 size-6" />
                  <span className="text-sm font-semibold">Kite</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <div className="p-4 text-center text-muted-foreground">
            {t('common.messages.loading', 'Loading...')}
          </div>
        </SidebarContent>
      </Sidebar>
    )
  }

  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader className="py-1.5">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              className="h-auto data-[slot=sidebar-menu-button]:!p-1 hover:bg-accent/50 transition-colors"
            >
              <Link to="/" onClick={handleMenuItemClick}>
                <div className="relative flex items-center justify-between w-full">
                  <div className="flex items-center gap-2">
                    <img
                      src={Icon}
                      alt="Kite Logo"
                      className="size-6 shrink-0"
                    />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm font-semibold leading-tight bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent">
                        Kite
                      </span>
                      <VersionInfo />
                    </div>
                  </div>
                  {versionInfo?.hasNewVersion ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        if (versionInfo?.releaseUrl) {
                          window.open(versionInfo.releaseUrl, '_blank')
                        }
                      }}
                      className="absolute right-0 top-0 mr-1 mt-1 rounded-sm bg-red-500/10 px-1.5 py-0.5 text-xs font-semibold uppercase text-red-500 hover:bg-red-500/20"
                      title={t('sidebar.updateAvailable')}
                    >
                      New
                    </button>
                  ) : null}
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent className="pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.5rem),transparent)]">
        {visibleGroups[0]?.id !== GENERAL_GROUP_ID && pinnedGroup}

        {visibleGroups.map((group, index) =>
          group.id === GENERAL_GROUP_ID ? (
            <React.Fragment key={group.id}>
              <SidebarGroup>
                <SidebarMenu>{group.items.map(renderSidebarItem)}</SidebarMenu>
              </SidebarGroup>
              {index === 0 && pinnedGroup}
            </React.Fragment>
          ) : (
            <Collapsible
              key={group.id}
              defaultOpen={!group.collapsed}
              className="group/collapsible"
            >
              <SidebarGroup>
                <SidebarGroupLabel asChild>
                  <CollapsibleTrigger className="flex items-center justify-between w-full text-sm font-medium text-muted-foreground/80 hover:text-foreground transition-colors">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate uppercase tracking-wide text-xs font-medium">
                        {group.nameKey
                          ? t(group.nameKey, { defaultValue: group.nameKey })
                          : ''}
                      </span>
                      <PluginIndicator pluginId={group.pluginId} />
                    </span>
                    <ChevronDown className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-180" />
                  </CollapsibleTrigger>
                </SidebarGroupLabel>
                <CollapsibleContent>
                  <SidebarGroupContent className="flex flex-col gap-2">
                    <SidebarMenu>
                      {group.items.map(renderSidebarItem)}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </CollapsibleContent>
              </SidebarGroup>
            </Collapsible>
          )
        )}
      </SidebarContent>

      <SidebarFooter>
        <div className="flex items-center gap-2 rounded-md px-2 py-1.5 bg-gradient-to-r from-muted/40 to-muted/20 border border-border/60 backdrop-blur-sm">
          <ClusterSelector />
        </div>
      </SidebarFooter>
    </Sidebar>
  )
}
