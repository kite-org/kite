import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { usePageTitle } from '@/hooks/use-page-title'
import { ResponsiveTabs } from '@/components/ui/responsive-tabs'
import { createSettingsTabs } from '@/components/settings/settings-sections'

export function SettingsPage() {
  const { t } = useTranslation()
  const tabs = useMemo(() => createSettingsTabs(t), [t])

  usePageTitle('Settings')

  return (
    <div className="space-y-2">
      <div className="mb-4">
        <div className="mb-1.5 flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-balance">
            {t('settings.title', 'Settings')}
          </h1>
        </div>
        <p className="text-sm text-pretty text-muted-foreground">
          {t('settings.description', 'Manage clusters, roles and permissions')}
        </p>
      </div>

      <ResponsiveTabs tabs={tabs} />
    </div>
  )
}
