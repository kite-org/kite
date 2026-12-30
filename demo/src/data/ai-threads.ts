import { HOUR, isoAgo, makeTimeLabels, MIN } from './helpers'

export interface DemoAIThread {
  id: string
  clusterName: string
  title: string
  mode: 'readonly' | 'readwrite' | 'auto'
  createdAt: string
  updatedAt: string
  messages: unknown[]
}

const BEFORE_PAYMENTS_YAML = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: payments-api
  namespace: payments
spec:
  replicas: 2
  template:
    spec:
      containers:
        - name: payments-api
          image: ghcr.io/acme/payments-api:v3.4.2
          resources:
            requests:
              cpu: 100m
              memory: 256Mi
            limits:
              cpu: 500m
              memory: 256Mi`

const AFTER_PAYMENTS_YAML = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: payments-api
  namespace: payments
spec:
  replicas: 2
  template:
    spec:
      containers:
        - name: payments-api
          image: ghcr.io/acme/payments-api:v3.4.2
          resources:
            requests:
              cpu: 100m
              memory: 256Mi
            limits:
              cpu: 500m
              memory: 768Mi`

export function createInitialAIThreads(): DemoAIThread[] {
  const labels = makeTimeLabels(6, 15).join(', ')

  return [
    {
      id: 'thr_demo_oom_diagnosis',
      clusterName: 'prod-us-east',
      title: 'Diagnose payments-api CrashLoopBackOff',
      mode: 'readwrite',
      createdAt: isoAgo(18 * MIN),
      updatedAt: isoAgo(2 * MIN),
      messages: [
        {
          id: 'u_oom_1',
          role: 'user',
          createdAt: isoAgo(18 * MIN),
          content: [
            {
              type: 'text',
              text: 'Why is payments-api restarting in prod-us-east? Check logs, recent events, and memory trend, then propose a safe fix.',
            },
          ],
          attachments: [],
          metadata: { custom: {} },
        },
        {
          id: 'a_oom_1',
          role: 'assistant',
          createdAt: isoAgo(17 * MIN),
          status: { type: 'complete', reason: 'stop' },
          metadata: {
            unstable_state: null,
            unstable_annotations: [],
            unstable_data: [],
            steps: [],
            custom: {},
          },
          content: [
            {
              type: 'reasoning',
              text: 'I will inspect the pods in the payments namespace, read recent warning events and container logs for the failing pod, and check its Prometheus memory curve to verify whether it is hitting the cgroup memory limit.',
            },
            {
              type: 'tool-call',
              toolCallId: 'tc_list_pods',
              toolName: 'list_resources',
              args: { kind: 'pods', namespace: 'payments' },
              argsText: JSON.stringify({ kind: 'pods', namespace: 'payments' }, null, 2),
              result:
                'Found 3 pods in namespace payments:\n- payments-api-7b9d4c6f8-k2m7n: Running (0/1 Ready, CrashLoopBackOff, 5 restarts, LastState: OOMKilled exitCode=137)\n- payments-api-7b9d4c6f8-v8r3q: Running (1/1 Ready, 2 restarts, LastState: OOMKilled)\n- postgres-0: Running (1/1 Ready, 0 restarts)',
              artifact: {
                kind: 'k8s-trace',
                summary: 'payments-api-7b9d4c6f8-k2m7n in CrashLoopBackOff (OOMKilled × 5)',
                severity: 'error',
                durationMs: 142,
              },
            },
            {
              type: 'tool-call',
              toolCallId: 'tc_logs',
              toolName: 'get_pod_logs',
              args: {
                namespace: 'payments',
                name: 'payments-api-7b9d4c6f8-k2m7n',
                previous: true,
                tailLines: 40,
              },
              argsText: JSON.stringify(
                {
                  namespace: 'payments',
                  name: 'payments-api-7b9d4c6f8-k2m7n',
                  previous: true,
                  tailLines: 40,
                },
                null,
                2
              ),
              result:
                'WRN heap usage high allocated=218MiB limit=256MiB\nERR batch invoice PDF export spiked memory rss=254MiB\nFTL runtime: out of memory (exit status 137 / OOMKilled)',
              artifact: {
                kind: 'k8s-trace',
                summary: 'PDF batch worker peaked at 254MiB against 256Mi limit',
                severity: 'warning',
                durationMs: 186,
              },
            },
            {
              type: 'tool-call',
              toolCallId: 'tc_prom',
              toolName: 'query_prometheus',
              args: {
                query:
                  'container_memory_working_set_bytes{namespace="payments",pod=~"payments-api.*"} / 1024 / 1024',
              },
              argsText: JSON.stringify(
                {
                  query:
                    'container_memory_working_set_bytes{namespace="payments",pod=~"payments-api.*"} / 1024 / 1024',
                },
                null,
                2
              ),
              result:
                'Series payments-api working set (MiB): [168, 192, 214, 241, 254, 238] vs limit 256 MiB.',
              artifact: {
                kind: 'k8s-trace',
                summary: 'Memory working set hitting 99% of 256Mi limit',
                severity: 'warning',
                durationMs: 215,
              },
            },
            {
              type: 'text',
              text: `### Root Cause: \`payments-api\` OOMKilled (Exit 137)

The \`payments-api\` deployment upgraded to **\`v3.4.2\`** 3 hours ago (Helm release \`payments-core\` rev 7), which introduced the batch invoice PDF worker. Peak memory reaches **254 MiB**, immediately breaching the current \`256Mi\` memory limit.

\`\`\`mermaid
xychart-beta
  title "payments-api Memory Working Set vs Limit (MiB)"
  x-axis [${labels}]
  y-axis "MiB" 0 --> 320
  bar "Working Set (MiB)" [168, 192, 214, 241, 254, 238]
  line "Current Limit (256Mi)" [256, 256, 256, 256, 256, 256]
\`\`\`

### Recommended Fix
Raise \`spec.template.spec.containers[0].resources.limits.memory\` from **\`256Mi\` → \`768Mi\`** (matching what is already stable in \`staging-eu\` at 262 MiB peak).

I prepared a patch below — review the YAML diff and click **Confirm** to apply it.`,
            },
            {
              type: 'tool-call',
              toolCallId: 'tc_patch_payments',
              toolName: 'patch_resource',
              args: {
                kind: 'deployments',
                namespace: 'payments',
                name: 'payments-api',
                patch: JSON.stringify({
                  spec: {
                    template: {
                      spec: {
                        containers: [
                          {
                            name: 'payments-api',
                            resources: { limits: { memory: '768Mi' } },
                          },
                        ],
                      },
                    },
                  },
                }),
              },
              argsText: JSON.stringify(
                {
                  kind: 'deployments',
                  namespace: 'payments',
                  name: 'payments-api',
                  memoryLimit: '768Mi',
                },
                null,
                2
              ),
              artifact: {
                kind: 'k8s-diff',
                operation: 'patch',
                resourceKind: 'Deployment',
                resourceName: 'payments-api',
                namespace: 'payments',
                beforeYAML: BEFORE_PAYMENTS_YAML,
                afterYAML: AFTER_PAYMENTS_YAML,
                summary: 'Increase payments-api memory limit from 256Mi to 768Mi',
                severity: 'warning',
              },
              interrupt: {
                type: 'human',
                payload: {
                  kind: 'confirmation',
                  sessionId: 'demo_sess_payments_patch',
                  artifact: {
                    kind: 'k8s-diff',
                    operation: 'patch',
                    resourceKind: 'Deployment',
                    resourceName: 'payments-api',
                    namespace: 'payments',
                    beforeYAML: BEFORE_PAYMENTS_YAML,
                    afterYAML: AFTER_PAYMENTS_YAML,
                    summary: 'Increase payments-api memory limit from 256Mi to 768Mi',
                    severity: 'warning',
                  },
                },
              },
            },
          ],
        },
      ],
    },
    {
      id: 'thr_demo_health_check',
      clusterName: 'prod-us-east',
      title: 'Cluster health check & top risks',
      mode: 'readonly',
      createdAt: isoAgo(3 * HOUR),
      updatedAt: isoAgo(3 * HOUR),
      messages: [
        {
          id: 'u_hc_1',
          role: 'user',
          createdAt: isoAgo(3 * HOUR),
          content: [
            {
              type: 'text',
              text: 'Run a cluster health check on prod-us-east and highlight top risks.',
            },
          ],
          attachments: [],
          metadata: { custom: {} },
        },
        {
          id: 'a_hc_1',
          role: 'assistant',
          createdAt: isoAgo(3 * HOUR),
          status: { type: 'complete', reason: 'stop' },
          metadata: {
            unstable_state: null,
            unstable_annotations: [],
            unstable_data: [],
            steps: [],
            custom: {},
          },
          content: [
            {
              type: 'tool-call',
              toolCallId: 'tc_hc_overview',
              toolName: 'get_cluster_overview',
              args: {},
              argsText: '{}',
              result:
                'Nodes: 3/3 Ready | Pods: 11/12 Running | Namespaces: 5 | Services: 6 | CPU Req: 32% | Mem Req: 31%',
              artifact: {
                kind: 'k8s-trace',
                summary: '3/3 nodes Ready, 1 degraded pod in payments',
                severity: 'warning',
                durationMs: 94,
              },
            },
            {
              type: 'text',
              text: `### Cluster Health Summary — \`prod-us-east\`

| Area | Status | Notes |
| --- | --- | --- |
| **Nodes** | Healthy (3/3 Ready) | Balanced across \`node-us-east-1a/1b/1c\`, no memory/disk pressure |
| **Workloads** | 1 Warning | \`payments/payments-api\` experiencing OOMKilled restarts |
| **Ingress & TLS** | Healthy | \`shop.acme.demo\` certificate valid, 0 5xx spikes |
| **Storage** | Healthy | All 2 PVCs Bound on \`gp3-encrypted\` |

\`\`\`mermaid
xychart-beta
  title "Cluster CPU & Memory Utilization (%)"
  x-axis [${labels}]
  y-axis "%" 0 --> 100
  line "CPU %" [38, 42, 45, 49, 46, 44]
  line "Memory %" [58, 60, 62, 65, 63, 62]
\`\`\`

**Top action item:** Increase memory limit on \`payments/payments-api\` from \`256Mi\` to \`768Mi\`.`,
            },
          ],
        },
      ],
    },
    {
      id: 'thr_demo_staging_compare',
      clusterName: 'staging-eu',
      title: 'Verify payments-api v3.5.0-beta.1 memory headroom',
      mode: 'readonly',
      createdAt: isoAgo(5 * HOUR),
      updatedAt: isoAgo(5 * HOUR),
      messages: [
        {
          id: 'u_st_1',
          role: 'user',
          createdAt: isoAgo(5 * HOUR),
          content: [
            {
              type: 'text',
              text: 'Is payments-api v3.5.0-beta.1 stable in staging-eu?',
            },
          ],
          attachments: [],
          metadata: { custom: {} },
        },
        {
          id: 'a_st_1',
          role: 'assistant',
          createdAt: isoAgo(5 * HOUR),
          status: { type: 'complete', reason: 'stop' },
          metadata: {
            unstable_state: null,
            unstable_annotations: [],
            unstable_data: [],
            steps: [],
            custom: {},
          },
          content: [
            {
              type: 'tool-call',
              toolCallId: 'tc_st_pods',
              toolName: 'list_resources',
              args: { kind: 'pods', namespace: 'payments' },
              argsText: JSON.stringify({ kind: 'pods', namespace: 'payments' }, null, 2),
              result: 'payments-api-6a2c9d-4x9mp: Running (1/1 Ready, 0 restarts, 262MiB / 768MiB)',
              artifact: {
                kind: 'k8s-trace',
                summary: '1/1 Ready, 0 restarts with 768Mi limit',
                severity: 'ok',
                durationMs: 78,
              },
            },
            {
              type: 'text',
              text: 'Yes — `payments-api-6a2c9d-4x9mp` has **0 restarts** over the past 6 hours. Batch invoice runs peak at **262 MiB**, well within its **768 MiB** limit.',
            },
          ],
        },
      ],
    },
  ]
}

export function buildSimulatedAIReply(
  userPrompt: string,
  clusterName: string
): {
  thinking: string
  toolCalls: Array<{
    id: string
    name: string
    args: Record<string, unknown>
    result: string
    summary: string
    severity: 'ok' | 'warning' | 'error'
  }>
  markdown: string
} {
  const q = userPrompt.toLowerCase()
  const labels = makeTimeLabels(5, 15).join(', ')

  if (q.includes('helm') || q.includes('release') || q.includes('chart')) {
    return {
      thinking: `Checking Helm releases in ${clusterName} and verifying deployment status.`,
      toolCalls: [
        {
          id: `tc_${Date.now()}_1`,
          name: 'list_helm_releases',
          args: { namespace: '' },
          result:
            'payments-core (v3.4.2, rev 7, deployed) | acme-shop (v2.14.0, rev 12, deployed) | ingress-nginx (v4.11.3, rev 3, deployed)',
          summary: '3 Helm releases deployed',
          severity: 'ok',
        },
      ],
      markdown: `Found **3 Helm releases** in \`${clusterName}\`:\n\n- **\`payments-core\`** (\`v3.4.2\`, rev 7) — deployed 3h ago; watch \`payments-api\` memory usage.\n- **\`acme-shop\`** (\`v2.14.0\`, rev 12) — healthy, 4/4 pods ready.\n- **\`ingress-nginx\`** (\`v4.11.3\`, rev 3) — healthy.\n\n*(Static demo mode — simulated AI response)*`,
    }
  }

  if (q.includes('log') || q.includes('error') || q.includes('crash') || q.includes('oom') || q.includes('日志') || q.includes('异常')) {
    return {
      thinking: `Inspecting recent warning events and pod logs in ${clusterName}.`,
      toolCalls: [
        {
          id: `tc_${Date.now()}_1`,
          name: 'list_resources',
          args: { kind: 'events', namespace: 'payments' },
          result: 'Warning OOMKilling x5 on pod payments-api-7b9d4c6f8-k2m7n',
          summary: '5 OOMKilling events in payments',
          severity: 'error',
        },
      ],
      markdown: `In \`${clusterName}\`, the only failing workload is **\`payments/payments-api\`**:\n\n- Pod \`payments-api-7b9d4c6f8-k2m7n\` exited with **137 (OOMKilled)** during batch invoice PDF generation (\`254MiB / 256MiB\`).\n- All other namespaces (\`shop\`, \`ingress-nginx\`, \`monitoring\`, \`kube-system\`) are healthy with 0 error events.\n\n*(Static demo mode — simulated AI response)*`,
    }
  }

  return {
    thinking: `Gathering cluster overview and live utilization metrics for ${clusterName}.`,
    toolCalls: [
      {
        id: `tc_${Date.now()}_1`,
        name: 'get_cluster_overview',
        args: {},
        result: `Cluster ${clusterName}: all nodes Ready, Prometheus connected.`,
        summary: `${clusterName} overview retrieved`,
        severity: 'ok',
      },
      {
        id: `tc_${Date.now()}_2`,
        name: 'query_prometheus',
        args: { query: 'cluster:cpu_utilization:ratio' },
        result: 'CPU avg 43%, Memory avg 62% over last 1h',
        summary: 'CPU 43% · Memory 62%',
        severity: 'ok',
      },
    ],
    markdown: `### Snapshot for \`${clusterName}\`\n\nAll nodes are **Ready** with healthy headroom:\n\n\`\`\`mermaid\nxychart-beta\n  title "${clusterName} Utilization (%)"\n  x-axis [${labels}]\n  y-axis "%" 0 --> 100\n  line "CPU %" [39, 44, 47, 45, 43]\n  line "Memory %" [59, 61, 63, 62, 62]\n\`\`\`\n\nYou can also try asking about **Helm releases**, **payments-api OOM errors**, or inspect any resource from the sidebar.\n\n*(Static demo mode — simulated AI response)*`,
  }
}
