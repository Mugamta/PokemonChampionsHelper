// composables/useTune.ts
// 세부조정 화면(/tune): 내 포켓몬 하나 ↔ 사용률 상위 TUNE_TOP_N 마리(가장 많이 쓴 배치 = 통계 자동 배치).
// 공격 = 내 기술 → 상대, 내구 = 상대 주력기(채용률 MAIN_MOVE_SHARE 이상 공격기) → 나. 레벨 50.
// 계산 조건(날씨·필드·공간·양쪽 벽)은 state.field. 내구에서 나에게 무효인 주력기는 빼고(immune),
// 남은 주력기 중 어떤 배분·성격(MAX_BULK)으로도 확정 1타인 것은 unavoidable (화면에서 "조정 무의미" 로 따로).
// 내 포켓몬은 localStorage 'pch-tune-v1' 에 자동 저장 (파티에서 불러오거나 파티 슬롯에 반영). 분류·집계는 utils/tune.ts

import { useAutoSet } from '~/composables/useAutoSet'
import { useUsageKind } from '~/composables/useUsageKind'
import type { Cell, ResolvedSlot } from '~/composables/useTeamCalc'
import { topUsage, type UsageSet } from '~/utils/autoSet'
import { isSpreadMove } from '~/utils/damage'
import { slotSpecies } from '~/utils/teamSuggest'
import {
  mainMoves,
  MAX_BULK,
  restoreTuneField,
  TUNE_TOP_N,
  tuneFieldState,
  unavoidableOhko,
  emptyTuneField,
  type MainMove,
  type TuneField,
} from '~/utils/tune'
import { emptySlot, type TeamSlot } from '~/utils/types'

const STORAGE_KEY = 'pch-tune-v1'

export interface TuneState {
  slot: TeamSlot
  megaOn: boolean
  altOn: boolean | null
  from: number | null // 불러온 파티 슬롯 (반영 버튼용)
  field: TuneField
}
const emptyTune = (): TuneState => ({
  slot: emptySlot(),
  megaOn: true,
  altOn: null,
  from: null,
  field: emptyTuneField(),
})

// 견줄 상대 하나 (통계 배치)
export interface TuneOpp {
  id: string // 통계 항목 id (폼)
  rank: number // 사용률 순위 (이 목록에서의 순서, 1부터)
  usage: UsageSet
  slot: TeamSlot
  r: ResolvedSlot // 계산 폼 (메가스톤이면 메가)
  main: MainMove[] // 주력기
}
export interface TuneDefense {
  move: MainMove
  cell: Cell | null
  unavoidable: boolean // 어떤 배분·성격으로도 확정 1타 (조정 무의미)
}
export interface TuneRow {
  opp: TuneOpp
  attack: (Cell | null)[] // 내 기술 칸 (myMoves 순서)
  defense: TuneDefense[] // 상대 주력기 → 나 (나에게 무효인 기술은 뺌)
  immune: MainMove[] // 나에게 무효라서 뺀 주력기
}

let hydrated = false

export function useTune() {
  const state = useState<TuneState>('tune', emptyTune)
  const gd = useGameData()
  const calc = useTeamCalc()
  const reg = useRegulation()
  const kind = useUsageKind()
  const auto = useAutoSet()

  if (import.meta.client && !hydrated) {
    hydrated = true
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
      if (saved) {
        const e = emptyTune()
        state.value = {
          ...e,
          ...saved,
          slot: { ...e.slot, ...saved.slot, sp: { ...e.slot.sp, ...saved.slot?.sp } },
          field: restoreTuneField(saved.field),
        }
      }
    } catch {
      // 저장분이 깨졌으면 무시
    }
    watch(
      state,
      (v) => {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(v))
        } catch {
          // 저장 실패(용량 초과/차단)는 무시
        }
      },
      { deep: true },
    )
  }

  // 파티 슬롯을 불러오기 / 지금 포켓몬을 그 슬롯에 반영
  const mine = useTeam('mine')
  const load = (i: number) => {
    const s = mine.slots.value[i]
    if (!s?.species) return
    state.value = {
      ...state.value,
      slot: JSON.parse(JSON.stringify(s)),
      megaOn: mine.megaOn.value[i] ?? true,
      altOn: mine.altOn.value[i] ?? null,
      from: i,
    }
  }
  const saveBack = () => {
    const i = state.value.from
    if (i == null || !mine.slots.value[i]) return
    mine.slots.value[i] = JSON.parse(JSON.stringify(state.value.slot))
    mine.megaOn.value[i] = state.value.megaOn
  }

  const me = computed(() =>
    calc.resolve(state.value.slot, state.value.megaOn, state.value.altOn ?? undefined),
  )
  // 내 공격기 (상태기·빈 칸 제외, 겹치면 하나)
  const myMoves = computed(() => [
    ...new Set(
      state.value.slot.moves.filter(
        (id) => id && gd.move(id) && gd.move(id)!.category !== 'status',
      ),
    ),
  ])

  // 상대 목록: 현재 레귤레이션 통계의 상위 TUNE_TOP_N (출전 가능한 것만). 표를 받는 중이면 undefined, 통계 없으면 null
  const opps = computed<TuneOpp[] | null | undefined>(() => {
    const t = auto.table.value
    const data = gd.data.value
    if (t === undefined || !data) return undefined
    if (!t) return null
    const out: TuneOpp[] = []
    for (const u of topUsage(t, TUNE_TOP_N * 2)) {
      if (out.length >= TUNE_TOP_N) break
      const species = slotSpecies(data.pokemon, u.id)
      if (!reg.isAllowed(species)) continue
      const set = auto.build(species, [], true, u.id)
      if (!set) continue
      const slot: TeamSlot = {
        ...emptySlot(),
        species,
        ability: set.ability,
        item: set.item,
        nature: set.nature,
        sp: { ...set.sp },
        moves: [...set.moves],
      }
      const r = calc.resolve(slot, true)
      // 계산 폼이 이미 있으면 건너뜀 (유대개굴닌자 통계의 도구 1위가 개굴닌자나이트라 메가개굴닌자로 겹치는 경우 등)
      if (!r || out.some((o) => o.r.species.id === r.species.id)) continue
      out.push({
        id: u.id,
        rank: out.length + 1,
        usage: u,
        slot,
        r,
        main: mainMoves(t.pokemon[u.id], data.moves),
      })
    }
    return out
  })

  // 더블이면 광역기 0.75배
  const optsFor = (moveId: string) =>
    kind.value === 'double' && isSpreadMove(gd.move(moveId)) ? { spread: true } : {}

  const rows = computed<TuneRow[]>(() => {
    const r = me.value
    const list = opps.value
    if (!r || !list) return []
    const doubles = kind.value === 'double'
    const f = state.value.field
    const atkField = tuneFieldState(f, 'opp', doubles)
    const defField = tuneFieldState(f, 'mine', doubles)
    const myAtk = calc.combatant(calc.attackForm(r))
    const myDef = calc.combatant(r)
    // 가장 단단한 배분들 (조정 무의미 판정용, 지금 폼·특성·도구 그대로)
    const maxed = MAX_BULK.map((b) =>
      calc.combatant(r, { stats: calc.statsWith(r, b.sp, b.nature) }),
    )
    return list.map((opp) => {
      const oppDef = calc.combatant(opp.r)
      const oppAtk = calc.combatant(calc.attackForm(opp.r))
      const defense: TuneDefense[] = []
      const immune: MainMove[] = []
      for (const move of opp.main) {
        const cell = calc.cell(move.id, oppAtk, myDef, defField, optsFor(move.id))
        if (cell?.immune) {
          immune.push(move)
          continue
        }
        // 지금 확정 1타일 때만 가장 단단한 배분으로 다시 계산
        const unavoidable =
          !!cell &&
          unavoidableOhko([cell]) &&
          unavoidableOhko(
            maxed.map((d) => calc.cell(move.id, oppAtk, d, defField, optsFor(move.id))),
          )
        defense.push({ move, cell, unavoidable })
      }
      return {
        opp,
        attack: myMoves.value.map((m) => calc.cell(m, myAtk, oppDef, atkField, optsFor(m))),
        defense,
        immune,
      }
    })
  })

  return { state, me, myMoves, opps, rows, load, saveBack, kind }
}
