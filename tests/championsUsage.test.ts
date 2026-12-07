// tests/championsUsage.test.ts — 포챔스 랭크배틀 통계 (utils/championsUsage.ts) 와 그 형식을 쓰는 자동 배치·추천

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  champStatsMon,
  champUsageSet,
  groupRows,
  seasonRegulation,
  type ChampLookup,
  type ChampRow,
} from '../utils/championsUsage'
import {
  formItemUsage,
  mateList,
  mateScore,
  topUsage,
  usageFile,
  usageScore,
  usageSet,
  type AutoSet,
  type UsageIndex,
  type UsageTable,
} from '../utils/autoSet'
import { suggestTeam } from '../utils/teamSuggest'
import {
  previousPeriod,
  statsFile,
  type StatsIndex,
  type StatsMeta,
  type StatsTable,
} from '../utils/usageStats'
import type { Pokemon } from '../utils/types'

const load = <T>(f: string): T =>
  JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8'))
const pokemon = load<Record<string, Pokemon>>('pokemon.json')
const look: ChampLookup = {
  pokemon,
  moves: load('moves.json'),
  items: load('items.json'),
  abilities: load('abilities.json'),
  natures: load('natures.json'),
  resolveMon: (id) => (pokemon[id] ? id : id === 'vivillonfancy' ? 'vivillon' : undefined),
}

const row = (
  category: string,
  rank: number,
  name: string,
  pct: number | null = null,
  sp?: number[],
): ChampRow => ({
  category,
  rank,
  name,
  percentage_value: pct,
  ...(sp && {
    hp_points: sp[0],
    attack_points: sp[1],
    defense_points: sp[2],
    sp_atk_points: sp[3],
    sp_def_points: sp[4],
    speed_points: sp[5],
  }),
})

describe('행 정리 (groupRows)', () => {
  const rows: ChampRow[] = [
    row('move', 2, 'Stealth Rock', 35.6),
    row('move', 1, 'Earthquake', 71.6),
    row('move', 3, 'Thunderbolt', 10), // 한카리아스는 못 배움 → 조용히 뺌
    row('move', 4, 'Not A Move', 5), // 데이터에 없음 → unknown
    row('held_item', 1, 'Garchompite Z', 35.1),
    row('held_item', 2, 'Focus Sash', 17.6),
    row('ability', 1, 'Rough Skin', 99.4),
    row('stat_alignment', 1, 'Jolly', 28.3),
    row('stat_points', 1, '', 32.8, [2, 32, 0, 0, 0, 32]),
    row('stat_points', 2, '', 5, [32, 32, 32, 0, 0, 0]), // 합 96 > 66 → 뺌
    row('teammate', 1, 'Primarina'),
    row('teammate', 2, 'Vivillon-Fancy'), // 겉모습 폼 → 원종
    row('teammate', 3, 'Garchomp'), // 자기 자신은 뺌
  ]
  const g = groupRows(rows, look, 'garchomp')
  it('순위 순, 비율 0~1, 배우는 기술만', () => {
    expect(g.moves).toEqual([
      ['earthquake', 0.716],
      ['stealthrock', 0.356],
    ])
    expect(g.items[0]).toEqual(['garchompitez', 0.351])
    expect(g.abilities).toEqual([['roughskin', 0.994]])
    expect(g.natures).toEqual([['jolly', 0.283]])
  })
  it('배분은 0~32 · 합 66 이하만, 문자열 H/A/B/C/D/S', () => {
    expect(g.sps).toEqual([['2/32/0/0/0/32', 0.328]])
  })
  it('동료: 순서만, 폼 별칭은 원종, 자기 자신 제외', () => {
    expect(g.teammates).toEqual(['primarina', 'vivillon'])
  })
  it('데이터에 없는 이름은 unknown', () => {
    expect(g.unknown).toEqual(['move:Not A Move'])
  })
  it('사용률 표 한 칸: count·usage 없이 rank, 성격·배분 따로', () => {
    const u = champUsageSet(3, g)
    expect(u.rank).toBe(3)
    expect(u.count).toBeUndefined()
    expect(u.usage).toBeUndefined()
    expect(u.moves).toEqual(['earthquake', 'stealthrock'])
    expect(u.nature).toBe('jolly')
    expect(u.sp).toEqual([2, 32, 0, 0, 0, 32])
    expect(u.items).toEqual(['garchompitez', 'focussash'])
    expect(u.teammateOrder).toEqual(['primarina', 'vivillon'])
    expect(u.teammates).toBeUndefined()
  })
  it('통계 화면 한 줄: 채용률 없이 rank, 동료 순서', () => {
    const s = champStatsMon('garchomp', 3, g)
    expect(s.rank).toBe(3)
    expect(s.usage).toBeUndefined()
    expect(s.teammates).toEqual([])
    expect(s.teammateOrder).toEqual(['primarina', 'vivillon'])
  })
})

// ── 포챔스 형식 표로 자동 배치 ─────────────
const rules: AutoSet = {
  role: 'attacker',
  ability: 'roughskin',
  item: '',
  nature: 'adamant',
  sp: { hp: 0, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 },
  moves: ['earthquake', 'dragonclaw', 'stoneedge', 'swordsdance'],
  source: 'rules',
}
const champ: UsageTable = {
  format: 'Singles',
  month: '2026-12',
  season: 'M9',
  date: '2026-12-07',
  pokemon: {
    garchomp: {
      rank: 3,
      moves: ['earthquake', 'stealthrock', 'flamethrower', 'outrage'],
      nature: 'jolly',
      sp: [2, 32, 0, 0, 0, 32],
      ability: 'roughskin',
      items: ['garchompitez', 'focussash', 'choicescarf'],
      itemUsage: { garchompitez: 0.351, focussash: 0.176, choicescarf: 0.145 },
      teammateOrder: ['primarina', 'golisopod'],
    },
    primarina: {
      rank: 1,
      moves: ['moonblast'],
      ability: 'liquidvoice',
      items: ['leftovers'],
      teammateOrder: ['garchomp', 'golisopod'],
    },
    golisopod: {
      rank: 2,
      moves: ['firstimpression'],
      ability: 'emergencyexit',
      items: ['golisopite'],
      teammateOrder: ['primarina'],
    },
  },
}

describe('포챔스 표로 자동 배치', () => {
  const base = pokemon.garchomp!
  it('메가 폼 항목이 없으면 도구 1위 메가스톤의 메가 폼으로, 기술·배분은 원종 통계', () => {
    const s = usageSet(base, champ, pokemon, rules)!
    expect(s.item).toBe('garchompitez')
    expect(s.moves).toEqual(['earthquake', 'stealthrock', 'flamethrower', 'outrage'])
    expect(s.nature).toBe('jolly')
    expect(s.ability).toBe('roughskin')
  })
  it('원종을 골라 넣으면 메가스톤 대신 다음 도구', () => {
    const s = usageSet(base, champ, pokemon, rules, ['garchompitez'], 'garchomp')!
    expect(s.item).toBe('focussash')
  })
  it('도구 비율: 사용 수가 없으면 원종 표 그대로', () => {
    expect(formItemUsage(base, champ)).toEqual(champ.pokemon.garchomp!.itemUsage)
  })
  it('상위: 순위 순', () => {
    expect(topUsage(champ, 3).map((u) => u.id)).toEqual(['primarina', 'golisopod', 'garchomp'])
  })
  it('동료 점수: 순서로 (1번째 1, 2번째 0.9), 없으면 0', () => {
    const g = champ.pokemon.garchomp
    expect(mateScore(g, 'primarina')).toBe(1)
    expect(mateScore(g, 'golisopod')).toBe(0.9)
    expect(mateScore(g, 'heatran')).toBe(0)
    expect(mateList(g)).toEqual([
      ['primarina', 1],
      ['golisopod', 0.9],
    ])
    expect(usageScore(champ.pokemon.primarina)).toBe(1)
    expect(usageScore(champ.pokemon.golisopod)).toBeLessThan(1)
  })
  it('통계로 채우기: 동료 순서 점수로 고름', () => {
    const picked = suggestTeam({
      table: champ,
      pokemon,
      members: ['garchomp'],
      allowed: () => true,
      count: 2,
    })
    expect(picked).toEqual(['primarina', 'golisopod'])
  })
})

describe('시즌 → 레귤레이션 (기간)', () => {
  const regs = ['M-A', 'M-B', 'M-C', 'M-D'].map((id) => {
    const r = load<{ period: string }>(`../../scripts/sources/regulation/${id}.json`)
    const [start, end] = r.period.split('~').map((x) => x.trim())
    return { id, start: start!, end: end! }
  })
  // 시즌 첫 날 (serebii 랭크배틀 시즌 표)
  const first: Record<string, string> = {
    M1: '2026-04-08',
    M2: '2026-05-13',
    M3: '2026-06-17',
    M4: '2026-07-08',
    M5: '2026-08-05',
    M6: '2026-09-09',
    M7: '2026-10-07',
    M8: '2026-11-04',
    M9: '2026-12-02',
  }
  const seasons = load<Record<string, string>>('../../scripts/sources/champions-seasons.json')
  it('대응표와 같음 (경계 날은 다음 레귤레이션)', () => {
    for (const [s, d] of Object.entries(first))
      expect(seasonRegulation(d, regs), s).toBe(seasons[s])
  })
  it('기간 밖이면 모름', () => {
    expect(seasonRegulation('2027-03-10', regs)).toBeUndefined()
    expect(seasonRegulation('2026-01-01', regs)).toBeUndefined()
  })
})

describe('포챔스 기간 비교', () => {
  const m = (reg: string, period: string): StatsMeta => ({
    reg,
    period,
    months: [],
    date: '2026-01-01',
  })
  const list = [m('M-B', 'M5'), m('M-C', 'M6'), m('M-C', 'M7')]
  it('합산 시즌이 없으면 바로 앞 시즌 (레귤레이션이 달라도)', () => {
    expect(previousPeriod(list, list[2]!)?.period).toBe('M6')
    expect(previousPeriod(list, list[1]!)?.period).toBe('M5')
    expect(previousPeriod(list, list[0]!)).toBeUndefined()
  })
})

// ── 생성된 자료 (public/data/usage/champions/, stats/champions/) ─────────────
describe('포챔스 생성 자료', () => {
  const index = load<UsageIndex>('usage/champions/index.json')
  it('레귤레이션마다 표, 포켓몬은 우리 데이터에 있고 순위가 있음', () => {
    for (const kind of ['single', 'double'] as const) {
      const regs = Object.keys(index[kind])
      expect(regs.length).toBeGreaterThan(0)
      for (const reg of regs) {
        const meta = index[kind][reg]!
        expect(meta.season).toMatch(/^M\d+$/)
        const t = load<UsageTable>(usageFile(kind, reg, 'champions'))
        for (const [id, u] of Object.entries(t.pokemon)) {
          expect(pokemon[id], id).toBeTruthy()
          expect(u.rank).toBeGreaterThan(0)
          expect(u.count).toBeUndefined()
        }
      }
    }
  })
  it('통계 화면: 기간 = 포챔스 시즌, 순위 순', () => {
    const sIndex = load<StatsIndex>('stats/champions/index.json')
    for (const kind of ['single', 'double'] as const) {
      expect(sIndex[kind].length).toBeGreaterThan(0)
      for (const meta of sIndex[kind]) {
        expect(meta.period).toMatch(/^M\d+$/)
        const t = load<StatsTable>(statsFile(kind, meta, 'champions'))
        for (let i = 1; i < t.pokemon.length; i++)
          expect(t.pokemon[i - 1]!.rank!).toBeLessThan(t.pokemon[i]!.rank!)
      }
    }
  })
})
