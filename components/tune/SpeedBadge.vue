<!--
  세부조정: 상대 실전 스피드 칸. 상대가 나보다 먼저 움직이면 "빠름" 색, 늦게 움직이면 "느림" 색, 동속이면 기본 글자색.
  트릭룸이면 느린 쪽이 먼저라서 색이 뒤집힘 (글자 설명은 실제 스피드 빠름/느림 + 트릭룸 행동 순서).
  색은 useTune().state.speedColors (null = 테마 토큰 --speed-faster / --speed-slower)
-->
<template>
  <span
    class="speed-badge num"
    :class="cls"
    :style="color ? { '--c': color } : undefined"
    :title="title"
  >
    <span class="lbl">{{ t('stat.short.spe') }}</span
    >{{ speed }}
  </span>
</template>

<script setup lang="ts">
import { useTune } from '~/composables/useTune'
import { moveOrderSign, speedSign } from '~/utils/tune'

const props = defineProps<{ speed: number; mine: number | null }>()
const { t } = useI18n()
const tune = useTune()

const trickRoom = computed(() => tune.state.value.field.rooms.trickroom)
// 색 = 행동 순서 (1 = 상대가 먼저)
const sign = computed(() =>
  props.mine == null ? null : moveOrderSign(props.speed, props.mine, trickRoom.value),
)
const cls = computed(() =>
  sign.value === 1 ? 'faster' : sign.value === -1 ? 'slower' : sign.value === 0 ? 'tie' : '',
)
// 글자 = 실제 스피드 비교
const raw = computed(() => {
  if (props.mine == null) return ''
  const s = speedSign(props.speed, props.mine)
  return s === 1 ? 'faster' : s === -1 ? 'slower' : 'tie'
})
const color = computed(() => {
  const c = tune.state.value.speedColors
  return sign.value === 1 ? c.faster : sign.value === -1 ? c.slower : null
})
const title = computed(() =>
  props.mine == null
    ? t('tune.speed.title', { n: props.speed })
    : t('tune.speed.vs.' + raw.value, { n: props.speed, mine: props.mine }) +
      (trickRoom.value && raw.value !== 'tie'
        ? ' — ' + t('tune.speed.trickroom.' + (sign.value === 1 ? 'first' : 'last'))
        : ''),
)
</script>

<style scoped>
.speed-badge {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  min-width: 4.2em;
  justify-content: center;
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--field-border);
  background: var(--field-bg);
  color: var(--text-2);
  font-size: 12px;
  font-weight: 600;
}
.lbl {
  font-size: 10px;
  font-weight: 500;
  opacity: 0.75;
}
.faster {
  --c: var(--speed-faster);
}
.slower {
  --c: var(--speed-slower);
}
.faster,
.slower {
  color: var(--c);
  border-color: var(--c);
  background: color-mix(in srgb, var(--c) 14%, transparent);
}
</style>
