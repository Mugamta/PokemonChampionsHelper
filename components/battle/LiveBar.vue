<!--
  실시간 인식 상태 줄 (배틀 화면 위쪽, 켜져 있을 때만): 진영마다 마지막으로 읽은 포켓몬·HP 와 상태, 공유 중지
  인식·적용은 composables/useLiveRecog.ts
-->
<template>
  <div class="live" role="status">
    <span class="dot" aria-hidden="true" />
    <strong>{{ t('recog.live.on') }}</strong>
    <span v-for="side in SIDES" :key="side" class="side" :class="side">
      <span class="muted">{{ t(side === 'opp' ? 'common.opponent' : 'common.mine') }}</span>
      <template v-if="live.seen[side]">
        <UiPokeSprite :id="live.seen[side]!.id" :size="28" />
        <span>{{ gd.name('pokemon', live.seen[side]!.id) }}</span>
        <span class="num">{{ hpLabel(side) }}</span>
      </template>
      <span
        v-if="live.status[side] !== 'ok'"
        :class="live.status[side] === 'unsure' ? 'warn-text' : 'muted'"
      >
        {{ t('recog.live.' + live.status[side]) }}
      </span>
    </span>
    <span class="spacer" />
    <span class="muted hint">{{ t('recog.live.hint') }}</span>
    <button type="button" class="btn btn-sm" @click="live.stopSharing()">
      {{ t('recog.stopCapture') }}
    </button>
  </div>
</template>

<script setup lang="ts">
import type { useLiveRecog } from '~/composables/useLiveRecog'
import type { BattleSide } from '~/utils/battleState'

const props = defineProps<{ live: ReturnType<typeof useLiveRecog> }>()
const { t } = useI18n()
const gd = useGameData()
const SIDES: BattleSide[] = ['mine', 'opp']

// 바로 잰 근삿값이면 앞에 ≈
const hpLabel = (side: BattleSide) => {
  const r = props.live.seen[side]
  if (r?.hp == null) return ''
  return `${r.exact ? '' : '≈'}${Math.round(r.hp)}${side === 'opp' ? '%' : ''}`
}
</script>

<style scoped>
.live {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 14px;
  margin: 0 0 10px;
  padding: 6px 12px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: var(--well);
  font-size: 12px;
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--good);
}
.side {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 700;
}
.spacer {
  flex: 1;
}
</style>
