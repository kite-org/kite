import { usePlugins, useResourcePlugin } from '@/plugins/plugin-context'
import { pluginLabel } from '@/plugins/sidebar'
import { useTranslation } from 'react-i18next'
import { Link, matchRoutes, useLocation } from 'react-router-dom'

import { getResourceCatalogEntry } from '@/lib/resource-catalog'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Separator } from '@/components/ui/separator'
import { PluginIndicator } from '@/components/plugins/plugin-indicator'

interface BreadcrumbSegment {
  label: string
  href?: string
  pluginId?: string
}

export function DynamicBreadcrumb() {
  const location = useLocation()
  const { t, i18n } = useTranslation()
  const { plugins } = usePlugins()
  const pathSegments = location.pathname.split('/').filter(Boolean)
  const resourceIndex = pathSegments[0] === 'crds' ? 1 : 0
  const resourcePlugin = useResourcePlugin(
    resourceIndex === 1 && pathSegments.length === 2 ? 'list' : 'detail',
    pathSegments.length > 1 ? pathSegments[resourceIndex] : undefined
  )

  const generateBreadcrumbs = (): BreadcrumbSegment[] => {
    const breadcrumbs: BreadcrumbSegment[] = []

    if (pathSegments[0] === 'plugins') {
      const plugin = plugins.find(
        (item) => item.manifest.id === pathSegments[1]
      )
      if (!plugin) return [{ label: t('plugins.title') }]
      const base = `/plugins/${plugin.manifest.id}`
      const routes = plugin.invalid ? [] : plugin.manifest.routes
      const match = matchRoutes(
        routes.map((route) => ({
          title: route.title,
          path: `${base}/${route.path}`,
        })),
        location
      )?.at(-1)?.route
      const title = match?.title
        ? pluginLabel(match.title, i18n.language)
        : undefined
      return [
        {
          label: plugin.manifest.name,
          pluginId: plugin.manifest.id,
          href: routes.some((route) => route.path === '') ? base : undefined,
        },
        ...(title && title !== plugin.manifest.name ? [{ label: title }] : []),
      ]
    }

    if (pathSegments.length === 0) {
      return breadcrumbs
    }

    // Helper function to create breadcrumb item
    const createResourceBreadcrumb = (
      label: string,
      href?: string
    ): BreadcrumbSegment => {
      if (label === 'pvcs') {
        return { label: t('sidebar.short.pvcs'), href }
      }
      if (label === 'ai') {
        return { label: t('aiWorkspace.title', 'AI'), href }
      }

      const resource = getResourceCatalogEntry(label)
      if (!resource) {
        return { label, href }
      }

      const titleKey = 'titleKey' in resource ? resource.titleKey : undefined
      const shortLabel =
        'shortLabel' in resource ? resource.shortLabel : undefined

      return {
        label: titleKey
          ? t(titleKey, {
              defaultValue: shortLabel || resource.pluralLabel,
            })
          : shortLabel || resource.pluralLabel,
        href,
      }
    }

    // Helper function to get safe link for segments
    const getSafeLink = (index: number): string | undefined => {
      const isLastSegment = index === pathSegments.length - 1
      if (isLastSegment) return undefined

      // Handle different path patterns
      if (pathSegments[0] === 'crds') {
        if (index === 0) return '/crds'
        if (index === 1) return `/crds/${pathSegments[1]}`
        return undefined
      } else {
        // Namespace segment stays plain text
        const isNamespace = pathSegments.length === 3 && index === 1
        if (isNamespace) return undefined
        return `/${pathSegments.slice(0, index + 1).join('/')}`
      }
    }

    const shouldHideLastSegment =
      pathSegments[0] === 'crds'
        ? pathSegments.length >= 3
        : pathSegments.length >= 2
    const visibleSegments = shouldHideLastSegment
      ? pathSegments.slice(0, -1)
      : pathSegments

    // Generate breadcrumbs for each visible path segment
    visibleSegments.forEach((segment, index) => {
      const href = getSafeLink(index)
      breadcrumbs.push({
        ...(index === 0
          ? createResourceBreadcrumb(segment, href)
          : { label: segment, href }),
        pluginId:
          index === resourceIndex && !resourcePlugin?.error
            ? resourcePlugin?.manifest.id
            : undefined,
      })
    })

    return breadcrumbs
  }

  const breadcrumbs = generateBreadcrumbs()

  if (breadcrumbs.length === 0) {
    return null
  }

  return (
    <>
      <Separator
        orientation="vertical"
        className="mx-2 hidden data-[orientation=vertical]:h-4 @md/header:block"
      />
      <Breadcrumb className="hidden min-w-0 @md/header:block">
        <BreadcrumbList className="flex-nowrap truncate">
          {breadcrumbs.map((crumb, index) => (
            <div key={index} className="flex items-center">
              {index > 0 && <BreadcrumbSeparator />}
              <BreadcrumbItem>
                {crumb.href && crumb.href !== location.pathname ? (
                  <BreadcrumbLink asChild>
                    <Link to={crumb.href}>{crumb.label}</Link>
                  </BreadcrumbLink>
                ) : (
                  <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                )}
                <PluginIndicator pluginId={crumb.pluginId} />
              </BreadcrumbItem>
            </div>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
    </>
  )
}
