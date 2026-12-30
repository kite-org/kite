import {
  buildSimulatedAIReply,
  createInitialAIThreads,
  type DemoAIThread,
} from './data/ai-threads'
import {
  computeOverview,
  createInitialAuditLogs,
  createInitialClusters,
  type DemoClusterDataset,
  type DemoResource,
} from './data/clusters'
import { DAY, HOUR, isoAgo, makeSeries, MIN, toSimpleYaml } from './data/helpers'

export interface DemoState {
  clusters: Record<string, DemoClusterDataset>
  aiThreads: DemoAIThread[]
  auditLogs: ReturnType<typeof createInitialAuditLogs>
  sidebarPreference: string
}

export function createDemoState(): DemoState {
  return {
    clusters: createInitialClusters(),
    aiThreads: createInitialAIThreads(),
    auditLogs: createInitialAuditLogs(),
    sidebarPreference: '',
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function sseResponse(
  events: Array<{ event: string; data: unknown; delayMs?: number }>
): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for (const item of events) {
          if (item.delayMs && item.delayMs > 0) {
            await new Promise((r) => setTimeout(r, item.delayMs))
          }
          const payload = `event: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`
          controller.enqueue(encoder.encode(payload))
        }
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  })
}

function parseLabelSelector(selector: string): Array<[string, string]> {
  return selector
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const idx = part.indexOf('=')
      return idx === -1
        ? ([part, ''] as [string, string])
        : ([part.slice(0, idx).trim(), part.slice(idx + 1).trim()] as [
            string,
            string,
          ])
    })
}

export function filterResources(
  items: DemoResource[],
  namespace: string | undefined,
  url: URL
): DemoResource[] {
  let result = items
  if (namespace && namespace !== '_all') {
    result = result.filter((item) => item.metadata.namespace === namespace)
  }

  const labelSelector = url.searchParams.get('labelSelector')
  if (labelSelector) {
    const pairs = parseLabelSelector(labelSelector)
    result = result.filter((item) => {
      const labels = item.metadata.labels || {}
      return pairs.every(([k, v]) => (v ? labels[k] === v : k in labels))
    })
  }

  const fieldSelector = url.searchParams.get('fieldSelector')
  if (fieldSelector) {
    const pairs = parseLabelSelector(fieldSelector)
    result = result.filter((item) =>
      pairs.every(([k, v]) => {
        if (k === 'spec.nodeName') return item.spec?.nodeName === v
        if (k === 'involvedObject.name') {
          return (item.involvedObject as { name?: string } | undefined)?.name === v
        }
        if (k === 'involvedObject.kind') {
          return (item.involvedObject as { kind?: string } | undefined)?.kind === v
        }
        if (k === 'involvedObject.namespace') {
          return (
            (item.involvedObject as { namespace?: string } | undefined)?.namespace === v
          )
        }
        return true
      })
    )
  }

  return result
}

function resolveClusterName(
  url: URL,
  headers: Headers,
  state: DemoState
): { clusterName: string; strippedPath: string } {
  let pathname = url.pathname
  let clusterName =
    headers.get('x-cluster-name') ||
    url.searchParams.get('x-cluster-name') ||
    url.searchParams.get('cluster') ||
    ''

  const clusterPrefixMatch = pathname.match(/^\/api\/v1\/_clusters\/([^/]+)(\/.*)$/)
  if (clusterPrefixMatch) {
    clusterName = decodeURIComponent(clusterPrefixMatch[1])
    pathname = `/api/v1${clusterPrefixMatch[2]}`
  }

  if (!clusterName || !state.clusters[clusterName]) {
    clusterName = 'prod-us-east'
  }
  return { clusterName, strippedPath: pathname }
}

function getRelatedResources(
  dataset: DemoClusterDataset,
  resourceType: string,
  namespace: string,
  name: string
) {
  const related: Array<{
    type: string
    name: string
    namespace?: string
    apiVersion?: string
  }> = []

  if (resourceType === 'deployments' || resourceType === 'statefulsets') {
    for (const svc of dataset.resources.services || []) {
      if (
        svc.metadata.namespace === namespace &&
        (svc.metadata.name === name || svc.metadata.labels?.app === name)
      ) {
        related.push({ type: 'services', name: svc.metadata.name, namespace, apiVersion: 'v1' })
      }
    }
    for (const cm of dataset.resources.configmaps || []) {
      if (cm.metadata.namespace === namespace && cm.metadata.labels?.app === name) {
        related.push({ type: 'configmaps', name: cm.metadata.name, namespace, apiVersion: 'v1' })
      }
    }
    for (const sec of dataset.resources.secrets || []) {
      if (sec.metadata.namespace === namespace && sec.metadata.labels?.app === name) {
        related.push({ type: 'secrets', name: sec.metadata.name, namespace, apiVersion: 'v1' })
      }
    }
    for (const ing of dataset.resources.ingresses || []) {
      if (ing.metadata.namespace === namespace && ing.metadata.labels?.app === name) {
        related.push({
          type: 'ingresses',
          name: ing.metadata.name,
          namespace,
          apiVersion: 'networking.k8s.io/v1',
        })
      }
    }
  } else if (resourceType === 'pods') {
    const pod = (dataset.resources.pods || []).find(
      (p) => p.metadata.namespace === namespace && p.metadata.name === name
    )
    const app = pod?.metadata.labels?.app
    if (app) {
      const deploy = (dataset.resources.deployments || []).find(
        (d) => d.metadata.namespace === namespace && d.metadata.name === app
      )
      if (deploy) {
        related.push({ type: 'deployments', name: deploy.metadata.name, namespace, apiVersion: 'apps/v1' })
      }
      const svc = (dataset.resources.services || []).find(
        (s) => s.metadata.namespace === namespace && s.metadata.name === app
      )
      if (svc) {
        related.push({ type: 'services', name: svc.metadata.name, namespace, apiVersion: 'v1' })
      }
    }
  } else if (resourceType === 'helmrelease') {
    const hr = (dataset.resources.helmrelease || []).find(
      (h) => h.metadata.namespace === namespace && h.metadata.name === name
    )
    const resources =
      (hr?.status?.resources as Array<{ kind: string; name: string; namespace?: string; apiVersion?: string }>) || []
    for (const r of resources) {
      related.push({
        type: `${r.kind.toLowerCase()}s`,
        name: r.name,
        namespace: r.namespace || namespace,
        apiVersion: r.apiVersion,
      })
    }
  }

  return related
}

async function readJsonBody(init?: RequestInit): Promise<Record<string, unknown>> {
  if (!init?.body) return {}
  if (typeof init.body === 'string') {
    try {
      return JSON.parse(init.body) as Record<string, unknown>
    } catch {
      return {}
    }
  }
  return {}
}

function deepMerge(
  target: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...target }
  for (const [k, v] of Object.entries(patch)) {
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      result[k] &&
      typeof result[k] === 'object' &&
      !Array.isArray(result[k])
    ) {
      result[k] = deepMerge(
        result[k] as Record<string, unknown>,
        v as Record<string, unknown>
      )
    } else {
      result[k] = v
    }
  }
  return result
}

export function createDemoFetch(
  state: DemoState,
  originalFetch: typeof window.fetch
): typeof window.fetch {
  const demoUser = {
    id: '1',
    username: 'demo-admin',
    name: 'Demo Admin',
    avatar_url: '',
    provider: 'Anonymous',
    mfa_enabled: false,
    roles: [{ name: 'admin' }],
    sidebar_preference: state.sidebarPreference,
  }

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const reqUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url

    const url = new URL(reqUrl, window.location.origin)

    // Stub npm community plugin search so /plugins never logs aborted external requests.
    if (url.hostname === 'registry.npmjs.org') {
      return jsonResponse({ objects: [], total: 0 })
    }

    // Only intercept Kite API endpoints; pass static assets through cleanly.
    if (!url.pathname.startsWith('/api/')) {
      return originalFetch(input, init)
    }

    const method = (
      init?.method ||
      (input instanceof Request ? input.method : 'GET')
    ).toUpperCase()
    const headers = new Headers(
      init?.headers || (input instanceof Request ? input.headers : undefined)
    )
    const { clusterName, strippedPath: path } = resolveClusterName(url, headers, state)
    const dataset = state.clusters[clusterName]

    // 1. Bootstrap & Auth & Version
    if (path === '/api/v1/bootstrap') {
      return jsonResponse({
        kiteVersion: 'v0.22.1-demo',
        setup: { initialized: true, step: 2 },
        auth: {
          providers: ['password'],
          credentialProviders: ['password'],
          oauthProviders: [],
          loginPrompt: '',
          mfaEnabled: false,
          passkeyLoginEnabled: false,
        },
        capabilities: {
          aiEnabled: true,
          aiFloatingEnabled: true,
          aiAutoApproveEnabled: true,
          kubectlEnabled: true,
        },
        user: { ...demoUser, sidebar_preference: state.sidebarPreference },
        hasGlobalSidebarPreference: false,
        globalSidebarPreference: '',
      })
    }

    if (path === '/api/v1/version') {
      return jsonResponse({
        version: 'v0.22.1-demo',
        buildDate: new Date().toISOString(),
        commitId: 'demo',
        hasNewVersion: false,
        releaseUrl: 'https://github.com/kite-org/kite/releases',
      })
    }

    if (path === '/api/auth/user') {
      return jsonResponse({ ...demoUser, sidebar_preference: state.sidebarPreference })
    }
    if (path === '/api/auth/refresh' || path === '/api/auth/logout') {
      return jsonResponse({ ok: true })
    }
    if (path === '/api/users/sidebar_preference' && method === 'POST') {
      const body = await readJsonBody(init)
      if (typeof body.sidebar_preference === 'string') {
        state.sidebarPreference = body.sidebar_preference
      }
      return jsonResponse({ ok: true })
    }
    if (path === '/api/users/me/passkeys') {
      return jsonResponse({ passkeys: [] })
    }

    // 2. Clusters & Plugins
    if (path === '/api/v1/clusters' || path === '/api/v1/admin/clusters/') {
      return jsonResponse(Object.values(state.clusters).map((c) => c.info))
    }

    if (path === '/api/v1/plugins') {
      return jsonResponse({ plugins: [], devUrl: '' })
    }
    if (path === '/api/v1/admin/plugins') {
      return jsonResponse({ plugins: [] })
    }
    if (path === '/api/v1/admin/plugin-catalog') {
      return jsonResponse({
        plugins: [
          {
            id: 'resource-map',
            name: 'Resource Map',
            description:
              'Interactive Kubernetes resource dependency & health topology graph.',
            version: '0.9.0',
            sdkVersion: '0.18.0',
            url: 'https://github.com/kite-org/kite-plugins',
            sha256: 'demo',
            author: 'kite-org',
            requires: { minKiteVersion: '0.20.0' },
          },
          {
            id: 'aggregated-logs',
            name: 'Aggregated Logs',
            description: 'Merged multi-pod real-time log streaming and search.',
            version: '0.7.2',
            sdkVersion: '0.18.0',
            url: 'https://github.com/kite-org/kite-plugins',
            sha256: 'demo',
            author: 'kite-org',
            requires: { minKiteVersion: '0.20.0' },
          },
          {
            id: 'istio',
            name: 'Istio',
            description: 'Service mesh overview, canary weights, and Envoy inspection.',
            version: '0.5.0',
            sdkVersion: '0.18.0',
            url: 'https://github.com/kite-org/kite-plugins',
            sha256: 'demo',
            author: 'kite-org',
            requires: { minKiteVersion: '0.20.0' },
          },
        ],
      })
    }

    // 3. Overview & Prometheus Metrics
    if (path === '/api/v1/overview') {
      return jsonResponse(computeOverview(dataset))
    }

    if (path === '/api/v1/prometheus/resource-usage-history') {
      const isProd = clusterName === 'prod-us-east'
      return jsonResponse({
        cpu: makeSeries(24, 90_000, isProd ? 44 : 24, 6.5, 0.2, 5, 95),
        memory: makeSeries(24, 90_000, isProd ? 62 : 38, 3.8, 1.1, 10, 95),
        networkIn: makeSeries(24, 90_000, isProd ? 4.8 * 1024 * 1024 : 1.4 * 1024 * 1024, 1.1 * 1024 * 1024, 0.5, 200_000),
        networkOut: makeSeries(24, 90_000, isProd ? 3.2 * 1024 * 1024 : 0.9 * 1024 * 1024, 0.8 * 1024 * 1024, 1.8, 150_000),
        diskRead: makeSeries(24, 90_000, 1.2 * 1024 * 1024, 0.4 * 1024 * 1024, 0.9, 50_000),
        diskWrite: makeSeries(24, 90_000, 0.8 * 1024 * 1024, 0.3 * 1024 * 1024, 2.2, 30_000),
      })
    }

    if (path.startsWith('/api/v1/prometheus/pods/')) {
      return jsonResponse({
        cpu: makeSeries(24, 90_000, 0.14, 0.04, 0.4, 0.01),
        memory: makeSeries(24, 90_000, 195 * 1024 * 1024, 28 * 1024 * 1024, 0.7, 32 * 1024 * 1024),
        networkIn: makeSeries(24, 90_000, 420 * 1024, 110 * 1024, 0.2, 10 * 1024),
        networkOut: makeSeries(24, 90_000, 310 * 1024, 90 * 1024, 1.5, 10 * 1024),
      })
    }

    if (path.startsWith('/api/v1/prometheus/pvcs/')) {
      return jsonResponse({
        usedBytes: makeSeries(20, 120_000, 18.4 * 1024 ** 3, 0.3 * 1024 ** 3, 0, 1),
        capacityBytes: makeSeries(20, 120_000, 50 * 1024 ** 3, 0, 0, 1),
        availableBytes: makeSeries(20, 120_000, 31.6 * 1024 ** 3, 0.3 * 1024 ** 3, 0, 1),
      })
    }

    if (path === '/api/v1/prometheus/query' || path === '/api/v1/prometheus/query_range') {
      return jsonResponse({ status: 'success', data: { resultType: 'vector', result: [] } })
    }

    // 4. Global Search
    if (path === '/api/v1/search') {
      const q = (url.searchParams.get('q') || '').trim().toLowerCase()
      const results: Array<{
        id: string
        name: string
        namespace?: string
        resourceType: string
        createdAt: string
      }> = []
      const searchableTypes = [
        'pods',
        'deployments',
        'statefulsets',
        'daemonsets',
        'services',
        'ingresses',
        'configmaps',
        'secrets',
        'nodes',
        'namespaces',
        'helmrelease',
      ]
      for (const rType of searchableTypes) {
        for (const item of dataset.resources[rType] || []) {
          if (
            !q ||
            item.metadata.name.toLowerCase().includes(q) ||
            (item.metadata.namespace || '').toLowerCase().includes(q)
          ) {
            results.push({
              id: item.metadata.uid,
              name: item.metadata.name,
              namespace: item.metadata.namespace,
              resourceType: rType,
              createdAt: item.metadata.creationTimestamp,
            })
          }
        }
      }
      return jsonResponse({ results: results.slice(0, 40), total: results.length })
    }

    // 5. AI Workspace Routes
    if (path === '/api/v1/ai/models') {
      return jsonResponse({
        models: ['claude-sonnet-4-5', 'gpt-5'],
        defaultModel: 'claude-sonnet-4-5',
      })
    }

    if (path === '/api/v1/ai/threads' && method === 'GET') {
      const list = state.aiThreads
        .filter((t) => t.clusterName === clusterName)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(({ messages: _m, ...summary }) => summary)
      return jsonResponse({ threads: list })
    }

    const threadMatch = path.match(/^\/api\/v1\/ai\/threads\/([^/]+)$/)
    if (threadMatch) {
      const id = decodeURIComponent(threadMatch[1])
      if (method === 'GET') {
        const found = state.aiThreads.find((t) => t.id === id)
        if (!found) return jsonResponse({ error: 'Thread not found' }, 404)
        return jsonResponse(found)
      }
      if (method === 'PUT') {
        const body = await readJsonBody(init)
        const existingIdx = state.aiThreads.findIndex((t) => t.id === id)
        const now = new Date().toISOString()
        const nextThread: DemoAIThread = {
          id,
          clusterName,
          title:
            typeof body.title === 'string' && body.title.trim()
              ? body.title
              : existingIdx >= 0
                ? state.aiThreads[existingIdx].title
                : 'New conversation',
          mode:
            body.mode === 'readonly' || body.mode === 'auto'
              ? body.mode
              : 'readwrite',
          createdAt: existingIdx >= 0 ? state.aiThreads[existingIdx].createdAt : now,
          updatedAt: now,
          messages: Array.isArray(body.messages)
            ? body.messages
            : existingIdx >= 0
              ? state.aiThreads[existingIdx].messages
              : [],
        }
        if (existingIdx >= 0) {
          state.aiThreads[existingIdx] = nextThread
        } else {
          state.aiThreads.unshift(nextThread)
        }
        const { messages: _m, ...summary } = nextThread
        return jsonResponse(summary)
      }
      if (method === 'DELETE') {
        state.aiThreads = state.aiThreads.filter((t) => t.id !== id)
        return jsonResponse({ ok: true })
      }
    }

    if (path === '/api/v1/ai/chat' && method === 'POST') {
      const body = await readJsonBody(init)
      const msgs = Array.isArray(body.messages)
        ? (body.messages as Array<{ role?: string; content?: string }>)
        : []
      const lastUser = [...msgs].reverse().find((m) => m.role === 'user')
      const prompt = typeof lastUser?.content === 'string' ? lastUser.content : ''
      const sim = buildSimulatedAIReply(prompt, clusterName)

      const events: Array<{ event: string; data: unknown; delayMs?: number }> = [
        {
          event: 'message_delta',
          data: { block_type: 'thinking', content: sim.thinking },
          delayMs: 180,
        },
      ]

      for (const tc of sim.toolCalls) {
        events.push({
          event: 'tool_call',
          data: { tool_call: { id: tc.id, name: tc.name, arguments: tc.args } },
          delayMs: 220,
        })
        events.push({
          event: 'tool_result',
          data: {
            tool_result: {
              tool_call_id: tc.id,
              tool_name: tc.name,
              content: tc.result,
              summary: tc.summary,
              severity: tc.severity,
              duration_ms: 112,
            },
          },
          delayMs: 320,
        })
      }

      const chunks = sim.markdown.match(/.{1,48}(\s|$)|\S+/g) || [sim.markdown]
      for (const chunk of chunks) {
        events.push({
          event: 'message_delta',
          data: { block_type: 'text', content: chunk },
          delayMs: 28,
        })
      }
      events.push({ event: 'done', data: {}, delayMs: 40 })
      return sseResponse(events)
    }

    if (path === '/api/v1/ai/continue' && method === 'POST') {
      const body = await readJsonBody(init)
      const approved = body.approved !== false
      if (approved) {
        // Apply the payments-api memory limit update in memory!
        const prod = state.clusters['prod-us-east']
        const deploy = prod?.resources.deployments?.find(
          (d) => d.metadata.name === 'payments-api'
        )
        if (deploy) {
          const containers = (
            deploy.spec?.template as {
              spec?: { containers?: Array<{ resources?: { limits?: Record<string, string> } }> }
            }
          )?.spec?.containers
          if (containers?.[0]?.resources?.limits) {
            containers[0].resources.limits.memory = '768Mi'
          }
          if (deploy.status) {
            deploy.status.readyReplicas = 2
            deploy.status.availableReplicas = 2
          }
        }
        const pod = prod?.resources.pods?.find(
          (p) => p.metadata.name === 'payments-api-7b9d4c6f8-k2m7n'
        )
        if (pod?.status) {
          const cs = (pod.status.containerStatuses as Array<Record<string, unknown>>)?.[0]
          if (cs) {
            cs.ready = true
            cs.started = true
            cs.state = { running: { startedAt: new Date().toISOString() } }
          }
        }
        state.auditLogs.unshift({
          id: state.auditLogs.length + 110,
          clusterName: 'prod-us-east',
          resourceType: 'deployments',
          resourceName: 'payments-api',
          namespace: 'payments',
          operationType: 'patch',
          operationSource: 'ai',
          previousYaml: 'resources:\n  limits:\n    memory: 256Mi\n',
          resourceYaml: 'resources:\n  limits:\n    memory: 768Mi\n',
          success: true,
          errorMessage: '',
          operatorId: 1,
          operator: { username: 'demo-admin', provider: 'password' },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
      }

      return sseResponse([
        {
          event: 'tool_result',
          data: {
            tool_result: {
              tool_call_id: 'tc_patch_payments',
              tool_name: 'patch_resource',
              content: approved
                ? 'Deployment payments/payments-api patched successfully (memory limit -> 768Mi).'
                : 'Action cancelled by user.',
              summary: approved ? 'Patched memory limit to 768Mi' : 'Cancelled by user',
              severity: approved ? 'ok' : 'warning',
              duration_ms: 95,
            },
          },
          delayMs: 260,
        },
        {
          event: 'message_delta',
          data: {
            block_type: 'text',
            content: approved
              ? 'Applied the patch to `payments/payments-api` (`limits.memory: 768Mi`). Both replicas are now **Ready (2/2)** and the change has been recorded in Audit Logs.'
              : 'No changes were applied. Let me know if you prefer a different memory limit.',
          },
          delayMs: 120,
        },
        { event: 'done', data: {}, delayMs: 40 },
      ])
    }

    // 6. Admin & Settings Routes (Read-only realistic demo data)
    if (path === '/api/v1/admin/audit-logs') {
      const page = Number(url.searchParams.get('page') || 1)
      const size = Number(url.searchParams.get('size') || 20)
      return jsonResponse({
        data: state.auditLogs,
        total: state.auditLogs.length,
        page,
        size,
      })
    }

    if (path === '/api/v1/admin/users/') {
      return jsonResponse({
        users: [
          {
            id: 1,
            username: 'demo-admin',
            name: 'Demo Admin',
            provider: 'password',
            enabled: true,
            createdAt: isoAgo(42 * DAY),
            lastLoginAt: isoAgo(5 * MIN),
            roles: [{ id: 1, name: 'admin' }],
          },
          {
            id: 2,
            username: 'alice.chen',
            name: 'Alice Chen',
            provider: 'oauth',
            enabled: true,
            createdAt: isoAgo(30 * DAY),
            lastLoginAt: isoAgo(2 * HOUR),
            roles: [{ id: 2, name: 'viewer' }],
          },
        ],
        total: 2,
        page: 1,
        size: 20,
      })
    }

    if (path === '/api/v1/admin/roles/') {
      return jsonResponse({
        roles: [
          {
            id: 1,
            name: 'admin',
            description: 'Full cluster administrator access',
            isSystem: true,
            clusters: ['*'],
            namespaces: ['*'],
            resources: ['*'],
            verbs: ['*'],
            assignments: [
              {
                id: 1,
                roleId: 1,
                subjectType: 'user',
                subject: 'demo-admin',
                createdAt: isoAgo(42 * DAY),
                updatedAt: isoAgo(42 * DAY),
              },
            ],
            createdAt: isoAgo(42 * DAY),
            updatedAt: isoAgo(42 * DAY),
          },
          {
            id: 2,
            name: 'viewer',
            description: 'Read-only access to workloads, logs, and metrics',
            isSystem: true,
            clusters: ['prod-us-east', 'staging-eu'],
            namespaces: ['*'],
            resources: ['*'],
            verbs: ['get', 'list', 'log'],
            assignments: [
              {
                id: 2,
                roleId: 2,
                subjectType: 'user',
                subject: 'alice.chen',
                createdAt: isoAgo(30 * DAY),
                updatedAt: isoAgo(30 * DAY),
              },
            ],
            createdAt: isoAgo(42 * DAY),
            updatedAt: isoAgo(42 * DAY),
          },
        ],
      })
    }

    if (path === '/api/v1/admin/apikeys/') {
      return jsonResponse({
        apiKeys: [
          {
            id: 1,
            username: 'claude-code-mcp',
            apiKey: 'kite1-demo••••••••••••',
            createdAt: isoAgo(10 * DAY),
            lastLoginAt: isoAgo(15 * MIN),
            roles: [{ id: 2, name: 'viewer' }],
          },
        ],
      })
    }

    if (path === '/api/v1/admin/oauth-providers/') {
      return jsonResponse({
        providers: [
          {
            id: 1,
            name: 'GitHub',
            clientId: 'demo-client-id',
            clientSecret: '••••••••',
            authUrl: 'https://github.com/login/oauth/authorize',
            tokenUrl: 'https://github.com/login/oauth/access_token',
            userInfoUrl: 'https://api.github.com/user',
            scopes: 'read:user user:email',
            enabled: true,
            createdAt: isoAgo(35 * DAY),
            updatedAt: isoAgo(10 * DAY),
          },
        ],
      })
    }

    if (path === '/api/v1/admin/mcp-servers/') {
      return jsonResponse({ servers: [] })
    }

    if (path === '/api/v1/templates') {
      return jsonResponse([
        {
          id: 1,
          name: 'Stateless Deployment',
          description: 'Production-ready Deployment with resource limits and probes',
          yaml: 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: my-app\n  namespace: default\nspec:\n  replicas: 2\n  selector:\n    matchLabels:\n      app: my-app\n  template:\n    metadata:\n      labels:\n        app: my-app\n    spec:\n      containers:\n        - name: app\n          image: nginx:1.27-alpine\n          ports:\n            - containerPort: 80\n',
        },
        {
          id: 2,
          name: 'ClusterIP Service',
          description: 'Internal HTTP Service targeting port 8080',
          yaml: 'apiVersion: v1\nkind: Service\nmetadata:\n  name: my-service\n  namespace: default\nspec:\n  selector:\n    app: my-app\n  ports:\n    - port: 80\n      targetPort: 8080\n',
        },
      ])
    }

    if (path === '/api/v1/admin/ldap-setting/') {
      return jsonResponse({
        enabled: false,
        serverUrl: '',
        useStartTLS: false,
        bindDn: '',
        bindPassword: '',
        bindPasswordConfigured: false,
        userBaseDn: '',
        userFilter: '',
        usernameAttribute: 'uid',
        displayNameAttribute: 'cn',
        groupBaseDn: '',
        groupFilter: '',
        groupNameAttribute: 'cn',
      })
    }

    if (path === '/api/v1/admin/general-setting/') {
      return jsonResponse({
        aiAgentEnabled: true,
        aiFloatingEnabled: true,
        aiAutoApproveEnabled: true,
        aiProvider: 'anthropic',
        aiModel: 'claude-sonnet-4-5',
        aiApiKey: '',
        aiApiKeyConfigured: true,
        aiBaseUrl: 'https://api.anthropic.com',
        aiMaxTokens: 8192,
        kubectlEnabled: true,
        kubectlImage: 'bitnami/kubectl:latest',
        nodeTerminalImage: 'busybox:latest',
        clusterAgentImage: 'ghcr.io/kite-org/kite-cluster-agent:latest',
        pluginCatalogUrl: 'https://kite-org.github.io/kite-plugins/catalog.json',
        allowedImageRegistries: [],
        enableAnalytics: false,
        enableVersionCheck: false,
        passwordLoginDisabled: false,
        enableMFA: false,
        enablePasskeyLogin: false,
        loginPrompt: '',
      })
    }

    // 7. Helm Charts (App Catalog) & Release Subroutes
    const demoCharts = [
      {
        repositoryId: 1,
        repositoryName: 'bitnami',
        repositoryUrl: 'https://charts.bitnami.com/bitnami',
        source: 'repository' as const,
        name: 'nginx',
        version: '18.2.4',
        appVersion: '1.27.2',
        description: 'NGINX Open Source web server and reverse proxy.',
        keywords: ['nginx', 'http', 'proxy'],
        updatedAt: isoAgo(3 * DAY),
      },
      {
        repositoryId: 1,
        repositoryName: 'bitnami',
        repositoryUrl: 'https://charts.bitnami.com/bitnami',
        source: 'repository' as const,
        name: 'postgresql',
        version: '16.1.0',
        appVersion: '16.4.0',
        description: 'PostgreSQL object-relational database system.',
        keywords: ['postgresql', 'database', 'sql'],
        updatedAt: isoAgo(5 * DAY),
      },
      {
        repositoryId: 2,
        repositoryName: 'prometheus-community',
        repositoryUrl: 'https://prometheus-community.github.io/helm-charts',
        source: 'repository' as const,
        name: 'kube-prometheus-stack',
        version: '65.3.0',
        appVersion: 'v0.77.1',
        description: 'Prometheus Operator, Grafana, and Alertmanager stack for Kubernetes.',
        keywords: ['prometheus', 'monitoring', 'metrics'],
        updatedAt: isoAgo(2 * DAY),
      },
    ]

    if (path === '/api/v1/charts/repositories') {
      return jsonResponse([
        {
          id: 1,
          name: 'bitnami',
          url: 'https://charts.bitnami.com/bitnami',
          plainHTTP: false,
          hasAuth: false,
          createdAt: isoAgo(30 * DAY),
          updatedAt: isoAgo(1 * DAY),
        },
        {
          id: 2,
          name: 'prometheus-community',
          url: 'https://prometheus-community.github.io/helm-charts',
          plainHTTP: false,
          hasAuth: false,
          createdAt: isoAgo(30 * DAY),
          updatedAt: isoAgo(1 * DAY),
        },
      ])
    }

    if (path === '/api/v1/charts' || path === '/api/v1/charts/artifacthub') {
      const repoFilter = url.searchParams.get('repository')
      const q = (url.searchParams.get('q') || '').toLowerCase()
      const filtered = demoCharts.filter((c) => {
        if (repoFilter && c.repositoryName !== repoFilter) return false
        if (q && !c.name.toLowerCase().includes(q) && !c.description.toLowerCase().includes(q)) {
          return false
        }
        return true
      })
      return jsonResponse({ items: filtered, total: filtered.length })
    }

    const chartContentMatch = path.match(
      /^\/api\/v1\/charts\/(?:artifacthub\/)?([^/]+)\/([^/]+)\/content\/(values|templates)$/
    )
    if (chartContentMatch) {
      const [, , chartName, contentType] = chartContentMatch
      if (contentType === 'values') {
        return jsonResponse({
          content: `# Default values for ${chartName}\nreplicaCount: 2\nimage:\n  pullPolicy: IfNotPresent\nresources:\n  requests:\n    cpu: 100m\n    memory: 128Mi\n  limits:\n    cpu: 500m\n    memory: 512Mi\n`,
        })
      }
      return jsonResponse({
        templates: [
          {
            path: 'templates/deployment.yaml',
            content: `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: {{ include "${chartName}.fullname" . }}\n`,
          },
        ],
      })
    }

    const chartDetailMatch = path.match(
      /^\/api\/v1\/charts\/(?:artifacthub\/)?([^/]+)\/([^/]+)$/
    )
    if (chartDetailMatch) {
      const [, repo, chartName] = chartDetailMatch
      const found =
        demoCharts.find(
          (c) =>
            c.repositoryName === decodeURIComponent(repo) &&
            c.name === decodeURIComponent(chartName)
        ) || demoCharts[0]
      return jsonResponse({
        ...found,
        readme: `# ${found.name}\n\n${found.description}\n\nInstall directly into your cluster from Kite App Catalog.`,
        versions: [
          { version: found.version, appVersion: found.appVersion, publishedAt: found.updatedAt },
          { version: '1.0.0', appVersion: '1.0.0', publishedAt: isoAgo(90 * DAY) },
        ],
      })
    }

    const helmHistoryMatch = path.match(/^\/api\/v1\/helmrelease\/([^/]+)\/([^/]+)\/history$/)
    if (helmHistoryMatch) {
      const ns = decodeURIComponent(helmHistoryMatch[1])
      const name = decodeURIComponent(helmHistoryMatch[2])
      const hr = (dataset.resources.helmrelease || []).find(
        (h) => h.metadata.namespace === ns && h.metadata.name === name
      )
      const spec = (hr?.spec || {}) as Record<string, unknown>
      const rev = Number(spec.revision || 1)
      return jsonResponse({
        items: [
          {
            revision: rev,
            status: 'deployed',
            chart: spec.chart || `${name}-1.0.0`,
            chartName: spec.chartName || name,
            chartVersion: spec.chartVersion || '1.0.0',
            appVersion: spec.appVersion || '1.0.0',
            description: spec.description || 'Upgrade complete',
            lastDeployed: isoAgo(3 * HOUR),
          },
          ...(rev > 1
            ? [
                {
                  revision: rev - 1,
                  status: 'superseded',
                  chart: `${spec.chartName || name}-previous`,
                  chartName: spec.chartName || name,
                  chartVersion: '3.4.1',
                  appVersion: 'v3.4.1',
                  description: 'Previous production release',
                  lastDeployed: isoAgo(6 * DAY),
                },
              ]
            : []),
        ],
      })
    }

    if (path.endsWith('/auto-upgrade')) {
      return jsonResponse({ enabled: false })
    }

    // 8. Generic Kubernetes Resources CRUD, Related, Describe, History, Revisions
    const subRouteMatch = path.match(
      /^\/api\/v1\/([^/]+)\/([^/]+)\/([^/]+)\/(related|history|describe|revisions|restart|rollback)$/
    )
    if (subRouteMatch) {
      const [, resourceType, rawNs, rawName, action] = subRouteMatch
      const ns = decodeURIComponent(rawNs)
      const name = decodeURIComponent(rawName)

      if (action === 'related') {
        return jsonResponse(getRelatedResources(dataset, resourceType, ns, name))
      }
      if (action === 'history') {
        const filtered = state.auditLogs.filter(
          (l) =>
            l.clusterName === clusterName &&
            l.resourceName === name &&
            (ns === '_all' || l.namespace === ns)
        )
        return jsonResponse({
          data: filtered,
          pagination: {
            page: 1,
            pageSize: 20,
            total: filtered.length,
            totalPages: 1,
            hasNextPage: false,
            hasPrevPage: false,
          },
        })
      }
      if (action === 'describe') {
        const item = (dataset.resources[resourceType] || []).find(
          (r) => r.metadata.name === name && (ns === '_all' || r.metadata.namespace === ns)
        )
        return jsonResponse({
          result: item ? toSimpleYaml(item) : `${resourceType}/${name} not found`,
        })
      }
      if (action === 'revisions') {
        return jsonResponse({
          items: [
            {
              revision: 4,
              revisionObject: `${name}-7b9d4c6f8`,
              changeCause: 'Upgrade container image',
              images: ['ghcr.io/acme/' + name + ':latest'],
              replicas: 2,
              createdAt: isoAgo(3 * HOUR),
              current: true,
            },
            {
              revision: 3,
              revisionObject: `${name}-6a4c2d1b9`,
              changeCause: 'Previous rollout',
              images: ['ghcr.io/acme/' + name + ':prev'],
              replicas: 2,
              createdAt: isoAgo(5 * DAY),
              current: false,
            },
          ],
        })
      }
      if (action === 'restart' || action === 'rollback') {
        return jsonResponse({ message: `${action} completed (demo mode)` })
      }
    }

    // Item route: /api/v1/:resource/:namespace/:name
    const itemMatch = path.match(/^\/api\/v1\/([^/]+)\/([^/]+)\/([^/]+)$/)
    if (itemMatch) {
      const [, resourceType, rawNs, rawName] = itemMatch
      const ns = decodeURIComponent(rawNs)
      const name = decodeURIComponent(rawName)
      const list = dataset.resources[resourceType] || []
      const idx = list.findIndex(
        (r) => r.metadata.name === name && (ns === '_all' || r.metadata.namespace === ns)
      )

      if (method === 'GET') {
        if (idx === -1) return jsonResponse({ error: 'Not found' }, 404)
        return jsonResponse(list[idx])
      }
      if (method === 'PATCH' || method === 'PUT') {
        const body = await readJsonBody(init)
        if (idx === -1) return jsonResponse({ error: 'Not found' }, 404)
        const updated =
          method === 'PATCH'
            ? (deepMerge(list[idx] as Record<string, unknown>, body) as DemoResource)
            : ({ ...list[idx], ...body } as DemoResource)
        list[idx] = updated
        return jsonResponse(updated)
      }
      if (method === 'DELETE') {
        if (idx !== -1) list.splice(idx, 1)
        return jsonResponse({ message: 'Deleted in demo session' })
      }
    }

    // List route: /api/v1/:resource or /api/v1/:resource/:namespace
    const listMatch = path.match(/^\/api\/v1\/([^/]+)(?:\/([^/]+))?$/)
    if (listMatch) {
      const [, resourceType, rawNs] = listMatch
      const ns = rawNs ? decodeURIComponent(rawNs) : undefined
      if (method === 'GET') {
        const items = filterResources(dataset.resources[resourceType] || [], ns, url)
        return jsonResponse({
          apiVersion: 'v1',
          kind: 'List',
          items,
          metadata: {},
        })
      }
      if (method === 'POST') {
        return jsonResponse({ message: 'Created in demo session' })
      }
    }

    // Safe fallback for any unhandled API route so nothing crashes in demo mode.
    return jsonResponse({})
  }
}
