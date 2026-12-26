import { useEffect, useState } from 'react'
import {
  IconLink,
  IconMessage,
  IconPuzzle,
  IconServer,
  IconSettings,
  IconTerminal2,
} from '@tabler/icons-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  GeneralSettingUpdateRequest,
  updateGeneralSetting,
  useGeneralSetting,
} from '@/lib/api'
import { isDesktop } from '@/lib/desktop'
import { translateError } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

const DEFAULT_KUBECTL_IMAGE = 'zzde/kubectl:latest'
const DEFAULT_NODE_TERMINAL_IMAGE = 'busybox:latest'
const DEFAULT_CLUSTER_AGENT_IMAGE = 'ghcr.io/kite-org/kite:latest'

interface GeneralSettingsFormData {
  kubectlEnabled: boolean
  kubectlImage: string
  nodeTerminalImage: string
  clusterAgentImage: string
  pluginCatalogUrl: string
  allowedImageRegistries: string
  enableAnalytics: boolean
  enableVersionCheck: boolean
  loginPrompt: string
}

export function GeneralManagement({
  showLoginPrompt = true,
}: {
  showLoginPrompt?: boolean
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data, isLoading } = useGeneralSetting()
  const isAllowedImageRegistriesManaged =
    data?.allowedImageRegistriesManaged ?? false
  const [formData, setFormData] = useState<GeneralSettingsFormData>({
    kubectlEnabled: true,
    kubectlImage: DEFAULT_KUBECTL_IMAGE,
    nodeTerminalImage: DEFAULT_NODE_TERMINAL_IMAGE,
    clusterAgentImage: DEFAULT_CLUSTER_AGENT_IMAGE,
    pluginCatalogUrl: '',
    allowedImageRegistries: '',
    enableAnalytics: true,
    enableVersionCheck: true,
    loginPrompt: '',
  })

  useEffect(() => {
    if (!data) return
    setFormData({
      kubectlEnabled: data.kubectlEnabled ?? true,
      kubectlImage: data.kubectlImage || DEFAULT_KUBECTL_IMAGE,
      nodeTerminalImage: data.nodeTerminalImage || DEFAULT_NODE_TERMINAL_IMAGE,
      clusterAgentImage: data.clusterAgentImage || DEFAULT_CLUSTER_AGENT_IMAGE,
      pluginCatalogUrl: data.pluginCatalogUrl,
      allowedImageRegistries: (data.allowedImageRegistries || []).join('\n'),
      enableAnalytics: data.enableAnalytics ?? false,
      enableVersionCheck: data.enableVersionCheck ?? true,
      loginPrompt: data.loginPrompt || '',
    })
  }, [data])

  const mutation = useMutation({
    mutationFn: (payload: GeneralSettingUpdateRequest) =>
      updateGeneralSetting(payload),
    onSuccess: (_, payload) => {
      queryClient.invalidateQueries({
        predicate: (query) =>
          query.queryKey[0] === 'general-setting' ||
          query.queryKey[0] === 'bootstrap',
      })
      if (payload.pluginCatalogUrl !== data?.pluginCatalogUrl) {
        queryClient.invalidateQueries({ queryKey: ['plugins', 'catalog'] })
        queryClient.invalidateQueries({ queryKey: ['plugins', 'readme'] })
      }
      toast.success(
        t('generalManagement.messages.updated', 'General settings updated')
      )
    },
    onError: (error) => {
      toast.error(translateError(error, t))
    },
  })

  const handleSave = () => {
    if (formData.kubectlEnabled && !formData.kubectlImage.trim()) {
      toast.error(
        t(
          'generalManagement.errors.kubectlImageRequired',
          'Kubectl image is required when kubectl is enabled'
        )
      )
      return
    }
    if (!formData.nodeTerminalImage.trim()) {
      toast.error(
        t(
          'generalManagement.errors.nodeTerminalImageRequired',
          'Node terminal image is required'
        )
      )
      return
    }

    const payload: GeneralSettingUpdateRequest = {
      kubectlEnabled: formData.kubectlEnabled,
      kubectlImage: formData.kubectlImage.trim() || DEFAULT_KUBECTL_IMAGE,
      nodeTerminalImage:
        formData.nodeTerminalImage.trim() || DEFAULT_NODE_TERMINAL_IMAGE,
      clusterAgentImage:
        formData.clusterAgentImage.trim() || DEFAULT_CLUSTER_AGENT_IMAGE,
      pluginCatalogUrl: formData.pluginCatalogUrl.trim(),
      enableAnalytics: formData.enableAnalytics,
      enableVersionCheck: formData.enableVersionCheck,
      loginPrompt: formData.loginPrompt.trim(),
    }
    if (!isAllowedImageRegistriesManaged) {
      payload.allowedImageRegistries = formData.allowedImageRegistries
        .split(/[\n,]+/)
        .map((entry) => entry.trim())
        .filter(Boolean)
    }

    mutation.mutate(payload)
  }

  if (isLoading && !data) {
    return (
      <div className="flex items-center justify-center py-8">
        <div className="text-muted-foreground">
          {t('common.messages.loading', 'Loading...')}
        </div>
      </div>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <IconSettings className="h-5 w-5" />
          {t('generalManagement.title', 'General')}
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-6">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-1">
              <Label
                htmlFor="general-kubectl-enabled"
                className="flex items-center gap-2 text-sm font-medium"
              >
                <IconTerminal2 className="h-4 w-4" />
                {t('generalManagement.kubectl.title', 'Kubectl')}
              </Label>
              <p className="text-xs text-pretty text-muted-foreground">
                {t(
                  'generalManagement.kubectl.description',
                  'Enable kubectl terminal and configure runtime image.'
                )}
              </p>
            </div>
            <Switch
              id="general-kubectl-enabled"
              checked={formData.kubectlEnabled}
              onCheckedChange={(checked) =>
                setFormData((prev) => ({ ...prev, kubectlEnabled: checked }))
              }
            />
          </div>

          {formData.kubectlEnabled && (
            <div className="space-y-1.5">
              <Label htmlFor="general-kubectl-image">
                {t('generalManagement.kubectl.form.image', 'Image')}
              </Label>
              <Input
                id="general-kubectl-image"
                value={formData.kubectlImage}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    kubectlImage: e.target.value,
                  }))
                }
                placeholder={DEFAULT_KUBECTL_IMAGE}
              />
            </div>
          )}
        </div>

        <div className="space-y-2.5">
          <div className="space-y-1">
            <Label className="flex items-center gap-2 text-sm font-medium">
              <IconTerminal2 className="h-4 w-4" />
              {t('generalManagement.nodeTerminal.title', 'Node Terminal')}
            </Label>
            <p className="text-xs text-pretty text-muted-foreground">
              {t(
                'generalManagement.nodeTerminal.description',
                'Configure runtime image used for node terminal sessions.'
              )}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="general-node-terminal-image">
              {t('generalManagement.nodeTerminal.form.image', 'Image')}
            </Label>
            <Input
              id="general-node-terminal-image"
              value={formData.nodeTerminalImage}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  nodeTerminalImage: e.target.value,
                }))
              }
              placeholder={DEFAULT_NODE_TERMINAL_IMAGE}
            />
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="space-y-1">
            <Label className="flex items-center gap-2 text-sm font-medium">
              <IconLink className="h-4 w-4" />
              {t('generalManagement.clusterAgent.title', 'Cluster Agent Image')}
            </Label>
            <p className="text-xs text-pretty text-muted-foreground">
              {t(
                'generalManagement.clusterAgent.description',
                'Container image used when generating the Cluster Agent manifest for Cluster Agent clusters.'
              )}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="general-cluster-agent-image">
              {t('generalManagement.clusterAgent.form.image', 'Image')}
            </Label>
            <Input
              id="general-cluster-agent-image"
              value={formData.clusterAgentImage}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  clusterAgentImage: e.target.value,
                }))
              }
              placeholder={DEFAULT_CLUSTER_AGENT_IMAGE}
            />
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="space-y-1">
            <Label className="flex items-center gap-2 text-sm font-medium">
              <IconPuzzle className="h-4 w-4" />
              {t('generalManagement.pluginCatalog.title')}
            </Label>
            <p
              id="general-plugin-catalog-description"
              className="text-xs text-pretty text-muted-foreground"
            >
              {t('generalManagement.pluginCatalog.description')}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="general-plugin-catalog-url">
              {t('generalManagement.pluginCatalog.url')}
            </Label>
            <Input
              id="general-plugin-catalog-url"
              type="url"
              value={formData.pluginCatalogUrl}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  pluginCatalogUrl: e.target.value,
                }))
              }
              placeholder="https://plugins.kitehq.dev/catalog.json"
              aria-describedby="general-plugin-catalog-description"
            />
          </div>
        </div>

        {!isDesktop && (
          <div className="space-y-2.5">
            <div className="space-y-1">
              <Label className="flex items-center gap-2 text-sm font-medium">
                <IconServer className="h-4 w-4" />
                {t(
                  'generalManagement.allowedImageRegistries.title',
                  'Allowed Private Image Registries'
                )}
              </Label>
              <p className="text-xs text-pretty text-muted-foreground">
                {t(
                  'generalManagement.allowedImageRegistries.description',
                  'Allow image tag lookups against private or internal registries (one per line, e.g. harbor.internal, 10.0.0.5:5000, *.corp.local). Public registries are allowed by default.'
                )}
              </p>
              {isAllowedImageRegistriesManaged && (
                <p className="text-xs text-pretty text-muted-foreground">
                  {t(
                    'generalManagement.allowedImageRegistries.managedByConfig',
                    'Allowed image registries are managed by the configuration file and are read-only here.'
                  )}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="general-allowed-image-registries">
                {t(
                  'generalManagement.allowedImageRegistries.form.registries',
                  'Registries'
                )}
              </Label>
              <Textarea
                id="general-allowed-image-registries"
                disabled={isAllowedImageRegistriesManaged}
                value={formData.allowedImageRegistries}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    allowedImageRegistries: e.target.value,
                  }))
                }
                placeholder={t(
                  'generalManagement.allowedImageRegistries.form.placeholder',
                  'harbor.internal\n10.0.0.5:5000\n*.corp.local'
                )}
              />
            </div>
          </div>
        )}

        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-sm font-medium">
              {t('generalManagement.runtime.title', 'Runtime')}
            </Label>
            <p className="text-xs text-pretty text-muted-foreground">
              {t(
                'generalManagement.runtime.description',
                'Configure analytics and version checking behavior.'
              )}
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="general-enable-analytics" className="text-sm">
                {t(
                  'generalManagement.runtime.form.enableAnalytics',
                  'Enable analytics'
                )}
              </Label>
              <Switch
                id="general-enable-analytics"
                checked={formData.enableAnalytics}
                onCheckedChange={(checked) =>
                  setFormData((prev) => ({ ...prev, enableAnalytics: checked }))
                }
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="general-enable-version-check" className="text-sm">
                {t(
                  'generalManagement.runtime.form.enableVersionCheck',
                  'Enable version check'
                )}
              </Label>
              <Switch
                id="general-enable-version-check"
                checked={formData.enableVersionCheck}
                onCheckedChange={(checked) =>
                  setFormData((prev) => ({
                    ...prev,
                    enableVersionCheck: checked,
                  }))
                }
              />
            </div>
          </div>
        </div>

        {showLoginPrompt && (
          <div className="space-y-2.5">
            <div className="space-y-1">
              <Label className="flex items-center gap-2 text-sm font-medium">
                <IconMessage className="h-4 w-4" />
                {t('generalManagement.loginPrompt.title', 'Login Prompt')}
              </Label>
              <p className="text-xs text-pretty text-muted-foreground">
                {t(
                  'generalManagement.loginPrompt.description',
                  'Show a custom message on the login page.'
                )}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="general-login-prompt">
                {t('generalManagement.loginPrompt.form.message', 'Message')}
              </Label>
              <Textarea
                id="general-login-prompt"
                value={formData.loginPrompt}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    loginPrompt: e.target.value,
                  }))
                }
                placeholder={t(
                  'generalManagement.loginPrompt.form.placeholder',
                  'Leave empty to hide the login prompt'
                )}
              />
            </div>
          </div>
        )}

        <div className="flex justify-end pt-2">
          <Button onClick={handleSave} disabled={mutation.isPending}>
            {t('common.actions.save', 'Save')}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
