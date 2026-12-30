<script setup>
import {
  IconLanguage,
  IconMenu2,
  IconMoon,
  IconSun,
  IconX,
} from "@tabler/icons-vue";
import { useData } from "vitepress";
import { computed, onMounted, onUnmounted, ref } from "vue";
import GitHubStarCount from "./GitHubStarCount.vue";

const props = defineProps({
  active: {
    type: String,
    default: "home",
  },
});

const { lang, isDark } = useData();
const isZh = computed(() => lang.value.startsWith("zh"));
const menuOpen = ref(false);

const navCopy = computed(() =>
  isZh.value
    ? {
        homeHref: "/zh/",
        desktopHref: "/zh/#deployment",
        selfHostHref: "/zh/guide/installation",
        pluginsHref: "/zh/plugins/",
        docsHref: "/zh/guide/",
        altLangHref: props.active === "plugins" ? "/plugins/" : "/",
        altLangLabel: "EN",
        altLangAria: "Switch to English",
        homeLabel: "Kite 首页",
        navLabel: "主导航",
        starLabel: "在 GitHub 上查看 Kite 星标数",
        themeLabel: isDark.value ? "切换到浅色模式" : "切换到深色模式",
        menuLabel: menuOpen.value ? "关闭导航菜单" : "打开导航菜单",
        links: {
          desktop: "桌面版",
          docs: "文档",
          plugins: "插件",
          community: "社区",
          github: "GitHub",
        },
      }
    : {
        homeHref: "/",
        desktopHref: "/#deployment",
        selfHostHref: "/guide/installation",
        pluginsHref: "/plugins/",
        docsHref: "/guide/",
        altLangHref: props.active === "plugins" ? "/zh/plugins/" : "/zh/",
        altLangLabel: "中文",
        altLangAria: "切换为中文",
        homeLabel: "Kite home",
        navLabel: "Primary navigation",
        starLabel: "View Kite stars on GitHub",
        themeLabel: isDark.value ? "Switch to light mode" : "Switch to dark mode",
        menuLabel: menuOpen.value ? "Close navigation menu" : "Open navigation menu",
        links: {
          desktop: "Desktop",
          docs: "Docs",
          plugins: "Plugins",
          community: "Community",
          github: "GitHub",
        },
      },
);

function toggleTheme() {
  const next = !isDark.value;
  isDark.value = next;
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", next);
  }
  try {
    localStorage.setItem("vitepress-theme-appearance", next ? "dark" : "light");
  } catch {}
}

function closeMenu() {
  menuOpen.value = false;
}

function onKeydown(event) {
  if (event.key === "Escape" && menuOpen.value) {
    menuOpen.value = false;
  }
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown);
});

onUnmounted(() => {
  window.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <header class="site-header">
    <div class="site-shell site-header__inner">
      <a class="brand" :href="navCopy.homeHref" :aria-label="navCopy.homeLabel">
        <img src="/logo.svg" alt="" width="32" height="32" />
        <span>Kite</span>
      </a>

      <nav class="site-nav" :aria-label="navCopy.navLabel">
        <a :href="navCopy.desktopHref">{{ navCopy.links.desktop }}</a>
        <a
          :href="navCopy.pluginsHref"
          :aria-current="active === 'plugins' ? 'page' : undefined"
        >
          {{ navCopy.links.plugins }}
        </a>
        <a :href="navCopy.docsHref">{{ navCopy.links.docs }}</a>
        <a
          class="nav__optional"
          href="https://join.slack.com/t/kite-dashboard/shared_invite/zt-3cl9mccs7-eQZ1_t6IoTPHZkxXED1ceg"
          target="_blank"
          rel="noreferrer"
        >
          {{ navCopy.links.community }}
        </a>
      </nav>

      <div class="site-header__utils">
        <a
          class="icon-pill"
          :href="navCopy.altLangHref"
          :aria-label="navCopy.altLangAria"
        >
          <IconLanguage aria-hidden="true" :size="15" :stroke-width="1.6" />
          <span>{{ navCopy.altLangLabel }}</span>
        </a>

        <button
          type="button"
          class="icon-btn"
          :aria-label="navCopy.themeLabel"
          :title="navCopy.themeLabel"
          @click="toggleTheme"
        >
          <IconSun v-if="isDark" aria-hidden="true" :size="16" :stroke-width="1.6" />
          <IconMoon v-else aria-hidden="true" :size="16" :stroke-width="1.6" />
        </button>

        <GitHubStarCount
          class="header-stars"
          :aria-label="navCopy.starLabel"
        />

        <button
          type="button"
          class="icon-btn mobile-menu-toggle"
          :aria-label="navCopy.menuLabel"
          :aria-expanded="menuOpen"
          @click="menuOpen = !menuOpen"
        >
          <IconX v-if="menuOpen" aria-hidden="true" :size="18" :stroke-width="1.7" />
          <IconMenu2 v-else aria-hidden="true" :size="18" :stroke-width="1.7" />
        </button>
      </div>
    </div>

    <div v-if="menuOpen" class="mobile-drawer">
      <div class="site-shell mobile-drawer__inner">
        <a :href="navCopy.desktopHref" @click="closeMenu">
          {{ navCopy.links.desktop }}
        </a>
        <a :href="navCopy.pluginsHref" @click="closeMenu">
          {{ navCopy.links.plugins }}
        </a>
        <a :href="navCopy.docsHref" @click="closeMenu">
          {{ navCopy.links.docs }}
        </a>
        <a
          href="https://join.slack.com/t/kite-dashboard/shared_invite/zt-3cl9mccs7-eQZ1_t6IoTPHZkxXED1ceg"
          target="_blank"
          rel="noreferrer"
          @click="closeMenu"
        >
          {{ navCopy.links.community }}
        </a>
        <a
          href="https://github.com/kite-org/kite"
          target="_blank"
          rel="noreferrer"
          @click="closeMenu"
        >
          {{ navCopy.links.github }}
        </a>
        <div class="mobile-drawer__footer">
          <GitHubStarCount :aria-label="navCopy.starLabel" />
          <a class="icon-pill" :href="navCopy.altLangHref">
            <IconLanguage aria-hidden="true" :size="15" :stroke-width="1.6" />
            <span>{{ navCopy.altLangLabel }}</span>
          </a>
        </div>
      </div>
    </div>
  </header>
</template>
