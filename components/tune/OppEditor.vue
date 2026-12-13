<!--
  세부조정: 상대 하나 직접 조정 (VS 화면처럼). 특성·도구·성격·능력P·기술·메가 (TeamSlotEditor, 포켓몬은 고정)
  + 이 상대만의 랭크·상태이상 (끄면 계산 조건의 상대 진영 값). 고치면 바로 표에 반영, "통계 배치로" = 조정 취소.
  내구 계산 기술 = 여기 기술 칸의 공격기 (처음엔 주력기). 상태: useTune().state.overrides[id]
-->
<template>
  <v-dialog v-model="open" max-width="520" scrollable>
    <section v-if="open && ov" class="panel panel-pad opp-editor">
      <h3 class="panel-title">
        {{ t('tune.edit.title', { name: gd.name('pokemon', ov.slot.species) }) }}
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
        <p class="muted hint">{{ t('tune.edit.hint') }}</p>
        <TeamSlotEditor
          v-model:slot="ov.slot"
          v-model:mega-on="ov.megaOn"
          :index="0"
          :species-ids="[ov.slot.species]"
        />
        <label class="own">
          <input type="checkbox" :checked="ov.ranks != null" @change="toggleOwn" />
          {{ t('tune.edit.own') }}
        </label>
        <TuneRankStatus
          v-if="ov.ranks"
          v-model:ranks="ov.ranks"
          :status="ov.status ?? ''"
          @update:status="ov.status = $event"
        />
      </div>
      <div class="actions">
        <button type="button" class="btn btn-sm" @click="reset">{{ t('tune.edit.reset') }}</button>
        <button type="button" class="btn btn-sm btn-primary" @click="open = false">
          {{ t('tune.edit.done') }}
        </button>
      </div>
    </section>
  </v-dialog>
</template>

<script setup lang="ts">
import { useTune } from '~/composables/useTune'

const props = defineProps<{ id: string | null }>()
const open = defineModel<boolean>('open', { required: true })
const { t } = useI18n()
const gd = useGameData()
const tune = useTune()

const ov = computed(() => (props.id ? tune.state.value.overrides[props.id] : undefined))

// 이 상대만의 랭크·상태이상: 켜면 지금 공통 조건을 복사해서 시작
const toggleOwn = () => {
  const o = ov.value
  if (!o) return
  const f = tune.state.value.field
  if (o.ranks) {
    o.ranks = null
    o.status = null
  } else {
    o.ranks = { ...f.ranks.opp }
    o.status = f.status.opp
  }
}
const reset = () => {
  if (props.id) tune.resetOpp(props.id)
  open.value = false
}
</script>

<style scoped>
.opp-editor {
  display: flex;
  flex-direction: column;
  max-height: 88vh;
}
.panel-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.spacer {
  flex: 1;
}
.body-scroll {
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hint {
  margin: 0;
  font-size: 12px;
}
.own {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  margin-top: 4px;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 10px;
}
</style>
