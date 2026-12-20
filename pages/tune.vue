<!--
  세부조정: 내 포켓몬 하나를 사용률 상위 포켓몬들(가장 많이 쓴 배치)과 견주어 본다.
  공격 = 내 기술 → 상대 (몇 타에 잡히나), 내구 = 상대 주력기(채용률 33% 이상 공격기) → 나 (몇 번 버티나),
  결정력·내구 순 = 상대 + 나를 결정력/물리·특수내구 순으로 (투자 단계 범위, components/tune/RankList.vue).
  배분·성격·도구를 고치면 바로 다시 계산. 상태·계산: composables/useTune.ts, 분류: utils/tune.ts
-->
<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">{{ t('tune.title') }}</h1>
        <p class="page-sub">
          {{ t('tune.sub', { n: TUNE_TOP_N, share: Math.round(MAIN_MOVE_SHARE * 100) }) }}
        </p>
      </div>
    </div>

    <div class="tune-layout">
      <!-- 왼쪽: 내 포켓몬 -->
      <aside class="left fit-scroll">
        <section v-if="party.length" class="panel panel-pad load">
          <span class="section-label">{{ t('tune.fromParty') }}</span>
          <div class="chip-row">
            <button
              v-for="p in party"
              :key="p.i"
              type="button"
              class="chip party-chip"
              :class="{ active: state.from === p.i }"
              :title="gd.name('pokemon', p.species)"
              @click="tune.load(p.i)"
            >
              <UiPokeSprite :id="p.species" :size="28" />
            </button>
          </div>
          <button
            v-if="state.from != null && mine.slots.value[state.from]?.species"
            type="button"
            class="btn btn-sm"
            @click="tune.saveBack()"
          >
            {{ t('tune.saveBack', { n: state.from + 1 }) }}
          </button>
        </section>
        <TeamSlotEditor
          v-model:slot="state.slot"
          v-model:mega-on="state.megaOn"
          v-model:alt-on="state.altOn"
          :index="0"
          :species-ids="reg.selectableSpecies.value"
          usage-hints
        />
      </aside>

      <!-- 오른쪽: 사용률 상위와 견준 결과 -->
      <section class="right fit-scroll">
        <div class="toolbar">
          <div class="tab-row" role="tablist">
            <button
              v-for="k in TABS"
              :key="k"
              type="button"
              role="tab"
              class="tab-btn"
              :aria-selected="tab === k"
              :class="{ active: tab === k }"
              @click="tab = k"
            >
              {{ t('tune.tab.' + k) }}
            </button>
          </div>
          <TeamUsageKindToggle />
          <input
            v-model="query"
            type="search"
            class="field-input search"
            :placeholder="t('tune.search')"
            :aria-label="t('tune.search')"
          />
        </div>
        <TeamUsageSource />

        <!-- 계산 조건: 날씨·필드·공간 (양쪽) + 진영별 벽 -->
        <details class="panel panel-pad cond">
          <summary>
            <span class="section-label">{{ t('tune.cond.title') }}</span>
            <span class="cond-now muted">{{ condText || t('tune.cond.none') }}</span>
          </summary>
          <div class="cond-row">
            <span class="section-label">{{ t('weather.label') }}</span>
            <div class="chip-row">
              <button
                v-for="w in WEATHERS"
                :key="w"
                type="button"
                class="chip"
                :class="{ active: field.weather === w }"
                @click="field.weather = field.weather === w ? '' : w"
              >
                {{ t('weather.' + w) }}
              </button>
            </div>
          </div>
          <div class="cond-row">
            <span class="section-label">{{ t('terrain.label') }}</span>
            <div class="chip-row">
              <button
                v-for="tr in TERRAINS"
                :key="tr"
                type="button"
                class="chip"
                :class="{ active: field.terrain === tr }"
                @click="field.terrain = field.terrain === tr ? '' : tr"
              >
                {{ t('terrain.' + tr) }}
              </button>
            </div>
          </div>
          <div class="cond-row">
            <span class="section-label">{{ t('room.label') }}</span>
            <div class="chip-row">
              <button
                v-for="rm in TUNE_ROOMS"
                :key="rm"
                type="button"
                class="chip"
                :class="{ active: field.rooms[rm] }"
                @click="field.rooms[rm] = !field.rooms[rm]"
              >
                {{ t('room.' + rm) }}
              </button>
            </div>
          </div>
          <!-- 진영별: 벽·순풍 · 랭크 · 상태이상 (상대 쪽은 상대 전원에게) -->
          <div v-for="sd in SIDES" :key="sd" class="side-block">
            <h4 class="side-title">{{ t('tune.cond.' + sd) }}</h4>
            <div class="cond-row">
              <span class="section-label">{{ t('tune.cond.screens') }}</span>
              <div class="chip-row">
                <button
                  v-for="sc in TUNE_SCREENS"
                  :key="sc"
                  type="button"
                  class="chip"
                  :class="{ active: field[sd][sc] }"
                  @click="field[sd][sc] = !field[sd][sc]"
                >
                  {{ t('side.' + sc) }}
                </button>
                <button
                  type="button"
                  class="chip"
                  :class="{ active: field.tailwind[sd] }"
                  @click="field.tailwind[sd] = !field.tailwind[sd]"
                >
                  {{ t('side.tailwind') }}
                </button>
              </div>
            </div>
            <TuneRankStatus v-model:ranks="field.ranks[sd]" v-model:status="field.status[sd]" />
            <p v-if="sd === 'opp' && field.status.opp" class="muted cond-hint">
              {{ t('tune.cond.oppStatusHint') }}
            </p>
          </div>
        </details>

        <UiPageLoading v-if="tune.opps.value === undefined" />
        <p v-else-if="!tune.opps.value" class="muted note">{{ t('tune.noStats') }}</p>
        <p v-else-if="!tune.me.value" class="muted note">{{ t('tune.empty') }}</p>
        <TuneRankList v-else-if="tab === 'rank'" :query="query" @edit="openEdit" />
        <p v-else-if="tab === 'attack' && !tune.myMoves.value.length" class="muted note">
          {{ t('tune.noMoves') }}
        </p>
        <template v-else>
          <!-- 요약: 상대마다 가장 강한 칸 기준. 누르면 그 결과만 -->
          <div class="summary">
            <span class="section-label">{{ t('tune.summary.' + tab) }}</span>
            <div class="chip-row">
              <button
                v-for="b in KO_BUCKETS"
                :key="b"
                type="button"
                class="chip bucket"
                :class="[b, { active: bucket === b }]"
                :aria-pressed="bucket === b"
                @click="bucket = bucket === b ? null : b"
              >
                {{ bucketLabel(b) }} <b class="num">{{ counts[b] }}</b>
              </button>
            </div>
          </div>
          <div class="sort-row">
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

          <!-- 스피드: 내 실전 스피드 + 빠름/느림 색 (직접 고를 수 있음) -->
          <div class="speed-row">
            <span class="section-label" :title="t('tune.speed.hint')">{{
              t('tune.speed.label')
            }}</span>
            <span class="muted">{{ t('tune.speed.mine') }}</span>
            <b class="num">{{ tune.mySpeed.value }}</b>
            <label v-for="k in SPEED_KEYS" :key="k" class="color-pick">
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

          <div class="table-wrap panel">
            <table class="tune-table">
              <thead>
                <tr>
                  <th class="num">#</th>
                  <th>{{ t('tune.opp') }}</th>
                  <template v-if="tab === 'attack'">
                    <th v-for="m in tune.myMoves.value" :key="m">
                      <span class="move-head">
                        <UiTypeBadge :type="gd.move(m)!.type" small />
                        {{ gd.name('moves', m) }}
                      </span>
                    </th>
                  </template>
                  <th v-else>{{ t('tune.mainMoves') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in visible" :key="row.row.opp.id">
                  <td class="num rank">{{ row.row.opp.rank }}</td>
                  <td class="opp">
                    <div class="opp-head">
                      <UiPokeSprite :id="row.row.opp.r.species.id" :size="32" />
                      <div class="opp-text">
                        <span class="opp-name"
                          >{{ gd.name('pokemon', row.row.opp.r.species.id) }}
                          <span v-if="row.row.opp.edited" class="edited">{{
                            t('tune.edit.edited')
                          }}</span></span
                        >
                        <span class="opp-set muted">
                          <UiItemIcon
                            v-if="row.row.opp.slot.item"
                            :id="row.row.opp.slot.item"
                            :size="16"
                          />
                          {{ setText(row.row.opp) }}
                        </span>
                      </div>
                      <TuneSpeedBadge
                        class="speed"
                        :speed="row.row.speed"
                        :mine="tune.mySpeed.value"
                      />
                      <button
                        type="button"
                        class="btn btn-sm edit-btn"
                        :title="t('tune.edit.button')"
                        @click="openEdit(row.row.opp)"
                      >
                        {{ t('tune.edit.button') }}
                      </button>
                    </div>
                  </td>
                  <template v-if="tab === 'attack'">
                    <td
                      v-for="(c, k) in row.row.attack"
                      :key="k"
                      :class="{ best: c && c === row.best }"
                    >
                      <UiDamageCell :cell="c" brief />
                    </td>
                  </template>
                  <td v-else>
                    <div class="def-grid">
                      <div
                        v-for="d in row.row.defense"
                        :key="d.move.id"
                        class="def-move"
                        :class="{ best: d.cell && d.cell === row.best }"
                      >
                        <span class="def-name">
                          <UiTypeBadge :type="gd.move(d.move.id)!.type" small />
                          {{ gd.name('moves', d.move.id) }}
                          <span class="muted share num">{{ Math.round(d.move.share * 100) }}%</span>
                        </span>
                        <UiDamageCell :cell="d.cell" brief />
                      </div>
                      <span v-if="row.row.immune.length" class="muted immune-note">{{
                        t('tune.immuneMoves', { moves: moveNames(row.row.immune) })
                      }}</span>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
            <div ref="sentinel" />
            <p v-if="!shown.length" class="muted note">{{ t('tune.noMatch') }}</p>
          </div>

          <!-- 내구: 계산에서 뺀 상대 (조정 무의미 / 받을 주력기 없음) -->
          <template v-if="tab === 'defense'">
            <section v-for="g in excludedGroups" :key="g.key" class="panel panel-pad excluded">
              <h3 class="section-label">
                {{ t('tune.excluded.' + g.key, { n: g.rows.length }) }}
              </h3>
              <p class="muted ex-hint">{{ t('tune.excluded.' + g.key + 'Hint') }}</p>
              <ul class="ex-list">
                <li v-for="r in g.rows" :key="r.opp.id" class="ex-item">
                  <UiPokeSprite :id="r.opp.r.species.id" :size="28" />
                  <span class="opp-name">{{ gd.name('pokemon', r.opp.r.species.id) }}</span>
                  <span class="muted">{{ excludedMoves(g.key, r) }}</span>
                </li>
              </ul>
            </section>
          </template>
        </template>
      </section>
    </div>
    <TuneOppEditor :id="editId" v-model:open="editOpen" :tab="tab === 'rank' ? 'defense' : tab" />
  </div>
</template>

<script setup lang="ts">
import { useIncremental } from '~/composables/useIncremental'
import { useTune, type TuneOpp, type TuneRow } from '~/composables/useTune'
import type { Terrain, Weather } from '~/utils/types'
import {
  rankText,
  TUNE_ROOMS,
  TUNE_SCREENS,
  type MainMove,
  compareKo,
  countBuckets,
  koBucket,
  KO_BUCKETS,
  MAIN_MOVE_SHARE,
  strongest,
  TUNE_TOP_N,
  type KoBucket,
} from '~/utils/tune'
import type { Cell } from '~/composables/useTeamCalc'

definePageMeta({ fit: true })

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const gd = useGameData()
const reg = useRegulation()
const mine = useTeam('mine')
const tune = useTune()
const state = tune.state
const field = computed(() => state.value.field)

// ── 계산 조건 ─────────────
const WEATHERS: Weather[] = ['sun', 'rain', 'sand', 'snow', 'harshsun', 'heavyrain', 'strongwinds']
const TERRAINS: Terrain[] = ['electric', 'grassy', 'misty', 'psychic']
const SIDES = ['mine', 'opp'] as const
// 켜진 조건 한 줄 (접었을 때)
const condText = computed(() => {
  const f = field.value
  const sideText = (sd: (typeof SIDES)[number]) => {
    const on = [
      ...TUNE_SCREENS.filter((sc) => f[sd][sc]).map((sc) => t('side.' + sc)),
      f.tailwind[sd] && t('side.tailwind'),
      rankText(f.ranks[sd], (k) => t('stat.' + k)),
      f.status[sd] && t('status.' + f.status[sd]),
    ].filter(Boolean)
    return on.length ? `${t('tune.cond.' + sd)}: ${on.join('·')}` : ''
  }
  return [
    f.weather && t('weather.' + f.weather),
    f.terrain && t('terrain.' + f.terrain),
    ...TUNE_ROOMS.filter((rm) => f.rooms[rm]).map((rm) => t('room.' + rm)),
    sideText('mine'),
    sideText('opp'),
  ]
    .filter(Boolean)
    .join(' · ')
})

// 파티의 포켓몬 (불러오기 칩)
const party = computed(() =>
  mine.slots.value.flatMap((s, i) => (s.species ? [{ i, species: s.species }] : [])),
)

const TABS = ['attack', 'defense', 'rank'] as const
type Tab = (typeof TABS)[number]
const tab = computed<Tab>({
  get: () => (TABS.includes(route.query.tab as Tab) ? (route.query.tab as Tab) : 'attack'),
  set: (v) => router.replace({ query: { ...route.query, tab: v } }),
})
const SORTS = ['rank', 'result', 'speed'] as const
const sort = ref<(typeof SORTS)[number]>('rank')
const query = ref('')
const bucket = ref<KoBucket | null>(null)
watch(tab, () => (bucket.value = null))

// 내구에서 계산에서 빼는 상대: 어떤 배분으로도 확정 1타인 주력기가 있음(조정 무의미) /
// 받을 주력기가 없음(주력기 없음·전부 나에게 무효)
const isMeaningless = (row: TuneRow) => row.defense.some((d) => d.unavoidable)
const isNoThreat = (row: TuneRow) => !row.defense.length
const excludedGroups = computed(() =>
  [
    { key: 'meaningless', rows: tune.rows.value.filter(isMeaningless) },
    { key: 'noThreat', rows: tune.rows.value.filter(isNoThreat) },
  ].filter((g) => g.rows.length),
)
const counted = computed(() =>
  tab.value === 'attack'
    ? tune.rows.value
    : tune.rows.value.filter((r) => !isMeaningless(r) && !isNoThreat(r)),
)
const moveNames = (ms: readonly MainMove[]) => ms.map((m) => gd.name('moves', m.id)).join(', ')
const excludedMoves = (key: string, r: TuneRow) =>
  key === 'meaningless'
    ? moveNames(r.defense.filter((d) => d.unavoidable).map((d) => d.move))
    : r.immune.length
      ? t('tune.immuneMoves', { moves: moveNames(r.immune) })
      : t('tune.noMain')

// 상대마다 가장 강한 칸 (공격 = 내 기술 중 가장 잘 잡는 것, 내구 = 상대 주력기 중 가장 아픈 것)
const withBest = computed(() =>
  counted.value.map((row: TuneRow) => ({
    row,
    best: strongest<Cell>(tab.value === 'attack' ? row.attack : row.defense.map((d) => d.cell)),
  })),
)
const counts = computed(() => countBuckets(withBest.value.map((r) => r.best)))
const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  const list = withBest.value.filter(
    (r) =>
      (!bucket.value || koBucket(r.best) === bucket.value) &&
      (!q ||
        gd.name('pokemon', r.row.opp.r.species.id).toLowerCase().includes(q) ||
        r.row.opp.id.includes(q)),
  )
  if (sort.value === 'result') return [...list].sort((a, b) => compareKo(a.best, b.best))
  // 스피드 순: 실전 스피드가 빠른 상대부터 (동속은 사용률 순)
  if (sort.value === 'speed') return [...list].sort((a, b) => b.row.speed - a.row.speed)
  return list
})
const { visible, sentinel } = useIncremental(shown, 40)

const bucketLabel = (b: KoBucket) =>
  b === 'none' ? t('tune.none.' + tab.value) : t('tune.bucket.' + b)

// ── 스피드 색 ─────────────
const SPEED_KEYS = ['faster', 'slower'] as const
// 색 고르기 칸의 처음 값: 지금 테마의 토큰 색 (테마를 바꾸면 다시 읽음)
const theme = useThemeMode()
const themeColor = (k: (typeof SPEED_KEYS)[number]) => {
  void theme.value
  if (!import.meta.client) return '#000000'
  return getComputedStyle(document.documentElement)
    .getPropertyValue('--speed-' + k)
    .trim()
}

// ── 상대 조정 (다이얼로그) ─────────────
const editOpen = ref(false)
const editId = ref<string | null>(null)
const openEdit = (opp: TuneOpp) => {
  tune.editOpp(opp)
  editId.value = opp.id
  editOpen.value = true
}

// 상대 배치 한 줄: 특성 · 성격 · 능력 포인트 (+ 이 상대만 따로 정한 랭크·상태이상)
const setText = (o: TuneOpp) =>
  [
    gd.name('abilities', o.r.ability),
    gd.name('natures', o.slot.nature),
    (['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const).map((s) => o.slot.sp[s]).join('/'),
    o.edited?.ranks && rankText(o.edited.ranks, (k) => t('stat.' + k)),
    o.edited?.status && t('status.' + o.edited.status),
  ]
    .filter(Boolean)
    .join(' · ')
</script>

<style scoped>
.tune-layout {
  display: grid;
  /* 왼쪽(내 포켓몬 입력)은 1, 오른쪽(표)은 2 — 넓은 화면에서 왼쪽이 고정 폭으로 남지 않게 */
  grid-template-columns: minmax(360px, 1fr) minmax(0, 2fr);
  gap: 12px;
  align-items: start;
}
.left {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.load {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.party-chip {
  padding: 2px 4px;
}
.right {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.search {
  width: min(240px, 100%);
  margin-left: auto;
}
.summary,
.sort-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}
.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.speed-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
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
.bucket b {
  margin-left: 4px;
}
.note {
  margin: 12px 0;
}
.cond summary {
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
}
.cond-now {
  font-size: 12px;
}
.cond-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin-top: 8px;
}
.cond-row > .section-label {
  min-width: 5em;
}
.side-block {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--line-soft);
}
.side-title {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
}
.cond-hint {
  margin: 4px 0 0;
  font-size: 11px;
}
.immune-note {
  align-self: center;
  font-size: 11px;
}
.excluded {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.excluded h3 {
  margin: 0;
}
.ex-hint {
  margin: 0;
  font-size: 11px;
}
.ex-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  font-size: 12px;
}
.ex-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.table-wrap {
  overflow-x: auto;
  padding: 4px;
}
.tune-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.tune-table th {
  text-align: left;
  font-weight: 600;
  color: var(--text-2);
  padding: 6px;
  border-bottom: 1px solid var(--line-soft);
  white-space: nowrap;
}
.tune-table td {
  padding: 4px 6px;
  border-bottom: 1px solid var(--line-soft);
  vertical-align: middle;
}
.rank {
  color: var(--text-3);
  width: 2.5em;
}
.move-head,
.def-name {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.opp {
  /* 내용만큼만 (남는 폭은 기술 칸으로) */
  width: 1%;
  white-space: nowrap;
}
.edited {
  margin-left: 4px;
  font-size: 10px;
  font-weight: 600;
  color: var(--accent-text);
}
.speed {
  margin-left: auto;
}
.edit-btn {
  padding: 2px 8px;
  font-size: 11px;
}
.opp-head {
  display: flex;
  align-items: center;
  gap: 6px;
}
.opp-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.opp-name {
  font-weight: 600;
}
.opp-set {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
}
td.best,
.def-move.best {
  background: var(--hover);
}
.def-grid {
  display: grid;
  /* 행마다 기술 칸의 세로줄을 맞춤: 한 줄에 최대 4칸(넘으면 다음 줄), 좁으면 칸 수를 줄임 */
  grid-template-columns: repeat(auto-fill, minmax(max(150px, 22%), 1fr));
  gap: 4px 8px;
  /* 기술 칸 안쪽 여백만큼 당겨 머리글과 왼쪽을 맞춤 */
  margin: 0 -4px;
}
.def-move {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 2px 4px;
  border-radius: 4px;
}
.share {
  font-size: 11px;
}
@media (max-width: 900px) {
  .tune-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (min-width: 1400px) and (min-height: 700px) {
  .tune-layout {
    flex: 1;
    min-height: 0;
    align-items: stretch;
  }
}
</style>
