<script setup>
import { IconArrowUpRight } from "@tabler/icons-vue";
import { useData } from "vitepress";
import { computed } from "vue";

const props = defineProps({
  active: {
    type: String,
    default: "home",
  },
});

const { lang } = useData();
const isZh = computed(() => lang.value.startsWith("zh"));

const footerCopy = computed(() =>
  isZh.value
    ? {
        homeHref: "/zh/",
        tagline:
          "轻量、开源的 Kubernetes 工作空间。支持桌面端与自托管 Web 控制台。",
        license: "Apache-2.0 开源协议",
        copyright: "© 2025-present Kite Contributors",
        altLangHref: props.active === "plugins" ? "/plugins/" : "/",
        altLangLabel: "English",
        columns: [
          {
            title: "产品",
            links: [
              { label: "Kite 桌面版 (Beta)", href: "/zh/guide/desktop" },
              { label: "自行部署", href: "/zh/guide/installation" },
              { label: "插件生态", href: "/zh/plugins/" },
              { label: "AI 助手", href: "/zh/guide/ai-assistant" },
              { label: "内置 MCP Server", href: "/zh/guide/mcp-server" },
            ],
          },
          {
            title: "文档",
            links: [
              { label: "快速开始", href: "/zh/guide/" },
              { label: "RBAC 与权限", href: "/zh/config/rbac-config" },
              { label: "Prometheus 监控", href: "/zh/config/prometheus-setup" },
              { label: "Helm 管理", href: "/zh/guide/helm-management" },
              { label: "API 参考", href: "/zh/api/authentication" },
            ],
          },
          {
            title: "社区",
            links: [
              {
                label: "GitHub",
                href: "https://github.com/kite-org/kite",
                external: true,
              },
              {
                label: "版本发布",
                href: "https://github.com/kite-org/kite/releases",
                external: true,
              },
              {
                label: "Slack 社区",
                href: "https://join.slack.com/t/kite-dashboard/shared_invite/zt-3cl9mccs7-eQZ1_t6IoTPHZkxXED1ceg",
                external: true,
              },
              { label: "常见问题", href: "/zh/faq" },
              {
                label: "赞助支持",
                href: "https://github.com/kite-org/kite#support-this-project",
                external: true,
              },
            ],
          },
        ],
      }
    : {
        homeHref: "/",
        tagline:
          "The lightweight, open-source Kubernetes workspace for desktop and self-hosted teams.",
        license: "Apache-2.0 License",
        copyright: "© 2025-present Kite Contributors",
        altLangHref: props.active === "plugins" ? "/zh/plugins/" : "/zh/",
        altLangLabel: "简体中文",
        columns: [
          {
            title: "Product",
            links: [
              { label: "Kite Desktop (Beta)", href: "/guide/desktop" },
              { label: "Self-Host Kite", href: "/guide/installation" },
              { label: "Plugins", href: "/plugins/" },
              { label: "AI Assistant", href: "/guide/ai-assistant" },
              { label: "MCP Server", href: "/guide/mcp-server" },
            ],
          },
          {
            title: "Documentation",
            links: [
              { label: "Introduction", href: "/guide/" },
              { label: "RBAC & Governance", href: "/config/rbac-config" },
              { label: "Prometheus Setup", href: "/config/prometheus-setup" },
              { label: "Helm Management", href: "/guide/helm-management" },
              { label: "API Reference", href: "/api/authentication" },
            ],
          },
          {
            title: "Community",
            links: [
              {
                label: "GitHub",
                href: "https://github.com/kite-org/kite",
                external: true,
              },
              {
                label: "Releases",
                href: "https://github.com/kite-org/kite/releases",
                external: true,
              },
              {
                label: "Slack Community",
                href: "https://join.slack.com/t/kite-dashboard/shared_invite/zt-3cl9mccs7-eQZ1_t6IoTPHZkxXED1ceg",
                external: true,
              },
              { label: "FAQ", href: "/faq" },
              {
                label: "Sponsor",
                href: "https://github.com/kite-org/kite#support-this-project",
                external: true,
              },
            ],
          },
        ],
      },
);
</script>

<template>
  <footer class="site-footer">
    <div class="site-shell site-footer__grid">
      <div class="site-footer__brand">
        <a class="brand" :href="footerCopy.homeHref">
          <img src="/logo.svg" alt="" width="30" height="30" />
          <span>Kite</span>
        </a>
        <p>{{ footerCopy.tagline }}</p>
      </div>

      <div
        v-for="col in footerCopy.columns"
        :key="col.title"
        class="site-footer__col"
      >
        <h3>{{ col.title }}</h3>
        <ul>
          <li v-for="item in col.links" :key="item.label">
            <a
              :href="item.href"
              :target="item.external ? '_blank' : undefined"
              :rel="item.external ? 'noreferrer' : undefined"
            >
              <span>{{ item.label }}</span>
              <IconArrowUpRight
                v-if="item.external"
                aria-hidden="true"
                :size="13"
                :stroke-width="1.6"
              />
            </a>
          </li>
        </ul>
      </div>
    </div>

    <div class="site-shell site-footer__bottom">
      <span>{{ footerCopy.copyright }} · {{ footerCopy.license }}</span>
      <a class="site-footer__lang" :href="footerCopy.altLangHref">
        {{ footerCopy.altLangLabel }}
      </a>
    </div>
  </footer>
</template>
