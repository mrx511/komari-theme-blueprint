<script setup lang="ts">
import type { VersionInfo } from '@/utils/api'
import { computed, onMounted, ref } from 'vue'
import { DataTooltip } from '@/components/ui/data-tooltip'
import { getSharedApi } from '@/utils/api'

const api = getSharedApi()

const buildVersion = __BUILD_VERSION__
const buildGitHash = __BUILD_GIT_HASH__

const serverVersion = ref<VersionInfo | null>(null)

onMounted(async () => {
  try {
    serverVersion.value = await api.getVersion()
  }
  catch {
    // 静默失败
  }
})

const formattedServerVersion = computed(() => serverVersion.value?.version ?? '')
</script>

<template>
  <!-- 页脚链接点区 44px 高（min-h-11），外层内边距相应收掉，文字的视觉位置基本不动 -->
  <footer class="mx-auto w-full max-w-[1560px] px-4 pb-1 pt-4">
    <div class="flex w-full flex-row justify-between gap-4 border-t border-border text-xs text-muted-foreground">
      <div class="flex gap-1 items-center">
        Powered by
        <DataTooltip
          as="span"
          placement="top"
          :content="formattedServerVersion"
        >
          <a
            href="https://github.com/komari-monitor/komari" target="_blank" rel="noopener noreferrer"
            class="-mx-1.5 inline-flex min-h-11 items-center px-1.5 transition-opacity hover:opacity-80"
          >
            <span class="font-medium text-foreground">Komari Monitor</span>
          </a>
        </DataTooltip>
      </div>
      <div class="flex flex-wrap gap-1 items-center justify-end text-right">
        Datum by
        <DataTooltip
          as="span"
          placement="top"
          :content="`v${buildVersion}\n${buildGitHash}`"
        >
          <a
            href="https://github.com/mrx511/komari-theme-blueprint" target="_blank" rel="noopener noreferrer"
            class="-mx-1.5 inline-flex min-h-11 items-center px-1.5 transition-opacity hover:opacity-80"
          >
            <span class="font-semibold text-foreground">mrx511</span>
          </a>
        </DataTooltip>
      </div>
    </div>
  </footer>
</template>
