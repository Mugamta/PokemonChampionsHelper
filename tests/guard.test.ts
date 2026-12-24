// tests/guard.test.ts — 방어 기술에 막힘 (방어·킹실드·니들가드·토치카·와이드가드·패스트가드) 과 접촉 반응
// 기준: Showdown champions (onTryHit / checkMoveBypassesProtect)

import { gameData, resetNuxtState, slot } from './nuxt-env'
import { beforeEach, describe, expect, it } from 'vitest'
import { useBattle } from '../composables/useBattle'
import { useBattleAnalysis } from '../composables/useBattleAnalysis'
import { PICK_COUNT, useEntry, type BattleMode } from '../composables/useEntry'
import { useTeam } from '../composables/useTeam'
import type { ActionState, BattleSide } from '../utils/battleState'
import { guardResult } from '../utils/guard'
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
  if (mode === 'double') b.sendOut('opp', 1, 1)
  return b
}
type Battle = ReturnType<typeof useBattle>
const S = (b: Battle) => b.state.value!
const mon = (b: Battle, side: BattleSide, i = 0) => S(b).sides[side].mons[i]!
const plan = (b: Battle, side: BattleSide, move: string, x: Partial<ActionState> = {}, at = 0) =>
  Object.assign(S(b).actions[side][at]!, { kind: 'move', move, target: 0, ...x })

const chomp = slot('garchomp')
const aegis = slot('aegislash')
const spiky = slot('chesnaught')
const toxa = slot('toxapex')
// 내 user 의 move 가 상대의 방어 기술 guard 에 걸린 턴을 적용
const into = (
  guard: string,
  def: TeamSlot,
  move: string,
  user = chomp,
  x: Partial<ActionState> = {},
  guardX: Partial<ActionState> = {},
) => {
  const b = setup([user, slot('gyarados')], [def])
  plan(b, 'opp', guard, guardX)
  plan(b, 'mine', move, { amount: 40, ...x })
  b.executeTurn()
  return b
}

beforeEach(() => resetNuxtState())

describe('막히는 기술인지 (guardResult)', () => {
  const res = (guard: string, move: string, species = 'garchomp', ability = 'roughskin') =>
    guardResult(
      guard,
      gameData.moves[move]!,
      {
        species: gameData.pokemon[species]!,
        stats: gameData.pokemon[species]!.stats,
        ability,
        item: '',
      },
      {},
    )
  it('방어를 무시하는 기술은 막히지 않음', () => {
    expect(res('protect', 'earthquake')).toBe('block')
    expect(res('protect', 'thunderwave')).toBe('block')
    for (const m of ['feint', 'phantomforce', 'roar', 'stealthrock', 'swordsdance', 'perishsong'])
      expect(res('protect', m)).toBeNull()
  })
  it('킹실드는 변화기를 막지 않고, 버티기는 막는 기술이 아님', () => {
    expect(res('kingsshield', 'thunderwave')).toBeNull()
    expect(res('kingsshield', 'earthquake')).toBe('block')
    expect(res('endure', 'earthquake')).toBeNull()
  })
  it('와이드가드 = 광역기, 패스트가드 = 우선도가 붙은 기술', () => {
    expect(res('wideguard', 'earthquake')).toBe('block')
    expect(res('wideguard', 'dragonclaw')).toBeNull()
    expect(res('quickguard', 'suckerpunch')).toBe('block')
    expect(res('quickguard', 'dragonclaw')).toBeNull()
    expect(res('quickguard', 'taunt', 'sableye', 'prankster')).toBe('block')
  })
  it('관통드릴·보이지않는주먹의 접촉 기술은 뚫음', () => {
    expect(res('protect', 'drillrun', 'excadrillmega', 'piercingdrill')).toBe('pierce')
    expect(res('protect', 'earthquake', 'excadrillmega', 'piercingdrill')).toBe('block')
  })
})

describe('방어로 막힘 (턴 적용)', () => {
  it('데미지·효과 없음 (입력이 남아 있어도), 방어가 실패했으면 그대로 맞음', () => {
    const b = into('protect', chomp, 'dragonclaw')
    expect(mon(b, 'opp').hp).toBe(100)
    expect(mon(b, 'mine').lastFailed).toBe(false)
    const c = into('protect', chomp, 'dragonclaw', chomp, {}, { missed: true })
    expect(mon(c, 'opp').hp).toBe(60)
  })
  it('킹실드: 접촉하면 공격 −1 (오기면 결국 +1), 접촉이 아니면 없음', () => {
    expect(mon(into('kingsshield', aegis, 'dragonclaw'), 'mine').boosts.atk).toBe(-1)
    expect(mon(into('kingsshield', aegis, 'earthquake'), 'mine').boosts.atk).toBe(0)
    const king = slot('kingambit', { ability: 'defiant' })
    expect(mon(into('kingsshield', aegis, 'ironhead', king), 'mine').boosts.atk).toBe(1)
  })
  it('니들가드: 접촉하면 최대 HP 1/8 (매직가드는 없음)', () => {
    const b = into('spikyshield', spiky, 'dragonclaw')
    const max = b.maxHp('mine', 0)
    expect(mon(b, 'mine').hp).toBe(max - Math.floor(max / 8))
    const c = into('spikyshield', spiky, 'earthquake')
    expect(mon(c, 'mine').hp).toBe(max)
    const guard = into(
      'spikyshield',
      spiky,
      'gigaimpact',
      slot('clefable', { ability: 'magicguard' }),
    )
    expect(mon(guard, 'mine').hp).toBe(guard.maxHp('mine', 0))
  })
  it('토치카: 접촉하면 독 (강철은 안 걸림)', () => {
    expect(mon(into('banefulbunker', toxa, 'dragonclaw'), 'mine').status).toBe('psn')
    expect(mon(into('banefulbunker', toxa, 'earthquake'), 'mine').status).toBe('')
    expect(mon(into('banefulbunker', toxa, 'ironhead', slot('kingambit')), 'mine').status).toBe('')
  })
  it('상대가 내 방어 기술에 막혀도 같음', () => {
    const b = setup([aegis], [chomp])
    plan(b, 'mine', 'kingsshield')
    plan(b, 'opp', 'dragonclaw', { amount: 50 })
    b.executeTurn()
    expect(mon(b, 'mine').hp).toBe(b.maxHp('mine', 0))
    expect(mon(b, 'opp').boosts.atk).toBe(-1)
  })
  it('변화기: 방어는 막고 킹실드는 통과', () => {
    const wave = slot('raichu')
    expect(mon(into('protect', slot('gyarados'), 'thunderwave', wave), 'opp').status).toBe('')
    expect(mon(into('kingsshield', aegis, 'thunderwave', wave), 'opp').status).toBe('par')
    // 매직미러보다 방어가 먼저 (되돌아오지 않음)
    const bounce = slot('espeon', { ability: 'magicbounce' })
    expect(mon(into('protect', bounce, 'willowisp'), 'mine').status).toBe('')
  })
  it('막힌 유턴은 교체하지 않음, 무릎차기는 반동, 파괴광선은 다음 턴 움직임', () => {
    const uturn = into('protect', chomp, 'uturn', slot('scizor'), { selfSwitch: 1 })
    expect(S(uturn).sides.mine.active[0]).toBe(0)
    const kick = into('protect', chomp, 'highjumpkick', slot('lopunny'))
    const max = kick.maxHp('mine', 0)
    expect(mon(kick, 'mine').hp).toBe(max - Math.floor(max / 2))
    const beam = into('protect', chomp, 'hyperbeam')
    expect(mon(beam, 'mine').volatiles.mustrecharge).toBeUndefined()
  })
  it('흡수 특성·접촉 특성도 발동하지 않음', () => {
    const rod = into(
      'protect',
      slot('raichu', { ability: 'lightningrod' }),
      'thunderbolt',
      slot('raichu'),
    )
    expect(mon(rod, 'opp').boosts.spa).toBe(0)
    const skin = into('protect', chomp, 'dragonclaw')
    expect(mon(skin, 'mine').hp).toBe(skin.maxHp('mine', 0))
  })
})

describe('더블', () => {
  const pair = [chomp, slot('incineroar'), slot('gyarados'), slot('dragonite')]
  it('한 칸만 방어하면 다른 칸은 맞음', () => {
    const b = setup(pair, [slot('kingambit'), slot('gholdengo')], 'double')
    plan(b, 'opp', 'protect')
    plan(b, 'mine', 'rockslide', { amount: 30, amount2: 20 })
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(100)
    expect(mon(b, 'opp', 1).hp).toBe(80)
  })
  it('와이드가드: 광역기는 두 칸 다 막히고 접촉 반응 없음, 단일기는 맞음', () => {
    const go = (move: string) => {
      const b = setup(pair, [slot('kingambit'), aegis], 'double')
      plan(b, 'opp', 'wideguard', {}, 1)
      plan(b, 'mine', move, { amount: 30, amount2: 20 })
      b.executeTurn()
      return [mon(b, 'opp', 0).hp, mon(b, 'opp', 1).hp]
    }
    expect(go('rockslide')).toEqual([100, 100])
    expect(go('dragonclaw')).toEqual([70, 100])
  })
  it('지진: 방어한 아군은 맞지 않음', () => {
    const b = setup(pair, [slot('kingambit'), slot('gholdengo')], 'double')
    plan(b, 'mine', 'earthquake', { amount: 30, amount2: 20, allyAmount: 50 })
    plan(b, 'mine', 'protect', {}, 1)
    b.executeTurn()
    expect(mon(b, 'mine', 1).hp).toBe(b.maxHp('mine', 1))
    expect(mon(b, 'opp', 0).hp).toBe(70)
  })
})

describe('화면 안내·예상', () => {
  it('막힘 판정은 상대가 고른 방어 기술에서 자동, 실패로 체크하면 풀림', () => {
    const b = setup([chomp], [aegis])
    plan(b, 'mine', 'dragonclaw')
    expect(b.guardOf('mine', 0)).toBeNull()
    plan(b, 'opp', 'kingsshield')
    const g = b.guardOf('mine', 0)!
    expect(g).toMatchObject({ move: 'kingsshield', side: 'opp', slot: 0, pierce: false })
    expect(b.guardEffect('mine', 0, g)).toBe('boost:self:atk=-1')
    S(b).actions.opp[0]!.missed = true
    expect(b.guardOf('mine', 0)).toBeNull()
    expect(b.guardOf('mine', 0, 'opp', 0, b.turnOrder(), true)?.move).toBe('kingsshield')
  })
  it('막힌 기술은 데미지 미입력 안내·부가효과·교체 선택이 없고, 흐름에 막힘으로 나옴', () => {
    const b = setup([slot('scizor'), chomp], [toxa])
    const an = useBattleAnalysis(b)
    plan(b, 'mine', 'uturn')
    expect(b.canSelfSwitch('mine', 0)).toBe(true)
    plan(b, 'opp', 'banefulbunker')
    expect(b.canSelfSwitch('mine', 0)).toBe(false)
    expect(an.missingInputs.value.filter((m) => m.what === 'amount')).toEqual([])
    expect(an.forecast.value.map((l) => l.key)).toContain('battle.flow.guarded')
    plan(b, 'mine', 'poisonjab')
    expect(an.chanceLines.value).toEqual([])
    expect(b.possibleInflicts('mine', 0, 0)).toEqual([])
  })
  it('관통드릴(이번 턴 메가진화 포함): 막히지 않고 1/4 데미지로 예상', () => {
    const drill = slot('excadrill', { item: 'excadrite', ability: 'moldbreaker' })
    const b = setup([drill], [chomp])
    const an = useBattleAnalysis(b)
    plan(b, 'mine', 'ironhead', { useMega: true })
    const full = an.mineActionPreview.value!.max
    plan(b, 'opp', 'protect')
    expect(b.guardOf('mine', 0)).toMatchObject({ pierce: true, reaction: null })
    expect(b.guarded('mine', 0)).toBe(false)
    expect(an.mineActionPreview.value!.max / full).toBeCloseTo(0.25, 1)
    plan(b, 'mine', 'ironhead', { useMega: false })
    expect(b.guarded('mine', 0)).toBe(true)
  })
})
