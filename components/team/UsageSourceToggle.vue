<!-- 사용률 통계 출처 전환 (포챔스 / Smogon) — useUsageSource 공유 상태, 앱 전체에 적용 -->
<template>
  <span
    class="usage-source"
    role="group"
    :aria-label="t('usage.srcLabel')"
    :title="t('usage.srcHint')"
  >
    <button
      v-for="s in USAGE_SOURCES"
      :key="s"
      type="button"
      class="chip"
      :class="{ active: source === s }"
      :aria-pressed="source === s"
      @click="source = s"
    >
      {{ t('usage.src.' + s) }}
    </button>
  </span>
</template>

<script setup lang="ts">
import { useUsageSource } from '~/composables/useUsageSource'
import { USAGE_SOURCES } from '~/utils/autoSet'

const { t } = useI18n()
const source = useUsageSource()
</script>

<style scoped>
.usage-source {
  display: inline-flex;
  gap: 4px;
}
</style>
