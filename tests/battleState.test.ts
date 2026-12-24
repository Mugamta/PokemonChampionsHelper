// tests/battleState.test.ts — 턴 적용 때 상태가 게임과 어긋나던 것(설치기 제거·공간·맹독 등), 교체 되돌리기, 배틀 저장

import { resetNuxtState, slot } from './nuxt-env'
import { beforeEach, describe, expect, it } from 'vitest'
import { useBattle } from '../composables/useBattle'
import { useBattleAnalysis } from '../composables/useBattleAnalysis'
import { PICK_COUNT, useEntry, type BattleMode } from '../composables/useEntry'
import { useGameData } from '../composables/useGameData'
import { useTeam } from '../composables/useTeam'
import { packBattle, SAVED_HISTORY, unpackBattle } from '../utils/battleSave'
import type { ActionState, BattleSide } from '../utils/battleState'
import { calcDamage, multiHitTotals, powerIndex } from '../utils/damage'
import { emptySlot, type TeamSlot } from '../utils/types'

const pad6 = (s: TeamSlot[]) => [...s, ...Array.from({ length: 6 - s.length }, emptySlot)]
function setup(mine: TeamSlot[], opp: TeamSlot[], mode: BattleMode = 'single') {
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
const mon = (b: Battle, side: BattleSide, i: number) => S(b).sides[side].mons[i]!
const use = (b: Battle, side: BattleSide, move: string, x: Partial<ActionState> = {}) => {
  Object.assign(S(b).actions[side][0]!, { kind: 'move', move, target: 0, ...x })
  b.executeTurn()
}
const swap = (b: Battle, side: BattleSide, to: number) => {
  Object.assign(S(b).actions[side][0]!, { kind: 'switch', switchTo: to })
  b.executeTurn()
}
const basic = () =>
  setup(
    [slot('garchomp'), slot('incineroar'), slot('gholdengo')],
    [slot('dragonite'), slot('metagross')],
  )

beforeEach(() => resetNuxtState())

describe('이미 있는 효과를 다시 쓰면', () => {
  it.each(['trickroom', 'magicroom', 'wonderroom'])('%s 는 끝난다', (room) => {
    const b = basic()
    use(b, 'mine', room)
    expect(S(b).rooms[room]).toMatchObject({ cur: 1 })
    use(b, 'mine', room)
    expect(S(b).rooms[room]).toBeUndefined()
  })
  it('중력·벽·순풍·날씨·필드는 실패해서 남은 턴이 그대로 흐른다', () => {
    const b = basic()
    for (const mv of ['gravity', 'reflect', 'tailwind', 'raindance', 'psychicterrain']) {
      use(b, 'mine', mv)
      use(b, 'mine', mv)
      const s = S(b)
      const c = { gravity: s.rooms.gravity, raindance: s.weather, psychicterrain: s.terrain }[mv]
      expect((c ?? s.sides.mine.screens[mv])?.cur, mv).toBe(2)
    }
  })
  it('다른 날씨로는 바뀐다', () => {
    const b = basic()
    use(b, 'mine', 'raindance')
    use(b, 'mine', 'sunnyday')
    expect(S(b).weather).toMatchObject({ key: 'sun', cur: 1 })
  })
})

describe('막말내뱉기', () => {
  it('상대 공격·특공 −1 뒤 교체, 매직미러면 쓴 쪽이 떨어짐', () => {
    const b = basic()
    use(b, 'mine', 'partingshot', { selfSwitch: 1 })
    expect(mon(b, 'opp', 0).boosts).toMatchObject({ atk: -1, spa: -1 })
    expect(S(b).sides.mine.active).toEqual([1])
    resetNuxtState()
    const c = setup([slot('garchomp')], [slot('hatterene', { ability: 'magicbounce' })])
    use(c, 'mine', 'partingshot')
    expect(mon(c, 'mine', 0).boosts).toMatchObject({ atk: -1, spa: -1 })
    expect(mon(c, 'opp', 0).boosts).toMatchObject({ atk: 0, spa: 0 })
  })
})

describe('설치기 제거', () => {
  const laid = (opp = slot('dragonite')) => {
    const b = setup([slot('garchomp'), slot('incineroar'), slot('gholdengo')], [opp])
    S(b).sides.mine.hazards = { stealthrock: 1, spikes: 2 }
    S(b).sides.opp.hazards = { stickyweb: 1 }
    S(b).sides.opp.screens = { reflect: { cur: 0, total: 5 }, tailwind: { cur: 0, total: 4 } }
    return b
  }
  it('고속스핀: 자기 쪽 설치기·씨뿌리기만. 빗나감·고스트면 그대로', () => {
    const b = laid()
    mon(b, 'mine', 0).volatiles.leechseed = 1
    use(b, 'mine', 'rapidspin', { amount: 10, missed: true })
    expect(S(b).sides.mine.hazards).toEqual({ stealthrock: 1, spikes: 2 })
    use(b, 'mine', 'rapidspin', { amount: 10 })
    expect(S(b).sides.mine.hazards).toEqual({})
    expect(S(b).sides.opp.hazards).toEqual({ stickyweb: 1 })
    expect(mon(b, 'mine', 0).volatiles.leechseed).toBeUndefined()
    resetNuxtState()
    const c = laid(slot('gengar'))
    use(c, 'mine', 'rapidspin', { amount: 10 })
    expect(S(c).sides.mine.hazards).toEqual({ stealthrock: 1, spikes: 2 })
  })
  it('안개제거: 양쪽 설치기 + 대상 쪽 벽(순풍 제외) + 필드, 회피 −1', () => {
    const b = laid()
    S(b).terrain = { key: 'grassy', cur: 0, total: 5, by: null }
    use(b, 'mine', 'defog')
    expect(S(b).sides.mine.hazards).toEqual({})
    expect(S(b).sides.opp.hazards).toEqual({})
    expect(Object.keys(S(b).sides.opp.screens)).toEqual(['tailwind'])
    expect(S(b).terrain.key).toBe('')
    expect(mon(b, 'opp', 0).boosts.evasion).toBe(-1)
  })
  it('정리정돈: 양쪽 설치기·대타를 없애고 공격·스피드 +1', () => {
    const b = laid()
    mon(b, 'opp', 0).volatiles.substitute = 25
    use(b, 'mine', 'tidyup')
    expect(S(b).sides.mine.hazards).toEqual({})
    expect(S(b).sides.opp.hazards).toEqual({})
    expect(mon(b, 'opp', 0).volatiles.substitute).toBeUndefined()
    expect(mon(b, 'mine', 0).boosts).toMatchObject({ atk: 1, spe: 1 })
  })
  it('코트체인지: 양쪽 설치기·벽을 맞바꿈', () => {
    const b = laid()
    use(b, 'mine', 'courtchange')
    expect(S(b).sides.mine.hazards).toEqual({ stickyweb: 1 })
    expect(S(b).sides.opp.hazards).toEqual({ stealthrock: 1, spikes: 2 })
    expect(Object.keys(S(b).sides.mine.screens).sort()).toEqual(['reflect', 'tailwind'])
    expect(S(b).sides.opp.screens).toEqual({})
  })
})

describe('교체할 때 상태이상', () => {
  it('맹독은 물러나면 처음부터, 잠든 턴 수는 유지', () => {
    const b = basic()
    mon(b, 'mine', 0).status = 'tox'
    use(b, 'mine', 'swordsdance')
    use(b, 'mine', 'swordsdance')
    expect(mon(b, 'mine', 0).toxicTurn).toBe(2)
    swap(b, 'mine', 1)
    expect(mon(b, 'mine', 0)).toMatchObject({ status: 'tox', toxicTurn: 0 })
    Object.assign(mon(b, 'mine', 1), { status: 'slp', toxicTurn: 1 })
    swap(b, 'mine', 2)
    expect(mon(b, 'mine', 1)).toMatchObject({ status: 'slp', toxicTurn: 1 })
  })
  it('자연회복은 물러나면 나음', () => {
    const b = setup(
      [slot('starmie', { ability: 'naturalcure' }), slot('garchomp')],
      [slot('dragonite')],
    )
    mon(b, 'mine', 0).status = 'par'
    swap(b, 'mine', 1)
    expect(mon(b, 'mine', 0).status).toBe('')
  })
  it('독압정: 면역 특성이면 안 걸리고, 아니면 2겹에 맹독', () => {
    for (const [ability, st] of [
      ['immunity', ''],
      ['thickfat', 'tox'],
    ] as const) {
      resetNuxtState()
      const b = setup([slot('garchomp'), slot('snorlax', { ability })], [slot('dragonite')])
      S(b).sides.mine.hazards.toxicspikes = 2
      swap(b, 'mine', 1)
      expect(mon(b, 'mine', 1).status, ability).toBe(st)
    }
  })
})

describe('화면에서 누른 교체 되돌리기', () => {
  it('랭크·HP 가 돌아오고 턴은 그대로, 그다음은 이전 턴', () => {
    const b = basic()
    use(b, 'opp', 'dragondance')
    S(b).sides.opp.hazards.stealthrock = 1
    b.sendOutByHand('opp', 0, 1, 'switch')
    expect(mon(b, 'opp', 0).boosts.atk).toBe(0)
    expect(b.undoInTurn.value).toBe(true)
    b.undo()
    expect(S(b).sides.opp.active).toEqual([0])
    expect(S(b).sides.opp.revealed).toEqual([0])
    expect(mon(b, 'opp', 0).boosts.atk).toBe(1)
    expect(mon(b, 'opp', 1).hp).toBe(100)
    expect(S(b).turn).toBe(2)
    expect(b.undoInTurn.value).toBe(false)
    b.undo()
    expect(S(b).turn).toBe(1)
  })
  it('선두 고르기와 이미 나와 있는 포켓몬을 누른 것은 기록하지 않음', () => {
    const b = basic()
    b.sendOutByHand('opp', 0, 1, 'switch')
    expect(b.canUndo.value).toBe(false)
    use(b, 'mine', 'swordsdance')
    b.sendOutByHand('opp', 0, 1, 'switch')
    expect(S(b).history).toHaveLength(1)
  })
})

describe('배틀 저장', () => {
  it('저장했다 되살리면 그대로 이어지고 되돌리기도 된다', () => {
    const b = basic()
    use(b, 'mine', 'swordsdance')
    const back = unpackBattle(packBattle(S(b)), 1)!
    expect(back).toEqual(JSON.parse(JSON.stringify(S(b))))
    b.state.value = back
    expect(b.staleReason.value).toBe('')
    b.undo()
    expect(S(b).turn).toBe(1)
  })
  it('되돌리기 기록은 최근 것만 저장', () => {
    const b = basic()
    for (let i = 0; i < SAVED_HISTORY + 3; i++) use(b, 'mine', 'protect')
    const back = unpackBattle(packBattle(S(b)), 1)!
    expect(back.history).toEqual(S(b).history.slice(-SAVED_HISTORY))
  })
  it('없음·깨짐·다른 형식이면 null', () => {
    const b = basic()
    const raw = packBattle(S(b))
    for (const x of [null, '', '{', 'null', '{"v":0}', raw.slice(0, -5)])
      expect(unpackBattle(x, 1)).toBeNull()
    expect(unpackBattle(raw, 2)).toBeNull() // 더블 자리에 싱글 저장분
  })
})

// 더블: 엘풍(장난꾸러기)·대도각참(느림) vs 한카리아스·어흥염
const doubles = (ability = 'prankster') => {
  const b = setup(
    [slot('whimsicott', { ability }), slot('kingambit'), slot('garchomp'), slot('incineroar')],
    [slot('garchomp'), slot('incineroar', { ability: 'blaze' })],
    'double',
  )
  b.sendOut('opp', 1, 1)
  const set = (side: BattleSide, n: number, move: string, x: Partial<ActionState> = {}) =>
    Object.assign(S(b).actions[side][n]!, { kind: 'move', move, target: 0, ...x })
  return { b, set }
}
const ids = (b: Battle) => b.turnOrder().map((e) => `${e.side}${e.slot}`)

describe('더블: 이번 턴 순풍', () => {
  const plan = (x: Partial<ActionState> = {}) => {
    const d = doubles()
    d.set('mine', 0, 'tailwind', x)
    d.set('mine', 1, 'ironhead', { target: 1 })
    d.set('opp', 0, 'dragonclaw', { target: 1 })
    d.set('opp', 1, 'flareblitz', { target: 1 })
    return d
  }
  it('쓴 뒤 남은 포켓몬은 바로 빨라진 스피드로, 빗나감이면 그대로', () => {
    const { b } = plan()
    expect(ids(b)).toEqual(['mine0', 'mine1', 'opp0', 'opp1'])
    S(b).actions.mine[0]!.missed = true
    expect(ids(b)).toEqual(['mine0', 'opp0', 'opp1', 'mine1'])
  })
  it('먼저 풀죽거나 쓰러지면 순풍이 불지 않음', () => {
    const { b, set } = plan()
    set('opp', 1, 'fakeout', { target: 0, amount: 10 })
    expect(ids(b)).toEqual(['opp1', 'mine0', 'opp0', 'mine1'])
    b.executeTurn()
    expect(S(b).sides.mine.screens.tailwind).toBeUndefined()
  })
  it('턴 적용도 같은 순서: 빨라진 쪽이 먼저 쓰러뜨리면 상대 공격은 나가지 않음', () => {
    const { b, set } = plan()
    set('mine', 1, 'ironhead', { target: 0, amount: 100 })
    set('opp', 0, 'dragonclaw', { target: 1, amount: 50 })
    const hp = mon(b, 'mine', 1).hp
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(0)
    expect(mon(b, 'mine', 1).hp).toBe(hp)
    expect(S(b).sides.mine.screens.tailwind).toMatchObject({ cur: 1, total: 4 })
  })
  it('본 선후공으로 상대 스피드를 좁힐 때 순풍이 분 스피드로 비교', () => {
    const { b } = plan()
    S(b).focus = { mine: 1, opp: 0 }
    const base = b.speedOf('mine', 1)
    S(b).observedOrder = 'mine'
    expect(b.pendingSpeedObservation()?.mySpeed).toBe(base * 2)
    // 우선도가 같아 순풍이 먼저였는지 모르면 좁히지 않음
    const c = (resetNuxtState(), doubles('infiltrator'))
    c.set('mine', 0, 'tailwind')
    c.set('mine', 1, 'ironhead')
    c.set('opp', 0, 'dragonclaw')
    S(c.b).focus = { mine: 1, opp: 0 }
    S(c.b).observedOrder = 'mine'
    expect(c.b.pendingSpeedObservation()).toBeNull()
  })
})

describe('탁쳐서떨구기', () => {
  const hit = (opp: TeamSlot, x: Partial<ActionState> = {}, confirm = opp.item) => {
    resetNuxtState()
    const b = setup([slot('incineroar')], [opp])
    if (confirm) b.confirmItem('opp', 0, confirm)
    use(b, 'mine', 'knockoff', { amount: 60, ...x })
    return mon(b, 'opp', 0)
  }
  it('확정한 상대 도구를 없앰 (열매는 먹기 전에)', () => {
    expect(hit(slot('dragonite', { item: 'leftovers' })).itemGone).toBe(true)
    expect(hit(slot('dragonite', { item: 'sitrusberry' }))).toMatchObject({
      itemGone: true,
      hp: 40,
    })
  })
  it('빗나감·대타·끈적끈적·메가스톤·미확정이면 그대로', () => {
    const left = slot('dragonite', { item: 'leftovers' })
    expect(hit(left, { missed: true }).itemGone).toBe(false)
    expect(hit(left, {}, '').itemGone).toBe(false)
    expect(hit(slot('gastrodon', { ability: 'stickyhold', item: 'leftovers' })).itemGone).toBe(
      false,
    )
    expect(hit(slot('garchomp', { item: 'garchompite' })).itemGone).toBe(false)
    resetNuxtState()
    const b = setup([slot('incineroar')], [left])
    b.confirmItem('opp', 0, 'leftovers')
    mon(b, 'opp', 0).volatiles.substitute = 25
    use(b, 'mine', 'knockoff', { amount: 25 })
    expect(mon(b, 'opp', 0).itemGone).toBe(false)
  })
  it('내 도구도 떨어짐', () => {
    const b = setup([slot('garchomp', { item: 'leftovers' })], [slot('incineroar')])
    use(b, 'opp', 'knockoff', { amount: 20 })
    expect(mon(b, 'mine', 0).itemGone).toBe(true)
  })
})

describe('빠진 입력 안내', () => {
  const list = (b: Battle) =>
    useBattleAnalysis(b).missingInputs.value.map((m) => `${m.side}${m.idx}:${m.what}`)
  const put = (
    b: Battle,
    side: BattleSide,
    n: number,
    move: string,
    x: Partial<ActionState> = {},
  ) => Object.assign(S(b).actions[side][n]!, { kind: 'move', move, target: 0, ...x })
  it('싱글: 비어 있으면 알리고, 0·빗나감·변화기·무효면 없음. 적용은 막지 않음', () => {
    const b = basic()
    expect(list(b)).toEqual([])
    put(b, 'mine', 0, 'dragonclaw')
    expect(list(b)).toEqual(['mine0:amount', 'opp0:move'])
    expect(b.validationError.value).toBe('')
    put(b, 'opp', 0, 'dragondance')
    put(b, 'mine', 0, 'dragonclaw', { amount: 0 })
    expect(list(b)).toEqual([])
    put(b, 'mine', 0, 'dragonclaw', { amount: null, missed: true })
    expect(list(b)).toEqual([])
    put(b, 'mine', 0, 'earthquake', { missed: false }) // 망나뇽(비행)에게 무효
    expect(list(b)).toEqual([])
  })
  it('더블: 광역기는 두 칸, 먼저 쓰러진 상대는 제외', () => {
    const { b } = doubles()
    put(b, 'mine', 0, 'protect')
    put(b, 'mine', 1, 'rockslide', { amount: 30 })
    put(b, 'opp', 0, 'dragonclaw', { amount: 10 })
    put(b, 'opp', 1, 'protect') // 방어로 막힌 칸은 묻지 않음
    expect(list(b)).toEqual([])
    put(b, 'opp', 1, 'swordsdance')
    expect(list(b)).toEqual(['mine1:amount'])
    S(b).actions.mine[1]!.amount2 = 40
    expect(list(b)).toEqual([])
    put(b, 'opp', 0, 'dragonclaw', { target: 1, amount: 999 })
    S(b).actions.mine[1]!.amount = null
    expect(list(b)).toEqual([])
  })
})

describe('연속기 맞은 횟수', () => {
  const stamina = slot('archaludon', { ability: 'stamina' })
  const vs = (opp: TeamSlot, move: string, x: Partial<ActionState>, mine = slot('garchomp')) => {
    resetNuxtState()
    const b = setup([mine], [opp])
    use(b, 'mine', move, { amount: 10, ...x })
    return b
  }
  it('지구력·까칠한피부·맞은 횟수는 타수만큼, 비우면 1번', () => {
    expect(mon(vs(stamina, 'rockblast', { hits: 4 }), 'opp', 0).boosts.def).toBe(4)
    expect(mon(vs(stamina, 'rockblast', {}), 'opp', 0).boosts.def).toBe(1)
    expect(mon(vs(stamina, 'dualwingbeat', {}), 'opp', 0).boosts.def).toBe(2)
    const b = vs(slot('garchomp', { ability: 'roughskin' }), 'tailslap', { hits: 3 })
    const max = b.maxHp('mine', 0)
    expect(mon(b, 'mine', 0).hp).toBe(max - Math.floor(max / 8) * 3)
    expect(mon(b, 'opp', 0).timesHit).toBe(3)
    expect(S(b).actions.mine[0]!.hits).toBeNull()
  })
  it('타수를 물어볼 기술만', () => {
    const b = basic()
    const ask = (move: string) => {
      Object.assign(S(b).actions.mine[0]!, { kind: 'move', move })
      return b.hitChoices('mine', 0)
    }
    expect(['rockblast', 'tripleaxel', 'dualwingbeat', 'earthquake', ''].map(ask)).toEqual([
      5, 3, 0, 0, 0,
    ])
  })
  it('나올 수 있는 데미지 합: 급소면 한 번 이상 급소인 모든 경우', () => {
    const b = basic()
    const atk = b.combatantOf('mine', 0, undefined, true)!
    const def = b.combatantOf('opp', 0)!
    const mv = useGameData().move('rockblast')!
    const chart = useGameData().data.value!.types.chart
    const one = (crit: boolean) => calcDamage(mv, atk, def, chart, {}, { crit }).rolls
    const [n, c] = [one(false), one(true)]
    const sums = (...xs: number[][]) =>
      [...new Set(xs[0]!.flatMap((x) => xs[1]!.map((y) => x + y)))].sort((x, y) => x - y)
    const got = (crit: boolean) => multiHitTotals(mv, atk, def, chart, {}, { crit }, 2)
    expect(got(false)).toEqual(sums(n, n))
    expect(got(true)).toEqual([...new Set([...sums(n, c), ...sums(c, c)])].sort((x, y) => x - y))
  })
  it('타수를 넣으면 배분 추정에 쓰고, 비우거나 지구력이면 쓰지 않는다', () => {
    const dragonite = slot('dragonite', { ability: 'innerfocus' })
    expect(mon(vs(dragonite, 'rockblast', {}), 'opp', 0).obs).toHaveLength(0)
    expect(mon(vs(stamina, 'rockblast', { hits: 3 }), 'opp', 0).obs).toHaveLength(0)
    // 실제 계산한 데미지의 합을 넣으면 그 배분이 남는다
    const b = setup([slot('garchomp')], [dragonite])
    const [weak] = b.combatantRange('opp', 0, undefined, false, undefined, 'def')
    const atk = b.combatantOf('mine', 0, undefined, true)!
    const mv = useGameData().move('rockblast')!
    const chart = useGameData().data.value!.types.chart
    const totals = multiHitTotals(mv, atk, weak!, chart, b.fieldFor('opp', 0), {}, 3)
    const amount = 100 - Math.floor(((weak!.stats.hp - totals[0]!) * 100) / weak!.stats.hp)
    use(b, 'mine', 'rockblast', { amount, hits: 3 })
    expect(mon(b, 'opp', 0).obs[0]).toMatchObject({ hits: 3 })
    const e = b.oppEstimate(0)!
    expect(e).toMatchObject({ dealt: 1, bulk: { feasible: true } })
    expect(e.bulk.def!.min).toBe(weak!.stats.def)
  })
})

describe('아이스스피너·아이언롤러', () => {
  it.each(['icespinner', 'steelroller'])('%s: 맞히면 필드가 사라짐, 빗나가면 그대로', (move) => {
    const b = basic()
    S(b).terrain = { key: 'grassy', cur: 0, total: 5, by: null }
    use(b, 'mine', move, { amount: 10, missed: true })
    expect(S(b).terrain.key).toBe('grassy')
    use(b, 'mine', move, { amount: 10 })
    expect(S(b).terrain.key).toBe('')
  })
})

describe('상태 회복 열매', () => {
  const vs = (item: string, move: string, foe = slot('garchomp')) => {
    resetNuxtState()
    const b = setup([slot('incineroar', { item })], [foe])
    use(b, 'opp', move)
    return mon(b, 'mine', 0)
  }
  it('걸리자마자 낫고 열매가 없어짐', () => {
    expect(vs('lumberry', 'thunderwave')).toMatchObject({ status: '', itemGone: true })
    expect(vs('cheriberry', 'thunderwave')).toMatchObject({ status: '', itemGone: true })
    expect(vs('chestoberry', 'thunderwave')).toMatchObject({ status: 'par', itemGone: false })
    const m = vs('lumberry', 'confuseray')
    expect(m.volatiles.confusion).toBeUndefined()
    expect(m.itemGone).toBe(true)
  })
  it('긴장감이면 못 먹고, 상대는 확정한 열매만', () => {
    const tense = slot('tyranitar', { ability: 'unnerve' })
    expect(vs('lumberry', 'thunderwave', tense)).toMatchObject({ status: 'par', itemGone: false })
    resetNuxtState()
    const b = setup([slot('garchomp')], [slot('incineroar', { item: 'lumberry' })])
    use(b, 'mine', 'thunderwave')
    expect(mon(b, 'opp', 0).status).toBe('par')
    b.confirmItem('opp', 0, 'lumberry')
    expect(mon(b, 'opp', 0)).toMatchObject({ status: '', itemGone: true })
  })
  it('잠자기도 바로 깸', () => {
    const b = setup([slot('incineroar', { item: 'lumberry' })], [slot('garchomp')])
    mon(b, 'mine', 0).hp = 10
    use(b, 'mine', 'rest')
    expect(mon(b, 'mine', 0)).toMatchObject({ status: '', hp: b.maxHp('mine', 0) })
  })
})

describe('변환자재', () => {
  const ninja = slot('greninja', { ability: 'protean' })
  const types = (b: Battle, side: BattleSide) => b.resolveAt(side, 0)!.species.types
  it('나올 때마다 한 번, 쓴 기술의 타입으로. 자속도 바뀐 타입만', () => {
    const b = setup([ninja, slot('garchomp')], [slot('dragonite')])
    use(b, 'mine', 'icebeam', { amount: 10, missed: true })
    expect(types(b, 'mine')).toEqual(['ice'])
    use(b, 'mine', 'uturn', { amount: 10 })
    expect(types(b, 'mine')).toEqual(['ice'])
    const power = (move: string) => {
      const c = b.combatantOf('mine', 0, undefined, true)!
      return powerIndex(useGameData().move(move)!, c)
    }
    const stab = power('icebeam')! / useGameData().move('icebeam')!.power
    const plain = power('surf')! / useGameData().move('surf')!.power
    expect(stab / plain).toBeCloseTo(1.5, 1)
    swap(b, 'mine', 1)
    swap(b, 'mine', 0)
    expect(types(b, 'mine')).toEqual(['water', 'dark'])
    use(b, 'mine', 'spikes')
    expect(types(b, 'mine')).toEqual(['ground'])
  })
  it('메가진화하면 메가 폼 타입에서 다시 한 번', () => {
    const b = setup([slot('greninja', { ability: 'protean', item: 'greninjite' })], [ninja])
    use(b, 'mine', 'spikes')
    expect(types(b, 'mine')).toEqual(['ground'])
    use(b, 'mine', 'icebeam', { amount: 10, useMega: true })
    expect(b.resolveAt('mine', 0)!.isMega).toBe(true)
    expect(types(b, 'mine')).toEqual(['ice'])
  })
  it('상대 특성이 아닌 걸로 확정하면 되돌림', () => {
    const b = setup([slot('garchomp')], [ninja])
    use(b, 'opp', 'icebeam', { amount: 10 })
    expect(types(b, 'opp')).toEqual(['ice'])
    b.confirmAbility(0, 'torrent')
    expect(types(b, 'opp')).toEqual(['water', 'dark'])
  })
})

describe('트릭·바꿔치기', () => {
  const scarf = slot('gholdengo', { item: 'choicescarf' })
  const start = (mine = scarf, opp = slot('dragonite'), item = 'leftovers') => {
    resetNuxtState()
    const b = setup([mine], [opp])
    if (item) b.confirmItem('opp', 0, item)
    return b
  }
  const held = (b: Battle, side: BattleSide) => b.combatantOf(side, 0)!.item
  it('서로 도구를 바꿈 (파티는 그대로), 한쪽이 없으면 잃음', () => {
    const b = start()
    const before = b.speedOf('opp', 0)
    use(b, 'mine', 'trick')
    expect([held(b, 'mine'), held(b, 'opp')]).toEqual(['leftovers', 'choicescarf'])
    expect(b.speedOf('opp', 0)).toBe(Math.floor(before * 1.5))
    expect(b.mineSlots.value[0]!.item).toBe('choicescarf')
    expect(b.staleReason.value).toBe('')
    use(b, 'opp', 'switcheroo')
    expect([held(b, 'mine'), held(b, 'opp')]).toEqual(['choicescarf', 'leftovers'])
    const c = start(slot('gholdengo'))
    use(c, 'mine', 'trick')
    expect([held(c, 'mine'), held(c, 'opp')]).toEqual(['leftovers', ''])
  })
  it('메가스톤·끈적끈적·대타면 실패, 미확정이면 그대로 두고 알려 줌', () => {
    const fails = (b: Battle) => {
      use(b, 'mine', 'trick')
      expect(held(b, 'mine')).toBe('choicescarf')
    }
    fails(start(scarf, slot('garchomp', { item: 'garchompite' }), ''))
    fails(start(scarf, slot('gastrodon', { ability: 'stickyhold' })))
    const sub = start()
    mon(sub, 'opp', 0).volatiles.substitute = 25
    fails(sub)
    const b = start(scarf, slot('dragonite'), '')
    Object.assign(S(b).actions.mine[0]!, { kind: 'move', move: 'trick', target: 0 })
    const items = () => useBattleAnalysis(b).missingInputs.value.filter((m) => m.what === 'item')
    expect(items()).toEqual([{ side: 'opp', idx: 0, what: 'item' }])
    b.confirmItem('opp', 0, 'leftovers')
    expect(items()).toEqual([])
    b.confirmItem('opp', 0, '')
    fails(b)
  })
  it('받은 열매는 바로 씀', () => {
    const b = start(scarf, slot('dragonite'), 'lumberry')
    mon(b, 'mine', 0).status = 'par'
    use(b, 'mine', 'trick')
    expect(mon(b, 'mine', 0)).toMatchObject({ status: '', itemGone: true })
  })
  it('바꾸기 전 관측은 원래 도구로 계산하고, 스피드 범위는 이어짐', () => {
    const b = start(scarf, slot('dragonite'), 'choiceband')
    S(b).observedOrder = 'mine'
    Object.assign(S(b).actions.mine[0]!, {
      kind: 'move',
      move: 'shadowball',
      target: 0,
      amount: 30,
    })
    use(b, 'opp', 'dragonclaw', { amount: 60 })
    const before = b.oppEstimate(0)!
    const spe = b.oppBoundsNow(0)!.spe
    use(b, 'mine', 'trick')
    const after = b.oppEstimate(0)!
    expect(after.atk).toEqual(before.atk)
    expect(after.bulk).toEqual(before.bulk)
    expect(after.items).toEqual(['choiceband'])
    expect(b.oppBoundsNow(0)!.spe).toEqual(spe)
    // 바꾼 뒤 공격은 받은 도구(스카프)로
    use(b, 'opp', 'dragonclaw', { amount: 40 })
    expect(mon(b, 'opp', 0).obs.at(-1)!.opp.item).toBe('choicescarf')
    expect(b.oppEstimate(0)!.atk!.feasible).toBe(true)
  })
})

describe('도구 빼앗기', () => {
  const held = (b: Battle, side: BattleSide) => b.combatantOf(side, 0)!.item
  const both = (b: Battle) => [held(b, 'mine'), held(b, 'opp')]
  const start = (mine: TeamSlot, opp: TeamSlot, item = '') => {
    resetNuxtState()
    const b = setup([mine, slot('incineroar')], [opp, slot('metagross')])
    if (item) b.confirmItem('opp', 0, item)
    return b
  }
  const need = (b: Battle) =>
    useBattleAnalysis(b).missingInputs.value.filter((m) => m.what === 'item').length
  const asks = (b: Battle, side: BattleSide) => b.theftsOf(side, 0, 0).map((x) => x.state)
  const put = (b: Battle, side: BattleSide, move: string) =>
    Object.assign(S(b).actions[side][0]!, { kind: 'move', move, target: 0, amount: 10 })

  it('도둑질: 빈손이면 가져옴. 이미 있거나 빗나가거나 메가스톤·점착·대타면 그대로', () => {
    const go = (mine: TeamSlot, opp: TeamSlot, item: string, x: Partial<ActionState> = {}) => {
      const b = start(mine, opp, item)
      use(b, 'mine', 'thief', { amount: 10, ...x })
      return both(b)
    }
    const chomp = slot('garchomp')
    const nite = slot('dragonite')
    expect(go(chomp, nite, 'leftovers')).toEqual(['leftovers', ''])
    expect(go(slot('garchomp', { item: 'lifeorb' }), nite, 'leftovers')[1]).toBe('leftovers')
    expect(go(chomp, nite, 'leftovers', { missed: true })).toEqual(['', 'leftovers'])
    expect(go(chomp, slot('garchomp', { item: 'garchompite' }), '')).toEqual(['', 'garchompite'])
    const sticky = slot('hydrapple', { ability: 'stickyhold' })
    expect(go(chomp, sticky, 'leftovers')).toEqual(['', 'leftovers'])
    expect(go(chomp, sticky, 'leftovers', { amount: 100 })).toEqual(['leftovers', ''])
    const b = start(chomp, nite, 'leftovers')
    mon(b, 'opp', 0).volatiles.substitute = 25
    use(b, 'mine', 'thief', { amount: 30 })
    expect(both(b)).toEqual(['', 'leftovers'])
  })
  it('상대 도구를 모르면 옮기지 않고 알려 줌', () => {
    const b = start(slot('garchomp'), slot('dragonite'))
    put(b, 'mine', 'thief')
    expect(need(b)).toBe(1)
    b.confirmItem('opp', 0, 'sitrusberry')
    expect(need(b)).toBe(0)
    b.confirmItem('opp', 0, '')
    use(b, 'mine', 'thief', { amount: 10 })
    expect(held(b, 'mine')).toBe('')
  })
  it('상대가 빼앗을 수 있으면 체크로 입력, 빈손인 걸 알면 자동', () => {
    const orb = slot('garchomp', { item: 'lifeorb' })
    const b = start(orb, slot('dragonite'))
    put(b, 'opp', 'thief')
    expect(asks(b, 'opp')).toEqual(['ask'])
    use(b, 'opp', 'thief', { amount: 10 })
    expect(held(b, 'mine')).toBe('lifeorb')
    use(b, 'opp', 'thief', { amount: 10, stolen: true })
    expect(both(b)).toEqual(['', 'lifeorb'])
    expect(S(b).actions.opp[0]!.stolen).toBe(false)
    const c = start(orb, slot('dragonite'))
    mon(c, 'opp', 0).itemGone = true
    use(c, 'opp', 'covet', { amount: 10 })
    expect(both(c)).toEqual(['', 'lifeorb'])
  })
  it('매지션: 공격기로 빼앗음 (유턴·내던지기 제외)', () => {
    const fox = slot('delphox', { ability: 'magician' })
    const go = (move: string, x: Partial<ActionState> = {}) => {
      const b = start(fox, slot('dragonite'), 'leftovers')
      use(b, 'mine', move, { amount: 10, ...x })
      return b.combatantOf('opp', 0)!.item
    }
    expect(go('psychic')).toBe('')
    expect(go('uturn', { selfSwitch: 1 })).toBe('leftovers')
    expect(go('willowisp', { amount: null })).toBe('leftovers')
  })
  it('나쁜손버릇: 접촉하면 빼앗기고 생명의구슬 반동도 없음', () => {
    const cat = slot('weavile', { ability: 'pickpocket' })
    const orb = slot('garchomp', { item: 'lifeorb' })
    const go = (move: string, x: Partial<ActionState> = {}) => {
      const b = start(orb, cat)
      mon(b, 'opp', 0).itemGone = true
      b.confirmAbility(0, 'pickpocket')
      use(b, 'mine', move, { amount: 10, ...x })
      return [held(b, 'mine'), mon(b, 'mine', 0).hp === b.maxHp('mine', 0)]
    }
    expect(go('dragonclaw')).toEqual(['', true])
    expect(go('earthquake')).toEqual(['lifeorb', false])
    expect(go('dragonclaw', { amount: 100 })).toEqual(['lifeorb', false])
    // 특성이 확정 전이면 묻는다
    const b = start(orb, slot('weavile', { ability: 'pressure' }))
    mon(b, 'opp', 0).itemGone = true
    put(b, 'mine', 'dragonclaw')
    expect(asks(b, 'mine')).toEqual(['ask'])
  })
  it('벌레먹기는 열매를 먹고, 내던지기는 도구를 잃으며 던진 효과를 줌', () => {
    const b = start(slot('garchomp'), slot('dragonite'), 'sitrusberry')
    mon(b, 'mine', 0).hp = 50
    use(b, 'mine', 'bugbite', { amount: 60 })
    expect(mon(b, 'mine', 0).hp).toBe(50 + Math.floor(b.maxHp('mine', 0) / 4))
    expect(mon(b, 'opp', 0)).toMatchObject({ hp: 40, itemGone: true })
    const orb = slot('garchomp', { item: 'flameorb' })
    const c = start(orb, slot('dragonite'))
    use(c, 'mine', 'fling', { amount: 10 })
    expect(mon(c, 'opp', 0).status).toBe('brn')
    expect(mon(c, 'mine', 0)).toMatchObject({ itemGone: true, status: '' })
    const d = start(orb, slot('dragonite'))
    use(d, 'mine', 'fling', { missed: true })
    expect(mon(d, 'mine', 0).itemGone).toBe(true)
    expect(mon(d, 'opp', 0).status).toBe('')
  })
})

describe('타입 변경 기술', () => {
  const types = (b: Battle, side: BattleSide) => b.resolveAt(side, 0)!.species.types
  const rest = (b: Battle, side: BattleSide) => (S(b).actions[side][0]!.move = '') // 고른 기술은 다음 턴에도 남음
  it('물붓기: 물 타입 하나로, 물러나면 원래대로. 대타면 실패, 매직미러면 되돌아옴', () => {
    const b = basic()
    use(b, 'mine', 'soak')
    expect(types(b, 'opp')).toEqual(['water'])
    rest(b, 'mine')
    swap(b, 'opp', 1)
    swap(b, 'opp', 0)
    expect(types(b, 'opp')).toEqual(['dragon', 'flying'])
    mon(b, 'opp', 0).volatiles.substitute = 25
    use(b, 'mine', 'soak')
    expect(types(b, 'opp')).toEqual(['dragon', 'flying'])
    resetNuxtState()
    const c = setup([slot('garchomp')], [slot('hatterene', { ability: 'magicbounce' })])
    use(c, 'mine', 'soak')
    expect([types(c, 'mine'), types(c, 'opp')]).toEqual([['water'], ['psychic', 'fairy']])
  })
  it('숲의저주·핼러윈은 하나 더하고 서로 바뀜, 미러타입은 따라 함', () => {
    const b = basic()
    use(b, 'mine', 'forestscurse')
    expect(types(b, 'opp')).toEqual(['dragon', 'flying', 'grass'])
    use(b, 'mine', 'trickortreat')
    expect(types(b, 'opp')).toEqual(['dragon', 'flying', 'ghost'])
    use(b, 'mine', 'reflecttype')
    expect(types(b, 'mine')).toEqual(['dragon', 'flying', 'ghost'])
  })
  it('불사르기·전광쌍격은 그 타입을 잃고 타입이 없으면 상성 1배', () => {
    const b = setup([slot('cinderace', { ability: 'blaze' })], [slot('garchomp')])
    use(b, 'mine', 'burnup', { amount: 10 })
    expect(types(b, 'mine')).toEqual([])
    expect(mon(b, 'opp', 0).obs).toHaveLength(1)
    expect(b.oppEstimate(0)!.dealt).toBe(1)
    const atk = b.combatantOf('opp', 0, undefined, true)!
    const def = b.combatantOf('mine', 0)!
    const chart = useGameData().data.value!.types.chart
    expect(calcDamage(useGameData().move('earthquake')!, atk, def, chart).effectiveness).toBe(1)
  })
  it('변색은 맞은 기술 타입, 변환자재는 물붓기 뒤에도 한 번 발동', () => {
    const b = setup([slot('garchomp')], [slot('kecleon', { ability: 'colorchange' })])
    use(b, 'mine', 'earthquake', { amount: 20 })
    expect(types(b, 'opp')).toEqual(['ground'])
    resetNuxtState()
    const c = setup([slot('garchomp')], [slot('greninja', { ability: 'protean' })])
    use(c, 'mine', 'soak')
    rest(c, 'mine')
    use(c, 'opp', 'icebeam', { amount: 10 })
    expect(types(c, 'opp')).toEqual(['ice'])
    rest(c, 'opp')
    use(c, 'mine', 'soak')
    rest(c, 'mine')
    use(c, 'opp', 'icebeam', { amount: 10 })
    expect(types(c, 'opp')).toEqual(['water'])
  })
  it('예전 저장분(변환자재 타입 하나)도 읽음', () => {
    const b = setup([slot('greninja', { ability: 'protean' })], [slot('garchomp')])
    mon(b, 'mine', 0).typeChange = 'ice'
    expect(b.resolveAt('mine', 0)).toMatchObject({ species: { types: ['ice'] }, typeChanged: true })
  })
})
