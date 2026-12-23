<script setup>
import {
  IconArrowUpRight,
  IconCertificate,
  IconFolder,
  IconRoute,
  IconSailboat,
  IconShieldCheck,
  IconSitemap,
  IconTerminal2,
} from "@tabler/icons-vue";
import { useData } from "vitepress";
import { computed } from "vue";
import GitHubStarCount from "./GitHubStarCount.vue";

const pluginIcons = {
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
    homeHref: "/",
    docsHref: "/guide/",
    pluginsHref: "/plugins/",
    pluginDocsHref: "/plugins/introduction",
    homeLabel: "Kite home",
    navigationLabel: "Primary navigation",
    skipLabel: "Skip to content",
    starLabel: "View Kite stars on GitHub",
    nav: {
      desktop: "Desktop",
      docs: "Docs",
      plugins: "Plugins",
      community: "Community",
      github: "GitHub",
    },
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
    homeHref: "/zh/",
    docsHref: "/zh/guide/",
    pluginsHref: "/zh/plugins/",
    pluginDocsHref: "/zh/plugins/introduction",
    homeLabel: "Kite 首页",
    navigationLabel: "主导航",
    skipLabel: "跳至主要内容",
    starLabel: "在 GitHub 上查看 Kite 星标数",
    nav: {
      desktop: "桌面版",
      docs: "文档",
      plugins: "插件",
      community: "社区",
      github: "GitHub",
    },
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
const copy = computed(() =>
  lang.value.startsWith("zh") ? content.zh : content.en,
);
const plugins = computed(() =>
  copy.value.plugins.map((plugin) => ({
    ...plugin,
    icon: pluginIcons[plugin.id],
  })),
);
</script>

<template>
  <div id="top" class="kite-home">
    <a class="skip-link" href="#main-content">{{ copy.skipLabel }}</a>

    <header class="site-header">
      <div class="site-shell site-header__inner">
        <a class="brand" :href="copy.homeHref" :aria-label="copy.homeLabel">
          <img src="/logo.svg" alt="" width="35" height="35" />
          <span>Kite</span>
        </a>

        <nav class="site-nav" :aria-label="copy.navigationLabel">
          <a :href="`${copy.homeHref}#desktop`">{{ copy.nav.desktop }}</a>
          <a :href="copy.docsHref">{{ copy.nav.docs }}</a>
          <a :href="copy.pluginsHref" aria-current="page">
            {{ copy.nav.plugins }}
          </a>
          <a
            class="nav__optional"
            href="https://join.slack.com/t/kite-dashboard/shared_invite/zt-3cl9mccs7-eQZ1_t6IoTPHZkxXED1ceg"
            target="_blank"
            rel="noreferrer"
          >
            {{ copy.nav.community }}
          </a>
          <a
            class="nav__optional"
            href="https://github.com/kite-org/kite"
            target="_blank"
            rel="noreferrer"
          >
            {{ copy.nav.github }}
          </a>
          <GitHubStarCount :aria-label="copy.starLabel" />
        </nav>
      </div>
    </header>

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
              :size="24"
              :stroke-width="1.5"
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
              :size="16"
              :stroke-width="1.6"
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

    <footer class="site-footer">
      <div class="site-shell site-footer__inner">
        <div>
          <img src="/logo.svg" alt="" width="35" height="35" />
          <strong>Kite</strong>
        </div>
        <a
          class="arrow-link"
          href="https://github.com/kite-org/kite"
          target="_blank"
          rel="noreferrer"
        >
          GitHub
          <IconArrowUpRight aria-hidden="true" :size="16" :stroke-width="1.6" />
        </a>
      </div>
    </footer>
  </div>
</template>

<style scoped src="./kite-home.css"></style>

<style scoped>
.plugins-hero {
  padding: 84px 12px 64px;
}

.plugins-hero .eyebrow {
  margin-bottom: 24px;
}

.plugins-hero h1,
.plugin-card h2,
.plugins-build h2 {
  margin: 0;
  border: 0;
  padding: 0;
  font-family: "Cormorant Garamond", Georgia, serif;
  font-weight: 400;
  text-wrap: balance;
}

.plugins-hero h1 {
  max-width: 780px;
  font-size: clamp(50px, 5vw, 74px);
  line-height: 0.98;
}

.plugins-hero h1 span {
  display: block;
  color: var(--blue);
}

.plugins-hero > p {
  max-width: 680px;
  margin: 32px 0 0;
  color: var(--muted);
  font-size: clamp(15px, 1.3vw, 17px);
  line-height: 1.75;
  text-wrap: pretty;
}

.plugin-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-top: 1px solid var(--line);
  border-left: 1px solid var(--line);
}

.plugin-card {
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 36px 36px 38px;
  border-right: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  background: rgba(250, 249, 246, 0.9);
}

.plugin-card__header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 24px;
}

.plugin-card__icon {
  flex: 0 0 auto;
  color: var(--blue);
}

.plugin-card__eyebrow {
  margin-bottom: 0;
}

.plugin-card h2 {
  font-size: 32px;
  line-height: 1.05;
}

.plugin-card p {
  margin: 16px 0 28px;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.75;
  text-wrap: pretty;
}

.plugin-card__link {
  margin-top: auto;
  align-self: flex-start;
}

.plugins-build {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(300px, 0.72fr);
  align-items: center;
  gap: 72px;
  padding: 88px 12px 96px;
}

.plugins-build .eyebrow {
  margin-bottom: 22px;
}

.plugins-build h2 {
  max-width: 600px;
  font-size: clamp(38px, 3.6vw, 54px);
  line-height: 1.04;
}

.plugins-build__copy p {
  max-width: 580px;
  margin: 24px 0 0;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.75;
  text-wrap: pretty;
}

.plugins-build__links {
  border: 1px solid var(--line);
  background: var(--paper);
}

.plugins-build__link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 22px 26px;
  font-size: 14px;
  font-weight: 500;
}

.plugins-build__link + .plugins-build__link {
  border-top: 1px solid var(--line);
}

.plugins-build__link svg {
  flex: 0 0 auto;
  color: var(--blue);
}

.plugins-build__link:hover {
  color: var(--blue);
  background: rgba(23, 105, 224, 0.04);
}

@media (max-width: 980px) {
  .plugins-hero {
    padding: 64px 0 48px;
  }

  .plugin-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .plugins-build {
    grid-template-columns: 1fr;
    gap: 36px;
    padding: 68px 0 76px;
  }
}

@media (max-width: 720px) {
  .plugins-hero {
    padding: 54px 0 36px;
  }

  .plugins-hero h1 {
    font-size: clamp(40px, 12.5vw, 52px);
  }

  .plugins-hero > p {
    margin-top: 24px;
    font-size: 14px;
  }

  .plugin-grid {
    grid-template-columns: 1fr;
  }

  .plugin-card {
    padding: 28px 24px 30px;
  }

  .plugins-build {
    padding: 56px 0 64px;
  }

  .plugins-build__link {
    padding: 18px 20px;
  }
}
</style>
