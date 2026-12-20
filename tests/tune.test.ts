// tests/tune.test.ts — 세부조정 화면 (utils/tune.ts 주력기·KO 분류·집계)

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  compareKo,
  countBuckets,
  emptyTuneField,
  restoreTuneField,
  tuneFieldState,
  unavoidableOhko,
  editMoves,
  slotMoves,
  tuneStatus,
  tuneSpeed,
  speedSign,
  moveOrderSign,
  restoreRanks,
  type TuneSpeedMon,
  koBucket,
  koClass,
  koChanged,
  spreadDiff,
  mainMoves,
  strongest,
  type KoCell,
  bulkSteps,
  bulkNow,
  powerStat,
  powerStepStats,
  compareRank,
  rankKey,
  bulkItemMod,
  neutralKoBucket,
  dividerStarts,
} from '../utils/tune'
import { calcDamage, type Combatant } from '../utils/damage'
import { bulkRow } from '../utils/perfTable'
import { calcStats } from '../utils/stats'
import type { UsageSet } from '../utils/autoSet'
import type { Move } from '../utils/types'

const moves = JSON.parse(
  readFileSync(new URL('../public/data/moves.json', import.meta.url), 'utf8'),
) as Record<string, Move>

const set = (u: Partial<UsageSet>): UsageSet => ({ moves: [], ability: '', items: [], ...u })
const single = (hits: number, guaranteed: boolean, percent = 100, pctMax = 50): KoCell => ({
  ko: { hits, guaranteed, percent },
  koHit: null,
  hits: null,
  koReal: null,
  koRealUses: hits,
  immune: false,
  pctMax,
})

describe('mainMoves', () => {
  it('채용률 33% 이상 공격기만, 많이 쓴 순', () => {
    const u = set({
      moveUsage: { earthquake: 0.73, stealthrock: 0.9, outrage: 0.34, flamethrower: 0.28 },
    })
    expect(mainMoves(u, moves)).toEqual([
      { id: 'earthquake', share: 0.73 },
      { id: 'outrage', share: 0.34 },
    ])
  })

  it('moveUsage 가 없으면 moves + moveShare', () => {
    const u = set({ moves: ['moonblast', 'calmmind', 'surf'], moveShare: [0.9, 0.8, 0.1] })
    expect(mainMoves(u, moves).map((m) => m.id)).toEqual(['moonblast'])
  })

  it('통계가 없으면 빈 목록', () => {
    expect(mainMoves(undefined, moves)).toEqual([])
  })
})

describe('koClass / koBucket', () => {
  it('단타: 확정/난수 N타', () => {
    expect(koBucket(single(1, true))).toBe('sure1')
    expect(koBucket(single(1, false, 43))).toBe('chance1')
    expect(koBucket(single(2, true))).toBe('sure2')
    expect(koBucket(single(2, false, 10))).toBe('chance2')
    expect(koBucket(single(3, true))).toBe('more')
    expect(koBucket({ ...single(1, true), ko: null })).toBe('none')
    expect(koBucket({ ...single(1, true), immune: true })).toBe('none')
    expect(koBucket(null)).toBe('none')
  })

  it('연속기: 최소 타수·최소 난수로도 쓰러지면 확정 1타', () => {
    const multi = (min: number, worst: number | null): KoCell => ({
      ko: null,
      koHit: { best: 2, worst },
      hits: { min, max: 5 },
      koReal: 80,
      koRealUses: 1,
      immune: false,
      pctMax: 120,
    })
    expect(koClass(multi(2, 2))).toEqual({ hits: 1, sure: true, percent: 100 })
    // 2~5회인데 최소 난수로는 3타째 → 2회만 맞으면 못 쓰러뜨림
    expect(koClass(multi(2, 3))).toEqual({ hits: 1, sure: false, percent: 80 })
    expect(koClass(multi(2, null))).toEqual({ hits: 1, sure: false, percent: 80 })
  })

  it('연속기가 한 번에 못 쓰러뜨리면 koRealUses 번 난수', () => {
    const c: KoCell = {
      ko: null,
      koHit: null,
      hits: { min: 2, max: 5 },
      koReal: 64,
      koRealUses: 2,
      immune: false,
      pctMax: 70,
    }
    expect(koClass(c)).toEqual({ hits: 2, sure: false, percent: 64 })
    expect(koBucket(c)).toBe('chance2')
    expect(koBucket({ ...c, koReal: null })).toBe('none')
  })
})

describe('compareKo / strongest / countBuckets', () => {
  it('적은 횟수 → 확정 → 확률 → 데미지 순으로 강하다', () => {
    const a = single(1, false, 30)
    const b = single(1, false, 60)
    const c = single(2, true)
    const d = single(2, true, 100, 90)
    const e = { ...single(1, true), ko: null, pctMax: 40 }
    const sorted = [e, c, a, d, b].sort(compareKo)
    expect(sorted).toEqual([b, a, d, c, e])
    expect(strongest([null, c, a, e])).toBe(a)
    expect(strongest([null, undefined])).toBeNull()
  })

  it('결과별 수', () => {
    expect(countBuckets([single(1, true), single(1, true), single(2, false, 5), null])).toEqual({
      sure1: 2,
      chance1: 0,
      sure2: 0,
      chance2: 1,
      more: 0,
      none: 1,
    })
  })
})

describe('변화 (기준 배분 → 지금 배분)', () => {
  it('타수·확정 여부가 바뀔 때만, 확률만 달라지면 아님', () => {
    expect(koChanged(single(2, false, 99.6), single(2, true))).toBe(true)
    expect(koChanged(single(2, true), single(3, true))).toBe(true)
    expect(koChanged(single(2, false, 99.6), single(2, false, 98))).toBe(false)
    expect(koChanged(single(4, false, 1), { ...single(1, true), ko: null })).toBe(true)
    expect(koChanged(null, null)).toBe(false)
  })

  it('달라진 능력P 만, 입력 중인 빈 칸은 0', () => {
    expect(spreadDiff({ hp: 32, def: 2 }, { hp: 31, def: 2, spd: 1 })).toEqual([
      { stat: 'hp', from: 32, to: 31 },
      { stat: 'spd', from: 0, to: 1 },
    ])
    expect(spreadDiff({ hp: 0 }, { hp: '' as unknown as number })).toEqual([])
  })
})

describe('계산 조건', () => {
  it('벽은 맞는 쪽 진영 것만', () => {
    const f = emptyTuneField()
    f.weather = 'rain'
    f.terrain = 'psychic'
    f.rooms.wonderroom = true
    f.mine.reflect = true
    f.opp.lightscreen = true
    expect(tuneFieldState(f, 'mine', false)).toMatchObject({
      weather: 'rain',
      terrain: 'psychic',
      wonderRoom: true,
      reflect: true,
      lightScreen: false,
      doubles: false,
    })
    expect(tuneFieldState(f, 'opp', true)).toMatchObject({
      reflect: false,
      lightScreen: true,
      doubles: true,
    })
  })

  it('저장분에 없는 키는 기본값', () => {
    const f = restoreTuneField({ weather: 'sun', mine: { reflect: true } as never })
    expect(f.weather).toBe('sun')
    expect(f.mine).toEqual({ reflect: true, lightscreen: false, auroraveil: false })
    expect(f.rooms.gravity).toBe(false)
    expect(restoreTuneField(undefined)).toEqual(emptyTuneField())
  })
})

describe('unavoidableOhko', () => {
  it('가장 단단한 배분 전부에서 확정 1타일 때만', () => {
    expect(unavoidableOhko([single(1, true), single(1, true)])).toBe(true)
    expect(unavoidableOhko([single(1, true), single(1, false, 90)])).toBe(false)
    expect(unavoidableOhko([single(1, true), null])).toBe(false)
    expect(unavoidableOhko([])).toBe(false)
  })
})

describe('랭크·상태이상 조건', () => {
  it('타입·특성으로 걸릴 수 없는 상태이상은 빼고', () => {
    expect(tuneStatus('brn', ['fire'], 'blaze')).toBe('')
    expect(tuneStatus('brn', ['water'], 'waterveil')).toBe('')
    expect(tuneStatus('brn', ['dragon', 'ground'], 'roughskin')).toBe('brn')
    expect(tuneStatus('tox', ['steel'], '')).toBe('')
    expect(tuneStatus('', ['normal'], '')).toBe('')
  })

  it('저장분에 랭크·상태이상이 없으면 기본값', () => {
    const f = restoreTuneField({ ranks: { opp: { atk: -1 } } as never })
    expect(f.ranks.opp).toEqual({ atk: -1, def: 0, spa: 0, spd: 0, spe: 0 })
    expect(f.ranks.mine).toEqual({ atk: 0, def: 0, spa: 0, spd: 0, spe: 0 })
    expect(f.status).toEqual({ mine: '', opp: '' })
  })
})

describe('상대 조정', () => {
  it('조정을 시작하면 기술 칸 = 주력기 (최대 4개)', () => {
    expect(editMoves([{ id: 'earthquake', share: 0.7 }])).toEqual(['earthquake', '', '', ''])
  })

  it('조정한 상대의 기술 = 슬롯의 공격기, 채용률은 통계에서', () => {
    const u = set({ moveUsage: { earthquake: 0.73 } })
    expect(slotMoves(['earthquake', 'swordsdance', 'stoneedge', 'earthquake'], u, moves)).toEqual([
      { id: 'earthquake', share: 0.73 },
      { id: 'stoneedge', share: 0 },
    ])
  })
})

describe('tuneSpeed', () => {
  const f = emptyTuneField()
  const mon = (m: Partial<TuneSpeedMon>): TuneSpeedMon => ({
    spe: 100,
    ability: '',
    item: '',
    status: '',
    boost: 0,
    tailwind: false,
    ...m,
  })
  it('스카프 1.5배, 매직룸이면 무효', () => {
    expect(tuneSpeed(mon({ spe: 150, item: 'choicescarf' }), f)).toBe(225)
    expect(
      tuneSpeed(mon({ spe: 150, item: 'choicescarf' }), {
        ...f,
        rooms: { ...f.rooms, magicroom: true },
      }),
    ).toBe(150)
  })
  it('날씨 특성 2배, 마비 절반, 속보는 상태이상이면 1.5배', () => {
    expect(tuneSpeed(mon({ ability: 'swiftswim' }), { ...f, weather: 'rain' })).toBe(200)
    expect(tuneSpeed(mon({ ability: 'swiftswim' }), f)).toBe(100)
    expect(tuneSpeed(mon({ spe: 101, status: 'par' }), f)).toBe(50)
    expect(tuneSpeed(mon({ ability: 'quickfeet', status: 'par' }), f)).toBe(150)
  })
  it('스피드 랭크·순풍', () => {
    expect(tuneSpeed(mon({ boost: 1 }), f)).toBe(150)
    expect(tuneSpeed(mon({ boost: -1 }), f)).toBe(66)
    expect(tuneSpeed(mon({ tailwind: true }), f)).toBe(200)
    expect(tuneSpeed(mon({ boost: 1, item: 'choicescarf', tailwind: true }), f)).toBe(450)
  })
  it('speedSign: 상대가 빠르면 1, 느리면 -1, 동속 0', () => {
    expect(speedSign(120, 100)).toBe(1)
    expect(speedSign(90, 100)).toBe(-1)
    expect(speedSign(100, 100)).toBe(0)
  })
  it('moveOrderSign: 트릭룸이면 느린 쪽이 먼저', () => {
    expect(moveOrderSign(120, 100, false)).toBe(1)
    expect(moveOrderSign(120, 100, true)).toBe(-1)
    expect(moveOrderSign(80, 100, true)).toBe(1)
    expect(moveOrderSign(100, 100, true)).toBe(0)
  })
  it('예전 저장분 랭크에 스피드 0 채움', () => {
    expect(restoreRanks({ atk: 2 })).toEqual({ atk: 2, def: 0, spa: 0, spd: 0, spe: 0 })
    expect(restoreTuneField({ tailwind: undefined } as never).tailwind).toEqual({
      mine: false,
      opp: false,
    })
  })
})

// ── 결정력·내구 순위 ─────────────
describe('결정력·내구 순위 단계', () => {
  // 한카리아스 종족값
  const base = { hp: 108, atk: 130, def: 95, spa: 80, spd: 85, spe: 102 }
  const p = { stats: base } as unknown as Parameters<typeof bulkRow>[0]

  it('내구 단계 = 성능표 내구와 같음 (랭크 포함)', () => {
    expect(bulkSteps(base, 'def')).toEqual(bulkRow(p).phys)
    expect(bulkSteps(base, 'spd', 2)).toEqual(bulkRow(p, 2).spec)
    // 무투자 < H32 < H32+B32 < 성격
    const s = bulkSteps(base, 'def')
    expect([...s].sort((a, b) => a - b)).toEqual(s)
  })

  it('지금 배치의 내구 = H32 B32 성격 단계와 같음', () => {
    const stats = calcStats(base, { hp: 32, def: 32 }, { id: 'impish', plus: 'def', minus: 'spa' })
    expect(bulkNow(stats, 'def')).toBe(bulkSteps(base, 'def')[3])
  })

  it('내구 도구 보정: 돌격조끼 = 특방만, 휘석 = 둘 다 1.5배 (4096 반올림)', () => {
    expect(bulkItemMod('assaultvest', 'spd')).toBe(6144)
    expect(bulkItemMod('assaultvest', 'def')).toBe(4096)
    expect(bulkItemMod('eviolite', 'def')).toBe(6144)
    expect(bulkItemMod('', 'spd')).toBe(4096)
    // 특방 실능치 105 → 157 (105 × 1.5 = 157.5, 4096 반올림은 .5 내림)
    const stats = calcStats(base, { hp: 20, atk: 32, spe: 32 }, null)
    expect(stats.spd).toBe(105)
    expect(bulkNow(stats, 'spd', 0, 6144)).toBe(Math.floor((stats.hp * 157) / 0.411))
    const plain = bulkSteps(base, 'spd')
    const vest = bulkSteps(base, 'spd', 0, 6144)
    vest.forEach((v, i) => expect(v).toBeGreaterThan(plain[i]!))
  })

  it('결정력 단계 실능치: 그 능력치만 바꿈', () => {
    const stats = calcStats(base, { hp: 32, spe: 32 }, null)
    const s0 = powerStepStats(stats, base, 'atk', 's0')
    const max = powerStepStats(stats, base, 'atk', 's32plus')
    expect(s0.atk).toBe(150)
    expect(max.atk).toBe(200)
    expect(max.spe).toBe(stats.spe)
    expect(powerStat({ id: 'bodypress', category: 'physical' })).toBe('def')
    expect(powerStat({ id: 'earthquake', category: 'physical' })).toBe('atk')
    expect(powerStat({ id: 'dracometeor', category: 'special' })).toBe('spa')
  })

  it('정렬: 큰 순, 값이 없으면 뒤로', () => {
    const a = { steps: [10, 20, 30], now: 25 }
    const b = { steps: [15, 18, 22], now: 22 }
    expect(rankKey(a, 'max')).toBe(30)
    expect(rankKey(a, 'min')).toBe(10)
    expect(rankKey(a, 'now')).toBe(25)
    expect([b, null, a].sort((x, y) => compareRank(x, y, 'max'))).toEqual([a, b, null])
    expect([a, b].sort((x, y) => compareRank(x, y, 'min'))).toEqual([b, a])
  })
})

describe('등배 기준 구분선', () => {
  const chart = JSON.parse(
    readFileSync(new URL('../public/data/types.json', import.meta.url), 'utf8'),
  ).chart
  // 노말 단타입, HP 200 / 방어 100
  const def = {
    species: { id: 'x', types: ['normal'], abilities: [], weight: 50 },
    stats: { hp: 200, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 },
    ability: '',
    item: '',
  } as unknown as Combatant

  it('결정력이 클수록 적은 타수, 단조', () => {
    const order = ['sure1', 'chance1', 'sure2', 'chance2', 'more', 'none']
    let prev = -1
    for (let p = 200000; p >= 2000; p -= 2000) {
      const k = order.indexOf(neutralKoBucket(p, 'physical', def, chart))
      expect(k).toBeGreaterThanOrEqual(prev)
      prev = k
    }
    expect(neutralKoBucket(200000, 'physical', def, chart)).toBe('sure1')
    expect(neutralKoBucket(2000, 'physical', def, chart)).toBe('none')
  })

  it('가상 공격 = 위력 100 × 공격 (power / 100) 의 등배 데미지', () => {
    // 노말 상대에게 등배인 격투가 아니라 고스트는 무효 → 처음 등배 타입(격투)로 계산
    const mv = {
      id: 't',
      num: 0,
      type: 'fighting',
      category: 'physical',
      power: 100,
      accuracy: null,
      pp: 1,
      priority: 0,
      target: 'normal',
      flags: [],
      effects: [],
    }
    const atk = {
      species: { id: '', types: [], abilities: [], weight: 1 },
      stats: { hp: 150, atk: 150, def: 150, spa: 150, spd: 150, spe: 150 },
      ability: '',
      item: '',
    } as unknown as Combatant
    // 격투는 노말에게 2배라 등배가 아님 → 비행(등배) 데미지와 같아야
    const flying = calcDamage({ ...mv, type: 'flying' } as never, atk, def, chart)
    expect(flying.effectiveness).toBe(1)
    const b = neutralKoBucket(15000, 'physical', def, chart)
    const hits = Math.ceil(200 / flying.max)
    expect(['sure' + hits, 'chance' + hits, 'more', 'none']).toContain(b)
  })

  it('구분선 자리: 위에서부터 더 약한 분류가 처음 나올 때만', () => {
    const m = dividerStarts([
      'sure1',
      'sure1',
      'chance1',
      'sure1',
      'sure2',
      null,
      'chance1',
      'none',
    ])
    expect([...m.entries()]).toEqual([
      [0, 'sure1'],
      [2, 'chance1'],
      [4, 'sure2'],
      [7, 'none'],
    ])
  })
})
