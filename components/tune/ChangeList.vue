<!--
  세부조정 "변화": 기준 배분(포켓몬을 고르거나 불러온 때) → 지금 배분·성격에서 확정/난수 N타가 바뀐 기술 목록.
  내구 = 상대 기술 → 나, 결정력 = 내 기술 → 상대. 초록 = 나에게 유리해짐, 빨강 = 불리해짐.
  계산: useTune().changes
-->
<template>
  <section class="panel panel-pad change">
    <div class="head">
      <span class="section-label">{{ t('tune.change.title') }}</span>
      <template v-if="spread.length">
        <span v-for="s in spread" :key="s" class="spread num">{{ s }}</span>
        <button
          type="button"
          class="btn btn-sm"
          :title="t('tune.change.resetHint')"
          @click="tune.resetBase()"
        >
          {{ t('tune.change.reset') }}
        </button>
      </template>
      <span v-else class="muted hint">{{ t('tune.change.empty') }}</span>
      <span v-if="spread.length && !groups.length" class="muted hint">{{
        t('tune.change.none')
      }}</span>
    </div>
    <div v-if="groups.length" class="body">
      <div v-for="g in groups" :key="g.key">
        <h4 class="group">{{ t('tune.change.' + g.key, { n: g.list.length }) }}</h4>
        <ul class="list">
          <li v-for="c in g.list" :key="c.opp.id + c.move" class="item">
            <UiPokeSprite :id="c.opp.r.species.id" :size="24" />
            <b>{{ gd.name('pokemon', c.opp.r.species.id) }}</b>
            <UiTypeBadge :type="gd.move(c.move)!.type" small />
            <span>{{ gd.name('moves', c.move) }}</span>
            <span class="muted num">{{ koText(c.before, g.key) }}</span>
            <span class="muted">→</span>
            <b class="num" :class="c.better ? 'good-text' : 'bad-text'">{{
              koText(c.after, g.key)
            }}</b>
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { Cell } from '~/composables/useTeamCalc'
import { useTune } from '~/composables/useTune'
import { koClass, spreadDiff } from '~/utils/tune'

const { t } = useI18n()
const gd = useGameData()
const tune = useTune()

// 달라진 배분: "HP 32 → 31", 성격
const spread = computed(() => {
  const { base, slot } = tune.state.value
  if (!base || base.species !== slot.species) return []
  const out = spreadDiff(base.sp, slot.sp).map((d) => `${t('stat.' + d.stat)} ${d.from} → ${d.to}`)
  if (base.nature !== slot.nature)
    out.push(`${gd.name('natures', base.nature)} → ${gd.name('natures', slot.nature)}`)
  return out
})

const groups = computed(() =>
  (['defense', 'attack'] as const)
    .map((key) => ({ key, list: tune.changes.value[key] }))
    .filter((g) => g.list.length),
)

const koText = (c: Cell | null, key: 'attack' | 'defense') => {
  const k = koClass(c)
  if (!k) return t('tune.none.' + key)
  if (k.sure) return t('battle.ko.sure', { n: k.hits })
  const p = k.percent < 0.1 ? '<0.1' : k.percent.toFixed(1)
  return t('battle.ko.chance', { n: k.hits, p })
}
</script>

<style scoped>
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.spread {
  font-size: 13px;
  font-weight: 700;
}
.hint {
  font-size: 12px;
}
/* 많이 바뀌면 표를 밀어내지 않게 안에서 스크롤 */
.body {
  max-height: 220px;
  margin-top: 8px;
  overflow-y: auto;
  scrollbar-width: thin;
}
.group {
  margin: 4px 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-2);
}
.list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(400px, 100%), 1fr));
  gap: 2px 16px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 12px;
}
.item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 6px;
}
</style>
