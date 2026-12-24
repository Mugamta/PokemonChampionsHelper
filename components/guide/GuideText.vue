<!--
  도움말 문구 한 줄. 토큰([m:기술] [a:특성] [i:도구] [t:타입], utils/guideText.ts)을 현재 언어의 공식 이름으로 바꾼다.
  기술·도구는 도감으로 가는 링크 (현재 레귤레이션 도감에 없으면 글자만), 특성은 올리면 게임 설명이 나온다.
-->
<template>
  <span
    ><template v-for="(s, i) in segments" :key="i"
      ><template v-if="'text' in s">{{ s.text }}</template
      ><UiTypeBadge v-else-if="s.kind === 'types'" :type="s.id" small class="type" /><NuxtLink
        v-else-if="linkOf(s)"
        :to="linkOf(s)!"
        class="ref"
        :title="gd.text(s.kind, s.id)"
        >{{ gd.name(s.kind, s.id) }}</NuxtLink
      ><span v-else class="ref plain" :title="gd.text(s.kind, s.id)">{{
        gd.name(s.kind, s.id)
      }}</span></template
    ></span
  >
</template>

<script setup lang="ts">
import { parseGuideText, type GuideKind } from '~/utils/guideText'

// learned: 도감 기술 탭에 나오는 기술 (현재 레귤레이션 포켓몬이 배우는 기술)
const props = defineProps<{ text: string; learned?: Set<string> }>()
const gd = useGameData()
const segments = computed(() => parseGuideText(props.text))

const linkOf = (s: { kind: GuideKind; id: string }) =>
  s.kind === 'moves' && props.learned?.has(s.id)
    ? { path: '/dex', query: { tab: 'moves', move: s.id } }
    : s.kind === 'items' && gd.data.value?.items[s.id]
      ? { path: '/dex', query: { tab: 'items', item: s.id } }
      : null
</script>

<style scoped>
.ref {
  color: var(--text);
  font-weight: 600;
  text-decoration: underline;
  text-decoration-color: var(--line);
  text-underline-offset: 3px;
}
a.ref:hover {
  text-decoration-color: currentColor;
}
.ref.plain {
  text-decoration: none;
}
.type {
  vertical-align: 1px;
}
</style>
