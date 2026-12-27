<!-- 이번 턴 행동 입력 한 칸 (진영 side 의 필드 칸 slot): 기술 / 교체 / 행동 불가 + 데미지·부가효과·공격 후 교체 입력 -->
<template>
  <div class="act">
    <div v-if="b.N > 1" class="slot-who">
      <UiPokeSprite :id="userOf(side, slot)?.species.id || null" :size="28" />
      <span>{{
        userOf(side, slot) ? gd.name('pokemon', userOf(side, slot)!.species.id) : '—'
      }}</span>
    </div>
    <div class="kind">
      <button
        type="button"
        class="chip"
        :class="{ active: a.kind === 'move' }"
        @click="setKind(a, 'move')"
      >
        {{ t('battle.useMove') }}
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: a.kind === 'switch' }"
        :disabled="b.switchBlocked(side, slot)"
        :title="b.switchBlocked(side, slot) ? t('battle.switchBlocked') : undefined"
        @click="setKind(a, 'switch')"
      >
        {{ t('battle.switch') }}
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: a.kind === 'cant' }"
        :title="t('battle.cantHint')"
        @click="setKind(a, 'cant')"
      >
        {{ t('battle.cant') }}
      </button>
    </div>

    <template v-if="a.kind === 'switch'">
      <select v-model="a.switchTo" class="field-input">
        <option :value="null" disabled>
          {{ t('battle.switchTo') }}
        </option>
        <option v-for="i in benchOf(side)" :key="i" :value="i" :disabled="b.isFainted(side, i)">
          {{ gd.name('pokemon', b.resolveAt(side, i)?.species.id) }}
        </option>
      </select>
    </template>

    <!-- 행동 불가 (잠듦·얼음 등). 깨어나서 기술을 썼으면 "기술 사용"으로 → 상태이상이 풀림 -->
    <template v-else-if="a.kind === 'cant'">
      <div class="chip-row">
        <button
          v-for="r in CANT_REASONS"
          :key="r"
          type="button"
          class="chip"
          :class="{ active: a.cantReason === r }"
          @click="a.cantReason = r"
        >
          {{ t('battle.cantReason.' + r) }}
        </button>
      </div>
      <!-- 혼란 자해·기타: 스스로 잃은 HP (내 쪽 실수치, 상대 %) -->
      <div v-if="CANT_DAMAGE_REASONS.has(a.cantReason)" class="amount">
        <span class="section-label">{{ t('battle.selfDamage') }}</span>
        <BattleDamageInput v-model="a.amount" v-bind="selfHpOf(side, slot)" />
        <span v-if="a.cantReason === 'confusion' && confusionText(side, slot)" class="muted small">
          {{ confusionText(side, slot) }}
        </span>
      </div>
      <p class="muted small cant-hint">{{ t('battle.cantHint') }}</p>
    </template>

    <template v-else>
      <div class="move-row">
        <select
          :value="a.via || a.move"
          class="field-input"
          :disabled="!userOf(side, slot) || !!encoreOf(side, slot)"
          @change="onMove(side, slot, ($event.target as HTMLSelectElement).value)"
        >
          <option value="">
            {{ t('common.move') }}
          </option>
          <template v-for="g in moveGroups(side, slot)" :key="g.key">
            <optgroup v-if="g.label" :label="g.label">
              <option v-for="o in g.items" :key="o.value" :value="o.value">
                {{ o.label }}
              </option>
            </optgroup>
            <template v-else>
              <option v-for="o in g.items" :key="o.value" :value="o.value">
                {{ o.label }}
              </option>
            </template>
          </template>
        </select>
        <select
          v-if="b.N > 1"
          v-model.number="a.target"
          class="field-input target"
          :title="t('battle.target')"
        >
          <option v-for="k in b.N" :key="k" :value="k - 1">→ {{ targetName(side, k - 1) }}</option>
        </select>
      </div>
      <!-- 잠꼬대·흉내내기: 실제로 나간 기술 (데미지·효과는 이 기술로) -->
      <div v-if="CALLER_MOVES.has(a.via || a.move)" class="called-row">
        <span class="section-label">{{ t('battle.calledMove') }}</span>
        <select
          :value="a.via ? a.move : ''"
          class="field-input"
          @change="onCalled(side, slot, ($event.target as HTMLSelectElement).value)"
        >
          <option value="">{{ t('battle.calledUnknown') }}</option>
          <template v-for="g in calledGroups(side, slot)" :key="g.key">
            <optgroup :label="g.label">
              <option v-for="o in g.items" :key="o.value" :value="o.value">
                {{ o.label }}
              </option>
            </optgroup>
          </template>
        </select>
      </div>
      <p v-if="encoreOf(side, slot)" class="warn-text small">
        {{
          t('battle.encoreLocked', {
            move: gd.name('moves', encoreOf(side, slot)),
            n: encoreLeft(side, slot),
          })
        }}
      </p>
      <p v-if="mustSleep(side, slot)" class="bad-text small">⚠ {{ t('battle.sleepNoWake') }}</p>
      <label v-if="canMega(side, slot)" class="mega">
        <input v-model="a.useMega" type="checkbox" />
        {{ t('battle.useMega') }}
      </label>
      <!-- 먼저 맞고 반드시 쓰러짐: 기술이 나가지 않으므로 입력 없음 (선공기를 고르면 다시 판정) -->
      <p v-if="faintsFirst(side, slot)" class="muted small">
        {{ t('battle.faintsFirst') }}
      </p>
      <!-- 깨어나지 못하는 시도: 기술이 나가지 않으므로 데미지·효과 입력 없음 (메가진화는 기술보다 먼저라 그대로) -->
      <template v-else-if="!mustSleep(side, slot)">
        <!-- 상대(광역기면 아군도)의 방어 기술에 막힘: 자동으로 체크, 방어가 실패했으면 풀기. 막힌 접촉 기술은 쓴 쪽에 생기는 효과도 -->
        <div v-if="guardRows.length" class="fx-row">
          <label
            v-for="g in guardRows"
            :key="g.key"
            class="crit guard"
            :title="t('battle.guardedHint')"
          >
            <input type="checkbox" :checked="g.on" @change="toggleGuard(g)" />
            {{ g.text }}
          </label>
        </div>
        <div v-if="guardFx.length" class="fx-row">
          <span class="section-label">{{ fxHead(side, userName(side, slot)) }}</span>
          <label v-for="k in guardFx" :key="k" class="crit sure" :title="t('battle.guardFxHint')">
            <input type="checkbox" checked disabled />
            {{ k === 'damage' ? t('battle.guardDamage') : fxLabel(k) }}
          </label>
        </div>
        <!-- 변화기: 데미지 입력 없이 빗나감·실패만 -->
        <div v-if="b.isStatusMove(a.move) && !blockedAll" class="amount-head">
          <label class="crit" :title="t('battle.missedHint')">
            <input v-model="a.missed" type="checkbox" />
            {{ t('battle.missed') }}
          </label>
          <span v-for="note in failNotes" :key="note" class="warn-text small">{{ note }}</span>
        </div>
        <div v-else-if="!blockedMain" class="amount">
          <span class="section-label amount-head"
            >{{ amountLabel(side, a.target, slot) }}
            <!-- 급소였으면 체크 (상대 추정에 반영) / 빗나감·실패 -->
            <label class="crit" :title="t('battle.critHint')">
              <input v-model="a.crit" type="checkbox" />
              {{ t('common.crit') }}
            </label>
            <label class="crit" :title="t('battle.missedHint')">
              <input v-model="a.missed" type="checkbox" />
              {{ t('battle.missed') }}
            </label>
            <!-- 데미지 / 체력 전후 입력 방식 (전체 공통) -->
            <button
              type="button"
              class="chip mode-chip"
              :class="{ active: dmgMode === 'hp' }"
              :title="t('battle.hpModeHint')"
              @click="dmgMode = dmgMode === 'hp' ? 'damage' : 'hp'"
            >
              {{ t('battle.hpMode') }}
            </button>
          </span>
          <BattleDamageInput
            v-model="a.amount"
            v-bind="hpOf(side, a.target, slot)"
            :disabled="a.missed"
            :locked="fixedOf(side, slot) != null"
          />
          <!-- 타수가 정해지지 않은 연속기: 맞은 횟수 (다시 누르면 지움) -->
          <div v-if="maxHits" class="chip-row hits-row" :title="t('battle.hitsHint')">
            <span class="section-label">{{ t('battle.hitsTaken') }}</span>
            <button
              v-for="n in maxHits"
              :key="n"
              type="button"
              class="chip num"
              :class="{ active: a.hits === n }"
              :aria-pressed="a.hits === n"
              :disabled="a.missed"
              @click="a.hits = a.hits === n ? null : n"
            >
              {{ n }}
            </button>
          </div>
          <!-- 상대가 빈손인지 몰라 자동으로 정할 수 없을 때 -->
          <label v-if="canBeRobbed" class="crit robbed" :title="t('battle.stolenHint')">
            <input v-model="a.stolen" type="checkbox" />
            {{ t('battle.stolen') }}
          </label>
          <span v-if="subText(side, slot, a.target)" class="muted small">
            {{ subText(side, slot, a.target) }}
          </span>
          <span v-if="staysNote" class="muted small">{{ staysNote }}</span>
          <span v-if="warnText(side, slot, a.target, a.amount)" class="bad-text small">
            {{ warnText(side, slot, a.target, a.amount) }}
          </span>
        </div>
        <!-- 내 흡수기: 흡수로 회복한 직후 HP (상대가 잃은 실수치 HP → 상대 HP 배분 추정) -->
        <div v-if="side === 'mine' && b.drainObservable(slot)" class="amount">
          <span class="section-label" :title="t('battle.drainAfterHint')">{{
            t('battle.drainAfter')
          }}</span>
          <div class="drain-pair">
            <input
              :value="selfHpOf(side, slot).current"
              type="number"
              class="field-input num"
              disabled
            />
            <span class="muted">→</span>
            <input
              v-model.number="a.drainAfter"
              type="number"
              min="0"
              :max="selfHpOf(side, slot).max"
              step="1"
              class="field-input num"
              :placeholder="t('battle.hpAfter')"
            />
            <span v-if="typeof a.drainAfter === 'number'" class="muted small num">
              +{{ Math.max(0, a.drainAfter - selfHpOf(side, slot).current) }}
            </span>
          </div>
        </div>
        <!-- 이 기술·도구·특성으로 생긴 부가효과를 받는 포켓몬별로 나눠 표시:
             기술을 쓴 쪽(자신 랭크 변화 + 접촉 → 맞은 쪽 특성(정전기 등)) / 맞는 상대.
             확정(100%)은 체크 고정(자동 반영), 확률 효과는 생겼으면 체크 -->
        <div
          v-if="
            selfOf(sureOpts(side, slot, a.target)).length ||
            selfOf(inflictOpts(side, slot, a.target)).length ||
            contactOpts(side, slot).length
          "
          class="fx-row"
        >
          <span class="section-label">{{ fxHead(side, userName(side, slot)) }}</span>
          <label
            v-for="k in selfOf(sureOpts(side, slot, a.target))"
            :key="'s' + k"
            class="crit sure"
            :title="t('battle.fxSure')"
          >
            <input type="checkbox" checked disabled />
            {{ fxLabel(k) }}
          </label>
          <label v-for="k in selfOf(inflictOpts(side, slot, a.target))" :key="k" class="crit">
            <input
              type="checkbox"
              :checked="(a.inflicts ?? []).includes(k)"
              @change="toggleFx(a, 'inflicts', k)"
            />
            {{ fxLabel(k) }}
          </label>
          <label
            v-for="k in contactOpts(side, slot)"
            :key="'c' + k"
            class="crit"
            :title="t('battle.contactFxHint')"
          >
            <input
              type="checkbox"
              :checked="(a.contactInflicts ?? []).includes(k)"
              @change="toggleFx(a, 'contactInflicts', k)"
            />
            {{ fxLabel(k) }} ({{ contactAbility(side, slot) }})
          </label>
        </div>
        <div
          v-if="
            foeOfFx(sureOpts(side, slot, a.target)).length ||
            foeOfFx(inflictOpts(side, slot, a.target)).length
          "
          class="fx-row"
        >
          <span class="section-label">{{
            fxHead(foeOf(side), targetName(side, a.target, slot))
          }}</span>
          <label
            v-for="k in foeOfFx(sureOpts(side, slot, a.target))"
            :key="'s' + k"
            class="crit sure"
            :title="t('battle.fxSure')"
          >
            <input type="checkbox" checked disabled />
            {{ fxLabel(k) }}
          </label>
          <label v-for="k in foeOfFx(inflictOpts(side, slot, a.target))" :key="k" class="crit">
            <input
              type="checkbox"
              :checked="(a.inflicts ?? []).includes(k)"
              @change="toggleFx(a, 'inflicts', k)"
            />
            {{ fxLabel(k) }}
          </label>
        </div>
        <!-- 더블 광역기: 다른 상대 칸이 받은 피해 -->
        <div v-if="spreadOther(side, slot) != null && !blockedOther" class="amount">
          <span class="section-label">{{ amountLabel(side, 1 - a.target, slot) }}</span>
          <BattleDamageInput
            v-model="a.amount2"
            v-bind="hpOf(side, 1 - a.target, slot)"
            :disabled="a.missed"
          />
          <span v-if="subText(side, slot, 1 - a.target)" class="muted small">
            {{ subText(side, slot, 1 - a.target) }}
          </span>
          <span v-if="warnText(side, slot, 1 - a.target, a.amount2)" class="bad-text small">
            {{ warnText(side, slot, 1 - a.target, a.amount2) }}
          </span>
        </div>
        <!-- 광역기의 다른 상대: 그 포켓몬에게 생긴 효과만 (자신 랭크 변화는 위 줄에서 한 번) -->
        <div
          v-if="
            spreadOther(side, slot) != null &&
            (foeOfFx(inflictOpts(side, slot, 1 - a.target)).length ||
              foeOfFx(sureOpts(side, slot, 1 - a.target)).length)
          "
          class="fx-row"
        >
          <span class="section-label">{{
            fxHead(foeOf(side), targetName(side, 1 - a.target, slot))
          }}</span>
          <label
            v-for="k in foeOfFx(sureOpts(side, slot, 1 - a.target))"
            :key="'s' + k"
            class="crit sure"
            :title="t('battle.fxSure')"
          >
            <input type="checkbox" checked disabled />
            {{ fxLabel(k) }}
          </label>
          <label v-for="k in foeOfFx(inflictOpts(side, slot, 1 - a.target))" :key="k" class="crit">
            <input
              type="checkbox"
              :checked="(a.inflicts2 ?? []).includes(k)"
              @change="toggleFx(a, 'inflicts2', k)"
            />
            {{ fxLabel(k) }}
          </label>
        </div>
        <!-- 공격 후 교체: 상대 (드래곤테일·울부짖기 / 탈출버튼·위기회피), 자기 (유턴 등 / 상대 레드카드) -->
        <label v-if="b.canForceSwitch(side, slot)" class="after-switch">
          <span class="section-label">{{ t('battle.foeSwitch') }}</span>
          <select v-model="a.foeSwitch" class="field-input">
            <option :value="null">{{ t('battle.noSwitch') }}</option>
            <option v-for="i in b.switchInOptions(side, slot, foeOf(side))" :key="i" :value="i">
              {{ gd.name('pokemon', b.resolveAt(foeOf(side), i)?.species.id) }}
            </option>
          </select>
        </label>
        <label v-if="b.canSelfSwitch(side, slot)" class="after-switch">
          <span class="section-label">{{ t('battle.selfSwitch') }}</span>
          <select v-model="a.selfSwitch" class="field-input">
            <option :value="null">{{ t('battle.noSwitch') }}</option>
            <option v-for="i in b.switchInOptions(side, slot, side)" :key="i" :value="i">
              {{ gd.name('pokemon', b.resolveAt(side, i)?.species.id) }}
            </option>
          </select>
        </label>
        <div
          v-if="b.N > 1 && b.allyOf(side, slot) != null && b.hitsAlly(a.move) && !blockedAlly"
          class="amount ally"
        >
          <span class="section-label">{{
            t(side === 'mine' ? 'battle.allyDamageMine' : 'battle.allyDamageOpp', {
              name: allyName(side, slot),
            })
          }}</span>
          <input
            v-model.number="a.allyAmount"
            type="number"
            min="0"
            :max="side === 'mine' ? b.maxHp('mine', b.allyOf(side, slot)!) : 100"
            :step="side === 'mine' ? 1 : 0.1"
            class="field-input num"
            :placeholder="side === 'mine' ? '0' : '0~100'"
          />
          <UiDamageCell :cell="an.allyCell(side, slot)" compact />
        </div>
        <!-- 아군에게 생긴 효과 (땅고르기 스피드 −1, 방전 마비 등) -->
        <div v-if="allyFx.sure.length || allyFx.maybe.length" class="fx-row">
          <span class="section-label">{{ fxHead(side, allyName(side, slot)) }}</span>
          <label
            v-for="k in allyFx.sure"
            :key="'s' + k"
            class="crit sure"
            :title="t('battle.fxSure')"
          >
            <input type="checkbox" checked disabled />
            {{ fxLabel(k) }}
          </label>
          <label v-for="k in allyFx.maybe" :key="k" class="crit">
            <input
              type="checkbox"
              :checked="(a.inflictsAlly ?? []).includes(k)"
              @change="toggleFx(a, 'inflictsAlly', k)"
            />
            {{ fxLabel(k) }}
          </label>
        </div>
        <div
          v-if="
            side === 'mine' && slot === s.focus.mine && an.mineActionPreview.value && !blockedMain
          "
          class="preview"
        >
          <UiDamageCell :cell="an.mineActionPreview.value" compact />
        </div>
        <div
          v-if="side === 'opp' && slot === s.focus.opp && an.oppActionPreview.value && !blockedMain"
          class="preview"
        >
          <UiDamageCell :cell="an.oppActionPreview.value" compact />
        </div>
        <div v-if="slot === s.focus[side] && an.riskLines(side).length" class="risk">
          <div v-for="(l, i) in an.riskLines(side)" :key="i">
            {{ line(l) }}
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { useBattle } from '~/composables/useBattle'
import type { useBattleAnalysis } from '~/composables/useBattleAnalysis'
import {
  CALLER_MOVES,
  CANT_DAMAGE_REASONS,
  CANT_REASONS,
  FORCE_MOVES,
  parseBoostKey,
  type ActionState,
  type BattleSide,
} from '~/utils/battleState'
import type { UsageTable } from '~/utils/autoSet'

const props = defineProps<{
  b: ReturnType<typeof useBattle>
  an: ReturnType<typeof useBattleAnalysis>
  side: BattleSide
  slot: number
  usage?: UsageTable // 이 배틀 모드·현재 레귤레이션의 사용률 통계 (상대 기술 선택지 비율)
}>()
const { t } = useI18n()
const gd = useGameData()
const line = useLine()
const oppTeam = useTeam('opp')
const s = computed(() => props.b.state.value!)
const a = computed(() => s.value.actions[props.side][props.slot]!)

const userIdx = (side: BattleSide, slot: number) => s.value.sides[side].active[slot] ?? null
const userOf = (side: BattleSide, slot: number) => props.b.resolveAt(side, userIdx(side, slot))
const benchOf = (side: BattleSide) =>
  s.value.sides[side].mons
    .map((_, i) => i)
    .filter(
      (i) =>
        !s.value.sides[side].active.includes(i) &&
        (side === 'mine' || props.b.oppSlots.value[i]?.species),
    )
const foeOf = (side: BattleSide): BattleSide => (side === 'mine' ? 'opp' : 'mine')
// 더블: 광역기(변화기 포함)가 맞히는 다른 상대 칸 (없으면 null)
const otherFoe = (side: BattleSide, slot: number) => {
  const a = s.value.actions[side][slot]
  if (!a || !props.b.hitsBoth(side, slot)) return null
  const foe = foeOf(side)
  const i = s.value.sides[foe].active[1 - a.target]
  return i != null && !props.b.isFainted(foe, i) ? i : null
}
// 그중 데미지를 입력할 칸 (변화기는 없음)
const spreadOther = (side: BattleSide, slot: number) =>
  props.b.isStatusMove(s.value.actions[side][slot]?.move ?? '') ? null : otherFoe(side, slot)
const allyName = (side: BattleSide, slot: number) =>
  gd.name('pokemon', props.b.resolveAt(side, props.b.allyOf(side, slot))?.species.id)
// slot 을 주면 그 행동이 실제로 맞히는 포켓몬 (교체·교체기로 들어오는 포켓몬), 아니면 지금 그 칸의 포켓몬
const targetName = (side: BattleSide, k: number, slot?: number) => {
  const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
  const i = slot == null ? (s.value.sides[foe].active[k] ?? null) : hitIdx(side, slot, k)
  const r = props.b.resolveAt(foe, i)
  return r ? gd.name('pokemon', r.species.id) : '—'
}
// 데미지 입력칸 제목: "○○에게 입힌 데미지 (%)" / "○○이(가) 받은 데미지" (맞는 포켓몬을 모르면 이름 없이)
const amountLabel = (side: BattleSide, k: number, slot: number) => {
  const name = targetName(side, k, slot)
  if (name === '—') return t(side === 'mine' ? 'battle.dealtPct' : 'battle.takenDmg')
  return t(side === 'mine' ? 'battle.dealtPctTo' : 'battle.takenDmgTo', { name })
}
// 잠든 뒤 첫 시도(잠자기는 2번째까지)는 반드시 행동 불가 → 잠꼬대·코골기 외 기술은 나가지 않음 (턴 적용도 같은 규칙)
const mustSleep = (side: BattleSide, slot: number) => {
  const a = s.value.actions[side][slot]
  const i = userIdx(side, slot)
  return !!a && a.kind === 'move' && i != null && props.b.sleepsThrough(side, i, a.via || a.move)
}
// 메가진화는 진영당 한 번: 이미 메가진화했거나, 더블에서 다른 칸이 이번 턴 메가진화를 체크했으면 없음
const canMega = (side: BattleSide, slot: number) => {
  const i = userIdx(side, slot)
  if (i == null) return false
  const other = s.value.actions[side][1 - slot]
  return !!userOf(side, slot)?.megaId && props.b.canMegaEvolve(side, i) && !other?.useMega
}

// 맞은 횟수를 물어볼 연속기면 최대 타수 (아니면 0)
const maxHits = computed(() => props.b.hitChoices(props.side, props.slot))

// 상대가 내 도구를 빼앗았는지 물어볼 행동인가 (도둑질·매지션·나쁜손버릇)
const canBeRobbed = computed(() => {
  const foe = props.side === 'mine' ? 'opp' : 'mine'
  const target = s.value.sides[foe].active[a.value.target] ?? null
  return props.b
    .theftsOf(props.side, props.slot, target)
    .some((x) => x.state === 'ask' && x.taker[0] === 'opp')
})

// 고른 변화기가 상대에게 통하지 않으면 안내 (더블 광역기는 상대마다 한 줄). 이유: 특성·타입·도구·필드 이름
const failNotes = computed(() => {
  const { side, slot } = props
  const both = otherFoe(side, slot) != null
  return [a.value.target, ...(both ? [1 - a.value.target] : [])].flatMap((k) => {
    const why = props.b.statusMoveFails(side, slot, hitIdx(side, slot, k))
    if (!why) return []
    const name = targetName(side, k, slot)
    if (why === 'bounce') return [t('battle.moveBounced', { name })]
    if (why === 'immune') return [t('battle.moveFails', { name })]
    return [t('battle.moveFailsBy', { name, reason: reasonName(why) })]
  })
})
// 통하지 않는 이유의 이름: 기술(사이코필드·뿌리박기·대타출동) / 타입 / 도구 / 특성
const reasonName = (why: string) => {
  if (gd.move(why)) return gd.name('moves', why)
  if (why in (gd.data.value?.types.chart ?? {}))
    return t('battle.typeReason', { type: gd.name('types', why) })
  return gd.name(gd.data.value?.items[why] ? 'items' : 'abilities', why)
}
// 드래곤테일·배대뒤치기: 맞아도 상대가 교체되지 않으면 이유 (교체 칸이 없는 까닭)
const staysNote = computed(() => {
  const { side, slot } = props
  const { move, target, missed } = a.value
  const ti = hitIdx(side, slot, target)
  if (!FORCE_MOVES.has(move) || missed || ti == null) return ''
  const why = props.b.staysIn(side, slot, ti)
  return why
    ? t('battle.staysIn', { name: targetName(side, target, slot), reason: reasonName(why) })
    : ''
})

// ── 방어로 막힘 ─────────────
// 이 행동이 걸리는 방어 기술 (노린 상대 / 광역기의 다른 상대 / 아군). on = 막힘 (체크를 풀면 방어 기술을 쓴 칸이 "실패"가 됨)
const guardRows = computed(() => {
  const { b, side, slot } = props
  const { kind, move, target } = a.value
  if (kind !== 'move' || !move) return []
  const foe = foeOf(side)
  const spots: [BattleSide, number][] = [[foe, target]]
  const order = b.turnOrder()
  if (b.hitsBoth(side, slot, order)) spots.push([foe, 1 - target])
  if (b.N > 1 && b.reachesAlly(move)) spots.push([side, 1 - slot])
  return spots.flatMap(([tSide, k]) => {
    const i = s.value.sides[tSide].active[k]
    if (i == null || b.isFainted(tSide, i)) return []
    const up = b.guardOf(side, slot, tSide, k, order)
    const guard = up ?? b.guardOf(side, slot, tSide, k, order, true)
    if (!guard) return []
    const text = t(guard.pierce ? 'battle.guardPierced' : 'battle.guarded', {
      move: gd.name('moves', guard.move),
    })
    const who = spots.length > 1 ? `${gd.name('pokemon', b.resolveAt(tSide, i)?.species.id)}: ` : ''
    return [{ key: `${tSide}${k}`, guard, on: !!up, text: who + text }]
  })
})
const toggleGuard = (g: { guard: { side: BattleSide; slot: number }; on: boolean }) => {
  s.value.actions[g.guard.side][g.guard.slot]!.missed = g.on
}
// 막힌 접촉 기술 때문에 기술을 쓴 쪽에 생기는 효과
const guardFx = computed(() => [
  ...new Set(
    guardRows.value.flatMap((g) => {
      const k = g.on ? props.b.guardEffect(props.side, props.slot, g.guard) : null
      return k ? [k] : []
    }),
  ),
])
const isBlocked = (key: string) =>
  guardRows.value.some((g) => g.key === key && g.on && !g.guard.pierce)
const blockedMain = computed(() => isBlocked(`${foeOf(props.side)}${a.value.target}`))
const blockedOther = computed(() => isBlocked(`${foeOf(props.side)}${1 - a.value.target}`))
// 노린 상대가 모두 막았는가 (빗나감 체크가 필요 없음)
const blockedAll = computed(
  () => blockedMain.value && (otherFoe(props.side, props.slot) == null || blockedOther.value),
)
const blockedAlly = computed(() => isBlocked(`${props.side}${1 - props.slot}`))

// 행동 종류를 바꾸면 입력한 HP 값은 비움 (기술 데미지 ↔ 행동 불가로 잃은 HP 는 단위가 다름)
const setKind = (a: ActionState, kind: ActionState['kind']) => {
  if (a.kind !== kind) a.amount = null
  a.kind = kind
}

// 앙코르 중이면 쓸 수 있는 기술 하나 ('' = 고정 아님)
const encoreOf = (side: BattleSide, slot: number) => {
  const i = userIdx(side, slot)
  return i == null ? '' : props.b.encoreMove(side, i)
}
// 기술 선택지. 내 쪽: 정해둔 4개 기술 / 상대: 배울 수 있는 기술 전체를
//   확정(이번 배틀에서 쓴 기술) → 후보(상대 파티에 적어 둔 기술 + 사용률 높은 순) → 그 외(이름순) 로 묶고 사용률을 붙임.
//   상대 기술을 고르면 상대 파티의 기술 칸에도 들어감 (onMove). 앙코르 중이면 그 기술 하나
interface MoveOpt {
  value: string
  label: string
}
const encoreLeft = (side: BattleSide, slot: number) => {
  const i = userIdx(side, slot)
  return i == null ? 0 : props.b.encoreTurnsLeft(side, i)
}
const moveGroups = (side: BattleSide, slot: number, ignoreEncore = false) => {
  const r = userOf(side, slot)
  if (!r) return []
  const em = ignoreEncore ? '' : encoreOf(side, slot)
  if (em) return [{ key: 'encore', label: '', items: [{ value: em, label: gd.name('moves', em) }] }]
  // 내 쪽 / 변신한 상대(복사한 기술 = 내 포켓몬의 기술): 정해진 기술만
  if (side === 'mine' || s.value.sides.opp.mons[userIdx(side, slot)!]?.transform) {
    const items = r.slot.moves
      .filter(Boolean)
      .map((v) => ({ value: v, label: gd.name('moves', v) }))
    return [{ key: 'mine', label: '', items }]
  }
  const i = userIdx(side, slot)!
  const share = usageOf(i)?.moveUsage ?? {}
  const opt = (v: string): MoveOpt => {
    const p = share[v]
    const name = gd.name('moves', v)
    return { value: v, label: p == null ? name : `${name} (${Number((p * 100).toFixed(1))}%)` }
  }
  const learn = new Set(gd.learnset(r.base.id))
  const om = s.value.sides.opp.mons[i]
  const used = [...new Set([...Object.keys(om?.ppUsed ?? {}), ...(om?.movesSeen ?? [])])]
  const likely = [
    ...r.slot.moves.filter((m) => m && !used.includes(m)),
    ...Object.keys(share)
      .filter((m) => learn.has(m) && !used.includes(m) && !r.slot.moves.includes(m))
      .sort((x, y) => share[y]! - share[x]!),
  ]
  const taken = new Set([...used, ...likely])
  // 나머지: 게임 기술 순서
  const rest = gd.moveOptions([...learn].filter((m) => !taken.has(m))).map((o) => opt(o.value))
  return [
    { key: 'used', label: t('battle.moveGroup.used'), items: used.map(opt) },
    { key: 'likely', label: t('battle.moveGroup.likely'), items: likely.map(opt) },
    { key: 'rest', label: t('battle.moveGroup.rest'), items: rest },
  ].filter((g) => g.items.length)
}
// 잠꼬대: 자기 기술 중 하나 (잠꼬대·흉내내기 제외) / 흉내내기: 직전에 나간 기술 + 그 외 전체
const calledGroups = (side: BattleSide, slot: number) => {
  const a = s.value.actions[side][slot]!
  const caller = a.via || a.move
  const notCaller = (o: MoveOpt) => !CALLER_MOVES.has(o.value)
  if (caller === 'sleeptalk')
    return moveGroups(side, slot, true)
      .map((g) => ({
        ...g,
        label: g.label || t('battle.moveGroup.own'),
        items: g.items.filter(notCaller),
      }))
      .filter((g) => g.items.length)
  const last = s.value.lastUsedMove || ''
  const all = gd
    .moveOptions(Object.keys(gd.data.value?.moves ?? {}))
    .filter((o) => o.value !== last && !CALLER_MOVES.has(o.value))
    .map((o) => ({ value: o.value, label: o.title }))
  return [
    ...(last
      ? [
          {
            key: 'last',
            label: t('battle.moveGroup.lastUsed'),
            items: [{ value: last, label: gd.name('moves', last) }],
          },
        ]
      : []),
    { key: 'all', label: t('battle.moveGroup.rest'), items: all },
  ]
}
// 나간 기술을 고르면 move = 그 기술, via = 부른 기술 (비우면 부른 기술만)
const onCalled = (side: BattleSide, slot: number, moveId: string) => {
  const a = s.value.actions[side][slot]!
  const caller = a.via || a.move
  // 상대 잠꼬대로 나간 기술은 그 상대의 기술 → 상대 파티 기술 칸에도 (흉내내기는 아님)
  onMove(side, slot, moveId || caller, caller === 'sleeptalk')
  a.via = moveId ? caller : ''
}
const onMove = (side: BattleSide, slot: number, moveId: string, writeTeam = true) => {
  const a = s.value.actions[side][slot]!
  a.move = moveId
  a.via = ''
  a.hits = null
  a.stolen = false
  // 공격 후 교체도 비움 (칸이 사라진 뒤 남은 값이 적용되지 않게)
  a.selfSwitch = null
  a.foeSwitch = null
  // 기술이 바뀌면 확률 효과 체크는 비움, 변화기면 데미지 입력도 비움
  if (props.b.isStatusMove(moveId))
    Object.assign(a, { amount: null, amount2: null, allyAmount: null, crit: false })
  a.inflicts = []
  a.inflicts2 = []
  a.inflictsAlly = []
  a.contactInflicts = []
  if (side !== 'opp' || !moveId || !writeTeam) return
  const i = userIdx(side, slot)
  const team = i == null ? null : oppTeam.slots.value[i]
  if (!team || team.moves.includes(moveId)) return
  const empty = team.moves.findIndex((m) => !m)
  team.moves[empty === -1 ? 3 : empty] = moveId
}

// 앙코르에 걸리면 행동 칸의 기술을 그 기술로 맞춤 (기술 사용일 때)
watch(
  () => [a.value.kind, a.value.via || a.value.move, encoreOf(props.side, props.slot)] as const,
  ([kind, move, em]) => {
    if (kind === 'move' && em && move !== em) onMove(props.side, props.slot, em)
  },
  { immediate: true },
)

// 상대 기술 사용률 (moveGroups)
// 지금 폼(메가진화했거나 메가스톤을 확정했으면 그 메가 폼)의 통계, 없으면 원종 통계
const usageOf = (oi: number) => {
  const species = props.b.oppSlots.value[oi]?.species ?? ''
  const form = gd.megaFor(species, props.b.oppItemOf(oi))
  return (form && props.usage?.pokemon[form]) || props.usage?.pokemon[species]
}

// 데미지 입력 방식 (DamageInput 과 공유, 브라우저 저장은 ActionPanel)
const dmgMode = useState<'damage' | 'hp'>('battle-dmg-mode', () => 'damage')
// 맞는 쪽(상대 필드 k칸)의 지금 HP: 내 기술 → 상대 %(0~100), 상대 기술 → 내 실수치.
// 더블에서 같은 상대가 이번 턴 먼저 맞으면 그 뒤 HP 를 "맞기 전" 기본값으로
//   맞는 포켓몬은 그 칸이 이번 턴 교체하거나 먼저 교체기(배턴터치 등)로 물러나면 들어오는 포켓몬
const hitIdx = (side: BattleSide, slot: number, k: number) =>
  props.b.hitTarget(side, slot, props.b.turnOrder(), k).idx
const hpOf = (side: BattleSide, k: number, slot: number) => {
  const foe = foeOf(side)
  const i = hitIdx(side, slot, k)
  const now = i == null ? 0 : s.value.sides[foe].mons[i]!.hp
  const hp = props.b.N > 1 ? Math.max(0, now - props.b.earlierDamage(side, slot, k)) : now
  return side === 'mine'
    ? { unit: 'pct' as const, current: hp, max: 100 }
    : { unit: 'hp' as const, current: hp, max: i == null ? 0 : props.b.maxHp('mine', i) }
}
// 입력한 데미지가 계산 범위 밖이면 경고 (막지는 않음 — 도구·특성·급소를 잘못 알고 있을 수 있음)
const warnText = (side: BattleSide, slot: number, k: number, amount: number | null) => {
  const w = props.an.amountWarning(side, slot, k, amount, hpOf(side, k, slot).current)
  return w ? t('battle.amountWarn', { ...w, unit: side === 'mine' ? '%' : '' }) : ''
}
// ── 이번 턴 확률 효과 체크 ─────────────
// 맞는 상대(k칸): hitIdx (교체·교체기로 들어오는 포켓몬 포함)
const inflictOpts = (side: BattleSide, slot: number, k: number) =>
  props.b.possibleInflicts(side, slot, hitIdx(side, slot, k))
// 맞으면 반드시 생기는 효과 (매지컬플레임 특공 −1 등) — 체크 고정으로 표시만
const sureOpts = (side: BattleSide, slot: number, k: number) =>
  props.b.sureInflicts(side, slot, hitIdx(side, slot, k))
// 아군도 맞히는 공격기면 아군에게 생기는 효과: 반드시(sure) / 확률(maybe). 막히거나 무효면 없음
const allyFx = computed(() => {
  const { b, side, slot } = props
  const i = b.allyOf(side, slot)
  const hit = i != null && b.hitsAlly(a.value.move) && !props.an.allyCell(side, slot)?.immune
  return {
    sure: hit ? foeOfFx(b.sureInflicts(side, slot, i, side)) : [],
    maybe: hit ? foeOfFx(b.possibleInflicts(side, slot, i, side)) : [],
  }
})
const contactOpts = (side: BattleSide, slot: number) => {
  const a = s.value.actions[side][slot]
  return a ? props.b.possibleContactInflicts(side, slot, hitIdx(side, slot, a.target)) : []
}
const contactAbility = (side: BattleSide, slot: number) => {
  const a = s.value.actions[side][slot]
  const r = a ? props.b.resolveAt(foeOf(side), hitIdx(side, slot, a.target)) : null
  return r ? gd.name('abilities', r.ability) : ''
}
// 효과를 받는 쪽으로 나눔: 자신 랭크 변화('boost:self:…') = 기술을 쓴 포켓몬, 나머지 = 맞는 상대
const isSelfFx = (k: string) => parseBoostKey(k)?.target === 'self'
const selfOf = (keys: string[]) => keys.filter(isSelfFx)
const foeOfFx = (keys: string[]) => keys.filter((k) => !isSelfFx(k))
const userName = (side: BattleSide, slot: number) => {
  const r = userOf(side, slot)
  return r ? gd.name('pokemon', r.species.id) : '—'
}
// 줄 제목: "내 ○○에게 생김" / "상대 ○○에게 생김" (who = 효과를 받는 포켓몬의 진영)
const fxHead = (who: BattleSide, name: string) =>
  t(who === 'mine' ? 'battle.inflictOnMine' : 'battle.inflictOnOpp', { name })
// 랭크 변화 키는 "특방 −1" (받는 포켓몬은 줄 제목으로 구분)
const fxLabel = (k: string) => {
  const bk = parseBoostKey(k)
  if (bk)
    return bk.stats
      .map(([st, v]) => `${t('stat.' + st)} ${v > 0 ? '+' : '−'}${Math.abs(v)}`)
      .join(' ')
  return fxStatusLabel(k)
}
const fxStatusLabel = (k: string) =>
  k === 'flinch'
    ? t('battle.chance.flinch')
    : k === 'confusion' || k === 'attract'
      ? t('volatile.' + k)
      : t('status.' + k)
type FxKey = 'inflicts' | 'inflicts2' | 'inflictsAlly' | 'contactInflicts'
const toggleFx = (a: ActionState, key: FxKey, k: string) => {
  const list = a[key] ?? []
  a[key] = list.includes(k) ? list.filter((x) => x !== k) : [...list, k]
}

// 행동 불가로 스스로 잃은 HP 입력칸 (내 쪽 실수치, 상대 %)
const selfHpOf = (side: BattleSide, slot: number) => {
  const i = userIdx(side, slot)
  const hp = i == null ? 0 : s.value.sides[side].mons[i]!.hp
  return side === 'mine'
    ? { unit: 'hp' as const, current: hp, max: i == null ? 0 : props.b.maxHp('mine', i) }
    : { unit: 'pct' as const, current: hp, max: 100 }
}
const confusionText = (side: BattleSide, slot: number) => {
  const i = userIdx(side, slot)
  const r = i == null ? null : props.b.confusionRange(side, i)
  if (!r) return ''
  const u = side === 'mine' ? '' : '%'
  return t('battle.confusionRange', { min: r[0] + u, max: r[1] + u })
}
// ── 결과가 정해진 데미지 ─────────────
// 분석 대상 칸: 먼저 맞고 반드시 쓰러져 행동 못 함 / 데미지가 하나로 정해짐(반드시 쓰러뜨림·기합의띠로 1 남김)
const faintsFirst = (side: BattleSide, slot: number) =>
  slot === s.value.focus[side] && props.an.faintsFirst.value === side
const fixedOf = (side: BattleSide, slot: number) =>
  slot === s.value.focus[side] ? props.an.fixedAmount(side) : null
// 정해지면 채우고, 풀리면 자동으로 채운 값만 지운다
let autoFilled: number | null = null
watch(
  () => fixedOf(props.side, props.slot),
  (v) => {
    if (a.value.kind !== 'move') return
    if (v != null) {
      if (a.value.amount !== v) a.value.amount = v
      autoFilled = v
    } else if (autoFilled != null) {
      if (a.value.amount === autoFilled) a.value.amount = null
      autoFilled = null
    }
  },
  { immediate: true },
)
// 맞는 상대(k칸)가 대타 뒤에 있으면 안내 (입력한 데미지는 대타가 받음)
const subText = (side: BattleSide, slot: number, k: number) => {
  const a = s.value.actions[side][slot]
  const ui = userIdx(side, slot)
  const foe = foeOf(side)
  const ti = hitIdx(side, slot, k)
  if (!a?.move || gd.move(a.move)?.category === 'status') return ''
  if (ui == null || ti == null || !props.b.behindSub(side, ui, foe, ti, a.move)) return ''
  const sub = s.value.sides[foe].mons[ti]!.volatiles.substitute!
  return t('battle.subTarget', { hp: foe === 'mine' ? sub : `${Math.round(sub * 10) / 10}%` })
}
</script>

<style scoped>
.mode-chip {
  min-height: 20px;
  padding: 0 7px;
  font-size: 11px;
}
.cant-hint {
  margin: 4px 0 0;
}
.after-switch {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.act {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 8px;
  border-bottom: 1px dashed var(--line);
}
.slot-who {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 700;
  font-size: 13px;
}
.kind {
  display: flex;
  gap: 6px;
}
.move-row {
  display: flex;
  gap: 6px;
}
.called-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 6px;
}
.move-row .target {
  width: auto;
  max-width: 45%;
}
.mega {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  font-size: 12px;
  font-weight: 700;
  color: var(--mega);
}
.amount {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.amount.ally {
  padding: 6px 8px;
  border-radius: 8px;
  background: rgba(255, 181, 71, 0.08);
  border: 1px dashed rgba(255, 181, 71, 0.4);
}
.preview {
  padding: 6px 8px;
  border-radius: 8px;
  background: rgba(76, 201, 240, 0.08);
}
.amount-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}
.crit.sure {
  cursor: default;
  color: var(--text-2);
}
.crit {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: auto;
  font-size: 11px;
  letter-spacing: 0;
  cursor: pointer;
}
.risk {
  font-size: 12px;
  color: var(--warn);
  background: rgba(255, 181, 71, 0.08);
  border-radius: 8px;
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.fx-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}
.fx-row .crit {
  margin-left: 0;
}
.crit.guard {
  color: var(--warn);
}
.drain-pair {
  display: grid;
  grid-template-columns: 1fr auto 1fr auto;
  align-items: center;
  gap: 6px;
}
.small {
  font-size: 12px;
  margin: 0;
}
</style>
