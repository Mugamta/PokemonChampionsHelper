<!-- 세부조정: 상대 칸(OppCell.vue)의 머리글. 열 순서는 OppCell 과 같아야 함 -->
<template>
  <th>{{ t('tune.opp') }}</th>
  <th>{{ t('common.item') }}</th>
  <th>{{ t('common.ability') }}</th>
  <th>{{ t('common.nature') }}</th>
  <th v-for="s in STATS" :key="s" class="sp" :title="t('stat.' + s)">{{ t('stat.short.' + s) }}</th>
  <th />
</template>

<script setup lang="ts">
const { t } = useI18n()
const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const
</script>

<style scoped>
th {
  padding: 6px;
  border-bottom: 1px solid var(--line-soft);
  color: var(--text-2);
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
}
.sp {
  padding: 6px 3px;
  text-align: right;
}
</style>
