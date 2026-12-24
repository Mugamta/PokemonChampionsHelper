<!--
  도움말 (배틀 규칙 정리). 왼쪽 목차에서 고른 섹션 하나만 보여 준다.
  문구는 i18n guide.sec.<id> = { title, intro?, items: [{ h: 이름표, p: [짧은 줄] }] }.
  줄 안의 기술·특성·도구·타입 이름은 토큰([m:thunderwave] 등, utils/guideText.ts)으로 적어 데이터의 공식 이름이 나온다.
  표는 게임 데이터·계산식으로 그린다: 상성표·타입 조합 배율·타입별 무효(types.chart), 랭크 배율, 우선도(moves).
  타입별 특징은 guide.typeNote.<type> / 날씨·필드는 guide.typeField.<type>.
  (앱 사용법은 pages/help.vue)
-->
<template>
  <div class="page doc">
    <div class="page-head">
      <div>
        <h1 class="page-title">{{ t('guide.title') }}</h1>
        <p class="page-sub">{{ t('guide.sub') }}</p>
      </div>
    </div>

    <div class="layout">
      <nav
        class="panel toc"
        role="tablist"
        :aria-label="t('guide.toc')"
        aria-orientation="vertical"
      >
        <template v-for="g in GROUPS" :key="g.id">
          <div class="toc-group" role="presentation">{{ t('guide.group.' + g.id) }}</div>
          <button
            v-for="id in g.sections"
            :id="'tab-' + id"
            :key="id"
            type="button"
            role="tab"
            class="toc-tab"
            :class="{ active: current === id }"
            :aria-selected="current === id"
            :aria-controls="current === id ? id : undefined"
            @click="select(id)"
          >
            {{ t('guide.sec.' + id + '.title') }}
          </button>
        </template>
      </nav>
      <!-- 좁은 화면: 목차 대신 고르기 상자 -->
      <select
        class="field-input toc-select"
        :value="current"
        :aria-label="t('guide.toc')"
        @change="select(($event.target as HTMLSelectElement).value as SectionId)"
      >
        <optgroup v-for="g in GROUPS" :key="g.id" :label="t('guide.group.' + g.id)">
          <option v-for="id in g.sections" :key="id" :value="id">
            {{ t('guide.sec.' + id + '.title') }}
          </option>
        </optgroup>
      </select>

      <section
        :id="current"
        :key="current"
        class="panel panel-pad"
        role="tabpanel"
        :aria-labelledby="'tab-' + current"
      >
        <h2 class="panel-title">{{ t('guide.sec.' + current + '.title') }}</h2>
        <p v-if="intro" class="intro"><GuideText :text="intro" :learned="learned" /></p>
        <GuideDefs :entries="entries" :learned="learned" :numbered="current === 'turnEnd'" />

        <!-- 급소 확률 / 랭크 배율 / 우선도 표 -->
        <table v-if="current === 'crit'" class="perf-table small-table">
          <thead>
            <tr>
              <th>{{ t('guide.critCol') }}</th>
              <th v-for="n in CRIT_STAGES" :key="n" class="num">{{ critLabel(n) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th>{{ t('guide.critChance') }}</th>
              <td v-for="n in CRIT_STAGES" :key="n" class="num">{{ critText(n) }}</td>
            </tr>
          </tbody>
        </table>
        <div v-if="current === 'ranks'" class="chart-scroll">
          <table class="perf-table rank-table">
            <thead>
              <tr>
                <th>{{ t('guide.rankCol') }}</th>
                <th v-for="n in RANKS" :key="n" class="num">{{ signed(n) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in RANK_ROWS" :key="r.key">
                <th>{{ t('guide.' + r.key) }}</th>
                <td v-for="n in RANKS" :key="n" class="num" :class="rankClass(n)">
                  {{ rankText(n, r.base) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <template v-if="current === 'order'">
          <h3 class="sub-title">{{ t('guide.prioTitle') }}</h3>
          <p class="hint muted">{{ t('guide.prioHint') }}</p>
          <table class="perf-table prio-table">
            <thead>
              <tr>
                <th>{{ t('guide.prioCol') }}</th>
                <th>{{ t('guide.prioMoves') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="g in priorities" :key="g.priority">
                <td class="num">{{ signed(g.priority) }}</td>
                <td>
                  <div class="prio-moves">
                    <GuideText
                      v-for="m in g.moves"
                      :key="m.id"
                      :text="`[m:${m.id}]`"
                      :learned="learned"
                    />
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </template>

        <!-- 타입 상성: 상성표 + 타입 조합 배율 -->
        <template v-if="current === 'types' && chart">
          <h3 class="sub-title">{{ t('guide.chartTitle') }}</h3>
          <p class="hint muted">{{ t('guide.chartHint') }}</p>
          <div class="chart-scroll">
            <table class="chart">
              <thead>
                <tr>
                  <th />
                  <th
                    v-for="d in TYPE_ORDER"
                    :key="d"
                    class="col-head"
                    :title="gd.name('types', d)"
                  >
                    <span class="col-type" :style="{ background: `var(--t-${d})` }">{{
                      short(d)
                    }}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="a in TYPE_ORDER" :key="a">
                  <th class="row-head"><UiTypeBadge :type="a" small /></th>
                  <td
                    v-for="d in TYPE_ORDER"
                    :key="d"
                    :class="cellClass(mult(a, [d]))"
                    :title="cellTitle(a, d)"
                  >
                    {{ cellText(mult(a, [d])) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3 class="sub-title">{{ t('guide.calcTitle') }}</h3>
          <p class="hint muted">{{ t('guide.calcHint') }}</p>
          <div class="pick">
            <button
              v-for="ty in TYPE_ORDER"
              :key="ty"
              type="button"
              class="pick-btn"
              :class="{ on: picked.includes(ty) }"
              :aria-pressed="picked.includes(ty)"
              @click="togglePick(ty)"
            >
              <UiTypeBadge :type="ty" small />
            </button>
          </div>
          <dl v-if="picked.length" class="calc">
            <div v-for="g in calcGroups" :key="g.m">
              <dt :class="cellClass(g.m)">×{{ fmt(g.m) }}</dt>
              <dd>
                <template v-if="g.types.length">
                  <UiTypeBadge v-for="ty in g.types" :key="ty" :type="ty" small />
                </template>
                <span v-else class="muted">{{ t('guide.calcNone') }}</span>
              </dd>
            </div>
          </dl>
        </template>

        <!-- 타입별 특징: 무효(상성표에서) + 문구 + 날씨·필드·공간 효과 -->
        <div v-if="current === 'typeNotes' && chart" class="perf-scroll">
          <table class="perf-table notes">
            <thead>
              <tr>
                <th>{{ t('guide.typeCol') }}</th>
                <th>{{ t('guide.immuneCol') }}</th>
                <th>{{ t('guide.notesCol') }}</th>
                <th>{{ t('guide.fieldCol') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="ty in TYPE_ORDER" :key="ty">
                <td><UiTypeBadge :type="ty" small /></td>
                <td>
                  <div class="immune">
                    <UiTypeBadge v-for="a in immuneTo(ty)" :key="a" :type="a" small />
                    <span v-if="!immuneTo(ty).length" class="muted">—</span>
                  </div>
                </td>
                <td>
                  <ul v-if="lines('guide.typeNote.' + ty).length" class="note-list">
                    <li v-for="(line, i) in lines('guide.typeNote.' + ty)" :key="i">
                      <GuideText :text="line" :learned="learned" />
                    </li>
                  </ul>
                  <span v-else class="muted">—</span>
                </td>
                <td>
                  <ul v-if="lines('guide.typeField.' + ty).length" class="note-list">
                    <li v-for="(line, i) in lines('guide.typeField.' + ty)" :key="i">
                      <GuideText :text="line" :learned="learned" />
                    </li>
                  </ul>
                  <span v-else class="muted">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { usePerfList } from '~/composables/usePerfList'
import { priorityGroups, rankMult } from '~/utils/guideText'
import { TYPE_ORDER } from '~/utils/typeCheck'
import type { Move, TypeId } from '~/utils/types'

const { t, te } = useI18n()
const gd = useGameData()
const { mons } = usePerfList()

const GROUPS = [
  { id: 'base', sections: ['stats', 'diff', 'stab', 'types', 'typeNotes'] },
  { id: 'state', sections: ['status', 'volatile', 'ranks', 'crit'] },
  { id: 'field', sections: ['weather', 'terrain', 'grounded', 'hazards'] },
  { id: 'flow', sections: ['order', 'turnEnd', 'damage', 'moves', 'doubles', 'mega'] },
] as const
type SectionId = (typeof GROUPS)[number]['sections'][number]
const SECTIONS: readonly SectionId[] = GROUPS.flatMap((g) => [...g.sections])

// ── 문구 ─────────────
const { lines, entries: entriesOf } = useDocText()
const entries = computed(() => entriesOf(`guide.sec.${current.value}.items`))
const intro = computed(() => {
  const key = `guide.sec.${current.value}.intro`
  return te(key) ? t(key) : ''
})

// ── 목차: 한 번에 한 섹션만, URL 해시(#types)로 링크 가능 ─────────────
const route = useRoute()
const router = useRouter()
const isSection = (v: string): v is SectionId => (SECTIONS as readonly string[]).includes(v)
const current = computed<SectionId>(() => {
  const h = route.hash.slice(1)
  return isSection(h) ? h : SECTIONS[0]!
})
const select = (id: SectionId) => {
  if (id === current.value) return
  router.replace({ hash: '#' + id })
  window.scrollTo({ top: 0 })
}

// ── 표 ─────────────
const signed = (n: number) => (n > 0 ? '+' + n : n < 0 ? '−' + -n : '0')
const CRIT_STAGES = [0, 1, 2, 3]
const critLabel = (n: number) => (n === 3 ? '+3 ~' : signed(n))
const critText = (n: number) => ['1/24', '1/8', '1/2'][n] ?? t('guide.critSure')
const RANKS = Array.from({ length: 13 }, (_, i) => i - 6)
const RANK_ROWS = [
  { key: 'rankMain', base: 2 },
  { key: 'rankAcc', base: 3 },
] as const
const rankText = (n: number, base: 2 | 3) => '×' + +rankMult(n, base).toFixed(2)
const rankClass = (n: number) => (n > 0 ? 'up' : n < 0 ? 'down' : '')
// 현재 레귤레이션 포켓몬이 배우는 기술 (도감 기술 탭과 같은 목록)
const learned = computed(() => new Set(mons.value.flatMap((m) => m.learnset)))
const priorities = computed(() =>
  priorityGroups([...learned.value].map((id) => gd.move(id)).filter((m): m is Move => !!m)),
)

// ── 상성 ─────────────
const chart = computed(() => gd.data.value?.types.chart ?? null)
const mult = (atk: TypeId, defs: TypeId[]) =>
  defs.reduce((p, d) => p * (chart.value?.[atk]?.[d] ?? 1), 1)
const fmt = (m: number) => (m === 0.5 ? '½' : m === 0.25 ? '¼' : String(m))
const cellText = (m: number) => (m === 1 ? '' : fmt(m))
const cellClass = (m: number) =>
  m === 0 ? 'm0' : m >= 4 ? 'm4' : m > 1 ? 'm2' : m <= 0.25 ? 'm025' : m < 1 ? 'm05' : 'm1'
const cellTitle = (a: TypeId, d: TypeId) =>
  t('guide.chartCell', {
    atk: gd.name('types', a),
    def: gd.name('types', d),
    m: mult(a, [d]),
  })
// 열 머리: 한/일은 앞 2글자, 영어는 3글자
const short = (ty: TypeId) => t(`guide.chartShort.${ty}`)

// 타입 조합 (최대 2개, 세 번째를 고르면 가장 먼저 고른 것을 뺌)
const picked = ref<TypeId[]>([])
const togglePick = (ty: TypeId) => {
  const p = picked.value
  picked.value = p.includes(ty) ? p.filter((x) => x !== ty) : [...p.slice(-1), ty]
}
const calcGroups = computed(() =>
  [4, 2, 0.5, 0.25, 0].map((m) => ({
    m,
    types: TYPE_ORDER.filter((a) => mult(a, picked.value) === m),
  })),
)

// 이 타입이 무효로 받는 공격 타입
const immuneTo = (ty: TypeId) => TYPE_ORDER.filter((a) => mult(a, [ty]) === 0)
</script>

<style scoped>
.doc {
  max-width: 1180px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.page-head {
  margin-bottom: 0;
}
.layout {
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}
.toc {
  position: sticky;
  top: 80px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 6px;
  max-height: calc(100vh - 100px);
  overflow-y: auto;
}
.toc-tab {
  appearance: none;
  border: 0;
  background: none;
  color: var(--text-2);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  text-align: left;
  padding: 5px 10px;
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
}
.toc-tab:hover {
  background: var(--hover);
  color: var(--text);
}
.toc-tab.active {
  background: var(--accent-2);
  color: var(--on-accent-2);
  font-weight: 700;
}
.toc-group {
  padding: 8px 10px 2px;
  color: var(--text-3);
  font-size: 11px;
  font-weight: 700;
}
.toc-group:first-child {
  padding-top: 4px;
}
.toc-select {
  display: none;
}
/* 좁은 화면: 목차 대신 고르기 상자 */
@media (max-width: 700px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .toc {
    display: none;
  }
  .toc-select {
    display: block;
  }
}
/* 주소의 #섹션으로 들어올 때 위쪽 고정 헤더에 가리지 않게 (맨 위로) */
section {
  scroll-margin-top: 260px;
}
.intro {
  margin: 0 0 4px;
  color: var(--text-2);
  line-height: 1.6;
  word-break: keep-all;
  overflow-wrap: anywhere;
}
.sub-title {
  margin: 16px 0 2px;
  font-size: 14px;
  font-weight: 800;
}
.hint {
  margin: 0 0 8px;
  font-size: 12px;
}
.chart-scroll {
  overflow-x: auto;
}
.chart {
  width: 100%;
  min-width: 700px;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 12px;
}
.chart thead th:first-child {
  width: 76px;
}
.chart th,
.chart td {
  border: 1px solid var(--line-soft);
  padding: 0;
}
.chart td {
  height: 26px;
  text-align: center;
  font-weight: 800;
}
.row-head {
  padding: 1px 4px !important;
  text-align: left;
}
.col-head {
  vertical-align: bottom;
}
.col-type {
  display: block;
  padding: 2px 0;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: clip;
}
.m4,
.m2 {
  color: var(--bad);
}
.m4 {
  background: color-mix(in srgb, var(--bad) 30%, transparent);
}
.m2 {
  background: color-mix(in srgb, var(--bad) 14%, transparent);
}
.m05,
.m025 {
  color: var(--good);
}
.m05 {
  background: color-mix(in srgb, var(--good) 14%, transparent);
}
.m025 {
  background: color-mix(in srgb, var(--good) 30%, transparent);
}
.m0 {
  color: var(--text-3);
  background: var(--hover);
}
.pick {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.pick-btn {
  appearance: none;
  border: 2px solid transparent;
  background: none;
  padding: 1px;
  border-radius: 8px;
  cursor: pointer;
  opacity: 0.55;
}
.pick-btn.on {
  border-color: var(--accent-2);
  opacity: 1;
}
.pick-btn:hover {
  opacity: 1;
}
.calc {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 10px 0 0;
}
.calc div {
  display: flex;
  align-items: center;
  gap: 8px;
}
.calc dt {
  width: 44px;
  flex: none;
  text-align: center;
  font-weight: 800;
  border-radius: 6px;
  padding: 1px 0;
}
.calc dd {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.notes td {
  vertical-align: top;
  white-space: normal;
}
.immune {
  margin-top: 3px;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.note-list {
  margin: 0;
  padding-left: 16px;
  color: var(--text-2);
  line-height: 1.6;
  font-size: 13px;
  word-break: keep-all;
}
.small-table {
  width: auto;
  margin-top: 10px;
}
.rank-table {
  margin-top: 10px;
  min-width: 860px;
}
.small-table th,
.small-table td,
.rank-table th,
.rank-table td {
  cursor: default;
  white-space: nowrap;
}
.small-table th.num,
.rank-table th.num {
  text-align: right;
}
.rank-table .up {
  color: var(--good);
}
.rank-table .down {
  color: var(--bad);
}
.prio-table td:first-child {
  width: 72px;
  text-align: left;
  font-weight: 700;
  vertical-align: top;
}
.prio-moves {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
}
</style>
