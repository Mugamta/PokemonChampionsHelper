<!--
  게임 위에 띄우는 작은 창의 내용 (싱글, 창은 composables/useMiniWindow.ts)
  양쪽 필드 포켓몬·HP·선후공 + 내 기술이 주는 데미지 / 상대 기술에 받는 데미지 (지금 남은 HP 기준 확정/난수 N타)
-->
<template>
  <div class="mini">
    <div class="mons">
      <div v-for="side in SIDES" :key="side" class="mon" :class="side">
        <UiPokeSprite :id="mons[side]?.id ?? null" :size="38" />
        <div class="info">
          <strong class="name">{{ mons[side]?.name ?? t('battle.mini.none') }}</strong>
          <UiHpBar v-if="mons[side]" :percent="mons[side]!.percent" :label="mons[side]!.hp" />
        </div>
      </div>
    </div>
    <div class="state">
      <span v-if="speed" class="speed" :class="speed.tone">{{ speed.text }}</span>
      <span class="spacer" />
      <span v-if="!live.running.value" class="muted">{{ t('battle.mini.liveOff') }}</span>
      <span v-else-if="unsure" class="warn-text">{{ t('battle.mini.unsure') }}</span>
      <span v-else class="on"><i class="live-dot" />{{ t('recog.live.on') }}</span>
    </div>
    <template v-if="mi != null && oi != null">
      <section v-for="g in groups" :key="g.side" class="group" :class="g.side">
        <h4>{{ t(g.title) }}</h4>
        <p v-if="!g.rows.length" class="muted empty">{{ t('battle.mini.noMoves') }}</p>
        <div v-for="r in g.rows" :key="r.id" class="row">
          <span class="mv">
            <i class="dot" :style="{ background: `var(--t-${r.cell?.type})` }" />{{
              gd.name('moves', r.id)
            }}
          </span>
          <UiDamageCell :cell="r.cell" compact brief />
        </div>
      </section>
    </template>
    <p v-else class="muted empty">{{ t('battle.mini.waiting') }}</p>
  </div>
</template>

<script setup lang="ts">
import type { useBattle } from '~/composables/useBattle'
import type { useBattleAnalysis } from '~/composables/useBattleAnalysis'
import type { useLiveRecog } from '~/composables/useLiveRecog'
import type { BattleSide } from '~/utils/battleState'

const props = defineProps<{
  b: ReturnType<typeof useBattle>
  an: ReturnType<typeof useBattleAnalysis>
  live: ReturnType<typeof useLiveRecog>
}>()
const { t } = useI18n()
const gd = useGameData()
const SIDES: BattleSide[] = ['mine', 'opp']
const s = computed(() => props.b.state.value!)
const mi = computed(() => props.an.activeIdx('mine'))
const oi = computed(() => props.an.activeIdx('opp'))

const monOf = (side: BattleSide, idx: number | null) => {
  const id = idx == null ? null : props.b.resolveAt(side, idx)?.species.id
  if (idx == null || !id) return null
  const hp = s.value.sides[side].mons[idx]!.hp
  const max = side === 'mine' ? props.b.maxHp('mine', idx) : 100
  return {
    id,
    name: gd.name('pokemon', id),
    percent: (hp / Math.max(1, max)) * 100,
    hp: side === 'mine' ? `${Math.round(hp)}/${max}` : `${Math.round(hp)}%`,
  }
}
const mons = computed(() => ({ mine: monOf('mine', mi.value), opp: monOf('opp', oi.value) }))
const unsure = computed(() => SIDES.some((side) => props.live.status[side] === 'unsure'))

// 스피드만으로 본 선후공 (우선도가 다른 기술은 따로)
const speed = computed(() => {
  if (mi.value == null || oi.value == null) return null
  const first = props.b.speedOrder(mi.value, oi.value)?.first
  if (first === 'mine') return { text: t('battle.iMovedFirst'), tone: 'mine' }
  if (first === 'opp') return { text: t('battle.oppMovedFirst'), tone: 'opp' }
  return { text: t(first === 'tie' ? 'battle.mini.tie' : 'battle.mini.speedUnknown'), tone: '' }
})

const attacks = (moves: string[]) =>
  moves.filter((m) => m && gd.move(m) && gd.move(m)!.category !== 'status')
const groups = computed(() => {
  const m = mi.value
  const o = oi.value
  if (m == null || o == null) return []
  return [
    {
      side: 'mine',
      title: 'battle.mini.deal',
      rows: attacks(props.b.resolveAt('mine', m)?.slot.moves ?? []).map((id) => ({
        id,
        cell: props.an.mineVsActual(m, id, o),
      })),
    },
    {
      side: 'opp',
      title: 'battle.mini.take',
      rows: attacks(props.b.resolveAt('opp', o)?.slot.moves ?? []).map((id) => ({
        id,
        cell: props.an.oppVsMine(o, id, m),
      })),
    },
  ]
})
</script>

<style scoped>
.mini {
  min-height: 100vh;
  box-sizing: border-box;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  background: var(--bg-1);
  color: var(--text);
}
.mons {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.mon {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.info {
  flex: 1;
  min-width: 0;
}
.name {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.state {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
}
.spacer {
  flex: 1;
}
.speed {
  font-weight: 700;
  color: var(--text-2);
}
.speed.mine {
  color: var(--mine);
}
.speed.opp {
  color: var(--opp);
}
.on {
  color: var(--text-2);
}
.live-dot,
.dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-right: 5px;
}
.live-dot {
  background: var(--good);
}
.group {
  border-left: 3px solid var(--mine);
  padding-left: 8px;
}
.group.opp {
  border-color: var(--opp);
}
h4 {
  margin: 0 0 2px;
  font-size: 11px;
  color: var(--text-2);
}
.row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 0;
}
.mv {
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.empty {
  margin: 0;
}
</style>
