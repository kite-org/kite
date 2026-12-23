import { useEffect, useState } from 'react'
import { IconRobot } from '@tabler/icons-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  AIEffort,
  GeneralSettingUpdateRequest,
  updateGeneralSetting,
  useGeneralSetting,
} from '@/lib/api'
import { translateError } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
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

import { MCPServerManagement } from './mcp-server-management'

const DEFAULT_MODEL = 'gpt-4o-mini'
const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5'
// Mirrors DefaultGeneralOpenAIMaxTokens / DefaultGeneralAnthropicMaxTokens in
// pkg/model/general_setting.go. The default must fit the provider's default
// model output ceiling: gpt-4o-mini caps at 16384, current Claude models reach
// 128K and spend part of the budget on thinking tokens.
const DEFAULT_OPENAI_MAX_TOKENS = 8192
const DEFAULT_ANTHROPIC_MAX_TOKENS = 64000
const defaultMaxTokensForProvider = (provider: 'openai' | 'anthropic') =>
  provider === 'anthropic'
    ? DEFAULT_ANTHROPIC_MAX_TOKENS
    : DEFAULT_OPENAI_MAX_TOKENS
// Mirrors DefaultGeneralAIEffort / GeneralAIEfforts in the same Go file. Effort
// is the depth knob on current Claude models — budget_tokens was removed — and
// xhigh is the recommended level for agentic work.
const DEFAULT_AI_EFFORT: AIEffort = 'xhigh'
const AI_EFFORTS: AIEffort[] = ['low', 'medium', 'high', 'xhigh', 'max']

interface AISettingsFormData {
  aiAgentEnabled: boolean
  aiFloatingEnabled: boolean
  aiAutoApproveEnabled: boolean
  aiProvider: 'openai' | 'anthropic'
  aiModel: string
  aiApiKey: string
  aiApiKeyConfigured: boolean
  aiBaseUrl: string
  aiMaxTokens: number
  aiEffort: AIEffort
}

export function AIManagement() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data, isLoading } = useGeneralSetting()
  const isAIManaged = data?.aiManaged ?? false
  const [formData, setFormData] = useState<AISettingsFormData>({
    aiAgentEnabled: false,
    aiFloatingEnabled: true,
    aiAutoApproveEnabled: true,
    aiProvider: 'openai',
    aiModel: DEFAULT_MODEL,
    aiApiKey: '',
    aiApiKeyConfigured: false,
    aiBaseUrl: '',
    aiMaxTokens: DEFAULT_OPENAI_MAX_TOKENS,
    aiEffort: DEFAULT_AI_EFFORT,
  })

  useEffect(() => {
    if (!data) return
    setFormData({
      aiAgentEnabled: data.aiAgentEnabled,
      aiFloatingEnabled: data.aiFloatingEnabled ?? true,
      aiAutoApproveEnabled: data.aiAutoApproveEnabled ?? true,
      aiProvider: data.aiProvider || 'openai',
      aiModel: data.aiModel || DEFAULT_MODEL,
      aiApiKey: '',
      aiApiKeyConfigured: data.aiApiKeyConfigured ?? false,
      aiBaseUrl: data.aiBaseUrl || '',
      aiMaxTokens:
        data.aiMaxTokens ||
        defaultMaxTokensForProvider(data.aiProvider || 'openai'),
      aiEffort: data.aiEffort || DEFAULT_AI_EFFORT,
    })
  }, [data])

  const mutation = useMutation({
    mutationFn: (payload: GeneralSettingUpdateRequest) =>
      updateGeneralSetting(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({
        predicate: (query) =>
          query.queryKey[0] === 'general-setting' ||
          query.queryKey[0] === 'ai-status' ||
          query.queryKey[0] === 'bootstrap',
      })
      toast.success(t('aiManagement.messages.updated', 'AI settings updated'))
    },
    onError: (error) => {
      toast.error(translateError(error, t))
    },
  })

  const handleSave = () => {
    if (isAIManaged) {
      mutation.mutate({
        aiFloatingEnabled: formData.aiFloatingEnabled,
        aiAutoApproveEnabled: formData.aiAutoApproveEnabled,
      })
      return
    }

    const defaultModel =
      formData.aiProvider === 'anthropic'
        ? DEFAULT_ANTHROPIC_MODEL
        : DEFAULT_MODEL

    if (formData.aiAgentEnabled && !formData.aiModel.trim()) {
      toast.error(
        t('generalManagement.errors.modelRequired', 'Model is required')
      )
      return
    }
    if (
      formData.aiAgentEnabled &&
      !formData.aiApiKey.trim() &&
      !formData.aiApiKeyConfigured
    ) {
      toast.error(
        t(
          'generalManagement.errors.apiKeyRequired',
          'API Key is required when AI Agent is enabled'
        )
      )
      return
    }

    const payload: GeneralSettingUpdateRequest = {
      aiAgentEnabled: formData.aiAgentEnabled,
      aiFloatingEnabled: formData.aiFloatingEnabled,
      aiAutoApproveEnabled: formData.aiAutoApproveEnabled,
      aiProvider: formData.aiProvider,
      aiModel: formData.aiModel.trim() || defaultModel,
      aiBaseUrl: formData.aiBaseUrl.trim(),
      aiMaxTokens:
        formData.aiMaxTokens ||
        defaultMaxTokensForProvider(formData.aiProvider),
      aiEffort: formData.aiEffort,
    }
    if (formData.aiApiKey.trim()) {
      payload.aiApiKey = formData.aiApiKey.trim()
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
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <IconRobot className="h-5 w-5" />
            {t('generalManagement.aiAgent.title', 'AI Agent')}
          </CardTitle>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="rounded-lg border">
            <div className="flex items-center justify-between p-3">
              <div className="space-y-1">
                <Label className="text-sm font-medium">
                  {t('generalManagement.aiAgent.title', 'AI Agent')}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'generalManagement.aiAgent.description',
                    'Enable AI assistant and configure model endpoint.'
                  )}
                </p>
                {isAIManaged && (
                  <p className="text-xs text-muted-foreground">
                    {t('generalManagement.aiAgent.managedByConfig')}
                  </p>
                )}
              </div>
              <Switch
                disabled={isAIManaged}
                checked={formData.aiAgentEnabled}
                onCheckedChange={(checked) =>
                  setFormData((prev) => ({ ...prev, aiAgentEnabled: checked }))
                }
              />
            </div>

            {formData.aiAgentEnabled && (
              <div className="space-y-4 border-t p-3">
                <div className="space-y-2">
                  <Label htmlFor="ai-settings-provider">
                    {t('aiManagement.form.provider', 'Provider')}
                  </Label>
                  <Select
                    disabled={isAIManaged}
                    value={formData.aiProvider}
                    onValueChange={(value: 'openai' | 'anthropic') =>
                      setFormData((prev) => {
                        const previousDefault =
                          prev.aiProvider === 'anthropic'
                            ? DEFAULT_ANTHROPIC_MODEL
                            : DEFAULT_MODEL
                        const nextDefault =
                          value === 'anthropic'
                            ? DEFAULT_ANTHROPIC_MODEL
                            : DEFAULT_MODEL
                        const model = prev.aiModel.trim()

                        return {
                          ...prev,
                          aiProvider: value,
                          aiModel:
                            !model || model === previousDefault
                              ? nextDefault
                              : prev.aiModel,
                          aiMaxTokens:
                            prev.aiMaxTokens ===
                            defaultMaxTokensForProvider(prev.aiProvider)
                              ? defaultMaxTokensForProvider(value)
                              : prev.aiMaxTokens,
                        }
                      })
                    }
                  >
                    <SelectTrigger id="ai-settings-provider">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="openai">OpenAI Compatible</SelectItem>
                      <SelectItem value="anthropic">
                        Anthropic Compatible
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="ai-settings-model">
                    {t('generalManagement.aiAgent.form.model', 'Model')}
                  </Label>
                  <Input
                    id="ai-settings-model"
                    disabled={isAIManaged}
                    value={formData.aiModel}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        aiModel: e.target.value,
                      }))
                    }
                    placeholder={
                      formData.aiProvider === 'anthropic'
                        ? DEFAULT_ANTHROPIC_MODEL
                        : DEFAULT_MODEL
                    }
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="ai-settings-api-key">
                    {t('generalManagement.aiAgent.form.apiKey', 'API Key')}
                  </Label>
                  <Input
                    id="ai-settings-api-key"
                    disabled={isAIManaged}
                    type="password"
                    value={formData.aiApiKey}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        aiApiKey: e.target.value,
                      }))
                    }
                    placeholder={
                      formData.aiApiKeyConfigured
                        ? t(
                            'generalManagement.aiAgent.form.apiKeyPlaceholder',
                            'Leave empty to keep current API Key'
                          )
                        : 'sk-...'
                    }
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="ai-settings-base-url">
                    {t('generalManagement.aiAgent.form.baseUrl', 'Base URL')}
                  </Label>
                  <Input
                    id="ai-settings-base-url"
                    disabled={isAIManaged}
                    value={formData.aiBaseUrl}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        aiBaseUrl: e.target.value,
                      }))
                    }
                    placeholder={
                      formData.aiProvider === 'anthropic'
                        ? 'https://api.anthropic.com'
                        : 'https://api.openai.com/v1'
                    }
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="ai-settings-max-tokens">
                    {t(
                      'generalManagement.aiAgent.form.maxTokens',
                      'Max Tokens'
                    )}
                  </Label>
                  <Input
                    id="ai-settings-max-tokens"
                    disabled={isAIManaged}
                    type="number"
                    min="1"
                    value={formData.aiMaxTokens || ''}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        // Keep an empty field empty. Substituting the default here
                        // makes the box jump while the user is still typing, so the
                        // fallback is applied on save instead.
                        aiMaxTokens: parseInt(e.target.value) || 0,
                      }))
                    }
                    placeholder={String(
                      defaultMaxTokensForProvider(formData.aiProvider)
                    )}
                  />
                  <p className="text-muted-foreground text-xs">
                    {t(
                      'generalManagement.aiAgent.form.maxTokensHint',
                      'Ceiling on a single response. On Claude models thinking and answer share this budget, so a small value truncates the answer.'
                    )}
                  </p>
                </div>

                {formData.aiProvider === 'anthropic' && (
                  <div className="space-y-2">
                    <Label htmlFor="ai-settings-effort">
                      {t(
                        'generalManagement.aiAgent.form.effort',
                        'Reasoning Effort'
                      )}
                    </Label>
                    <Select
                      disabled={isAIManaged}
                      value={formData.aiEffort}
                      onValueChange={(value: AIEffort) =>
                        setFormData((prev) => ({ ...prev, aiEffort: value }))
                      }
                    >
                      <SelectTrigger id="ai-settings-effort">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {AI_EFFORTS.map((effort) => (
                          <SelectItem key={effort} value={effort}>
                            {t(
                              `generalManagement.aiAgent.form.effortLevel.${effort}`,
                              effort
                            )}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-muted-foreground text-xs">
                      {t(
                        'generalManagement.aiAgent.form.effortHint',
                        'How much the model reasons and how many tools it uses. Higher costs more tokens; xhigh suits cluster troubleshooting. Models that do not support effort (e.g. Claude Sonnet 4.5) ignore it.'
                      )}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {formData.aiAgentEnabled && (
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-lg border p-3">
                <div className="space-y-1">
                  <Label
                    htmlFor="ai-settings-floating-chat"
                    className="text-sm font-medium"
                  >
                    {t('aiManagement.floatingChat.title', 'Floating AI Button')}
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'aiManagement.floatingChat.description',
                      'Show the quick-access AI button in the bottom-right corner. You can still open AI from the sidebar when hidden.'
                    )}
                  </p>
                </div>
                <Switch
                  id="ai-settings-floating-chat"
                  checked={formData.aiFloatingEnabled}
                  onCheckedChange={(checked) =>
                    setFormData((prev) => ({
                      ...prev,
                      aiFloatingEnabled: checked,
                    }))
                  }
                />
              </div>

              <div className="flex items-center justify-between rounded-lg border p-3">
                <div className="space-y-1">
                  <Label
                    htmlFor="ai-settings-auto-approve"
                    className="text-sm font-medium"
                  >
                    {t(
                      'aiManagement.autoApprove.title',
                      'Allow Auto-approve Mode'
                    )}
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'aiManagement.autoApprove.description',
                      'Allow users to switch a chat session to Auto-approve mode to run mutations without per-action confirmation. When disabled, this mode is hidden and blocked.'
                    )}
                  </p>
                </div>
                <Switch
                  id="ai-settings-auto-approve"
                  checked={formData.aiAutoApproveEnabled}
                  onCheckedChange={(checked) =>
                    setFormData((prev) => ({
                      ...prev,
                      aiAutoApproveEnabled: checked,
                    }))
                  }
                />
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <Button
              onClick={handleSave}
              disabled={
                (isAIManaged && !formData.aiAgentEnabled) || mutation.isPending
              }
            >
              {t('common.actions.save', 'Save')}
            </Button>
          </div>
        </CardContent>
      </Card>
      <MCPServerManagement />
    </div>
  )
}
