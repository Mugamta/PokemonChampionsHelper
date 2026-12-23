// tests/battleState.test.ts — 턴 적용 때 상태가 게임과 어긋나던 것(설치기 제거·공간·맹독 등), 교체 되돌리기, 배틀 저장

import { resetNuxtState, slot } from './nuxt-env'
import { beforeEach, describe, expect, it } from 'vitest'
import { useBattle } from '../composables/useBattle'
import { useBattleAnalysis } from '../composables/useBattleAnalysis'
import { PICK_COUNT, useEntry, type BattleMode } from '../composables/useEntry'
import { useTeam } from '../composables/useTeam'
import { packBattle, SAVED_HISTORY, unpackBattle } from '../utils/battleSave'
import type { ActionState, BattleSide } from '../utils/battleState'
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
    put(b, 'opp', 1, 'protect')
    expect(list(b)).toEqual(['mine1:amount'])
    S(b).actions.mine[1]!.amount2 = 40
    expect(list(b)).toEqual([])
    put(b, 'opp', 0, 'dragonclaw', { target: 1, amount: 999 })
    S(b).actions.mine[1]!.amount = null
    expect(list(b)).toEqual([])
  })
})
