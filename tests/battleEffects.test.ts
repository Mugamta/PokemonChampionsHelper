// tests/battleEffects.test.ts — 통하지 않는 변화기, 흡수 특성 반응, 턴 끝 처리 순서, 우선도 등
// "게임에서 결과가 정해져 있는 것"이 턴 적용에 그대로 반영되는지 (기준: Showdown champions)

import { resetNuxtState, slot } from './nuxt-env'
import { beforeEach, describe, expect, it } from 'vitest'
import { useBattle } from '../composables/useBattle'
import { useBattleAnalysis } from '../composables/useBattleAnalysis'
import { PICK_COUNT, useEntry, type BattleMode } from '../composables/useEntry'
import { useTeam } from '../composables/useTeam'
import type { ActionState, BattleSide } from '../utils/battleState'
import { emptySlot, type TeamSlot } from '../utils/types'

const pad6 = (s: TeamSlot[]) => [...s, ...Array.from({ length: 6 - s.length }, emptySlot)]
function setup(mine: TeamSlot[], opp: TeamSlot[], mode: BattleMode = 'single') {
  resetNuxtState()
  useTeam('mine').slots.value = pad6(mine)
  useTeam('opp').slots.value = pad6(opp)
  useEntry(mode).picks.value = mine.map((_, i) => i).slice(0, PICK_COUNT[mode])
  const b = useBattle(mode)
  b.ensure()
  b.sendOut('opp', 0, 0)
  return b
}
type Battle = ReturnType<typeof useBattle>
const S = (b: Battle) => b.state.value!
const mon = (b: Battle, side: BattleSide, i = 0) => S(b).sides[side].mons[i]!
const plan = (b: Battle, side: BattleSide, move: string, x: Partial<ActionState> = {}) =>
  Object.assign(S(b).actions[side][0]!, { kind: 'move', move, target: 0, ...x })
const use = (b: Battle, side: BattleSide, move: string, x: Partial<ActionState> = {}) => {
  plan(b, side, move, x)
  b.executeTurn()
}
const swap = (b: Battle, side: BattleSide, to: number) => {
  Object.assign(S(b).actions[side][0]!, { kind: 'switch', switchTo: to })
  b.executeTurn()
}
const weather = (b: Battle, key: 'sun' | 'rain') =>
  Object.assign(S(b).weather, { key, cur: 0, total: 5, permanent: false })
const chomp = slot('garchomp')
// 내 user 가 move 를 상대 target 에게 쓴 뒤의 상대 상태
const after = (move: string, target: TeamSlot, user = chomp, before?: (b: Battle) => void) => {
  const b = setup([user], [target])
  before?.(b)
  use(b, 'mine', move)
  return mon(b, 'opp')
}

beforeEach(() => resetNuxtState())

describe('통하지 않는 변화기', () => {
  it('전기자석파 → 땅 타입, 가루 → 풀 타입·방진, 소리 → 방음', () => {
    expect(after('thunderwave', chomp).status).toBe('')
    expect(after('thunderwave', slot('gyarados')).status).toBe('par')
    expect(after('sleeppowder', slot('venusaur')).status).toBe('')
    expect(after('sleeppowder', slot('forretress', { ability: 'overcoat' })).status).toBe('')
    expect(after('sleeppowder', slot('gyarados')).status).toBe('slp')
    expect(after('screech', slot('kommoo', { ability: 'soundproof' })).boosts.def).toBe(0)
    expect(after('screech', slot('gyarados')).boosts.def).toBe(-2)
  })
  it('짓궂은마음 변화기 → 악 타입 (다른 특성이면 통함)', () => {
    const prank = slot('sableye', { ability: 'prankster' })
    expect(after('willowisp', slot('kingambit'), prank).status).toBe('')
    expect(after('taunt', slot('kingambit'), prank).volatiles.taunt).toBeUndefined()
    expect(after('willowisp', slot('garchomp'), prank).status).toBe('brn')
    expect(after('willowisp', slot('kingambit')).status).toBe('brn')
  })
  it('아로마베일은 도발·앙코르 등을 막음 (더블은 아군도, 틀깨기는 무시)', () => {
    const veil = slot('aromatisse', { ability: 'aromaveil' })
    expect(after('taunt', veil).volatiles.taunt).toBeUndefined()
    const breaker = slot('excadrill', { ability: 'moldbreaker' })
    expect(after('taunt', veil, breaker).volatiles.taunt).toBeTruthy()
    const d = setup([chomp, slot('incineroar')], [slot('gyarados'), veil], 'double')
    d.sendOut('opp', 1, 1)
    use(d, 'mine', 'taunt')
    expect(mon(d, 'opp', 0).volatiles.taunt).toBeUndefined()
  })
  it('혼란: 미스트필드(땅에 있음)·신비의부적이면 안 걸림, 신비의부적은 틈새포착이 뚫음', () => {
    const misty = (b: Battle) => Object.assign(S(b).terrain, { key: 'misty', cur: 0, total: 5 })
    const guard = (b: Battle) => (S(b).sides.opp.screens.safeguard = { cur: 0, total: 5 })
    const conf = (t: TeamSlot, user?: TeamSlot, before?: (b: Battle) => void) =>
      !!after('confuseray', t, user, before).volatiles.confusion
    expect(conf(chomp)).toBe(true)
    expect(conf(chomp, chomp, misty)).toBe(false)
    expect(conf(slot('gyarados'), chomp, misty)).toBe(true)
    expect(conf(chomp, chomp, guard)).toBe(false)
    expect(conf(chomp, slot('dragapult', { ability: 'infiltrator' }), guard)).toBe(true)
  })
  it('부식은 강철·독 타입도 중독시키고, 쾌청이면 얼지 않음', () => {
    const steel = slot('metagross')
    expect(after('toxic', steel).status).toBe('')
    expect(after('toxic', steel, slot('salazzle', { ability: 'corrosion' })).status).toBe('tox')
    const b = setup([chomp], [slot('gyarados')])
    plan(b, 'mine', 'icebeam')
    expect(b.possibleInflicts('mine', 0, 0)).toEqual(['frz'])
    weather(b, 'sun')
    expect(b.possibleInflicts('mine', 0, 0)).toEqual([])
  })
  it('사이코필드: 짓궂은마음으로 빨라진 변화기는 땅에 있는 상대에게 안 통함', () => {
    const psychic = (b: Battle) => Object.assign(S(b).terrain, { key: 'psychic', cur: 0, total: 5 })
    const prank = slot('whimsicott', { ability: 'prankster' })
    expect(after('taunt', chomp, prank, psychic).volatiles.taunt).toBeUndefined()
    expect(after('taunt', slot('gyarados'), prank, psychic).volatiles.taunt).toBeTruthy()
    expect(after('taunt', chomp, chomp, psychic).volatiles.taunt).toBeTruthy()
  })
  it('매직미러가 되돌린 변화기도 쓴 쪽이 면역이면 안 걸림', () => {
    const mirror = slot('hatterene', { ability: 'magicbounce' })
    const back = (move: string, user: TeamSlot) => {
      const b = setup([user], [mirror])
      use(b, 'mine', move)
      expect(mon(b, 'opp').status).toBe('')
      return mon(b, 'mine').status
    }
    expect(back('thunderwave', slot('gyarados'))).toBe('par')
    expect(back('thunderwave', chomp)).toBe('')
  })
  it('예상(앞선 행동 반영)도 같은 기준', () => {
    const b = setup([slot('sableye', { ability: 'prankster' })], [slot('kingambit')])
    plan(b, 'mine', 'willowisp')
    plan(b, 'opp', 'kowtowcleave')
    expect(b.turnStateBefore('opp', 0).status.size).toBe(0)
  })
})

describe('통하지 않는 변화기 안내', () => {
  const why = (move: string, target: TeamSlot, user = chomp) => {
    const b = setup([user], [target])
    plan(b, 'mine', move)
    return b.statusMoveFails('mine', 0, 0)
  }
  it('이유를 특성·타입 이름으로, 통하면 null', () => {
    expect(why('thunderwave', slot('raichu', { ability: 'lightningrod' }))).toBe('lightningrod')
    expect(why('thunderwave', chomp)).toBe('ground')
    expect(why('leechseed', slot('venusaur'))).toBe('grass')
    expect(why('willowisp', slot('kingambit'), slot('sableye', { ability: 'prankster' }))).toBe(
      'dark',
    )
    expect(why('toxic', slot('hatterene', { ability: 'magicbounce' }))).toBe('bounce')
    expect(why('toxic', slot('metagross'))).toBe('immune')
    expect(why('taunt', slot('aromatisse', { ability: 'aromaveil' }))).toBe('immune')
    expect(why('toxic', chomp)).toBeNull()
    expect(why('swagger', slot('slowbro', { ability: 'owntempo' }))).toBeNull() // 공격은 오름
    expect(why('stealthrock', slot('gholdengo'))).toBeNull()
    expect(why('swordsdance', slot('gholdengo'))).toBeNull()
    expect(why('dragonclaw', slot('clefable'))).toBeNull()
  })
})

describe('흡수 특성 반응', () => {
  const boosts = (move: string, target: TeamSlot) => after(move, target).boosts
  it('피뢰침·마중물 특공, 전기엔진 스피드, 초식 공격 +1 (변화기도)', () => {
    const rod = slot('raichu', { ability: 'lightningrod' })
    expect(boosts('thunderbolt', rod).spa).toBe(1)
    expect(after('thunderwave', rod)).toMatchObject({ status: '', boosts: { spa: 1 } })
    expect(boosts('surf', slot('tatsugiri', { ability: 'stormdrain' })).spa).toBe(1)
    expect(boosts('thunderbolt', slot('emolga', { ability: 'motordrive' })).spe).toBe(1)
    const sap = slot('azumarill', { ability: 'sapsipper' })
    expect(boosts('energyball', sap).atk).toBe(1)
    expect(after('leechseed', sap)).toMatchObject({ volatiles: {}, boosts: { atk: 1 } })
    expect(boosts('surf', rod).spa).toBe(0)
  })
  it('축전은 전기자석파로도 회복, 틀깨기면 그대로 맞음', () => {
    const volt = slot('jolteon', { ability: 'voltabsorb' })
    const hurt = (b: Battle) => (mon(b, 'opp').hp = 50)
    expect(after('thunderwave', volt, chomp, hurt).hp).toBeGreaterThan(70)
    const rod = slot('raichu', { ability: 'lightningrod' })
    const breaker = slot('excadrill', { ability: 'moldbreaker' })
    expect(after('thunderbolt', rod, breaker).boosts.spa).toBe(0)
  })
  it('타오르는불꽃: 불꽃 기술을 받으면 자기 불꽃 기술 1.5배, 물러나면 풀림', () => {
    const b = setup([chomp, slot('incineroar')], [slot('heatran', { ability: 'flashfire' }), chomp])
    expect(b.combatantOf('opp', 0)?.flashFire).toBe(false)
    use(b, 'mine', 'willowisp')
    expect(mon(b, 'opp')).toMatchObject({ status: '', volatiles: { flashfire: 1 } })
    expect(b.combatantOf('opp', 0)?.flashFire).toBe(true)
    swap(b, 'opp', 1)
    expect(mon(b, 'opp').volatiles.flashfire).toBeUndefined()
  })
})

describe('턴 끝 순서', () => {
  it('먹다남은음식이 독 데미지보다 먼저', () => {
    const end = (hp?: number) => {
      const b = setup([slot('garchomp', { item: 'leftovers' })], [chomp])
      const max = b.maxHp('mine', 0)
      Object.assign(mon(b, 'mine'), { status: 'psn', hp: hp ?? max })
      use(b, 'mine', 'swordsdance')
      return { max, hp: mon(b, 'mine').hp }
    }
    // 가득이면 회복은 버려지고 독 데미지만 남음
    const full = end()
    expect(full.hp).toBe(full.max - Math.floor(full.max / 8))
    // 독 데미지보다 HP 가 적어도 먼저 회복해서 버팀
    const low = end(20)
    expect(low.hp).toBe(20 + Math.floor(low.max / 16) - Math.floor(low.max / 8))
  })
  it('희망사항은 독 데미지보다 먼저 회복', () => {
    const b = setup([chomp], [chomp])
    const max = b.maxHp('mine', 0)
    use(b, 'mine', 'wish')
    Object.assign(mon(b, 'mine'), { status: 'psn', hp: 10 })
    use(b, 'mine', 'swordsdance')
    expect(mon(b, 'mine').hp).toBe(10 + Math.floor(max / 2) - Math.floor(max / 8))
  })
  it('촉촉바디: 비가 오면 상태이상 데미지 전에 나음', () => {
    const t = after('willowisp', slot('goodra', { ability: 'hydration' }), chomp, (b) =>
      weather(b, 'rain'),
    )
    expect(t).toMatchObject({ status: '', hp: 100 })
  })
  it('화염구슬로 화상이 되기 전에 하품으로 잠듦', () => {
    const b = setup([slot('garchomp', { item: 'flameorb' })], [chomp])
    mon(b, 'mine').volatiles.yawn = 2
    use(b, 'mine', 'swordsdance')
    expect(mon(b, 'mine').status).toBe('slp')
  })
  it('조임밴드로 건 조이기류는 1/6, 문어굳히기는 턴 끝마다 방어·특방 −1', () => {
    const b = setup([slot('garchomp', { item: 'bindingband' })], [chomp])
    use(b, 'mine', 'wrap', { amount: 1 })
    expect(b.residualPlan('opp', 0)[0]).toMatchObject({ key: 'partiallytrapped', frac: -1 / 6 })
    const c = setup([chomp], [chomp])
    use(c, 'mine', 'octolock')
    use(c, 'mine', 'swordsdance')
    expect(mon(c, 'opp').boosts).toMatchObject({ def: -2, spd: -2 })
  })
})

describe('맞거나 걸렸을 때 특성', () => {
  it('싱크로: 받은 화상·마비·독을 되돌림 (잠듦·자기 도구는 아님)', () => {
    const run = (move: string, user = slot('gyarados')) => {
      const b = setup([user], [slot('gardevoir', { ability: 'synchronize' })])
      use(b, 'mine', move)
      return [mon(b, 'opp').status, mon(b, 'mine').status]
    }
    expect(run('willowisp')).toEqual(['brn', 'brn'])
    expect(run('hypnosis')).toEqual(['slp', ''])
    expect(run('thunderwave', slot('raichu', { ability: 'static' }))).toEqual(['par', ''])
  })
  it('미끈미끈: 접촉한 쪽 스피드 −1 (원격이면 없음), 하바네로분출: 공격한 쪽 화상', () => {
    const goo = slot('goodra', { ability: 'gooey' })
    const hit = (user: TeamSlot, target: TeamSlot, move: string) => {
      const b = setup([user], [target])
      use(b, 'mine', move, { amount: 10 })
      return mon(b, 'mine')
    }
    expect(hit(chomp, goo, 'dragonclaw').boosts.spe).toBe(-1)
    expect(hit(chomp, goo, 'earthquake').boosts.spe).toBe(0)
    const far = slot('decidueye', { ability: 'longreach' })
    expect(hit(far, goo, 'leafblade').boosts.spe).toBe(0)
    const pepper = slot('scovillain', { item: 'scovillainite' })
    const b = setup([chomp], [pepper])
    b.setMega('opp', 0, true)
    use(b, 'mine', 'dragonclaw', { amount: 10 })
    expect(mon(b, 'mine').status).toBe('brn')
  })
  it('불굴의마음: 풀죽으면 스피드 +1', () => {
    const b = setup([slot('incineroar')], [slot('lucario', { ability: 'steadfast' })])
    plan(b, 'opp', 'closecombat')
    use(b, 'mine', 'fakeout', { amount: 5 })
    expect(mon(b, 'opp').boosts.spe).toBe(1)
  })
  it('감미로운꿀: 처음 나올 때만 상대 회피 −1', () => {
    const b = setup([chomp, slot('hydrapple', { ability: 'supersweetsyrup' })], [chomp])
    swap(b, 'mine', 1)
    expect(mon(b, 'opp').boosts.evasion).toBe(-1)
    swap(b, 'mine', 0)
    swap(b, 'mine', 1)
    expect(mon(b, 'opp').boosts.evasion).toBe(-1)
  })
  it('감미로운꿀: 선두로 나와도 발동, 선두를 다시 고르면 되돌림', () => {
    const syrup = slot('hydrapple', { ability: 'supersweetsyrup' })
    const b = setup([syrup], [chomp])
    expect(mon(b, 'opp').boosts.evasion).toBe(-1)
    const c = setup([chomp], [syrup, chomp])
    expect(mon(c, 'mine').boosts.evasion).toBe(-1)
    c.sendOut('opp', 0, 1)
    expect(mon(c, 'mine').boosts.evasion).toBe(0)
    c.sendOut('opp', 0, 0)
    expect(mon(c, 'mine').boosts.evasion).toBe(-1)
  })
  it('멘탈허브: 도발에 걸리자마자 고치고 소모', () => {
    const b = setup([slot('garchomp', { item: 'mentalherb' })], [chomp])
    use(b, 'opp', 'taunt')
    expect(mon(b, 'mine')).toMatchObject({ volatiles: {}, itemGone: true })
  })
})

describe('교체·도구', () => {
  it('분노의주먹 횟수는 물러나면 0', () => {
    const b = setup([slot('annihilape'), chomp], [chomp])
    mon(b, 'mine').timesHit = 3
    swap(b, 'mine', 1)
    expect(mon(b, 'mine').timesHit).toBe(0)
  })
  it('조이기류·헤롱헤롱은 건 상대가 물러나면 풀림', () => {
    const b = setup([chomp], [chomp, slot('gyarados')])
    use(b, 'opp', 'wrap', { amount: 1 })
    expect(b.switchBlocked('mine', 0)).toBe(true)
    mon(b, 'mine').volatiles.attract = 1
    swap(b, 'opp', 1)
    expect(mon(b, 'mine').volatiles).toEqual({})
  })
  it('건 상대가 쓰러진 턴은 조이기류 데미지도 없음', () => {
    const b = setup([chomp], [chomp, slot('gyarados')])
    use(b, 'opp', 'wrap', { amount: 1 })
    const hp = mon(b, 'mine').hp
    S(b).actions.opp[0]!.move = ''
    use(b, 'mine', 'dragonclaw', { amount: 100 })
    expect(mon(b, 'mine').hp).toBe(hp)
  })
  it('도주는 교체 제한을 무시', () => {
    const b = setup([slot('thievul', { ability: 'runaway' }), chomp], [chomp])
    mon(b, 'mine').volatiles.partiallytrapped = 1
    expect(b.switchBlocked('mine', 0)).toBe(false)
  })
  it('연장 도구를 잃었으면 5턴', () => {
    const total = (lost: boolean) => {
      const b = setup([slot('klefki', { item: 'lightclay' })], [chomp])
      mon(b, 'mine').itemGone = lost
      use(b, 'mine', 'reflect')
      return S(b).sides.mine.screens.reflect!.total
    }
    expect([total(false), total(true)]).toEqual([8, 5])
  })
  it('일찍기상: 첫 시도부터 33%, 두 번째는 반드시', () => {
    const b = setup([slot('houndoom', { ability: 'earlybird' })], [chomp])
    const m = Object.assign(mon(b, 'mine'), { status: 'slp' })
    const chances = [0, 1].map((n) => {
      m.toxicTurn = n
      return b.wakeChance('mine', 0)
    })
    expect(chances).toEqual([33, 100])
  })
})

describe('우선도', () => {
  it('그래스슬라이더: 그래스필드에서 땅에 있으면 +1', () => {
    const b = setup([slot('rillaboom')], [chomp])
    expect(b.movePriority('mine', 0, 'grassyglide')).toBe(0)
    Object.assign(S(b).terrain, { key: 'grassy', cur: 0, total: 5 })
    expect(b.movePriority('mine', 0, 'grassyglide')).toBe(1)
    mon(b, 'mine').volatiles.magnetrise = 1
    expect(b.movePriority('mine', 0, 'grassyglide')).toBe(0)
  })
  it('메가진화하는 턴은 메가 폼의 특성으로 (메가다크펫 짓궂은마음)', () => {
    const b = setup([slot('banette', { item: 'banettite' })], [chomp])
    plan(b, 'mine', 'willowisp')
    expect(b.movePriority('mine', 0, 'willowisp')).toBe(0)
    S(b).actions.mine[0]!.useMega = true
    expect(b.movePriority('mine', 0, 'willowisp')).toBe(1)
  })
})

describe('부가효과 확률 안내', () => {
  const effects = (move: string, target: TeamSlot, before?: (b: Battle) => void) => {
    const b = setup([chomp], [target])
    before?.(b)
    const an = useBattleAnalysis(b)
    plan(b, 'mine', move)
    return an.chanceLines.value.filter((l) => l.key === 'battle.chance.effect')
  }
  it('걸릴 수 없는 상태이상·혼란·풀죽음은 확률을 보여주지 않음', () => {
    expect(effects('flamethrower', slot('gyarados'))).toHaveLength(1)
    expect(effects('flamethrower', slot('milotic', { ability: 'waterveil' }))).toHaveLength(0)
    expect(effects('discharge', slot('raichu'))).toHaveLength(0)
    expect(
      effects('flamethrower', slot('kingambit'), (b) => {
        Object.assign(S(b).terrain, { key: 'misty', cur: 0, total: 5 })
      }),
    ).toHaveLength(0)
    expect(effects('hurricane', slot('slowbro', { ability: 'owntempo' }))).toHaveLength(0)
    expect(effects('rockslide', slot('dragonite', { ability: 'innerfocus' }))).toHaveLength(0)
    expect(effects('rockslide', slot('gyarados'))).toHaveLength(1)
  })
})

describe('무효인 상대에게는 효과를 표시하지 않음', () => {
  const against = (move: string, target: TeamSlot, user = chomp) => {
    const b = setup([user], [target])
    plan(b, 'mine', move)
    return b
  }
  const lines = (b: Battle) =>
    useBattleAnalysis(b).chanceLines.value.filter((l) => /chance\.(effect|boost)/.test(l.key))
  it('반드시 생기는 효과: 땅고르기 → 비행·풍선·부유면 스피드 −1 없음', () => {
    const drop = ['boost:target:spe=-1']
    expect(against('bulldoze', slot('kingambit')).sureInflicts('mine', 0, 0)).toEqual(drop)
    for (const t of [slot('dragonite'), slot('kingambit', { item: 'airballoon' })]) {
      const b = against('bulldoze', t)
      if (t.item) b.confirmItem('opp', 0, t.item)
      expect(b.sureInflicts('mine', 0, 0)).toEqual([])
      expect(lines(b)).toEqual([])
    }
    expect(lines(against('bulldoze', slot('kingambit')))).toHaveLength(1)
  })
  it('확률·접촉 효과: 누르기 → 고스트, 방전 → 땅. 데미지를 입력했으면 맞은 것이라 고를 수 있음', () => {
    const b = against('bodyslam', slot('gengar'))
    expect(b.possibleInflicts('mine', 0, 0)).toEqual([])
    S(b).actions.mine[0]!.amount = 30
    expect(b.possibleInflicts('mine', 0, 0)).toEqual(['par'])
    expect(against('discharge', chomp).possibleInflicts('mine', 0, 0)).toEqual([])
    const body = (target: TeamSlot) =>
      against('bodyslam', { ...target, ability: 'static' }).possibleContactInflicts('mine', 0, 0)
    expect([body(slot('gyarados')), body(slot('gengar'))]).toEqual([['par'], []])
  })
  it('더블: 칸마다 따로, 노린 상대가 막아도 다른 상대에게 맞으면 자신의 랭크 변화는 표시', () => {
    const go = (move: string, opp: TeamSlot[]) => {
      const b = setup([slot('gholdengo'), chomp], opp, 'double')
      b.sendOut('opp', 1, 1)
      plan(b, 'mine', move)
      return b
    }
    const quake = go('bulldoze', [slot('dragonite'), slot('kingambit')])
    expect(quake.sureInflicts('mine', 0, 0)).toEqual([])
    expect(quake.sureInflicts('mine', 0, 1)).toEqual(['boost:target:spe=-1'])
    const rain = go('makeitrain', [slot('dragonite'), slot('kingambit')])
    const self = rain.sureInflicts('mine', 0, 0)
    expect(self).toEqual(['boost:self:spa=-2'])
    plan(rain, 'opp', 'protect')
    expect(rain.sureInflicts('mine', 0, 0)).toEqual(self)
    Object.assign(S(rain).actions.opp[1]!, { kind: 'move', move: 'protect', target: 0 })
    expect(rain.sureInflicts('mine', 0, 0)).toEqual([])
  })
})
