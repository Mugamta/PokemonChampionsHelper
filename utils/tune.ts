// utils/tune.ts
// 세부조정 화면(/tune): 내 포켓몬 하나를 사용률 상위 포켓몬들(가장 많이 쓴 배치)과 견주어 본다.
// 여기서는 상대의 주력기 고르기, 데미지 칸의 KO 판정 분류·비교·집계만 (데미지 계산은 useTeamCalc().cell)

import type { UsageSet } from './autoSet'
import { STATUS_ABILITY_IMMUNE, STATUS_TYPE_IMMUNE } from './battleState'
import { applyMod, calcDamage, type Combatant, type FieldState, type TypeChart } from './damage'
import { holdsOnAtFull, koChance, type KoInfo } from './ko'
import { bulkIndex } from './perfTable'
import { applyBoost, calcStat, effectiveSpeed } from './stats'
import { STAT_KEYS } from './types'
import type {
  BoostKey,
  Move,
  Nature,
  Pokemon,
  StatTable,
  Status,
  Terrain,
  TypeId,
  Weather,
} from './types'

// ── 기준 ─────────────
export const TUNE_TOP_N = 100 // 사용률 상위 몇 마리와 견주나
export const MAIN_MOVE_SHARE = 0.33 // 주력기: 채용률이 이 이상인 공격기

// ── 주력기 ─────────────
export interface MainMove {
  id: string
  share: number // 채용률 (0~1)
}

// 통계의 기술 채용률(moveUsage, 없으면 moves + moveShare)에서 채용률 MAIN_MOVE_SHARE 이상인 공격기, 많이 쓴 순
export function mainMoves(
  u: UsageSet | undefined,
  moves: Record<string, Move>,
  threshold = MAIN_MOVE_SHARE,
): MainMove[] {
  if (!u) return []
  const shares: [string, number][] = u.moveUsage
    ? Object.entries(u.moveUsage)
    : u.moves.map((id, i) => [id, u.moveShare?.[i] ?? 0])
  return shares
    .filter(([id, v]) => v >= threshold && moves[id] && moves[id].category !== 'status')
    .sort((a, b) => b[1] - a[1])
    .map(([id, share]) => ({ id, share }))
}

// 직접 조정한 상대의 기술: 슬롯의 공격기 (채용률은 통계에 있으면 그 값, 없으면 0), 겹치면 하나
export function slotMoves(
  ids: readonly string[],
  u: UsageSet | undefined,
  moves: Record<string, Move>,
): MainMove[] {
  return [...new Set(ids)]
    .filter((id) => id && moves[id] && moves[id].category !== 'status')
    .map((id) => ({ id, share: u?.moveUsage?.[id] ?? 0 }))
}
// 조정을 시작할 때 슬롯에 넣을 기술 4칸: 주력기 (그대로 두면 결과가 바뀌지 않음)
export const editMoves = (main: readonly MainMove[]): [string, string, string, string] => {
  const ids = main.slice(0, 4).map((m) => m.id)
  return [ids[0] ?? '', ids[1] ?? '', ids[2] ?? '', ids[3] ?? '']
}

// ── KO 판정 ─────────────
// 데미지 칸(useTeamCalc Cell)에서 쓰는 부분만
export interface KoCell {
  ko: KoInfo | null // 단타: 확정/난수 N타 (난수만)
  koHit: { best: number; worst: number | null } | null // 연속기: 한 번 써서 몇 타째 KO (최대 난수 / 최소 난수)
  hits: { min: number; max: number } | null // 연속기 타수
  koReal: number | null // 명중·급소까지 넣은 KO 확률(%) — 연속기는 koRealUses 번 써서
  koRealUses: number
  immune: boolean
  pctMax: number
}

// 몇 번 써서 쓰러뜨리나: hits 번, sure = 확정, percent = 그 횟수 안에 쓰러뜨릴 확률(%)
// 단타 = 난수만 본 확정/난수 N타 (화면의 데미지 칸과 같음).
// 연속기 = 한 번에 가장 적게 맞고 가장 낮은 난수여도 쓰러지면 확정 1타, 한 번에 쓰러뜨릴 수 있으면 난수 1타,
// 아니면 처음 쓰러뜨릴 수 있는 사용 횟수의 난수 (확률은 타수·급소·명중 포함 koReal).
// 4번 안에 못 쓰러뜨리거나 무효면 null
export interface KoClass {
  hits: number
  sure: boolean
  percent: number
}
export function koClass(c: KoCell | null | undefined): KoClass | null {
  if (!c || c.immune) return null
  if (c.hits) {
    if (c.koHit) {
      const sure = c.koHit.worst != null && c.hits.min >= c.koHit.worst
      return { hits: 1, sure, percent: sure ? 100 : (c.koReal ?? 0) }
    }
    return c.koReal ? { hits: c.koRealUses, sure: false, percent: c.koReal } : null
  }
  if (!c.ko) return null
  return { hits: c.ko.hits, sure: c.ko.guaranteed, percent: c.ko.guaranteed ? 100 : c.ko.percent }
}

// 더 강한 결과가 앞으로 (적은 횟수 → 확정 → 확률 높은 순 → 데미지 큰 순). 정렬 비교 함수
export function compareKo(a: KoCell | null | undefined, b: KoCell | null | undefined): number {
  const ka = koClass(a)
  const kb = koClass(b)
  const ha = ka?.hits ?? 99
  const hb = kb?.hits ?? 99
  if (ha !== hb) return ha - hb
  if (ka && kb) {
    if (ka.sure !== kb.sure) return ka.sure ? -1 : 1
    if (ka.percent !== kb.percent) return kb.percent - ka.percent
  }
  return (b?.immune ? 0 : (b?.pctMax ?? 0)) - (a?.immune ? 0 : (a?.pctMax ?? 0))
}

// 배분을 고쳐 확정/난수 N타 판정이 바뀌었나 (확률만 달라진 것은 바뀐 것으로 보지 않음)
export function koChanged(a: KoCell | null | undefined, b: KoCell | null | undefined): boolean {
  const ka = koClass(a)
  const kb = koClass(b)
  return ka?.hits !== kb?.hits || ka?.sure !== kb?.sure
}

// 기준 배분 → 지금 배분에서 달라진 능력P (입력 중인 빈 칸은 0)
export const spreadDiff = (from: Partial<StatTable>, to: Partial<StatTable>) =>
  STAT_KEYS.map((stat) => ({ stat, from: from[stat] || 0, to: to[stat] || 0 })).filter(
    (d) => d.from !== d.to,
  )

// 가장 강한 칸 (없으면 null)
export function strongest<T extends KoCell>(cells: readonly (T | null | undefined)[]): T | null {
  let best: T | null = null
  for (const c of cells) if (c && (!best || compareKo(c, best) < 0)) best = c
  return best
}

// ── 집계 ─────────────
// 확정 1타 / 난수 1타 / 확정 2타 / 난수 2타 / 3타 이상 / 4타 안에 못 잡음
export const KO_BUCKETS = ['sure1', 'chance1', 'sure2', 'chance2', 'more', 'none'] as const
export type KoBucket = (typeof KO_BUCKETS)[number]
export function koBucket(c: KoCell | null | undefined): KoBucket {
  const k = koClass(c)
  if (!k) return 'none'
  if (k.hits === 1) return k.sure ? 'sure1' : 'chance1'
  if (k.hits === 2) return k.sure ? 'sure2' : 'chance2'
  return 'more'
}
export function countBuckets(
  cells: readonly (KoCell | null | undefined)[],
): Record<KoBucket, number> {
  const out = Object.fromEntries(KO_BUCKETS.map((b) => [b, 0])) as Record<KoBucket, number>
  for (const c of cells) out[koBucket(c)]++
  return out
}

// ── 계산 조건 ─────────────
// 양쪽 공용(날씨·필드·공간 — 트릭룸은 행동 순서에만) + 진영별 벽·순풍·랭크·상태이상. 순풍·스피드 랭크는 실전 스피드(tuneSpeed)에만 쓰임.
// 상대 쪽 랭크·상태이상은 상대 전원에게 같이 적용 (상태이상은 걸릴 수 없는 포켓몬이면 무시 — tuneStatus)
export const TUNE_BOOSTS = ['atk', 'def', 'spa', 'spd', 'spe'] as const
export type TuneBoost = (typeof TUNE_BOOSTS)[number]
export const TUNE_STATUSES = ['brn', 'par', 'psn', 'tox', 'slp', 'frz'] as const
export const TUNE_ROOMS = ['trickroom', 'magicroom', 'wonderroom', 'gravity'] as const
export const TUNE_SCREENS = ['reflect', 'lightscreen', 'auroraveil'] as const
export type TuneRoom = (typeof TUNE_ROOMS)[number]
export type TuneScreen = (typeof TUNE_SCREENS)[number]
export interface TuneField {
  weather: Weather
  terrain: Terrain
  rooms: Record<TuneRoom, boolean>
  mine: Record<TuneScreen, boolean> // 내 진영 벽 (내가 맞을 때)
  opp: Record<TuneScreen, boolean> // 상대 진영 벽 (내가 때릴 때)
  tailwind: Record<'mine' | 'opp', boolean> // 순풍 (스피드 2배)
  ranks: Record<'mine' | 'opp', Record<TuneBoost, number>> // 랭크 (-6~+6)
  status: Record<'mine' | 'opp', Status>
}
const noRanks = (): Record<TuneBoost, number> => ({ atk: 0, def: 0, spa: 0, spd: 0, spe: 0 })
// 저장분 랭크 복원 (스피드가 없던 예전 저장분 등 빠진 키는 0)
export const restoreRanks = (saved: Partial<Record<TuneBoost, number>> | null | undefined) => ({
  ...noRanks(),
  ...saved,
})
const noScreens = (): Record<TuneScreen, boolean> => ({
  reflect: false,
  lightscreen: false,
  auroraveil: false,
})
export const emptyTuneField = (): TuneField => ({
  weather: '',
  terrain: '',
  rooms: { trickroom: false, magicroom: false, wonderroom: false, gravity: false },
  mine: noScreens(),
  opp: noScreens(),
  tailwind: { mine: false, opp: false },
  ranks: { mine: noRanks(), opp: noRanks() },
  status: { mine: '', opp: '' },
})
// 저장분 복원 (빠진 키는 기본값)
export const restoreTuneField = (saved: Partial<TuneField> | undefined): TuneField => {
  const e = emptyTuneField()
  return {
    ...e,
    ...saved,
    rooms: { ...e.rooms, ...saved?.rooms },
    mine: { ...e.mine, ...saved?.mine },
    opp: { ...e.opp, ...saved?.opp },
    tailwind: { ...e.tailwind, ...saved?.tailwind },
    ranks: {
      mine: restoreRanks(saved?.ranks?.mine),
      opp: restoreRanks(saved?.ranks?.opp),
    },
    status: { ...e.status, ...saved?.status },
  }
}
// 데미지 계산용 필드. defender = 맞는 쪽 진영 ('mine' = 내가 맞음)
export const tuneFieldState = (
  f: TuneField,
  defender: 'mine' | 'opp',
  doubles: boolean,
): FieldState => ({
  weather: f.weather,
  terrain: f.terrain,
  doubles,
  gravity: f.rooms.gravity,
  wonderRoom: f.rooms.wonderroom,
  magicRoom: f.rooms.magicroom,
  reflect: f[defender].reflect,
  lightScreen: f[defender].lightscreen,
  auroraVeil: f[defender].auroraveil,
})

// 이 포켓몬에게 실제로 걸리는 상태이상: 타입·특성으로 걸릴 수 없으면 '' (불꽃 → 화상 등)
export function tuneStatus(st: Status, types: readonly string[], ability: string): Status {
  if (!st) return ''
  if (STATUS_TYPE_IMMUNE[st]?.some((t) => types.includes(t))) return ''
  if ([...(STATUS_ABILITY_IMMUNE[st] ?? []), 'comatose', 'purifyingsalt'].includes(ability))
    return ''
  return st
}
// 랭크가 하나라도 있는가 (조건 한 줄 표시용)
export const rankText = (r: Record<TuneBoost, number>, label: (k: TuneBoost) => string) =>
  TUNE_BOOSTS.filter((k) => r[k])
    .map((k) => `${label(k)}${r[k] > 0 ? '+' : ''}${r[k]}`)
    .join(' ')

// ── 스피드 ─────────────
// 실전 스피드: 실능치 + 스피드 랭크·도구(스카프·검은철구, 매직룸이면 무효)·특성(날씨/필드 2배, 속보)·순풍·마비
export interface TuneSpeedMon {
  spe: number // 실능치
  ability: string
  item: string
  status: Status
  boost: number // 스피드 랭크
  tailwind: boolean
}
export function tuneSpeed(
  m: TuneSpeedMon,
  f: Pick<TuneField, 'weather' | 'terrain' | 'rooms'>,
): number {
  return effectiveSpeed(m.spe, {
    boost: m.boost,
    ability: m.ability,
    item: f.rooms.magicroom ? '' : m.item,
    status: m.status,
    weather: f.weather,
    terrain: f.terrain,
    tailwind: m.tailwind,
  })
}
// 상대가 나보다 빠른가: 1 = 상대가 빠름, -1 = 상대가 느림, 0 = 동속
export const speedSign = (opp: number, mine: number) => Math.sign(opp - mine) as -1 | 0 | 1
// 같은 우선도에서 누가 먼저 움직이나: 1 = 상대가 먼저, -1 = 내가 먼저, 0 = 동속 (트릭룸이면 느린 쪽이 먼저)
export const moveOrderSign = (opp: number, mine: number, trickRoom: boolean) =>
  (trickRoom ? -speedSign(opp, mine) || 0 : speedSign(opp, mine)) as -1 | 0 | 1

// ── 결정력·내구 순위 ─────────────
// 상대마다(+ 나) 투자 단계별 값을 최소 ~ 최대 범위로. 단계는 성능표(utils/perfTable.ts)와 같다.
//   결정력: 그 능력치(물리 = 공격, 특수 = 특공, 바디프레스 = 방어) SP 0 / 32 / 32 + ↑성격. 특성·도구·랭크·상태이상은 지금 그대로
//   내구: H × B(D) ÷ 0.411 를 H0 / H32 / H32+B(D)32 / 같은 투자 + ↑성격. 방어·특방 랭크 + 도구(돌격조끼 특방 1.5배, 진화의휘석 방어·특방 1.5배 — 데미지 계산과 같은 4096 반올림) 반영. 특성 보정 없음
export const RANK_POWER_STEPS = ['s0', 's32', 's32plus'] as const
export const RANK_BULK_STEPS = ['h0', 'h32', 'hb32', 'hb32plus'] as const
export type RankPowerStep = (typeof RANK_POWER_STEPS)[number]
export type RankBulkStep = (typeof RANK_BULK_STEPS)[number]
const plusNature = (stat: BoostKey): Nature => ({
  id: '+',
  plus: stat,
  minus: stat === 'atk' ? 'spa' : 'atk',
})
// 결정력에 쓰는 능력치
export const powerStat = (move: Pick<Move, 'id' | 'category'>): 'atk' | 'spa' | 'def' =>
  move.id === 'bodypress' ? 'def' : move.category === 'physical' ? 'atk' : 'spa'
// 결정력 단계의 실능치: 지금 실능치에서 그 능력치만 단계값으로 바꿈
export function powerStepStats(
  stats: StatTable,
  base: StatTable,
  stat: 'atk' | 'spa' | 'def',
  step: RankPowerStep,
): StatTable {
  const sp = step === 's0' ? 0 : 32
  return {
    ...stats,
    [stat]: calcStat(stat, base[stat], sp, step === 's32plus' ? plusNature(stat) : null),
  }
}
// 내구 단계값 (RANK_BULK_STEPS 순서). k = 방어(물리) / 특방(특수), rank = 그 랭크
// 내구 도구 보정 (4096 기준). side = 받는 쪽 (물리 = 방어, 특수 = 특방), 매직룸이면 부르는 쪽에서 item = ''
export const bulkItemMod = (item: string, side: 'def' | 'spd') =>
  item === 'eviolite' || (item === 'assaultvest' && side === 'spd') ? 6144 : 4096
// k = 읽는 능력치 (원더룸이면 바뀐 쪽), mod = bulkItemMod
export function bulkSteps(base: StatTable, k: 'def' | 'spd', rank = 0, mod = 4096): number[] {
  const h0 = calcStat('hp', base.hp, 0)
  const h32 = calcStat('hp', base.hp, 32)
  const d = (sp: number, plus: boolean) =>
    applyMod(applyBoost(calcStat(k, base[k], sp, plus ? plusNature(k) : null), rank), mod)
  return [
    bulkIndex(h0, d(0, false)),
    bulkIndex(h32, d(0, false)),
    bulkIndex(h32, d(32, false)),
    bulkIndex(h32, d(32, true)),
  ]
}
// 지금 배치의 내구
export const bulkNow = (stats: StatTable, k: 'def' | 'spd', rank = 0, mod = 4096) =>
  bulkIndex(stats.hp, applyMod(applyBoost(stats[k], rank), mod))

// 순위 한 줄의 값: steps = 단계값(작은 → 큰), now = 지금 배치
export interface RankValue {
  steps: number[]
  now: number
}
export const RANK_SORTS = ['max', 'now', 'min'] as const
export type RankSort = (typeof RANK_SORTS)[number]
export const rankKey = (v: RankValue, s: RankSort) =>
  s === 'now' ? v.now : s === 'min' ? Math.min(...v.steps, v.now) : Math.max(...v.steps, v.now)
// 큰 순 (값이 없으면 뒤로)
export const compareRank = (a: RankValue | null, b: RankValue | null, s: RankSort) =>
  (b ? rankKey(b, s) : -1) - (a ? rankKey(a, s) : -1)

// ── 구분선 분류 ─────────────
// 순위 목록의 구분선: 결정력 power(자속·도구·랭크·타입 상성은 이미 값에 들어 있음)인 공격이 def 에 맞으면 몇 타인가.
// 가상의 공격(위력 100, 타입 없는 포켓몬, 공격·특공 = power / 100)으로 데미지 계산 → 확정/난수 N타 분류.
// 가상 공격의 타입은 def 에게 상성 1배인 것 중 날씨·필드 보정을 받지 않는 타입부터 (노말은 반감열매(카리열매) 때문에 맨 뒤)
const NEUTRAL_TYPES: readonly TypeId[] = [
  'fighting',
  'flying',
  'poison',
  'ground',
  'rock',
  'bug',
  'ghost',
  'steel',
  'ice',
  'dark',
  'fairy',
  'normal',
]
const neutralMove = (type: TypeId, category: 'physical' | 'special'): Move => ({
  id: 'tuneneutral',
  num: 0,
  type,
  category,
  power: 100,
  accuracy: null,
  pp: 1,
  priority: 0,
  target: 'normal',
  flags: [],
  effects: [],
})
export function neutralKoBucket(
  power: number,
  category: 'physical' | 'special',
  def: Combatant,
  chart: TypeChart,
  field: FieldState = {},
): KoBucket {
  const x = Math.max(1, Math.round(power / 100))
  const atk: Combatant = {
    species: { id: '', base: '', types: [], abilities: [], weight: 1 } as unknown as Pokemon,
    stats: { hp: x, atk: x, def: x, spa: x, spd: x, spe: x },
    ability: '',
    item: '',
  }
  for (const type of NEUTRAL_TYPES) {
    const r = calcDamage(neutralMove(type, category), atk, def, chart, field)
    if (r.effectiveness !== 1) continue
    const ko = koChance(r.rolls, def.hp ?? def.stats.hp, 4, holdsOnAtFull(atk, def))
    return koBucket({
      ko,
      koHit: null,
      hits: null,
      koReal: null,
      koRealUses: 1,
      immune: false,
      pctMax: 0,
    })
  }
  return 'none'
}

// 정렬된 목록에 구분선(그룹 머리)을 넣을 자리: 위에서부터 지금까지보다 약한 분류가 처음 나오는 줄마다.
// 타입·특성 때문에 순서가 조금 어긋나도 구분선은 위에서 아래로 약해지는 방향으로만 (null = 분류 없음, 건너뜀)
export function dividerStarts(buckets: readonly (KoBucket | null)[]): Map<number, KoBucket> {
  const out = new Map<number, KoBucket>()
  let worst = -1
  buckets.forEach((b, i) => {
    if (b == null) return
    const k = KO_BUCKETS.indexOf(b)
    if (k > worst) {
      worst = k
      out.set(i, b)
    }
  })
  return out
}

// ── 조정 무의미 ─────────────
// 배분·성격으로 가장 단단하게: HP 32 + 방어(또는 특방) 32 + 그 능력 ↑ 성격. 특성·도구는 그대로
export const MAX_BULK: readonly { sp: Partial<StatTable>; nature: string }[] = [
  { sp: { hp: 32, def: 32 }, nature: 'bold' },
  { sp: { hp: 32, spd: 32 }, nature: 'calm' },
]
// 어떤 배분으로도 확정 1타를 못 피함: MAX_BULK 의 모든 배분에서 확정 1타 (하나라도 피하면 false, 칸이 없으면 false)
export const unavoidableOhko = (maxed: readonly (KoCell | null | undefined)[]) =>
  maxed.length > 0 && maxed.every((c) => koBucket(c) === 'sure1')
