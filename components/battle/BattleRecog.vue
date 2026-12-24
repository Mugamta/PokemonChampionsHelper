<!--
  배틀 화면 스크린샷 인식 (배틀 화면 위쪽 버튼 + 다이얼로그, 싱글만)
  게임의 배틀 중 화면에서 양쪽 이름표를 읽어 → 지금 나와 있는 포켓몬(아이콘, 후보 = 그 진영 파티와 메가 폼)과 HP 를 보여 주고,
  확인하면 배틀 상태에 적용: 필드 포켓몬 바꾸기(화면의 포켓몬 목록을 누른 것과 같음 — 정정 모드면 교체 효과 없이), 메가진화, HP.
  계산은 composables/useScreenRecog.ts → utils/screenRecog.ts
-->
<template>
  <button
    type="button"
    class="btn btn-sm"
    :title="t('recog.battle.buttonHint')"
    @click="open = true"
  >
    {{ t('recog.battle.button') }}
  </button>
  <v-dialog v-model="open" max-width="640" scrollable>
    <section v-if="open" class="panel panel-pad recog">
      <h3 class="panel-title">
        {{ t('recog.battle.title') }}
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
        <BattleRecogInput :hint="t('recog.battle.hint')" @image="run" />

        <p v-if="state === 'working'" class="small state">{{ t('recog.working') }}</p>
        <p v-else-if="state === 'notFound'" class="warn-text small state">
          {{ t('recog.battle.notFound') }}
        </p>
        <p v-else-if="state === 'error'" class="warn-text small state">
          {{ t('recog.badImage') }}
        </p>

        <template v-if="res">
          <template v-for="side in SIDES" :key="side">
            <h4 class="section-label">
              {{ t(side === 'opp' ? 'common.opponent' : 'common.mine') }}
            </h4>
            <p v-if="!res[side]" class="muted small">{{ t('recog.battle.plateNotFound') }}</p>
            <div v-else class="row" :class="{ unsure: !sure[side] }">
              <img class="crop" :src="res[side]!.crop" alt="" />
              <span class="arrow">→</span>
              <UiPokeSprite :id="pick[side]" :size="40" class="main-sprite" />
              <div class="who">
                <strong>{{ gd.name('pokemon', pick[side]) }}</strong>
                <span v-if="!sure[side]" class="warn-text small">{{ t('recog.unsure') }}</span>
                <span v-if="side === 'mine' && maxHpDiff" class="warn-text small">{{
                  t('recog.battle.maxHpDiff', maxHpDiff)
                }}</span>
                <span
                  v-for="c in changes[side]"
                  :key="c"
                  class="small"
                  :class="c === noChange ? 'muted' : 'change'"
                  >{{ c }}</span
                >
              </div>
              <div class="alts">
                <button
                  v-for="c in res[side]!.candidates.slice(0, 4)"
                  :key="c.id"
                  type="button"
                  class="alt"
                  :class="{ on: pick[side] === c.id }"
                  :title="gd.name('pokemon', c.id)"
                  @click="choose(side, c.id)"
                >
                  <UiPokeSprite :id="c.id" :size="28" />
                </button>
              </div>
            </div>
          </template>
          <div class="actions">
            <span class="muted small">{{
              t(b.editMode.value ? 'recog.battle.applyHintEdit' : 'recog.battle.applyHint')
            }}</span>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              :disabled="!hasChange"
              @click="apply"
            >
              {{ t('recog.battle.apply') }}
            </button>
          </div>
        </template>
      </div>
    </section>
  </v-dialog>
</template>

<script setup lang="ts">
import type { useBattle } from '~/composables/useBattle'
import { useRecogApply } from '~/composables/useRecogApply'
import { useScreenRecog, type BattleRecog } from '~/composables/useScreenRecog'
import type { BattleSide } from '~/utils/battleState'
import { readMaxHp } from '~/utils/screenRecog'

const props = defineProps<{ b: ReturnType<typeof useBattle> }>()
const { t } = useI18n()
const gd = useGameData()
const sr = useScreenRecog()

const SIDES: BattleSide[] = ['opp', 'mine']
const open = ref(false)
const state = ref<'idle' | 'working' | 'done' | 'notFound' | 'error'>('idle')
const res = ref<BattleRecog | null>(null)
const pick = reactive<Record<BattleSide, string>>({ opp: '', mine: '' })
const sure = reactive<Record<BattleSide, boolean>>({ opp: true, mine: true })

const { idxOf, inputs, diffOf, applyDiffs } = useRecogApply(props.b)

const run = async (src: Blob | ImageBitmap) => {
  state.value = 'working'
  res.value = null
  const r = await sr.recognizeBattle(src, inputs())
  if (r === 'notFound' || r === 'error') {
    state.value = r
    return
  }
  for (const side of SIDES) {
    pick[side] = r[side]?.id ?? ''
    sure[side] = r[side]?.confident ?? true
  }
  res.value = r
  state.value = 'done'
}
const choose = (side: BattleSide, id: string) => {
  pick[side] = id
  sure[side] = true
}

// ── 지금 상태와 다른 점 ─────────────
const noChange = computed(() => t('recog.battle.noChange'))
const hpLabel = (side: BattleSide, idx: number, hp: number) =>
  side === 'opp' ? `${Math.round(hp)}%` : `${Math.round(hp)}/${props.b.maxHp('mine', idx)}`
const diff = (side: BattleSide) => {
  const r = res.value?.[side]
  return r ? diffOf(side, pick[side], r.hp) : null
}
const changes = computed(() => {
  const out: Record<BattleSide, string[]> = { opp: [], mine: [] }
  for (const side of SIDES) {
    const d = diff(side)
    if (!d) continue
    const name = (i: number | null) =>
      i == null ? '—' : gd.name('pokemon', props.b.resolveAt(side, i)?.species.id)
    const to = gd.name('pokemon', pick[side])
    if (d.switchFrom === null) out[side].push(t('recog.battle.sendOut', { to }))
    else if (d.switchFrom !== undefined)
      out[side].push(t('recog.battle.switch', { from: name(d.switchFrom), to }))
    if (d.mega) out[side].push(t('recog.battle.mega'))
    if (d.hp != null)
      out[side].push(
        t('recog.battle.hp', {
          from: hpLabel(side, d.idx, d.curHp),
          to: hpLabel(side, d.idx, d.hp),
        }),
      )
    if (!out[side].length) out[side].push(noChange.value)
  }
  return out
})
// 내 쪽 최대 HP 가 게임 화면과 다름 → 저장한 배분(능력 포인트)이 실제와 다를 수 있음
const maxHpDiff = computed(() => {
  const r = res.value?.mine
  const idx = pick.mine ? idxOf('mine', pick.mine) : null
  const game = r ? readMaxHp(r.hpText) : null
  if (idx == null || game == null) return null
  const app = props.b.maxHp('mine', idx)
  return app && game !== app ? { game, app } : null
})
const hasChange = computed(() =>
  SIDES.some((side) => {
    const d = diff(side)
    return !!d && (d.switchFrom !== undefined || d.mega || d.hp != null)
  }),
)

// ── 적용 ─────────────
const apply = () => {
  props.b.checkpoint()
  applyDiffs({ opp: diff('opp'), mine: diff('mine') })
  open.value = false
}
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
.state {
  margin: 0;
}
.section-label {
  margin: 6px 0 0;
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
  width: 40px;
  height: 40px;
  object-fit: contain;
  border-radius: 6px;
  image-rendering: pixelated;
  flex-shrink: 0;
}
.arrow {
  color: var(--text-3);
}
.who {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}
.change {
  color: var(--accent-2);
  font-weight: 700;
}
.alts {
  display: flex;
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
@media (max-width: 520px) {
  .arrow,
  .main-sprite {
    display: none;
  }
  .alt:nth-child(n + 4) {
    display: none;
  }
}
</style>
