<script setup>
import {
  IconArrowUpRight,
  IconBrandApple,
  IconBrandUbuntu,
  IconBrandWindows,
  IconCheck,
  IconCopy,
  IconDownload,
  IconPlayerPlay,
  IconRotateClockwise,
} from "@tabler/icons-vue";
import { useData } from "vitepress";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import aiWorkspaceDark from "../../../screenshots/ai-workspace-dark.webp";
import aiWorkspaceLight from "../../../screenshots/ai-workspace-light.webp";
import SiteFooter from "./SiteFooter.vue";
import SiteHeader from "./SiteHeader.vue";

const desktopDownloads = {
  mac: "https://github.com/kite-org/kite/releases/latest/download/kite-darwin-arm64.dmg",
  windows:
    "https://github.com/kite-org/kite/releases/latest/download/kite-windows-amd64.exe",
  windowsZip:
    "https://github.com/kite-org/kite/releases/latest/download/kite-windows-amd64.zip",
  linuxDeb:
    "https://github.com/kite-org/kite/releases/latest/download/kite-linux-amd64.deb",
  linuxScript:
    "https://github.com/kite-org/kite/releases/latest/download/kite-linux-install.sh",
};

const installCommands = {
  brew: "brew install --cask kite-org/tap/kite",
  helm: "helm install kite oci://ghcr.io/kite-org/charts/kite -n kite-system --create-namespace",
  docker:
    "docker run -d --name kite -p 8080:8080 -v $(pwd)/data:/data -e DB_DSN=/data/db.sqlite ghcr.io/kite-org/kite:latest",
};

const mcpSnippets = {
  claude: `claude mcp add --transport http kite https://your-kite-host/mcp \\
  --header "Authorization: Bearer kite1-your-api-key"`,
  json: `{
  "mcpServers": {
    "kite": {
      "type": "http",
      "url": "https://your-kite-host/mcp",
      "headers": {
        "Authorization": "Bearer kite1-your-api-key"
      }
    }
  }
}`,
};

const content = {
  en: {
    skipLabel: "Skip to content",
    copiedLabel: "Copied",
    copyLabel: "Copy",
    hero: {
      firstLine: "All your clusters.",
      secondLine: "One workspace.",
      description:
        "A lightweight, open-source Kubernetes workspace for multi-cluster operations, observability, RBAC, and AI troubleshooting.",
      secondaryAction: "Self-host",
      secondaryHref: "/guide/installation",
      liveDemoLabel: "Try live demo",
      liveDemoHref: "https://demo.kitehq.dev/ai?threadId=thr_demo_oom_diagnosis&diff=1",
      otherPlatforms: "All platforms",
      imageAlt:
        "Kite AI Workspace diagnosing an OOMKilled deployment with memory trend chart and YAML diff approval",
      interactivePrompt: "Click to interact with live demo",
      loadingDemo: "Starting live workspace…",
      liveBadge: "Live",
      resetDemo: "Reset",
      openFullDemo: "Full screen",
      scenes: [
        { id: "ai", label: "AI Workspace", path: "/ai?threadId=thr_demo_oom_diagnosis", openDiff: true },
        { id: "overview", label: "Overview", path: "/" },
        { id: "pods", label: "Pods & Logs", path: "/pods/payments/payments-api-7b9d4c6f8-k2m7n?tab=logs" },
        { id: "helm", label: "Helm", path: "/helmrelease/payments/payments-core" },
      ],
      installTabs: [
        { id: "brew", label: "Homebrew" },
        { id: "helm", label: "Helm" },
        { id: "docker", label: "Docker" },
      ],
    },
    downloadLabels: {
      default: "Download Desktop",
      mac: "Download for macOS",
      windows: "Download for Windows",
      linux: "Download for Linux",
    },
    pillars: [
      {
        title: "Observe",
        description:
          "Per-cluster Prometheus charts, real-time Pod logs, events, and related resources in one view.",
        link: "Monitoring & logs",
        href: "/guide/monitoring",
      },
      {
        title: "Operate",
        description:
          "Workloads, CRDs, live YAML, Pod/Node/kubectl Web Terminals, ⌘K global search, and built-in Kube Proxy.",
        link: "Web terminal & proxy",
        href: "/guide/web-terminal",
      },
      {
        title: "Helm & App Catalog",
        description:
          "Browse chart repositories and Artifact Hub, install, upgrade, or roll back releases alongside linked workloads.",
        link: "Helm management",
        href: "/guide/helm-management",
      },
      {
        title: "Cluster Agent",
        description:
          "Connect private, edge, or NAT-behind clusters over an outbound tunnel without exposing your Kubernetes API server.",
        link: "Cluster agent",
        href: "/guide/kite-cluster-agent",
      },
      {
        title: "Govern & Audit",
        description:
          "OAuth, LDAP, MFA, and Passkeys paired with per-cluster RBAC, Kubernetes impersonation, and diffable audit logs.",
        link: "RBAC & impersonation",
        href: "/config/rbac-config",
      },
      {
        title: "Lightweight by Design",
        description:
          "Single Go binary with embedded UI, GitOps-friendly config file, and SQLite, PostgreSQL, or MySQL storage.",
        link: "Configuration",
        href: "/config/config-file",
      },
    ],
    ai: {
      eyebrow: "AI & MCP",
      title: "AI inside Kite, and in your coding agent.",
      description:
        "Inspect workloads, logs, and Prometheus metrics with the built-in assistant—write actions always pause for confirmation. Or connect Claude Code, Cursor, and VS Code to Kite's /mcp endpoint with RBAC-scoped API keys and audit logging.",
      assistantLink: "AI assistant",
      assistantHref: "/guide/ai-assistant",
      mcpLink: "MCP server",
      mcpHref: "/guide/mcp-server",
      tabs: [
        { id: "claude", label: "Claude Code" },
        { id: "json", label: "Cursor / VS Code" },
      ],
    },
    deployment: {
      eyebrow: "Get started",
      desktop: {
        title: "Kite Desktop (Beta)",
        description:
          "Open your local kubeconfig and get to work. No server deployment or account required—syncs config changes, detaches log/terminal windows, and manages local port-forwards from the tray.",
        platforms: [
          {
            id: "mac",
            icon: IconBrandApple,
            name: "macOS",
            meta: "Apple Silicon · macOS 13+ · DMG / Homebrew",
            primaryLabel: "DMG",
            primaryHref: desktopDownloads.mac,
          },
          {
            id: "windows",
            icon: IconBrandWindows,
            name: "Windows",
            meta: "x64 · Installer or portable ZIP",
            primaryLabel: "EXE",
            primaryHref: desktopDownloads.windows,
            secondaryLabel: "ZIP",
            secondaryHref: desktopDownloads.windowsZip,
          },
          {
            id: "linux",
            icon: IconBrandUbuntu,
            name: "Linux",
            meta: "x64 · .deb, install script, or AUR",
            primaryLabel: ".deb",
            primaryHref: desktopDownloads.linuxDeb,
            secondaryLabel: "Script",
            secondaryHref: desktopDownloads.linuxScript,
          },
        ],
        guideLabel: "Desktop guide",
        guideHref: "/guide/desktop",
      },
      selfHost: {
        title: "Self-hosted",
        description:
          "Deploy a single Go binary with Helm or Docker for shared team access. Runs on SQLite out of the box, or PostgreSQL and MySQL in production.",
        guideLabel: "Installation guide",
        guideHref: "/guide/installation",
        secondaryLabel: "Chart values",
        secondaryHref: "/config/chart-values",
      },
    },
    plugins: {
      eyebrow: "Plugins",
      title: "Extend Kite for your stack.",
      description:
        "Install frontend plugins from the built-in catalog or npm, or write your own with @kite-dev/plugin-sdk.",
      browseLabel: "Browse all 11 plugins",
      browseHref: "/plugins/",
      sdkLabel: "Plugin SDK",
      sdkHref: "/plugins/quick-start",
      items: [
        { name: "Argo CD", desc: "Sync, refresh & inspect GitOps apps" },
        { name: "Flux CD", desc: "Kustomizations, Helm releases & sources" },
        { name: "Cluster Monitor", desc: "Deep Prometheus, nodes & control plane" },
        { name: "External Secrets", desc: "ESO sync status, stores & force sync" },
        { name: "Resource Map", desc: "Namespace & node topology" },
        { name: "Aggregated Logs", desc: "Multi-pod merged log stream" },
        { name: "Istio", desc: "Mesh traffic, canary & Envoy" },
        { name: "Gateway API", desc: "Gateways, HTTPRoutes & policies" },
      ],
    },
  },
  zh: {
    skipLabel: "跳至主要内容",
    copiedLabel: "已复制",
    copyLabel: "复制",
    hero: {
      firstLine: "所有集群，",
      secondLine: "一个工作空间。",
      description:
        "轻量、开源的 Kubernetes 工作空间。管理多集群、查看监控与日志、配置 RBAC 审计，以及内置 AI 辅助排障。",
      secondaryAction: "自行部署",
      secondaryHref: "/zh/guide/installation",
      liveDemoLabel: "在线体验 Demo",
      liveDemoHref: "https://demo.kitehq.dev/ai?threadId=thr_demo_oom_diagnosis&diff=1&lang=zh",
      otherPlatforms: "全部平台",
      imageAlt:
        "Kite AI Workspace 诊断 OOMKilled 异常，展示内存趋势图与 YAML 变更确认卡片",
      interactivePrompt: "点击直接体验可交互 Demo",
      loadingDemo: "正在加载交互环境…",
      liveBadge: "可交互",
      resetDemo: "重置",
      openFullDemo: "全屏打开",
      scenes: [
        { id: "ai", label: "AI Workspace", path: "/ai?threadId=thr_demo_oom_diagnosis", openDiff: true },
        { id: "overview", label: "集群概览", path: "/" },
        { id: "pods", label: "Pods 与日志", path: "/pods/payments/payments-api-7b9d4c6f8-k2m7n?tab=logs" },
        { id: "helm", label: "Helm 管理", path: "/helmrelease/payments/payments-core" },
      ],
      installTabs: [
        { id: "brew", label: "Homebrew" },
        { id: "helm", label: "Helm" },
        { id: "docker", label: "Docker" },
      ],
    },
    downloadLabels: {
      default: "下载桌面版",
      mac: "下载 macOS 版",
      windows: "下载 Windows 版",
      linux: "下载 Linux 版",
    },
    pillars: [
      {
        title: "可观测",
        description:
          "按集群接入 Prometheus 指标，实时查看与过滤 Pod 日志，在同一上下文中检视事件与关联资源。",
        link: "监控与日志",
        href: "/zh/guide/monitoring",
      },
      {
        title: "日常运维",
        description:
          "管理工作负载与 CRD，支持在线编辑 YAML、Pod/Node/kubectl Web 终端、⌘K 全局搜索和内置 Kube Proxy。",
        link: "Web 终端与代理",
        href: "/zh/guide/web-terminal",
      },
      {
        title: "Helm 与应用目录",
        description:
          "浏览 Chart 仓库与 Artifact Hub，一站式安装、升级与回滚 Release，并直接跳转关联工作负载。",
        link: "Helm 管理",
        href: "/zh/guide/helm-management",
      },
      {
        title: "Cluster Agent",
        description:
          "通过轻量出向隧道接入私网、边缘或 NAT 后的集群，无需将 Kubernetes API Server 暴露到公网。",
        link: "Cluster Agent",
        href: "/zh/guide/kite-cluster-agent",
      },
      {
        title: "治理与审计",
        description:
          "支持 OAuth、LDAP、MFA 与 Passkey，配合多集群 RBAC、Kubernetes 身份模拟与可比对 YAML Diff 审计日志。",
        link: "RBAC 与身份模拟",
        href: "/zh/config/rbac-config",
      },
      {
        title: "轻量单二进制",
        description:
          "Go 后端内嵌前端，声明式配置文件 GitOps 友好，默认内置 SQLite，生产环境支持 PostgreSQL 与 MySQL。",
        link: "配置文件参考",
        href: "/zh/config/config-file",
      },
    ],
    ai: {
      eyebrow: "AI & MCP",
      title: "内置 AI 助手，也可直接接入你的编程 Agent。",
      description:
        "在界面内直接排查资源、日志和 Prometheus 指标，所有写操作执行前均需确认。也可以通过内置 /mcp 端点接入 Claude Code、Cursor 和 VS Code，按 API Key 绑定的 RBAC 权限执行并完整留痕。",
      assistantLink: "AI 助手",
      assistantHref: "/zh/guide/ai-assistant",
      mcpLink: "MCP Server",
      mcpHref: "/zh/guide/mcp-server",
      tabs: [
        { id: "claude", label: "Claude Code" },
        { id: "json", label: "Cursor / VS Code" },
      ],
    },
    deployment: {
      eyebrow: "开始使用",
      desktop: {
        title: "Kite 桌面版 (Beta)",
        description:
          "打开本地 kubeconfig 即可开始，无需部署服务端或注册账号。自动同步配置变更，支持独立窗口查看日志与终端，并在托盘管理本地端口转发。",
        platforms: [
          {
            id: "mac",
            icon: IconBrandApple,
            name: "macOS",
            meta: "Apple Silicon · macOS 13+ · DMG / Homebrew",
            primaryLabel: "DMG",
            primaryHref: desktopDownloads.mac,
          },
          {
            id: "windows",
            icon: IconBrandWindows,
            name: "Windows",
            meta: "x64 · 安装程序或便携 ZIP",
            primaryLabel: "EXE",
            primaryHref: desktopDownloads.windows,
            secondaryLabel: "ZIP",
            secondaryHref: desktopDownloads.windowsZip,
          },
          {
            id: "linux",
            icon: IconBrandUbuntu,
            name: "Linux",
            meta: "x64 · .deb、安装脚本或 AUR",
            primaryLabel: ".deb",
            primaryHref: desktopDownloads.linuxDeb,
            secondaryLabel: "脚本",
            secondaryHref: desktopDownloads.linuxScript,
          },
        ],
        guideLabel: "桌面版指南",
        guideHref: "/zh/guide/desktop",
      },
      selfHost: {
        title: "自行部署",
        description:
          "单一 Go 二进制文件，通过 Helm 或 Docker 即可部署为团队共享控制台。默认内置 SQLite，生产环境支持 PostgreSQL 与 MySQL。",
        guideLabel: "安装指南",
        guideHref: "/zh/guide/installation",
        secondaryLabel: "Chart Values",
        secondaryHref: "/zh/config/chart-values",
      },
    },
    plugins: {
      eyebrow: "插件",
      title: "按你的技术栈按需扩展。",
      description:
        "从内置目录或 npm 安装官方插件，或使用 @kite-dev/plugin-sdk 编写自己的前端扩展。",
      browseLabel: "查看全部 11 个插件",
      browseHref: "/zh/plugins/",
      sdkLabel: "插件 SDK",
      sdkHref: "/zh/plugins/quick-start",
      items: [
        { name: "Argo CD", desc: "GitOps 应用同步、刷新与历史追踪" },
        { name: "Flux CD", desc: "Kustomization、HelmRelease 与源管理" },
        { name: "Cluster Monitor", desc: "节点、Top 10 容器与控制面深度监控" },
        { name: "External Secrets", desc: "ESO 同步状态、Store 与强制刷新" },
        { name: "Resource Map", desc: "命名空间与节点资源拓扑" },
        { name: "Aggregated Logs", desc: "多 Pod 合并日志流" },
        { name: "Istio", desc: "服务网格流量、灰度与 Envoy" },
        { name: "Gateway API", desc: "Gateway 与 HTTPRoute 管理" },
      ],
    },
  },
};

const { lang, isDark } = useData();
const isZh = computed(() => lang.value.startsWith("zh"));
const copy = computed(() => (isZh.value ? content.zh : content.en));

const DEMO_ORIGIN = "https://demo.kitehq.dev";
const DEMO_LOGICAL_WIDTH = 1540;

const platform = ref("");
const activeInstallTab = ref("brew");
const activeMcpTab = ref("claude");
const copiedKey = ref("");
let copyTimer = null;

// Interactive embedded demo state
const demoActive = ref(false);
const demoLoaded = ref(false);
const activeSceneId = ref("ai");
const iframeSrc = ref("");
const iframeRef = ref(null);
const stageRef = ref(null);
const stageSize = ref({ width: 1240, height: 700 });
let stageObserver = null;

const iframeStyle = computed(() => {
  const w = Math.max(stageSize.value.width, 320);
  const h = Math.max(stageSize.value.height, 400);
  const scale = Math.min(1, w / DEMO_LOGICAL_WIDTH);
  return {
    width: `${DEMO_LOGICAL_WIDTH}px`,
    height: `${Math.round(h / scale)}px`,
    transform: `scale(${scale})`,
  };
});

function buildDemoUrl(scene) {
  const url = new URL(scene.path, DEMO_ORIGIN);
  url.searchParams.set("theme", isDark.value ? "dark" : "light");
  url.searchParams.set("lang", isZh.value ? "zh" : "en");
  if (scene.openDiff) {
    url.searchParams.set("diff", "1");
  }
  return url.toString();
}

const currentFullDemoHref = computed(() => {
  const scene =
    copy.value.hero.scenes.find((s) => s.id === activeSceneId.value) ||
    copy.value.hero.scenes[0];
  return buildDemoUrl(scene);
});

function activateDemo(sceneId = "ai") {
  const scene =
    copy.value.hero.scenes.find((s) => s.id === sceneId) ||
    copy.value.hero.scenes[0];

  // On narrow viewports, open the full interactive demo in a new tab instead of cramming 4 panes.
  if (typeof window !== "undefined" && window.innerWidth <= 900) {
    window.open(buildDemoUrl(scene), "_blank", "noopener,noreferrer");
    return;
  }

  activeSceneId.value = scene.id;

  if (demoActive.value && demoLoaded.value && iframeRef.value?.contentWindow) {
    iframeRef.value.contentWindow.postMessage(
      {
        type: "kite-demo-navigate",
        path: scene.path,
        openDiff: Boolean(scene.openDiff),
      },
      DEMO_ORIGIN,
    );
    return;
  }

  demoLoaded.value = false;
  iframeSrc.value = buildDemoUrl(scene);
  demoActive.value = true;
}

function resetDemo() {
  demoActive.value = false;
  demoLoaded.value = false;
  iframeSrc.value = "";
  activeSceneId.value = "ai";
}

function onIframeLoad() {
  window.setTimeout(() => {
    demoLoaded.value = true;
  }, 420);
}

watch(isDark, (dark) => {
  if (demoActive.value && demoLoaded.value && iframeRef.value?.contentWindow) {
    iframeRef.value.contentWindow.postMessage(
      { type: "kite-demo-theme", theme: dark ? "dark" : "light" },
      DEMO_ORIGIN,
    );
  }
});

const download = computed(() => {
  if (platform.value === "mac") {
    return {
      label: copy.value.downloadLabels.mac,
      icon: IconBrandApple,
      href: desktopDownloads.mac,
    };
  }
  if (platform.value === "windows") {
    return {
      label: copy.value.downloadLabels.windows,
      icon: IconBrandWindows,
      href: desktopDownloads.windows,
    };
  }
  if (platform.value === "linux") {
    return {
      label: copy.value.downloadLabels.linux,
      icon: IconBrandUbuntu,
      href: desktopDownloads.linuxDeb,
    };
  }
  return {
    label: copy.value.downloadLabels.default,
    icon: IconDownload,
    href: "#deployment",
  };
});

const currentInstallCommand = computed(
  () => installCommands[activeInstallTab.value] || installCommands.brew,
);

const currentMcpSnippet = computed(
  () => mcpSnippets[activeMcpTab.value] || mcpSnippets.claude,
);

async function copyText(key, text) {
  try {
    await navigator.clipboard.writeText(text);
    copiedKey.value = key;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = "";
    }, 1800);
  } catch {}
}

onMounted(() => {
  const ua = navigator.userAgent;
  if (/Windows NT/.test(ua)) {
    platform.value = "windows";
  } else if (/Macintosh/.test(ua) && navigator.maxTouchPoints <= 1) {
    platform.value = "mac";
  } else if (/Linux/.test(ua) && !/Android/.test(ua)) {
    platform.value = "linux";
  }

  if (stageRef.value && typeof ResizeObserver !== "undefined") {
    const updateSize = () => {
      if (!stageRef.value) return;
      const rect = stageRef.value.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        stageSize.value = { width: rect.width, height: rect.height };
      }
    };
    updateSize();
    stageObserver = new ResizeObserver(updateSize);
    stageObserver.observe(stageRef.value);
  }
});

onUnmounted(() => {
  stageObserver?.disconnect();
  stageObserver = null;
});
</script>

<template>
  <div id="top" class="kite-home" :class="{ 'kite-home--zh': isZh }">
    <a class="skip-link" href="#main-content">{{ copy.skipLabel }}</a>

    <SiteHeader active="home" />

    <main id="main-content">
      <!-- HERO: Centered editorial header + full-width 4-pane AI workspace -->
      <section class="site-shell hero" aria-labelledby="hero-heading">
        <div class="hero__copy">
          <h1 id="hero-heading">
            {{ copy.hero.firstLine }}
            <span>{{ copy.hero.secondLine }}</span>
          </h1>

          <p class="hero__lead">{{ copy.hero.description }}</p>

          <div class="hero__actions">
            <a class="button button--primary" :href="download.href">
              <component
                :is="download.icon"
                aria-hidden="true"
                :size="19"
                :stroke-width="1.6"
              />
              <span>{{ download.label }}</span>
            </a>
            <a class="button button--secondary" :href="copy.hero.secondaryHref">
              {{ copy.hero.secondaryAction }}
            </a>
            <a
              class="button button--ghost"
              :href="copy.hero.liveDemoHref"
              target="_blank"
              rel="noreferrer"
            >
              <span>{{ copy.hero.liveDemoLabel }}</span>
              <IconArrowUpRight aria-hidden="true" :size="16" :stroke-width="1.6" />
            </a>
          </div>

          <div class="hero__install">
            <div class="cmd-inline">
              <div class="cmd-inline__tabs" role="tablist">
                <button
                  v-for="tab in copy.hero.installTabs"
                  :key="tab.id"
                  type="button"
                  role="tab"
                  class="cmd-inline__tab"
                  :class="{ 'is-active': activeInstallTab === tab.id }"
                  :aria-selected="activeInstallTab === tab.id"
                  @click="activeInstallTab = tab.id"
                >
                  {{ tab.label }}
                </button>
              </div>
              <div class="cmd-inline__code">
                <code>{{ currentInstallCommand }}</code>
                <button
                  type="button"
                  class="copy-btn"
                  :aria-label="
                    copiedKey === 'hero-cmd' ? copy.copiedLabel : copy.copyLabel
                  "
                  @click="copyText('hero-cmd', currentInstallCommand)"
                >
                  <IconCheck
                    v-if="copiedKey === 'hero-cmd'"
                    aria-hidden="true"
                    :size="14"
                    :stroke-width="1.8"
                  />
                  <IconCopy
                    v-else
                    aria-hidden="true"
                    :size="14"
                    :stroke-width="1.6"
                  />
                </button>
              </div>
            </div>
            <a class="hero__platforms-link" href="#deployment">
              {{ copy.hero.otherPlatforms }}
            </a>
          </div>
        </div>

        <div class="hero__showcase">
          <div class="stage-bar">
            <div class="stage-bar__scenes" role="tablist">
              <button
                v-for="scene in copy.hero.scenes"
                :key="scene.id"
                type="button"
                role="tab"
                class="stage-bar__tab"
                :class="{
                  'is-active': activeSceneId === scene.id,
                  'is-live': demoActive && activeSceneId === scene.id,
                }"
                :aria-selected="activeSceneId === scene.id"
                @click="activateDemo(scene.id)"
              >
                {{ scene.label }}
              </button>
            </div>

            <div class="stage-bar__actions">
              <span v-if="demoActive" class="stage-bar__live">
                <span class="stage-bar__dot" aria-hidden="true" />
                {{ copy.hero.liveBadge }}
              </span>
              <button
                v-if="demoActive"
                type="button"
                class="stage-bar__btn"
                @click="resetDemo"
              >
                <IconRotateClockwise aria-hidden="true" :size="13" :stroke-width="1.7" />
                <span>{{ copy.hero.resetDemo }}</span>
              </button>
              <a
                class="stage-bar__btn"
                :href="currentFullDemoHref"
                target="_blank"
                rel="noreferrer"
              >
                <span>{{ copy.hero.openFullDemo }}</span>
                <IconArrowUpRight aria-hidden="true" :size="14" :stroke-width="1.7" />
              </a>
            </div>
          </div>

          <div
            ref="stageRef"
            class="hero__preview"
            :class="{
              'is-active': demoActive,
              'is-loaded': demoLoaded,
            }"
          >
            <!-- Instant 0ms WebP poster (stays visible until iframe finishes painting) -->
            <button
              v-if="!demoLoaded"
              type="button"
              class="hero__poster-trigger"
              :aria-label="copy.hero.interactivePrompt"
              @click="activateDemo(activeSceneId)"
            >
              <img
                class="hero__preview-img hero__preview-img--light"
                :src="aiWorkspaceLight"
                :alt="copy.hero.imageAlt"
                width="3440"
                height="1910"
              />
              <img
                class="hero__preview-img hero__preview-img--dark"
                :src="aiWorkspaceDark"
                :alt="copy.hero.imageAlt"
                width="3440"
                height="1910"
              />
              <span class="hero__play-pill">
                <IconPlayerPlay
                  v-if="!demoActive"
                  aria-hidden="true"
                  :size="15"
                  :stroke-width="1.8"
                />
                <span v-else class="hero__spinner" aria-hidden="true" />
                <span>
                  {{
                    demoActive
                      ? copy.hero.loadingDemo
                      : copy.hero.interactivePrompt
                  }}
                </span>
              </span>
            </button>

            <!-- Live interactive Kite SPA scaled cleanly inside the stage -->
            <iframe
              v-if="demoActive"
              ref="iframeRef"
              class="hero__iframe"
              :src="iframeSrc"
              :style="iframeStyle"
              :title="copy.hero.liveDemoLabel"
              allow="clipboard-write"
              @load="onIframeLoad"
            />
          </div>
        </div>
      </section>

      <!-- CORE PILLARS -->
      <section class="site-shell pillars" aria-label="Core capabilities">
        <article
          v-for="item in copy.pillars"
          :key="item.title"
          class="pillar"
        >
          <h2>{{ item.title }}</h2>
          <p>{{ item.description }}</p>
          <a class="arrow-link" :href="item.href">
            {{ item.link }}
            <IconArrowUpRight aria-hidden="true" :size="15" :stroke-width="1.6" />
          </a>
        </article>
      </section>

      <!-- AI & MCP -->
      <section class="site-shell split-section" aria-labelledby="ai-heading">
        <div class="split-section__copy">
          <span class="eyebrow">{{ copy.ai.eyebrow }}</span>
          <h2 id="ai-heading">{{ copy.ai.title }}</h2>
          <p>{{ copy.ai.description }}</p>
          <div class="link-row">
            <a class="arrow-link" :href="copy.ai.assistantHref">
              {{ copy.ai.assistantLink }}
              <IconArrowUpRight aria-hidden="true" :size="15" :stroke-width="1.6" />
            </a>
            <a class="arrow-link" :href="copy.ai.mcpHref">
              {{ copy.ai.mcpLink }}
              <IconArrowUpRight aria-hidden="true" :size="15" :stroke-width="1.6" />
            </a>
          </div>
        </div>

        <div class="code-box">
          <div class="code-box__head">
            <div class="cmd-bar__tabs" role="tablist">
              <button
                v-for="tab in copy.ai.tabs"
                :key="tab.id"
                type="button"
                role="tab"
                class="cmd-bar__tab"
                :class="{ 'is-active': activeMcpTab === tab.id }"
                :aria-selected="activeMcpTab === tab.id"
                @click="activeMcpTab = tab.id"
              >
                {{ tab.label }}
              </button>
            </div>
            <button
              type="button"
              class="copy-btn"
              :aria-label="
                copiedKey === 'mcp' ? copy.copiedLabel : copy.copyLabel
              "
              @click="copyText('mcp', currentMcpSnippet)"
            >
              <IconCheck
                v-if="copiedKey === 'mcp'"
                aria-hidden="true"
                :size="14"
                :stroke-width="1.8"
              />
              <IconCopy
                v-else
                aria-hidden="true"
                :size="14"
                :stroke-width="1.6"
              />
            </button>
          </div>
          <pre><code>{{ currentMcpSnippet }}</code></pre>
        </div>
      </section>

      <!-- DEPLOYMENT: DESKTOP & SELF-HOSTED -->
      <section
        id="deployment"
        class="site-shell deploy-section"
        aria-labelledby="deploy-heading"
      >
        <span class="eyebrow">{{ copy.deployment.eyebrow }}</span>
        <div class="deploy-grid">
          <div class="deploy-col">
            <h2 id="deploy-heading">{{ copy.deployment.desktop.title }}</h2>
            <p>{{ copy.deployment.desktop.description }}</p>

            <div class="os-list">
              <div
                v-for="os in copy.deployment.desktop.platforms"
                :key="os.id"
                class="os-row"
              >
                <div class="os-row__info">
                  <component
                    :is="os.icon"
                    aria-hidden="true"
                    :size="20"
                    :stroke-width="1.5"
                  />
                  <div>
                    <strong>{{ os.name }}</strong>
                    <span>{{ os.meta }}</span>
                  </div>
                </div>
                <div class="os-row__links">
                  <a class="arrow-link" :href="os.primaryHref">
                    {{ os.primaryLabel }}
                    <IconArrowUpRight
                      aria-hidden="true"
                      :size="14"
                      :stroke-width="1.6"
                    />
                  </a>
                  <a
                    v-if="os.secondaryHref"
                    class="muted-link"
                    :href="os.secondaryHref"
                  >
                    {{ os.secondaryLabel }}
                  </a>
                </div>
              </div>
            </div>

            <a class="arrow-link deploy-col__footer" :href="copy.deployment.desktop.guideHref">
              {{ copy.deployment.desktop.guideLabel }}
              <IconArrowUpRight aria-hidden="true" :size="15" :stroke-width="1.6" />
            </a>
          </div>

          <div class="deploy-col">
            <h2>{{ copy.deployment.selfHost.title }}</h2>
            <p>{{ copy.deployment.selfHost.description }}</p>

            <div class="code-box code-box--compact">
              <div class="code-box__head">
                <span class="code-box__label">Helm</span>
                <button
                  type="button"
                  class="copy-btn"
                  :aria-label="
                    copiedKey === 'helm' ? copy.copiedLabel : copy.copyLabel
                  "
                  @click="copyText('helm', installCommands.helm)"
                >
                  <IconCheck
                    v-if="copiedKey === 'helm'"
                    aria-hidden="true"
                    :size="14"
                    :stroke-width="1.8"
                  />
                  <IconCopy
                    v-else
                    aria-hidden="true"
                    :size="14"
                    :stroke-width="1.6"
                  />
                </button>
              </div>
              <pre><code>{{ installCommands.helm }}</code></pre>
            </div>

            <div class="link-row deploy-col__footer">
              <a class="arrow-link" :href="copy.deployment.selfHost.guideHref">
                {{ copy.deployment.selfHost.guideLabel }}
                <IconArrowUpRight aria-hidden="true" :size="15" :stroke-width="1.6" />
              </a>
              <a class="arrow-link" :href="copy.deployment.selfHost.secondaryHref">
                {{ copy.deployment.selfHost.secondaryLabel }}
                <IconArrowUpRight aria-hidden="true" :size="15" :stroke-width="1.6" />
              </a>
            </div>
          </div>
        </div>
      </section>

      <!-- PLUGINS -->
      <section class="site-shell split-section plugins-band" aria-labelledby="plugins-heading">
        <div class="split-section__copy">
          <span class="eyebrow">{{ copy.plugins.eyebrow }}</span>
          <h2 id="plugins-heading">{{ copy.plugins.title }}</h2>
          <p>{{ copy.plugins.description }}</p>
          <div class="link-row">
            <a class="arrow-link" :href="copy.plugins.browseHref">
              {{ copy.plugins.browseLabel }}
              <IconArrowUpRight aria-hidden="true" :size="15" :stroke-width="1.6" />
            </a>
            <a class="arrow-link" :href="copy.plugins.sdkHref">
              {{ copy.plugins.sdkLabel }}
              <IconArrowUpRight aria-hidden="true" :size="15" :stroke-width="1.6" />
            </a>
          </div>
        </div>

        <div class="plugin-list">
          <a
            v-for="item in copy.plugins.items"
            :key="item.name"
            class="plugin-list__item"
            :href="copy.plugins.browseHref"
          >
            <strong>{{ item.name }}</strong>
            <span>{{ item.desc }}</span>
          </a>
        </div>
      </section>
    </main>

    <SiteFooter active="home" />
  </div>
</template>

<style src="./kite-home.css"></style>
