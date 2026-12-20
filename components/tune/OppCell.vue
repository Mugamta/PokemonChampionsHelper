<!--
  세부조정: 표의 포켓몬 칸들 (td 여러 개). 이름 | 도구 | 특성 | 성격 | 능력P 6칸 | 조정 버튼 — 줄끼리 세로로 맞도록 열을 나눔.
  opp = null 이면 내 포켓몬 (조정 버튼 없음). 머리글은 OppHead.vue, 공격·내구·스피드 탭이 같이 씀
-->
<template>
  <td>
    <div class="mon">
      <UiPokeSprite v-if="r" :id="r.species.id" :size="32" />
      <div class="mon-text">
        <span v-if="r" class="mon-name"
          >{{ gd.name('pokemon', r.species.id) }}
          <span v-if="!opp" class="me-tag">{{ t('tune.rank.me') }}</span>
          <span v-else-if="opp.edited" class="edited">{{ t('tune.edit.edited') }}</span></span
        >
        <span v-if="ownText" class="own muted">{{ ownText }}</span>
      </div>
    </div>
  </td>
  <td>
    <UiItemIcon v-if="slot.item" :id="slot.item" :size="20" />
  </td>
  <td class="muted">{{ r ? gd.name('abilities', r.ability) : '' }}</td>
  <td class="muted">{{ gd.name('natures', slot.nature) }}</td>
  <td v-for="s in STATS" :key="s" class="sp num" :class="{ zero: !slot.sp[s] }">
    {{ slot.sp[s] }}
  </td>
  <td>
    <button v-if="opp" type="button" class="btn btn-sm edit-btn" @click="emit('edit', opp)">
      {{ t('tune.edit.button') }}
    </button>
  </td>
</template>

<script setup lang="ts">
import { useTune, type TuneOpp } from '~/composables/useTune'
import { rankText } from '~/utils/tune'

const props = defineProps<{ opp: TuneOpp | null }>()
const emit = defineEmits<{ edit: [opp: TuneOpp] }>()
const { t } = useI18n()
const gd = useGameData()
const tune = useTune()

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const
const r = computed(() => (props.opp ? props.opp.r : tune.me.value))
const slot = computed(() => (props.opp ? props.opp.slot : tune.state.value.slot))
// 이 상대만 따로 정한 랭크·상태이상 (이름 아래)
const ownText = computed(() => {
  const e = props.opp?.edited
  return [
    e?.ranks && rankText(e.ranks, (k) => t('stat.' + k)),
    e?.status && t('status.' + e.status),
  ]
    .filter(Boolean)
    .join(' · ')
})
</script>

<style scoped>
td {
  /* 내용만큼만 (남는 폭은 기술 칸으로) */
  width: 1%;
  padding: 4px 6px;
  border-bottom: 1px solid var(--line-soft);
  vertical-align: middle;
  white-space: nowrap;
}
.mon {
  display: flex;
  align-items: center;
  gap: 6px;
}
.mon-text {
  display: flex;
  flex-direction: column;
}
.mon-name {
  font-weight: 600;
}
.own {
  font-size: 11px;
}
.edited,
.me-tag {
  margin-left: 4px;
  font-size: 10px;
  font-weight: 600;
  color: var(--accent-text);
}
.me-tag {
  font-weight: 700;
  color: var(--mine);
}
.sp {
  min-width: 22px;
  padding: 4px 3px;
  text-align: right;
}
.zero {
  color: var(--text-3);
}
.edit-btn {
  padding: 2px 8px;
  font-size: 11px;
}
</style>
