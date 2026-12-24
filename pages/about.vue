<template>
  <div class="page doc">
    <h1 class="page-title">
      {{ t('about.title') }}
    </h1>
    <section class="panel panel-pad">
      <p>{{ t('about.body1') }}</p>
      <p>{{ t('about.body2') }}</p>
    </section>
    <!-- 데이터 출처: 게임 데이터 / 이름·설명 / 이미지 / 사용률 통계 (Smogon: 레귤레이션별 포맷·자료 월, 포챔스: 시즌) -->
    <section class="panel panel-pad">
      <h2 class="panel-title">{{ t('about.sourcesTitle') }}</h2>
      <GuideDefs :entries="[...entries('about.sources'), ...entries('about.srcSmogon')]" />
      <div class="rows">
        <p v-for="u in usageRows" :key="u.key">
          {{
            t('about.usageRow', {
              reg: u.reg,
              format: u.format,
              month: u.month,
              battles: (u.battles ?? 0).toLocaleString(),
            })
          }}
        </p>
        <a href="https://www.smogon.com/stats/" target="_blank" rel="noopener">smogon.com/stats</a>
      </div>
      <GuideDefs class="next" :entries="entries('about.srcChamp')" />
      <div class="rows">
        <p v-for="u in champRows" :key="u.key">
          {{ t('about.usageRowChamp', { reg: u.reg, basis: u.basis }) }}
        </p>
        <a href="https://championsbattledata.com/api_guide" target="_blank" rel="noopener">{{
          t('usage.credit')
        }}</a>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { useUsageLabel } from '~/composables/useUsageSource'

const { t } = useI18n()
const { entries } = useDocText()
const gd = useGameData()
const label = useUsageLabel()
// 레귤레이션별 사용률 통계 (Smogon: 포맷·자료 월·배틀 수)
const usageRows = computed(() =>
  (['single', 'double'] as const).flatMap((kind) =>
    Object.entries(gd.usageMeta(kind, 'smogon')).map(([reg, u]) => ({
      key: kind + reg,
      reg: `${reg} ${t('usage.' + kind)}`,
      format: u.format,
      month: u.month,
      battles: u.battles,
    })),
  ),
)
// 포챔스: 레귤레이션별 시즌·스냅숏 날짜
const champRows = computed(() =>
  (['single', 'double'] as const).flatMap((kind) =>
    Object.entries(gd.usageMeta(kind, 'champions')).map(([reg, u]) => ({
      key: kind + reg,
      reg: `${reg} ${t('usage.' + kind)}`,
      basis: label.basis(u),
    })),
  ),
)
</script>

<style scoped>
.doc {
  max-width: 900px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
p {
  color: var(--text-2);
  line-height: 1.7;
  margin: 0 0 10px;
}
p:last-child {
  margin: 0;
}
/* 통계 자료 목록: 항목의 설명 줄 아래에 맞춤 (이름표 168 + 간격 16) */
.rows {
  padding: 0 0 9px 184px;
  font-size: 13px;
}
.rows p {
  margin: 0;
}
.rows a {
  color: var(--accent-2);
}
.next {
  border-top: 1px solid var(--line-soft);
}
@media (max-width: 700px) {
  .rows {
    padding-left: 0;
  }
}
</style>
