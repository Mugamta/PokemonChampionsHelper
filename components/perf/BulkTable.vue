<!--
  성능표 · 내구: 포켓몬마다 물리/특수 내구 지수 (H × B(D) / 0.411, 파티 화면과 같은 식)를
  무투자 / H32 / H32+B(D)32 / H32+B(D)32 성격 보정 네 가지로. 방어·특방 랭크 선택.
  스스로 켤 수 있는 특성 보정(퍼코트·모래날림·이상한비늘+화염구슬 등)은 줄을 따로, 돌격조끼는 체크. 계산: utils/perfTable.ts bulkRows
-->
<template>
  <section class="panel panel-pad perf-panel">
    <div class="opts">
      <div class="chip-row">
        <PerfRankStep v-model="rank" :label="t('perf.bulk.rank')" />
        <label class="check">
          <input v-model="withAbility" type="checkbox" />
          {{ t('perf.bulk.ability') }}
        </label>
        <label class="check">
          <input v-model="vest" type="checkbox" />
          {{ gd.name('items', 'assaultvest') }}
        </label>
        <span class="spacer" />
        <span class="muted small">{{ t('perf.count', { n: rows.length }) }}</span>
      </div>
    </div>

    <div class="perf-scroll">
      <table class="perf-table">
        <thead>
          <tr>
            <th class="rk" rowspan="2">#</th>
            <th rowspan="2">{{ t('perf.col.mon') }}</th>
            <th v-for="side in SIDES" :key="side" colspan="4" class="group" :class="side">
              {{ t('perf.bulk.' + side) }}
            </th>
          </tr>
          <tr>
            <template v-for="side in SIDES" :key="side">
              <th v-for="(c, k) in BULK_CFGS" :key="c" class="num-col" :class="{ first: k === 0 }">
                <button
                  type="button"
                  class="sort"
                  :class="{ active: sort.side === side && sort.k === k }"
                  @click="sort = { side, k }"
                >
                  {{ t('perf.bulk.cfg.' + side + '.' + c) }}<span class="arrow">▼</span>
                </button>
              </th>
            </template>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in visible" :key="row.key">
            <td class="rk num">{{ i + 1 }}</td>
            <td>
              <div class="mon">
                <PerfMonCell :mon="row.mon" />
                <span v-if="row.r.ability" class="tag" :title="gd.text('abilities', row.r.ability)">
                  {{ gd.name('abilities', row.r.ability)
                  }}<template v-if="row.r.item"> + {{ gd.name('items', row.r.item) }}</template>
                </span>
              </div>
            </td>
            <template v-for="side in SIDES" :key="side">
              <td
                v-for="(v, k) in row.r[side]"
                :key="k"
                class="num"
                :class="{ active: sort.side === side && sort.k === k, first: k === 0 }"
              >
                {{ v.toLocaleString() }}
              </td>
            </template>
          </tr>
        </tbody>
      </table>
      <p v-if="!rows.length" class="muted empty">{{ t('perf.empty') }}</p>
      <div ref="sentinel" />
    </div>
    <p class="note muted">{{ t('perf.bulk.note') }}</p>
  </section>
</template>

<script setup lang="ts">
import type { PerfMon } from '~/composables/usePerfList'
import { useIncremental } from '~/composables/useIncremental'
import { BULK_CFGS, bulkRows } from '~/utils/perfTable'

const props = defineProps<{ mons: PerfMon[]; match: ((id: string) => boolean) | null }>()
const { t } = useI18n()
const gd = useGameData()

const SIDES = ['phys', 'spec'] as const
const rank = ref(0)
const withAbility = ref(true) // 특성 보정 줄 보이기
const vest = ref(false) // 돌격조끼
const sort = ref<{ side: (typeof SIDES)[number]; k: number }>({ side: 'phys', k: 2 })

const rows = computed(() => {
  const { side, k } = sort.value
  return props.mons
    .filter((m) => !props.match || props.match(m.id))
    .flatMap((m) =>
      bulkRows(m.form, rank.value, vest.value)
        .filter((r) => withAbility.value || !r.ability)
        .map((r) => ({ key: `${m.id}|${r.ability}`, mon: m, r })),
    )
    .sort((a, b) => b.r[side][k]! - a.r[side][k]!)
})
const { visible, sentinel } = useIncremental(rows)
</script>

<style scoped>
.mon {
  display: flex;
  align-items: center;
  gap: 8px;
}
.tag {
  font-size: 10px;
  font-weight: 700;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--well);
  color: var(--accent-2);
  white-space: nowrap;
}
th.group {
  text-align: center;
  border-bottom: 1px solid var(--line-soft);
}
th.first,
td.first {
  border-left: 1px solid var(--line);
}
</style>
