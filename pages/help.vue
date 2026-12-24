<!--
  사용 방법: 사용 순서 / 그 밖의 화면(링크) / 계산 방식. 문구는 i18n help.* (항목 형식은 composables/useDocText.ts).
  배틀 규칙은 pages/guide.vue, 데이터 출처는 pages/about.vue
-->
<template>
  <div class="page doc">
    <h1 class="page-title">{{ t('help.title') }}</h1>

    <section class="panel panel-pad">
      <h2 class="panel-title">{{ t('help.flowTitle') }}</h2>
      <GuideDefs :entries="entries('help.flow')" numbered />
    </section>

    <section class="panel panel-pad">
      <h2 class="panel-title">{{ t('help.screensTitle') }}</h2>
      <ul class="screens">
        <li v-for="s in SCREENS" :key="s">
          <NuxtLink :to="'/' + s">{{ t('nav.' + s) }}</NuxtLink>
          <span>{{ t('help.screen.' + s) }}</span>
        </li>
      </ul>
    </section>

    <section class="panel panel-pad">
      <h2 class="panel-title">{{ t('help.calcTitle') }}</h2>
      <GuideDefs :entries="entries('help.calc')" />
      <NuxtLink to="/about" class="more">{{ t('help.dataLink') }} →</NuxtLink>
    </section>
  </div>
</template>

<script setup lang="ts">
const { t } = useI18n()
const { entries } = useDocText()

// 화면 경로 = nav 문구 키
const SCREENS = ['stats', 'usage', 'vs', 'tune', 'teams', 'dex', 'patch', 'guide'] as const
</script>

<style scoped>
.doc {
  max-width: 900px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.screens {
  list-style: none;
  margin: 0;
  padding: 0;
  color: var(--text-2);
  line-height: 1.6;
}
.screens li {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr);
  gap: 16px;
  padding: 5px 0;
}
.screens a {
  color: var(--text);
  font-weight: 700;
  text-underline-offset: 3px;
  text-decoration-color: var(--line-strong);
}
.more {
  display: inline-block;
  margin-top: 6px;
  color: var(--text-2);
  font-size: 13px;
}
</style>
