import { useState } from 'react'
import { IconEdit, IconServer } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'

import { Cluster } from '@/types/api'
import { ClusterCreateRequest } from '@/lib/api'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

interface ClusterDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  cluster?: Cluster | null
  onSubmit: (clusterData: ClusterCreateRequest) => void
}

function createClusterFormData(cluster?: Cluster | null) {
  return {
    name: cluster?.name || '',
    description: cluster?.description || '',
    config: cluster?.config || '',
    prometheusURL: cluster?.prometheusURL || '',
    prometheusUsername: cluster?.prometheusUsername || '',
    prometheusPassword: '',
    enabled: cluster?.enabled ?? true,
    isDefault: cluster?.isDefault ?? false,
    inCluster: cluster?.inCluster ?? false,
    clusterAgent: cluster?.clusterAgent ?? false,
    impersonate: cluster?.impersonate ?? false,
    impersonateUsernamePrefix: cluster?.impersonateUsernamePrefix || '',
    impersonateGroupsPrefix: cluster?.impersonateGroupsPrefix || '',
  }
}

export function ClusterDialog({
  open,
  onOpenChange,
  cluster,
  onSubmit,
}: ClusterDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <ClusterDialogContent
          key={cluster?.id ?? 'new'}
          cluster={cluster}
          onOpenChange={onOpenChange}
          onSubmit={onSubmit}
        />
      ) : null}
    </Dialog>
  )
}

function ClusterDialogContent({
  cluster,
  onOpenChange,
  onSubmit,
}: Omit<ClusterDialogProps, 'open'>) {
  const { t } = useTranslation()
  const isEditMode = !!cluster

  const [formData, setFormData] = useState(() => createClusterFormData(cluster))

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    onSubmit(formData)
  }

  const handleChange = (field: string, value: string | boolean) => {
    setFormData((prev) => ({
      ...prev,
      [field]: value,
    }))
  }

  return (
    <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          {isEditMode ? (
            <IconEdit className="h-5 w-5" />
          ) : (
            <IconServer className="h-5 w-5" />
          )}
          {isEditMode
            ? t('clusterManagement.dialog.editTitle', 'Edit Cluster')
            : t('clusterManagement.dialog.createTitle', 'Add New Cluster')}
        </DialogTitle>
      </DialogHeader>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="cluster-name">
              {t('clusterManagement.dialog.name', 'Cluster Name')} *
            </Label>
            <Input
              id="cluster-name"
              value={formData.name}
              onChange={(e) => handleChange('name', e.target.value)}
              placeholder={t(
                'clusterManagement.dialog.namePlaceholder',
                'e.g., production, staging'
              )}
              required
            />
          </div>

          {!isEditMode && (
            <div className="space-y-2">
              <Label htmlFor="cluster-type">
                {t('clusterManagement.dialog.type', 'Cluster Type')}
              </Label>
              <Select
                value={
                  formData.clusterAgent
                    ? 'clusterAgent'
                    : formData.inCluster
                      ? 'inCluster'
                      : 'external'
                }
                onValueChange={(value) => {
                  setFormData((prev) => ({
                    ...prev,
                    clusterAgent: value === 'clusterAgent',
                    inCluster: value === 'inCluster',
                    config: value === 'external' ? prev.config : '',
                  }))
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="external">
                    {t('clusterManagement.type.external', 'External Cluster')}
                  </SelectItem>
                  <SelectItem value="inCluster">
                    {t('clusterManagement.type.inCluster', 'In-Cluster')}
                  </SelectItem>
                  <SelectItem value="clusterAgent">
                    {t('clusterManagement.type.clusterAgent', 'Cluster Agent')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="cluster-description">
            {t('clusterManagement.dialog.description', 'Description')}
          </Label>
          <Textarea
            id="cluster-description"
            value={formData.description}
            onChange={(e) => handleChange('description', e.target.value)}
            placeholder={t(
              'clusterManagement.dialog.descriptionPlaceholder',
              'Brief description of this cluster'
            )}
            rows={2}
          />
        </div>

        {!formData.inCluster && !formData.clusterAgent && (
          <div className="space-y-2">
            <Label htmlFor="cluster-config">
              {t('clusterManagement.dialog.config', 'Kubeconfig')}
              {!isEditMode && ' *'}
            </Label>
            {isEditMode && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'common.messages.keepCurrentConfiguration',
                  'Leave empty to keep current configuration'
                )}
              </p>
            )}
            <Textarea
              id="cluster-config"
              value={formData.config}
              onChange={(e) => handleChange('config', e.target.value)}
              placeholder={t(
                'clusterManagement.dialog.configPlaceholder',
                'Paste your kubeconfig content here...'
              )}
              rows={8}
              className="text-sm"
              required={
                !isEditMode && !formData.inCluster && !formData.clusterAgent
              }
            />
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="prometheus-url">
            {t('clusterManagement.dialog.prometheusUrl', 'Prometheus URL')}
          </Label>
          <Input
            id="prometheus-url"
            value={formData.prometheusURL}
            onChange={(e) => handleChange('prometheusURL', e.target.value)}
            type="url"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="prometheus-username">
              {t(
                'clusterManagement.dialog.prometheusUsername',
                'Prometheus Username'
              )}
            </Label>
            <Input
              id="prometheus-username"
              value={formData.prometheusUsername}
              onChange={(e) =>
                handleChange('prometheusUsername', e.target.value)
              }
              autoComplete="off"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="prometheus-password">
              {t(
                'clusterManagement.dialog.prometheusPassword',
                'Prometheus Password'
              )}
            </Label>
            <Input
              id="prometheus-password"
              value={formData.prometheusPassword}
              onChange={(e) =>
                handleChange('prometheusPassword', e.target.value)
              }
              type="password"
              autoComplete="new-password"
              required={
                !!formData.prometheusUsername &&
                (!isEditMode || !cluster?.prometheusUsername)
              }
            />
            {isEditMode && formData.prometheusUsername && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'clusterManagement.dialog.prometheusPasswordHint',
                  'Leave empty to keep the current password'
                )}
              </p>
            )}
          </div>
        </div>

        {/* Cluster Status Controls */}
        <div className="space-y-4 border-t pt-4">
          {/* Enabled Status */}
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <Label htmlFor="cluster-enabled">
                {t('clusterManagement.dialog.enabled', 'Enable Cluster')}
              </Label>
            </div>
            <Switch
              id="cluster-enabled"
              checked={formData.enabled}
              onCheckedChange={(checked) => handleChange('enabled', checked)}
            />
          </div>

          {/* Default Status */}
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <Label htmlFor="cluster-default">
                {t('clusterManagement.dialog.isDefault', 'Set as Default')}
              </Label>
              <p className="text-xs text-muted-foreground">
                {t(
                  'common.messages.defaultClusterDescription',
                  'Use this cluster as the default for new operations'
                )}
              </p>
            </div>
            <Switch
              id="cluster-default"
              checked={formData.isDefault}
              onCheckedChange={(checked) => handleChange('isDefault', checked)}
            />
          </div>

          {/* Kubernetes Impersonation */}
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <Label htmlFor="cluster-impersonate">
                {t(
                  'clusterManagement.dialog.impersonate',
                  'Kubernetes Impersonation'
                )}
              </Label>
              <p className="text-xs text-muted-foreground">
                {t(
                  'clusterManagement.dialog.impersonateDescription',
                  'Forward the current Kite user and groups to the Kubernetes API server for native RBAC and audit logging'
                )}
              </p>
            </div>
            <Switch
              id="cluster-impersonate"
              checked={formData.impersonate}
              onCheckedChange={(checked) =>
                handleChange('impersonate', checked)
              }
            />
          </div>

          {formData.impersonate && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="impersonate-username-prefix">
                  {t(
                    'clusterManagement.dialog.impersonateUsernamePrefix',
                    'Username Prefix'
                  )}
                </Label>
                <Input
                  id="impersonate-username-prefix"
                  value={formData.impersonateUsernamePrefix}
                  onChange={(e) =>
                    handleChange('impersonateUsernamePrefix', e.target.value)
                  }
                  placeholder={t(
                    'clusterManagement.dialog.impersonatePrefixPlaceholder',
                    'e.g., oidc:'
                  )}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="impersonate-groups-prefix">
                  {t(
                    'clusterManagement.dialog.impersonateGroupsPrefix',
                    'Groups Prefix'
                  )}
                </Label>
                <Input
                  id="impersonate-groups-prefix"
                  value={formData.impersonateGroupsPrefix}
                  onChange={(e) =>
                    handleChange('impersonateGroupsPrefix', e.target.value)
                  }
                  placeholder={t(
                    'clusterManagement.dialog.impersonatePrefixPlaceholder',
                    'e.g., oidc:'
                  )}
                />
              </div>
            </div>
          )}
        </div>

        {formData.inCluster && (
          <div className="p-4 bg-blue-50 dark:bg-blue-950/20 rounded-lg border border-blue-200 dark:border-blue-800">
            <p className="text-sm text-blue-700 dark:text-blue-300">
              {t(
                'common.messages.inClusterConfiguration',
                'This cluster uses the in-cluster service account configuration. No additional kubeconfig is required.'
              )}
            </p>
          </div>
        )}
        {formData.clusterAgent && (
          <div className="p-4 bg-blue-50 dark:bg-blue-950/20 rounded-lg border border-blue-200 dark:border-blue-800">
            <p className="text-sm text-blue-700 dark:text-blue-300">
              {t(
                'clusterManagement.dialog.clusterAgentDescription',
                'Create the cluster first, then run the generated command inside the target cluster.'
              )}
            </p>
          </div>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            {t('common.actions.cancel', 'Cancel')}
          </Button>
          <Button
            type="submit"
            disabled={
              !formData.name ||
              (!isEditMode &&
                !formData.inCluster &&
                !formData.clusterAgent &&
                !formData.config)
            }
          >
            {isEditMode
              ? t('common.actions.saveChanges', 'Save Changes')
              : t('clusterManagement.actions.add', 'Add Cluster')}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
