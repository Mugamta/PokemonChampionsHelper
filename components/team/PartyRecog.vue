<!--
  스크린샷으로 내 파티 입력 (파티 화면 위쪽 버튼 + 다이얼로그)
  게임의 박스 → 파티 요약 화면 "능력" 탭(종·성별·특성·도구·기술)과 "스테이터스" 탭(실능치·능력 포인트) 스크린샷을
  붙여넣기·끌어 놓기·파일·화면 공유로 받아 6마리를 읽고 → 확인 후 내 파티 6칸에 적용.
  성격·능력 포인트는 실능치에서 역산 (utils/partyRecog.ts). 글자 인식은 composables/useScreenRecog.ts recognizeSummary
-->
<template>
  <button type="button" class="btn btn-sm" :title="t('partyRecog.buttonHint')" @click="open = true">
    {{ t('partyRecog.button') }}
  </button>
  <v-dialog v-model="open" max-width="760" scrollable>
    <section v-if="open" class="panel panel-pad recog">
      <h3 class="panel-title">
        {{ t('partyRecog.title') }}
        <span class="spacer" />
        <button
          type="button"
          class="btn btn-sm"
          :aria-label="t('recog.close')"
          @click="open = false"
        >
          ✕
        </button>
      </h3>
      <div class="body-scroll">
        <BattleRecogInput :hint="t('partyRecog.hint')" @image="run">
          <label class="small lang">
            {{ t('recog.ocrLang') }}
            <select v-model="ocrLang" class="lang-select" :disabled="busy">
              <option v-for="l in OCR_LANGS" :key="l" :value="l">
                {{ t('recog.lang.' + l) }}
              </option>
            </select>
          </label>
        </BattleRecogInput>

        <!-- 넣은 탭 -->
        <div class="chip-row tabs">
          <span v-for="tab in TABS" :key="tab" class="tab-chip" :class="{ on: !!reads[tab] }">
            {{ reads[tab] ? '✓' : '—' }} {{ t('partyRecog.tab.' + tab) }}
          </span>
          <span class="muted small">{{ t('partyRecog.tabsHint') }}</span>
        </div>

        <p v-if="busy" class="small state">
          {{ t('partyRecog.working', { done: progress[0], total: progress[1] || '…' }) }}
        </p>
        <p v-else-if="error" class="warn-text small state">{{ t('partyRecog.err.' + error) }}</p>

        <template v-if="rows.length">
          <ul class="rows">
            <li
              v-for="(m, i) in rows"
              :key="i"
              class="row"
              :class="{ unsure: m && m.unsure.length }"
            >
              <img v-if="crops[i]" class="crop" :src="crops[i]" alt="" />
              <template v-if="m">
                <UiPokeSprite :id="m.species" :size="40" class="main-sprite" />
                <div class="who">
                  <div class="line">
                    <strong>{{ gd.name('pokemon', m.species) }}</strong>
                    <span v-if="m.gender" class="muted small">{{ t('gender.' + m.gender) }}</span>
                    <!-- 이름이 같은 폼 (실능치로 못 가른 경우) -->
                    <span v-if="m.speciesAlts.length" class="alts">
                      <button
                        v-for="id in m.speciesAlts"
                        :key="id"
                        type="button"
                        class="alt"
                        :class="{ on: m.species === id }"
                        :title="gd.name('pokemon', id)"
                        @click="setSpecies(i, id)"
                      >
                        <UiPokeSprite :id="id" :size="24" />
                      </button>
                    </span>
                  </div>
                  <div class="small">
                    {{ gd.name('abilities', m.ability) }}
                    <template v-if="m.item"> · {{ gd.name('items', m.item) }}</template>
                    <template v-if="m.statCost !== null">
                      · {{ gd.name('natures', m.nature) }} · {{ spText(m.sp) }}
                    </template>
                  </div>
                  <div v-if="m.moves.some(Boolean)" class="small muted">
                    {{
                      m.moves
                        .filter(Boolean)
                        .map((id) => gd.name('moves', id))
                        .join(' / ')
                    }}
                  </div>
                  <div v-if="m.unsure.length" class="warn-text small">
                    {{
                      t('partyRecog.unsure', {
                        what: m.unsure.map((u) => t('partyRecog.field.' + u)).join(', '),
                      })
                    }}
                  </div>
                </div>
              </template>
              <span v-else class="warn-text small who">{{ t('partyRecog.notRead') }}</span>
            </li>
          </ul>
          <p v-if="!reads.status" class="muted small">{{ t('partyRecog.noStatus') }}</p>
          <p v-if="!reads.ability" class="muted small">{{ t('partyRecog.noAbility') }}</p>
          <div class="actions">
            <span class="muted small">{{ t('partyRecog.applyHint') }}</span>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              :disabled="busy || !rows.some(Boolean)"
              @click="apply"
            >
              {{ t('partyRecog.apply') }}
            </button>
          </div>
        </template>
      </div>
    </section>
  </v-dialog>
</template>

<script setup lang="ts">
import { useScreenRecog, type OcrLang } from '~/composables/useScreenRecog'
import {
  resolveParty,
  type PartyRecogContext,
  type ResolvedMon,
  type SummaryRead,
  type SummaryTab,
} from '~/utils/partyRecog'
import { emptySlot, STAT_KEYS, type StatTable, type TeamSlot } from '~/utils/types'

const emit = defineEmits<{ apply: [slots: (TeamSlot | null)[]] }>()
const { t, locale } = useI18n()
const gd = useGameData()
const reg = useRegulation()
const sr = useScreenRecog()

const open = ref(false)
const TABS: SummaryTab[] = ['ability', 'status']

// 글자 인식 언어 = 게임 언어 (선출 화면 인식과 같은 설정, localStorage 'pch_recog_lang')
const OCR_LANGS: OcrLang[] = ['ko', 'ja', 'en']
const ocrLang = ref<OcrLang>(
  (import.meta.client && (localStorage.getItem('pch_recog_lang') as OcrLang | null)) ||
    (OCR_LANGS.includes(locale.value as OcrLang) ? (locale.value as OcrLang) : 'en'),
)
watch(ocrLang, (v) => localStorage.setItem('pch_recog_lang', v))

const reads = reactive<Record<SummaryTab, SummaryRead | null>>({ ability: null, status: null })
const busy = ref(false)
const progress = ref<[number, number]>([0, 0])
const error = ref<'' | 'notFound' | 'noTab' | 'error'>('')

// 탭마다 한 장씩: 같은 탭을 다시 넣으면 그 탭만 바꿈
const run = async (src: Blob | ImageBitmap) => {
  if (busy.value) return
  busy.value = true
  error.value = ''
  progress.value = [0, 0]
  try {
    await gd.loadLocale(ocrLang.value)
    const r = await sr.recognizeSummary(src, ocrLang.value, (d, n) => {
      progress.value = [d, n]
    })
    if (typeof r === 'string') error.value = r
    else reads[r.tab] = r
  } finally {
    busy.value = false
  }
}

// ── 읽은 글자 → 슬롯 값 ─────────────
const ctx = computed<PartyRecogContext | null>(() => {
  const data = gd.data.value
  const names = gd.names.value[ocrLang.value]
  if (!data || !names) return null
  const natures = Object.values(data.natures)
  return {
    speciesIds: reg.selectableSpecies.value.filter((id) => !gd.pokemon(id)?.battleForm?.from),
    pokemon: (id) => gd.pokemon(id),
    learnset: (id) => gd.learnset(id),
    itemIds: Object.keys(data.items),
    megaStoneFor: (id) => Object.keys(data.items[id]?.megaStone ?? {}),
    // 무보정 성격이 여럿 맞으면 '성실'(serious, 빈 슬롯 기본값)
    natures: [
      ...natures.filter((n) => n.id === 'serious'),
      ...natures.filter((n) => n.id !== 'serious'),
    ],
    nameOf: (kind, id) => names[kind]?.[id] || id,
  }
})
const resolved = computed<(ResolvedMon | null)[]>(() =>
  ctx.value && (reads.ability || reads.status)
    ? resolveParty(reads.ability, reads.status, ctx.value)
    : [],
)
// 사용자가 고른 폼 (칸 번호 → 종)
const speciesPick = ref<Record<number, string>>({})
watch(resolved, () => (speciesPick.value = {}))
const setSpecies = (i: number, id: string) => (speciesPick.value[i] = id)
const rows = computed(() =>
  resolved.value.map((m, i) =>
    m && speciesPick.value[i] ? { ...m, species: speciesPick.value[i]! } : m,
  ),
)
const crops = computed(() => (reads.ability ?? reads.status)?.crops ?? [])

const spText = (sp: StatTable) =>
  STAT_KEYS.filter((k) => sp[k])
    .map((k) => `${t('stat.short.' + k)}${sp[k]}`)
    .join(' ') || '—'

const apply = () => {
  emit(
    'apply',
    rows.value.map((m) =>
      m
        ? {
            ...emptySlot(),
            species: m.species,
            gender: m.gender,
            ability: m.ability,
            item: m.item,
            moves: [...m.moves] as TeamSlot['moves'],
            nature: m.nature,
            sp: { ...m.sp },
          }
        : null,
    ),
  )
  open.value = false
}

// 다이얼로그를 닫으면 읽은 내용 초기화 (다음에 다른 파티를 넣을 수 있게)
watch(open, (v) => {
  if (v) return
  reads.ability = null
  reads.status = null
  error.value = ''
})
</script>

<style scoped>
.recog {
  display: flex;
  flex-direction: column;
  max-height: 88vh;
}
.body-scroll {
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.spacer {
  flex: 1;
}
.lang {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.lang-select {
  border: 1px solid var(--field-border);
  background: var(--field-bg);
  color: var(--text);
  border-radius: 6px;
  padding: 2px 6px;
  font: inherit;
}
.tabs {
  align-items: center;
}
.tab-chip {
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
  color: var(--text-3);
}
.tab-chip.on {
  border-color: var(--good);
  color: var(--good);
}
.state {
  margin: 0;
}
.rows {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--faint);
}
.row.unsure {
  border-color: var(--warn);
}
.crop {
  width: 120px;
  height: auto;
  border-radius: 6px;
  flex-shrink: 0;
}
.who {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}
.line {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.alts {
  display: inline-flex;
  gap: 4px;
}
.alt {
  appearance: none;
  border: 1px solid var(--line);
  background: var(--well);
  border-radius: 6px;
  padding: 1px;
  cursor: pointer;
}
.alt.on {
  border-color: var(--accent-2);
  box-shadow: 0 0 0 1px var(--accent-2);
}
.alt:hover {
  background: var(--hover);
}
.actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  flex-wrap: wrap;
}
.small {
  font-size: 12px;
}
/* 좁은 화면: 화면에서 잘라 낸 그림 · 스프라이트는 숨김 */
@media (max-width: 520px) {
  .crop,
  .main-sprite {
    display: none;
  }
}
</style>
