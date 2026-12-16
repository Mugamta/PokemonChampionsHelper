<!--
  세부조정 "결정력·내구 순" 탭: 사용률 상위 상대 + 내 포켓몬을 결정력 / 물리내구 / 특수내구 순으로 한 목록에.
  상대 값은 타입 상성까지 넣은 실질 값 (결정력 = 나에게 들어가는 배율을 곱함, 내구 = 내 기준 기술로 환산 — useTune ranking).
  줄마다 투자 단계(최소 = 무투자 ~ 최대 = 32 + ↑성격) 범위 막대 + 지금 배치 값(점) + 내 지금 값(세로선).
  계산: useTune().ranking, 단계·정렬: utils/tune.ts
-->
<template>
  <div class="rank-list">
    <div class="opt-row">
      <span class="section-label">{{ t('tune.rank.metric.label') }}</span>
      <button
        v-for="m in METRICS"
        :key="m"
        type="button"
        class="chip"
        :class="{ active: opt.metric === m }"
        @click="opt.metric = m"
      >
        {{ t('tune.rank.metric.' + m) }}
      </button>
      <template v-if="opt.metric === 'power'">
        <span class="sep" />
        <button
          v-for="c in CATS"
          :key="c"
          type="button"
          class="chip"
          :class="{ active: opt.cat === c }"
          @click="opt.cat = c"
        >
          {{ t('tune.rank.cat.' + c) }}
        </button>
      </template>
      <span class="sep" />
      <!-- 실질 값: 타입 상성 반영 (상대 줄) -->
      <button
        type="button"
        class="chip"
        :class="{ active: state.rankEffective }"
        :aria-pressed="state.rankEffective"
        :title="t('tune.rank.effectiveHint')"
        @click="state.rankEffective = !state.rankEffective"
      >
        {{ t('tune.rank.effective') }}
      </button>
    </div>
    <div class="opt-row">
      <span class="section-label">{{ t('tune.sort.label') }}</span>
      <button
        v-for="s in SORTS"
        :key="s"
        type="button"
        class="chip"
        :class="{ active: opt.sort === s }"
        @click="opt.sort = s"
      >
        {{ t('tune.rank.sort.' + s) }}
      </button>
    </div>
    <p class="muted hint">
      {{ t('tune.rank.hint.' + vsKey + modeKey) }}
    </p>
    <p class="muted hint">{{ t('tune.rank.dividerHint.' + vsKey + modeKey) }}</p>
    <div class="legend muted">
      <span class="lg"
        ><i class="lg-bar" />{{
          t('tune.rank.legend.range', { min: stepLabel(0), max: stepLabel(steps.length - 1) })
        }}</span
      >
      <span class="lg"><i class="lg-dot" />{{ t('tune.rank.legend.now') }}</span>
      <span v-if="myValue" class="lg"><i class="lg-me" />{{ t('tune.rank.legend.mine') }}</span>
    </div>

    <div class="table-wrap panel">
      <table class="rank-table">
        <thead>
          <tr>
            <th class="vs-col">{{ t('tune.rank.col.vs.' + vsKey) }}</th>
            <th class="num">#</th>
            <th>{{ t('tune.rank.col.mon') }}</th>
            <th v-if="opt.metric === 'power'">{{ t('tune.rank.col.move') }}</th>
            <th class="bar-col">{{ t('tune.rank.col.range') }}</th>
            <th class="num">{{ t('tune.rank.col.now') }}</th>
          </tr>
        </thead>
        <tbody>
          <template v-for="(row, i) in visible" :key="row.row.opp?.id ?? '@me'">
            <!-- 구분선 (그룹 머리): 이 줄부터 몇 타 -->
            <tr v-if="dividers.get(i)" class="divider" :class="dividers.get(i)">
              <td :colspan="opt.metric === 'power' ? 6 : 5">
                <span class="div-label">{{ dividerText(dividers.get(i)!) }}</span>
              </td>
            </tr>
            <tr :class="{ me: !row.row.opp }">
              <td class="vs-col">
                <template v-if="row.row.opp">
                  <UiDamageCell v-if="row.cell !== undefined" :cell="row.cell" brief />
                  <span v-if="row.vsMove" class="vs-move muted"
                    >{{ gd.name('moves', row.vsMove) }}
                    <span
                      v-if="row.eff != null && row.eff !== 1"
                      class="eff"
                      :class="effCls(row.eff)"
                      >×{{ row.eff }}</span
                    ></span
                  >
                </template>
              </td>
              <td class="num rank">
                <span class="pos">{{ i + 1 }}</span>
                <span v-if="row.row.opp" class="usage muted">{{
                  t('tune.rank.usageRank', { n: row.row.opp.rank })
                }}</span>
              </td>
              <td class="mon">
                <div class="mon-head">
                  <UiPokeSprite :id="row.row.r.species.id" :size="28" />
                  <span class="mon-name">
                    {{ gd.name('pokemon', row.row.r.species.id) }}
                    <span v-if="!row.row.opp" class="me-tag">{{ t('tune.rank.me') }}</span>
                    <span v-else-if="row.row.opp.edited" class="edited">{{
                      t('tune.edit.edited')
                    }}</span>
                  </span>
                  <UiItemIcon v-if="row.row.r.slot.item" :id="row.row.r.slot.item" :size="16" />
                  <button
                    v-if="row.row.opp"
                    type="button"
                    class="btn btn-sm edit-btn"
                    @click="emit('edit', row.row.opp)"
                  >
                    {{ t('tune.edit.button') }}
                  </button>
                </div>
              </td>
              <td v-if="opt.metric === 'power'" class="move">
                <span v-if="row.move" class="move-name">
                  <UiTypeBadge :type="gd.move(row.move)!.type" small />
                  {{ gd.name('moves', row.move) }}
                  <span
                    v-if="row.row.opp && row.eff != null && row.eff !== 1"
                    class="eff"
                    :class="effCls(row.eff)"
                    >×{{ row.eff }}</span
                  >
                </span>
              </td>
              <td class="bar-col">
                <div v-if="row.v" class="bar" :title="stepTitle(row.v)">
                  <span
                    class="range"
                    :style="{ left: pos(Math.min(...row.v.steps)), width: span(row.v.steps) }"
                  />
                  <span
                    v-for="(s, k) in row.v.steps.slice(1, -1)"
                    :key="k"
                    class="tick"
                    :style="{ left: pos(s) }"
                  />
                  <span class="dot" :style="{ left: pos(row.v.now) }" />
                  <span
                    v-if="myValue && row.row.opp"
                    class="me-line"
                    :style="{ left: pos(myValue) }"
                  />
                </div>
                <span v-if="row.v" class="range-text num muted"
                  >{{ fmt(Math.min(...row.v.steps)) }} ~ {{ fmt(Math.max(...row.v.steps)) }}</span
                >
                <span v-else class="muted">{{
                  row.cell?.immune ? t('common.immune') : t('tune.rank.noMove')
                }}</span>
              </td>
              <td class="num now">
                <b v-if="row.v">{{ fmt(row.v.now) }}</b>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
      <div ref="sentinel" />
      <p v-if="!shown.length" class="muted note">{{ t('tune.noMatch') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useIncremental } from '~/composables/useIncremental'
import { useTune, type TuneOpp, type TuneRankRow } from '~/composables/useTune'
import type { Cell } from '~/composables/useTeamCalc'
import {
  compareRank,
  dividerStarts,
  rankKey,
  type KoBucket,
  RANK_BULK_STEPS,
  RANK_POWER_STEPS,
  RANK_SORTS,
  type RankSort,
  type RankValue,
} from '~/utils/tune'

const props = defineProps<{ query: string }>()
const emit = defineEmits<{ edit: [opp: TuneOpp] }>()
const { t, locale } = useI18n()
const gd = useGameData()
const tune = useTune()
const state = tune.state
// 설명 문구: 실질 값(상성 반영)이면 '', 아니면 'Raw'
const modeKey = computed(() => (state.value.rankEffective ? '' : 'Raw'))

const METRICS = ['power', 'phys', 'spec'] as const
const CATS = ['all', 'physical', 'special'] as const
const SORTS = [...RANK_SORTS, 'usage'] as const
// 탭을 오가도 유지 (저장은 안 함)
const opt = useState('tune-rank-opt', () => ({
  metric: 'power' as (typeof METRICS)[number],
  cat: 'all' as (typeof CATS)[number],
  sort: 'now' as RankSort | 'usage',
}))

// 줄마다 지금 지표의 값 (결정력이면 그 분류에서 가장 높은 기술)
// cell = 지금 내 배치 기준 실제 결과 (결정력 = 그 기술 → 나, 내구 = 내 기술 중 가장 강한 것 → 상대, vsMove = 그 내 기술)
interface Shown {
  row: TuneRankRow
  v: RankValue | null
  move: string | null
  cell: Cell | null | undefined
  vsMove: string | null
  eff: number | null // 상성 배율 (값에 이미 곱해져 있음, 표시용)
}
const valueOf = (r: TuneRankRow): Shown => {
  const o = opt.value
  if (o.metric !== 'power') {
    const vs = r.vs?.[o.metric]
    const v = r.bulk[o.metric]
    return {
      row: r,
      v,
      move: null,
      cell: vs?.cell,
      vsMove: vs?.move ?? null,
      eff: v && 'eff' in v ? v.eff : (vs?.cell?.effectiveness ?? null),
    }
  }
  const p = r.power[o.cat]
  return {
    row: r,
    v: p,
    move: p?.move ?? null,
    cell: p ? r.vs?.power[o.cat] : undefined,
    vsMove: null,
    eff: p?.eff ?? null,
  }
}
const all = computed(() => tune.ranking.value.map(valueOf))
// 결과 칸 머리: 결정력 = 상대 기술 → 나, 내구 = 내 기술 → 상대
const vsKey = computed(() => (opt.value.metric === 'power' ? 'power' : 'bulk'))
const myValue = computed(() => all.value.find((x) => !x.row.opp)?.v?.now ?? null)

const shown = computed(() => {
  const q = props.query.trim().toLowerCase()
  const s = opt.value.sort
  const list = all.value.filter(
    (x) =>
      !x.row.opp ||
      !q ||
      gd.name('pokemon', x.row.r.species.id).toLowerCase().includes(q) ||
      x.row.opp.id.includes(q),
  )
  // 사용률 순: 나는 맨 위
  if (s === 'usage')
    return [...list].sort((a, b) => (a.row.opp?.rank ?? 0) - (b.row.opp?.rank ?? 0))
  return [...list].sort((a, b) => compareRank(a.v, b.v, s))
})
const { visible, sentinel } = useIncremental(shown, 40)

// ── 구분선 ─────────────
// 정렬 값(상대는 타입 상성까지 넣은 실질 값)으로 "몇 타" 를 분류해, 위에서부터 더 약한 분류가 처음 나오는 줄 앞에 머리줄.
// 사용률 순이면 없음. 줄마다 실제 결과(지금 배치)는 왼쪽 칸
const dividers = computed<Map<number, KoBucket>>(() => {
  const s = opt.value.sort
  if (s === 'usage') return new Map()
  const m = opt.value.metric
  return dividerStarts(
    shown.value.map((x) => (x.v ? tune.neutralKo(m, x.row, rankKey(x.v, s), x.move) : null)),
  )
})
// 내구 구분선에 쓰는 내 기준 기술 (그 쪽으로 받는 내 기술 중 결정력이 가장 높은 것)
const myMoveFor = computed(() => {
  const m = opt.value.metric
  return m === 'power' ? null : tune.rankRefMove(m)
})
// 배율 색: 나에게 불리하면 빨강 (결정력 = 상대 기술이 나에게 잘 들어감, 내구 = 내 기술이 상대에게 덜 들어감)
const effCls = (e: number) => (e > 1 === (opt.value.metric === 'power') ? 'bad' : 'good')
const dividerText = (b: KoBucket) => {
  const power = opt.value.metric === 'power'
  const ko = b === 'none' ? t('tune.none.' + (power ? 'defense' : 'attack')) : t('tune.bucket.' + b)
  return power
    ? t('tune.rank.divider.power', { ko })
    : t('tune.rank.divider.bulk', { ko, move: gd.name('moves', myMoveFor.value ?? '') })
}

// 막대 눈금: 보이는 목록 전체의 최댓값 기준
const scale = computed(() =>
  Math.max(1, ...shown.value.flatMap((x) => (x.v ? [...x.v.steps, x.v.now] : []))),
)
const pos = (v: number) => `${(v / scale.value) * 100}%`
const span = (steps: number[]) =>
  `${((Math.max(...steps) - Math.min(...steps)) / scale.value) * 100}%`
const fmt = (n: number) => n.toLocaleString(locale.value)

const steps = computed<readonly string[]>(() =>
  opt.value.metric === 'power' ? RANK_POWER_STEPS : RANK_BULK_STEPS,
)
const stepLabel = (i: number) => {
  const k = steps.value[i]!
  const m = opt.value.metric
  return m === 'power' ? t('perf.cfg.' + k) : t('perf.bulk.cfg.' + m + '.' + k)
}
const stepTitle = (v: RankValue) =>
  [
    ...v.steps.map((s, i) => `${stepLabel(i)}: ${fmt(s)}`),
    `${t('tune.rank.legend.now')}: ${fmt(v.now)}`,
  ].join('\n')
</script>

<style scoped>
.rank-list {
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
.sep {
  width: 1px;
  height: 18px;
  background: var(--line);
  margin: 0 4px;
}
.hint {
  margin: 0;
  font-size: 11px;
}
.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  font-size: 11px;
}
.lg {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.lg-bar {
  width: 22px;
  height: 6px;
  border-radius: 3px;
  background: var(--line-strong);
}
.lg-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text);
}
.lg-me {
  width: 2px;
  height: 12px;
  background: var(--mine);
}
.table-wrap {
  overflow-x: auto;
  padding: 4px;
}
.rank-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.rank-table th {
  text-align: left;
  font-weight: 600;
  color: var(--text-2);
  padding: 6px;
  border-bottom: 1px solid var(--line-soft);
  white-space: nowrap;
}
.rank-table td {
  padding: 4px 6px;
  border-bottom: 1px solid var(--line-soft);
  vertical-align: middle;
}
.vs-col {
  width: 1%;
  white-space: nowrap;
}
.eff {
  margin-left: 3px;
  font-size: 10px;
  font-weight: 700;
}
.eff.bad {
  color: var(--bad);
}
.eff.good {
  color: var(--good);
}
.vs-move {
  display: block;
  font-size: 10px;
}
tr.divider td {
  padding: 6px 6px 3px;
  border-bottom: 1px dashed var(--line-strong);
  background: var(--panel-2);
}
.div-label {
  font-size: 11px;
  font-weight: 700;
  color: var(--text-2);
}
tr.divider.sure1 .div-label {
  color: var(--ko-sure-text);
}
tr.me td {
  background: var(--hover);
}
.rank {
  width: 3em;
  white-space: nowrap;
}
.pos {
  display: block;
  font-weight: 700;
}
.usage {
  font-size: 10px;
}
.mon,
.move {
  width: 1%;
  white-space: nowrap;
}
.mon-head,
.move-name {
  display: flex;
  align-items: center;
  gap: 6px;
}
.mon-name {
  font-weight: 600;
}
.me-tag {
  margin-left: 4px;
  font-size: 10px;
  font-weight: 700;
  color: var(--mine);
}
.edited {
  margin-left: 4px;
  font-size: 10px;
  font-weight: 700;
  color: var(--accent-text);
}
.edit-btn {
  margin-left: auto;
  padding: 2px 8px;
  font-size: 11px;
}
.bar-col {
  min-width: 180px;
}
.bar {
  position: relative;
  height: 10px;
  border-radius: 5px;
  background: var(--panel-3);
}
.range {
  position: absolute;
  top: 0;
  bottom: 0;
  min-width: 2px;
  border-radius: 5px;
  background: var(--line-strong);
}
.tick {
  position: absolute;
  top: 1px;
  bottom: 1px;
  width: 1px;
  background: var(--text-3);
}
.dot {
  position: absolute;
  top: 50%;
  width: 10px;
  height: 10px;
  margin-left: -5px;
  border-radius: 50%;
  transform: translateY(-50%);
  background: var(--text);
  border: 1px solid var(--panel);
}
.me-line {
  position: absolute;
  top: -3px;
  bottom: -3px;
  width: 2px;
  margin-left: -1px;
  background: var(--mine);
}
.range-text {
  display: block;
  margin-top: 2px;
  font-size: 10px;
}
.now {
  white-space: nowrap;
}
.note {
  margin: 12px 0;
}
</style>
