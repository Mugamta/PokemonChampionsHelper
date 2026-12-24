// composables/useTune.ts
// 세부조정 화면(/tune): 내 포켓몬 하나 ↔ 사용률 상위 TUNE_TOP_N 마리(가장 많이 쓴 배치 = 통계 자동 배치).
// 공격 = 내 기술 → 상대, 내구 = 상대 주력기(채용률 MAIN_MOVE_SHARE 이상 공격기) → 나. 레벨 50.
// 계산 조건(날씨·필드·공간·양쪽 벽·랭크·상태이상)은 state.field. 내구에서 나에게 무효인 주력기는 빼고(immune),
// 남은 주력기 중 어떤 배분·성격(MAX_BULK)으로도 확정 1타인 것은 unavoidable (화면에서 "조정 무의미" 로 따로).
// 상대는 하나씩 직접 조정할 수 있다 (overrides: 통계 항목 id → 슬롯·메가·랭크·상태이상, null 이면 공통 조건).
// 조정한 상대의 내구 계산은 그 슬롯의 공격기로 (처음엔 주력기를 넣어 둠).
// 상대마다 실전 스피드(oppSpeed)를 내 스피드(mySpeed)와 견줘 색으로 (색은 speedColors, null = 테마 기본색).
// 내 포켓몬·조건·조정한 상대·스피드 색은 localStorage 'pch-tune-v1' 에 자동 저장 (파티에서 불러오거나 파티 슬롯에 반영). 분류·집계는 utils/tune.ts

import { useAutoSet } from '~/composables/useAutoSet'
import { useUsageKind } from '~/composables/useUsageKind'
import type { Cell, ResolvedSlot } from '~/composables/useTeamCalc'
import { topUsage, type UsageSet } from '~/utils/autoSet'
import { isSpreadMove, powerIndex, type Combatant, type FieldState } from '~/utils/damage'
import { slotSpecies } from '~/utils/teamSuggest'
import {
  bulkItemMod,
  bulkNow,
  bulkSteps,
  powerStat,
  powerStepStats,
  RANK_POWER_STEPS,
  compareKo,
  koChanged,
  spreadDiff,
  neutralKoBucket,
  type KoBucket,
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
  type RankValue,
  type TuneBoost,
  type TuneField,
} from '~/utils/tune'
import { emptySlot, type Move, type StatTable, type Status, type TeamSlot } from '~/utils/types'

const STORAGE_KEY = 'pch-tune-v1'

export interface TuneState {
  slot: TeamSlot
  megaOn: boolean
  altOn: boolean | null
  from: number | null // 불러온 파티 슬롯 (반영 버튼용)
  field: TuneField
  overrides: Record<string, TuneOverride> // 직접 조정한 상대 (통계 항목 id)
  speedColors: TuneSpeedColors
  base: TuneBase | null // "변화" 의 기준 배분 (null = 아직 없음)
  rankEffective: boolean // 결정력·내구 순: 타입 상성을 넣은 실질 값으로 (false = 상성 없는 값)
}
// "변화" 기준: 포켓몬을 고르거나 불러왔을 때(또는 "지금을 기준으로")의 능력P·성격
export interface TuneBase {
  species: string
  sp: StatTable
  nature: string
}
// 기준 배분 → 지금 배분에서 확정/난수 N타가 바뀐 칸 하나
export interface TuneChange {
  opp: TuneOpp
  move: string
  before: Cell | null
  after: Cell | null
  better: boolean // 나에게 유리해짐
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
  base: null,
  rankEffective: true,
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
}

// 결정력·내구 순위 한 줄 (opp = null 이면 내 포켓몬)
export interface TuneRankPower extends RankValue {
  move: string // 상대 = 나를 가장 아프게 때리는 기술, 나 = 결정력이 가장 높은 기술
  eff: number // 나에게 들어가는 배율 (값에 곱해 둠, 내 줄은 1)
}
export interface TuneRankBulk extends RankValue {
  move: string | null // 환산에 쓴 내 기술 (null = 그 쪽으로 받는 내 기술 없음 → 상성 없는 값)
  eff: number
}
export interface TuneRankRow {
  opp: TuneOpp | null
  r: ResolvedSlot
  power: Record<'all' | 'physical' | 'special', TuneRankPower | null> // 분류별 가장 높은 기술
  bulk: Record<'phys' | 'spec', TuneRankBulk | RankValue | null> // null = 내 기술이 전부 무효
  vs: TuneRankVs | null // 실제 결과 (상대 줄만)
}
export interface TuneRankVs {
  power: Record<'all' | 'physical' | 'special', Cell | null> // 그 분류 최고 결정력 기술 → 나
  phys: { move: string; cell: Cell | null } | null // 내 기술 중 방어로 받는 것 → 상대 (가장 강한 것)
  spec: { move: string; cell: Cell | null } | null
}
// 맞는 쪽이 방어로 받나 특방으로 받나 (사이코쇼크류는 특수지만 방어)
const hitsStat = (mv: Move) =>
  mv.category === 'physical' || ['psyshock', 'psystrike', 'secretsword'].includes(mv.id)
    ? 'def'
    : 'spd'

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
    resetBase()
  }
  // 지금 배분을 "변화" 의 기준으로
  const resetBase = () => {
    const { species, sp, nature } = state.value.slot
    state.value.base = species ? { species, sp: { ...sp }, nature } : null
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
  const oppSpeed = (o: TuneOpp) => speedOf(o.r, 'opp', o.edited)

  // 더블이면 광역기 0.75배
  const optsFor = (moveId: string, attacker: Combatant, field: FieldState) =>
    kind.value === 'double' && isSpreadMove(gd.move(moveId), { attacker, field })
      ? { spread: true }
      : {}

  // 계산 공통: 필드(내가 때릴 때 / 맞을 때), 랭크·상태이상(상태이상은 걸릴 수 있는 포켓몬만,
  // 조정한 상대는 따로 정한 랭크·상태이상이 있으면 그것), 내 공격·방어 combatant
  const ctx = computed(() => {
    const r = me.value
    if (!r) return null
    const doubles = kind.value === 'double'
    const f = state.value.field
    const mon = (x: ResolvedSlot, side: 'mine' | 'opp', ov?: TuneOverride | null) => ({
      boosts: ov?.ranks ?? f.ranks[side],
      status: tuneStatus(ov?.status ?? f.status[side], x.species.types, x.ability),
    })
    return {
      r,
      f,
      mon,
      atkField: tuneFieldState(f, 'opp', doubles),
      defField: tuneFieldState(f, 'mine', doubles),
      myAtk: calc.combatant(calc.attackForm(r), mon(r, 'mine')),
      myDef: calc.combatant(r, mon(r, 'mine')),
    }
  })

  const rows = computed<TuneRow[]>(() => {
    const c = ctx.value
    const list = opps.value
    if (!c || !list) return []
    const { r, mon, atkField, defField, myAtk, myDef } = c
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
        const cell = calc.cell(move.id, oppAtk, myDef, defField, optsFor(move.id, oppAtk, defField))
        if (cell?.immune) {
          immune.push(move)
          continue
        }
        // 지금 확정 1타일 때만 가장 단단한 배분으로 다시 계산
        const unavoidable =
          !!cell &&
          unavoidableOhko([cell]) &&
          unavoidableOhko(
            maxed.map((d) =>
              calc.cell(move.id, oppAtk, d, defField, optsFor(move.id, oppAtk, defField)),
            ),
          )
        defense.push({ move, cell, unavoidable })
      }
      return {
        opp,
        attack: myMoves.value.map((m) =>
          calc.cell(m, myAtk, oppDef, atkField, optsFor(m, myAtk, atkField)),
        ),
        defense,
        immune,
      }
    })
  })

  // ── 변화 ─────────────
  // 기준 배분(state.base) → 지금 배분에서 확정/난수 N타가 바뀐 칸. 배분·성격만 되돌려 다시 계산하므로
  // 특성·도구·기술·계산 조건·상대 조정은 양쪽 다 지금 것
  const changes = computed<Record<'attack' | 'defense', TuneChange[]>>(() => {
    const out: Record<'attack' | 'defense', TuneChange[]> = { attack: [], defense: [] }
    const { base, slot, megaOn, altOn } = state.value
    const c = ctx.value
    if (!c || !base || base.species !== slot.species) return out
    if (base.nature === slot.nature && !spreadDiff(base.sp, slot.sp).length) return out
    const old = calc.resolve(
      { ...slot, sp: base.sp, nature: base.nature },
      megaOn,
      altOn ?? undefined,
    )
    if (!old) return out
    const oldAtk = calc.combatant(calc.attackForm(old), c.mon(old, 'mine'))
    const oldDef = calc.combatant(old, c.mon(old, 'mine'))
    for (const { opp, attack, defense } of rows.value) {
      const mon = c.mon(opp.r, 'opp', opp.edited)
      const oppDef = calc.combatant(opp.r, mon)
      const oppAtk = calc.combatant(calc.attackForm(opp.r), mon)
      myMoves.value.forEach((move, i) => {
        const before = calc.cell(
          move,
          oldAtk,
          oppDef,
          c.atkField,
          optsFor(move, oldAtk, c.atkField),
        )
        const after = attack[i] ?? null
        if (koChanged(before, after))
          out.attack.push({ opp, move, before, after, better: compareKo(after, before) < 0 })
      })
      for (const { move, cell: after } of defense) {
        const before = calc.cell(
          move.id,
          oppAtk,
          oldDef,
          c.defField,
          optsFor(move.id, oppAtk, c.defField),
        )
        if (koChanged(before, after))
          out.defense.push({
            opp,
            move: move.id,
            before,
            after,
            better: compareKo(before, after) < 0,
          })
      }
    }
    return out
  })

  // 결정력·내구 순위: 상대(opps) + 나. 결정력은 상대 = 주력기(조정했으면 그 슬롯의 공격기), 나 = 내 공격기 중 가장 높은 것.
  // 계산 조건의 날씨·필드·랭크·상태이상을 반영 (원더룸이면 방어↔특방을 바꿔 읽음). 내구는 도구 보정(돌격조끼·휘석, 매직룸이면 없음)도
  // ── 결정력·내구 순위 ─────────────
  // 상대(opps) + 나. 계산 조건의 날씨·필드·랭크·상태이상 반영 (원더룸이면 방어↔특방을 바꿔 읽음), 내구는 도구 보정(돌격조끼·휘석, 매직룸이면 없음)도.
  // 상대 줄은 타입 상성까지 넣은 실질 값:
  //   결정력 = 그 분류에서 나를 가장 아프게 때리는 기술의 결정력 × 나에게 들어가는 배율 (무효면 0)
  //   내구 = 내 기술 중 그 상대를 가장 잘 잡는 기술 기준으로, 내 기준 기술(그 쪽으로 받는 내 기술 중 결정력이 가장 높은 것)로 환산:
  //          내구 × 기준 결정력 ÷ (그 기술 결정력 × 배율). 전부 무효면 null
  // 내 줄은 상성 없는 값. vs = 지금 배치 기준 실제 결과 칸
  const rankPower = (
    x: ResolvedSlot,
    side: 'mine' | 'opp',
    ov: TuneOverride | null | undefined,
    id: string,
    stats?: ResolvedSlot['stats'],
  ) => {
    const f = state.value.field
    const mv = gd.move(id)
    // 속임수는 상대 공격으로 계산하는 기술이라 뺌 (성능표와 같음)
    if (!mv || mv.category === 'status' || id === 'foulplay') return null
    const a = calc.attackForm(x)
    const atk = calc.combatant(a, {
      status: tuneStatus(ov?.status ?? f.status[side], x.species.types, x.ability),
      boosts: ov?.ranks ?? f.ranks[side],
      stats,
    })
    const v = powerIndex(mv, atk, tuneFieldState(f, 'opp', kind.value === 'double'))
    return v == null ? null : Math.floor(v * (calc.hits(x, id)?.expFactor ?? 1))
  }
  // 결정력 단계값 (RANK_POWER_STEPS 순서)
  const powerSteps = (
    x: ResolvedSlot,
    side: 'mine' | 'opp',
    ov: TuneOverride | null | undefined,
    id: string,
  ) => {
    const a = calc.attackForm(x)
    const stat = powerStat(gd.move(id)!)
    return RANK_POWER_STEPS.map(
      (st) => rankPower(x, side, ov, id, powerStepStats(a.stats, a.species.stats, stat, st)) ?? 0,
    )
  }
  const bulkOf = (x: ResolvedSlot, side: 'mine' | 'opp', ov?: TuneOverride | null) => {
    const f = state.value.field
    const ranks = ov?.ranks ?? f.ranks[side]
    const one = (k: 'def' | 'spd'): RankValue => {
      const kk = f.rooms.wonderroom ? (k === 'def' ? 'spd' : 'def') : k
      const mod = bulkItemMod(f.rooms.magicroom ? '' : x.slot.item, k)
      return {
        steps: bulkSteps(x.species.stats, kk, ranks[k], mod),
        now: bulkNow(x.stats, kk, ranks[k], mod),
      }
    }
    return { phys: one('def'), spec: one('spd') }
  }

  // 내 줄 + 내구 환산 기준 (그 쪽으로 받는 내 기술 중 결정력이 가장 높은 것)
  const myRank = computed(() => {
    const r = me.value
    if (!r) return null
    const raw = new Map<string, number>()
    for (const id of myMoves.value) {
      const v = rankPower(r, 'mine', null, id)
      if (v != null) raw.set(id, v)
    }
    const power: TuneRankRow['power'] = { all: null, physical: null, special: null }
    const ref: Record<'def' | 'spd', { move: string; power: number } | null> = {
      def: null,
      spd: null,
    }
    for (const [id, now] of raw) {
      const mv = gd.move(id)!
      const v: TuneRankPower = { move: id, steps: powerSteps(r, 'mine', null, id), now, eff: 1 }
      for (const k of ['all', mv.category as 'physical' | 'special'] as const)
        if (!power[k] || now > power[k]!.now) power[k] = v
      const sd = hitsStat(mv)
      if (!ref[sd] || now > ref[sd]!.power) ref[sd] = { move: id, power: now }
    }
    const row: TuneRankRow = {
      opp: null,
      r,
      power,
      bulk: bulkOf(r, 'mine'),
      vs: null,
    }
    return { row, raw, ref }
  })

  const ranking = computed<TuneRankRow[]>(() => {
    const list = opps.value
    const c = ctx.value
    const mine = myRank.value
    if (!list || !c || !mine) return []
    // 실질 값을 끄면 배율을 곱하지 않고, 결정력 기술도 결정력이 가장 높은 것으로 고름
    const effective = state.value.rankEffective
    const scale = (v: RankValue, k: number): RankValue => ({
      steps: v.steps.map((x) => Math.floor(x * k)),
      now: Math.floor(v.now * k),
    })
    const out: TuneRankRow[] = list.map((opp) => {
      const ov = opp.edited
      const oppAtk = calc.combatant(calc.attackForm(opp.r), c.mon(opp.r, 'opp', ov))
      const oppDef = calc.combatant(opp.r, c.mon(opp.r, 'opp', ov))
      // 결정력: 그 분류에서 나를 가장 아프게 때리는 기술
      const power: TuneRankRow['power'] = { all: null, physical: null, special: null }
      const powerCell: TuneRankVs['power'] = { all: null, physical: null, special: null }
      for (const { id } of opp.main) {
        const now = rankPower(opp.r, 'opp', ov, id)
        if (now == null) continue
        const mv = gd.move(id)!
        const cell = calc.cell(id, oppAtk, c.myDef, c.defField, optsFor(id, oppAtk, c.defField))
        const eff = cell?.effectiveness ?? 1
        const v: TuneRankPower = {
          move: id,
          ...scale({ steps: powerSteps(opp.r, 'opp', ov, id), now }, effective ? eff : 1),
          eff,
        }
        for (const k of ['all', mv.category as 'physical' | 'special'] as const) {
          const cur = powerCell[k]
          const prev = power[k]
          const better =
            !prev ||
            (effective
              ? compareKo(cell, cur) < 0 || (compareKo(cell, cur) === 0 && v.now > prev.now)
              : v.now > prev.now)
          if (better) {
            power[k] = v
            powerCell[k] = cell
          }
        }
      }
      // 내구: 내 기술 중 그 상대를 가장 잘 잡는 것 기준으로 환산
      const raw = bulkOf(opp.r, 'opp', ov)
      const vsSide = (k: 'def' | 'spd') => {
        let best: { move: string; cell: Cell | null } | null = null
        for (const id of mine.raw.keys()) {
          if (hitsStat(gd.move(id)!) !== k) continue
          const cell = calc.cell(id, c.myAtk, oppDef, c.atkField, optsFor(id, c.myAtk, c.atkField))
          if (cell && (!best || compareKo(cell, best.cell) < 0)) best = { move: id, cell }
        }
        return best
      }
      const bulkSide = (k: 'def' | 'spd', vs: ReturnType<typeof vsSide>): TuneRankBulk | null => {
        const v = raw[k === 'def' ? 'phys' : 'spec']
        const ref = mine.ref[k]
        if (!vs || !ref) return { ...v, eff: 1, move: null }
        const eff = vs.cell?.effectiveness ?? 1
        if (!effective) return { ...v, eff, move: vs.move }
        if (eff === 0) return null
        const p = mine.raw.get(vs.move) ?? ref.power
        return { ...scale(v, ref.power / (p * eff)), eff, move: vs.move }
      }
      const phys = vsSide('def')
      const spec = vsSide('spd')
      return {
        opp,
        r: opp.r,
        power,
        bulk: { phys: bulkSide('def', phys), spec: bulkSide('spd', spec) },
        vs: { power: powerCell, phys, spec },
      }
    })
    out.push(mine.row)
    return out
  })

  // 구분선 분류: 정렬 값(상성까지 넣은 실질 값)으로 가상의 위력 100 공격을 계산해 확1·난1·확2… 로
  //   결정력 = 그 값의 공격이 지금 나에게, 내구 = 내 기준 기술 결정력이 그 내구의 상대에게
  const neutralKo = (
    metric: 'power' | 'phys' | 'spec',
    row: TuneRankRow,
    value: number,
    move: string | null,
  ): KoBucket | null => {
    const c = ctx.value
    const chart = gd.data.value?.types.chart
    if (!c || !chart || !row.opp) return null
    if (metric === 'power') {
      const mv = move ? gd.move(move) : null
      if (!mv || mv.category === 'status') return null
      if (value <= 0) return 'none'
      return neutralKoBucket(value, mv.category, c.myDef, chart, c.defField)
    }
    const ref = myRank.value?.ref[metric === 'phys' ? 'def' : 'spd']
    if (!ref) return null
    // 그 내구 지수가 되는 가상의 상대 (HP 는 지금 그대로, 방어 = 특방 = 지수 × 0.411 ÷ HP. 도구·랭크는 지수에 들어 있음)
    const hp = row.r.stats.hp
    const d = Math.max(1, Math.round((value * 0.411) / hp))
    const def = {
      ...calc.combatant(row.r),
      stats: { ...row.r.stats, def: d, spd: d },
      item: '',
    }
    return neutralKoBucket(ref.power, metric === 'phys' ? 'physical' : 'special', def, chart, {
      ...c.atkField,
      wonderRoom: false,
    })
  }
  // 내구 구분선에 쓰는 내 기준 기술
  const rankRefMove = (metric: 'phys' | 'spec') =>
    myRank.value?.ref[metric === 'phys' ? 'def' : 'spd']?.move ?? null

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

  return {
    state,
    me,
    mySpeed,
    oppSpeed,
    myMoves,
    opps,
    rows,
    changes,
    resetBase,
    ranking,
    neutralKo,
    rankRefMove,
    load,
    saveBack,
    kind,
    editOpp,
    resetOpp,
  }
}
