import { useMemo, useState } from 'react'
import { Event as KubernetesEvent, Pod } from 'kubernetes-types/core/v1'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { getEventTime, getPodErrorMessage, getPodStatus } from '@/lib/k8s'
import { formatDate, getAge } from '@/lib/utils'
import { useOwnerInfo } from '@/hooks/use-owner-info'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PodStatusIcon } from '@/components/pod-status-icon'
import {
  WorkloadInfoRow,
  WorkloadSummaryCard,
} from '@/components/workload-overview-parts'

import { ContainerDetailDialog } from './pod-container-detail-dialog'
import {
  PodContainersCard,
  type PodContainerAction,
} from './pod-container-matrix'
import { PodOverviewSidebar } from './pod-overview-sidebar'
import type { PodOverviewContainer } from './pod-overview-types'

type TranslationFn = ReturnType<typeof useTranslation>['t']

type PodOverviewProps = {
  pod: Pod
  namespace: string
  name: string
  events?: KubernetesEvent[]
  isEventsLoading: boolean
}

export function PodOverview({
  pod,
  namespace,
  name,
  events,
  isEventsLoading,
}: PodOverviewProps) {
  const podStatus = useMemo(() => getPodStatus(pod), [pod])
  const podErrorMessage = useMemo(() => getPodErrorMessage(pod), [pod])
  const containers = useMemo<PodOverviewContainer[]>(() => {
    return [
      ...(pod.spec?.initContainers || []).map((container) => ({
        container,
        init: true,
        status: pod.status?.initContainerStatuses?.find(
          (item) => item.name === container.name
        ),
      })),
      ...(pod.spec?.containers || []).map((container) => ({
        container,
        init: false,
        status: pod.status?.containerStatuses?.find(
          (item) => item.name === container.name
        ),
      })),
      ...(pod.spec?.ephemeralContainers || []).map((container) => ({
        container,
        init: false,
        ephemeral: true,
        status: pod.status?.ephemeralContainerStatuses?.find(
          (item) => item.name === container.name
        ),
      })),
    ]
  }, [pod])

  const sortedEvents = useMemo(() => {
    return (events || []).slice().sort((a, b) => {
      const timeDiff = getEventTime(b).getTime() - getEventTime(a).getTime()
      if (timeDiff !== 0) {
        return timeDiff
      }
      return (
        Number(b.metadata?.resourceVersion || 0) -
        Number(a.metadata?.resourceVersion || 0)
      )
    })
  }, [events])
  const [selectedContainer, setSelectedContainer] =
    useState<PodOverviewContainer | null>(null)
  const [, setSearchParams] = useSearchParams()

  const handleContainerSelect = (
    item: PodOverviewContainer,
    action: PodContainerAction = 'details'
  ) => {
    if (action === 'logs' || action === 'terminal') {
      setSearchParams(
        (prev) => {
          const nextParams = new URLSearchParams(prev)
          nextParams.set('tab', action)
          nextParams.set('container', item.container.name)
          return nextParams
        },
        { replace: true }
      )
      setSelectedContainer(null)
      return
    }

    setSelectedContainer(item)
  }

  return (
    <div className="@container/pod-overview space-y-3">
      <PodSummaryGrid pod={pod} podStatus={podStatus} />

      {podErrorMessage ? (
        <div className="rounded-md border border-destructive/20 bg-destructive/5 px-4 py-2 text-sm text-pretty text-destructive shadow-none">
          {podErrorMessage}
        </div>
      ) : null}

      <div className="grid gap-3 @4xl/pod-overview:grid-cols-3">
        <div className="space-y-3 @4xl/pod-overview:col-span-2">
          <PodContainersCard
            containers={containers}
            namespace={namespace}
            podName={name}
            onContainerSelect={handleContainerSelect}
          />
          <PodInformationCard pod={pod} />
        </div>

        <PodOverviewSidebar
          pod={pod}
          namespace={namespace}
          name={name}
          events={sortedEvents}
          isEventsLoading={isEventsLoading}
        />
      </div>
      <ContainerDetailDialog
        item={selectedContainer}
        open={!!selectedContainer}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedContainer(null)
          }
        }}
      />
    </div>
  )
}

function PodSummaryGrid({
  pod,
  podStatus,
}: {
  pod: Pod
  podStatus: ReturnType<typeof getPodStatus>
}) {
  const { t } = useTranslation()

  return (
    <div className="grid gap-3 md:grid-cols-3">
      <WorkloadSummaryCard
        label={t('common.fields.status')}
        value={
          <span className="inline-flex min-w-0 items-center gap-2">
            <PodStatusIcon
              status={podStatus.reason}
              className="size-4 shrink-0"
            />
            <span className="truncate">
              {formatStatusLabel(podStatus.reason, t)}
            </span>
          </span>
        }
        detail={[
          `${t('common.fields.ready')} ${podStatus.readyContainers}/${podStatus.totalContainers}`,
          `${t('common.fields.restartCount')} ${podStatus.restartString}`,
        ].join(' · ')}
      />
      <WorkloadSummaryCard
        label={t('common.fields.node')}
        value={
          pod.spec?.nodeName ? (
            <Link
              to={`/nodes/${pod.spec.nodeName}`}
              className="app-link"
              title={pod.spec.nodeName}
            >
              {pod.spec.nodeName}
            </Link>
          ) : (
            '-'
          )
        }
        detail={
          <>
            {t('common.fields.podIP')}{' '}
            <span className="font-mono">{pod.status?.podIP || '-'}</span>
            {' · '}
            {t('common.fields.hostIP')}{' '}
            <span className="font-mono">{pod.status?.hostIP || '-'}</span>
          </>
        }
        mono
      />
      <WorkloadSummaryCard
        label={t('common.fields.created')}
        value={
          pod.metadata?.creationTimestamp
            ? t('common.messages.timeAgo', {
                time: getAge(pod.metadata.creationTimestamp),
              })
            : '-'
        }
        detail={
          pod.metadata?.creationTimestamp ? (
            <span className="font-mono">
              {formatDate(pod.metadata.creationTimestamp)}
            </span>
          ) : (
            t('common.messages.notCreated')
          )
        }
      />
    </div>
  )
}

function PodInformationCard({ pod }: { pod: Pod }) {
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const ownerInfo = useOwnerInfo(pod.metadata)
  const uid = pod.metadata?.uid
  const priorityClass =
    pod.spec?.priorityClassName || pod.spec?.priority?.toString()
  const nodeSelectorEntries = Object.entries(pod.spec?.nodeSelector || {})
  const nodeSelectorSummary = nodeSelectorEntries
    .map(([key, value]) => `${key}=${value}`)
    .join(', ')
  const schedulerName = pod.spec?.schedulerName
  const volumeTabSearchParams = new URLSearchParams(searchParams)
  volumeTabSearchParams.set('tab', 'volumes')
  const volumeTabSearch = `?${volumeTabSearchParams.toString()}`

  return (
    <Card className="gap-0 overflow-hidden rounded-lg border-border/70 py-0 shadow-none">
      <CardHeader className="px-3 py-2.5 !pb-2.5">
        <CardTitle className="text-balance text-sm">
          {t('common.fields.information')}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-3 pb-3 pt-1">
        <div className="space-y-3">
          <div className="grid gap-x-8 gap-y-2 md:grid-cols-2">
            <WorkloadInfoRow
              label={t('common.fields.owner')}
              truncate={!!ownerInfo}
            >
              {ownerInfo ? (
                ownerInfo.path ? (
                  <Link
                    to={ownerInfo.path}
                    className="app-link inline-block max-w-full truncate"
                  >
                    {ownerInfo.kind}/{ownerInfo.name}
                  </Link>
                ) : (
                  <span>
                    {ownerInfo.kind}/{ownerInfo.name}
                  </span>
                )
              ) : (
                <span className="text-muted-foreground">
                  {t('common.values.none')}
                </span>
              )}
            </WorkloadInfoRow>
            <WorkloadInfoRow label={t('common.fields.started')}>
              {pod.status?.startTime
                ? formatDate(pod.status.startTime, true)
                : t('common.messages.notStarted')}
            </WorkloadInfoRow>
          </div>

          <div className="grid gap-x-8 gap-y-2 border-t border-border/60 pt-3 md:grid-cols-2">
            <WorkloadInfoRow label={t('common.fields.serviceAccount')} mono>
              {pod.spec?.serviceAccountName || '-'}
            </WorkloadInfoRow>
            <WorkloadInfoRow label={t('pods.qosClass')}>
              {pod.status?.qosClass || '-'}
            </WorkloadInfoRow>
            <WorkloadInfoRow label={t('pods.restartPolicy')}>
              {pod.spec?.restartPolicy || '-'}
            </WorkloadInfoRow>
            <WorkloadInfoRow label={t('pods.priorityClass')} mono>
              {priorityClass || '-'}
            </WorkloadInfoRow>
            <WorkloadInfoRow label={t('pods.dnsPolicy')}>
              {pod.spec?.dnsPolicy || '-'}
            </WorkloadInfoRow>
            <WorkloadInfoRow label={t('pods.hostNetwork')}>
              {pod.spec?.hostNetwork
                ? t('common.values.yes')
                : t('common.values.no')}
            </WorkloadInfoRow>
            <WorkloadInfoRow label={t('pods.terminationGrace')}>
              {pod.spec?.terminationGracePeriodSeconds !== undefined
                ? `${pod.spec.terminationGracePeriodSeconds}s`
                : '-'}
            </WorkloadInfoRow>
            <WorkloadInfoRow label={t('common.fields.volumes')}>
              <Link to={volumeTabSearch} className="app-link">
                {pod.spec?.volumes?.length ?? 0}
              </Link>
            </WorkloadInfoRow>
            {pod.spec?.runtimeClassName ? (
              <WorkloadInfoRow label={t('pods.runtimeClass')} mono>
                {pod.spec.runtimeClassName}
              </WorkloadInfoRow>
            ) : null}
            {schedulerName && schedulerName !== 'default-scheduler' ? (
              <WorkloadInfoRow label={t('pods.scheduler')} mono>
                {schedulerName}
              </WorkloadInfoRow>
            ) : null}
            {nodeSelectorEntries.length > 0 ? (
              <WorkloadInfoRow label={t('pods.nodeSelector')} mono>
                {nodeSelectorSummary}
              </WorkloadInfoRow>
            ) : null}
          </div>

          <div className="border-t border-border/60 pt-2">
            <WorkloadInfoRow label="UID" mono truncate={false}>
              <span className="break-all">{uid || '-'}</span>
            </WorkloadInfoRow>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function formatStatusLabel(value: string, t: TranslationFn) {
  const key = value.charAt(0).toLowerCase() + value.slice(1)
  return t(`status.${key}`, { defaultValue: value })
}
