// composables/useTune.ts
// 세부조정 화면(/tune): 내 포켓몬 하나 ↔ 사용률 상위 TUNE_TOP_N 마리(가장 많이 쓴 배치 = 통계 자동 배치).
// 공격 = 내 기술 → 상대, 내구 = 상대 주력기(채용률 MAIN_MOVE_SHARE 이상 공격기) → 나. 레벨 50.
// 계산 조건(날씨·필드·공간·양쪽 벽·랭크·상태이상)은 state.field. 내구에서 나에게 무효인 주력기는 빼고(immune),
// 남은 주력기 중 어떤 배분·성격(MAX_BULK)으로도 확정 1타인 것은 unavoidable (화면에서 "조정 무의미" 로 따로).
// 상대는 하나씩 직접 조정할 수 있다 (overrides: 통계 항목 id → 슬롯·메가·랭크·상태이상, null 이면 공통 조건).
// 조정한 상대의 내구 계산은 그 슬롯의 공격기로 (처음엔 주력기를 넣어 둠).
// 상대마다 실전 스피드(speed)를 내 스피드(mySpeed)와 견줘 색으로 (색은 speedColors, null = 테마 기본색).
// 내 포켓몬·조건·조정한 상대·스피드 색은 localStorage 'pch-tune-v1' 에 자동 저장 (파티에서 불러오거나 파티 슬롯에 반영). 분류·집계는 utils/tune.ts

import { useAutoSet } from '~/composables/useAutoSet'
import { useUsageKind } from '~/composables/useUsageKind'
import type { Cell, ResolvedSlot } from '~/composables/useTeamCalc'
import { topUsage, type UsageSet } from '~/utils/autoSet'
import { isSpreadMove } from '~/utils/damage'
import { slotSpecies } from '~/utils/teamSuggest'
import {
  editMoves,
  mainMoves,
  slotMoves,
  MAX_BULK,
  restoreRanks,
  restoreTuneField,
  TUNE_TOP_N,
  tuneFieldState,
  tuneSpeed,
  tuneStatus,
  unavoidableOhko,
  emptyTuneField,
  type MainMove,
  type TuneBoost,
  type TuneField,
} from '~/utils/tune'
import { emptySlot, type Status, type TeamSlot } from '~/utils/types'

const STORAGE_KEY = 'pch-tune-v1'

export interface TuneState {
  slot: TeamSlot
  megaOn: boolean
  altOn: boolean | null
  from: number | null // 불러온 파티 슬롯 (반영 버튼용)
  field: TuneField
  overrides: Record<string, TuneOverride> // 직접 조정한 상대 (통계 항목 id)
  speedColors: TuneSpeedColors
}
// 스피드 색 (#rrggbb, null = 테마 기본색)
export interface TuneSpeedColors {
  faster: string | null // 상대가 나보다 빠름
  slower: string | null // 상대가 나보다 느림
}
export interface TuneOverride {
  slot: TeamSlot
  megaOn: boolean
  ranks: Record<TuneBoost, number> | null // null = 공통 조건 (상대 쪽 랭크)
  status: Status | null // null = 공통 조건
}
const emptyTune = (): TuneState => ({
  slot: emptySlot(),
  megaOn: true,
  altOn: null,
  from: null,
  field: emptyTuneField(),
  overrides: {},
  speedColors: { faster: null, slower: null },
})

// 견줄 상대 하나 (통계 배치)
export interface TuneOpp {
  id: string // 통계 항목 id (폼)
  rank: number // 사용률 순위 (이 목록에서의 순서, 1부터)
  usage: UsageSet
  slot: TeamSlot // 계산에 쓰는 슬롯 (조정했으면 조정한 것)
  statSlot: TeamSlot // 통계 배치
  r: ResolvedSlot // 계산 폼 (메가스톤이면 메가)
  main: MainMove[] // 내구 계산 기술: 주력기 (조정했으면 그 슬롯의 공격기)
  edited: TuneOverride | null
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
  speed: number // 상대 실전 스피드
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
          // 예전 저장분(스피드 랭크 없음)도 랭크 키를 채움
          overrides: Object.fromEntries(
            Object.entries((saved.overrides ?? {}) as Record<string, TuneOverride>).map(
              ([k, o]) => [k, { ...o, ranks: o.ranks ? restoreRanks(o.ranks) : null }],
            ),
          ),
          speedColors: { ...e.speedColors, ...saved.speedColors },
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
      const statSlot: TeamSlot = {
        ...emptySlot(),
        species,
        ability: set.ability,
        item: set.item,
        nature: set.nature,
        sp: { ...set.sp },
        moves: [...set.moves],
      }
      const ov = state.value.overrides[u.id] ?? null
      const slot = ov?.slot ?? statSlot
      const r = calc.resolve(slot, ov?.megaOn ?? true)
      // 계산 폼이 이미 있으면 건너뜀 (유대개굴닌자 통계의 도구 1위가 개굴닌자나이트라 메가개굴닌자로 겹치는 경우 등)
      if (!r || out.some((o) => o.r.species.id === r.species.id)) continue
      out.push({
        id: u.id,
        rank: out.length + 1,
        usage: u,
        slot,
        statSlot,
        r,
        main: ov
          ? slotMoves(ov.slot.moves, t.pokemon[u.id], data.moves)
          : mainMoves(t.pokemon[u.id], data.moves),
        edited: ov,
      })
    }
    return out
  })

  // 실전 스피드 (계산 조건의 날씨·필드·매직룸·상태이상, 조정한 상대는 따로 정한 상태이상)
  const speedOf = (x: ResolvedSlot, side: 'mine' | 'opp', ov?: TuneOverride | null) => {
    const f = state.value.field
    return tuneSpeed(
      {
        spe: x.stats.spe,
        ability: x.ability,
        item: x.slot.item,
        status: tuneStatus(ov?.status ?? f.status[side], x.species.types, x.ability),
        boost: (ov?.ranks ?? f.ranks[side]).spe,
        tailwind: f.tailwind[side],
      },
      f,
    )
  }
  const mySpeed = computed(() => (me.value ? speedOf(me.value, 'mine') : null))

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
    // 랭크·상태이상 (상태이상은 걸릴 수 있는 포켓몬만)
    // 조정한 상대는 따로 정한 랭크·상태이상이 있으면 그것
    const mon = (x: ResolvedSlot, side: 'mine' | 'opp', ov?: TuneOverride | null) => ({
      boosts: ov?.ranks ?? f.ranks[side],
      status: tuneStatus(ov?.status ?? f.status[side], x.species.types, x.ability),
    })
    const myAtk = calc.combatant(calc.attackForm(r), mon(r, 'mine'))
    const myDef = calc.combatant(r, mon(r, 'mine'))
    // 가장 단단한 배분들 (조정 무의미 판정용, 지금 폼·특성·도구 그대로)
    const maxed = MAX_BULK.map((b) =>
      calc.combatant(r, { ...mon(r, 'mine'), stats: calc.statsWith(r, b.sp, b.nature) }),
    )
    return list.map((opp) => {
      const oppDef = calc.combatant(opp.r, mon(opp.r, 'opp', opp.edited))
      const oppAtk = calc.combatant(calc.attackForm(opp.r), mon(opp.r, 'opp', opp.edited))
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
        speed: speedOf(opp.r, 'opp', opp.edited),
      }
    })
  })

  // 상대 조정 시작 (이미 조정 중이면 그대로) / 통계 배치로 되돌리기
  const editOpp = (opp: TuneOpp) => {
    if (state.value.overrides[opp.id]) return
    state.value.overrides[opp.id] = {
      slot: { ...JSON.parse(JSON.stringify(opp.statSlot)), moves: editMoves(opp.main) },
      megaOn: true,
      ranks: null,
      status: null,
    }
  }
  const resetOpp = (id: string) => {
    state.value.overrides = Object.fromEntries(
      Object.entries(state.value.overrides).filter(([k]) => k !== id),
    )
  }

  return { state, me, mySpeed, myMoves, opps, rows, load, saveBack, kind, editOpp, resetOpp }
}
