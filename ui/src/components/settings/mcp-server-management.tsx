import { useState } from 'react'
import {
  IconEdit,
  IconLoader2,
  IconPlugConnected,
  IconPlus,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  createMCPServer,
  deleteMCPServer,
  MCPConfirmationPolicy,
  MCPServer,
  MCPServerUpsertRequest,
  MCPToolSummary,
  MCPTransport,
  testMCPServerConfig,
  updateMCPServer,
  useMCPServers,
} from '@/lib/api'
import { translateError } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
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

interface HeaderEntry {
  key: string
  value: string
}

interface MCPFormState {
  name: string
  url: string
  transport: MCPTransport
  timeoutSeconds: number
  confirmationPolicy: MCPConfirmationPolicy
  description: string
  enabled: boolean
  headers: HeaderEntry[]
  clearHeaders: boolean
  disabledTools: string[]
}

const emptyFormState = (): MCPFormState => ({
  name: '',
  url: '',
  transport: 'streamable_http',
  timeoutSeconds: 30,
  confirmationPolicy: 'non_read_only',
  description: '',
  enabled: true,
  headers: [],
  clearHeaders: false,
  disabledTools: [],
})

interface MCPServerPreset {
  id: string
  label: string
  badgeKey: 'ready' | 'template'
  name: string
  url: string
  transport: MCPTransport
  confirmationPolicy: MCPConfirmationPolicy
  descriptionKey: string
  descriptionDefault: string
  headers?: HeaderEntry[]
}

const MCP_SERVER_PRESETS: MCPServerPreset[] = [
  {
    id: 'deepwiki',
    label: 'DeepWiki',
    badgeKey: 'ready',
    name: 'deepwiki',
    url: 'https://mcp.deepwiki.com/mcp',
    transport: 'streamable_http',
    confirmationPolicy: 'never',
    descriptionKey: 'aiManagement.mcp.presets.deepwikiDesc',
    descriptionDefault: 'Public GitHub repository docs & architecture',
  },
  {
    id: 'context7',
    label: 'Context7',
    badgeKey: 'ready',
    name: 'context7',
    url: 'https://mcp.context7.com/mcp',
    transport: 'streamable_http',
    confirmationPolicy: 'never',
    descriptionKey: 'aiManagement.mcp.presets.context7Desc',
    descriptionDefault: 'Up-to-date library & framework documentation',
  },
  {
    id: 'github',
    label: 'GitHub',
    badgeKey: 'template',
    name: 'github',
    url: 'https://api.githubcopilot.com/mcp/',
    transport: 'streamable_http',
    confirmationPolicy: 'non_read_only',
    descriptionKey: 'aiManagement.mcp.presets.githubDesc',
    descriptionDefault: 'Issues, PRs, and code (requires Bearer token)',
    headers: [{ key: 'Authorization', value: '' }],
  },
  {
    id: 'grafana',
    label: 'Grafana',
    badgeKey: 'template',
    name: 'grafana',
    url: 'https://grafana.example.com/mcp',
    transport: 'streamable_http',
    confirmationPolicy: 'non_read_only',
    descriptionKey: 'aiManagement.mcp.presets.grafanaDesc',
    descriptionDefault: 'Dashboards, alerts, and logs (self-hosted URL)',
    headers: [{ key: 'Authorization', value: '' }],
  },
]

function buildHeadersPayload(
  entries: HeaderEntry[]
): Record<string, string> | undefined {
  const result: Record<string, string> = {}
  for (const entry of entries) {
    const key = entry.key.trim()
    if (!key) continue
    result[key] = entry.value
  }
  return Object.keys(result).length > 0 ? result : undefined
}

export function MCPServerManagement() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data: servers = [], isLoading } = useMCPServers()

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingServer, setEditingServer] = useState<MCPServer | null>(null)
  const [form, setForm] = useState<MCPFormState>(emptyFormState)
  const [discoveredTools, setDiscoveredTools] = useState<
    MCPToolSummary[] | null
  >(null)
  const [testError, setTestError] = useState<string | null>(null)
  const [deletingServer, setDeletingServer] = useState<MCPServer | null>(null)

  const invalidateServers = () => {
    queryClient.invalidateQueries({ queryKey: ['mcp-servers'] })
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const headersPayload = buildHeadersPayload(form.headers)
      const payload: MCPServerUpsertRequest = {
        name: form.name.trim(),
        url: form.url.trim(),
        transport: form.transport,
        timeoutSeconds: form.timeoutSeconds || 30,
        confirmationPolicy: form.confirmationPolicy,
        description: form.description.trim(),
        enabled: form.enabled,
        disabledTools: form.disabledTools,
      }
      if (form.clearHeaders) {
        payload.clearHeaders = true
      } else if (headersPayload) {
        payload.headers = headersPayload
      }

      if (editingServer) {
        return updateMCPServer(editingServer.id, payload)
      }
      return createMCPServer(payload)
    },
    onSuccess: () => {
      invalidateServers()
      setDialogOpen(false)
      toast.success(
        editingServer
          ? t('aiManagement.mcp.messages.updated', 'MCP server updated')
          : t('aiManagement.mcp.messages.created', 'MCP server added')
      )
    },
    onError: (error) => {
      toast.error(translateError(error, t))
    },
  })

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      updateMCPServer(id, { enabled }),
    onSuccess: () => {
      invalidateServers()
    },
    onError: (error) => {
      toast.error(translateError(error, t))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteMCPServer(id),
    onSuccess: () => {
      invalidateServers()
      setDeletingServer(null)
      toast.success(
        t('aiManagement.mcp.messages.deleted', 'MCP server deleted')
      )
    },
    onError: (error) => {
      toast.error(translateError(error, t))
    },
  })

  const testMutation = useMutation({
    mutationFn: () => {
      const headersPayload = buildHeadersPayload(form.headers)
      return testMCPServerConfig({
        id: editingServer?.id,
        name: form.name.trim() || editingServer?.name || 'preview',
        url: form.url.trim(),
        transport: form.transport,
        headers: form.clearHeaders ? undefined : headersPayload,
        clearHeaders: form.clearHeaders,
        timeoutSeconds: form.timeoutSeconds || 30,
        disabledTools: form.disabledTools,
      })
    },
    onSuccess: (res) => {
      setTestError(null)
      setDiscoveredTools(res.tools || [])
      toast.success(
        t('aiManagement.mcp.messages.testSuccess', {
          count: (res.tools || []).length,
          defaultValue: 'Connected successfully ({{count}} tools discovered)',
        })
      )
    },
    onError: (error) => {
      setDiscoveredTools(null)
      const msg = translateError(error, t)
      setTestError(msg)
      toast.error(msg)
    },
  })

  const applyPreset = (preset: MCPServerPreset) => {
    setForm({
      ...emptyFormState(),
      name: preset.name,
      url: preset.url,
      transport: preset.transport,
      confirmationPolicy: preset.confirmationPolicy,
      description: t(preset.descriptionKey, preset.descriptionDefault),
      headers: preset.headers ? preset.headers.map((h) => ({ ...h })) : [],
    })
    setDiscoveredTools(null)
    setTestError(null)
  }

  const openCreateDialog = (preset?: MCPServerPreset) => {
    setEditingServer(null)
    if (preset) {
      applyPreset(preset)
    } else {
      setForm(emptyFormState())
      setDiscoveredTools(null)
      setTestError(null)
    }
    setDialogOpen(true)
  }

  const openEditDialog = (server: MCPServer) => {
    setEditingServer(server)
    setForm({
      name: server.name,
      url: server.url,
      transport: server.transport,
      timeoutSeconds: server.timeoutSeconds || 30,
      confirmationPolicy: server.confirmationPolicy || 'non_read_only',
      description: server.description || '',
      enabled: server.enabled,
      headers: [],
      clearHeaders: false,
      disabledTools: server.disabledTools || [],
    })
    setDiscoveredTools(null)
    setTestError(null)
    setDialogOpen(true)
  }

  const handleToggleTool = (toolName: string, enabled: boolean) => {
    setForm((prev) => {
      const next = new Set(prev.disabledTools)
      if (enabled) {
        next.delete(toolName)
      } else {
        next.add(toolName)
      }
      return { ...prev, disabledTools: Array.from(next) }
    })
  }

  const policyLabel = (policy: MCPConfirmationPolicy) => {
    switch (policy) {
      case 'always':
        return t('aiManagement.mcp.policy.always', 'Always confirm')
      case 'never':
        return t('aiManagement.mcp.policy.never', 'Auto-run')
      default:
        return t('aiManagement.mcp.policy.nonReadOnly', 'Confirm writes')
    }
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <IconPlugConnected className="h-5 w-5" />
              {t('aiManagement.mcp.title', 'Remote MCP Servers')}
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              {t(
                'aiManagement.mcp.description',
                'Connect external tools (observability, CI/CD, ticketing, internal platforms) to Kite AI over Streamable HTTP or SSE.'
              )}
            </p>
          </div>
          <Button size="sm" onClick={() => openCreateDialog()}>
            <IconPlus className="mr-1.5 h-4 w-4" />
            {t('aiManagement.mcp.addServer', 'Add Server')}
          </Button>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="py-6 text-center text-sm text-muted-foreground">
              {t('common.loading', 'Loading...')}
            </div>
          ) : servers.length === 0 ? (
            <div className="space-y-4 rounded-lg border border-dashed p-6 text-center">
              <p className="text-sm text-muted-foreground">
                {t(
                  'aiManagement.mcp.empty',
                  'No remote MCP servers configured yet.'
                )}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {MCP_SERVER_PRESETS.map((preset) => (
                  <Button
                    key={preset.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() => openCreateDialog(preset)}
                  >
                    <IconPlus className="h-3.5 w-3.5" />
                    {preset.label}
                    {preset.badgeKey === 'ready' && (
                      <Badge
                        variant="secondary"
                        className="px-1 py-0 text-[10px] font-normal"
                      >
                        {t('aiManagement.mcp.presets.noAuth', 'No auth')}
                      </Badge>
                    )}
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {servers.map((server) => (
                <div
                  key={server.id}
                  className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-medium">
                        {server.name}
                      </span>
                      <Badge variant="outline" className="text-xs">
                        {server.transport === 'sse' ? 'SSE' : 'Streamable HTTP'}
                      </Badge>
                      <Badge variant="secondary" className="text-xs">
                        {policyLabel(server.confirmationPolicy)}
                      </Badge>
                      {server.headerKeys.length > 0 && (
                        <Badge variant="outline" className="text-xs">
                          {t('aiManagement.mcp.headersConfigured', {
                            count: server.headerKeys.length,
                            defaultValue: '{{count}} header(s)',
                          })}
                        </Badge>
                      )}
                      {server.disabledTools.length > 0 && (
                        <Badge variant="outline" className="text-xs">
                          {t('aiManagement.mcp.disabledToolsCount', {
                            count: server.disabledTools.length,
                            defaultValue: '{{count}} disabled',
                          })}
                        </Badge>
                      )}
                    </div>
                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {server.url}
                    </p>
                    {server.description && (
                      <p className="text-xs text-muted-foreground">
                        {server.description}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Switch
                      checked={server.enabled}
                      disabled={toggleMutation.isPending}
                      onCheckedChange={(checked) =>
                        toggleMutation.mutate({
                          id: server.id,
                          enabled: checked,
                        })
                      }
                    />
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => openEditDialog(server)}
                      title={t('common.actions.edit', 'Edit')}
                    >
                      <IconEdit className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8 text-destructive hover:text-destructive"
                      onClick={() => setDeletingServer(server)}
                      title={t('common.actions.delete', 'Delete')}
                    >
                      <IconTrash className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editingServer
                ? t('aiManagement.mcp.dialog.editTitle', 'Edit MCP Server')
                : t('aiManagement.mcp.dialog.addTitle', 'Add MCP Server')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'aiManagement.mcp.dialog.description',
                'Configure a remote MCP server endpoint. Tools from enabled servers are exposed to Kite AI.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {!editingServer && (
              <div className="space-y-2">
                <Label className="text-xs text-muted-foreground">
                  {t('aiManagement.mcp.presets.title', 'Quick Presets')}
                </Label>
                <div className="flex flex-wrap gap-2">
                  {MCP_SERVER_PRESETS.map((preset) => (
                    <Button
                      key={preset.id}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1.5 text-xs"
                      onClick={() => applyPreset(preset)}
                    >
                      {preset.label}
                      {preset.badgeKey === 'ready' && (
                        <Badge
                          variant="secondary"
                          className="px-1 py-0 text-[10px] font-normal"
                        >
                          {t('aiManagement.mcp.presets.noAuth', 'No auth')}
                        </Badge>
                      )}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="mcp-name">
                  {t('aiManagement.mcp.form.name', 'Server Name')}
                </Label>
                <Input
                  id="mcp-name"
                  value={form.name}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="grafana"
                />
                <p className="text-xs text-muted-foreground">
                  {t(
                    'aiManagement.mcp.form.nameHint',
                    'Lowercase letters, digits, - or _ (used as tool prefix).'
                  )}
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="mcp-transport">
                  {t('aiManagement.mcp.form.transport', 'Transport')}
                </Label>
                <Select
                  value={form.transport}
                  onValueChange={(value: MCPTransport) =>
                    setForm((prev) => ({ ...prev, transport: value }))
                  }
                >
                  <SelectTrigger id="mcp-transport">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="streamable_http">
                      Streamable HTTP
                    </SelectItem>
                    <SelectItem value="sse">SSE (Legacy)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="mcp-url">
                {t('aiManagement.mcp.form.url', 'Server URL')}
              </Label>
              <Input
                id="mcp-url"
                value={form.url}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, url: e.target.value }))
                }
                placeholder="https://mcp.example.com/mcp"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="mcp-policy">
                  {t(
                    'aiManagement.mcp.form.confirmationPolicy',
                    'Confirmation Policy'
                  )}
                </Label>
                <Select
                  value={form.confirmationPolicy}
                  onValueChange={(value: MCPConfirmationPolicy) =>
                    setForm((prev) => ({ ...prev, confirmationPolicy: value }))
                  }
                >
                  <SelectTrigger id="mcp-policy">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="non_read_only">
                      {t(
                        'aiManagement.mcp.policy.nonReadOnly',
                        'Confirm writes'
                      )}
                    </SelectItem>
                    <SelectItem value="always">
                      {t('aiManagement.mcp.policy.always', 'Always confirm')}
                    </SelectItem>
                    <SelectItem value="never">
                      {t('aiManagement.mcp.policy.never', 'Auto-run')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="mcp-timeout">
                  {t('aiManagement.mcp.form.timeout', 'Timeout (seconds)')}
                </Label>
                <Input
                  id="mcp-timeout"
                  type="number"
                  min={5}
                  max={300}
                  value={form.timeoutSeconds}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      timeoutSeconds: parseInt(e.target.value, 10) || 30,
                    }))
                  }
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="mcp-description">
                {t('aiManagement.mcp.form.description', 'Description')}
              </Label>
              <Input
                id="mcp-description"
                value={form.description}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, description: e.target.value }))
                }
                placeholder={t(
                  'aiManagement.mcp.form.descriptionPlaceholder',
                  'Optional note about what this server provides'
                )}
              />
            </div>

            <div className="space-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-sm font-medium">
                    {t('aiManagement.mcp.form.headers', 'HTTP Headers')}
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {editingServer && editingServer.headerKeys.length > 0
                      ? t('aiManagement.mcp.form.headersExistingHint', {
                          keys: editingServer.headerKeys.join(', '),
                          defaultValue:
                            'Configured: {{keys}}. Leave empty to keep existing headers, or add new entries to replace them.',
                        })
                      : t(
                          'aiManagement.mcp.form.headersHint',
                          'Optional headers (e.g. Authorization: Bearer ...). Stored encrypted.'
                        )}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      clearHeaders: false,
                      headers: [...prev.headers, { key: '', value: '' }],
                    }))
                  }
                >
                  <IconPlus className="mr-1 h-3.5 w-3.5" />
                  {t('aiManagement.mcp.form.addHeader', 'Add Header')}
                </Button>
              </div>

              {form.headers.map((entry, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <Input
                    value={entry.key}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        headers: prev.headers.map((h, i) =>
                          i === idx ? { ...h, key: e.target.value } : h
                        ),
                      }))
                    }
                    placeholder="Authorization"
                    className="w-2/5 font-mono text-xs"
                  />
                  <Input
                    type="password"
                    value={entry.value}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        headers: prev.headers.map((h, i) =>
                          i === idx ? { ...h, value: e.target.value } : h
                        ),
                      }))
                    }
                    placeholder="Bearer ..."
                    className="flex-1 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        headers: prev.headers.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    <IconTrash className="h-4 w-4" />
                  </Button>
                </div>
              ))}

              {editingServer && editingServer.headerKeys.length > 0 && (
                <div className="flex items-center gap-2 pt-1">
                  <Checkbox
                    id="mcp-clear-headers"
                    checked={form.clearHeaders}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({
                        ...prev,
                        clearHeaders: Boolean(checked),
                        headers: checked ? [] : prev.headers,
                      }))
                    }
                  />
                  <Label
                    htmlFor="mcp-clear-headers"
                    className="text-xs font-normal text-muted-foreground"
                  >
                    {t(
                      'aiManagement.mcp.form.clearHeaders',
                      'Clear existing headers on save'
                    )}
                  </Label>
                </div>
              )}
            </div>

            <div className="space-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium">
                    {t(
                      'aiManagement.mcp.tools.title',
                      'Connection & Tool Discovery'
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'aiManagement.mcp.tools.description',
                      'Test the connection and choose which tools to expose to Kite AI.'
                    )}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!form.url.trim() || testMutation.isPending}
                  onClick={() => testMutation.mutate()}
                >
                  {testMutation.isPending ? (
                    <IconLoader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <IconRefresh className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {t('aiManagement.mcp.tools.testButton', 'Test Connection')}
                </Button>
              </div>

              {testError && (
                <div className="rounded border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {testError}
                </div>
              )}

              {discoveredTools && (
                <div className="max-h-52 space-y-1.5 overflow-y-auto pt-1">
                  {discoveredTools.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {t(
                        'aiManagement.mcp.tools.empty',
                        'Connected, but this server exposes no tools.'
                      )}
                    </p>
                  ) : (
                    discoveredTools.map((tool) => {
                      const isEnabled = !form.disabledTools.includes(tool.name)
                      return (
                        <label
                          key={tool.name}
                          className="flex cursor-pointer items-start gap-2.5 rounded-md border p-2 text-xs hover:bg-muted/40"
                        >
                          <Checkbox
                            checked={isEnabled}
                            onCheckedChange={(checked) =>
                              handleToggleTool(tool.name, Boolean(checked))
                            }
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-medium">
                                {tool.name}
                              </span>
                              {tool.readOnly && (
                                <Badge
                                  variant="secondary"
                                  className="text-[10px]"
                                >
                                  {t(
                                    'aiManagement.mcp.tools.readOnly',
                                    'Read-Only'
                                  )}
                                </Badge>
                              )}
                            </div>
                            {tool.description && (
                              <p className="line-clamp-2 text-muted-foreground">
                                {tool.description}
                              </p>
                            )}
                          </div>
                        </label>
                      )
                    })
                  )}
                </div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialogOpen(false)}
            >
              {t('common.actions.cancel', 'Cancel')}
            </Button>
            <Button
              type="button"
              disabled={
                !form.name.trim() || !form.url.trim() || saveMutation.isPending
              }
              onClick={() => saveMutation.mutate()}
            >
              {t('common.actions.save', 'Save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(deletingServer)}
        onOpenChange={(open) => {
          if (!open) setDeletingServer(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('aiManagement.mcp.deleteDialog.title', 'Delete MCP Server')}
            </DialogTitle>
            <DialogDescription>
              {t('aiManagement.mcp.deleteDialog.description', {
                name: deletingServer?.name || '',
                defaultValue:
                  'Are you sure you want to delete MCP server "{{name}}"? Its tools will no longer be available to Kite AI.',
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletingServer(null)}>
              {t('common.actions.cancel', 'Cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (deletingServer) {
                  deleteMutation.mutate(deletingServer.id)
                }
              }}
            >
              {t('common.actions.delete', 'Delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
