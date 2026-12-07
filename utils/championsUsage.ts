// utils/championsUsage.ts
// 포챔스 랭크배틀 통계 (Pokémon Champions Battle Data, https://championsbattledata.com/api_guide) → 앱 형식.
//   - 빌드(scripts/build-data.mjs "6.8"): 포켓몬마다 받은 행(rows) → 사용률 표 한 칸(champUsageSet)·통계 화면 한 줄(champStatsMon)
// 포챔스 자료는 포켓몬마다 상위 10개 목록뿐이다: 기술·도구·특성·성격·능력 포인트 배분(성격과 따로)·동료(순서만, 비율 없음).
// 포켓몬 채용률·사용 수·배틀 수는 없고 순위만 있다. 메가 폼은 따로 세지 않는다 (원종 안에 메가스톤이 도구로 들어감).
// 빌드 스크립트가 esbuild 로 변환해서 불러오므로 이 파일은 다른 모듈을 (값으로) import 하지 않는다 (타입만).

import type { UsageSet } from '~/utils/autoSet'
import type { Share, StatsMon } from '~/utils/usageStats'

// ── 형식 ─────────────
/** API 행 (api/battle/:format/:name 의 rows) */
export interface ChampRow {
  category: string // move | held_item | ability | stat_alignment | stat_points | teammate
  rank: number
  name: string
  percentage_value?: number | null // 0~100
  hp_points?: string | number
  attack_points?: string | number
  defense_points?: string | number
  sp_atk_points?: string | number
  sp_def_points?: string | number
  speed_points?: string | number
}
/** 우리 데이터 (id 확인용) */
export interface ChampLookup {
  pokemon: Record<string, { learnset?: string[]; mega?: { from: string } }>
  moves: Record<string, unknown>
  items: Record<string, unknown>
  abilities: Record<string, unknown>
  natures: Record<string, unknown>
  /** 우리 데이터에 없는 폼 id → 종 id (겉모습만 다른 폼). 없으면 그대로 확인 */
  resolveMon?: (id: string) => string | undefined
}
export interface ChampGroups {
  moves: Share[]
  items: Share[]
  abilities: Share[]
  natures: Share[]
  /** ['H/A/B/C/D/S', 비율] */
  sps: Share[]
  /** 함께 쓴 포켓몬 (많은 순, 비율 없음) */
  teammates: string[]
  /** 우리 데이터에 없는 이름 (경고용) */
  unknown: string[]
}

const toID = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
const round4 = (v: number) => Math.round(v * 10000) / 10000
const SP_KEYS = [
  'hp_points',
  'attack_points',
  'defense_points',
  'sp_atk_points',
  'sp_def_points',
  'speed_points',
] as const

// ── 행 정리 ─────────────
/** 행 → 종류별 [id, 비율 0~1] (순위 순). 우리 데이터에 없는 id 는 빼고 unknown 에 모음 */
export function groupRows(rows: readonly ChampRow[], look: ChampLookup, id: string): ChampGroups {
  const p = look.pokemon[id]
  const learn = new Set(p?.learnset ?? look.pokemon[p?.mega?.from ?? '']?.learnset ?? [])
  const out: ChampGroups = {
    moves: [],
    items: [],
    abilities: [],
    natures: [],
    sps: [],
    teammates: [],
    unknown: [],
  }
  const sorted = [...rows].sort((a, b) => a.rank - b.rank)
  for (const r of sorted) {
    const v = round4((r.percentage_value ?? 0) / 100)
    const k = toID(r.name)
    const add = (list: Share[], ok: boolean, label: string) => {
      if (ok) list.push([k, v])
      else if (k) out.unknown.push(`${label}:${r.name}`)
    }
    switch (r.category) {
      case 'move':
        // 우리 데이터에 있지만 이 포켓몬이 배우지 않는 기술은 조용히 뺌 (폼 차이 등)
        if (look.moves[k]) {
          if (learn.has(k)) out.moves.push([k, v])
        } else if (k) out.unknown.push(`move:${r.name}`)
        break
      case 'held_item':
        add(out.items, !!look.items[k], 'item')
        break
      case 'ability':
        add(out.abilities, !!look.abilities[k], 'ability')
        break
      case 'stat_alignment':
        add(out.natures, !!look.natures[k], 'nature')
        break
      case 'stat_points': {
        const sp = SP_KEYS.map((key) => Number(r[key] || 0))
        if (sp.every((x) => x >= 0 && x <= 32) && sp.reduce((a, b) => a + b, 0) <= 66)
          out.sps.push([sp.join('/'), v])
        break
      }
      case 'teammate': {
        const m = look.resolveMon ? look.resolveMon(k) : look.pokemon[k] ? k : undefined
        if (m && m !== id) {
          if (!out.teammates.includes(m)) out.teammates.push(m)
        } else if (!m && k) out.unknown.push(`pokemon:${r.name}`)
        break
      }
    }
  }
  return out
}

// ── 사용률 표 한 칸 ─────────────
/** 상대 자동 배치·추천용 (UsageSet). count·usage 는 없음 (rank 로 대신) */
export function champUsageSet(rank: number, g: ChampGroups): UsageSet {
  const moves = g.moves.slice(0, 4)
  const items = g.items.slice(0, 3)
  const nature = g.natures[0]?.[0]
  const sp = g.sps[0]?.[0]
  return {
    rank,
    moves: moves.map(([k]) => k),
    moveShare: moves.map(([, v]) => v),
    moveUsage: Object.fromEntries(g.moves.filter(([, v]) => v >= 0.005)),
    ...(nature && sp && { nature, sp: sp.split('/').map(Number) }),
    natures: g.natures.slice(0, 3),
    sps: g.sps.slice(0, 3),
    ability: g.abilities[0]?.[0] ?? '',
    abilityUsage: Object.fromEntries(g.abilities),
    items: items.map(([k]) => k),
    itemShare: items.map(([, v]) => v),
    itemUsage: Object.fromEntries(g.items.filter(([, v]) => v >= 0.005)),
    teammateOrder: g.teammates,
  }
}

// ── 통계 화면 한 줄 ─────────────
export function champStatsMon(id: string, rank: number, g: ChampGroups): StatsMon {
  return {
    id,
    rank,
    moves: g.moves.filter(([, v]) => v >= 0.005),
    items: g.items.filter(([, v]) => v >= 0.005),
    abilities: g.abilities.slice(0, 3),
    spreads: [],
    natures: g.natures.slice(0, 3),
    sps: g.sps.slice(0, 3),
    teammates: [],
    teammateOrder: g.teammates.slice(0, 8),
  }
}

// ── 시즌 → 레귤레이션 ─────────────
// 시즌 = 랭크 티어 초기화 단위 (배틀패스 시즌과 기간이 같음). 한 레귤레이션에 시즌이 여러 개 있다.
/** 시즌 첫 날('YYYY-MM-DD')이 들어가는 레귤레이션. 기간은 'YYYY/MM/DD HH:mm' (scripts/sources/regulation 의 period).
 *  경계 날(앞 레귤레이션 끝 = 다음 시작)은 다음 레귤레이션. 어느 기간에도 없으면 undefined */
export function seasonRegulation(
  firstDay: string,
  regs: readonly { id: string; start: string; end: string }[],
): string | undefined {
  const day = (s: string) => s.slice(0, 10).replaceAll('/', '-')
  let hit: string | undefined
  let hitStart = ''
  for (const r of regs)
    if (day(r.start) <= firstDay && firstDay <= day(r.end) && day(r.start) >= hitStart) {
      hit = r.id
      hitStart = day(r.start)
    }
  return hit
}

/** 'DD_MM_YYYY' → 'YYYY-MM-DD' */
export const champDate = (d: string) => {
  const [dd, mm, yyyy] = d.split('_')
  return dd && mm && yyyy ? `${yyyy}-${mm}-${dd}` : d
}
