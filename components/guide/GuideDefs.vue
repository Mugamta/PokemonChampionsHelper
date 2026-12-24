<!-- 도움말 항목 목록: 왼쪽 이름표 + 오른쪽 짧은 줄. numbered 면 이름표 앞에 순서 번호 (턴 끝 처리 순서) -->
<template>
  <dl class="defs" :class="{ numbered }">
    <div v-for="(e, i) in entries" :key="i" class="def" :class="{ alone: !e.p.length }">
      <dt>
        <span v-if="numbered" class="no num">{{ i + 1 }}</span>
        <GuideText :text="e.h" :learned="learned" />
      </dt>
      <dd v-if="e.p.length">
        <p v-for="(line, j) in e.p" :key="j"><GuideText :text="line" :learned="learned" /></p>
      </dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import type { GuideEntry } from '~/utils/guideText'

defineProps<{ entries: GuideEntry[]; learned?: Set<string>; numbered?: boolean }>()
</script>

<style scoped>
.defs {
  margin: 0;
}
.def {
  display: grid;
  grid-template-columns: 168px minmax(0, 1fr);
  gap: 2px 16px;
  padding: 9px 0;
  border-top: 1px solid var(--line-soft);
}
.def:first-child {
  border-top: 0;
}
dt {
  font-weight: 700;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.numbered dt {
  position: relative;
  padding-left: 30px;
}
.no {
  position: absolute;
  left: 0;
  color: var(--text-3);
}
/* 설명 줄이 없는 항목은 이름표가 전체 너비 */
.alone {
  grid-template-columns: minmax(0, 1fr);
}
dd {
  margin: 0;
  color: var(--text-2);
  line-height: 1.6;
}
dd p {
  margin: 0;
  word-break: keep-all;
  overflow-wrap: anywhere;
}
/* 줄이 여러 개일 때만 앞에 점 */
dd p:not(:only-child) {
  position: relative;
  padding-left: 14px;
}
dd p:not(:only-child)::before {
  content: '';
  position: absolute;
  left: 3px;
  top: 0.8em;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--text-3);
}
@media (max-width: 700px) {
  .def {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
