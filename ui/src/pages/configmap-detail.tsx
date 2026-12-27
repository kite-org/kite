import { ConfigMap } from 'kubernetes-types/core/v1'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { updateResourceFromYaml, useResource } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { KeyValueDataViewer } from '@/components/key-value-data-viewer'
import { ResourceOverview } from '@/components/resource-overview'
import { ResourceYaml } from '@/components/resource-yaml'

import { ResourceDetailShell } from './resource-detail-shell'

export function ConfigMapDetail(props: { namespace: string; name: string }) {
  const { namespace, name } = props
  const { t } = useTranslation()

  const { data, isLoading, isError, error, refetch } = useResource(
    'configmaps',
    name,
    namespace
  )
  const dataCount = data ? Object.keys(data.data || {}).length : 0
  const binaryDataCount = data ? Object.keys(data.binaryData || {}).length : 0
  const totalCount = dataCount + binaryDataCount

  const handleSaveYaml = async (content: ConfigMap, original: ConfigMap) => {
    await updateResourceFromYaml(
      'configmaps',
      name,
      namespace,
      original,
      content
    )
    toast.success('YAML saved successfully')
    await refetch()
  }

  return (
    <ResourceDetailShell
      resourceType="configmaps"
      resourceLabel="ConfigMap"
      name={name}
      namespace={namespace}
      data={data}
      isLoading={isLoading}
      error={isError ? error : null}
      onRefresh={refetch}
      tabs={[
        {
          value: 'overview',
          label: t('common.tabs.overview'),
          content: data ? (
            <ResourceOverview
              resourceType="configmaps"
              name={name}
              namespace={namespace}
              metadata={data.metadata}
              fields={[
                {
                  label: t('common.fields.keys'),
                  value: totalCount,
                },
                {
                  label: t('common.fields.data'),
                  value: dataCount,
                },
                {
                  label: t('common.fields.binaryData'),
                  value: binaryDataCount,
                },
                {
                  label: t('common.fields.resourceVersion'),
                  value: data.metadata?.resourceVersion || '-',
                  mono: true,
                },
              ]}
            />
          ) : null,
        },
        {
          value: 'data',
          label: (
            <>
              Data
              {totalCount > 0 ? (
                <Badge variant="secondary">{totalCount}</Badge>
              ) : null}
            </>
          ),
          content: data ? (
            <div className="space-y-4">
              {dataCount > 0 && (
                <KeyValueDataViewer
                  entries={data.data!}
                  emptyMessage="No data entries"
                />
              )}
              {binaryDataCount > 0 && (
                <div className="space-y-2">
                  <p className="text-2xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                    Binary Data
                  </p>
                  <KeyValueDataViewer
                    entries={Object.fromEntries(
                      Object.entries(data.binaryData || {}).map(
                        ([key, value]) => [key, atob(value)]
                      )
                    )}
                    emptyMessage="No binary data entries"
                  />
                </div>
              )}
            </div>
          ) : null,
        },
        {
          value: 'yaml',
          label: t('common.tabs.yaml'),
          content: ({ resource, refreshKey }) => (
            <ResourceYaml
              key={refreshKey}
              value={resource}
              onSave={handleSaveYaml}
              fillHeight
            />
          ),
        },
      ]}
    />
  )
}
