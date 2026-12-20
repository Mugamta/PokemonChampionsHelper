<!--
  VS 화면 한쪽 포켓몬: 포켓몬·특성·도구·성격, 통계로 많이 쓴 특성·배분(components/vs/UsageHints.vue),
  기술 1개(이 포켓몬이 배우는 공격 기술만, 통계에서 많이 쓴 기술이 위), 능력 포인트·랭크, 현재 HP·상태이상, 이 포켓몬 쪽 진영 상태.
-->
<template>
  <article class="panel vs-mon" :class="[side, { empty: !r }]">
    <header class="head">
      <UiPokeSprite :id="r?.species.id || null" :size="72" />
      <div class="head-main">
        <TeamSpeciesPicker
          :model-value="pickedId"
          :ids="speciesIds"
          @update:model-value="vs.setSpecies(side, $event)"
        />
        <div v-if="r" class="head-meta">
          <TeamGenderToggle v-model="mon.slot.gender" :species="mon.slot.species" />
          <UiTypeGroup :types="shownTypes" small />
          <label v-if="r.megaId" class="mega-switch">
            <input v-model="mon.megaOn" type="checkbox" />
            <span>{{ mon.megaOn ? gd.name('pokemon', r.megaId) : t('common.mega') }}</span>
          </label>
          <TeamFormToggle
            v-model:alt-on="mon.altOn"
            v-model:weather="vs.state.value.field.weather"
            :r="r"
          />
          <span v-if="!reg.isAllowed(mon.slot.species)" class="warn-text small">{{
            t('party.notInRegulation')
          }}</span>
        </div>
      </div>
    </header>

    <template v-if="r">
      <div class="row3">
        <label class="fld">
          <span class="section-label">{{ t('common.ability') }}</span>
          <select
            v-model="mon.slot.ability"
            class="field-input"
            :disabled="r.isMega"
            :title="gd.text('abilities', r.ability)"
          >
            <option v-if="r.isMega" :value="mon.slot.ability">
              {{ gd.name('abilities', r.ability) }}
            </option>
            <option
              v-for="a in r.base.abilities"
              v-else
              :key="a"
              :value="a"
              :title="gd.text('abilities', a)"
            >
              {{ gd.name('abilities', a) }}
            </option>
          </select>
        </label>
        <label class="fld">
          <span class="section-label">{{ t('common.nature') }}</span>
          <TeamNaturePicker v-model="mon.slot.nature" />
        </label>
        <label class="fld wide">
          <span class="section-label">{{ t('common.item') }}</span>
          <TeamItemPicker v-model="mon.slot.item" :species="mon.slot.species" />
        </label>
      </div>

      <VsUsageHints :side="side" />

      <div class="fld">
        <span class="section-label">{{ t('common.move') }}</span>
        <TeamMovePicker
          v-model="mon.slot.moves[0]"
          :learnset="attackMoves"
          :power="
            calc.power(r, mon.slot.moves[0], field, mon.status, mon.boosts, {
              timesHit: mon.timesHit,
              faintedAllies: mon.faintedAllies,
            })
          "
          :hits="calc.hits(r, mon.slot.moves[0])"
          :ability="r.ability"
          :species="calc.attackForm(r).species"
          :field="field"
          :usage="moveUsage"
          show-info
        />
        <!-- 분노의주먹: 맞은 횟수만큼 위력 50씩 (최대 6회 = 350) -->
        <div v-if="mon.slot.moves[0] === 'ragefist'" class="times-hit">
          <span class="section-label">{{ t('vs.timesHit') }}</span>
          <span class="rank" :class="{ on: mon.timesHit > 0 }">
            <button type="button" class="rb" :disabled="mon.timesHit <= 0" @click="mon.timesHit--">
              −
            </button>
            <span class="rank-val num">{{ mon.timesHit }}</span>
            <button type="button" class="rb" :disabled="mon.timesHit >= 6" @click="mon.timesHit++">
              +
            </button>
          </span>
        </div>
        <!-- 성묘(위력 +50씩) · 총대장(위력 +10%씩): 쓰러진 같은 편 수 (최대 5) -->
        <div v-if="usesFainted" class="times-hit">
          <span class="section-label">{{ t('vs.faintedAllies') }}</span>
          <span class="rank" :class="{ on: mon.faintedAllies > 0 }">
            <button
              type="button"
              class="rb"
              :disabled="mon.faintedAllies <= 0"
              @click="mon.faintedAllies--"
            >
              −
            </button>
            <span class="rank-val num">{{ mon.faintedAllies }}</span>
            <button
              type="button"
              class="rb"
              :disabled="mon.faintedAllies >= 5"
              @click="mon.faintedAllies++"
            >
              +
            </button>
          </span>
        </div>
      </div>

      <div class="stats">
        <div class="stat-row section-label">
          <span />
          <span>{{ t('stat.base') }}</span>
          <span class="sp-head">{{ t('stat.sp') }}</span>
          <span class="ta-right">{{ t('stat.actual') }}</span>
          <span class="ta-center">{{ t('party.previewRank') }}</span>
        </div>
        <div v-for="k in STAT_KEYS" :key="k" class="stat-row">
          <span class="stat-name">{{ t('stat.' + k) }}</span>
          <span class="base num">{{ r.species.stats[k] }}</span>
          <input
            v-model.number="mon.slot.sp[k]"
            type="range"
            min="0"
            :max="SP_PER_STAT_MAX"
            class="sp-range"
            :aria-label="t('stat.' + k) + ' ' + t('stat.sp')"
          />
          <input
            v-model.number="mon.slot.sp[k]"
            type="number"
            min="0"
            :max="SP_PER_STAT_MAX"
            class="field-input sp num"
            :class="{ invalid: !spValid }"
            :aria-label="t('stat.' + k) + ' ' + t('stat.sp')"
            @focus="($event.target as HTMLInputElement).select()"
          />
          <span class="actual num" :class="natureClass(k)">{{ r.stats[k] }}</span>
          <span v-if="k !== 'hp'" class="rank" :class="{ on: mon.boosts[k] !== 0 }">
            <button type="button" class="rb" :disabled="mon.boosts[k] <= -6" @click="step(k, -1)">
              −
            </button>
            <span class="rank-val num">{{ mon.boosts[k] > 0 ? '+' : '' }}{{ mon.boosts[k] }}</span>
            <button type="button" class="rb" :disabled="mon.boosts[k] >= 6" @click="step(k, 1)">
              +
            </button>
          </span>
        </div>
        <div class="sp-total" :class="{ 'bad-text': !spValid }">
          <span>
            {{ t('stat.spTotal', { used: spTotal(mon.slot.sp), max: SP_TOTAL_MAX }) }}
            <template v-if="!spValid">
              · {{ t('stat.spOver', { per: SP_PER_STAT_MAX, max: SP_TOTAL_MAX }) }}</template
            >
          </span>
          <span>
            {{ t('stat.physBulk') }}
            <b class="num" :class="{ boosted: bulk.def.by }" :title="bulk.def.by">{{
              bulk.def.text
            }}</b>
            · {{ t('stat.specBulk') }}
            <b class="num" :class="{ boosted: bulk.spd.by }" :title="bulk.spd.by">{{
              bulk.spd.text
            }}</b>
          </span>
        </div>
      </div>

      <div class="cond">
        <span class="section-label">{{ t('vs.hp') }}</span>
        <div class="hp-row">
          <input
            v-model.number="mon.hpPct"
            type="range"
            min="1"
            max="100"
            class="hp-range"
            :aria-label="t('vs.hp')"
          />
          <span class="hp-val num"
            >{{ mon.hpPct }}% ({{ hpFromPct(r.stats.hp, mon.hpPct) }}/{{ r.stats.hp }})</span
          >
        </div>
        <span class="section-label">{{ t('party.previewStatus') }}</span>
        <div class="chip-row">
          <button
            v-for="s in STATUSES"
            :key="s"
            type="button"
            class="chip warn"
            :class="{ active: mon.status === s }"
            @click="mon.status = mon.status === s ? '' : s"
          >
            {{ t('status.' + s) }}
          </button>
        </div>
        <span class="section-label">{{ t('vs.sideState') }}</span>
        <div class="chip-row">
          <button
            type="button"
            class="chip"
            :class="{ active: mon.crit }"
            :title="t('vs.critHint')"
            @click="mon.crit = !mon.crit"
          >
            {{ t('common.crit') }}
          </button>
          <button
            v-for="c in SIDE_CHIPS"
            :key="c.key"
            type="button"
            class="chip"
            :class="{ active: mon[c.key] }"
            @click="mon[c.key] = !mon[c.key]"
          >
            {{ t('side.' + c.label) }}
          </button>
          <template v-if="vs.state.value.field.doubles">
            <button
              type="button"
              class="chip"
              :class="{ active: mon.helpingHand }"
              @click="mon.helpingHand = !mon.helpingHand"
            >
              {{ gd.name('moves', 'helpinghand') }}
            </button>
            <button
              type="button"
              class="chip"
              :class="{ active: mon.friendGuard }"
              @click="mon.friendGuard = !mon.friendGuard"
            >
              {{ gd.name('abilities', 'friendguard') }}
            </button>
          </template>
        </div>
      </div>
    </template>
  </article>
</template>

<script setup lang="ts">
import { useBulkLabel } from '~/composables/useBulkLabel'
import { useTeamCalc } from '~/composables/useTeamCalc'
import { useUsageKind } from '~/composables/useUsageKind'
import { useVs } from '~/composables/useVs'
import { pickUsageTable } from '~/utils/autoSet'
import { typesInWeather, type Combatant } from '~/utils/damage'
import { bulkValue } from '~/utils/perfTable'
import { SP_PER_STAT_MAX, SP_TOTAL_MAX, clampBoost, isSpValid, spTotal } from '~/utils/stats'
import { STAT_KEYS, type BoostKey, type StatKey } from '~/utils/types'
import { hpFromPct, vsFieldState, type VsSide } from '~/utils/vs'

const props = defineProps<{ side: VsSide }>()
const { t } = useI18n()
const gd = useGameData()
const reg = useRegulation()
const calc = useTeamCalc()
const vs = useVs()
const kind = useUsageKind()

const STATUSES = ['brn', 'par', 'psn', 'tox', 'slp', 'frz'] as const
const SIDE_CHIPS = [
  { key: 'reflect', label: 'reflect' },
  { key: 'lightScreen', label: 'lightscreen' },
  { key: 'auroraVeil', label: 'auroraveil' },
  { key: 'tailwind', label: 'tailwind' },
] as const

const mon = computed(() => vs.state.value[props.side])
const r = computed(() => vs.resolved(props.side))
// 포켓몬 검색: 메가 폼도 이름으로 고를 수 있게 (고르면 원종 + 메가스톤, composables/useVs.ts setSpecies)
const speciesIds = computed(() => [
  ...reg.selectableSpecies.value,
  ...Object.values(gd.data.value?.pokemon || {})
    .filter((p) => p.mega && reg.isAllowed(p.id))
    .map((p) => p.id),
])
// 메가스톤을 지니고 메가진화를 켜 두었으면 검색칸에 메가 폼 이름
const pickedId = computed(() =>
  r.value?.megaId && mon.value.megaOn ? r.value.megaId : mon.value.slot.species,
)
// 결정력 표시용 (방어 측과 무관)
const field = computed(() => vsFieldState(vs.state.value.field))
const shownTypes = computed(() =>
  r.value ? typesInWeather(r.value.species, r.value.ability, field.value.weather ?? '') : [],
)
// 이 포켓몬이 포켓몬 챔피언스에서 배우는 기술 중 공격 기술만 (변화기는 데미지가 없음)
const attackMoves = computed(() =>
  gd.learnset(mon.value.slot.species).filter((id) => {
    const m = gd.move(id)
    return !!m && m.category !== 'status'
  }),
)
// 사용률 통계의 기술별 채용률 (VsUsageHints 와 같은 통계: 지금 폼, 메가 폼이 통계에 없으면 원종)
// → 기술 목록에서 많이 쓴 기술이 맨 위에
const moveUsage = computed(() => {
  const p = pickUsageTable(gd.usageMeta(kind.value), reg.active.value?.id)
  const table = p && gd.usageTable(kind.value, p.reg)
  const cur = r.value
  if (!table || !cur) return null
  const shown = (cur.isMega ? table.pokemon[cur.species.id] : null) ?? table.pokemon[cur.base.id]
  return shown?.moveUsage ?? null
})
// 쓰러진 같은 편 수 입력이 필요한 경우 (성묘, 총대장)
const usesFainted = computed(
  () =>
    !!r.value &&
    (mon.value.slot.moves[0] === 'lastrespects' ||
      calc.attackForm(r.value).ability === 'supremeoverlord'),
)
const spValid = computed(() => isSpValid(mon.value.slot.sp))
const step = (k: BoostKey, d: number) => {
  mon.value.boosts[k] = clampBoost(mon.value.boosts[k] + d)
}
const natureClass = (k: StatKey) => {
  const n = r.value?.nature
  return n?.plus === k ? 'up' : n?.minus === k ? 'down' : ''
}
// 내구 지수 = HP × 방어 / 0.411 + 특성·도구 보정. 날씨·필드·상태이상·HP 는 이 화면에서 고른 값 (데미지 결과와 같은 조건, 랭크 제외)
const bulkLabel = useBulkLabel()
const bulk = computed(() => {
  const c =
    r.value &&
    calc.combatant(r.value, {
      status: mon.value.status,
      hp: hpFromPct(r.value.stats.hp, mon.value.hpPct),
    })
  const value = (x: Combatant, k: 'def' | 'spd') => bulkValue(x, k, field.value)
  return { def: bulkLabel(c, 'def', value), spd: bulkLabel(c, 'spd', value) }
})
</script>

<style scoped>
.boosted {
  color: var(--accent-2);
}
.vs-mon {
  position: relative;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
/* 왼쪽·오른쪽 구분 (결과 칸과 같은 색) */
.vs-mon::before {
  content: '';
  position: absolute;
  inset: 0 0 auto 0;
  height: 3px;
  background: var(--mine);
}
.vs-mon.right::before {
  background: var(--opp);
}
.vs-mon.empty::before {
  opacity: 0.4;
}
.head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.head-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.head-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-height: 26px;
}
.mega-switch {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: 4px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.row3 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.wide {
  grid-column: 1 / -1;
}
.fld {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.times-hit {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}
.stats {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.stat-row {
  display: grid;
  grid-template-columns: 52px 44px minmax(0, 1fr) 58px 44px 92px;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.stat-row.section-label {
  font-size: 11px;
}
.ta-right {
  text-align: right;
}
.ta-center {
  text-align: center;
}
.stat-name {
  font-weight: 700;
  color: var(--text-2);
}
.base {
  color: var(--text-3);
}
.sp-head {
  grid-column: span 2;
}
.sp {
  padding: 3px 6px;
}
.sp-range {
  min-width: 0;
  width: 100%;
  accent-color: var(--accent-2);
}
.actual {
  font-weight: 800;
  text-align: right;
}
.actual.up {
  color: var(--nature-up);
}
.actual.down {
  color: var(--nature-down);
}
.rank {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
}
.rank-val {
  min-width: 24px;
  text-align: center;
  font-weight: 800;
  color: var(--text-3);
}
.rank.on .rank-val {
  color: var(--accent-2);
}
.rb {
  appearance: none;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  border: 1px solid var(--line);
  background: var(--faint);
  color: var(--text-2);
  font: inherit;
  font-weight: 800;
  line-height: 1;
  cursor: pointer;
}
.rb:hover:not(:disabled) {
  border-color: var(--line-strong);
  color: var(--text);
}
.rb:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.sp-total {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 2px 10px;
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-3);
}
.cond {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
}
.hp-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.hp-range {
  flex: 1;
  min-width: 0;
  accent-color: var(--accent-2);
}
.hp-val {
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
@media (max-width: 520px) {
  /* 휴대폰: 슬라이더는 빼고 숫자 입력만 */
  .stat-row {
    grid-template-columns: 44px 40px minmax(44px, 1fr) 36px 86px;
    gap: 5px;
  }
  .sp-range {
    display: none;
  }
  .sp-head {
    grid-column: auto;
  }
}
</style>
