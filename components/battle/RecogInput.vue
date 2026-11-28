<!--
  스크린샷 입력 영역 (선출 화면·배틀 화면 인식 다이얼로그 공용)
  붙여넣기(Ctrl+V, 이 영역이 화면에 있는 동안)·끌어 놓기·파일 선택·화면 공유 캡처 → image 이벤트로 넘김.
  오른쪽 끝에 넣을 것(글자 인식 언어 등)은 기본 슬롯으로.
-->
<template>
  <div
    class="drop"
    :class="{ dragging }"
    @dragover.prevent="dragging = true"
    @dragleave="dragging = false"
    @drop.prevent="onDrop"
  >
    <p class="small">{{ hint }}</p>
    <div class="chip-row">
      <button type="button" class="btn btn-sm" @click="fileInput?.click()">
        {{ t('recog.pickFile') }}
      </button>
      <template v-if="sr.canCapture.value">
        <button type="button" class="btn btn-sm" :title="t('recog.captureHint')" @click="onCapture">
          {{ sr.capturing.value ? t('recog.captureAgain') : t('recog.capture') }}
        </button>
        <button
          v-if="sr.capturing.value"
          type="button"
          class="btn btn-sm"
          @click="sr.stopCapture()"
        >
          {{ t('recog.stopCapture') }}
        </button>
      </template>
      <span class="spacer" />
      <slot />
    </div>
    <input ref="fileInput" type="file" accept="image/*" hidden @change="onFile" />
    <p class="muted small">{{ t('recog.privacy') }}</p>
  </div>
</template>

<script setup lang="ts">
import { useScreenRecog } from '~/composables/useScreenRecog'

defineProps<{ hint: string }>()
const emit = defineEmits<{ image: [src: Blob | ImageBitmap] }>()
const { t } = useI18n()
const sr = useScreenRecog()

const dragging = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

const onFile = (e: Event) => {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (f) emit('image', f)
  ;(e.target as HTMLInputElement).value = ''
}
const onDrop = (e: DragEvent) => {
  dragging.value = false
  const f = [...(e.dataTransfer?.files ?? [])].find((x) => x.type.startsWith('image/'))
  if (f) emit('image', f)
}
const onCapture = async () => {
  const bmp = await sr.grabFrame()
  if (bmp) emit('image', bmp)
}
const onPaste = (e: ClipboardEvent) => {
  const item = [...(e.clipboardData?.items ?? [])].find((x) => x.type.startsWith('image/'))
  const f = item?.getAsFile()
  if (f) {
    e.preventDefault()
    emit('image', f)
  }
}
onMounted(() => window.addEventListener('paste', onPaste))
onBeforeUnmount(() => window.removeEventListener('paste', onPaste))
</script>

<style scoped>
.drop {
  border: 2px dashed var(--line-strong);
  border-radius: var(--radius);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--well);
}
.drop.dragging {
  border-color: var(--accent-2);
}
.drop p {
  margin: 0;
}
.spacer {
  flex: 1;
}
</style>
