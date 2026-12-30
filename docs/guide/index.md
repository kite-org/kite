# What is Kite?

Kite is a lightweight, open-source Kubernetes workspace for both individual engineers and platform teams. Run it locally as **Kite Desktop (Beta)** on macOS, Windows, and Linux, or self-host it as a shared web console for multi-cluster operations, observability, team governance, and AI-assisted troubleshooting.

![Kite dashboard showing cluster health, workloads, events, and resource usage](/screenshots/overview.webp)

## Start here

::: tip Fastest ways to try Kite
- **No setup:** explore the [Live Demo](https://demo.kitehq.dev) directly in your browser.
- **Local kubeconfig:** download [Kite Desktop (Beta)](./desktop) for macOS, Windows, or Linux—no server required.
- **Shared team console:** follow the [installation guide](./installation) to deploy Kite with Helm or Docker and connect an in-cluster or remote cluster.
:::

When deploying Kite for a team:

1. [Install Kite](./installation) and connect your first cluster (in-cluster, kubeconfig, or [Kite Cluster Agent](./kite-cluster-agent)).
2. [Set up users](/config/user-management), [RBAC](/config/rbac-config), and optional [Kubernetes impersonation](/config/impersonation) before inviting your team.
3. [Connect Prometheus](/config/prometheus-setup) for cluster and workload metrics, and install [plugins](/plugins/) matching your stack.

## Find the right guide

- **Run locally without a server:** [Kite Desktop (Beta)](./desktop)
- **Find any resource quickly:** [Global Search](./global-search)
- **Understand a workload and its dependencies:** [Related Resources](./related-resources)
- **Investigate a running Pod:** [Logs](./logs), [Web Terminal](./web-terminal), and [Kube Proxy](./kube-proxy)
- **Track cluster health and usage:** [Monitoring](./monitoring)
- **Install and manage Helm charts:** [Helm Management](./helm-management)
- **Review resource changes:** [Resource History](./resource-history)
- **Diagnose with AI or external agents:** [AI Assistant](./ai-assistant) and [MCP Server](./mcp-server)
- **Connect private or NAT-behind clusters:** [Kite Cluster Agent](./kite-cluster-agent)
- **Extend Kite for Argo CD, Flux, Istio, and more:** [Plugins](/plugins/)

## Platform at a glance

### Observe

Use real-time per-cluster Prometheus charts (CPU, memory, network, Pod, and PVC metrics), live Pod logs, events, and resource relationships to move from a symptom to its context.

### Operate

Manage core Kubernetes resources, CRDs, and Helm releases (including App Catalog, upgrades, and rollbacks); edit live YAML; open Pod, Node, and `kubectl` terminals; search across clusters with `⌘K`; and reach internal services via built-in Kube Proxy.

### Connect any cluster

Connect clusters through local kubeconfigs, in-cluster service accounts, managed cloud authentication (EKS, GKE, AKS), or **Kite Cluster Agent** over an outbound tunnel—without exposing private Kubernetes API servers.

### Govern

Manage team access across clusters with OAuth / OIDC, LDAP, MFA, Passkeys, fine-grained RBAC, Kubernetes user impersonation, and audit logs with reviewable YAML diffs.

### AI Workspace & MCP

Troubleshoot incidents inside Kite's built-in **AI Workspace** with Prometheus charts, Pod logs, and human-in-the-loop YAML diff confirmation—or connect Claude Code, Cursor, and VS Code to Kite's built-in `/mcp` server using RBAC-scoped API keys.

### Extensible plugins

Install official frontend plugins from the built-in catalog or npm—including **Argo CD**, **Flux CD**, **Cluster Monitor**, **External Secrets**, **Istio**, **Gateway API**, **Resource Map**, **Aggregated Logs**, **cert-manager**, **PVC File Browser**, and **Admission Policies**—or build your own with `@kite-dev/plugin-sdk`.

## Where Kite fits

Headlamp and Kubernetes Dashboard are strong tools for inspecting and operating individual clusters. Kite adds both a zero-server desktop app and a single-binary shared console with multi-cluster governance, Cluster Agent connectivity, built-in AI & MCP workflows, and an extensible plugin ecosystem.

Ready to try it? Start with [Kite Desktop](./desktop) or the [self-hosted installation guide](./installation).
