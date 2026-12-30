import { DAY, HOUR, isoAgo, MIN, uid } from './helpers'

export interface DemoResource {
  apiVersion: string
  kind: string
  metadata: {
    name: string
    namespace?: string
    uid: string
    resourceVersion: string
    creationTimestamp: string
    labels?: Record<string, string>
    annotations?: Record<string, string>
  }
  spec?: Record<string, unknown>
  status?: Record<string, unknown>
  data?: Record<string, string>
  type?: string
  metrics?: Record<string, number>
  [key: string]: unknown
}

export interface DemoClusterDataset {
  info: {
    id: number
    name: string
    description: string
    version: string
    enabled: boolean
    inCluster: boolean
    clusterAgent: boolean
    clusterAgentVersion?: string
    connected: boolean
    impersonate: boolean
    isDefault: boolean
    createdAt: string
    updatedAt: string
    prometheusURL: string
  }
  resources: Record<string, DemoResource[]>
  logs: Record<string, string[]>
}

const GIB_MILLI = 1024 * 1024 * 1024 * 1000

function makeNode(
  cluster: string,
  name: string,
  ip: string,
  role: 'control-plane' | 'worker',
  cpuCores: number,
  memGiB: number,
  cpuUsed: number,
  memUsedGiB: number,
  podsCount: number,
  ageMs: number
): DemoResource {
  const labels: Record<string, string> = {
    'kubernetes.io/hostname': name,
    'kubernetes.io/os': 'linux',
    'kubernetes.io/arch': 'amd64',
    'topology.kubernetes.io/zone':
      cluster === 'prod-us-east' ? 'us-east-1a' : 'eu-central-1b',
  }
  if (role === 'control-plane') {
    labels['node-role.kubernetes.io/control-plane'] = ''
  } else {
    labels['node-role.kubernetes.io/worker'] = ''
  }
  return {
    apiVersion: 'v1',
    kind: 'Node',
    metadata: {
      name,
      uid: uid(`${cluster}:node:${name}`),
      resourceVersion: '104921',
      creationTimestamp: isoAgo(ageMs),
      labels,
    },
    spec: {
      podCIDR: '10.244.0.0/24',
    },
    status: {
      capacity: {
        cpu: String(cpuCores),
        memory: `${memGiB * 1024 * 1024}Ki`,
        pods: '110',
      },
      allocatable: {
        cpu: String(cpuCores),
        memory: `${Math.round(memGiB * 0.94 * 1024 * 1024)}Ki`,
        pods: '110',
      },
      addresses: [
        { type: 'InternalIP', address: ip },
        { type: 'Hostname', address: name },
      ],
      nodeInfo: {
        kubeletVersion: 'v1.31.4',
        osImage: 'Ubuntu 24.04.1 LTS',
        kernelVersion: '6.8.0-49-generic',
        containerRuntimeVersion: 'containerd://1.7.22',
        architecture: 'amd64',
        operatingSystem: 'linux',
      },
      conditions: [
        {
          type: 'MemoryPressure',
          status: 'False',
          reason: 'KubeletHasSufficientMemory',
          lastTransitionTime: isoAgo(ageMs),
        },
        {
          type: 'DiskPressure',
          status: 'False',
          reason: 'KubeletHasNoDiskPressure',
          lastTransitionTime: isoAgo(ageMs),
        },
        {
          type: 'PIDPressure',
          status: 'False',
          reason: 'KubeletHasSufficientPID',
          lastTransitionTime: isoAgo(ageMs),
        },
        {
          type: 'Ready',
          status: 'True',
          reason: 'KubeletReady',
          message: 'kubelet is posting ready status',
          lastTransitionTime: isoAgo(ageMs),
        },
      ],
    },
    metrics: {
      cpuUsage: cpuUsed * 1000,
      cpuLimit: cpuCores * 1000,
      memoryUsage: Math.round(memUsedGiB * 1024 * 1024 * 1024),
      memoryLimit: Math.round(memGiB * 1024 * 1024 * 1024),
      pods: podsCount,
      podsLimit: 110,
    },
  }
}

function makeNamespace(
  cluster: string,
  name: string,
  ageMs: number
): DemoResource {
  return {
    apiVersion: 'v1',
    kind: 'Namespace',
    metadata: {
      name,
      uid: uid(`${cluster}:ns:${name}`),
      resourceVersion: '10120',
      creationTimestamp: isoAgo(ageMs),
      labels: { 'kubernetes.io/metadata.name': name },
    },
    status: { phase: 'Active' },
  }
}

interface PodSpecInput {
  cluster: string
  namespace: string
  name: string
  app: string
  nodeName: string
  podIP: string
  image: string
  port?: number
  phase?: 'Running' | 'Pending' | 'Failed'
  ready?: boolean
  restarts?: number
  waitingReason?: string
  terminatedReason?: string
  cpuReq?: string
  cpuLim?: string
  memReq?: string
  memLim?: string
  cpuUsageMilli?: number
  memUsageMiB?: number
  ageMs: number
  ownerKind?: string
  ownerName?: string
  releaseName?: string
}

function makePod(p: PodSpecInput): DemoResource {
  const ready = p.ready ?? true
  const phase = p.phase ?? 'Running'
  const restarts = p.restarts ?? 0
  const state = p.waitingReason
    ? {
        waiting: {
          reason: p.waitingReason,
          message:
            p.waitingReason === 'CrashLoopBackOff'
              ? 'back-off 40s restarting failed container=payments-api'
              : 'container is starting',
        },
      }
    : { running: { startedAt: isoAgo(Math.max(MIN, p.ageMs - 5000)) } }

  const lastState = p.terminatedReason
    ? {
        terminated: {
          exitCode: p.terminatedReason === 'OOMKilled' ? 137 : 1,
          reason: p.terminatedReason,
          startedAt: isoAgo(14 * MIN),
          finishedAt: isoAgo(2 * MIN),
        },
      }
    : {}

  const labels: Record<string, string> = {
    app: p.app,
    'app.kubernetes.io/name': p.app,
  }
  if (p.releaseName) {
    labels['app.kubernetes.io/instance'] = p.releaseName
    labels['app.kubernetes.io/managed-by'] = 'Helm'
  }

  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: {
      name: p.name,
      namespace: p.namespace,
      uid: uid(`${p.cluster}:pod:${p.namespace}/${p.name}`),
      resourceVersion: '492014',
      creationTimestamp: isoAgo(p.ageMs),
      labels,
      ...(p.ownerKind && p.ownerName
        ? {
            ownerReferences: [
              {
                apiVersion: 'apps/v1',
                kind: p.ownerKind,
                name: p.ownerName,
                uid: uid(`${p.cluster}:owner:${p.namespace}/${p.ownerName}`),
                controller: true,
              },
            ],
          }
        : {}),
    },
    spec: {
      nodeName: p.nodeName,
      serviceAccountName: p.app,
      restartPolicy: 'Always',
      containers: [
        {
          name: p.app,
          image: p.image,
          imagePullPolicy: 'IfNotPresent',
          ...(p.port ? { ports: [{ containerPort: p.port, protocol: 'TCP' }] } : {}),
          resources: {
            requests: {
              cpu: p.cpuReq ?? '100m',
              memory: p.memReq ?? '128Mi',
            },
            limits: {
              cpu: p.cpuLim ?? '500m',
              memory: p.memLim ?? '512Mi',
            },
          },
        },
      ],
    },
    status: {
      phase,
      podIP: p.podIP,
      hostIP: '10.0.1.12',
      startTime: isoAgo(p.ageMs),
      conditions: [
        { type: 'Initialized', status: 'True', lastTransitionTime: isoAgo(p.ageMs) },
        {
          type: 'Ready',
          status: ready ? 'True' : 'False',
          lastTransitionTime: isoAgo(ready ? p.ageMs : 2 * MIN),
        },
        {
          type: 'ContainersReady',
          status: ready ? 'True' : 'False',
          lastTransitionTime: isoAgo(ready ? p.ageMs : 2 * MIN),
        },
        { type: 'PodScheduled', status: 'True', lastTransitionTime: isoAgo(p.ageMs) },
      ],
      containerStatuses: [
        {
          name: p.app,
          ready,
          restartCount: restarts,
          image: p.image,
          started: ready,
          state,
          lastState,
        },
      ],
    },
    metrics: {
      cpuUsage: p.cpuUsageMilli ?? 65,
      memoryUsage: (p.memUsageMiB ?? 148) * 1024 * 1024,
      cpuRequest: 100,
      cpuLimit: 500,
      memoryRequest: 128 * 1024 * 1024,
      memoryLimit: 512 * 1024 * 1024,
    },
  }
}

function makeDeployment(opts: {
  cluster: string
  namespace: string
  name: string
  image: string
  replicas: number
  readyReplicas: number
  port: number
  memReq?: string
  memLim?: string
  cpuReq?: string
  cpuLim?: string
  ageMs: number
  releaseName?: string
}): DemoResource {
  const labels: Record<string, string> = {
    app: opts.name,
    'app.kubernetes.io/name': opts.name,
  }
  if (opts.releaseName) {
    labels['app.kubernetes.io/instance'] = opts.releaseName
    labels['app.kubernetes.io/managed-by'] = 'Helm'
  }
  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: {
      name: opts.name,
      namespace: opts.namespace,
      uid: uid(`${opts.cluster}:deploy:${opts.namespace}/${opts.name}`),
      resourceVersion: '501882',
      creationTimestamp: isoAgo(opts.ageMs),
      labels,
      annotations: {
        'deployment.kubernetes.io/revision': '4',
      },
    },
    spec: {
      replicas: opts.replicas,
      strategy: {
        type: 'RollingUpdate',
        rollingUpdate: { maxSurge: '25%', maxUnavailable: '25%' },
      },
      selector: { matchLabels: { app: opts.name } },
      template: {
        metadata: { labels: { app: opts.name } },
        spec: {
          containers: [
            {
              name: opts.name,
              image: opts.image,
              ports: [{ containerPort: opts.port }],
              resources: {
                requests: {
                  cpu: opts.cpuReq ?? '100m',
                  memory: opts.memReq ?? '128Mi',
                },
                limits: {
                  cpu: opts.cpuLim ?? '500m',
                  memory: opts.memLim ?? '512Mi',
                },
              },
            },
          ],
        },
      },
    },
    status: {
      observedGeneration: 4,
      replicas: opts.replicas,
      updatedReplicas: opts.replicas,
      readyReplicas: opts.readyReplicas,
      availableReplicas: opts.readyReplicas,
      conditions: [
        {
          type: 'Available',
          status: opts.readyReplicas > 0 ? 'True' : 'False',
          reason: 'MinimumReplicasAvailable',
          message: 'Deployment has minimum availability.',
          lastTransitionTime: isoAgo(opts.ageMs),
        },
        {
          type: 'Progressing',
          status: 'True',
          reason: 'NewReplicaSetAvailable',
          message: `ReplicaSet "${opts.name}-7d9f8c" has successfully progressed.`,
          lastTransitionTime: isoAgo(3 * HOUR),
        },
      ],
    },
  }
}

function makeService(opts: {
  cluster: string
  namespace: string
  name: string
  app: string
  type?: 'ClusterIP' | 'LoadBalancer'
  clusterIP: string
  port: number
  targetPort: number
  ageMs: number
}): DemoResource {
  return {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: {
      name: opts.name,
      namespace: opts.namespace,
      uid: uid(`${opts.cluster}:svc:${opts.namespace}/${opts.name}`),
      resourceVersion: '220141',
      creationTimestamp: isoAgo(opts.ageMs),
      labels: { app: opts.app },
    },
    spec: {
      type: opts.type ?? 'ClusterIP',
      clusterIP: opts.clusterIP,
      selector: { app: opts.app },
      ports: [
        {
          name: 'http',
          protocol: 'TCP',
          port: opts.port,
          targetPort: opts.targetPort,
        },
      ],
    },
    status:
      opts.type === 'LoadBalancer'
        ? { loadBalancer: { ingress: [{ ip: '34.120.48.92' }] } }
        : {},
  }
}

function makeEvent(opts: {
  cluster: string
  namespace: string
  name: string
  type: 'Normal' | 'Warning'
  reason: string
  message: string
  kind: string
  objName: string
  count: number
  ageMs: number
}): DemoResource {
  const ts = isoAgo(opts.ageMs)
  return {
    apiVersion: 'v1',
    kind: 'Event',
    metadata: {
      name: opts.name,
      namespace: opts.namespace,
      uid: uid(`${opts.cluster}:ev:${opts.namespace}/${opts.name}`),
      resourceVersion: '551900',
      creationTimestamp: ts,
    },
    type: opts.type,
    reason: opts.reason,
    message: opts.message,
    count: opts.count,
    firstTimestamp: isoAgo(opts.ageMs + 10 * MIN),
    lastTimestamp: ts,
    eventTime: ts,
    involvedObject: {
      kind: opts.kind,
      namespace: opts.namespace,
      name: opts.objName,
      apiVersion: opts.kind === 'Deployment' ? 'apps/v1' : 'v1',
    },
    source: { component: opts.type === 'Warning' ? 'kubelet' : 'deployment-controller' },
  }
}

function buildProdCluster(): DemoClusterDataset {
  const c = 'prod-us-east'
  const nodes = [
    makeNode(c, 'node-us-east-1a', '10.0.1.10', 'control-plane', 4, 16, 1.4, 7.2, 6, 42 * DAY),
    makeNode(c, 'node-us-east-1b', '10.0.1.11', 'worker', 8, 32, 3.8, 19.6, 11, 42 * DAY),
    makeNode(c, 'node-us-east-1c', '10.0.1.12', 'worker', 8, 32, 4.1, 21.4, 10, 38 * DAY),
  ]

  const namespaces = [
    makeNamespace(c, 'default', 42 * DAY),
    makeNamespace(c, 'shop', 40 * DAY),
    makeNamespace(c, 'payments', 40 * DAY),
    makeNamespace(c, 'ingress-nginx', 42 * DAY),
    makeNamespace(c, 'monitoring', 42 * DAY),
    makeNamespace(c, 'kube-system', 42 * DAY),
  ]

  const pods = [
    makePod({
      cluster: c,
      namespace: 'shop',
      name: 'web-frontend-6f8d9c4b7-2k9lm',
      app: 'web-frontend',
      nodeName: 'node-us-east-1b',
      podIP: '10.244.1.18',
      image: 'ghcr.io/acme/web-frontend:v2.14.0',
      port: 3000,
      cpuUsageMilli: 84,
      memUsageMiB: 164,
      ageMs: 4 * DAY,
      ownerKind: 'Deployment',
      ownerName: 'web-frontend',
      releaseName: 'acme-shop',
    }),
    makePod({
      cluster: c,
      namespace: 'shop',
      name: 'web-frontend-6f8d9c4b7-9p4qx',
      app: 'web-frontend',
      nodeName: 'node-us-east-1c',
      podIP: '10.244.2.21',
      image: 'ghcr.io/acme/web-frontend:v2.14.0',
      port: 3000,
      cpuUsageMilli: 79,
      memUsageMiB: 158,
      ageMs: 4 * DAY,
      ownerKind: 'Deployment',
      ownerName: 'web-frontend',
      releaseName: 'acme-shop',
    }),
    makePod({
      cluster: c,
      namespace: 'shop',
      name: 'catalog-api-5c7b8d9f4-m8n2p',
      app: 'catalog-api',
      nodeName: 'node-us-east-1b',
      podIP: '10.244.1.24',
      image: 'ghcr.io/acme/catalog-api:v1.9.3',
      port: 8080,
      cpuUsageMilli: 142,
      memUsageMiB: 286,
      ageMs: 6 * DAY,
      ownerKind: 'Deployment',
      ownerName: 'catalog-api',
      releaseName: 'acme-shop',
    }),
    makePod({
      cluster: c,
      namespace: 'shop',
      name: 'catalog-api-5c7b8d9f4-t4w9z',
      app: 'catalog-api',
      nodeName: 'node-us-east-1c',
      podIP: '10.244.2.29',
      image: 'ghcr.io/acme/catalog-api:v1.9.3',
      port: 8080,
      cpuUsageMilli: 136,
      memUsageMiB: 274,
      ageMs: 6 * DAY,
      ownerKind: 'Deployment',
      ownerName: 'catalog-api',
      releaseName: 'acme-shop',
    }),
    makePod({
      cluster: c,
      namespace: 'payments',
      name: 'payments-api-7b9d4c6f8-k2m7n',
      app: 'payments-api',
      nodeName: 'node-us-east-1b',
      podIP: '10.244.1.41',
      image: 'ghcr.io/acme/payments-api:v3.4.2',
      port: 8080,
      ready: false,
      restarts: 5,
      waitingReason: 'CrashLoopBackOff',
      terminatedReason: 'OOMKilled',
      memReq: '256Mi',
      memLim: '256Mi',
      cpuUsageMilli: 210,
      memUsageMiB: 254,
      ageMs: 3 * HOUR,
      ownerKind: 'Deployment',
      ownerName: 'payments-api',
      releaseName: 'payments-core',
    }),
    makePod({
      cluster: c,
      namespace: 'payments',
      name: 'payments-api-7b9d4c6f8-v8r3q',
      app: 'payments-api',
      nodeName: 'node-us-east-1c',
      podIP: '10.244.2.44',
      image: 'ghcr.io/acme/payments-api:v3.4.2',
      port: 8080,
      ready: true,
      restarts: 2,
      terminatedReason: 'OOMKilled',
      memReq: '256Mi',
      memLim: '256Mi',
      cpuUsageMilli: 195,
      memUsageMiB: 238,
      ageMs: 3 * HOUR,
      ownerKind: 'Deployment',
      ownerName: 'payments-api',
      releaseName: 'payments-core',
    }),
    makePod({
      cluster: c,
      namespace: 'payments',
      name: 'postgres-0',
      app: 'postgres',
      nodeName: 'node-us-east-1b',
      podIP: '10.244.1.50',
      image: 'postgres:16.4-alpine',
      port: 5432,
      cpuReq: '500m',
      cpuLim: '2000m',
      memReq: '1Gi',
      memLim: '2Gi',
      cpuUsageMilli: 340,
      memUsageMiB: 1180,
      ageMs: 28 * DAY,
      ownerKind: 'StatefulSet',
      ownerName: 'postgres',
      releaseName: 'payments-core',
    }),
    makePod({
      cluster: c,
      namespace: 'ingress-nginx',
      name: 'ingress-nginx-controller-5d4b7c-9xk2p',
      app: 'ingress-nginx',
      nodeName: 'node-us-east-1b',
      podIP: '10.244.1.8',
      image: 'registry.k8s.io/ingress-nginx/controller:v1.11.3',
      port: 80,
      cpuUsageMilli: 115,
      memUsageMiB: 192,
      ageMs: 19 * DAY,
      ownerKind: 'Deployment',
      ownerName: 'ingress-nginx-controller',
      releaseName: 'ingress-nginx',
    }),
    makePod({
      cluster: c,
      namespace: 'monitoring',
      name: 'prometheus-server-0',
      app: 'prometheus',
      nodeName: 'node-us-east-1c',
      podIP: '10.244.2.15',
      image: 'prom/prometheus:v2.54.1',
      port: 9090,
      cpuReq: '500m',
      cpuLim: '2000m',
      memReq: '1Gi',
      memLim: '4Gi',
      cpuUsageMilli: 420,
      memUsageMiB: 1640,
      ageMs: 21 * DAY,
      ownerKind: 'StatefulSet',
      ownerName: 'prometheus-server',
      releaseName: 'kube-prometheus',
    }),
    makePod({
      cluster: c,
      namespace: 'monitoring',
      name: 'node-exporter-b8x4k',
      app: 'node-exporter',
      nodeName: 'node-us-east-1b',
      podIP: '10.0.1.11',
      image: 'prom/node-exporter:v1.8.2',
      port: 9100,
      cpuUsageMilli: 18,
      memUsageMiB: 36,
      ageMs: 21 * DAY,
      ownerKind: 'DaemonSet',
      ownerName: 'node-exporter',
    }),
    makePod({
      cluster: c,
      namespace: 'monitoring',
      name: 'node-exporter-q7n2m',
      app: 'node-exporter',
      nodeName: 'node-us-east-1c',
      podIP: '10.0.1.12',
      image: 'prom/node-exporter:v1.8.2',
      port: 9100,
      cpuUsageMilli: 16,
      memUsageMiB: 34,
      ageMs: 21 * DAY,
      ownerKind: 'DaemonSet',
      ownerName: 'node-exporter',
    }),
    makePod({
      cluster: c,
      namespace: 'kube-system',
      name: 'coredns-7c65d6cfc9-4m8k2',
      app: 'kube-dns',
      nodeName: 'node-us-east-1a',
      podIP: '10.244.0.4',
      image: 'registry.k8s.io/coredns/coredns:v1.11.3',
      port: 53,
      cpuUsageMilli: 24,
      memUsageMiB: 44,
      ageMs: 42 * DAY,
      ownerKind: 'Deployment',
      ownerName: 'coredns',
    }),
  ]

  const deployments = [
    makeDeployment({
      cluster: c,
      namespace: 'shop',
      name: 'web-frontend',
      image: 'ghcr.io/acme/web-frontend:v2.14.0',
      replicas: 2,
      readyReplicas: 2,
      port: 3000,
      ageMs: 30 * DAY,
      releaseName: 'acme-shop',
    }),
    makeDeployment({
      cluster: c,
      namespace: 'shop',
      name: 'catalog-api',
      image: 'ghcr.io/acme/catalog-api:v1.9.3',
      replicas: 2,
      readyReplicas: 2,
      port: 8080,
      ageMs: 30 * DAY,
      releaseName: 'acme-shop',
    }),
    makeDeployment({
      cluster: c,
      namespace: 'payments',
      name: 'payments-api',
      image: 'ghcr.io/acme/payments-api:v3.4.2',
      replicas: 2,
      readyReplicas: 1,
      port: 8080,
      memReq: '256Mi',
      memLim: '256Mi',
      ageMs: 24 * DAY,
      releaseName: 'payments-core',
    }),
    makeDeployment({
      cluster: c,
      namespace: 'ingress-nginx',
      name: 'ingress-nginx-controller',
      image: 'registry.k8s.io/ingress-nginx/controller:v1.11.3',
      replicas: 1,
      readyReplicas: 1,
      port: 80,
      ageMs: 40 * DAY,
      releaseName: 'ingress-nginx',
    }),
    makeDeployment({
      cluster: c,
      namespace: 'kube-system',
      name: 'coredns',
      image: 'registry.k8s.io/coredns/coredns:v1.11.3',
      replicas: 1,
      readyReplicas: 1,
      port: 53,
      ageMs: 42 * DAY,
    }),
  ]

  const statefulsets: DemoResource[] = [
    {
      apiVersion: 'apps/v1',
      kind: 'StatefulSet',
      metadata: {
        name: 'postgres',
        namespace: 'payments',
        uid: uid(`${c}:sts:payments/postgres`),
        resourceVersion: '440120',
        creationTimestamp: isoAgo(28 * DAY),
        labels: { app: 'postgres', 'app.kubernetes.io/instance': 'payments-core' },
      },
      spec: {
        replicas: 1,
        serviceName: 'postgres',
        selector: { matchLabels: { app: 'postgres' } },
        template: {
          metadata: { labels: { app: 'postgres' } },
          spec: {
            containers: [
              { name: 'postgres', image: 'postgres:16.4-alpine', ports: [{ containerPort: 5432 }] },
            ],
          },
        },
      },
      status: { replicas: 1, readyReplicas: 1, currentReplicas: 1, updatedReplicas: 1 },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'StatefulSet',
      metadata: {
        name: 'prometheus-server',
        namespace: 'monitoring',
        uid: uid(`${c}:sts:monitoring/prometheus-server`),
        resourceVersion: '440128',
        creationTimestamp: isoAgo(21 * DAY),
        labels: { app: 'prometheus' },
      },
      spec: {
        replicas: 1,
        serviceName: 'prometheus',
        selector: { matchLabels: { app: 'prometheus' } },
        template: {
          metadata: { labels: { app: 'prometheus' } },
          spec: {
            containers: [
              { name: 'prometheus', image: 'prom/prometheus:v2.54.1', ports: [{ containerPort: 9090 }] },
            ],
          },
        },
      },
      status: { replicas: 1, readyReplicas: 1, currentReplicas: 1, updatedReplicas: 1 },
    },
  ]

  const daemonsets: DemoResource[] = [
    {
      apiVersion: 'apps/v1',
      kind: 'DaemonSet',
      metadata: {
        name: 'node-exporter',
        namespace: 'monitoring',
        uid: uid(`${c}:ds:monitoring/node-exporter`),
        resourceVersion: '301290',
        creationTimestamp: isoAgo(21 * DAY),
        labels: { app: 'node-exporter' },
      },
      spec: {
        selector: { matchLabels: { app: 'node-exporter' } },
        template: {
          metadata: { labels: { app: 'node-exporter' } },
          spec: {
            containers: [{ name: 'node-exporter', image: 'prom/node-exporter:v1.8.2' }],
          },
        },
      },
      status: {
        desiredNumberScheduled: 2,
        currentNumberScheduled: 2,
        numberReady: 2,
        updatedNumberScheduled: 2,
        numberAvailable: 2,
      },
    },
  ]

  const services = [
    makeService({ cluster: c, namespace: 'shop', name: 'web-frontend', app: 'web-frontend', clusterIP: '10.96.12.10', port: 80, targetPort: 3000, ageMs: 30 * DAY }),
    makeService({ cluster: c, namespace: 'shop', name: 'catalog-api', app: 'catalog-api', clusterIP: '10.96.12.14', port: 8080, targetPort: 8080, ageMs: 30 * DAY }),
    makeService({ cluster: c, namespace: 'payments', name: 'payments-api', app: 'payments-api', clusterIP: '10.96.18.20', port: 8080, targetPort: 8080, ageMs: 24 * DAY }),
    makeService({ cluster: c, namespace: 'payments', name: 'postgres', app: 'postgres', clusterIP: '10.96.18.50', port: 5432, targetPort: 5432, ageMs: 28 * DAY }),
    makeService({ cluster: c, namespace: 'ingress-nginx', name: 'ingress-nginx-controller', app: 'ingress-nginx', type: 'LoadBalancer', clusterIP: '10.96.4.8', port: 443, targetPort: 443, ageMs: 40 * DAY }),
    makeService({ cluster: c, namespace: 'monitoring', name: 'prometheus', app: 'prometheus', clusterIP: '10.96.20.90', port: 9090, targetPort: 9090, ageMs: 21 * DAY }),
  ]

  const ingresses: DemoResource[] = [
    {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'Ingress',
      metadata: {
        name: 'acme-shop',
        namespace: 'shop',
        uid: uid(`${c}:ing:shop/acme-shop`),
        resourceVersion: '220199',
        creationTimestamp: isoAgo(30 * DAY),
        labels: { app: 'web-frontend' },
      },
      spec: {
        ingressClassName: 'nginx',
        tls: [{ hosts: ['shop.acme.demo'], secretName: 'acme-shop-tls' }],
        rules: [
          {
            host: 'shop.acme.demo',
            http: {
              paths: [
                {
                  path: '/',
                  pathType: 'Prefix',
                  backend: { service: { name: 'web-frontend', port: { number: 80 } } },
                },
                {
                  path: '/api/catalog',
                  pathType: 'Prefix',
                  backend: { service: { name: 'catalog-api', port: { number: 8080 } } },
                },
              ],
            },
          },
        ],
      },
      status: { loadBalancer: { ingress: [{ ip: '34.120.48.92' }] } },
    },
  ]

  const configmaps: DemoResource[] = [
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: {
        name: 'payments-config',
        namespace: 'payments',
        uid: uid(`${c}:cm:payments/payments-config`),
        resourceVersion: '310112',
        creationTimestamp: isoAgo(24 * DAY),
        labels: { app: 'payments-api' },
      },
      data: {
        'config.yaml': 'currency: USD\nwebhookTimeout: 10s\nbatchSize: 500\nlogLevel: info\n',
      },
    },
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: {
        name: 'shop-runtime-env',
        namespace: 'shop',
        uid: uid(`${c}:cm:shop/shop-runtime-env`),
        resourceVersion: '310118',
        creationTimestamp: isoAgo(30 * DAY),
        labels: { app: 'web-frontend' },
      },
      data: {
        API_BASE_URL: 'https://shop.acme.demo/api',
        FEATURE_CHECKOUT_V2: 'true',
      },
    },
  ]

  const secrets: DemoResource[] = [
    {
      apiVersion: 'v1',
      kind: 'Secret',
      type: 'Opaque',
      metadata: {
        name: 'payments-db-credentials',
        namespace: 'payments',
        uid: uid(`${c}:sec:payments/payments-db-credentials`),
        resourceVersion: '310124',
        creationTimestamp: isoAgo(28 * DAY),
        labels: { app: 'payments-api' },
      },
      data: {
        DATABASE_URL: btoa('postgres://payments:demo-redacted@postgres.payments.svc:5432/payments'),
        STRIPE_WEBHOOK_SECRET: btoa('whsec_demo_placeholder_only'),
      },
    },
    {
      apiVersion: 'v1',
      kind: 'Secret',
      type: 'kubernetes.io/tls',
      metadata: {
        name: 'acme-shop-tls',
        namespace: 'shop',
        uid: uid(`${c}:sec:shop/acme-shop-tls`),
        resourceVersion: '310129',
        creationTimestamp: isoAgo(18 * DAY),
      },
      data: {
        'tls.crt': btoa('-----BEGIN CERTIFICATE-----\nDEMO_CERT\n-----END CERTIFICATE-----'),
        'tls.key': btoa('-----BEGIN PRIVATE KEY-----\nDEMO_KEY\n-----END PRIVATE KEY-----'),
      },
    },
  ]

  const pvcs: DemoResource[] = [
    {
      apiVersion: 'v1',
      kind: 'PersistentVolumeClaim',
      metadata: {
        name: 'data-postgres-0',
        namespace: 'payments',
        uid: uid(`${c}:pvc:payments/data-postgres-0`),
        resourceVersion: '201440',
        creationTimestamp: isoAgo(28 * DAY),
        labels: { app: 'postgres' },
      },
      spec: {
        accessModes: ['ReadWriteOnce'],
        storageClassName: 'gp3-encrypted',
        volumeName: 'pv-payments-postgres-0',
        resources: { requests: { storage: '50Gi' } },
      },
      status: { phase: 'Bound', capacity: { storage: '50Gi' }, accessModes: ['ReadWriteOnce'] },
    },
    {
      apiVersion: 'v1',
      kind: 'PersistentVolumeClaim',
      metadata: {
        name: 'prometheus-storage-0',
        namespace: 'monitoring',
        uid: uid(`${c}:pvc:monitoring/prometheus-storage-0`),
        resourceVersion: '201444',
        creationTimestamp: isoAgo(21 * DAY),
        labels: { app: 'prometheus' },
      },
      spec: {
        accessModes: ['ReadWriteOnce'],
        storageClassName: 'gp3-encrypted',
        volumeName: 'pv-monitoring-prom-0',
        resources: { requests: { storage: '100Gi' } },
      },
      status: { phase: 'Bound', capacity: { storage: '100Gi' }, accessModes: ['ReadWriteOnce'] },
    },
  ]

  const storageclasses: DemoResource[] = [
    {
      apiVersion: 'storage.k8s.io/v1',
      kind: 'StorageClass',
      metadata: {
        name: 'gp3-encrypted',
        uid: uid(`${c}:sc:gp3-encrypted`),
        resourceVersion: '10200',
        creationTimestamp: isoAgo(42 * DAY),
        annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' },
      },
      provisioner: 'ebs.csi.aws.com',
      reclaimPolicy: 'Retain',
      volumeBindingMode: 'WaitForFirstConsumer',
    },
  ]

  const cronjobs: DemoResource[] = [
    {
      apiVersion: 'batch/v1',
      kind: 'CronJob',
      metadata: {
        name: 'nightly-ledger-reconcile',
        namespace: 'payments',
        uid: uid(`${c}:cj:payments/nightly-ledger-reconcile`),
        resourceVersion: '309112',
        creationTimestamp: isoAgo(20 * DAY),
      },
      spec: {
        schedule: '0 2 * * *',
        suspend: false,
        jobTemplate: {
          spec: {
            template: {
              spec: {
                restartPolicy: 'OnFailure',
                containers: [{ name: 'reconcile', image: 'ghcr.io/acme/payments-api:v3.4.2' }],
              },
            },
          },
        },
      },
      status: { lastScheduleTime: isoAgo(7 * HOUR), lastSuccessfulTime: isoAgo(7 * HOUR) },
    },
  ]

  const events = [
    makeEvent({
      cluster: c,
      namespace: 'payments',
      name: 'payments-api-oom.182a',
      type: 'Warning',
      reason: 'OOMKilling',
      message: 'Memory cgroup out of memory: Killed process 1 (payments-api) total-vm:268412kB, anon-rss:259840kB',
      kind: 'Pod',
      objName: 'payments-api-7b9d4c6f8-k2m7n',
      count: 5,
      ageMs: 2 * MIN,
    }),
    makeEvent({
      cluster: c,
      namespace: 'payments',
      name: 'payments-api-backoff.182b',
      type: 'Warning',
      reason: 'BackOff',
      message: 'Back-off restarting failed container payments-api in pod payments-api-7b9d4c6f8-k2m7n_payments',
      kind: 'Pod',
      objName: 'payments-api-7b9d4c6f8-k2m7n',
      count: 8,
      ageMs: 1 * MIN,
    }),
    makeEvent({
      cluster: c,
      namespace: 'shop',
      name: 'web-frontend-rollout.181f',
      type: 'Normal',
      reason: 'ScalingReplicaSet',
      message: 'Scaled up replica set web-frontend-6f8d9c4b7 to 2 from 1',
      kind: 'Deployment',
      objName: 'web-frontend',
      count: 1,
      ageMs: 42 * MIN,
    }),
    makeEvent({
      cluster: c,
      namespace: 'monitoring',
      name: 'prometheus-scrape-ok.181a',
      type: 'Normal',
      reason: 'Reloaded',
      message: 'Prometheus configuration reloaded with 24 active scrape targets',
      kind: 'StatefulSet',
      objName: 'prometheus-server',
      count: 1,
      ageMs: 2 * HOUR,
    }),
  ]

  const helmreleases: DemoResource[] = [
    {
      apiVersion: 'v1',
      kind: 'HelmRelease',
      metadata: {
        name: 'payments-core',
        namespace: 'payments',
        uid: uid(`${c}:helm:payments/payments-core`),
        resourceVersion: '610012',
        creationTimestamp: isoAgo(28 * DAY),
      },
      spec: {
        releaseName: 'payments-core',
        namespace: 'payments',
        chart: 'payments-core-3.4.2',
        chartName: 'payments-core',
        chartVersion: '3.4.2',
        appVersion: 'v3.4.2',
        revision: 7,
        description: 'Upgrade to v3.4.2 with batch invoice worker',
        values: {
          replicaCount: 2,
          image: { repository: 'ghcr.io/acme/payments-api', tag: 'v3.4.2' },
          resources: {
            requests: { cpu: '100m', memory: '256Mi' },
            limits: { cpu: '500m', memory: '256Mi' },
          },
        },
        defaultValues: {
          replicaCount: 2,
          resources: { limits: { memory: '512Mi' } },
        },
        notes: 'Payments API is available inside the cluster at http://payments-api.payments.svc:8080',
      },
      status: {
        status: 'deployed',
        firstDeployed: isoAgo(28 * DAY),
        lastDeployed: isoAgo(3 * HOUR),
        resources: [
          { apiVersion: 'apps/v1', kind: 'Deployment', name: 'payments-api', namespace: 'payments' },
          { apiVersion: 'apps/v1', kind: 'StatefulSet', name: 'postgres', namespace: 'payments' },
          { apiVersion: 'v1', kind: 'Service', name: 'payments-api', namespace: 'payments' },
          { apiVersion: 'v1', kind: 'ConfigMap', name: 'payments-config', namespace: 'payments' },
        ],
      },
    },
    {
      apiVersion: 'v1',
      kind: 'HelmRelease',
      metadata: {
        name: 'acme-shop',
        namespace: 'shop',
        uid: uid(`${c}:helm:shop/acme-shop`),
        resourceVersion: '610015',
        creationTimestamp: isoAgo(30 * DAY),
      },
      spec: {
        releaseName: 'acme-shop',
        namespace: 'shop',
        chart: 'acme-shop-2.14.0',
        chartName: 'acme-shop',
        chartVersion: '2.14.0',
        appVersion: 'v2.14.0',
        revision: 12,
        description: 'Roll out checkout v2 frontend',
        values: {
          frontend: { replicas: 2, tag: 'v2.14.0' },
          catalog: { replicas: 2, tag: 'v1.9.3' },
        },
        notes: 'Shop storefront exposed at https://shop.acme.demo',
      },
      status: {
        status: 'deployed',
        firstDeployed: isoAgo(30 * DAY),
        lastDeployed: isoAgo(4 * DAY),
        resources: [
          { apiVersion: 'apps/v1', kind: 'Deployment', name: 'web-frontend', namespace: 'shop' },
          { apiVersion: 'apps/v1', kind: 'Deployment', name: 'catalog-api', namespace: 'shop' },
          { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', name: 'acme-shop', namespace: 'shop' },
        ],
      },
    },
    {
      apiVersion: 'v1',
      kind: 'HelmRelease',
      metadata: {
        name: 'ingress-nginx',
        namespace: 'ingress-nginx',
        uid: uid(`${c}:helm:ingress-nginx/ingress-nginx`),
        resourceVersion: '610022',
        creationTimestamp: isoAgo(40 * DAY),
      },
      spec: {
        releaseName: 'ingress-nginx',
        namespace: 'ingress-nginx',
        chart: 'ingress-nginx-4.11.3',
        chartName: 'ingress-nginx',
        chartVersion: '4.11.3',
        appVersion: '1.11.3',
        revision: 3,
        description: 'Upgrade controller to 1.11.3',
        values: { controller: { replicaCount: 1 } },
      },
      status: {
        status: 'deployed',
        firstDeployed: isoAgo(40 * DAY),
        lastDeployed: isoAgo(19 * DAY),
        resources: [
          { apiVersion: 'apps/v1', kind: 'Deployment', name: 'ingress-nginx-controller', namespace: 'ingress-nginx' },
          { apiVersion: 'v1', kind: 'Service', name: 'ingress-nginx-controller', namespace: 'ingress-nginx' },
        ],
      },
    },
  ]

  return {
    info: {
      id: 1,
      name: c,
      description: 'Primary US-East production cluster (EKS)',
      version: 'v1.31.4',
      enabled: true,
      inCluster: true,
      clusterAgent: false,
      connected: true,
      impersonate: false,
      isDefault: true,
      createdAt: isoAgo(42 * DAY),
      updatedAt: isoAgo(1 * HOUR),
      prometheusURL: 'http://prometheus.monitoring.svc:9090',
    },
    resources: {
      nodes,
      namespaces,
      pods,
      deployments,
      statefulsets,
      daemonsets,
      services,
      ingresses,
      configmaps,
      secrets,
      persistentvolumeclaims: pvcs,
      storageclasses,
      cronjobs,
      events,
      helmrelease: helmreleases,
      jobs: [
        {
          apiVersion: 'batch/v1',
          kind: 'Job',
          metadata: {
            name: 'nightly-ledger-reconcile-29348100',
            namespace: 'payments',
            uid: uid(`${c}:job:payments/nightly-ledger-reconcile-29348100`),
            resourceVersion: '490112',
            creationTimestamp: isoAgo(7 * HOUR),
            labels: { app: 'payments-api' },
          },
          spec: { completions: 1, parallelism: 1, backoffLimit: 3 },
          status: {
            succeeded: 1,
            startTime: isoAgo(7 * HOUR),
            completionTime: isoAgo(7 * HOUR - 42 * 1000),
            conditions: [{ type: 'Complete', status: 'True' }],
          },
        },
      ],
      replicasets: [],
      horizontalpodautoscalers: [
        {
          apiVersion: 'autoscaling/v2',
          kind: 'HorizontalPodAutoscaler',
          metadata: {
            name: 'web-frontend',
            namespace: 'shop',
            uid: uid(`${c}:hpa:shop/web-frontend`),
            resourceVersion: '488010',
            creationTimestamp: isoAgo(30 * DAY),
          },
          spec: {
            scaleTargetRef: { apiVersion: 'apps/v1', kind: 'Deployment', name: 'web-frontend' },
            minReplicas: 2,
            maxReplicas: 8,
            metrics: [
              {
                type: 'Resource',
                resource: {
                  name: 'cpu',
                  target: { type: 'Utilization', averageUtilization: 70 },
                },
              },
            ],
          },
          status: { currentReplicas: 2, desiredReplicas: 2 },
        },
      ],
      poddisruptionbudgets: [
        {
          apiVersion: 'policy/v1',
          kind: 'PodDisruptionBudget',
          metadata: {
            name: 'payments-api-pdb',
            namespace: 'payments',
            uid: uid(`${c}:pdb:payments/payments-api-pdb`),
            resourceVersion: '488012',
            creationTimestamp: isoAgo(24 * DAY),
          },
          spec: { minAvailable: 1, selector: { matchLabels: { app: 'payments-api' } } },
          status: {
            currentHealthy: 1,
            desiredHealthy: 1,
            disruptionsAllowed: 0,
            expectedPods: 2,
          },
        },
      ],
      networkpolicies: [
        {
          apiVersion: 'networking.k8s.io/v1',
          kind: 'NetworkPolicy',
          metadata: {
            name: 'payments-allow-shop',
            namespace: 'payments',
            uid: uid(`${c}:netpol:payments/payments-allow-shop`),
            resourceVersion: '488022',
            creationTimestamp: isoAgo(24 * DAY),
          },
          spec: {
            podSelector: { matchLabels: { app: 'payments-api' } },
            policyTypes: ['Ingress'],
            ingress: [
              {
                from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'shop' } } }],
                ports: [{ protocol: 'TCP', port: 8080 }],
              },
            ],
          },
        },
      ],
      persistentvolumes: [
        {
          apiVersion: 'v1',
          kind: 'PersistentVolume',
          metadata: {
            name: 'pv-payments-postgres-0',
            uid: uid(`${c}:pv:pv-payments-postgres-0`),
            resourceVersion: '201438',
            creationTimestamp: isoAgo(28 * DAY),
          },
          spec: {
            capacity: { storage: '50Gi' },
            accessModes: ['ReadWriteOnce'],
            persistentVolumeReclaimPolicy: 'Retain',
            storageClassName: 'gp3-encrypted',
            claimRef: { namespace: 'payments', name: 'data-postgres-0' },
          },
          status: { phase: 'Bound' },
        },
        {
          apiVersion: 'v1',
          kind: 'PersistentVolume',
          metadata: {
            name: 'pv-monitoring-prom-0',
            uid: uid(`${c}:pv:pv-monitoring-prom-0`),
            resourceVersion: '201442',
            creationTimestamp: isoAgo(21 * DAY),
          },
          spec: {
            capacity: { storage: '100Gi' },
            accessModes: ['ReadWriteOnce'],
            persistentVolumeReclaimPolicy: 'Retain',
            storageClassName: 'gp3-encrypted',
            claimRef: { namespace: 'monitoring', name: 'prometheus-storage-0' },
          },
          status: { phase: 'Bound' },
        },
      ],
      serviceaccounts: [
        {
          apiVersion: 'v1',
          kind: 'ServiceAccount',
          metadata: {
            name: 'payments-api',
            namespace: 'payments',
            uid: uid(`${c}:sa:payments/payments-api`),
            resourceVersion: '10140',
            creationTimestamp: isoAgo(24 * DAY),
          },
        },
        {
          apiVersion: 'v1',
          kind: 'ServiceAccount',
          metadata: {
            name: 'web-frontend',
            namespace: 'shop',
            uid: uid(`${c}:sa:shop/web-frontend`),
            resourceVersion: '10142',
            creationTimestamp: isoAgo(30 * DAY),
          },
        },
      ],
      roles: [
        {
          apiVersion: 'rbac.authorization.k8s.io/v1',
          kind: 'Role',
          metadata: {
            name: 'payments-config-reader',
            namespace: 'payments',
            uid: uid(`${c}:role:payments/payments-config-reader`),
            resourceVersion: '10155',
            creationTimestamp: isoAgo(24 * DAY),
          },
          rules: [{ apiGroups: [''], resources: ['configmaps'], verbs: ['get', 'list', 'watch'] }],
        },
      ],
      rolebindings: [
        {
          apiVersion: 'rbac.authorization.k8s.io/v1',
          kind: 'RoleBinding',
          metadata: {
            name: 'payments-config-reader-binding',
            namespace: 'payments',
            uid: uid(`${c}:rb:payments/payments-config-reader-binding`),
            resourceVersion: '10156',
            creationTimestamp: isoAgo(24 * DAY),
          },
          roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'payments-config-reader' },
          subjects: [{ kind: 'ServiceAccount', name: 'payments-api', namespace: 'payments' }],
        },
      ],
      clusterroles: [
        {
          apiVersion: 'rbac.authorization.k8s.io/v1',
          kind: 'ClusterRole',
          metadata: {
            name: 'kite-readonly',
            uid: uid(`${c}:cr:kite-readonly`),
            resourceVersion: '10160',
            creationTimestamp: isoAgo(42 * DAY),
          },
          rules: [{ apiGroups: ['*'], resources: ['*'], verbs: ['get', 'list', 'watch'] }],
        },
      ],
      clusterrolebindings: [
        {
          apiVersion: 'rbac.authorization.k8s.io/v1',
          kind: 'ClusterRoleBinding',
          metadata: {
            name: 'kite-readonly-binding',
            uid: uid(`${c}:crb:kite-readonly-binding`),
            resourceVersion: '10161',
            creationTimestamp: isoAgo(42 * DAY),
          },
          roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'kite-readonly' },
          subjects: [{ kind: 'Group', name: 'engineering:viewers', apiGroup: 'rbac.authorization.k8s.io' }],
        },
      ],
      crds: [
        {
          apiVersion: 'apiextensions.k8s.io/v1',
          kind: 'CustomResourceDefinition',
          metadata: {
            name: 'certificates.cert-manager.io',
            uid: uid(`${c}:crd:certificates.cert-manager.io`),
            resourceVersion: '10210',
            creationTimestamp: isoAgo(40 * DAY),
          },
          spec: {
            group: 'cert-manager.io',
            scope: 'Namespaced',
            names: { plural: 'certificates', singular: 'certificate', kind: 'Certificate' },
            versions: [{ name: 'v1', served: true, storage: true }],
          },
        },
      ],
    },
    logs: {
      'payments/payments-api-7b9d4c6f8-k2m7n': [
        `${isoAgo(4 * MIN)} INF starting payments-api version=v3.4.2 port=8080`,
        `${isoAgo(4 * MIN)} INF connected to postgres host=postgres.payments.svc:5432 pool=25`,
        `${isoAgo(3 * MIN)} INF webhook worker started batchSize=500`,
        `${isoAgo(3 * MIN)} WRN heap usage high allocated=218MiB limit=256MiB`,
        `${isoAgo(2 * MIN)} ERR batch invoice PDF export spiked memory rss=254MiB`,
        `${isoAgo(2 * MIN)} FTL runtime: out of memory (exit status 137 / OOMKilled)`,
      ],
      'shop/web-frontend-6f8d9c4b7-2k9lm': [
        `${isoAgo(12 * MIN)} INF next-server ready on http://0.0.0.0:3000`,
        `${isoAgo(6 * MIN)} INF GET /products/kite-pro 200 14ms`,
        `${isoAgo(3 * MIN)} INF GET /api/catalog/featured 200 9ms`,
        `${isoAgo(1 * MIN)} INF GET /healthz 200 1ms`,
      ],
    },
  }
}

function buildStagingCluster(): DemoClusterDataset {
  const c = 'staging-eu'
  const nodes = [
    makeNode(c, 'staging-eu-01', '10.10.2.10', 'control-plane', 4, 16, 0.9, 5.4, 5, 25 * DAY),
    makeNode(c, 'staging-eu-02', '10.10.2.11', 'worker', 4, 16, 1.3, 6.8, 6, 25 * DAY),
  ]
  const namespaces = [
    makeNamespace(c, 'shop', 25 * DAY),
    makeNamespace(c, 'payments', 25 * DAY),
    makeNamespace(c, 'kube-system', 25 * DAY),
  ]
  const pods = [
    makePod({
      cluster: c,
      namespace: 'shop',
      name: 'web-frontend-canary-8b4d2c-7n2kq',
      app: 'web-frontend',
      nodeName: 'staging-eu-02',
      podIP: '10.244.1.12',
      image: 'ghcr.io/acme/web-frontend:v2.15.0-rc1',
      port: 3000,
      cpuUsageMilli: 42,
      memUsageMiB: 120,
      ageMs: 9 * HOUR,
      ownerKind: 'Deployment',
      ownerName: 'web-frontend',
    }),
    makePod({
      cluster: c,
      namespace: 'payments',
      name: 'payments-api-6a2c9d-4x9mp',
      app: 'payments-api',
      nodeName: 'staging-eu-02',
      podIP: '10.244.1.19',
      image: 'ghcr.io/acme/payments-api:v3.5.0-beta.1',
      port: 8080,
      memReq: '256Mi',
      memLim: '768Mi',
      cpuUsageMilli: 88,
      memUsageMiB: 262,
      ageMs: 6 * HOUR,
      ownerKind: 'Deployment',
      ownerName: 'payments-api',
    }),
  ]
  const deployments = [
    makeDeployment({
      cluster: c,
      namespace: 'shop',
      name: 'web-frontend',
      image: 'ghcr.io/acme/web-frontend:v2.15.0-rc1',
      replicas: 1,
      readyReplicas: 1,
      port: 3000,
      ageMs: 25 * DAY,
    }),
    makeDeployment({
      cluster: c,
      namespace: 'payments',
      name: 'payments-api',
      image: 'ghcr.io/acme/payments-api:v3.5.0-beta.1',
      replicas: 1,
      readyReplicas: 1,
      port: 8080,
      memReq: '256Mi',
      memLim: '768Mi',
      ageMs: 25 * DAY,
    }),
  ]
  const services = [
    makeService({ cluster: c, namespace: 'shop', name: 'web-frontend', app: 'web-frontend', clusterIP: '10.96.22.10', port: 80, targetPort: 3000, ageMs: 25 * DAY }),
    makeService({ cluster: c, namespace: 'payments', name: 'payments-api', app: 'payments-api', clusterIP: '10.96.22.20', port: 8080, targetPort: 8080, ageMs: 25 * DAY }),
  ]
  const events = [
    makeEvent({
      cluster: c,
      namespace: 'payments',
      name: 'staging-payments-ready.91a',
      type: 'Normal',
      reason: 'Started',
      message: 'Started container payments-api (v3.5.0-beta.1) with 768Mi memory limit',
      kind: 'Pod',
      objName: 'payments-api-6a2c9d-4x9mp',
      count: 1,
      ageMs: 6 * HOUR,
    }),
  ]

  return {
    info: {
      id: 2,
      name: c,
      description: 'EU-Central staging cluster via Kite Cluster Agent',
      version: 'v1.31.4',
      enabled: true,
      inCluster: false,
      clusterAgent: true,
      clusterAgentVersion: 'v0.22.1',
      connected: true,
      impersonate: false,
      isDefault: false,
      createdAt: isoAgo(25 * DAY),
      updatedAt: isoAgo(2 * HOUR),
      prometheusURL: 'http://prometheus.monitoring.svc:9090',
    },
    resources: {
      nodes,
      namespaces,
      pods,
      deployments,
      statefulsets: [],
      daemonsets: [],
      services,
      ingresses: [],
      configmaps: [],
      secrets: [],
      persistentvolumeclaims: [],
      storageclasses: [],
      cronjobs: [],
      events,
      helmrelease: [],
      jobs: [],
      replicasets: [],
      horizontalpodautoscalers: [],
      networkpolicies: [],
      persistentvolumes: [],
      serviceaccounts: [],
      roles: [],
      rolebindings: [],
      clusterroles: [],
      clusterrolebindings: [],
      crds: [],
    },
    logs: {
      'payments/payments-api-6a2c9d-4x9mp': [
        `${isoAgo(10 * MIN)} INF starting payments-api version=v3.5.0-beta.1`,
        `${isoAgo(5 * MIN)} INF batch invoice worker completed 500 items rss=262MiB limit=768MiB`,
        `${isoAgo(1 * MIN)} INF health check ok`,
      ],
    },
  }
}

export function createInitialClusters(): Record<string, DemoClusterDataset> {
  const prod = buildProdCluster()
  const staging = buildStagingCluster()
  return {
    [prod.info.name]: prod,
    [staging.info.name]: staging,
  }
}

export function computeOverview(dataset: DemoClusterDataset) {
  const nodes = dataset.resources.nodes || []
  const pods = dataset.resources.pods || []
  const namespaces = dataset.resources.namespaces || []
  const services = dataset.resources.services || []

  const totalCpuCores = nodes.reduce(
    (sum, n) => sum + Number((n.status?.allocatable as Record<string, string>)?.cpu || 4),
    0
  )
  const totalMemGiB = nodes.reduce(
    (sum, n) => sum + Math.round(((n.metrics?.memoryLimit as number) || 16 * 1024 ** 3) / 1024 ** 3),
    0
  )

  const runningPods = pods.filter((p) => {
    const statuses = (p.status?.containerStatuses as Array<{ ready?: boolean }>) || []
    return p.status?.phase === 'Running' && statuses.every((s) => s.ready)
  }).length

  const isProd = dataset.info.name === 'prod-us-east'
  return {
    totalNodes: nodes.length,
    readyNodes: nodes.length,
    totalPods: pods.length,
    runningPods,
    totalNamespaces: namespaces.length,
    totalServices: services.length,
    prometheusEnabled: true,
    resource: {
      cpu: {
        allocatable: totalCpuCores * 1000,
        requested: isProd ? 6400 : 1800,
        limited: isProd ? 14800 : 4200,
      },
      memory: {
        allocatable: totalMemGiB * GIB_MILLI,
        requested: Math.round((isProd ? 24.5 : 6.2) * GIB_MILLI),
        limited: Math.round((isProd ? 46.0 : 14.0) * GIB_MILLI),
      },
    },
  }
}

export function createInitialAuditLogs() {
  return [
    {
      id: 105,
      clusterName: 'prod-us-east',
      resourceType: 'deployments',
      resourceName: 'web-frontend',
      namespace: 'shop',
      operationType: 'update',
      operationSource: 'web',
      previousYaml: 'spec:\n  replicas: 1\n  template:\n    spec:\n      containers:\n        - name: web-frontend\n          image: ghcr.io/acme/web-frontend:v2.13.4\n',
      resourceYaml: 'spec:\n  replicas: 2\n  template:\n    spec:\n      containers:\n        - name: web-frontend\n          image: ghcr.io/acme/web-frontend:v2.14.0\n',
      success: true,
      errorMessage: '',
      operatorId: 1,
      operator: { username: 'demo-admin', provider: 'password' },
      createdAt: isoAgo(42 * MIN),
      updatedAt: isoAgo(42 * MIN),
    },
    {
      id: 104,
      clusterName: 'prod-us-east',
      resourceType: 'helmrelease',
      resourceName: 'payments-core',
      namespace: 'payments',
      operationType: 'upgrade',
      operationSource: 'web',
      previousYaml: 'chart: payments-core-3.4.1\nvalues:\n  image:\n    tag: v3.4.1\n',
      resourceYaml: 'chart: payments-core-3.4.2\nvalues:\n  image:\n    tag: v3.4.2\n',
      success: true,
      errorMessage: '',
      operatorId: 2,
      operator: { username: 'sre-bot', provider: 'apikey' },
      createdAt: isoAgo(3 * HOUR),
      updatedAt: isoAgo(3 * HOUR),
    },
    {
      id: 103,
      clusterName: 'staging-eu',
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
      createdAt: isoAgo(6 * HOUR),
      updatedAt: isoAgo(6 * HOUR),
    },
  ]
}
