import {
  IconAlertCircleFilled,
  IconBox,
  IconCircleCheckFilled,
  IconFolders,
  IconNetwork,
  IconServer,
} from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { OverviewData } from '@/types/api'
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

interface ClusterStatsCardsProps {
  stats?: OverviewData
  isLoading?: boolean
}

export function ClusterStatsCards({
  stats,
  isLoading,
}: ClusterStatsCardsProps) {
  const { t } = useTranslation()

  if (isLoading || !stats) {
    return (
      <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i} className="animate-pulse">
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="size-10 shrink-0 rounded-lg bg-muted" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-16 rounded bg-muted" />
                  <div className="h-7 w-12 rounded bg-muted" />
                  <div className="h-3.5 w-20 rounded bg-muted" />
                </div>
              </div>
            </CardHeader>
          </Card>
        ))}
      </div>
    )
  }

  const statsConfig = [
    {
      label: t('nav.nodes'),
      value: stats.totalNodes,
      subValue: stats.readyNodes,
      icon: IconServer,
      color: 'text-blue-600 dark:text-blue-400',
      bgColor: 'bg-blue-50 dark:bg-blue-950/50',
      routePath: '/nodes',
    },
    {
      label: t('nav.pods'),
      value: stats.totalPods,
      subValue: stats.runningPods,
      icon: IconBox,
      color: 'text-green-600 dark:text-green-400',
      bgColor: 'bg-green-50 dark:bg-green-950/50',
      routePath: '/pods',
    },
    {
      label: t('nav.namespaces'),
      value: stats.totalNamespaces,
      icon: IconFolders,
      color: 'text-purple-600 dark:text-purple-400',
      bgColor: 'bg-purple-50 dark:bg-purple-950/50',
      routePath: '/namespaces',
    },
    {
      label: t('nav.services'),
      value: stats.totalServices,
      icon: IconNetwork,
      color: 'text-orange-600 dark:text-orange-400',
      bgColor: 'bg-orange-50 dark:bg-orange-950/50',
      routePath: '/services',
    },
  ]

  return (
    <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4">
      {statsConfig.map((stat) => {
        const Icon = stat.icon
        const cardContent = (
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className={`shrink-0 rounded-lg p-2 ${stat.bgColor}`}>
                <Icon className={`size-6 ${stat.color}`} />
              </div>
              <div className="min-w-0">
                <CardDescription>{stat.label}</CardDescription>
                <CardTitle className="text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">
                  {stat.value}
                </CardTitle>
                <div className="text-sm text-muted-foreground">
                  {stat.subValue === undefined ||
                  stat.subValue === stat.value ? (
                    <div className="flex items-center gap-1">
                      <IconCircleCheckFilled className="size-4 shrink-0 text-green-600 dark:text-green-500" />
                      All ready
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 tabular-nums">
                      <IconAlertCircleFilled className="size-4 shrink-0 text-destructive" />
                      {stat.value - (stat.subValue || 0)} Not Ready
                    </div>
                  )}
                </div>
              </div>
            </div>
          </CardHeader>
        )

        if (stat.routePath) {
          return (
            <Link
              key={stat.label}
              to={stat.routePath}
              className="group block rounded-xl focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <Card className="@container/card h-full transition-colors group-hover:border-primary/40 group-hover:bg-accent/30">
                {cardContent}
              </Card>
            </Link>
          )
        }

        return (
          <Card key={stat.label} className="@container/card">
            {cardContent}
          </Card>
        )
      })}
    </div>
  )
}
