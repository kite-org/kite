# 什么是 Kite？

Kite 是面向个人开发者与平台团队的轻量、开源 Kubernetes 工作空间。你可以在 macOS、Windows 和 Linux 上直接使用 **Kite 桌面版（Beta）**，也可以将其自托管为共享 Web 控制台，在一个界面内完成多集群运维、可观测性、权限治理与 AI 辅助排障。

![Kite 仪表盘展示集群健康状态、工作负载、事件和资源用量](/screenshots/overview-zh.webp)

## 从这里开始

::: tip 最快体验方式
- **零门槛体验：** 直接在浏览器中打开 [在线 Demo](https://demo.kitehq.dev)。
- **连接本地 kubeconfig：** 下载 [Kite 桌面版（Beta）](./desktop)（支持 macOS / Windows / Linux），无需部署服务端。
- **团队共享控制台：** 参考[安装指南](./installation)通过 Helm 或 Docker 部署 Kite，接入集群内或远程集群。
:::

为团队部署 Kite 时，推荐按以下步骤进行：

1. [安装 Kite](./installation) 并连接首个集群（支持 in-cluster、kubeconfig 或 [Kite Cluster Agent](./kite-cluster-agent)）。
2. 邀请团队成员前，配置[用户管理](/zh/config/user-management)、[RBAC 权限](/zh/config/rbac-config)以及可选的 [Kubernetes 身份模拟](/zh/config/impersonation)。
3. 按需[连接 Prometheus](/zh/config/prometheus-setup) 获取集群指标，并从[插件目录](/zh/plugins/)安装匹配技术栈的插件。

## 找到对应指南

- **无需服务端、桌面即开即用：** [Kite 桌面版（Beta）](./desktop)
- **快速定位任意资源：** [全局搜索](./global-search)
- **了解工作负载及其依赖关系：** [相关资源](./related-resources)
- **排查正在运行的 Pod：** [日志](./logs)、[Web 终端](./web-terminal)与 [Kube Proxy](./kube-proxy)
- **查看集群健康状态与用量：** [监控](./monitoring)
- **安装与管理 Helm 应用：** [Helm 管理](./helm-management)
- **审查资源变更记录：** [资源历史](./resource-history)
- **AI 排障与外部 Agent 接入：** [AI 助手](./ai-assistant)与 [MCP Server](./mcp-server)
- **连接私网或 NAT 后的集群：** [Kite Cluster Agent](./kite-cluster-agent)
- **扩展 Argo CD、Flux、Istio 等生态界面：** [插件生态](/zh/plugins/)

## 平台能力概览

### 可观测

通过按集群配置的实时 Prometheus 图表（CPU、内存、网络、Pod 与 PVC 指标）、实时 Pod 日志、事件与关联资源，从异常现象快速定位根因上下文。

### 日常运维

管理 Kubernetes 核心资源、CRD 和 Helm Release（含应用目录、升级与回滚）；在线编辑 YAML；使用 Pod / Node / `kubectl` Web 终端、`⌘K` 全局搜索，并通过内置 Kube Proxy 访问内部 Service。

### 灵活接入任意集群

支持本地 kubeconfig、in-cluster、云托管集群认证（EKS / GKE / AKS），以及通过 **Kite Cluster Agent** 经由出向隧道接入私网或边缘集群，无需暴露 Kubernetes API Server。

### 治理与审计

通过 OAuth / OIDC、LDAP、MFA、Passkey、细粒度多集群 RBAC、Kubernetes 身份模拟以及支持 YAML Diff 审阅的审计日志，统一管控团队访问。

### AI Workspace 与内置 MCP

在 Kite 内置的 **AI Workspace** 中结合 Prometheus 图表与日志定位故障，并在 YAML Diff 人工确认后安全执行变更；也可以通过内置 `/mcp` Server，让 Claude Code、Cursor 和 VS Code 使用绑定 RBAC 角色的 API Key 受控访问集群。

### 插件生态

从内置目录或 npm 一键安装官方插件——包括 **Argo CD**、**Flux CD**、**Cluster Monitor**、**External Secrets**、**Istio**、**Gateway API**、**Resource Map**、**Aggregated Logs**、**cert-manager**、**PVC File Browser** 与 **Admission Policies**，或使用 `@kite-dev/plugin-sdk` 编写专属扩展。

## Kite 适合什么场景

Headlamp 和 Kubernetes Dashboard 都是优秀的单集群资源查看与操作工具。Kite 在此基础上同时提供零服务端桌面端与单一二进制团队控制台，补齐了多集群治理、Cluster Agent 私网接入、内置 AI / MCP 工作流与可扩展插件生态。

准备好了吗？可以从[桌面版指南](./desktop)或[自托管安装指南](./installation)开始。
