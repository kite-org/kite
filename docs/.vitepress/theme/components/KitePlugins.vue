<script setup>
import {
  IconArrowUpRight,
  IconCertificate,
  IconChartAreaLine,
  IconFolder,
  IconGitBranch,
  IconKey,
  IconRefresh,
  IconRoute,
  IconSailboat,
  IconShieldCheck,
  IconSitemap,
  IconTerminal2,
} from "@tabler/icons-vue";
import { useData } from "vitepress";
import { computed } from "vue";
import SiteFooter from "./SiteFooter.vue";
import SiteHeader from "./SiteHeader.vue";

const pluginIcons = {
  argocd: IconGitBranch,
  flux: IconRefresh,
  "cluster-monitor": IconChartAreaLine,
  "external-secrets": IconKey,
  "resource-map": IconSitemap,
  "aggregated-logs": IconTerminal2,
  "cert-manager": IconCertificate,
  "gateway-plugin": IconRoute,
  istio: IconSailboat,
  "pvc-file-browser": IconFolder,
  "admission-policies": IconShieldCheck,
};

const content = {
  en: {
    pluginDocsHref: "/plugins/introduction",
    skipLabel: "Skip to content",
    hero: {
      eyebrow: "Plugin Ecosystem",
      firstLine: "Tailor Kite to",
      secondLine: "your Kubernetes stack.",
      description:
        "Install frontend plugins from the built-in catalog or npm to add custom resource pages, topology views, multi-pod log streams, and operational workflows—all governed by your existing Kubernetes RBAC.",
      primaryAction: "Plugin documentation",
      secondaryAction: "Browse on GitHub",
    },
    listLabel: "Official plugins",
    sourceLabel: "View source",
    plugins: [
      {
        id: "argocd",
        eyebrow: "GitOps",
        name: "Argo CD",
        description:
          "Track and operate Argo CD Applications, ApplicationSets, and Projects directly over Kubernetes RBAC—with sync, refresh, history, managed resource links, and inline workload tabs.",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/argocd",
      },
      {
        id: "flux",
        eyebrow: "GitOps",
        name: "Flux CD",
        description:
          "Monitor and manage Flux Kustomizations, HelmReleases, and Git/OCI/Helm sources from a single dashboard with reconcile, suspend, and resume controls.",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/flux",
      },
      {
        id: "cluster-monitor",
        eyebrow: "Observability",
        name: "Cluster Monitor",
        description:
          "Deep Prometheus visibility across cluster capacity, sortable node metrics, Top 10 container diagnostics (OOMKilled, CPU throttling), and control plane health (API Server, etcd, CoreDNS).",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/cluster-monitor",
      },
      {
        id: "external-secrets",
        eyebrow: "Secrets & Security",
        name: "External Secrets",
        description:
          "Inspect ExternalSecrets, SecretStores, ClusterSecretStores, and PushSecrets with failure filters and one-click force sync—without ever exposing secret values.",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/external-secrets",
      },
      {
        id: "resource-map",
        eyebrow: "Topology & Health",
        name: "Resource Map",
        description:
          "Explore Kubernetes resource relationships and live health grouped by namespace or node, connecting controllers, Pods, Services, Ingresses, and storage in an interactive graph.",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/resource-map",
      },
      {
        id: "aggregated-logs",
        eyebrow: "Observability",
        name: "Aggregated Logs",
        description:
          "Follow, filter, search, and export merged log streams across multiple Pods, Deployments, StatefulSets, DaemonSets, and Jobs in real time without external collectors.",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/aggregated-logs",
      },
      {
        id: "cert-manager",
        eyebrow: "Certificates & TLS",
        name: "cert-manager",
        description:
          "Manage Certificates, Issuers, ClusterIssuers, CertificateRequests, and ACME Orders and Challenges with dedicated status views, renewal details, and linked Secrets.",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/cert-manager",
      },
      {
        id: "gateway-plugin",
        eyebrow: "Networking",
        name: "Gateway API",
        description:
          "Inspect and manage Kubernetes Gateways and HTTPRoutes with listener statuses, hostname and path matching rules, backend Service weights, and YAML editing.",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/gateway-plugin",
      },
      {
        id: "istio",
        eyebrow: "Service Mesh · Beta",
        name: "Istio",
        description:
          "Manage your Istio service mesh with control plane health, namespace injection toggles, config diagnostics, canary weight rollouts, traffic topology, CRD editors, and on-demand Envoy proxy inspection.",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/istio",
      },
      {
        id: "pvc-file-browser",
        eyebrow: "Storage",
        name: "PVC File Browser",
        description:
          "Browse, preview, upload, and download PersistentVolumeClaim files directly from PVC detail pages using existing container mounts or an on-demand helper Pod.",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/pvc-file-browser",
      },
      {
        id: "admission-policies",
        eyebrow: "Security & Governance",
        name: "Admission Policies",
        description:
          "Inspect Validating and Mutating WebhookConfigurations alongside AdmissionPolicies and Bindings in a unified, filterable security table.",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/admission-policies",
      },
    ],
    build: {
      eyebrow: "Plugin SDK",
      title: "Build plugins for your internal platform.",
      description:
        "Create React plugins with @kite-dev/plugin-sdk to extend sidebar navigation, resource tables, detail tabs, and CRD views—without forking or rebuilding Kite.",
      links: [
        { label: "Introduction & installation", href: "/plugins/introduction" },
        { label: "Quick start guide", href: "/plugins/quick-start" },
        { label: "Publishing & catalog", href: "/plugins/publishing" },
      ],
    },
  },
  zh: {
    pluginDocsHref: "/zh/plugins/introduction",
    skipLabel: "跳至主要内容",
    hero: {
      eyebrow: "插件生态",
      firstLine: "按你的技术栈，",
      secondLine: "扩展工作空间。",
      description:
        "从内置插件目录或 npm 一键安装前端插件，为自定义资源、拓扑视图、多 Pod 日志聚合与日常运维补充专属界面，并完整遵循现有的 Kubernetes RBAC 权限。",
      primaryAction: "查看插件文档",
      secondaryAction: "浏览插件仓库",
    },
    listLabel: "官方插件列表",
    sourceLabel: "查看源码",
    plugins: [
      {
        id: "argocd",
        eyebrow: "GitOps",
        name: "Argo CD",
        description:
          "无需单独配置 Argo CD 账号或 Token，直接基于 Kubernetes RBAC 查看并操作 Applications、ApplicationSets 与 Projects，支持 Sync/Refresh、同步历史及工作负载内嵌标签页。",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/argocd",
      },
      {
        id: "flux",
        eyebrow: "GitOps",
        name: "Flux CD",
        description:
          "在一个仪表盘中统一监控和管理 Flux Kustomizations、HelmReleases 及 Git/OCI/Helm 源，支持 Reconcile、挂起与恢复等日常操作。",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/flux",
      },
      {
        id: "cluster-monitor",
        eyebrow: "深度监控",
        name: "Cluster Monitor",
        description:
          "基于 Prometheus 提供集群、节点、Top 10 容器诊断（OOMKilled、CPU 限流、接近上限）以及 API Server / etcd / CoreDNS 等控制面组件的深度可观测视图。",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/cluster-monitor",
      },
      {
        id: "external-secrets",
        eyebrow: "密钥与安全",
        name: "External Secrets",
        description:
          "集中查看 ExternalSecrets、SecretStores 与 PushSecrets 的同步状态与异常原因，支持一键 Force Sync 并在 Secret 详情页内嵌关联状态，全程不读取明文密钥值。",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/external-secrets",
      },
      {
        id: "resource-map",
        eyebrow: "拓扑与健康状态",
        name: "Resource Map",
        description:
          "按命名空间或节点可视化 Kubernetes 资源依赖关系与实时健康状态，在交互式拓扑图中串联控制器、Pod、Service、Ingress 与存储资源。",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/resource-map",
      },
      {
        id: "aggregated-logs",
        eyebrow: "日志与可观测性",
        name: "Aggregated Logs",
        description:
          "无需部署额外采集组件，即可跨多个 Pod、Deployment、StatefulSet、DaemonSet 与 Job 实时合并追踪、正则搜索并导出容器日志流。",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/aggregated-logs",
      },
      {
        id: "cert-manager",
        eyebrow: "证书与 TLS",
        name: "cert-manager",
        description:
          "集中管理 Certificate、Issuer、ClusterIssuer 及 ACME 签发流程资源，直观查看证书就绪状态、有效期、续期计划与关联 Secret。",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/cert-manager",
      },
      {
        id: "gateway-plugin",
        eyebrow: "网络与流量",
        name: "Gateway API",
        description:
          "管理 Kubernetes Gateway 与 HTTPRoute 资源，清晰检查监听器状态、域名与路径匹配规则、后端 Service 权重并直接编辑 YAML。",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/gateway-plugin",
      },
      {
        id: "istio",
        eyebrow: "服务网格 · Beta",
        name: "Istio",
        description:
          "在 Kite 中完成 Istio 服务网格日常运维：控制面概览与命名空间注入管理、内置配置诊断、灰度流量权重控制、双模式流量拓扑、CRD 可视化编辑及按需 Envoy 代理检查。",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/istio",
      },
      {
        id: "pvc-file-browser",
        eyebrow: "存储运维",
        name: "PVC File Browser",
        description:
          "在 PVC 详情页直接扩展文件浏览标签页，通过已有挂载容器或按需创建的临时辅助 Pod 浏览目录、预览、上传和下载卷内文件。",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/pvc-file-browser",
      },
      {
        id: "admission-policies",
        eyebrow: "安全与准入治理",
        name: "Admission Policies",
        description:
          "将集群中的 Validating/Mutating Webhook 以及 AdmissionPolicy 与 Binding 汇聚到同一张可搜索筛选的表格中，统一检视准入控制策略。",
        repoHref:
          "https://github.com/kite-org/kite-plugins/tree/main/plugins/admission-policies",
      },
    ],
    build: {
      eyebrow: "Plugin SDK",
      title: "为你的内部平台构建专属插件。",
      description:
        "使用 @kite-dev/plugin-sdk 编写 React 前端插件，无需复刻或重新编译 Kite，即可扩展侧边栏菜单、资源列表列、详情页标签页和自定义 CRD 界面。",
      links: [
        { label: "插件简介与安装指南", href: "/zh/plugins/introduction" },
        { label: "快速开始开发", href: "/zh/plugins/quick-start" },
        { label: "发布到 npm 与插件目录", href: "/zh/plugins/publishing" },
      ],
    },
  },
};

const { lang } = useData();
const isZh = computed(() => lang.value.startsWith("zh"));
const copy = computed(() => (isZh.value ? content.zh : content.en));
const plugins = computed(() =>
  copy.value.plugins.map((plugin) => ({
    ...plugin,
    icon: pluginIcons[plugin.id],
  })),
);
</script>

<template>
  <div id="top" class="kite-home" :class="{ 'kite-home--zh': isZh }">
    <a class="skip-link" href="#main-content">{{ copy.skipLabel }}</a>

    <SiteHeader active="plugins" />

    <main id="main-content">
      <section
        class="site-shell plugins-hero"
        aria-labelledby="plugins-hero-heading"
      >
        <span class="eyebrow">{{ copy.hero.eyebrow }}</span>
        <h1 id="plugins-hero-heading">
          {{ copy.hero.firstLine }}
          <span>{{ copy.hero.secondLine }}</span>
        </h1>
        <p>{{ copy.hero.description }}</p>
        <div class="hero__actions">
          <a class="button button--primary" :href="copy.pluginDocsHref">
            {{ copy.hero.primaryAction }}
          </a>
          <a
            class="button button--secondary"
            href="https://github.com/kite-org/kite-plugins"
            target="_blank"
            rel="noreferrer"
          >
            {{ copy.hero.secondaryAction }}
          </a>
        </div>
      </section>

      <section class="site-shell plugin-grid" :aria-label="copy.listLabel">
        <article
          v-for="plugin in plugins"
          :key="plugin.id"
          class="plugin-card"
          :aria-labelledby="`plugin-${plugin.id}-heading`"
        >
          <div class="plugin-card__header">
            <component
              :is="plugin.icon"
              class="plugin-card__icon"
              aria-hidden="true"
              :size="22"
              :stroke-width="1.6"
            />
            <span class="eyebrow plugin-card__eyebrow">{{ plugin.eyebrow }}</span>
          </div>

          <h2 :id="`plugin-${plugin.id}-heading`">{{ plugin.name }}</h2>
          <p>{{ plugin.description }}</p>
          <a
            class="arrow-link plugin-card__link"
            :href="plugin.repoHref"
            target="_blank"
            rel="noreferrer"
          >
            {{ copy.sourceLabel }}
            <IconArrowUpRight
              aria-hidden="true"
              :size="15"
              :stroke-width="1.7"
            />
          </a>
        </article>
      </section>

      <section
        class="site-shell plugins-build"
        aria-labelledby="plugins-build-heading"
      >
        <div class="plugins-build__copy">
          <span class="eyebrow">{{ copy.build.eyebrow }}</span>
          <h2 id="plugins-build-heading">{{ copy.build.title }}</h2>
          <p>{{ copy.build.description }}</p>
        </div>

        <div class="plugins-build__links">
          <a
            v-for="item in copy.build.links"
            :key="item.href"
            class="plugins-build__link"
            :href="item.href"
          >
            <span>{{ item.label }}</span>
            <IconArrowUpRight
              aria-hidden="true"
              :size="16"
              :stroke-width="1.6"
            />
          </a>
        </div>
      </section>
    </main>

    <SiteFooter active="plugins" />
  </div>
</template>

<style src="./kite-home.css"></style>
