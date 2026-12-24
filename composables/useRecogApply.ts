// composables/useRecogApply.ts
// 배틀 화면 인식 결과(양쪽 필드 포켓몬·메가진화·HP)를 배틀 상태와 견주고 적용한다 (싱글).
// 스크린샷 한 장(BattleRecog)과 실시간 인식(useLiveRecog)이 같이 쓴다.

import type { useBattle } from '~/composables/useBattle'
import type { PlateSideInput } from '~/composables/useScreenRecog'
import type { BattleSide } from '~/utils/battleState'

export interface RecogDiff {
  idx: number
  /** 화면에 나온 폼 id */
  id: string
  /** 지금 필드와 다르면 바뀌기 전 칸 번호 (null = 비어 있었음), 같으면 undefined */
  switchFrom: number | null | undefined
  mega: boolean
  /** 화면의 HP 가 지금과 다르면 그 값, 같으면 null */
  hp: number | null
  curHp: number
}

export function useRecogApply(b: ReturnType<typeof useBattle>) {
  const gd = useGameData()

  // ── 후보: 그 진영 파티(내 쪽 = 선출한 포켓몬)와 그 메가 폼 ─────────────
  const slotsOf = (side: BattleSide) => (side === 'opp' ? b.oppSlots.value : b.mineSlots.value)
  const formsOf = (species: string) => [
    species,
    ...Object.values(gd.data.value?.pokemon ?? {})
      .filter((p) => p.mega?.from === species)
      .map((p) => p.id),
  ]
  // 폼 id → 파티 칸 번호 (같은 종은 한 마리뿐)
  const idxOf = (side: BattleSide, id: string) => {
    const i = slotsOf(side).findIndex((s) => !!s.species && formsOf(s.species).includes(id))
    return i < 0 ? null : i
  }
  const inputOf = (side: BattleSide): PlateSideInput => ({
    ids: slotsOf(side).flatMap((s) => (s.species ? formsOf(s.species) : [])),
    maxHpOf: (id) => {
      const i = idxOf(side, id)
      return side === 'mine' && i != null ? b.maxHp('mine', i) : 0
    },
  })
  const inputs = () => ({ opp: inputOf('opp'), mine: inputOf('mine') })

  // ── 지금 상태와 다른 점 ─────────────
  const diffOf = (side: BattleSide, id: string, screenHp: number | null): RecogDiff | null => {
    const s = b.state.value
    const idx = id ? idxOf(side, id) : null
    if (!s || idx == null) return null
    const sd = s.sides[side]
    const cur = sd.active[0] ?? null
    const m = sd.mons[idx]!
    // 메가 폼으로 보임: 상대는 메가스톤을 확정하면 되고, 내 쪽은 지닌 도구가 그 메가스톤일 때만
    const mega =
      !!gd.pokemon(id)?.mega &&
      !m.megaOn &&
      (side === 'opp' || b.resolveAt(side, idx, true)?.species.id === id)
    const hp = screenHp != null && Math.round(screenHp) !== Math.round(m.hp) ? screenHp : null
    return { idx, id, switchFrom: cur !== idx ? cur : undefined, mega, hp, curHp: m.hp }
  }

  // ── 적용 (되돌리기 기록은 부르는 쪽이 먼저 남긴다) ─────────────
  const applyDiffs = (diffs: Record<BattleSide, RecogDiff | null>) => {
    const s = b.state.value
    if (!s) return
    for (const side of ['opp', 'mine'] as const) {
      const d = diffs[side]
      if (!d) continue
      const m = s.sides[side].mons[d.idx]!
      // 쓰러진 것으로 되어 있는데 화면에 나와 있으면 HP 부터 (쓰러진 포켓몬은 내보낼 수 없음)
      if (d.hp != null && m.hp <= 0) m.hp = d.hp
      if (d.switchFrom !== undefined)
        b.sendOut(side, 0, d.idx, b.editMode.value ? 'correct' : 'switch')
      if (d.mega) {
        const stone = gd.pokemon(d.id)?.mega?.item
        // 상대가 메가진화했으면 그 메가스톤이 확정
        if (side === 'opp' && stone && b.resolveAt(side, d.idx, true)?.species.id !== d.id)
          b.confirmItem('opp', d.idx, stone)
        b.setMega(side, d.idx, true)
      }
      // 교체 효과(설치기 등)로 HP 가 바뀌었어도 화면의 HP 가 맞다
      if (d.hp != null) m.hp = d.hp
    }
  }

  return { idxOf, inputs, diffOf, applyDiffs }
}
