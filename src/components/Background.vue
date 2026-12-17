<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useAppStore } from '@/stores/app'

const appStore = useAppStore()

const isLoaded = ref(false)
const hasError = ref(false)

const showBackground = computed(() => appStore.backgroundEnabled)
const currentUrl = computed(() => showBackground.value ? appStore.currentBackgroundUrl : '')
const backgroundType = computed(() => appStore.backgroundType)
const hasCustomBackground = computed(() => showBackground.value && !!currentUrl.value)
const showBackgroundOverlay = computed(() => appStore.backgroundOverlay > 0)

const backgroundStyle = computed(() => {
  const blur = appStore.backgroundBlur
  return {
    filter: blur > 0 ? `blur(${blur}px)` : 'none',
    opacity: appStore.backgroundType === 'video' && !isLoaded.value ? 0 : 1,
  }
})

const backgroundContainerStyle = computed(() => {
  const overlay = appStore.backgroundOverlay
  if (overlay >= 0)
    return {}

  return { opacity: 1 - Math.abs(overlay) / 100 }
})

const overlayStyle = computed(() => {
  const overlay = appStore.backgroundOverlay
  if (overlay <= 0)
    return {}

  return { backgroundColor: `rgba(0, 0, 0, ${overlay / 100})` }
})

const showLoadedBackground = computed(() =>
  hasCustomBackground.value && isLoaded.value && !hasError.value,
)

const showMediaBackground = computed(() =>
  hasCustomBackground.value && !hasError.value && (backgroundType.value === 'video' || showLoadedBackground.value),
)

const showDefaultBackground = computed(() =>
  !hasCustomBackground.value || !showMediaBackground.value || hasError.value,
)

const showLoadingBackground = computed(() =>
  hasCustomBackground.value && backgroundType.value === 'video' && !isLoaded.value && !hasError.value,
)

const showFallbackBackground = computed(() =>
  hasCustomBackground.value && backgroundType.value === 'video' && hasError.value,
)

let imageLoader: HTMLImageElement | null = null

function clearImageLoader() {
  if (imageLoader) {
    imageLoader.onload = null
    imageLoader.onerror = null
    imageLoader = null
  }
}

function loadImage(url: string) {
  isLoaded.value = false
  hasError.value = false

  clearImageLoader()

  imageLoader = new Image()
  imageLoader.onload = () => {
    isLoaded.value = true
    hasError.value = false
  }
  imageLoader.onerror = () => {
    isLoaded.value = false
    hasError.value = true
  }
  imageLoader.src = url
}

const videoRef = ref<HTMLVideoElement | null>(null)

function resetBackgroundState() {
  clearImageLoader()

  if (videoRef.value) {
    videoRef.value.pause()
    videoRef.value.removeAttribute('src')
    videoRef.value.load()
  }

  isLoaded.value = false
  hasError.value = false
}

function handleVideoLoaded() {
  isLoaded.value = true
  hasError.value = false
}
function handleVideoError() {
  isLoaded.value = false
  hasError.value = true
}

watch([showBackground, currentUrl, backgroundType], ([enabled, url, type]) => {
  if (!enabled || !url) {
    resetBackgroundState()
    return
  }

  if (type === 'image') {
    loadImage(url)
  }
  else if (type === 'video') {
    clearImageLoader()
    isLoaded.value = false
    hasError.value = false
  }
}, { immediate: true })

onUnmounted(() => {
  resetBackgroundState()
})
</script>

<template>
  <div class="background-container" :style="backgroundContainerStyle">
    <Transition name="fade">
      <div v-if="showDefaultBackground" class="default-background" />
    </Transition>
    <Transition name="fade">
      <div v-if="showLoadingBackground" class="background-loading" />
    </Transition>
    <Transition name="fade">
      <div v-if="showFallbackBackground" class="background-loading" />
    </Transition>
    <Transition name="fade">
      <div v-if="showMediaBackground" class="background-media" :style="backgroundStyle">
        <div
          v-if="backgroundType === 'image'"
          class="background-image"
          :style="{ backgroundImage: `url(${currentUrl})` }"
        />
        <video
          v-else-if="backgroundType === 'video'"
          ref="videoRef"
          class="background-video"
          :src="currentUrl ?? undefined"
          autoplay
          loop
          muted
          preload="auto"
          playsinline
          @loadeddata="handleVideoLoaded"
          @canplay="handleVideoLoaded"
          @error="handleVideoError"
        />
      </div>
    </Transition>
    <div v-if="showBackgroundOverlay" class="background-overlay" :style="overlayStyle" />
  </div>
</template>

<style scoped>
.background-container {
  position: fixed;
  inset: 0;
  z-index: -1;
  overflow: hidden;
}

/* 暖白纸面：纸面渐变 + 顶部柔光 + 更淡更细的 12px/60px 双层网格。
   四套配色共用同一套结构，只换纸色与墨色令牌。 */
.default-background {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background-color: var(--background);
  background-image:
    radial-gradient(120% 70% at 50% -10%, rgb(255 255 255 / 0.85), transparent 60%),
    radial-gradient(90% 60% at 85% 0%, var(--paper-glow), transparent 55%),
    repeating-linear-gradient(0deg, rgb(var(--grid-ink) / 0.026) 0 1px, transparent 1px 12px),
    repeating-linear-gradient(90deg, rgb(var(--grid-ink) / 0.026) 0 1px, transparent 1px 12px),
    repeating-linear-gradient(0deg, rgb(var(--grid-ink) / 0.052) 0 1px, transparent 1px 60px),
    repeating-linear-gradient(90deg, rgb(var(--grid-ink) / 0.052) 0 1px, transparent 1px 60px),
    linear-gradient(180deg, var(--paper-top) 0%, var(--background) 340px, var(--paper-deep) 100%);
}

/* 深色：晒图蓝沉到深海——深蓝纵深渐变 + 两团克制的光晕，网格仍是图纸的骨架 */
.dark .default-background {
  background-image:
    radial-gradient(110% 65% at 72% -12%, var(--paper-glow), transparent 60%),
    radial-gradient(80% 55% at 8% 0%, rgb(var(--grid-ink) / 0.1), transparent 52%),
    repeating-linear-gradient(0deg, rgb(var(--grid-ink) / 0.03) 0 1px, transparent 1px 12px),
    repeating-linear-gradient(90deg, rgb(var(--grid-ink) / 0.03) 0 1px, transparent 1px 12px),
    repeating-linear-gradient(0deg, rgb(var(--grid-ink) / 0.055) 0 1px, transparent 1px 60px),
    repeating-linear-gradient(90deg, rgb(var(--grid-ink) / 0.055) 0 1px, transparent 1px 60px),
    linear-gradient(180deg, var(--paper-top) 0%, var(--background) 42%, var(--paper-deep) 100%);
}

/* 深色坐标点：60px 粗格交点上的规则小点 + 少数星点，静态不闪烁 */
.dark .default-background::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    radial-gradient(1px 1px at 12% 18%, rgb(255 255 255 / 0.7), transparent 100%),
    radial-gradient(1.5px 1.5px at 78% 9%, rgb(var(--grid-ink) / 0.8), transparent 100%),
    radial-gradient(1px 1px at 34% 42%, rgb(255 255 255 / 0.45), transparent 100%),
    radial-gradient(1px 1px at 62% 28%, rgb(255 255 255 / 0.55), transparent 100%),
    radial-gradient(1px 1px at 91% 36%, rgb(255 255 255 / 0.5), transparent 100%),
    radial-gradient(1px 1px at 47% 74%, rgb(255 255 255 / 0.4), transparent 100%),
    radial-gradient(1.5px 1.5px at 84% 82%, rgb(255 255 255 / 0.5), transparent 100%),
    radial-gradient(1px 1px at 24% 88%, rgb(255 255 255 / 0.45), transparent 100%),
    radial-gradient(circle, rgb(var(--grid-ink) / 0.28) 1px, transparent 1.6px);
  background-size:
    720px 720px,
    960px 960px,
    640px 640px,
    840px 840px,
    1080px 1080px,
    680px 680px,
    920px 920px,
    600px 600px,
    120px 120px;
  opacity: 0.65;
}

@media (max-width: 768px) {
  .default-background {
    background-position: 50% 78%;
    transform: scale(1.02);
  }
}

.background-loading {
  position: absolute;
  inset: 0;
  background-color: rgb(15 23 42);
}

:root:not(.dark) .background-loading {
  background:
    radial-gradient(circle at 50% 0%, rgb(16 185 129 / 0.08), transparent 36%),
    linear-gradient(180deg, rgb(203 213 225), rgb(148 163 184));
}

.background-media {
  position: absolute;
  inset: 0;
  transition: opacity 0.8s ease;
}

.background-image {
  width: 100%;
  height: 100%;
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
}

.background-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.background-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.8s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
