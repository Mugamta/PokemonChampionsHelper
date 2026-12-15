<!-- 세부조정: 랭크(공격·방어·특공·특방·스피드) + 상태이상 입력 두 줄. 계산 조건 패널(진영별)과 상대 조정 다이얼로그가 같이 씀 -->
<template>
  <div class="cond-row">
    <span class="section-label">{{ t('tune.cond.rank') }}</span>
    <div class="rank-row">
      <span v-for="k in TUNE_BOOSTS" :key="k" class="rank" :class="{ on: ranks[k] !== 0 }">
        <span class="rank-name">{{ t('stat.' + k) }}</span>
        <button
          type="button"
          class="rb"
          :disabled="ranks[k] <= -6"
          :aria-label="`${t('stat.' + k)} -1`"
          @click="step(k, -1)"
        >
          −
        </button>
        <span class="rank-val num">{{ ranks[k] > 0 ? '+' : '' }}{{ ranks[k] }}</span>
        <button
          type="button"
          class="rb"
          :disabled="ranks[k] >= 6"
          :aria-label="`${t('stat.' + k)} +1`"
          @click="step(k, 1)"
        >
          +
        </button>
      </span>
    </div>
  </div>
  <div class="cond-row">
    <span class="section-label">{{ t('tune.cond.status') }}</span>
    <div class="chip-row">
      <button
        v-for="st in TUNE_STATUSES"
        :key="st"
        type="button"
        class="chip"
        :class="{ active: status === st }"
        @click="status = status === st ? '' : st"
      >
        {{ t('status.' + st) }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { TUNE_BOOSTS, TUNE_STATUSES, type TuneBoost } from '~/utils/tune'
import type { Status } from '~/utils/types'

const ranks = defineModel<Record<TuneBoost, number>>('ranks', { required: true })
const step = (k: TuneBoost, d: number) =>
  (ranks.value = { ...ranks.value, [k]: Math.max(-6, Math.min(6, ranks.value[k] + d)) })
const status = defineModel<Status>('status', { required: true })
const { t } = useI18n()
</script>

<style scoped>
.cond-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin-top: 8px;
}
.cond-row > .section-label {
  min-width: 5em;
}
.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.rank-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
}
.rank {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--text-2);
}
.rank.on {
  color: var(--accent-text);
}
.rank-name {
  min-width: 2.5em;
}
.rank-val {
  min-width: 1.8em;
  text-align: center;
}
.rb {
  width: 22px;
  height: 22px;
  border-radius: var(--radius-sm);
  background: var(--field-bg);
  border: 1px solid var(--field-border);
  color: var(--text);
  line-height: 1;
}
.rb:hover:not(:disabled) {
  background: var(--hover);
}
.rb:disabled {
  opacity: 0.35;
}
</style>
