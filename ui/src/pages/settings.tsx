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
    <div className="flex flex-col gap-2 md:gap-1">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold text-balance">
          {t('settings.title', 'Settings')}
        </h1>
        <p className="text-sm text-pretty text-muted-foreground">
          {t('settings.description', 'Manage clusters, roles and permissions')}
        </p>
      </div>

      <ResponsiveTabs tabs={tabs} />
    </div>
  )
}
