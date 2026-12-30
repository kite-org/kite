<script setup>
import { onMounted, ref } from "vue";

defineProps({
  ariaLabel: {
    type: String,
    default: "View Kite stars on GitHub",
  },
});

const CACHE_KEY = "kite-github-stars";
const CACHE_TTL_MS = 15 * 60 * 1000;
const starCount = ref(3_100);

onMounted(async () => {
  try {
    const cached = sessionStorage.getItem(CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (
        typeof parsed?.count === "number" &&
        typeof parsed?.ts === "number" &&
        Date.now() - parsed.ts < CACHE_TTL_MS
      ) {
        starCount.value = parsed.count;
        return;
      }
    }
  } catch {}

  try {
    const response = await fetch("https://api.github.com/repos/kite-org/kite");
    if (response.ok) {
      const repository = await response.json();
      if (typeof repository.stargazers_count === "number") {
        starCount.value = repository.stargazers_count;
        try {
          sessionStorage.setItem(
            CACHE_KEY,
            JSON.stringify({
              count: repository.stargazers_count,
              ts: Date.now(),
            }),
          );
        } catch {}
      }
    }
  } catch {}
});
</script>

<template>
  <a
    class="star-count"
    href="https://github.com/kite-org/kite/stargazers"
    target="_blank"
    rel="noreferrer"
    :aria-label="ariaLabel"
  >
    <span class="star-count__icon" aria-hidden="true">★</span>
    <span>{{ starCount.toLocaleString("en-US") }}</span>
  </a>
</template>
