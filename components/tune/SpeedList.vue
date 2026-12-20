<!--
  세부조정 "스피드 조정" 탭: 사용률 상위 상대 + 내 포켓몬을 실전 스피드 순으로 한 목록에.
  요약 칩 = 상대가 먼저 / 동속 / 내가 먼저 움직이는 수 (행동 순서 기준 — 트릭룸이면 느린 쪽이 먼저), 누르면 그것만.
  빠름/느림 색은 직접 고를 수 있음 (useTune().state.speedColors). 계산: useTune().mySpeed · oppSpeed, 비교: utils/tune.ts
-->
<template>
  <div class="speed-list">
    <div class="opt-row">
      <span class="section-label">{{ t('tune.speed.mine') }}</span>
      <b class="num my-speed">{{ mySpeed }}</b>
      <button
        v-for="o in ORDERS"
        :key="o"
        type="button"
        class="chip"
        :class="{ active: order === o }"
        :aria-pressed="order === o"
        @click="order = order === o ? null : o"
      >
        {{ t('tune.speed.' + o) }} <b class="num count">{{ counts[o] }}</b>
      </button>
    </div>
    <div class="opt-row">
      <span class="section-label">{{ t('tune.sort.label') }}</span>
      <button
        v-for="s in SORTS"
        :key="s"
        type="button"
        class="chip"
        :class="{ active: sort === s }"
        @click="sort = s"
      >
        {{ t('tune.sort.' + s) }}
      </button>
    </div>
    <div class="opt-row colors">
      <span class="section-label">{{ t('tune.speed.colors') }}</span>
      <label v-for="k in COLOR_KEYS" :key="k" class="color-pick">
        <input
          type="color"
          :value="state.speedColors[k] ?? themeColor(k)"
          :aria-label="t('tune.speed.' + k)"
          @input="state.speedColors[k] = ($event.target as HTMLInputElement).value"
        />
        {{ t('tune.speed.' + k) }}
      </label>
      <button
        v-if="state.speedColors.faster || state.speedColors.slower"
        type="button"
        class="btn btn-sm"
        @click="state.speedColors = { faster: null, slower: null }"
      >
        {{ t('tune.speed.resetColors') }}
      </button>
    </div>
    <p class="muted hint">{{ t('tune.speed.hint') }}</p>

    <div class="table-wrap panel">
      <table class="speed-table">
        <thead>
          <tr>
            <th class="num">#</th>
            <th>{{ t('tune.speed.label') }}</th>
            <TuneOppHead />
            <!-- 남는 폭 -->
            <th />
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in visible" :key="row.opp?.id ?? '@me'" :class="{ me: !row.opp }">
            <td class="num rank">{{ row.opp?.rank }}</td>
            <td class="spd"><TuneSpeedBadge :speed="row.speed" :mine="mySpeed" /></td>
            <TuneOppCell :opp="row.opp" @edit="emit('edit', $event)" />
            <td />
          </tr>
        </tbody>
      </table>
      <div ref="sentinel" />
      <p v-if="!shown.some((r) => r.opp)" class="muted note">{{ t('tune.noMatch') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useIncremental } from '~/composables/useIncremental'
import { useTune, type TuneOpp } from '~/composables/useTune'
import { moveOrderSign } from '~/utils/tune'

const props = defineProps<{ query: string }>()
const emit = defineEmits<{ edit: [opp: TuneOpp] }>()
const { t } = useI18n()
const gd = useGameData()
const tune = useTune()
const state = tune.state
const mySpeed = computed(() => tune.mySpeed.value ?? 0)

// ── 목록 ─────────────
const ORDERS = ['faster', 'tie', 'slower'] as const
type Order = (typeof ORDERS)[number]
const SORTS = ['speed', 'rank'] as const
const sort = ref<(typeof SORTS)[number]>('speed')
const order = ref<Order | null>(null)

interface SpeedRow {
  opp: TuneOpp | null // null = 내 포켓몬
  speed: number
  order: Order | null
}
const opps = computed<SpeedRow[]>(() =>
  (tune.opps.value ?? []).map((opp) => {
    const speed = tune.oppSpeed(opp)
    const sign = moveOrderSign(speed, mySpeed.value, state.value.field.rooms.trickroom)
    return { opp, speed, order: sign === 1 ? 'faster' : sign === -1 ? 'slower' : 'tie' }
  }),
)
const counts = computed(() => {
  const out: Record<Order, number> = { faster: 0, tie: 0, slower: 0 }
  for (const r of opps.value) if (r.order) out[r.order]++
  return out
})
// 내 줄은 검색·요약 칩과 상관없이 항상 보임 (사용률 순이면 맨 위)
const shown = computed<SpeedRow[]>(() => {
  const q = props.query.trim().toLowerCase()
  const list = opps.value.filter(
    ({ opp, order: o }) =>
      opp &&
      (!order.value || o === order.value) &&
      (!q || gd.name('pokemon', opp.r.species.id).toLowerCase().includes(q) || opp.id.includes(q)),
  )
  const all: SpeedRow[] = [{ opp: null, speed: mySpeed.value, order: null }, ...list]
  // 빠른 순 (동속은 사용률 순)
  return sort.value === 'speed' ? all.sort((a, b) => b.speed - a.speed) : all
})
const { visible, sentinel } = useIncremental(shown, 40)

// ── 색 ─────────────
const COLOR_KEYS = ['faster', 'slower'] as const
// 색 고르기 칸의 처음 값: 지금 테마의 토큰 색 (테마를 바꾸면 다시 읽음)
const theme = useThemeMode()
const themeColor = (k: (typeof COLOR_KEYS)[number]) => {
  void theme.value
  if (!import.meta.client) return '#000000'
  return getComputedStyle(document.documentElement)
    .getPropertyValue('--speed-' + k)
    .trim()
}
</script>

<style scoped>
.speed-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.opt-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
}
.my-speed {
  margin-right: 8px;
  font-size: 15px;
}
.count {
  margin-left: 4px;
}
.colors {
  font-size: 12px;
}
.color-pick {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}
.color-pick input {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--field-border);
  border-radius: 4px;
  background: none;
  cursor: pointer;
}
.hint {
  margin: 0;
  font-size: 11px;
}
.table-wrap {
  overflow-x: auto;
  padding: 4px;
}
.speed-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.speed-table th {
  text-align: left;
  font-weight: 600;
  color: var(--text-2);
  padding: 6px;
  border-bottom: 1px solid var(--line-soft);
  white-space: nowrap;
}
.speed-table td {
  padding: 4px 6px;
  border-bottom: 1px solid var(--line-soft);
  vertical-align: middle;
}
.rank {
  color: var(--text-3);
  width: 2.5em;
}
.spd {
  width: 1%;
  white-space: nowrap;
}
tr.me td {
  background: var(--hover);
}
.note {
  margin: 12px 0;
}
</style>
