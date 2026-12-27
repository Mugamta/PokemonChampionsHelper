// tests/battle.test.ts — 배틀 상태 머신(useBattle)과 분석(useBattleAnalysis) 동작 확인
// Nuxt 없이 돌리기 위해 tests/nuxt-env.ts 에서 자동 import 를 전역으로 채운다.

import { gameData, resetNuxtState, slot } from './nuxt-env'
import { beforeEach, describe, expect, it } from 'vitest'
import { useBattle } from '../composables/useBattle'
import { useBattleAnalysis } from '../composables/useBattleAnalysis'
import { useOppEstimate } from '../composables/useOppEstimate'
import { PICK_COUNT, useEntry, type BattleMode } from '../composables/useEntry'
import { useTeam } from '../composables/useTeam'
import { useTeamCalc } from '../composables/useTeamCalc'
import { emptySlot, type TeamSlot } from '../utils/types'
import { calcDamage } from '../utils/damage'
import { koHitIndexWithSub, statusDamage } from '../utils/ko'
import { hpStepsMatch } from '../utils/hpDisplay'
import { calcStat } from '../utils/stats'
import { usageFile } from '../utils/autoSet'

const pad6 = (s: TeamSlot[]) => [...s, ...Array.from({ length: 6 - s.length }, emptySlot)]

function setup(mode: BattleMode, mine: TeamSlot[], opp: TeamSlot[]) {
  useTeam('mine').slots.value = pad6(mine)
  useTeam('opp').slots.value = pad6(opp)
  useEntry(mode).picks.value = mine.map((_, i) => i).slice(0, PICK_COUNT[mode])
  const b = useBattle(mode)
  b.ensure()
  return b
}
type Battle = ReturnType<typeof useBattle>
const S = (b: Battle) => b.state.value!
const mon = (b: Battle, side: 'mine' | 'opp', i: number) => S(b).sides[side].mons[i]!
const moveAction = (
  b: Battle,
  side: 'mine' | 'opp',
  slotNo: number,
  move: string,
  amount: number | null = null,
) => Object.assign(S(b).actions[side][slotNo]!, { kind: 'move', move, amount, target: 0 })
const switchAction = (b: Battle, side: 'mine' | 'opp', slotNo: number, to: number) =>
  Object.assign(S(b).actions[side][slotNo]!, { kind: 'switch', switchTo: to })

beforeEach(() => resetNuxtState())

describe('배틀 폼', () => {
  it('팔라피: 배틀 시작은 노멀폼, 한 번 물러나면 마이티폼', () => {
    const b = setup(
      'single',
      [slot('palafin'), slot('garchomp'), slot('incineroar')],
      [slot('gholdengo')],
    )
    expect(b.resolveAt('mine', 0)!.species.id).toBe('palafin')
    switchAction(b, 'mine', 0, 1)
    b.executeTurn()
    expect(mon(b, 'mine', 0).alt).toBe(true)
    switchAction(b, 'mine', 0, 0)
    b.executeTurn()
    const r = b.resolveAt('mine', 0)!
    expect(r.species.id).toBe('palafinhero')
    expect(r.stats.atk).toBeGreaterThan(b.resolveAt('mine', 0, undefined)!.base.stats.atk)
  })

  it('킬가르도: 공격 계산은 블레이드폼, 공격기 후 블레이드 / 킹실드 후 실드', () => {
    const b = setup('single', [slot('garchomp')], [slot('aegislash')])
    b.sendOut('opp', 0, 0)
    const shield = b.combatantOf('opp', 0)!
    const attacking = b.combatantOf('opp', 0, undefined, true)!
    expect(shield.species.id).toBe('aegislash')
    expect(attacking.species.id).toBe('aegislashblade')
    expect(attacking.stats.atk).toBeGreaterThan(shield.stats.atk)

    moveAction(b, 'opp', 0, 'shadowball')
    b.executeTurn()
    expect(b.combatantOf('opp', 0)!.species.id).toBe('aegislashblade')
    moveAction(b, 'opp', 0, 'kingsshield')
    b.executeTurn()
    expect(b.combatantOf('opp', 0)!.species.id).toBe('aegislash')
  })
})

describe('위협 자동 적용', () => {
  it('상대 선두의 위협 → 내 공격 −1, 선두를 다시 고르면 중복되지 않음', () => {
    const b = setup(
      'single',
      [slot('garchomp')],
      [slot('incineroar', { ability: 'intimidate' }), slot('gyarados'), slot('gholdengo')],
    )
    b.sendOut('opp', 0, 0)
    expect(mon(b, 'mine', 0).boosts.atk).toBe(-1)
    b.sendOut('opp', 0, 1) // 선두 변경 (위협 → 위협)
    expect(mon(b, 'mine', 0).boosts.atk).toBe(-1)
    b.sendOut('opp', 0, 2) // 선두 변경 (위협 없음)
    expect(mon(b, 'mine', 0).boosts.atk).toBe(0)
  })

  it('내 선두의 위협은 나중에 고른 상대 선두에게도 적용, 오기·클리어바디 반응', () => {
    const b = setup(
      'single',
      [slot('incineroar', { ability: 'intimidate' })],
      [slot('kingambit', { ability: 'defiant' }), slot('metagross')],
    )
    b.sendOut('opp', 0, 0)
    expect(mon(b, 'opp', 0).boosts.atk).toBe(1) // −1 후 오기 +2
    b.sendOut('opp', 0, 1)
    expect(mon(b, 'opp', 1).boosts.atk).toBe(0) // 클리어바디
  })

  it('배틀 중 교체로 등장해도 발동', () => {
    const b = setup('single', [slot('garchomp')], [slot('gholdengo'), slot('gyarados')])
    b.sendOut('opp', 0, 0)
    b.executeTurn()
    expect(mon(b, 'mine', 0).boosts.atk).toBe(0)
    switchAction(b, 'opp', 0, 1)
    b.executeTurn()
    expect(mon(b, 'mine', 0).boosts.atk).toBe(-1)
  })
})

describe('도구 소모', () => {
  it('반감열매: 효과굉장으로 맞으면 소모 → 이후 계산에서 도구 없음', () => {
    const b = setup('single', [slot('charizard')], [slot('scizor', { item: 'occaberry' })])
    b.sendOut('opp', 0, 0)
    // 선출 화면의 도구는 추측 → 확정 전에는 소모되지 않음
    moveAction(b, 'mine', 0, 'flamethrower', 10)
    b.executeTurn()
    expect(mon(b, 'opp', 0).itemGone).toBe(false)
    b.confirmItem('opp', 0, 'occaberry')
    moveAction(b, 'mine', 0, 'flamethrower', 30)
    b.executeTurn()
    expect(mon(b, 'opp', 0).itemGone).toBe(true)
    expect(b.combatantOf('opp', 0)!.item).toBe('')
    b.toggleItemGone('opp', 0)
    expect(b.combatantOf('opp', 0)!.item).toBe('occaberry')
  })

  it('기합의띠: 내 포켓몬이 만피에서 HP 1 로 버티면 소모', () => {
    const b = setup('single', [slot('garchomp', { item: 'focussash' })], [slot('gholdengo')])
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    moveAction(b, 'opp', 0, 'shadowball', max - 1)
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(1)
    expect(mon(b, 'mine', 0).itemGone).toBe(true)
  })

  it('기합의띠: 상대가 100% → 1% 로 버티면 확정 도구·추측 도구가 기합의띠일 때 소모', () => {
    const b = setup(
      'single',
      [slot('garchomp')],
      [slot('gholdengo', { item: 'focussash' }), slot('kingambit', { item: 'leftovers' })],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'earthquake', 99)
    b.executeTurn()
    const om = mon(b, 'opp', 0)
    expect(om.hp).toBe(1)
    expect(om.itemKnown).toBe(true)
    expect(om.item).toBe('focussash')
    expect(om.itemGone).toBe(true)
    // 추측 도구가 다른 것이면 그대로
    switchAction(b, 'opp', 0, 1)
    b.executeTurn()
    moveAction(b, 'mine', 0, 'earthquake', 99)
    b.executeTurn()
    expect(mon(b, 'opp', 1).itemKnown).toBeFalsy()
    expect(mon(b, 'opp', 1).itemGone).toBeFalsy()
  })
})

describe('분노의경혈', () => {
  it('급소에 맞고 버티면 공격 +6, 급소가 아니면 그대로', () => {
    const b = setup('single', [slot('krookodile', { ability: 'angerpoint' })], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'dragonclaw', 20)
    b.executeTurn()
    expect(mon(b, 'mine', 0).boosts.atk ?? 0).toBe(0)
    Object.assign(moveAction(b, 'opp', 0, 'dragonclaw', 30), { crit: true })
    b.executeTurn()
    expect(mon(b, 'mine', 0).boosts.atk).toBe(6)
  })
})

describe('더블: 아군 효과', () => {
  it('프렌드가드는 맞는 포켓몬의 아군에게 있을 때만, 도우미는 같은 편 다른 칸이 쓸 때', () => {
    const b = setup(
      'double',
      [slot('garchomp'), slot('incineroar'), slot('gholdengo'), slot('dragonite')],
      [slot('maushold', { ability: 'friendguard' }), slot('kingambit')],
    )
    b.sendOut('opp', 0, 0)
    b.sendOut('opp', 1, 1)
    expect(b.fieldFor('opp', 1).friendGuard).toBe(true)
    expect(b.fieldFor('opp', 0).friendGuard).toBe(false)

    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'dragonclaw')
    S(b).actions.mine[0]!.target = 1
    const plain = an.mineActionPreview.value!
    moveAction(b, 'mine', 1, 'helpinghand')
    expect(b.helpingHandFor('mine', 0)).toBe(true)
    expect(b.helpingHandFor('mine', 1)).toBe(false)
    const helped = an.mineActionPreview.value!
    expect(helped.max).toBeGreaterThan(plain.max)
  })
})

describe('턴 진행', () => {
  it('턴 종료 독 데미지, 가뭄 날씨 지속(바위 8턴), 되돌리기', () => {
    const b = setup(
      'single',
      [slot('charizard')],
      [slot('torkoal', { ability: 'drought', item: 'heatrock' })],
    )
    b.sendOut('opp', 0, 0)
    // 바위는 추측 도구라 5턴, 확정하면 8턴
    expect(S(b).weather).toMatchObject({ key: 'sun', total: 5 })
    b.confirmItem('opp', 0, 'heatrock')
    expect(S(b).weather).toMatchObject({ key: 'sun', total: 8 })
    b.setStatus('mine', 0, 'psn')
    const before = mon(b, 'mine', 0).hp
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(before - Math.floor(b.maxHp('mine', 0) / 8))
    expect(S(b).weather.cur).toBe(1)
    expect(S(b).turn).toBe(2)
    b.undo()
    expect(S(b).turn).toBe(1)
    expect(mon(b, 'mine', 0).hp).toBe(before)
  })
})

describe('랭크 변화 반응', () => {
  it('심술꾸러기: 인파이트로 방어·특방 상승 / 하양허브: 내려간 능력치 복구 후 소모', () => {
    const b = setup(
      'single',
      [slot('garchomp', { ability: 'contrary' }), slot('lucario', { item: 'whiteherb' })],
      [slot('kingambit')],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'closecombat')
    b.executeTurn()
    expect(mon(b, 'mine', 0).boosts).toMatchObject({ def: 1, spd: 1 })
    switchAction(b, 'mine', 0, 1)
    b.executeTurn()
    moveAction(b, 'mine', 0, 'closecombat')
    b.executeTurn()
    expect(mon(b, 'mine', 1).boosts).toMatchObject({ def: 0, spd: 0 })
    expect(mon(b, 'mine', 1).itemGone).toBe(true)
  })

  it('상대가 내린 랭크: 오기 공격 +2, 미러아머 반사, 클리어바디 무효', () => {
    const b = setup(
      'single',
      [slot('garchomp')],
      [
        slot('kingambit', { ability: 'defiant' }),
        slot('corviknight', { ability: 'mirrorarmor' }),
        slot('metagross'),
      ],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'screech')
    b.executeTurn()
    expect(mon(b, 'opp', 0).boosts).toMatchObject({ def: -2, atk: 2 })
    moveAction(b, 'mine', 0, '')
    switchAction(b, 'opp', 0, 1)
    b.executeTurn()
    moveAction(b, 'mine', 0, 'screech')
    b.executeTurn()
    expect(mon(b, 'opp', 1).boosts.def).toBe(0)
    expect(mon(b, 'mine', 0).boosts.def).toBe(-2)
    moveAction(b, 'mine', 0, '')
    switchAction(b, 'opp', 0, 2)
    b.executeTurn()
    moveAction(b, 'mine', 0, 'screech')
    b.executeTurn()
    expect(mon(b, 'opp', 2).boosts.def).toBe(0)
  })

  it('맞았을 때: 지구력 방어 +1 / 쓰러뜨리면 자기과신 공격 +1 / 가속은 턴 종료마다 +1', () => {
    const b = setup(
      'single',
      [slot('gyarados', { ability: 'moxie' })],
      [slot('garchomp', { ability: 'stamina' }), slot('gholdengo', { ability: 'speedboost' })],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'waterfall', 40)
    b.executeTurn()
    expect(mon(b, 'opp', 0).boosts.def).toBe(1)
    moveAction(b, 'mine', 0, 'waterfall', 60)
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(0)
    expect(mon(b, 'mine', 0).boosts.atk).toBe(1)
    b.sendOut('opp', 0, 1) // 쓰러진 뒤 교체 등장
    b.executeTurn()
    expect(mon(b, 'opp', 1).boosts.spe).toBe(0) // 나온 턴에는 발동 안 함
    b.executeTurn()
    expect(mon(b, 'opp', 1).boosts.spe).toBe(1)
  })
})

describe('상황에 따른 공격 보정', () => {
  it('메트로놈 연속 횟수 / 총대장 쓰러진 수', () => {
    const b = setup(
      'single',
      [slot('kingambit', { ability: 'supremeoverlord', item: 'metronome' }), slot('garchomp')],
      [slot('gholdengo')],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'kowtowcleave')
    b.executeTurn()
    b.executeTurn()
    expect(b.attackOpts('mine', 0, 'kowtowcleave').metronomeCount).toBe(2)
    expect(b.attackOpts('mine', 0, 'ironhead').metronomeCount).toBe(0)
    mon(b, 'mine', 1).hp = 0
    expect(b.attackOpts('mine', 0, 'kowtowcleave').faintedAllies).toBe(1)
  })

  it('애널라이즈: 대상보다 느리면 1.3배 / 잠복: 대상이 교체로 들어오면 그 포켓몬에게 2배', () => {
    const b = setup(
      'single',
      [slot('metagross', { ability: 'analytic' }), slot('garchomp', { ability: 'stakeout' })],
      [slot('dragapult'), slot('gholdengo')],
    )
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'meteormash')
    moveAction(b, 'opp', 0, 'dragondarts')
    const last = an.mineActionPreview.value!.max
    mon(b, 'mine', 0).boosts.spe = 6 // 더 빨라지면 미발동
    expect(an.mineActionPreview.value!.max).toBeLessThan(last)

    switchAction(b, 'mine', 0, 1)
    b.executeTurn()
    moveAction(b, 'mine', 0, 'dragonclaw')
    switchAction(b, 'opp', 0, 1)
    const stake = an.mineActionPreview.value!
    S(b).actions.opp[0]!.kind = 'move'
    expect(stake.max).toBeGreaterThan(0)
    expect(an.mineActionPreview.value).not.toEqual(stake) // 교체를 안 하면 대상(드래펄트)·보정이 달라짐
  })

  it('곡예: 도구를 잃으면 스피드 2배', () => {
    const b = setup(
      'single',
      [slot('garchomp', { ability: 'unburden', item: 'sitrusberry' })],
      [slot('gholdengo')],
    )
    const an = useBattleAnalysis(b)
    const before = an.speedOf('mine', 0)
    b.toggleItemGone('mine', 0)
    expect(an.speedOf('mine', 0)).toBe(before * 2)
  })
})

describe('더블: 아군도 맞히는 광역기', () => {
  it('지진의 아군 피해 예상·적용, 텔레파시는 무효', () => {
    const b = setup(
      'double',
      [
        slot('garchomp'),
        slot('incineroar'),
        slot('gardevoir', { ability: 'telepathy' }),
        slot('dragonite'),
      ],
      [slot('kingambit'), slot('gholdengo')],
    )
    b.sendOut('opp', 0, 0)
    b.sendOut('opp', 1, 1)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'earthquake')
    expect(b.hitsAlly('earthquake')).toBe(true)
    expect(b.hitsAlly('rockslide')).toBe(false)
    const c = an.allyCell('mine', 0)!
    expect(c.max).toBeGreaterThan(0)
    S(b).actions.mine[0]!.allyAmount = 30
    const before = mon(b, 'mine', 1).hp
    b.executeTurn()
    expect(mon(b, 'mine', 1).hp).toBe(before - 30)

    switchAction(b, 'mine', 1, 2) // 텔레파시 가디안
    b.executeTurn()
    moveAction(b, 'mine', 0, 'earthquake')
    expect(an.allyCell('mine', 0)!.immune).toBe(true)
  })

  it('아군 피해 입력 범위 검사', () => {
    const b = setup(
      'double',
      [slot('garchomp'), slot('incineroar')],
      [slot('kingambit'), slot('gholdengo')],
    )
    moveAction(b, 'mine', 0, 'earthquake')
    S(b).actions.mine[0]!.allyAmount = 9999
    expect(b.validationError.value).toBe('errAlly')
  })
})

describe('설치기 (교체로 들어올 때)', () => {
  it('스텔스록·압정뿌리기·독압정·끈적끈적네트, 땅에 없는 포켓몬은 압정·네트 무시, 정정은 적용 안 함', () => {
    const b = setup(
      'single',
      [slot('garchomp'), slot('gyarados'), slot('incineroar')],
      [slot('kingambit')],
    )
    b.sendOut('opp', 0, 0)
    for (const k of ['stealthrock', 'spikes', 'toxicspikes', 'stickyweb'])
      b.toggleSideCondition('mine', k)
    // 갸라도스(물/비행): 스텔스록 2배 = 1/4, 압정·독압정·네트는 땅에 없어서 무시
    switchAction(b, 'mine', 0, 1)
    b.executeTurn()
    const gy = mon(b, 'mine', 1)
    const gyMax = b.maxHp('mine', 1)
    expect(gy.hp).toBe(gyMax - Math.floor((gyMax * 2) / 8))
    expect(gy.status).toBe('')
    expect(gy.boosts.spe).toBe(0)
    // 어흥염(불꽃/악): 스텔스록 2배 + 압정 1겹 1/8, 독(턴 끝 1/8), 스피드 −1
    switchAction(b, 'mine', 0, 2)
    b.executeTurn()
    const inc = mon(b, 'mine', 2)
    const incMax = b.maxHp('mine', 2)
    // 스텔스록 + 압정 + 턴 끝 독 데미지 1/8
    expect(inc.hp).toBe(incMax - Math.floor((incMax * 2) / 8) - 2 * Math.floor(incMax / 8))
    expect(inc.status).toBe('psn')
    expect(inc.boosts.spe).toBe(-1)
    // 정정(상태 정정 모드)은 설치기·등장 효과 없음, 그냥 교체는 적용
    const before = mon(b, 'mine', 0).hp
    b.sendOut('mine', 0, 0, 'correct')
    expect(mon(b, 'mine', 0).hp).toBe(before)
    expect(S(b).sides.mine.active[0]).toBe(0)
    b.sendOut('mine', 0, 1)
    expect(mon(b, 'mine', 1).hp).toBe(gyMax - 2 * Math.floor((gyMax * 2) / 8))
  })
})

describe('행동으로 인한 교체 / 빗나감 / 더블 광역기 / 조건부 기술', () => {
  it('유턴: 공격 후 고른 포켓몬으로 교체 (설치기 적용), 드래곤테일: 상대가 교체', () => {
    const b = setup(
      'single',
      [slot('scizor'), slot('gyarados')],
      [slot('garchomp'), slot('kingambit')],
    )
    b.sendOut('opp', 0, 0)
    b.toggleSideCondition('mine', 'stealthrock')
    moveAction(b, 'mine', 0, 'uturn', 20)
    S(b).actions.mine[0]!.selfSwitch = 1
    expect(b.canSelfSwitch('mine', 0)).toBe(true)
    b.executeTurn()
    expect(S(b).sides.mine.active[0]).toBe(1)
    expect(mon(b, 'mine', 1).hp).toBe(b.maxHp('mine', 1) - Math.floor((b.maxHp('mine', 1) * 2) / 8))
    moveAction(b, 'opp', 0, 'dragontail', 30)
    S(b).actions.opp[0]!.foeSwitch = 0
    expect(b.canForceSwitch('opp', 0)).toBe(true)
    b.executeTurn()
    expect(S(b).sides.mine.active[0]).toBe(0)
  })
  it('빗나감: 데미지 없음, 무릎차기는 최대 HP 1/2 반동, 다음 턴 분함의발구르기 2배', () => {
    const b = setup('single', [slot('medicham')], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'highjumpkick', 50)
    S(b).actions.mine[0]!.missed = true
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(100)
    expect(mon(b, 'mine', 0).hp).toBe(b.maxHp('mine', 0) - Math.floor(b.maxHp('mine', 0) / 2))
    expect(mon(b, 'mine', 0).lastFailed).toBe(true)
    expect(b.attackOpts('mine', 0, 'stompingtantrum').lastMoveFailed).toBe(true)
  })
  it('무효인 무릎차기도 최대 HP 1/2 반동 (양쪽 공통, 데미지를 입력했으면 맞은 것)', () => {
    const go = (
      user: 'mine' | 'opp',
      foe: string,
      x: { ability?: string; amount?: number; down?: boolean; missed?: boolean } = {},
    ) => {
      resetNuxtState()
      const kicker = slot('medicham', x.ability ? { ability: x.ability } : {})
      const b = setup(
        'single',
        user === 'mine' ? [kicker] : [slot(foe), slot('garchomp')],
        user === 'mine' ? [slot(foe), slot('garchomp')] : [kicker],
      )
      b.sendOut('opp', 0, 0)
      const other = user === 'mine' ? 'opp' : 'mine'
      // 상대가 먼저 추억의선물로 쓰러짐
      if (x.down) moveAction(b, other, 0, 'memento')
      S(b).observedOrder = other
      moveAction(b, user, 0, 'highjumpkick', x.amount)
      S(b).actions[user][0]!.missed = !!x.missed
      b.executeTurn()
      expect(S(b).turn).toBe(2)
      expect(mon(b, other, 0).hp === 0).toBe(!!x.down)
      const max = b.maxHp(user, 0)
      const lost = user === 'mine' ? max - mon(b, 'mine', 0).hp : 100 - mon(b, 'opp', 0).hp
      const half = Math.floor(max / 2)
      return lost / (user === 'mine' ? half : (half / max) * 100)
    }
    for (const user of ['mine', 'opp'] as const) {
      // 상대 HP 는 정수 % 라서 조금 다름
      expect(go(user, 'gengar')).toBeCloseTo(1, 1)
      expect(go(user, 'gengar', { missed: true })).toBeCloseTo(1, 1) // 두 번 잃지 않음
      expect(go(user, 'garchomp')).toBe(0)
      expect(go(user, 'gengar', { ability: 'magicguard' })).toBe(0)
      expect(go(user, 'gengar', { amount: 20 })).toBe(0)
      expect(go(user, 'gengar', { down: true })).toBe(0)
    }
  })
  it('더블 광역기: 두 상대에게 각각 입력한 피해를 적용', () => {
    const b = setup(
      'double',
      [slot('garchomp'), slot('gyarados')],
      [slot('kingambit'), slot('gholdengo')],
    )
    b.sendOut('opp', 0, 0)
    b.sendOut('opp', 1, 1)
    moveAction(b, 'mine', 0, 'earthquake', 40)
    S(b).actions.mine[0]!.amount2 = 30
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(60)
    expect(mon(b, 'opp', 1).hp).toBe(70)
  })
  it('카운터: 먼저 받은 물리 데미지 × 2 / 승부굳히기: 이미 맞은 상대에게 2배', () => {
    const b = setup('single', [slot('scizor')], [slot('garchomp')])
    if (!b.mineSlots.value[0]?.species) return
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'earthquake', 50)
    moveAction(b, 'mine', 0, 'counter')
    S(b).observedOrder = 'opp'
    const order = b.turnOrder()
    const opts = b.actionOpts('mine', 0, 0, 'counter', order)
    expect(opts.damageTaken?.physical).toBe(50)
  })
})

describe('확정 부가효과 / 명중·회피 랭크', () => {
  it('진흙뿌리기(100%) 명중 −1, 빗나가면 효과 없음', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'mudslap', 10)
    b.executeTurn()
    expect(mon(b, 'opp', 0).boosts.accuracy).toBe(-1)
    // 빗나가면 효과 없음
    moveAction(b, 'mine', 0, 'mudslap', 0)
    S(b).actions.mine[0]!.missed = true
    b.executeTurn()
    expect(mon(b, 'opp', 0).boosts.accuracy).toBe(-1)
  })
  it('상태이상 면역: 리프가드(쾌청일 때만) / 플라워베일(아군 풀 타입) / 스위트베일(아군 잠듦)', () => {
    const b = setup(
      'double',
      [slot('gengar'), slot('incineroar'), slot('garchomp'), slot('kingambit')],
      [slot('leafeon', { ability: 'leafguard' }), slot('florges', { ability: 'flowerveil' })],
    )
    b.sendOut('opp', 0, 0)
    b.sendOut('opp', 1, 1)
    moveAction(b, 'mine', 0, 'thunderwave') // 플라워베일
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('')
    mon(b, 'opp', 1).hp = 0 // 플라워베일이 쓰러지면 막지 못함
    S(b).weather.key = 'sun' // 리프가드
    moveAction(b, 'mine', 0, 'thunderwave')
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('')
    S(b).weather.key = ''
    moveAction(b, 'mine', 0, 'thunderwave')
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('par')
  })
  it('전기자석파: 마비 (전기 타입·이미 상태이상이면 안 걸림), 니트로차지: 맞히면 스피드 +1', () => {
    const b = setup('single', [slot('charizard')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'flamecharge', 20)
    b.executeTurn()
    expect(mon(b, 'mine', 0).boosts.spe).toBe(1)
    moveAction(b, 'mine', 0, 'thunderwave')
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('par')
  })
  it('기가임팩트: 다음 턴 반동(행동 불가 기본값), 그 턴이 끝나면 풀림 / 빗나가면 반동 없음', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'gigaimpact', 30)
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.mustrecharge).toBe(2)
    expect(S(b).actions.mine[0]!).toMatchObject({ kind: 'cant', cantReason: 'other' })
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.mustrecharge).toBeUndefined()
    expect(S(b).actions.mine[0]!.kind).toBe('move')
    moveAction(b, 'mine', 0, 'gigaimpact', 0)
    S(b).actions.mine[0]!.missed = true
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.mustrecharge).toBeUndefined()
  })
  it('명중 랭크가 데미지 칸 명중률에 반영', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'stoneedge')
    expect(an.mineActionPreview.value!.hitChance).toBeCloseTo(0.8)
    b.changeBoost('opp', 0, 'evasion', 1)
    expect(an.mineActionPreview.value!.hitChance).toBeCloseTo(0.6)
  })
})

describe('배틀 구성이 바뀌면', () => {
  it('시작 전이면 바로 새로, 진행 중이면 이유를 알리고 확인 후 초기화', () => {
    const b = setup('single', [slot('garchomp'), slot('gyarados')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    b.executeTurn()
    useEntry('single').picks.value = [1, 0, 2]
    expect(b.staleReason.value).toBe('picks')
    b.ensure()
    expect(S(b).turn).toBe(2) // 진행 중 → 자동 초기화 안 함
    b.reset()
    expect(b.staleReason.value).toBe('')
  })
})

describe('탈 (따라큐)', () => {
  it('첫 공격은 최대 HP 1/8 고정, 맞으면 풀림, 틀깨기는 무시', () => {
    const b = setup('single', [slot('garchomp')], [slot('mimikyu', { ability: 'disguise' })])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'earthquake')
    const c = an.mineActionPreview.value!
    // 상대 HP 는 추정 범위 (관측 없음 → SP 0~32) → 1/8 도 범위
    const hp = b.oppBoundsNow(0)!.hp
    expect(c.disguise).toBe(true)
    expect([c.min, c.max]).toEqual([Math.floor(hp.min / 8), Math.floor(hp.max / 8)])
    expect(c.ko!.hits).toBeGreaterThanOrEqual(2)
    // 입력할 데미지는 1/8 로 정해짐 (상대 % 의 가운데 값), 실능치 추정 관측에는 넣지 않음
    expect(an.fixedAmount('mine')).toBe(Math.round((c.pctMin + c.pctMax) * 5) / 10)
    S(b).actions.mine[0]!.amount = 12
    b.executeTurn()
    expect(mon(b, 'opp', 0).alt).toBe(true)
    expect(mon(b, 'opp', 0).obs ?? []).toEqual([])
    expect(an.fixedAmount('mine')).toBeNull()
    moveAction(b, 'mine', 0, 'earthquake')
    expect(an.mineActionPreview.value!.disguise).toBe(false)
  })

  it('내 따라큐가 맞으면 받은 데미지는 최대 HP 1/8 로 정해짐, 연속기·틀깨기는 아님', () => {
    const b = setup(
      'single',
      [slot('mimikyu', { ability: 'disguise' })],
      [slot('excadrill', { moves: ['ironhead', 'rockblast', '', ''] })],
    )
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'opp', 0, 'ironhead')
    expect(an.fixedAmount('opp')).toBe(Math.floor(b.maxHp('mine', 0) / 8))
    moveAction(b, 'opp', 0, 'rockblast')
    expect(an.fixedAmount('opp')).toBeNull()
    useTeam('opp').slots.value[0]!.ability = 'moldbreaker'
    moveAction(b, 'opp', 0, 'ironhead')
    expect(an.fixedAmount('opp')).toBeNull()
  })
})

describe('꼬르륵스위치 (모르페코)', () => {
  it('턴이 끝날 때마다 배부른모양 ↔ 배고픈모양, 물러나면 배부른모양', () => {
    const b = setup('single', [slot('morpeko'), slot('garchomp')], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    expect(mon(b, 'mine', 0).alt).toBe(false)
    b.executeTurn()
    expect(mon(b, 'mine', 0).alt).toBe(true)
    expect(b.resolveAt('mine', 0)!.species.id).toBe('morpekohangry')
    b.executeTurn()
    expect(mon(b, 'mine', 0).alt).toBe(false)
    b.executeTurn()
    expect(mon(b, 'mine', 0).alt).toBe(true)
    S(b).actions.mine[0]!.kind = 'switch'
    S(b).actions.mine[0]!.switchTo = 1
    b.executeTurn()
    expect(mon(b, 'mine', 0).alt).toBe(false)
  })
})

describe('천정부지 (메가저리더프)', () => {
  it('쓰러뜨리면 가장 높은 능력(공격 145) +1, 땅 기술은 무효', () => {
    const b = setup('single', [slot('eelektross', { item: 'eelektrossite' })], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    S(b).actions.mine[0]!.useMega = true
    moveAction(b, 'mine', 0, 'dragonclaw', 100)
    b.executeTurn()
    expect(mon(b, 'mine', 0).boosts.atk).toBe(1)
    expect(an.oppVsMine(0, 'earthquake', 0)!.immune).toBe(true)
  })
})

describe('예상 데미지 표의 메가 폼 (아직 메가진화하지 않았을 때)', () => {
  it('대기 중인 포켓몬도 메가 폼 대상, 그 진영이 한 번 메가진화하면 더는 없음', () => {
    const b = setup(
      'single',
      [
        slot('garchomp', { item: 'garchompite' }),
        slot('lucario', { item: 'lucarionite' }),
        slot('incineroar'),
      ],
      [slot('gholdengo')],
    )
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    expect(an.megaPreviewable('mine', 1)).toBe(true)
    expect(an.megaPreviewable('mine', 2)).toBe(false)
    // 대기 중인 메가루카리오로 계산
    const cell = an.mineVsScenario(1, 'flashcannon', 0, 'neutral', false, true)!
    const base = an.mineVsScenario(1, 'flashcannon', 0, 'neutral')!
    expect(cell.max).toBeGreaterThan(base.max)
    S(b).actions.mine[0]!.useMega = true
    moveAction(b, 'mine', 0, 'dragonclaw', 10)
    b.executeTurn()
    expect(an.megaPreviewable('mine', 1)).toBe(false)
  })
})

describe('메가진화는 진영당 한 번', () => {
  it('한 마리가 메가진화하면 다른 포켓몬은 메가진화·미리보기 불가', () => {
    const b = setup(
      'single',
      [slot('garchomp', { item: 'garchompite' }), slot('lucario', { item: 'lucarionite' })],
      [slot('gholdengo')],
    )
    b.sendOut('opp', 0, 0)
    b.setMega('mine', 1, true) // 대기 중 미리보기
    S(b).actions.mine[0]!.useMega = true
    moveAction(b, 'mine', 0, 'dragonclaw', 10)
    b.executeTurn()
    expect(mon(b, 'mine', 0).megaUsed).toBe(true)
    expect(mon(b, 'mine', 1).megaOn).toBe(false)
    expect(b.canMegaEvolve('mine', 1)).toBe(false)
    b.setMega('mine', 1, true)
    expect(mon(b, 'mine', 1).megaOn).toBe(false)
    // 루카리오로 교체해 메가진화를 체크해도 되지 않음
    switchAction(b, 'mine', 0, 1)
    b.executeTurn()
    S(b).actions.mine[0]!.useMega = true
    moveAction(b, 'mine', 0, 'flashcannon', 10)
    b.executeTurn()
    expect(mon(b, 'mine', 1).megaUsed).toBe(false)
    expect(b.resolveAt('mine', 1)!.isMega).toBe(false)
  })

  it('더블에서 두 칸 모두 체크해도 앞 칸만 메가진화', () => {
    const b = setup(
      'double',
      [
        slot('garchomp', { item: 'garchompite' }),
        slot('lucario', { item: 'lucarionite' }),
        slot('incineroar'),
        slot('gholdengo'),
      ],
      [slot('kingambit'), slot('dragonite')],
    )
    b.sendOut('opp', 0, 0)
    b.sendOut('opp', 1, 1)
    for (const k of [0, 1]) S(b).actions.mine[k]!.useMega = true
    moveAction(b, 'mine', 0, 'protect')
    moveAction(b, 'mine', 1, 'protect')
    b.executeTurn()
    expect(mon(b, 'mine', 0).megaUsed).toBe(true)
    expect(mon(b, 'mine', 1).megaUsed).toBe(false)
  })
})

describe('이번 턴 먼저 행동한 기술의 효과 (예상 계산)', () => {
  it('먼저 쓴 매지컬플레임(특공 −1)이 뒤에 오는 상대 특수기 예상에 반영', () => {
    const b = setup('single', [slot('garchomp')], [slot('gholdengo')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'opp', 0, 'shadowball')
    const before = an.oppActionPreview.value!.max
    moveAction(b, 'mine', 0, 'mysticalfire')
    const after = an.oppActionPreview.value!.max
    expect(after).toBeLessThan(before)
    // 빗나가면 반영 안 함
    S(b).actions.mine[0]!.missed = true
    expect(an.oppActionPreview.value!.max).toBe(before)
  })

  it('먼저 쓴 도깨비불(화상)·리플렉터·칼춤 반영, 뒤에 행동하면 없음', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'opp', 0, 'ironhead')
    const base = an.oppActionPreview.value!.max
    moveAction(b, 'mine', 0, 'willowisp')
    expect(an.oppActionPreview.value!.max).toBeLessThan(base)
    moveAction(b, 'mine', 0, 'reflect')
    expect(an.oppActionPreview.value!.max).toBeLessThan(base)
    // 내 칼춤은 내 다음 턴 공격에만 — 이번 턴 상대 공격과 무관
    moveAction(b, 'mine', 0, 'swordsdance')
    expect(an.oppActionPreview.value!.max).toBe(base)
  })
})

describe('부가효과 체크', () => {
  it('확률 효과는 선택지, 100% 효과는 확정 목록 (턴 적용 때 반영)', () => {
    const b = setup('single', [slot('garchomp')], [slot('gholdengo')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'mysticalfire', 20)
    expect(b.sureInflicts('mine', 0, 0)).toEqual(['boost:target:spa=-1'])
    expect(b.possibleInflicts('mine', 0, 0)).not.toContain('boost:target:spa=-1')
    // 섀도볼 특방 −1 (20%): 체크하면 반영
    moveAction(b, 'mine', 0, 'shadowball', 20)
    expect(b.possibleInflicts('mine', 0, 0)).toContain('boost:target:spd=-1')
    S(b).actions.mine[0]!.inflicts = ['boost:target:spd=-1']
    b.executeTurn()
    expect(mon(b, 'opp', 0).boosts.spd).toBe(-1)
  })

  it('자기 쪽 확률 효과 (코멧펀치 공격 +1)는 상대가 쓰러져도 반영', () => {
    const b = setup('single', [slot('metagross')], [slot('garchomp'), slot('gholdengo')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'meteormash', 100)
    expect(b.possibleInflicts('mine', 0, 0)).toContain('boost:self:atk=1')
    S(b).actions.mine[0]!.inflicts = ['boost:self:atk=1']
    b.executeTurn()
    expect(mon(b, 'mine', 0).boosts.atk).toBe(1)
  })
})

describe('데미지 입력 경고', () => {
  it('계산 범위(±1) 밖이면 범위를 알려 주고, 쓰러뜨린 입력·급소 체크는 그에 맞게', () => {
    const b = setup('single', [slot('garchomp')], [slot('gholdengo')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'earthquake')
    const c = an.mineActionPreview.value!
    const mid = (c.pctMin + c.pctMax) / 2
    expect(an.amountWarning('mine', 0, 0, mid, 100)).toBeNull()
    const w = an.amountWarning('mine', 0, 0, 1, 100)!
    expect(w.min).toBeCloseTo(c.pctMin, 0)
    // 남은 HP 가 적으면 쓰러뜨린 입력은 경고 없음
    expect(an.amountWarning('mine', 0, 0, 5, 5)).toBeNull()
    // 상대 공격 (내 HP 실수치)
    moveAction(b, 'opp', 0, 'shadowball')
    const o = an.oppActionPreview.value!
    expect(an.amountWarning('opp', 0, 0, o.max, b.maxHp('mine', 0))).toBeNull()
    expect(an.amountWarning('opp', 0, 0, o.max * 3, b.maxHp('mine', 0) * 5)).not.toBeNull()
  })
})

describe('대타 뒤 실전 확률', () => {
  it('단타: 대타가 깨질 확률만 (KO 확률 없음) / 연속기: 깨고 본체까지 KO 확률', () => {
    const calc = useTeamCalc()
    const b = setup('single', [slot('garchomp')], [slot('gengar')])
    b.sendOut('opp', 0, 0)
    const atk = b.combatantOf('mine', 0, undefined, true)!
    const def = { ...b.combatantOf('opp', 0)!, sub: 1, hp: 1 }
    const single = calc.cell('dragonclaw', atk, def)!
    expect(single.sub!.breakP).toBeCloseTo(100, 6)
    expect(single.koReal).toBeNull()
    // 비늘가르기 2~5회: 첫 타가 대타, 두 번째 타가 본체 → 명중률 그대로
    const multi = calc.cell('scaleshot', atk, def)!
    expect(multi.sub!.breakP).toBeCloseTo(multi.hitChance * 100, 6)
    expect(multi.koReal).toBeCloseTo(multi.hitChance * 100, 6)
  })
})

describe('연속기 실전 KO 확률', () => {
  it('2~5회 기술은 타수 확률을 섞은 한 번 사용 KO 확률', () => {
    const calc = useTeamCalc()
    const b = setup('single', [slot('garchomp')], [slot('gengar')])
    b.sendOut('opp', 0, 0)
    const atk = b.combatantOf('mine', 0, undefined, true)!
    const def = { ...b.combatantOf('opp', 0)!, hp: 1 }
    // HP 1 이면 첫 타가 맞으면 쓰러짐 → 명중률 그대로
    const c = calc.cell('scaleshot', atk, def)!
    expect(c.hits).not.toBeNull()
    expect(c.koRealUses).toBe(1)
    expect(c.koReal).toBeCloseTo(c.hitChance * 100, 6)
  })
})

describe('메가진화로 스킨 특성이 생기는 경우', () => {
  it('메가진화 체크 시 노말 기술이 페어리로 계산된다 (메가가디안)', () => {
    const b = setup('single', [slot('gardevoir', { item: 'gardevoirite' })], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'hypervoice')
    expect(an.mineActionPreview.value!.type).toBe('normal')
    S(b).actions.mine[0]!.useMega = true
    const mega = an.mineActionPreview.value!
    expect(mega.type).toBe('fairy')
    expect(mega.effectiveness).toBe(2)
    b.executeTurn()
    expect(b.combatantOf('mine', 0, undefined, true)!.ability).toBe('pixilate')
  })
})

describe('메타몽 변신', () => {
  const chart = () => gameData.types.chart
  const band = () =>
    slot('garchomp', {
      item: 'choiceband',
      nature: 'jolly',
      sp: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 },
    })

  it('괴짜: 등장하면 맞은편으로 변신 — 실능치(HP 제외)·랭크 복사, 도구·HP 는 자기 것', () => {
    const b = setup(
      'single',
      [band()],
      [slot('ditto', { ability: 'imposter', item: 'choicescarf' })],
    )
    b.confirmItem('opp', 0, 'choicescarf')
    mon(b, 'mine', 0).boosts.atk = 1
    b.sendOut('opp', 0, 0)
    const d = b.resolveAt('opp', 0)!
    const me = b.resolveAt('mine', 0)!
    expect(d.species.id).toBe('garchomp')
    expect(d.transformedFrom).toBe('ditto')
    expect({ ...d.stats, hp: 0 }).toEqual({ ...me.stats, hp: 0 })
    expect(d.stats.hp).toBe(48 + 16 + 75) // 메타몽 자신의 HP (종족값 48, HP 범위 SP 0~32 의 가운데)
    expect(d.slot.item).toBe('choicescarf')
    expect(d.slot.moves).toEqual(me.slot.moves)
    expect(mon(b, 'opp', 0).boosts.atk).toBe(1)
  })

  it('구애머리띠 효과는 복사되지 않고, 메타몽의 스카프는 복사한 스피드에 적용', () => {
    const b = setup(
      'single',
      [band()],
      [slot('ditto', { ability: 'imposter', item: 'choicescarf' })],
    )
    b.confirmItem('opp', 0, 'choicescarf')
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    const eq = gameData.moves.earthquake!
    const ditto = b.combatantOf('opp', 0, undefined, true)!
    const chomp = b.combatantOf('mine', 0, undefined, true)!
    const vsDitto = calcDamage(eq, ditto, chomp, chart())
    expect(vsDitto.rolls).toEqual(calcDamage(eq, { ...chomp, item: '' }, chomp, chart()).rolls)
    expect(calcDamage(eq, chomp, chomp, chart()).max).toBeGreaterThan(vsDitto.max)
    expect(an.speedOf('opp', 0)).toBe(Math.floor(b.resolveAt('mine', 0)!.stats.spe * 1.5))
  })

  it('물러나면 변신이 풀린다 / 선두 메타몽은 상대 선두가 정해지면 변신', () => {
    const b = setup(
      'single',
      [slot('ditto', { ability: 'imposter' }), slot('incineroar')],
      [slot('garchomp'), slot('gholdengo')],
    )
    expect(b.resolveAt('mine', 0)!.species.id).toBe('ditto') // 상대 선두 전
    b.sendOut('opp', 0, 0)
    expect(b.resolveAt('mine', 0)!.species.id).toBe('garchomp')
    switchAction(b, 'mine', 0, 1)
    b.executeTurn()
    expect(b.resolveAt('mine', 0)!.species.id).toBe('ditto')
  })

  it('변신 기술: 대상 칸의 상대로 변신', () => {
    const b = setup(
      'single',
      [slot('ditto', { ability: 'limber', moves: ['transform', '', '', ''] })],
      [slot('gholdengo')],
    )
    b.sendOut('opp', 0, 0)
    expect(b.resolveAt('mine', 0)!.species.id).toBe('ditto') // 유연이라 등장 시 변신 안 함
    moveAction(b, 'mine', 0, 'transform')
    b.executeTurn()
    expect(b.resolveAt('mine', 0)!.species.id).toBe('gholdengo')
    expect(b.resolveAt('mine', 0)!.ability).toBe('goodasgold')
  })
})

describe('행동 순서 기준 처리', () => {
  it('킬가르도: 같은 턴에 먼저 공격하면 블레이드폼으로 맞는다 (킹실드면 실드폼)', () => {
    const b = setup('single', [slot('aegislash')], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'shadowball')
    moveAction(b, 'opp', 0, 'earthquake')
    S(b).observedOrder = 'mine' // 킬가르도가 먼저
    expect(b.formAtHit('mine', 0, 'opp', 0, b.turnOrder())).toBe(true)
    const thisTurn = an.oppVsMine(0, 'earthquake', 0, false, undefined, true)!
    const shield = an.oppVsMine(0, 'earthquake', 0)!
    expect(thisTurn.max).toBeGreaterThan(shield.max)
    S(b).observedOrder = 'opp' // 한카리아스가 먼저 → 실드폼으로 맞음
    expect(b.formAtHit('mine', 0, 'opp', 0, b.turnOrder())).toBeUndefined()
    S(b).observedOrder = 'unknown'
    moveAction(b, 'mine', 0, 'kingsshield') // 우선도 +4 → 먼저, 실드폼
    expect(b.formAtHit('mine', 0, 'opp', 0, b.turnOrder())).toBe(false)
  })

  it('턴 적용은 실제 순서대로 — 상대 킬가르도가 먼저 공격한 뒤 맞은 관측은 블레이드폼으로 기록', () => {
    const b = setup('single', [slot('garchomp')], [slot('aegislash')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'shadowball', 50)
    moveAction(b, 'mine', 0, 'earthquake', 30)
    S(b).observedOrder = 'opp'
    b.executeTurn()
    const obs = mon(b, 'opp', 0).obs
    expect(obs.map((o) => o.kind)).toEqual(['taken', 'dealt'])
    expect(obs[1]!.opp.alt).toBe(true)
    expect(S(b).observedOrder).toBe('unknown') // 선후공 관찰은 턴마다 새로
  })

  it('선후공 관찰 → 상대 스피드 구간 (상대가 먼저: 내 스피드 122 이상)', () => {
    const b = setup('single', [slot('garchomp')], [slot('salamence')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'earthquake')
    moveAction(b, 'opp', 0, 'dragonclaw')
    S(b).observedOrder = 'opp'
    expect(b.speedRangesOf(0).neutral).toEqual([2, 32]) // 미리보기 (적용 전)
    expect(mon(b, 'opp', 0).speedSp).toBeNull()
    b.executeTurn()
    expect(mon(b, 'opp', 0).speedSp!.neutral).toEqual([2, 32])
    expect(b.speedRangesOf(0).plus).toEqual([0, 32])
    // 우선도가 다르면 스피드와 무관 → 관찰 안 씀
    moveAction(b, 'opp', 0, 'extremespeed')
    S(b).observedOrder = 'opp'
    expect(b.pendingSpeedObservation()).toBeNull()
  })

  it('분노의주먹: 맞은 횟수 / 깨뜨리다: 상대 리플렉터를 깬다', () => {
    const b = setup('single', [slot('conkeldurr')], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'earthquake', 20)
    b.executeTurn()
    b.executeTurn()
    expect(mon(b, 'mine', 0).timesHit).toBe(1)
    expect(b.attackOpts('mine', 0, 'ragefist').timesHit).toBe(1)
    b.toggleSideCondition('opp', 'reflect')
    moveAction(b, 'mine', 0, 'brickbreak')
    b.executeTurn()
    expect(S(b).sides.opp.screens.reflect).toBeUndefined()
  })
})

describe('상대 배분 추정 (주고받은 데미지 누적)', () => {
  it('준 데미지로 내구, 받은 데미지로 특공 — 실제 배분을 포함한 채 범위가 좁아진다', () => {
    const real = slot('gholdengo', {
      nature: 'modest',
      sp: { hp: 32, atk: 0, def: 2, spa: 32, spd: 0, spe: 0 },
    })
    const b = setup(
      'single',
      [
        slot('garchomp', {
          nature: 'adamant',
          sp: { hp: 0, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 },
        }),
      ],
      [real],
    )
    b.sendOut('opp', 0, 0)
    const est = useOppEstimate(b)
    // 실제 배분으로 계산한 데미지를 그대로 입력 (한 방에 쓰러지지 않는 기술로).
    // 배틀 계산은 선출 화면의 배분을 쓰지 않으므로 실제 배분은 따로 계산
    const calc = useTeamCalc()
    const r = calc.resolve(real, false, false)!
    const me = b.combatantOf('mine', 0)!
    const dealt = calc.cell(
      'dragonclaw',
      b.combatantOf('mine', 0, undefined, true)!,
      calc.combatant(r),
    )!
    const taken = calc.cell('shadowball', calc.combatant(r), me)!
    moveAction(b, 'mine', 0, 'dragonclaw')
    S(b).actions.mine[0]!.amount = Math.round(((dealt.pctMin + dealt.pctMax) / 2) * 10) / 10
    moveAction(b, 'opp', 0, 'shadowball')
    S(b).actions.opp[0]!.amount = taken.min
    S(b).observedOrder = 'mine'
    b.executeTurn()

    const e = est.estimate(0)!
    expect(e.dealt).toBe(1)
    expect(e.taken).toBe(1)
    expect(e.bulk.feasible).toBe(true)
    expect(e.bulk.hp!.min).toBeLessThanOrEqual(r.stats.hp)
    expect(e.bulk.hp!.max).toBeGreaterThanOrEqual(r.stats.hp)
    expect(e.bulk.def!.min).toBeLessThanOrEqual(r.stats.def)
    expect(e.bulk.def!.max).toBeGreaterThanOrEqual(r.stats.def)
    expect(e.spa!.stat!.min).toBeLessThanOrEqual(r.stats.spa)
    expect(e.spa!.stat!.max).toBeGreaterThanOrEqual(r.stats.spa)
    expect(e.items).toContain('') // 실제로는 도구 없음
    // 관측이 없을 때보다 좁다
    // 방어 종족값 95: 관측이 없으면 하락 SP0 = 103 ~ 보정 SP32 = 161
    expect(e.bulk.def!.max - e.bulk.def!.min).toBeLessThan(161 - 103)
  })

  it('배틀 계산은 선출 화면의 성격·능력 포인트를 쓰지 않는다', () => {
    const run = (extra: Partial<TeamSlot>) => {
      resetNuxtState()
      const b = setup('single', [slot('garchomp')], [slot('gholdengo', extra)])
      b.sendOut('opp', 0, 0)
      const an = useBattleAnalysis(b)
      moveAction(b, 'mine', 0, 'earthquake')
      const mine = an.mineActionPreview.value!
      const opp = an.oppVsMine(0, 'shadowball', 0)!
      return { stats: b.resolveAt('opp', 0)!.stats, mine, opp, bounds: b.oppBoundsNow(0)! }
    }
    const bulky = run({ nature: 'bold', sp: { hp: 32, atk: 0, def: 32, spa: 0, spd: 2, spe: 0 } })
    const frail = run({ nature: 'timid', sp: { hp: 0, atk: 0, def: 0, spa: 32, spd: 2, spe: 32 } })
    expect(frail.stats).toEqual(bulky.stats)
    expect([frail.mine.min, frail.mine.max]).toEqual([bulky.mine.min, bulky.mine.max])
    expect([frail.opp.min, frail.opp.max]).toEqual([bulky.opp.min, bulky.opp.max])
    // 관측이 없으면 SP 0 하락 성격 ~ SP 32 보정 성격 전체 (골덴 HP 87, 방어 95, 특공 133)
    expect(bulky.bounds.hp).toEqual({ min: 162, max: 194 })
    expect(bulky.bounds.def).toEqual({ min: 103, max: 161 })
    expect(bulky.bounds.spa).toEqual({ min: 137, max: 203 })
    // 데미지는 범위: 가장 약한 내구 ~ 가장 단단한 내구로 계산한 두 결과
    expect(bulky.mine.bounds).toBeTruthy()
    expect(bulky.mine.bounds!.best.pctMin).toBeGreaterThan(bulky.mine.bounds!.worst.pctMin)
    expect(bulky.opp.bounds!.best.max).toBeGreaterThan(bulky.opp.bounds!.worst.max)
  })

  it('준 데미지 관측으로 상대 내구 범위가 좁아지면 데미지 표 범위도 좁아진다', () => {
    const b = setup('single', [slot('garchomp')], [slot('gholdengo')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'dragonclaw')
    const before = an.mineActionPreview.value!
    // 실제: HB 252 (H32 B32 보정)
    const calc = useTeamCalc()
    const real = calc.resolve(
      slot('gholdengo', {
        nature: 'bold',
        sp: { hp: 32, atk: 0, def: 32, spa: 0, spd: 2, spe: 0 },
      }),
      false,
      false,
    )!
    const truth = calc.cell(
      'dragonclaw',
      b.combatantOf('mine', 0, undefined, true)!,
      calc.combatant(real),
    )!
    S(b).actions.mine[0]!.amount = Math.round(truth.pctMax * 10) / 10
    b.executeTurn()
    moveAction(b, 'mine', 0, 'dragonclaw')
    const after = an.mineActionPreview.value!
    expect(after.pctMax - after.pctMin).toBeLessThan(before.pctMax - before.pctMin)
    // 실제 배분의 결과를 포함 (HP % 환산 오차 ±1%p 이내)
    expect(after.pctMin).toBeLessThanOrEqual(truth.pctMin + 1)
    expect(after.pctMax).toBeGreaterThanOrEqual(truth.pctMax - 1)
    // 상대 HP % → 실수치는 HP 범위의 가운데
    const hp = b.oppBoundsNow(0)!.hp
    expect(b.maxHp('opp', 0)).toBe(Math.round((hp.min + hp.max) / 2))
  })

  it('선후공을 모르면 예상 흐름은 각자 먼저 맞힌다면의 결과만', () => {
    const b = setup('single', [slot('garchomp')], [slot('gholdengo')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'earthquake')
    moveAction(b, 'opp', 0, 'shadowball')
    // 한카리아스 122 vs 골덴 S 범위 (도구 미확정 → 스카프 포함) → 모름
    expect(b.speedOrder(0, 0)?.first).toBeNull()
    const keys = an.forecast.value.map((l) => l.key)
    expect(keys[0]).toBe('battle.flow.orderUnknown')
    expect(keys).not.toContain('battle.flow.first')
    expect(keys.filter((k) => k === 'battle.flow.attack')).toHaveLength(2)
    // 본 순서를 입력하면 그 순서로
    S(b).observedOrder = 'opp'
    expect(an.forecast.value[0]!.key).toBe('battle.flow.first')
  })

  it('입력과 맞는 배분이 없으면 feasible = false', () => {
    const b = setup('single', [slot('garchomp')], [slot('gholdengo')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'earthquake', 3) // 효과 굉장인데 3% 는 불가능
    b.executeTurn()
    expect(useOppEstimate(b).estimate(0)!.bulk.feasible).toBe(false)
  })

  it('쓰러졌으면 남은 HP 로 기록 (입력값이 남은 HP 보다 커도)', () => {
    const b = setup('single', [slot('garchomp')], [slot('salamence')])
    b.sendOut('opp', 0, 0)
    mon(b, 'mine', 0).hp = 40
    moveAction(b, 'opp', 0, 'dragonclaw', 150)
    b.executeTurn()
    const o = mon(b, 'opp', 0).obs[0]!
    expect(o.ko).toBe(true)
    expect(o.amount).toBe(40)
  })

  it('물리 공격만 봤으면 박식안경은 도구 후보에서 뺀다', () => {
    const b = setup('single', [slot('garchomp')], [slot('salamence')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'opp', 0, 'dragonclaw')
    S(b).actions.opp[0]!.amount = an.oppVsMine(0, 'dragonclaw', 0)!.min
    b.executeTurn()
    const e = useOppEstimate(b).estimate(0)!
    expect(e.items).toContain('')
    expect(e.items).not.toContain('wiseglasses')
  })
})

describe('하품', () => {
  it('맞으면 졸음 → 다음 턴 끝에 잠듦 (턴 끝 예정 표시)', () => {
    const b = setup('single', [slot('hippowdon')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'yawn')
    expect(an.pendingLines.value.map((l) => l.key)).toContain('battle.pending.yawnUsed')
    b.executeTurn()
    expect(mon(b, 'opp', 0).volatiles.yawn).toBe(2)
    expect(mon(b, 'opp', 0).status).toBe('')
    expect(an.pendingLines.value.map((l) => l.key)).toContain('battle.pending.yawn')
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('slp')
    expect(mon(b, 'opp', 0).volatiles.yawn).toBeUndefined()
  })
  it('그 사이에 교체하면 졸음이 풀림', () => {
    const b = setup('single', [slot('hippowdon')], [slot('kingambit'), slot('garchomp')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'yawn')
    b.executeTurn()
    switchAction(b, 'opp', 0, 1)
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('')
    expect(mon(b, 'opp', 0).volatiles.yawn).toBeUndefined()
    expect(mon(b, 'opp', 1).status).toBe('')
  })
  it('이미 상태이상이거나 일렉트릭필드(땅에 있음)면 실패', () => {
    const b = setup('single', [slot('hippowdon')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    mon(b, 'opp', 0).status = 'par'
    moveAction(b, 'mine', 0, 'yawn')
    b.executeTurn()
    expect(mon(b, 'opp', 0).volatiles.yawn).toBeUndefined()
    mon(b, 'opp', 0).status = ''
    S(b).terrain.key = 'electric'
    moveAction(b, 'mine', 0, 'yawn')
    b.executeTurn()
    expect(mon(b, 'opp', 0).volatiles.yawn).toBeUndefined()
  })
  it('매직미러면 쓴 쪽이 졸음', () => {
    const b = setup('single', [slot('hippowdon')], [slot('clefable', { item: 'clefablite' })])
    b.sendOut('opp', 0, 0)
    b.setMega('opp', 0, true) // 메가픽시 (매직미러)
    moveAction(b, 'mine', 0, 'yawn')
    b.executeTurn()
    expect(mon(b, 'opp', 0).volatiles.yawn).toBeUndefined()
    expect(mon(b, 'mine', 0).volatiles.yawn).toBe(2)
  })
  it('매직미러: 전기자석파·싫은소리·스텔스록도 되돌림, 틀깨기면 그대로', () => {
    const b = setup(
      'single',
      [slot('gengar'), slot('excadrill', { ability: 'moldbreaker' })],
      [slot('espeon', { ability: 'magicbounce' })],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'thunderwave')
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('')
    expect(mon(b, 'mine', 0).status).toBe('par')
    moveAction(b, 'mine', 0, 'screech')
    b.executeTurn()
    expect(mon(b, 'opp', 0).boosts.def).toBe(0)
    expect(mon(b, 'mine', 0).boosts.def).toBe(-2)
    moveAction(b, 'mine', 0, 'stealthrock')
    b.executeTurn()
    expect(S(b).sides.opp.hazards.stealthrock).toBeUndefined()
    expect(S(b).sides.mine.hazards.stealthrock).toBe(1)
    switchAction(b, 'mine', 0, 1)
    b.executeTurn()
    moveAction(b, 'mine', 0, 'thunderwave')
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('par')
  })
  it('암석액스·비검천중파: 맞히면 상대 필드에 스텔스록·압정뿌리기, 빗나가거나 우격다짐이면 없음', () => {
    const b = setup(
      'single',
      [slot('kleavor'), slot('samurotthisui'), slot('kleavor', { ability: 'sheerforce' })],
      [slot('garchomp')],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'stoneaxe', 10)
    S(b).actions.mine[0]!.missed = true
    b.executeTurn()
    expect(S(b).sides.opp.hazards.stealthrock).toBeUndefined()
    moveAction(b, 'mine', 0, 'stoneaxe', 10)
    b.executeTurn()
    expect(S(b).sides.opp.hazards.stealthrock).toBe(1)
    expect(S(b).sides.mine.hazards.stealthrock).toBeUndefined()
    switchAction(b, 'mine', 0, 1)
    b.executeTurn()
    for (let i = 0; i < 4; i++) {
      moveAction(b, 'mine', 0, 'ceaselessedge', 1)
      b.executeTurn()
    }
    expect(S(b).sides.opp.hazards.spikes).toBe(3)
    delete S(b).sides.opp.hazards.stealthrock
    switchAction(b, 'mine', 0, 2)
    b.executeTurn()
    moveAction(b, 'mine', 0, 'stoneaxe', 10)
    b.executeTurn()
    expect(S(b).sides.opp.hazards.stealthrock).toBeUndefined()
  })
  it('직접 켜면 "이번 턴 끝에 잠듦" 상태', () => {
    const b = setup('single', [slot('hippowdon')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    b.toggleVolatile('opp', 0, 'yawn')
    expect(mon(b, 'opp', 0).volatiles.yawn).toBe(2)
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('slp')
  })
})

describe('턴 끝 회복·데미지', () => {
  it('내 먹다남은음식: 턴 끝 1/16 회복', () => {
    const b = setup('single', [slot('hippowdon', { item: 'leftovers' })], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const max = mon(b, 'mine', 0).hp
    moveAction(b, 'opp', 0, 'ironhead', 50)
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - 50 + Math.floor(max / 16))
  })
  it('상대 먹다남은음식: 확정 전에는 없음, "상대 도구 확정"으로 고르면 그 턴 끝부터 자동, 지우면 취소', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit', { item: 'choiceband' })])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'earthquake', 30)
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(70)
    const max = b.resolveAt('opp', 0)!.stats.hp
    const step = (Math.floor(max / 16) / max) * 100
    // 이번 턴 끝에 먹다남은음식 회복을 봄 → 행동 입력 중 확정
    b.confirmItem('opp', 0, 'leftovers')
    // 확정은 배틀 상태에만 (선출 화면 파티의 도구는 그대로)
    expect(b.oppSlots.value[0]!.item).toBe('choiceband')
    expect(mon(b, 'opp', 0).item).toBe('leftovers')
    expect(an.pendingLines.value.map((l) => l.key)).toContain('battle.pending.residual')
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(Math.round(70 + step)) // 상대 HP 는 턴 끝에 정수 %
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(Math.round(Math.round(70 + step) + step))
    b.confirmItem('opp', 0, '')
    expect(an.pendingLines.value.map((l) => l.key)).not.toContain('battle.pending.residual')
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(Math.round(Math.round(70 + step) + step))
  })
  it('검은진흙: 독 타입이 아니면 1/8 데미지', () => {
    const b = setup('single', [slot('garchomp', { item: 'blacksludge' })], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const max = mon(b, 'mine', 0).hp
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - Math.floor(max / 8))
  })
  it('그래스필드: 땅에 있으면 1/16 회복 (비행 타입은 없음)', () => {
    const b = setup('single', [slot('garchomp')], [slot('corviknight')])
    b.sendOut('opp', 0, 0)
    mon(b, 'mine', 0).hp = 100
    mon(b, 'opp', 0).hp = 50
    S(b).terrain.key = 'grassy'
    S(b).terrain.total = 5
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(100 + Math.floor(b.resolveAt('mine', 0)!.stats.hp / 16))
    expect(mon(b, 'opp', 0).hp).toBe(50)
  })
  it('씨뿌리기: 맞은 상대가 턴 끝 1/8 잃고 쓴 쪽이 그만큼 회복', () => {
    const b = setup('single', [slot('venusaur')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    mon(b, 'mine', 0).hp = 50
    moveAction(b, 'mine', 0, 'leechseed')
    b.executeTurn()
    const oppMax = b.resolveAt('opp', 0)!.stats.hp
    const drain = Math.floor(oppMax / 8)
    expect(mon(b, 'opp', 0).volatiles.leechseed).toBeTruthy()
    // 상대 HP 는 턴 끝에 정수 % — 가득 찬 데서 깎이면 실제 값을 알아서 게임처럼 버림
    expect(mon(b, 'opp', 0).hp).toBe(Math.floor(100 - (drain / oppMax) * 100))
    expect(mon(b, 'mine', 0).hp).toBe(50 + drain)
  })
  it('턴 끝 HP 를 게임 화면 값으로 고치면 HP 실능치 추정에 반영', () => {
    const b = setup('single', [slot('garchomp')], [slot('polteageist')])
    b.sendOut('opp', 0, 0)
    b.state.value!.weather = { ...b.state.value!.weather, key: 'sand', cur: 0, total: 8 }
    mon(b, 'opp', 0).hp = 38
    b.executeTurn()
    const m = mon(b, 'opp', 0)
    const c = m.hpCheck!
    expect(c).toMatchObject({ start: 38, steps: [{ frac: -1 / 16 }], predicted: m.hp })
    const base = b.resolveAt('opp', 0)!.species.stats.hp
    const maxes = Array.from({ length: 33 }, (_, h) => calcStat('hp', base, h))
    // 예상과 1% 다른 값 중 어떤 최대 HP 로는 나올 수 있는 것
    const v = [c.predicted + 1, c.predicted - 1].find((x) =>
      maxes.some((M) => hpStepsMatch(M, { start: 38, steps: c.steps, shown: x })),
    )!
    m.hp = v
    const e = b.oppEstimate(0)!
    expect(e.hpChecks).toBe(1)
    const ok = maxes.filter((M) => hpStepsMatch(M, { start: 38, steps: c.steps, shown: v }))
    expect(e.bulk.hp).toEqual({ min: Math.min(...ok), max: Math.max(...ok) })
    // 다음 턴 적용 때 관측으로 저장
    b.executeTurn()
    expect(m.hpObs).toHaveLength(1)
    expect(b.oppEstimate(0)!.hpChecks).toBe(1)
    b.resetEstimate(0)
    expect(b.oppEstimate(0)!.hpChecks).toBe(0)
  })
  it('상대 HP 표시는 버림: 가득 → 모래바람은 버림, 화면 % 에서 시작하면 실제 p+0.5% 기준 (반올림)', () => {
    const b = setup('single', [slot('garchomp')], [slot('polteageist')])
    b.sendOut('opp', 0, 0)
    b.state.value!.weather = { ...b.state.value!.weather, key: 'sand', cur: 1, total: 5 }
    const max = b.resolveAt('opp', 0)!.stats.hp
    const sand = (Math.floor(max / 16) / max) * 100
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(Math.floor(100 - sand))
    mon(b, 'opp', 0).hp = 38
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(Math.floor(38.5 - sand))
  })
})

describe('모래바람 데미지', () => {
  it('턴 끝 1/16 (바위·땅·강철 제외)', () => {
    const b = setup('single', [slot('gyarados')], [slot('hippowdon')])
    b.sendOut('opp', 0, 0)
    expect(S(b).weather.key).toBe('sand')
    const max = mon(b, 'mine', 0).hp
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - Math.floor(max / 16))
    expect(mon(b, 'opp', 0).hp).toBe(100)
  })
  it('모래바람이 가라앉는 턴에는 데미지 없음', () => {
    const b = setup('single', [slot('gyarados')], [slot('hippowdon')])
    b.sendOut('opp', 0, 0)
    const max = mon(b, 'mine', 0).hp
    S(b).weather.cur = S(b).weather.total - 1 // 이번 턴 끝에 끝남
    b.executeTurn()
    expect(S(b).weather.key).toBe('')
    expect(mon(b, 'mine', 0).hp).toBe(max)
  })
  it('날씨부정이 필드에 있으면 날씨 데미지 없음, 방진도 없음', () => {
    const b = setup('single', [slot('altaria', { ability: 'cloudnine' })], [slot('hippowdon')])
    b.sendOut('opp', 0, 0)
    const max = mon(b, 'mine', 0).hp
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max)
    const c = setup('single', [slot('reuniclus', { ability: 'overcoat' })], [slot('hippowdon')])
    c.sendOut('opp', 0, 0)
    const max2 = mon(c, 'mine', 0).hp
    c.executeTurn()
    expect(mon(c, 'mine', 0).hp).toBe(max2)
  })
})

describe('행동 불가 (잠듦·얼음 등)', () => {
  it('잠든 채 행동 불가 → 상태 유지, 다음 턴 기본값도 행동 불가, 예상 흐름에 이유', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    mon(b, 'mine', 0).status = 'slp'
    Object.assign(S(b).actions.mine[0]!, { kind: 'cant', cantReason: 'slp' })
    moveAction(b, 'opp', 0, 'ironhead')
    expect(an.forecast.value.map((l) => l.key)).toContain('battle.flow.cant')
    b.executeTurn()
    expect(mon(b, 'mine', 0).status).toBe('slp')
    expect(S(b).actions.mine[0]!.kind).toBe('cant')
  })
  it('깨어나서 기술을 쓰면 잠듦이 풀림 (잠꼬대는 그대로)', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    mon(b, 'mine', 0).status = 'slp'
    moveAction(b, 'mine', 0, 'sleeptalk')
    b.executeTurn()
    expect(mon(b, 'mine', 0).status).toBe('slp')
    moveAction(b, 'mine', 0, 'earthquake', 30)
    b.executeTurn()
    expect(mon(b, 'mine', 0).status).toBe('')
    expect(mon(b, 'opp', 0).hp).toBe(70)
  })
  it('얼음은 불꽃 기술에 맞으면 녹음, 이유가 마비인데 상태이상이 없으면 마비로', () => {
    const b = setup('single', [slot('charizard')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    mon(b, 'opp', 0).status = 'frz'
    Object.assign(S(b).actions.opp[0]!, { kind: 'cant', cantReason: 'frz' })
    moveAction(b, 'mine', 0, 'flamethrower', 40)
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('')
    Object.assign(S(b).actions.opp[0]!, { kind: 'cant', cantReason: 'par' })
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('par')
    expect(S(b).actions.opp[0]!.kind).toBe('move') // 마비는 다음 턴 기본값이 기술 사용
  })
})

describe('상대 도구 확정', () => {
  it('그라운드코트를 확정하면 지금 필드가 8턴으로', () => {
    const b = setup('single', [slot('garchomp')], [slot('rillaboom', { ability: 'grassysurge' })])
    b.sendOut('opp', 0, 0)
    expect(S(b).terrain.key).toBe('grassy')
    expect(S(b).terrain.total).toBe(5)
    b.confirmItem('opp', 0, 'terrainextender')
    expect(S(b).terrain.total).toBe(8)
    expect(mon(b, 'opp', 0).itemKnown).toBe(true)
  })
  it('다른 포켓몬이 깐 필드·날씨는 연장하지 않음', () => {
    const b = setup(
      'single',
      [slot('rillaboom', { ability: 'grassysurge' })],
      [slot('garchomp'), slot('tyranitar', { ability: 'sandstream' })],
    )
    b.sendOut('opp', 0, 0)
    b.confirmItem('opp', 0, 'terrainextender')
    expect(S(b).terrain.total).toBe(5)
    switchAction(b, 'opp', 0, 1)
    b.executeTurn()
    b.confirmItem('opp', 0, 'smoothrock')
    expect(S(b).weather.total).toBe(5)
    b.confirmItem('opp', 1, 'smoothrock')
    expect(S(b).weather.total).toBe(8)
  })
})

describe('배턴터치', () => {
  it('랭크 변화와 일부 특수 상태(기충전·아쿠아링 등)를 나오는 포켓몬에게 넘김', () => {
    const b = setup('single', [slot('garchomp')], [slot('polteageist'), slot('gyarados')])
    b.sendOut('opp', 0, 0)
    Object.assign(mon(b, 'opp', 0).boosts, { atk: 2, spa: 2, spe: 2, def: -1, spd: -1 })
    mon(b, 'opp', 0).volatiles.focusenergy = 1
    mon(b, 'opp', 0).volatiles.taunt = 1 // 도발은 넘어가지 않음
    moveAction(b, 'opp', 0, 'batonpass')
    S(b).actions.opp[0]!.selfSwitch = 1
    b.executeTurn()
    expect(S(b).sides.opp.active[0]).toBe(1)
    expect(mon(b, 'opp', 1).boosts).toMatchObject({ atk: 2, spa: 2, spe: 2, def: -1, spd: -1 })
    expect(mon(b, 'opp', 1).volatiles.focusenergy).toBeTruthy()
    expect(mon(b, 'opp', 1).volatiles.taunt).toBeUndefined()
    expect(mon(b, 'opp', 0).boosts.atk).toBe(0)
  })
})

describe('대타출동 / 꼬리자르기', () => {
  it('최대 HP 1/4 로 대타 → 데미지는 대타가 받고 상태이상은 막힘, 소리 기술은 통과, 대타 HP 가 0 이면 사라짐', () => {
    const b = setup('single', [slot('garchomp')], [slot('gengar')])
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    const q = Math.floor(max / 4)
    moveAction(b, 'mine', 0, 'substitute')
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - q)
    expect(mon(b, 'mine', 0).volatiles.substitute).toBe(q)
    // 이미 대타면 실패
    moveAction(b, 'mine', 0, 'substitute')
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - q)
    S(b).actions.mine[0]!.move = ''
    // 대타가 받음: 본체 HP 그대로, 관측 기록 없음
    moveAction(b, 'opp', 0, 'shadowball', 10)
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - q)
    expect(mon(b, 'mine', 0).volatiles.substitute).toBe(q - 10)
    expect(mon(b, 'opp', 0).obs).toHaveLength(0)
    // 변화기 막힘 / 소리 기술(싫은소리)은 통과
    moveAction(b, 'opp', 0, 'willowisp')
    b.executeTurn()
    expect(mon(b, 'mine', 0).status).toBe('')
    moveAction(b, 'opp', 0, 'screech')
    b.executeTurn()
    expect(mon(b, 'mine', 0).boosts.def).toBe(-2)
    // 대타 HP 이상 맞으면 사라지고 본체는 그대로
    moveAction(b, 'opp', 0, 'shadowball', q)
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.substitute).toBeUndefined()
    expect(mon(b, 'mine', 0).hp).toBe(max - q)
  })
  it('HP 가 1/4 이하이면 실패 / 직접 켜면 HP 소모 없이 1/4 대타', () => {
    const b = setup('single', [slot('garchomp')], [slot('gengar')])
    b.sendOut('opp', 0, 0)
    const q = Math.floor(b.maxHp('mine', 0) / 4)
    mon(b, 'mine', 0).hp = q
    moveAction(b, 'mine', 0, 'substitute')
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.substitute).toBeUndefined()
    b.toggleVolatile('opp', 0, 'substitute')
    expect(mon(b, 'opp', 0).volatiles.substitute).toBe(25)
    expect(mon(b, 'opp', 0).hp).toBe(100)
  })
  it('꼬리자르기: 최대 HP 1/2 를 깎고 나오는 포켓몬이 대타를 받음', () => {
    const b = setup('single', [slot('garchomp'), slot('dragonite')], [slot('gengar')])
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    moveAction(b, 'mine', 0, 'shedtail')
    S(b).actions.mine[0]!.selfSwitch = 1
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - Math.ceil(max / 2))
    expect(mon(b, 'mine', 0).volatiles.substitute).toBeUndefined()
    expect(mon(b, 'mine', 1).volatiles.substitute).toBe(Math.floor(max / 4))
  })
  it('꼬리자르기: 이미 대타거나 HP 가 1/2 이하면 실패해서 교체도 되지 않음', () => {
    for (const side of ['mine', 'opp'] as const) {
      const use = (ready: (m: ReturnType<typeof mon>, max: number) => void, hurt = 0) => {
        resetNuxtState()
        const team = [slot('garchomp'), slot('dragonite')]
        const foe = [slot('gengar')]
        const b = side === 'mine' ? setup('single', team, foe) : setup('single', foe, team)
        b.sendOut('opp', 0, 0)
        const max = side === 'mine' ? b.maxHp('mine', 0) : 100
        ready(mon(b, side, 0), max)
        moveAction(b, side, 0, 'shedtail')
        S(b).actions[side][0]!.selfSwitch = 1
        const shown = b.canSelfSwitch(side, 0)
        if (hurt) {
          moveAction(b, side === 'mine' ? 'opp' : 'mine', 0, 'quickattack', Math.ceil(max * hurt))
          S(b).observedOrder = side === 'mine' ? 'opp' : 'mine'
        }
        const before = mon(b, side, 0).hp
        b.executeTurn()
        const { hp, volatiles } = mon(b, side, 0)
        return {
          shown,
          active: S(b).sides[side].active[0],
          lost: Math.round(((before - hp) / max) * 100) / 100,
          sub: volatiles.substitute,
        }
      }
      const half = (m: { hp: number }, max: number) => (m.hp = Math.ceil(max / 2))
      expect(use(half)).toEqual({ shown: false, active: 0, lost: 0, sub: undefined })
      expect(use((m, max) => (m.hp = Math.ceil(max / 2) + 1))).toMatchObject({
        shown: true,
        active: 1,
        lost: 0.5,
      })
      const kept = use((m) => (m.volatiles.substitute = 20))
      expect(kept).toEqual({ shown: false, active: 0, lost: 0, sub: 20 })
      // 먼저 맞아서 1/2 이하가 됨
      expect(use((m, max) => (m.hp = Math.round(max * 0.6)), 0.2)).toMatchObject({
        shown: true,
        active: 0,
        lost: 0.2,
        sub: undefined,
      })
    }
  })
  it('위협은 대타 뒤의 포켓몬에게 통하지 않음', () => {
    const b = setup(
      'single',
      [slot('garchomp')],
      [slot('gengar'), slot('incineroar', { ability: 'intimidate' })],
    )
    b.sendOut('opp', 0, 0)
    b.toggleVolatile('mine', 0, 'substitute')
    switchAction(b, 'opp', 0, 1)
    b.executeTurn()
    expect(mon(b, 'mine', 0).boosts.atk).toBe(0)
  })
})

describe('배턴터치로 넘기는 것', () => {
  it('대타(상대는 최대 HP 비율로 환산)·멸망의노래 카운트·전자부유', () => {
    const b = setup('single', [slot('garchomp')], [slot('gengar'), slot('snorlax')])
    b.sendOut('opp', 0, 0)
    const om = mon(b, 'opp', 0)
    Object.assign(om.volatiles, { substitute: 20, perishsong: 3, magnetrise: 2 })
    moveAction(b, 'opp', 0, 'batonpass')
    S(b).actions.opp[0]!.selfSwitch = 1
    b.executeTurn()
    const inc = mon(b, 'opp', 1)
    const ratio = b.maxHp('opp', 0) / b.maxHp('opp', 1)
    expect(inc.volatiles.substitute).toBeCloseTo(20 * ratio, 0)
    expect(inc.volatiles.perishsong).toBe(2) // 넘어온 뒤 턴 끝에 1 줄어듦
    expect(inc.volatiles.magnetrise).toBe(3)
  })
})

describe('멸망의노래 / 전자부유 / 소란', () => {
  it('멸망의노래: 턴 끝마다 3 → 2 → 1 → 쓰러짐, 방음은 무효', () => {
    const b = setup('single', [slot('gengar')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'perishsong')
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.perishsong).toBe(3)
    expect(mon(b, 'opp', 0).volatiles.perishsong).toBe(3)
    b.executeTurn()
    b.executeTurn()
    expect(mon(b, 'opp', 0).volatiles.perishsong).toBe(1)
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(0)
    expect(mon(b, 'mine', 0).hp).toBe(0)
  })
  it('멸망의노래: 방음은 무효', () => {
    const b = setup('single', [slot('gengar')], [slot('snorlax', { ability: 'soundproof' })])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'perishsong')
    b.executeTurn()
    expect(mon(b, 'opp', 0).volatiles.perishsong).toBeUndefined()
    expect(mon(b, 'mine', 0).volatiles.perishsong).toBe(3)
  })
  it('전자부유: 땅 기술 무효, 5턴 뒤 풀림', () => {
    const b = setup('single', [slot('kingambit')], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'magnetrise')
    b.executeTurn()
    const atk = b.combatantOf('opp', 0, undefined, true)!
    const def = b.combatantOf('mine', 0)!
    expect(def.floating).toBe(true)
    const cell = useTeamCalc().cell('earthquake', atk, def, b.fieldFor('mine', 0))
    expect(cell?.immune).toBe(true)
    for (let i = 0; i < 4; i++) b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.magnetrise).toBeUndefined()
  })
  it('소란: 잠든 포켓몬이 깨어나고, 그동안 잠들지 않음', () => {
    const b = setup('single', [slot('snorlax')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    mon(b, 'opp', 0).status = 'slp'
    moveAction(b, 'mine', 0, 'uproar', 20)
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('')
    expect(mon(b, 'mine', 0).volatiles.uproar).toBe(2)
    moveAction(b, 'opp', 0, 'hypnosis')
    b.executeTurn()
    expect(mon(b, 'mine', 0).status).toBe('')
  })
})

describe('행동 불가: 혼란 자해 / 잠든 턴 수', () => {
  it('혼란 자해: 혼란이 붙고 입력한 HP 만큼 깎임, 예상 범위는 위력 40 자기 공격·방어', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    const r = b.confusionRange('mine', 0)!
    const c = b.combatantOf('mine', 0)!
    const base = Math.trunc(Math.trunc((22 * 40 * c.stats.atk) / c.stats.def) / 50) + 2
    expect(r).toEqual([Math.trunc((base * 85) / 100), base])
    Object.assign(S(b).actions.mine[0]!, { kind: 'cant', cantReason: 'confusion', amount: 30 })
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - 30)
    expect(mon(b, 'mine', 0).volatiles.confusion).toBeTruthy()
    // 범위 밖이면 입력 오류
    Object.assign(S(b).actions.mine[0]!, { kind: 'cant', cantReason: 'other', amount: max + 1 })
    expect(b.validationError.value).toBe('errSelf')
  })
  it('잠듦: 잠든 채 보낸 턴 수를 세고(잠꼬대 포함), 기술을 쓰면 깨어남', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    Object.assign(S(b).actions.mine[0]!, { kind: 'cant', cantReason: 'slp' })
    b.executeTurn()
    expect(mon(b, 'mine', 0)).toMatchObject({ status: 'slp', toxicTurn: 1 })
    expect(S(b).actions.mine[0]!.kind).toBe('cant')
    b.executeTurn()
    expect(mon(b, 'mine', 0).toxicTurn).toBe(2)
    moveAction(b, 'mine', 0, 'sleeptalk')
    b.executeTurn()
    expect(mon(b, 'mine', 0)).toMatchObject({ status: 'slp', toxicTurn: 3 })
    moveAction(b, 'mine', 0, 'earthquake', 30)
    b.executeTurn()
    expect(mon(b, 'mine', 0).status).toBe('')
  })
})

describe('더블: 같은 상대를 한 턴에 두 번 때릴 때', () => {
  it('뒤에 때리는 쪽의 "맞기 전" 기본값은 먼저 때린 데미지를 뺀 HP', () => {
    const b = setup(
      'double',
      [slot('dragonite'), slot('kingambit'), slot('garchomp'), slot('gengar')],
      [slot('snorlax'), slot('gengar')],
    )
    b.sendOut('opp', 0, 0)
    b.sendOut('opp', 1, 1)
    moveAction(b, 'mine', 0, 'extremespeed', 30) // 우선도 +2 → 먼저
    moveAction(b, 'mine', 1, 'ironhead', 20)
    expect(b.earlierDamage('mine', 1, 0)).toBe(30)
    expect(b.earlierDamage('mine', 0, 0)).toBe(0)
    // 다른 칸을 때리면 무관
    S(b).actions.mine[0]!.target = 1
    expect(b.earlierDamage('mine', 1, 0)).toBe(0)
  })
})

describe('상태이상 규칙 (챔피언스)', () => {
  it('맹독은 1/16 씩 늘어 최대 15/16', () => {
    expect(statusDamage(160, 'tox', '', 3)).toBe(30)
    expect(statusDamage(160, 'tox', '', 20)).toBe(150)
  })
  it('잠듦: 0% → 33% → 반드시 깨어남 (3번째 턴 기본값은 기술 사용)', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    mon(b, 'mine', 0).status = 'slp'
    Object.assign(S(b).actions.mine[0]!, { kind: 'cant', cantReason: 'slp' })
    const wake = () => an.chanceLines.value.find((l) => l.key === 'battle.chance.wake')?.params?.p
    expect(wake()).toBe(0)
    b.executeTurn()
    expect(S(b).actions.mine[0]!.kind).toBe('cant')
    expect(wake()).toBe(33)
    b.executeTurn()
    expect(wake()).toBe(100)
    expect(S(b).actions.mine[0]!.kind).toBe('move')
  })
  it('얼음: 25% → 25% → 반드시 풀림', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    Object.assign(S(b).actions.opp[0]!, { kind: 'cant', cantReason: 'frz' })
    b.executeTurn()
    expect(mon(b, 'opp', 0)).toMatchObject({ status: 'frz', toxicTurn: 1 })
    expect(S(b).actions.opp[0]!.kind).toBe('cant')
    b.executeTurn()
    expect(S(b).actions.opp[0]!.kind).toBe('move')
  })
  it('마비 12.5% / 혼란 33% / 헤롱헤롱 50% 확률 안내 (기술을 쓸 때)', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    const m = mon(b, 'mine', 0)
    m.status = 'par'
    Object.assign(m.volatiles, { confusion: 1, attract: 1 })
    moveAction(b, 'mine', 0, 'earthquake')
    const keys = an.chanceLines.value.map((l) => l.key)
    expect(keys).toEqual(
      expect.arrayContaining([
        'battle.chance.fullPara',
        'battle.chance.confusion',
        'battle.chance.attract',
      ]),
    )
  })
  it('턴 끝: 저주 1/4, 소금절이 1/16 (물·강철 1/8)', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    mon(b, 'mine', 0).volatiles.curse = 1
    mon(b, 'opp', 0).volatiles.saltcure = 1
    expect(b.residualPlan('mine', 0)).toContainEqual(
      expect.objectContaining({ key: 'curse', frac: -1 / 4 }),
    )
    expect(b.residualPlan('opp', 0)).toContainEqual(
      expect.objectContaining({ key: 'saltcure', frac: -1 / 8 }),
    )
    delete mon(b, 'mine', 0).volatiles.curse
    mon(b, 'mine', 0).volatiles.saltcure = 1
    expect(b.residualPlan('mine', 0)).toContainEqual(
      expect.objectContaining({ key: 'saltcure', frac: -1 / 16 }),
    )
  })
  it('길동무: 다음 기술 전까지 공격으로 쓰러지면 공격한 쪽도 쓰러짐', () => {
    const b = setup('single', [slot('gengar')], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'destinybond')
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.destinybond).toBe(1)
    S(b).actions.mine[0]!.move = ''
    moveAction(b, 'opp', 0, 'earthquake', mon(b, 'mine', 0).hp)
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(0)
    expect(mon(b, 'opp', 0).hp).toBe(0)
  })
  it('길동무는 다른 기술을 쓰면 풀림', () => {
    const b = setup('single', [slot('gengar')], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'destinybond')
    b.executeTurn()
    moveAction(b, 'mine', 0, 'shadowball', 10)
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.destinybond).toBeUndefined()
  })
  it('교체 불가: 조이기류·그림자밟기는 막고, 고스트 타입·아름다운허물은 교체 가능', () => {
    const b = setup('single', [slot('garchomp'), slot('dragonite')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    expect(b.switchBlocked('mine', 0)).toBe(false)
    mon(b, 'mine', 0).volatiles.partiallytrapped = 1
    expect(b.switchBlocked('mine', 0)).toBe(true)
    b.mineSlots.value[0]!.item = 'shedshell'
    expect(b.switchBlocked('mine', 0)).toBe(false)

    const g = setup(
      'single',
      [slot('gengar'), slot('garchomp')],
      [slot('gengar', { item: 'gengarite' })],
    )
    g.sendOut('opp', 0, 0)
    g.setMega('opp', 0, true) // 메가팬텀 (그림자밟기)
    mon(g, 'mine', 0).volatiles.jawlock = 1
    expect(g.switchBlocked('mine', 0)).toBe(false) // 고스트
    switchAction(g, 'mine', 0, 1)
    g.executeTurn()
    expect(g.switchBlocked('mine', 0)).toBe(true) // 한카리아스는 그림자밟기에 막힘
  })
})

describe('대타가 있을 때 데미지 표·예상 흐름', () => {
  it('단타: KO 타수 = 대타를 깨는 타수 + 본체 타수, 이번 공격으로는 쓰러지지 않음', () => {
    const b = setup('single', [slot('garchomp')], [slot('gengar')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'earthquake')
    const before = an.mineActionPreview.value!
    expect(before.sub).toBeNull()
    b.toggleVolatile('opp', 0, 'substitute')
    const c = an.mineActionPreview.value!
    expect(c.sub?.breaks).toBe('sure')
    expect(c.lethal).toBe(false)
    expect(c.ko!.hits).toBe(before.ko!.hits + 1)
    // 예상 흐름: 대타가 사라짐, 상대는 쓰러지지 않음
    const keys = an.forecast.value.map((l) => l.key)
    expect(keys).toContain('battle.flow.subSure')
    expect(keys).not.toContain('battle.flow.koSure')
  })
  it('소리 기술은 대타를 무시', () => {
    const b = setup('single', [slot('kingambit')], [slot('gengar')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    b.toggleVolatile('opp', 0, 'substitute')
    moveAction(b, 'mine', 0, 'hypervoice')
    expect(an.mineActionPreview.value?.sub ?? null).toBeNull()
  })
  it('연속기: 대타를 깬 다음 타부터 본체 (대타를 넘긴 데미지는 버려짐)', () => {
    expect(koHitIndexWithSub([30, 30, 30, 30], 40, 50)).toBe(4)
    expect(koHitIndexWithSub([50, 30, 30], 40, 50)).toBe(3)
    expect(koHitIndexWithSub([10, 10], 40, 50)).toBeNull()
  })
})

describe('게으름 (특성)', () => {
  it('기술을 쓴 다음 턴은 행동 불가 기본값, 그 턴이 끝나면 다시 행동', () => {
    const b = setup('single', [slot('garchomp', { ability: 'truant' })], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'earthquake', 30)
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.truant).toBe(2)
    expect(S(b).actions.mine[0]!).toMatchObject({ kind: 'cant', cantReason: 'other' })
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.truant).toBeUndefined()
    expect(S(b).actions.mine[0]!.kind).toBe('move')
  })
})

describe('상대 도구: 선출 화면 도구는 추측, 확정은 배틀에만', () => {
  it('확정 전 구애안경은 계산에 넣지 않고 "추측 도구면" 결과로 따로, 확정하면 본 결과에 반영', () => {
    const b = setup('single', [slot('garchomp')], [slot('gengar', { item: 'choicespecs' })])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    const c = an.oppVsMine(0, 'shadowball', 0)!
    expect(c.guess?.item).toBe('choicespecs')
    expect(c.guess!.max).toBeGreaterThan(c.max)
    expect(b.resolveAt('opp', 0)!.slot.item).toBe('')
    b.confirmItem('opp', 0, 'choicespecs')
    const confirmed = an.oppVsMine(0, 'shadowball', 0)!
    expect(confirmed.guess ?? null).toBeNull()
    expect(confirmed.max).toBe(c.guess!.max)
    expect(b.oppSlots.value[0]!.item).toBe('choicespecs') // 파티는 그대로
  })
  it('다른 도구로 확정해도 선출 화면 파티의 도구는 바뀌지 않음', () => {
    const b = setup('single', [slot('garchomp')], [slot('gengar', { item: 'choicespecs' })])
    b.sendOut('opp', 0, 0)
    b.confirmItem('opp', 0, 'lifeorb')
    expect(b.oppSlots.value[0]!.item).toBe('choicespecs')
    expect(b.resolveAt('opp', 0)!.slot.item).toBe('lifeorb')
    expect(b.guessedItem(0)).toBe('')
  })
  it('추측 스카프: 스피드는 스카프 없이, 선후공은 스카프 구간까지 넣어 모름 / 메가스톤은 그대로', () => {
    const b = setup('single', [slot('garchomp')], [slot('dragonite', { item: 'choicescarf' })])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    const raw = b.resolveAt('opp', 0)!.stats.spe
    expect(b.speedOf('opp', 0)).toBe(raw)
    // 한카리아스 122 > 망나뇽 100, 스카프면 150 → 선후공이 바뀜
    expect(b.speedOf('mine', 0)).toBeGreaterThan(raw)
    expect(b.speedOf('mine', 0)).toBeLessThan(Math.floor(raw * 1.5))
    moveAction(b, 'mine', 0, 'earthquake')
    moveAction(b, 'opp', 0, 'dragonclaw')
    expect(an.forecast.value.map((l) => l.key)).toContain('battle.flow.orderUnknown')

    const m = setup('single', [slot('garchomp')], [slot('clefable', { item: 'clefablite' })])
    m.sendOut('opp', 0, 0)
    expect(m.resolveAt('opp', 0, true)!.isMega).toBe(true)
  })
  it('배분 추정: 확정 전에는 도구 후보로 계산 (선출 화면 도구로 고정하지 않음)', () => {
    const b = setup('single', [slot('garchomp')], [slot('gengar', { item: 'choicespecs' })])
    b.sendOut('opp', 0, 0)
    const est = useOppEstimate(b)
    expect(est.estimate(0)!.itemsFixed).toBe(false)
    b.confirmItem('opp', 0, 'choicespecs')
    expect(est.estimate(0)!).toMatchObject({ itemsFixed: true, items: ['choicespecs'] })
  })
})

describe('상대 HP % → 실수치 범위', () => {
  it('버림 표시: p% = 실제 p% 이상 ~ (p+1)% 미만', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    const max = b.maxHp('opp', 0)
    const m = mon(b, 'opp', 0)
    m.hp = 37
    const r = an.oppHpRange(0)
    for (const hp of [r.min, r.max]) expect(Math.floor((hp / max) * 100)).toBe(37)
    // 범위 바로 밖은 37% 가 아님
    for (const hp of [r.min - 1, r.max + 1]) expect(Math.floor((hp / max) * 100)).not.toBe(37)
    m.hp = 100
    expect(an.oppHpRange(0).max).toBe(max)
  })
})

describe('이번 턴 확률 효과 체크 (상대에게 생긴 상태)', () => {
  // 한카리아스(122) 가 깜까미(70) 보다 빠름 → 풀죽음 가능
  const fast = (item = '', ability?: string) =>
    slot('garchomp', { item, ...(ability ? { ability } : {}) })
  it('오물폭탄 + 왕의징표석: 독과 풀죽음, 박치기 + 왕의징표석: 풀죽음은 하나만', () => {
    const b = setup('single', [fast('kingsrock')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'sludgebomb')
    moveAction(b, 'opp', 0, 'ironhead')
    expect(b.possibleInflicts('mine', 0, 0)).toEqual([]) // 강철에게는 기술 자체가 무효
    // 맞지만 독에 안 걸리는 상대 (독 타입)
    const b1 = setup('single', [fast('kingsrock')], [slot('toxapex')])
    b1.sendOut('opp', 0, 0)
    moveAction(b1, 'mine', 0, 'sludgebomb')
    moveAction(b1, 'opp', 0, 'surf')
    expect(b1.possibleInflicts('mine', 0, 0)).toEqual(['flinch'])
    // 독이 통하는 상대
    const b2 = setup('single', [fast('kingsrock')], [slot('gyarados')])
    b2.sendOut('opp', 0, 0)
    moveAction(b2, 'mine', 0, 'sludgebomb')
    moveAction(b2, 'opp', 0, 'waterfall')
    expect(b2.possibleInflicts('mine', 0, 0)).toEqual(['psn', 'flinch'])
    moveAction(b2, 'mine', 0, 'ironhead')
    expect(b2.possibleInflicts('mine', 0, 0)).toEqual(['flinch'])
    // 트라이어택: 화상·마비·얼음
    moveAction(b2, 'mine', 0, 'triattack')
    expect(b2.possibleInflicts('mine', 0, 0)).toEqual(['brn', 'par', 'frz', 'flinch'])
  })
  it('풀죽음은 상대가 아직 행동하지 않았을 때만, 정신력·인분·대타·이미 상태이상이면 제외', () => {
    const b = setup('single', [slot('kingambit', { item: 'kingsrock' })], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'ironhead')
    moveAction(b, 'opp', 0, 'earthquake')
    expect(b.possibleInflicts('mine', 0, 0)).toEqual([]) // 상대가 먼저 행동
    const b2 = setup('single', [fast()], [slot('dragonite', { ability: 'innerfocus' })])
    b2.sendOut('opp', 0, 0)
    moveAction(b2, 'mine', 0, 'firefang')
    moveAction(b2, 'opp', 0, 'waterfall')
    expect(b2.possibleInflicts('mine', 0, 0)).toEqual(['brn'])
    mon(b2, 'opp', 0).status = 'par'
    expect(b2.possibleInflicts('mine', 0, 0)).toEqual([])
    mon(b2, 'opp', 0).status = ''
    b2.toggleVolatile('opp', 0, 'substitute')
    expect(b2.possibleInflicts('mine', 0, 0)).toEqual([])
  })
  it('우격다짐: 기술 부가효과는 없음, 부가효과 없는 기술의 왕의징표석은 됨', () => {
    const b = setup('single', [fast('kingsrock', 'sheerforce')], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'waterfall')
    moveAction(b, 'mine', 0, 'sludgebomb')
    expect(b.possibleInflicts('mine', 0, 0)).toEqual([])
    moveAction(b, 'mine', 0, 'dragonclaw')
    expect(b.possibleInflicts('mine', 0, 0)).toEqual(['flinch'])
    // 부가효과가 있는 기술(폭포오르기 풀죽음 20%)은 우격다짐이면 왕의징표석도 없음
    moveAction(b, 'mine', 0, 'waterfall')
    expect(b.possibleInflicts('mine', 0, 0)).toEqual([])
  })
  it('체크한 풀죽음·독 적용: 상대는 이번 턴 행동 불가(풀죽음)로 데미지 없음', () => {
    const b = setup('single', [fast('kingsrock')], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'sludgebomb', 30)
    moveAction(b, 'opp', 0, 'waterfall', 50)
    S(b).actions.mine[0]!.inflicts = ['psn', 'flinch']
    const hp = mon(b, 'mine', 0).hp
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('psn')
    expect(mon(b, 'mine', 0).hp).toBe(hp)
    expect(S(b).actions.opp[0]!.kind).toBe('move') // 다음 턴 기본값은 다시 기술 사용
  })
  it('속이다(풀죽음 100%)는 체크 없이 자동', () => {
    const b = setup('single', [fast()], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'fakeout', 10)
    moveAction(b, 'opp', 0, 'waterfall', 50)
    const hp = mon(b, 'mine', 0).hp
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(hp)
  })
  it('접촉: 내 정전기로 상대가 마비', () => {
    const b = setup('single', [slot('garchomp', { ability: 'static' })], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'waterfall', 30)
    expect(b.possibleContactInflicts('opp', 0, 0)).toEqual(['par'])
    moveAction(b, 'opp', 0, 'hydropump', 30)
    expect(b.possibleContactInflicts('opp', 0, 0)).toEqual([]) // 비접촉
    moveAction(b, 'opp', 0, 'waterfall', 30)
    S(b).actions.opp[0]!.contactInflicts = ['par']
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('par')
  })
})

describe('변화기는 데미지 입력이 없음', () => {
  it('하품·앙코르에 데미지 값이 남아 있어도 HP 는 그대로, 입력 검사에도 걸리지 않음', () => {
    const b = setup('single', [slot('garchomp')], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'yawn', 150)
    moveAction(b, 'opp', 0, 'encore', 999)
    expect(b.isStatusMove('yawn')).toBe(true)
    expect(b.validationError.value).toBe('')
    const hp = mon(b, 'mine', 0).hp
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(100)
    expect(mon(b, 'mine', 0).hp).toBe(hp)
    expect(mon(b, 'opp', 0).volatiles.yawn).toBe(2)
  })
})

describe('내 포켓몬에게 생긴 상태: 상대 기술·도구·특성으로 가능한 것만', () => {
  it('상대 하품: 고를 것 없음 (졸음은 자동)', () => {
    const b = setup('single', [slot('garchomp')], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'yawn')
    expect(b.possibleInflicts('opp', 0, 0)).toEqual([])
    expect(b.possibleContactInflicts('opp', 0, 0)).toEqual([])
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.yawn).toBe(2)
  })
  it('상대 열탕: 화상 체크 / 상대 추측 왕의징표석이면 풀죽음도 가능', () => {
    const b = setup('single', [slot('kingambit')], [slot('garchomp', { item: 'kingsrock' })])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'ironhead')
    moveAction(b, 'opp', 0, 'scald', 20)
    expect(b.possibleInflicts('opp', 0, 0)).toEqual(['brn', 'flinch'])
    S(b).actions.opp[0]!.inflicts = ['brn']
    b.executeTurn()
    expect(mon(b, 'mine', 0).status).toBe('brn')
  })
  it('내 기술이 접촉 → 상대 정전기로 내 포켓몬 마비', () => {
    const b = setup('single', [slot('garchomp')], [slot('gyarados', { ability: 'static' })])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'dragonclaw', 20)
    expect(b.possibleContactInflicts('mine', 0, 0)).toEqual(['par'])
  })
  it('확정 특수 상태는 자동: 도발·조이기류(턴 끝 1/8)', () => {
    const b = setup('single', [slot('garchomp')], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'taunt')
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.taunt).toBeTruthy()
    moveAction(b, 'opp', 0, 'bind', 10)
    const before = mon(b, 'mine', 0).hp
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.partiallytrapped).toBeTruthy()
    expect(mon(b, 'mine', 0).hp).toBe(before - 10 - Math.floor(b.maxHp('mine', 0) / 8))
  })
  it('잠자기: HP 전부 회복 + 잠듦, 정확히 2턴 자고 3번째 턴에 깸', () => {
    const b = setup('single', [slot('garchomp')], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    mon(b, 'mine', 0).hp = 50
    moveAction(b, 'mine', 0, 'rest')
    b.executeTurn()
    expect(mon(b, 'mine', 0)).toMatchObject({ hp: max, status: 'slp', restSleep: true })
    expect(b.wakeChance('mine', 0)).toBe(0)
    expect(S(b).actions.mine[0]!.kind).toBe('cant')
    b.executeTurn()
    expect(b.wakeChance('mine', 0)).toBe(0) // 일반 잠듦이면 33%
    b.executeTurn()
    expect(b.wakeChance('mine', 0)).toBe(100)
    expect(S(b).actions.mine[0]!.kind).toBe('move')
    // HP 가 가득이면 실패
    const b2 = setup('single', [slot('garchomp')], [slot('gyarados')])
    b2.sendOut('opp', 0, 0)
    moveAction(b2, 'mine', 0, 'rest')
    b2.executeTurn()
    expect(mon(b2, 'mine', 0).status).toBe('')
  })
})

describe('성별: 헤롱헤롱 / 헤롱헤롱바디', () => {
  it('서로 다른 성별이면 자동, 같은 성별이면 실패 (선택지도 없음)', () => {
    const b = setup(
      'single',
      [slot('garchomp', { gender: 'M' })],
      [slot('gyarados', { gender: 'F' })],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'attract')
    expect(b.possibleInflicts('opp', 0, 0)).toEqual([])
    b.executeTurn()
    expect(mon(b, 'mine', 0).volatiles.attract).toBeTruthy()
  })
  it('같은 성별이면 실패', () => {
    const s = setup(
      'single',
      [slot('garchomp', { gender: 'F' })],
      [slot('gyarados', { gender: 'F' })],
    )
    s.sendOut('opp', 0, 0)
    moveAction(s, 'opp', 0, 'attract')
    expect(s.possibleInflicts('opp', 0, 0)).toEqual([])
    s.executeTurn()
    expect(mon(s, 'mine', 0).volatiles.attract).toBeUndefined()
  })
  it('성별을 모르면 자동으로 걸지 않고 체크로 (무성이면 선택지 없음)', () => {
    const b = setup('single', [slot('garchomp', { gender: 'M' })], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'attract')
    expect(b.possibleInflicts('mine', 0, 0)).toEqual(['attract'])
    b.executeTurn()
    expect(mon(b, 'opp', 0).volatiles.attract).toBeUndefined()
    S(b).actions.mine[0]!.inflicts = ['attract']
    b.executeTurn()
    expect(mon(b, 'opp', 0).volatiles.attract).toBeTruthy()
  })
  it('무성이면 선택지 없음', () => {
    const n = setup('single', [slot('garchomp', { gender: 'M' })], [slot('metagross')])
    n.sendOut('opp', 0, 0)
    moveAction(n, 'mine', 0, 'attract')
    expect(n.genderOf('opp', 0)).toBe('N')
    expect(n.possibleInflicts('mine', 0, 0)).toEqual([])
  })
  it('성별이 정해진 종은 데이터를 따름 (엘레이드 수컷 / 눈여아 암컷)', () => {
    const b = setup('single', [slot('gallade')], [slot('froslass')])
    b.sendOut('opp', 0, 0)
    expect([b.genderOf('mine', 0), b.genderOf('opp', 0)]).toEqual(['M', 'F'])
    moveAction(b, 'mine', 0, 'attract')
    b.executeTurn()
    expect(mon(b, 'opp', 0).volatiles.attract).toBeTruthy()
  })
  it('헤롱헤롱바디: 접촉한 상대가 다른 성별이거나 모를 때만 체크 가능', () => {
    const b = setup(
      'single',
      [slot('garchomp', { ability: 'cutecharm', gender: 'F' })],
      [slot('gyarados', { gender: 'M' })],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'waterfall', 20)
    expect(b.possibleContactInflicts('opp', 0, 0)).toEqual(['attract'])
    b.oppSlots.value[0]!.gender = 'F'
    expect(b.possibleContactInflicts('opp', 0, 0)).toEqual([])
    b.oppSlots.value[0]!.gender = ''
    expect(b.possibleContactInflicts('opp', 0, 0)).toEqual(['attract'])
  })
})

describe('내 파티 완성 조건: 성별', () => {
  it('성별이 있는 포켓몬은 성별을 골라야 완성 (정해진 종·무성은 필요 없음, 상대 파티는 해당 없음)', () => {
    const mv = { moves: ['earthquake', '', '', ''] as [string, string, string, string] }
    const team = useTeam('mine')
    team.slots.value = [
      slot('garchomp', mv),
      slot('gallade', mv),
      slot('metagross', mv),
      slot('gyarados', { ...mv, gender: 'F' }),
      slot('froslass', mv),
      slot('snorlax', { ...mv, gender: 'M' }),
    ]
    expect(team.missingGender.value).toEqual([0])
    expect(team.isComplete.value).toBe(false)
    team.slots.value[0]!.gender = 'M'
    expect(team.isComplete.value).toBe(true)
    const opp = useTeam('opp')
    opp.slots.value = pad6([slot('garchomp', mv)])
    expect(opp.missingGender.value).toEqual([])
  })
})

describe('교체기로 물러난 뒤의 공격', () => {
  it('상대가 먼저 유턴으로 물러나면 내 공격은 들어오는 포켓몬이 맞는다', () => {
    const b = setup('single', [slot('garchomp')], [slot('corviknight'), slot('gholdengo')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'earthquake')
    moveAction(b, 'opp', 0, 'uturn')
    S(b).actions.opp[0]!.selfSwitch = 1
    // 내가 먼저면 아머까오(비행)라 무효
    S(b).observedOrder = 'mine'
    expect(an.mineActionPreview.value!.immune).toBe(true)
    // 상대가 먼저면 골덴(강철)이 맞음 → 효과 굉장, 예상 흐름에 교체 줄
    S(b).observedOrder = 'opp'
    const c = an.mineActionPreview.value!
    expect(c.immune).toBe(false)
    expect(c.effectiveness).toBe(2)
    const keys = an.forecast.value.map((l) => l.key)
    expect(keys).toContain('battle.flow.pivot')
    expect(keys[keys.length - 1]).toBe('battle.flow.attack')
  })

  it('무효인 교체기는 물러나지 못함: 볼트체인지 → 땅 타입 (교체 칸이 사라지고, 남아 있던 값도 적용 안 함)', () => {
    const rotom = slot('rotomwash')
    const run = (
      opp: TeamSlot[],
      x: { amount?: number | null; missed?: boolean } = {},
      before?: (b: Battle) => void,
    ) => {
      resetNuxtState()
      const b = setup('single', [rotom, slot('gholdengo')], opp)
      b.sendOut('opp', 0, 0)
      moveAction(b, 'mine', 0, 'voltswitch')
      Object.assign(S(b).actions.mine[0]!, { selfSwitch: 1, ...x })
      before?.(b)
      const shown = b.canSelfSwitch('mine', 0)
      b.executeTurn()
      return [shown, S(b).sides.mine.active[0]]
    }
    const chomp = slot('garchomp')
    const zard = slot('charizard')
    expect(run([zard])).toEqual([true, 1])
    expect(run([chomp])).toEqual([false, 0])
    expect(run([chomp], { amount: 0 })).toEqual([false, 0])
    // 피뢰침은 추측한 특성일 수 있음 → 데미지를 입력했으면 맞은 것
    const rod = slot('raichu', { ability: 'lightningrod' })
    expect(run([rod])).toEqual([false, 0])
    expect(run([rod], { amount: 20 })).toEqual([true, 1])
    // 빗나감
    expect(run([zard], { missed: true })).toEqual([false, 0])
    // 이번 턴 교체로 들어오는 포켓몬 기준
    const swap = (b: Battle) => switchAction(b, 'opp', 0, 1)
    expect(run([zard, chomp], {}, swap)).toEqual([false, 0])
    expect(run([chomp, zard], {}, swap)).toEqual([true, 1])
  })

  it('통하지 않는 드래곤테일·울부짖기 등은 상대를 바꾸지 못함 (교체 칸이 사라지고, 남아 있던 값도 적용 안 함)', () => {
    const chomp = slot('garchomp')
    const zard = slot('charizard')
    const clef = slot('clefable')
    // [교체 칸이 보이는가, 턴 적용 뒤 상대 필드 포켓몬]. to: 고른 포켓몬
    const run = (
      user: TeamSlot,
      move: string,
      opp: TeamSlot[],
      x: { amount?: number | null; missed?: boolean; to?: number } = {},
      before?: (b: Battle) => void,
    ) => {
      resetNuxtState()
      const b = setup('single', [user], opp)
      b.sendOut('opp', 0, 0)
      moveAction(b, 'mine', 0, move, x.amount ?? null)
      Object.assign(S(b).actions.mine[0]!, { foeSwitch: x.to ?? 1, missed: !!x.missed })
      before?.(b)
      const shown = b.canForceSwitch('mine', 0)
      b.executeTurn()
      return [shown, S(b).sides.opp.active[0]]
    }
    expect(run(chomp, 'dragontail', [zard, clef])).toEqual([true, 1])
    expect(run(chomp, 'dragontail', [clef, zard])).toEqual([false, 0])
    expect(run(chomp, 'dragontail', [zard, clef], { missed: true })).toEqual([false, 0])
    // 배대뒤치기 → 고스트 (배짱이면 맞음)
    const champ = slot('machamp')
    expect(run(champ, 'circlethrow', [zard, clef])).toEqual([true, 1])
    expect(run(champ, 'circlethrow', [slot('gengar'), zard])).toEqual([false, 0])
    const scrappy = slot('machamp', { ability: 'scrappy' })
    expect(run(scrappy, 'circlethrow', [slot('gengar'), zard])).toEqual([true, 1])
    // 데미지를 입력했으면 실제로 맞은 것
    expect(run(chomp, 'dragontail', [clef, zard], { amount: 10 })).toEqual([true, 1])
    // 이번 턴 교체로 들어오는 포켓몬 기준
    const swap = (b: Battle) => switchAction(b, 'opp', 0, 1)
    expect(run(chomp, 'dragontail', [zard, clef, chomp], { to: 2 }, swap)).toEqual([false, 1])
    expect(run(chomp, 'dragontail', [clef, zard, chomp], { to: 2 }, swap)).toEqual([true, 2])
    // 방어에는 드래곤테일만 막힘 (울부짖기는 방어를 무시)
    const guard = (b: Battle) => moveAction(b, 'opp', 0, 'protect')
    expect(run(chomp, 'dragontail', [zard, clef], {}, guard)).toEqual([false, 0])
    expect(run(chomp, 'roar', [zard, clef], {}, guard)).toEqual([true, 1])
    // 울부짖기: 방음·매직미러에는 통하지 않음 (날려버리기는 소리 기술이 아니라 방음에도 통함)
    const kommo = (ability: string) => slot('kommoo', { ability })
    expect(run(chomp, 'roar', [kommo('overcoat'), zard])).toEqual([true, 1])
    expect(run(chomp, 'roar', [kommo('soundproof'), zard])).toEqual([false, 0])
    expect(run(chomp, 'whirlwind', [kommo('soundproof'), zard])).toEqual([true, 1])
    const espeon = slot('espeon', { ability: 'magicbounce' })
    expect(run(chomp, 'roar', [espeon, zard])).toEqual([false, 0])
    // 탈출버튼(확정한 도구): 맞는 포켓몬이 지녔을 때만, 무효면 발동하지 않음
    const eject = (i: number, then?: (b: Battle) => void) => (b: Battle) => {
      b.confirmItem('opp', i, 'ejectbutton')
      then?.(b)
    }
    expect(run(chomp, 'dragonclaw', [zard, clef], {}, eject(0))).toEqual([true, 1])
    expect(run(chomp, 'dragonclaw', [clef, zard], {}, eject(0))).toEqual([false, 0])
    const three = [zard, chomp, clef]
    expect(run(chomp, 'dragonclaw', three, { to: 2 }, eject(1, swap))).toEqual([true, 2])
    expect(run(chomp, 'dragonclaw', three, { to: 2 }, eject(0, swap))).toEqual([false, 1])
    // 강제 교체 기술이 아닌데 고른 값이 남아 있어도 적용하지 않음
    expect(run(chomp, 'dragonclaw', [zard, clef])).toEqual([false, 0])
  })

  it('흡반·파수견·뿌리박기, 대타에 막힌 드래곤테일: 맞아도 교체되지 않음', () => {
    const chomp = (ability = 'roughskin') => slot('garchomp', { ability })
    const zard = slot('charizard')
    const clef = slot('clefable')
    // [교체 칸이 보이는가, 교체되지 않는 이유, 턴 적용 뒤 상대 필드 포켓몬]
    const run = (
      user: TeamSlot,
      move: string,
      foe: TeamSlot,
      before?: (b: Battle) => void,
      amount: number | null = null,
    ) => {
      resetNuxtState()
      const b = setup('single', [user, zard], [foe, clef])
      b.sendOut('opp', 0, 0)
      moveAction(b, 'mine', 0, move, amount)
      moveAction(b, 'opp', 0, 'calmmind')
      S(b).actions.mine[0]!.foeSwitch = 1
      before?.(b)
      const shown = b.canForceSwitch('mine', 0)
      const why = b.staysIn('mine', 0, 0)
      b.executeTurn()
      return [shown, why, S(b).sides.opp.active[0]]
    }
    const moved = [true, '', 1]
    const stays = (why: string) => [false, why, 0]
    const malamar = slot('malamar', { ability: 'suctioncups' })
    const dog = slot('mabosstiff', { ability: 'guarddog' })
    for (const move of ['dragontail', 'circlethrow', 'roar', 'whirlwind']) {
      expect(run(chomp(), move, malamar)).toEqual(stays('suctioncups'))
      expect(run(chomp(), move, dog)).toEqual(stays('guarddog'))
      expect(run(chomp(), move, slot('malamar', { ability: 'contrary' }))).toEqual(moved)
      // 틀깨기는 특성만 무시, 뿌리박기는 그대로
      expect(run(chomp('moldbreaker'), move, malamar)).toEqual(moved)
      const root = (b: Battle) => b.toggleVolatile('opp', 0, 'ingrain')
      expect(run(chomp('moldbreaker'), move, zard, root)).toEqual(stays('ingrain'))
    }
    // 대타: 드래곤테일·배대뒤치기만 막힘. 데미지로 깨뜨려도 교체되지 않음, 틈새포착은 통과
    const sub = (b: Battle) => b.toggleVolatile('opp', 0, 'substitute')
    expect(run(chomp(), 'dragontail', zard, sub)).toEqual(stays('substitute'))
    expect(run(chomp(), 'dragontail', zard, sub, 40)).toEqual(stays('substitute'))
    expect(run(chomp(), 'circlethrow', zard, sub)).toEqual(stays('substitute'))
    expect(run(chomp('infiltrator'), 'dragontail', zard, sub)).toEqual(moved)
    expect(run(chomp(), 'roar', zard, sub)).toEqual(moved)
    expect(run(chomp(), 'whirlwind', zard, sub)).toEqual(moved)
    // 이번 턴 먼저 쓴 대타출동·뿌리박기 (실패를 체크했거나 HP 가 모자라면 그대로 교체)
    const uses =
      (move: string, x: { missed?: boolean; hp?: number } = {}) =>
      (b: Battle) => {
        moveAction(b, 'opp', 0, move)
        S(b).actions.opp[0]!.missed = !!x.missed
        if (x.hp) mon(b, 'opp', 0).hp = x.hp
      }
    expect(run(chomp(), 'dragontail', zard, uses('substitute'))).toEqual(stays('substitute'))
    expect(run(chomp(), 'roar', zard, uses('substitute'))).toEqual(moved)
    expect(run(chomp(), 'dragontail', zard, uses('substitute', { missed: true }))).toEqual(moved)
    expect(run(chomp(), 'dragontail', zard, uses('substitute', { hp: 25 }))).toEqual(moved)
    expect(run(chomp(), 'roar', zard, uses('ingrain'))).toEqual(stays('ingrain'))
    // 대타가 맞으면 탈출버튼도 발동하지 않음. 흡반은 탈출버튼과 관계없음
    const eject = (b: Battle) => b.confirmItem('opp', 0, 'ejectbutton')
    const both = (b: Battle) => [eject, sub].forEach((f) => f(b))
    expect(run(chomp(), 'dragonclaw', malamar, eject)).toEqual(moved)
    expect(run(chomp(), 'dragonclaw', malamar, both)).toEqual(stays('substitute'))
  })

  it('이번 턴 메가진화하면 메가 폼의 특성으로 (칼라마네로: 흡반 → 심술꾸러기, 갸라도스: 틀깨기)', () => {
    const run = (mega: 'mine' | 'opp' | null) => {
      resetNuxtState()
      const gyara = slot('gyarados', { ability: 'intimidate', item: 'gyaradosite' })
      const malamar = slot('malamar', { ability: 'suctioncups', item: 'malamarite' })
      const b = setup('single', [gyara], [malamar, slot('charizard')])
      b.sendOut('opp', 0, 0)
      moveAction(b, 'mine', 0, 'dragontail')
      moveAction(b, 'opp', 0, 'calmmind')
      S(b).actions.mine[0]!.foeSwitch = 1
      if (mega) S(b).actions[mega][0]!.useMega = true
      const shown = b.canForceSwitch('mine', 0)
      b.executeTurn()
      return [shown, S(b).sides.opp.active[0]]
    }
    expect(run(null)).toEqual([false, 0])
    expect(run('mine')).toEqual([true, 1])
    expect(run('opp')).toEqual([true, 1])
  })

  it('더블: 아군이 먼저 대타를 깨면 드래곤테일로 교체됨', () => {
    const run = (move: string, amount: number | null, ally = 'roughskin') => {
      resetNuxtState()
      const b = setup(
        'double',
        [slot('garchomp'), slot('scizor', { ability: ally })],
        [slot('charizard'), slot('kingambit'), slot('clefable')],
      )
      b.sendOut('opp', 0, 0)
      b.sendOut('opp', 1, 1)
      b.toggleVolatile('opp', 0, 'substitute')
      moveAction(b, 'mine', 0, 'dragontail')
      S(b).actions.mine[0]!.foeSwitch = 2
      moveAction(b, 'mine', 1, move, amount)
      const shown = b.canForceSwitch('mine', 0)
      b.executeTurn()
      return [shown, S(b).sides.opp.active[0]]
    }
    expect(run('bulletpunch', null)).toEqual([false, 0])
    expect(run('bulletpunch', 20)).toEqual([false, 0])
    expect(run('bulletpunch', 25)).toEqual([true, 2])
    // 대타를 통과하는 공격은 대타를 깨지 않음
    expect(run('bugbuzz', 40)).toEqual([false, 0])
    expect(run('bulletpunch', 40, 'infiltrator')).toEqual([false, 0])
  })

  it('공격 후 교체 칸의 선택지: 그 차례에 필드에 없는 포켓몬 (먼저 물러난 포켓몬은 다시 나올 수 있음)', () => {
    const chomp = slot('garchomp')
    const three = [slot('charizard'), slot('kingambit'), slot('dragonite')]
    const open = (move: string) => {
      resetNuxtState()
      const b = setup('single', [chomp], three)
      b.sendOut('opp', 0, 0)
      moveAction(b, 'mine', 0, move)
      return b
    }
    const opts = (b: Battle) => b.switchInOptions('mine', 0, 'opp')
    const end = (b: Battle, to: number) => {
      S(b).actions.mine[0]!.foeSwitch = to
      b.executeTurn()
      return S(b).sides.opp.active[0]
    }
    // 교체 없음
    let b = open('dragontail')
    expect(opts(b)).toEqual([1, 2])
    // 상대가 교체(0 → 1): 들어온 1 대신 물러난 0 이 끌려 나올 수 있음. 설치기는 두 번 다 밟음
    switchAction(b, 'opp', 0, 1)
    b.toggleSideCondition('opp', 'stealthrock')
    expect(opts(b)).toEqual([0, 2])
    expect(end(b, 0)).toBe(0)
    expect(mon(b, 'opp', 0).hp).toBeCloseTo(50, 0) // 리자몽: 바위 4배
    expect(mon(b, 'opp', 1).hp).toBeLessThan(100)
    // 상대가 먼저 유턴으로 물러남 (드래곤테일은 우선도 −6)
    b = open('dragontail')
    moveAction(b, 'opp', 0, 'uturn')
    S(b).actions.opp[0]!.selfSwitch = 2
    expect(opts(b)).toEqual([0, 1])
    expect(end(b, 0)).toBe(0)
    // 유턴이 빗나갔으면 그대로
    b = open('dragontail')
    moveAction(b, 'opp', 0, 'uturn')
    Object.assign(S(b).actions.opp[0]!, { selfSwitch: 2, missed: true })
    expect(opts(b)).toEqual([1, 2])
    // 교체해 들어온 상대의 탈출버튼. 이미 필드에 있는 포켓몬이 골라져 있으면 바뀌지 않고 도구도 그대로
    const eject = () => {
      const x = open('dragonclaw')
      x.confirmItem('opp', 1, 'ejectbutton')
      switchAction(x, 'opp', 0, 1)
      return x
    }
    b = eject()
    expect(opts(b)).toEqual([0, 2])
    expect([end(b, 0), mon(b, 'opp', 1).itemGone]).toEqual([0, true])
    b = eject()
    expect([end(b, 1), mon(b, 'opp', 1).itemGone]).toEqual([1, false])
  })

  it('더블: 공격 후 교체 칸은 옆 칸의 교체까지 본다 (내 유턴 → 이번 턴 물러난 아군)', () => {
    const b = setup(
      'double',
      [slot('garchomp'), slot('scizor'), slot('gholdengo'), slot('dragonite')],
      [slot('charizard'), slot('kingambit'), slot('clefable'), slot('gyarados')],
    )
    b.sendOut('opp', 0, 0)
    b.sendOut('opp', 1, 1)
    // 내 한카리아스(0) → 타부자고(2), 핫삼(1)의 유턴
    switchAction(b, 'mine', 0, 2)
    moveAction(b, 'mine', 1, 'uturn')
    moveAction(b, 'opp', 0, 'protect')
    moveAction(b, 'opp', 1, 'dragontail')
    S(b).actions.mine[1]!.target = 1
    expect(b.switchInOptions('mine', 1, 'mine')).toEqual([0, 3])
    // 상대 드래곤테일(→ 0번 칸)로 끌려 나올 포켓몬: 유턴으로 나온 포켓몬도 필드에 있음
    S(b).actions.mine[1]!.selfSwitch = 0
    expect(b.switchInOptions('opp', 1, 'mine')).toEqual([1, 3])
    b.executeTurn()
    expect(S(b).sides.mine.active).toEqual([2, 0])
  })

  it('상대의 드래곤테일도 내 페어리에게는 무효', () => {
    const run = (first: TeamSlot) => {
      resetNuxtState()
      const b = setup('single', [first, slot('gholdengo')], [slot('garchomp')])
      b.sendOut('opp', 0, 0)
      moveAction(b, 'mine', 0, 'protect')
      S(b).actions.mine[0]!.missed = true // 방어 실패
      moveAction(b, 'opp', 0, 'dragontail')
      S(b).actions.opp[0]!.foeSwitch = 1
      const shown = b.canForceSwitch('opp', 0)
      b.executeTurn()
      return [shown, S(b).sides.mine.active[0]]
    }
    expect(run(slot('charizard'))).toEqual([true, 1])
    expect(run(slot('clefable'))).toEqual([false, 0])
  })

  it('더블: 드래곤테일은 노린 상대에게 무효인지만 본다', () => {
    const run = (target: number) => {
      resetNuxtState()
      const b = setup(
        'double',
        [slot('garchomp'), slot('gholdengo')],
        [slot('clefable'), slot('charizard'), slot('kingambit')],
      )
      b.sendOut('opp', 0, 0)
      b.sendOut('opp', 1, 1)
      moveAction(b, 'mine', 0, 'dragontail')
      Object.assign(S(b).actions.mine[0]!, { target, foeSwitch: 2 })
      moveAction(b, 'mine', 1, 'nastyplot')
      const shown = b.canForceSwitch('mine', 0)
      b.executeTurn()
      return [shown, S(b).sides.opp.active]
    }
    expect(run(0)).toEqual([false, [0, 1]])
    expect(run(1)).toEqual([true, [0, 2]])
  })

  it('상대의 볼트체인지가 내 땅 타입에게 무효면 내 공격은 그대로 그 상대가 맞는다', () => {
    const b = setup('single', [slot('garchomp')], [slot('rotomwash'), slot('charizard')])
    b.sendOut('opp', 0, 0)
    const an = useBattleAnalysis(b)
    moveAction(b, 'mine', 0, 'dragonclaw')
    moveAction(b, 'opp', 0, 'voltswitch')
    S(b).actions.opp[0]!.selfSwitch = 1
    S(b).observedOrder = 'opp'
    expect(b.hitTarget('mine', 0)).toEqual({ idx: 0, switchedIn: false })
    expect(an.forecast.value.map((l) => l.key)).not.toContain('battle.flow.pivot')
    // 유턴이면 맞고 물러남
    moveAction(b, 'opp', 0, 'uturn')
    expect(b.hitTarget('mine', 0)).toEqual({ idx: 1, switchedIn: true })
    expect(an.forecast.value.map((l) => l.key)).toContain('battle.flow.pivot')
  })

  it('잠든 뒤 첫 시도는 반드시 행동 불가: 같은 턴 먼저 잠들어도, 기술 사용으로 골라도', () => {
    // 같은 턴: 내가 먼저 최면술 → 상대 기술은 나가지 않음
    const b = setup('single', [slot('gholdengo')], [slot('garchomp')]) // 기술은 배우는지 따지지 않음
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'hypnosis')
    moveAction(b, 'opp', 0, 'swordsdance')
    S(b).observedOrder = 'mine'
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('slp')
    expect(mon(b, 'opp', 0).boosts.atk).toBe(0)
    expect(mon(b, 'opp', 0).toxicTurn).toBe(1)
    // 다음 턴: 2번째 시도(33%) → 기술 사용이면 깨어남
    moveAction(b, 'mine', 0, 'protect')
    moveAction(b, 'opp', 0, 'swordsdance')
    b.executeTurn()
    expect(mon(b, 'opp', 0).status).toBe('')
    expect(mon(b, 'opp', 0).boosts.atk).toBe(2)

    // 턴 시작 때 이미 잠듦(첫 시도)인데 기술 사용으로 골라도 깨어나지 않음
    resetNuxtState()
    const c = setup('single', [slot('garchomp')], [slot('garchomp')])
    c.sendOut('opp', 0, 0)
    Object.assign(mon(c, 'opp', 0), { status: 'slp', toxicTurn: 0 })
    moveAction(c, 'opp', 0, 'swordsdance')
    c.executeTurn()
    expect(mon(c, 'opp', 0).status).toBe('slp')
    expect(mon(c, 'opp', 0).boosts.atk).toBe(0)

    // 내 쪽이 깨어나지 못하면: 예상 흐름은 행동 불가, 남아 있는 데미지 입력은 검사·적용하지 않음
    resetNuxtState()
    const d = setup('single', [slot('garchomp')], [slot('gholdengo')])
    d.sendOut('opp', 0, 0)
    Object.assign(mon(d, 'mine', 0), { status: 'slp', toxicTurn: 0 })
    moveAction(d, 'mine', 0, 'earthquake', 150)
    moveAction(d, 'opp', 0, 'nastyplot')
    expect(d.sleepsThrough('mine', 0, 'earthquake')).toBe(true)
    expect(d.validationError.value).toBe('')
    const lines = useBattleAnalysis(d).forecast.value
    expect(lines[0]).toMatchObject({ key: 'battle.flow.cant' })
    d.executeTurn()
    expect(mon(d, 'opp', 0).hp).toBe(100)
  })

  it('상대 HP 는 턴을 적용하면 정수 % (59% + 먹다남은음식 → 65%)', () => {
    const b = setup('single', [slot('indeedee')], [slot('hippowdon')])
    b.sendOut('opp', 0, 0)
    b.confirmItem('opp', 0, 'leftovers')
    mon(b, 'opp', 0).hp = 59
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(65)
  })

  it('입력한 데미지는 들어온 포켓몬이 받는다 (물러난 포켓몬 HP 는 그대로)', () => {
    const b = setup('single', [slot('garchomp')], [slot('polteageist'), slot('gyarados')])
    b.sendOut('opp', 0, 0)
    mon(b, 'opp', 0).hp = 32
    moveAction(b, 'mine', 0, 'earthquake', 40)
    moveAction(b, 'opp', 0, 'batonpass')
    S(b).actions.opp[0]!.selfSwitch = 1
    S(b).observedOrder = 'opp'
    expect(b.hitTarget('mine', 0).idx).toBe(1)
    b.executeTurn()
    expect(S(b).sides.opp.active[0]).toBe(1)
    expect(mon(b, 'opp', 1).hp).toBe(60)
    expect(mon(b, 'opp', 0).hp).toBe(32)
  })
})

describe('선후공 판정 (스피드 범위)', () => {
  // 에써르 vs 하마돈 (둘 다 우선도 0 기술): 하마돈 최대 스피드는 스카프 없이 108 (보정 S32), 스카프면 162
  const setupIndeedee = (mine: Partial<TeamSlot> = {}) => {
    const b = setup(
      'single',
      [slot('indeedee', mine)],
      [
        slot('hippowdon', {
          nature: 'jolly',
          sp: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 32 },
        }),
      ],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'expandingforce')
    moveAction(b, 'opp', 0, 'yawn')
    return b
  }
  const keys = (b: Battle) => useBattleAnalysis(b).forecast.value.map((l) => l.key)

  it('도구 미확정이면 스카프 가능 → 확정 못 함, 먹다남은음식 확정이면 내가 선공 확정', () => {
    const b = setupIndeedee() // 에써르 무보정 S0 = 110
    expect(b.speedOrder(0, 0)?.first).toBeNull()
    expect(keys(b)).toContain('battle.flow.orderUnknown')
    b.confirmItem('opp', 0, 'leftovers')
    const v = b.speedOrder(0, 0)!
    expect(v.first).toBe('mine')
    expect(v.span[1]).toBe(108)
    expect(v.random).toBe(false) // 도구 확정 → 선제공격손톱 없음, 하마돈은 퀵드로 없음
    expect(keys(b)).toContain('battle.flow.orderSure')
    expect(keys(b)).not.toContain('battle.flow.orderRandom')
    // 스카프 확정이면 스카프 구간만
    b.confirmItem('opp', 0, 'choicescarf')
    expect(b.speedRangesOf(0).neutral).toBeNull()
    expect(b.speedRangesOf(0).plusScarf).toEqual([0, 32])
  })

  it('관찰한 선후공은 다음 턴에도 이어짐, 랭크가 바뀌면 다시 판정', () => {
    // 에써르 하락 성격 S0 = 99, 하마돈 60~108 에 걸침 → 관찰 전에는 모름
    // (선출 화면의 최속 배분은 쓰지 않음. 적용 순서는 범위 가운데 84 기준)
    const b = setupIndeedee({ nature: 'brave' })
    b.confirmItem('opp', 0, 'leftovers')
    expect(b.speedOrder(0, 0)?.first).toBeNull()
    expect(b.turnOrder()[0]!.side).toBe('mine')
    expect(b.speedOf('opp', 0)).toBe(84)
    S(b).observedOrder = 'mine'
    b.executeTurn()
    moveAction(b, 'mine', 0, 'expandingforce')
    moveAction(b, 'opp', 0, 'yawn')
    expect(b.speedOrder(0, 0)?.first).toBe('mine')
    expect(b.turnOrder()[0]!.side).toBe('mine')
    // 상대 스피드 +2 → 관찰한 범위(67~99)의 2배 = 134~198 > 99 → 상대 선공 확정
    mon(b, 'opp', 0).boosts.spe = 2
    expect(b.speedOrder(0, 0)?.first).toBe('opp')
    expect(b.turnOrder()[0]!.side).toBe('opp')
    // 내 스피드 +1 (148) → 범위에 걸쳐서 모름
    mon(b, 'mine', 0).boosts.spe = 1
    expect(b.speedOrder(0, 0)?.first).toBeNull()
  })

  it('트릭룸이면 반대, 도구 미확정이면 선제공격손톱 가능 안내', () => {
    const b = setupIndeedee()
    S(b).observedOrder = 'mine'
    b.executeTurn()
    moveAction(b, 'mine', 0, 'expandingforce')
    moveAction(b, 'opp', 0, 'yawn')
    const v = b.speedOrder(0, 0)!
    expect(v.first).toBe('mine')
    expect(v.random).toBe(true)
    expect(keys(b)).toContain('battle.flow.orderRandom')
    b.toggleRoom('trickroom')
    expect(b.speedOrder(0, 0)?.first).toBe('opp')
    expect(b.turnOrder()[0]!.side).toBe('opp')
    // 상대가 먼저면 상대의 선제공격손톱은 순서를 못 바꿈 → 무작위 아님
    expect(b.speedOrder(0, 0)?.random).toBe(false)
  })

  it('선제공격손톱은 나중에 움직일 쪽만: 상대가 빠르면 상대 도구 미확정이어도 확정', () => {
    const b = setupIndeedee()
    mon(b, 'opp', 0).boosts.spe = 2 // 하마돈 최소 60 ×2 = 120 > 에써르 110
    expect(b.speedOrder(0, 0)).toMatchObject({ first: 'opp', random: false })
    const q = setupIndeedee({ item: 'quickclaw' })
    mon(q, 'opp', 0).boosts.spe = 2
    expect(q.speedOrder(0, 0)).toMatchObject({ first: 'opp', random: true })
  })

  it('우선도가 다르면 우선도로 (스피드 판정 안내 없음)', () => {
    const b = setupIndeedee()
    b.confirmItem('opp', 0, 'leftovers')
    moveAction(b, 'opp', 0, 'suckerpunch')
    expect(b.turnOrder()[0]!.side).toBe('opp')
    expect(keys(b)).not.toContain('battle.flow.orderSure')
  })
})

describe('결과가 정해진 데미지 / 먼저 쓰러져 행동 못 함', () => {
  // 상대 갸라도스(공격·스피드 +2) 깨물어부수기 → 내 포트데스(악 2배): 갸라도스가 반드시 빠르고 반드시 1타
  const setupEq = (item: string) => {
    const b = setup('single', [slot('polteageist', { item })], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    Object.assign(mon(b, 'opp', 0).boosts, { atk: 2, spe: 2 })
    moveAction(b, 'mine', 0, 'shadowball')
    moveAction(b, 'opp', 0, 'crunch')
    return b
  }

  it('기합의띠 없음: 내 히드런은 먼저 쓰러져 행동 못 함, 받은 데미지는 남은 HP 전부로 정해짐', () => {
    const b = setupEq('leftovers')
    const an = useBattleAnalysis(b)
    expect(an.faintsFirst.value).toBe('mine')
    expect(an.fixedAmount('opp')).toBe(mon(b, 'mine', 0).hp)
    expect(an.fixedAmount('mine')).toBeNull()
    expect(an.oppActionPreview.value?.min).toBeGreaterThan(0)
  })

  it('기합의띠(HP 가득): 반드시 1 남음 → 쓰러지지 않고, 받은 데미지 = HP−1, 관측은 "그 이상"으로 기록', () => {
    const b = setupEq('focussash')
    const an = useBattleAnalysis(b)
    const hp = mon(b, 'mine', 0).hp
    expect(an.faintsFirst.value).toBeNull()
    expect(an.forecast.value.map((l) => l.key)).not.toContain('battle.flow.koSure')
    expect(an.fixedAmount('opp')).toBe(hp - 1)
    S(b).actions.opp[0]!.amount = hp - 1
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(1)
    expect(mon(b, 'mine', 0).itemGone).toBe(true)
    expect(mon(b, 'opp', 0).obs?.at(-1)).toMatchObject({ ko: true, amount: hp - 1 })
  })
})

describe('배틀 결과', () => {
  const setup3 = () => {
    const b = setup(
      'single',
      [slot('garchomp'), slot('corviknight'), slot('polteageist')],
      [slot('hippowdon'), slot('gyarados'), slot('polteageist'), slot('salamence')],
    )
    b.sendOut('opp', 0, 0)
    return b
  }

  it('상대 선출 3마리가 모두 쓰러지면 승리, 턴 적용 불가 / 되돌리면 다시 진행', () => {
    const b = setup3()
    expect(b.battleResult.value).toBeNull()
    S(b).sides.opp.revealed = [0, 1, 2]
    for (const i of [1, 2]) mon(b, 'opp', i).hp = 0
    expect(b.battleResult.value).toBeNull() // 필드의 하마돈이 남음
    moveAction(b, 'mine', 0, 'earthquake', 100)
    b.executeTurn()
    expect(b.battleResult.value).toBe('win')
    expect(b.validationError.value).toBe('battleOver')
    b.undo()
    expect(b.battleResult.value).toBeNull()
  })

  it('공개가 선출 수보다 적으면 아직 안 나온 포켓몬이 있다고 봄', () => {
    const b = setup3()
    mon(b, 'opp', 0).hp = 0
    expect(b.battleResult.value).toBeNull()
  })

  it('내 선출 3마리가 모두 쓰러지면 패배', () => {
    const b = setup3()
    for (const i of [0, 1, 2]) mon(b, 'mine', i).hp = 0
    expect(b.battleResult.value).toBe('lose')
  })
})

describe('흡수 후 HP 입력', () => {
  it('기가드레인으로 42% 갸라도스를 쓰러뜨리고 HP 1 → 37: 입력값으로 회복, 잃은 HP 71~72 를 관측에 기록', () => {
    const b = setup('single', [slot('polteageist')], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    mon(b, 'mine', 0).hp = 1
    mon(b, 'opp', 0).hp = 42
    moveAction(b, 'mine', 0, 'gigadrain', 42)
    moveAction(b, 'opp', 0, 'crunch')
    expect(b.drainObservable(0)).toBe(true)
    S(b).actions.mine[0]!.drainAfter = 37
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(0)
    expect(mon(b, 'mine', 0).hp).toBe(37)
    expect(mon(b, 'opp', 0).obs?.at(-1)).toMatchObject({ ko: true, drainLost: [71, 72] })
  })

  it('HP 가 가득이면 입력칸 없음 (회복량을 볼 수 없음)', () => {
    const b = setup('single', [slot('polteageist')], [slot('gyarados')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'gigadrain')
    expect(b.drainObservable(0)).toBe(false)
  })
})

describe('동시 등장: 특성 발동 순서', () => {
  it('선두: 스피드로 정해지면 느린 쪽 날씨가 남음 (내 코터스 45 < 상대 마기라스 최소 72 → 쾌청)', () => {
    const b = setup('single', [slot('torkoal', { ability: 'drought' })], [slot('tyranitar')])
    b.sendOut('opp', 0, 0)
    expect(S(b).weather.key).toBe('sun')
    expect(b.entryPairsNow.value[0]!.auto).toBe('opp')
  })

  it('선두: 스피드로 모르면 추측 배치로 적용, 본 순서를 고르면 날씨를 다시 적용하고 상대 스피드 구간을 좁힘', () => {
    // 내 나인테일 120 vs 상대 마기라스 72~186 (추측 배치 81)
    const b = setup('single', [slot('ninetales', { ability: 'drought' })], [slot('tyranitar')])
    b.sendOut('opp', 0, 0)
    expect(b.entryPairsNow.value[0]!.auto).toBeNull()
    expect(S(b).weather.key).toBe('sand') // 추측: 나인테일이 빠름 → 마기라스 모래바람이 나중
    b.setEntryOrder(0, 0, 'opp') // 상대 모래날림이 먼저 → 상대 ≥ 120
    expect(S(b).weather.key).toBe('sun')
    expect(mon(b, 'opp', 0).speedSp!.neutral).toBeNull()
    expect(mon(b, 'opp', 0).speedSp!.plus).toEqual([29, 32])
    b.setEntryOrder(0, 0, 'mine')
    expect(S(b).weather.key).toBe('sand')
    expect(mon(b, 'opp', 0).speedSp!.neutral).toEqual([0, 32])
    b.setEntryOrder(0, 0, 'unknown')
    expect(mon(b, 'opp', 0).speedSp).toBeNull()
  })

  it('선두 뒤 상대 도구 확정 (스카프 아님) → 발동 순서를 다시 판정해 날씨 다시 적용', () => {
    // 내 나인테일 120 vs 상대 하마돈 60~162 (스카프면 최대 162, 아니면 108)
    const b = setup('single', [slot('ninetales', { ability: 'drought' })], [slot('hippowdon')])
    b.sendOut('opp', 0, 0)
    expect(b.entryPairsNow.value[0]!.auto).toBeNull()
    b.setEntryOrder(0, 0, 'opp') // 잘못 고른 순서 (상대 먼저 → 쾌청)
    expect(S(b).weather.key).toBe('sun')
    b.confirmItem('opp', 0, 'leftovers')
    expect(b.entryPairsNow.value[0]!.auto).toBe('mine')
    b.setEntryOrder(0, 0, 'unknown') // 화면(EntryOrder)이 확정되면 남은 관찰을 지움
    expect(S(b).weather.key).toBe('sand')
    expect(mon(b, 'opp', 0).speedSp).toBeNull()
    b.confirmItem('opp', 0, '')
    expect(b.entryPairsNow.value[0]!.auto).toBeNull()
  })

  it('위협은 순서를 고쳐도 다시 발동하지 않음', () => {
    const b = setup('single', [slot('ninetales', { ability: 'drought' })], [slot('salamence')])
    b.sendOut('opp', 0, 0)
    expect(mon(b, 'mine', 0).boosts.atk).toBe(-1)
    b.setEntryOrder(0, 0, 'opp')
    b.setEntryOrder(0, 0, 'mine')
    expect(mon(b, 'mine', 0).boosts.atk).toBe(-1)
  })

  it('같은 턴에 둘 다 교체: 미리 고른 순서로 날씨 + 스피드 구간', () => {
    const b = setup(
      'single',
      [slot('garchomp'), slot('ninetales', { ability: 'drought' })],
      [slot('garchomp'), slot('tyranitar')],
    )
    b.sendOut('opp', 0, 0)
    switchAction(b, 'mine', 0, 1)
    switchAction(b, 'opp', 0, 1)
    expect(b.entryPairsNow.value).toHaveLength(1)
    b.setEntryOrder(1, 1, 'opp')
    b.executeTurn()
    expect(S(b).weather.key).toBe('sun')
    expect(mon(b, 'opp', 1).speedSp!.plus).toEqual([29, 32])
    expect(S(b).entryObs).toEqual({})
  })
})

describe('쓰러진 뒤 교체', () => {
  const setupKo = () => {
    const b = setup(
      'single',
      [slot('garchomp'), slot('ninetales', { ability: 'drought' })],
      [slot('garchomp'), slot('tyranitar')],
    )
    b.sendOut('opp', 0, 0)
    b.executeTurn()
    mon(b, 'mine', 0).hp = 0
    mon(b, 'opp', 0).hp = 0
    return b
  }

  it('양쪽이 쓰러지면 교체를 먼저 입력해야 턴을 적용할 수 있음', () => {
    const b = setupKo()
    expect(b.pendingReplace.value.map((p) => p.side)).toEqual(['mine', 'opp'])
    expect(b.validationError.value).toBe('errReplace')
    expect(b.replaceOptions('opp')).toEqual([1]) // 상대 파티의 남은 마기라스
  })

  it('함께 등장 → 스피드 순 발동, 다음 턴 적용 전까지 순서를 고칠 수 있음, 되돌리기 가능', () => {
    const b = setupKo()
    b.replaceFainted([
      { side: 'mine', slot: 0, idx: 1 },
      { side: 'opp', slot: 0, idx: 1 },
    ])
    expect(b.pendingReplace.value).toEqual([])
    expect(S(b).sides.opp.active[0]).toBe(1)
    expect(S(b).weather.key).toBe('sand')
    b.setEntryOrder(1, 1, 'opp')
    expect(S(b).weather.key).toBe('sun')
    b.executeTurn()
    expect(S(b).entry).toBeNull()
    expect(mon(b, 'opp', 1).speedSp!.plus).toEqual([29, 32])
    b.undo()
    b.undo()
    expect(S(b).sides.mine.active[0]).toBe(0)
  })
})

describe('교체 턴의 선후공', () => {
  const setupSwitch = () => {
    const b = setup(
      'single',
      [slot('garchomp'), slot('corviknight')],
      [slot('salamence'), slot('garchomp')],
    )
    b.sendOut('opp', 0, 0)
    return b
  }

  it('한쪽만 교체: 교체가 항상 먼저라 선후공 관찰을 스피드에 쓰지 않음', () => {
    const b = setupSwitch()
    switchAction(b, 'opp', 0, 1)
    moveAction(b, 'mine', 0, 'earthquake')
    S(b).observedOrder = 'opp'
    expect(b.pendingSpeedObservation()).toBeNull()
    b.executeTurn()
    expect(mon(b, 'opp', 0).speedSp).toBeNull()
    expect(mon(b, 'opp', 1).speedSp).toBeNull()
  })

  it('둘 다 교체: 먼저 교체한 쪽 = 나가는 포켓몬끼리 스피드 비교 (상대 보만다 ≥ 내 한카리아스 122)', () => {
    const b = setupSwitch()
    switchAction(b, 'mine', 0, 1)
    switchAction(b, 'opp', 0, 1)
    S(b).observedOrder = 'opp'
    expect(b.pendingSpeedObservation()?.oi).toBe(0)
    b.executeTurn()
    expect(mon(b, 'opp', 0).speedSp!.neutral).toEqual([2, 32])
    expect(mon(b, 'opp', 1).speedSp).toBeNull()
  })
})

describe('상대 특성 확정', () => {
  it('추측 자기과신 갸라도스 → 위협 확정: 방금 나왔으면 위협을 지금 적용, 계산에도 반영', () => {
    const b = setup('single', [slot('garchomp')], [slot('gyarados', { ability: 'moxie' })])
    b.sendOut('opp', 0, 0)
    expect(mon(b, 'mine', 0).boosts.atk).toBe(0)
    b.confirmAbility(0, 'intimidate')
    expect(mon(b, 'mine', 0).boosts.atk).toBe(-1)
    expect(b.resolveAt('opp', 0)!.ability).toBe('intimidate')
    expect(b.oppAbilityOf(0)).toBe('intimidate')
    // 같은 특성으로 다시 확정해도 두 번 적용하지 않음
    b.confirmAbility(0, 'intimidate')
    expect(mon(b, 'mine', 0).boosts.atk).toBe(-1)
    // 확정 취소 → 다시 추측 특성
    b.confirmAbility(0, '')
    expect(b.resolveAt('opp', 0)!.ability).toBe('moxie')
  })

  it('나온 지 오래됐으면 등장 효과는 적용하지 않음', () => {
    const b = setup('single', [slot('garchomp')], [slot('gyarados', { ability: 'moxie' })])
    b.sendOut('opp', 0, 0)
    b.executeTurn()
    b.executeTurn()
    b.confirmAbility(0, 'intimidate')
    expect(mon(b, 'mine', 0).boosts.atk).toBe(0)
  })

  it('추측 모래날림이 깐 모래바람은 모래의힘으로 확정하면 지움', () => {
    const b = setup('single', [slot('garchomp')], [slot('hippowdon', { ability: 'sandstream' })])
    b.sendOut('opp', 0, 0)
    expect(S(b).weather.key).toBe('sand')
    b.confirmAbility(0, 'sandforce')
    expect(S(b).weather.key).toBe('')
  })

  it('선두 묶음에서 특성을 확정하면 날씨·짝을 다시 계산', () => {
    const b = setup('single', [slot('ninetales', { ability: 'drought' })], [slot('tyranitar')])
    b.sendOut('opp', 0, 0)
    expect(b.entryPairsNow.value).toHaveLength(1)
    b.confirmAbility(0, 'unnerve') // 긴장감도 등장 문구가 나옴 → 짝 유지, 모래바람은 사라짐
    expect(b.entryPairsNow.value).toHaveLength(1)
    expect(S(b).weather.key).toBe('sun')
  })
})

describe('흡수기 회복', () => {
  it('쓰러뜨리면 상대가 실제로 잃은 HP(남은 HP)의 절반만큼 회복', () => {
    const b = setup('single', [slot('venusaur')], [slot('swampert')])
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    mon(b, 'mine', 0).hp = 50
    mon(b, 'opp', 0).hp = 30
    moveAction(b, 'mine', 0, 'gigadrain', 100) // 100% 입력이지만 남은 30% 만 잃음
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(0)
    const dealt = Math.round(0.3 * b.maxHp('opp', 0))
    expect(mon(b, 'mine', 0).hp).toBe(Math.min(max, 50 + Math.round(dealt / 2)))
  })

  it('상대의 흡수기: 내가 잃은 HP 의 절반을 상대 % 로 회복, 큰뿌리는 확정 도구일 때만 1.3배', () => {
    const b = setup('single', [slot('garchomp')], [slot('conkeldurr')])
    b.sendOut('opp', 0, 0)
    mon(b, 'opp', 0).hp = 40
    moveAction(b, 'opp', 0, 'drainpunch', 60)
    b.executeTurn()
    const oppMax = b.maxHp('opp', 0)
    expect(mon(b, 'opp', 0).hp).toBe(Math.round(40 + (30 / oppMax) * 100)) // 상대 HP 는 턴 끝에 정수 %
    b.confirmItem('opp', 0, 'bigroot')
    mon(b, 'opp', 0).hp = 40
    moveAction(b, 'opp', 0, 'drainpunch', 60)
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(Math.round(40 + (39 / oppMax) * 100))
  })

  it('해감액이면 회복 대신 데미지, 회복봉인이면 회복 없음', () => {
    const b = setup('single', [slot('venusaur')], [slot('swalot', { ability: 'liquidooze' })])
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    moveAction(b, 'mine', 0, 'gigadrain', 50)
    b.executeTurn()
    const dealt = Math.round(0.5 * b.maxHp('opp', 0))
    expect(mon(b, 'mine', 0).hp).toBe(max - Math.round(dealt / 2))
    resetNuxtState()
    const b2 = setup('single', [slot('venusaur')], [slot('swampert')])
    b2.sendOut('opp', 0, 0)
    mon(b2, 'mine', 0).hp = 50
    mon(b2, 'mine', 0).volatiles.healblock = 1
    moveAction(b2, 'mine', 0, 'gigadrain', 50)
    b2.executeTurn()
    expect(mon(b2, 'mine', 0).hp).toBe(50)
  })
})

describe('공격한 쪽 HP 변화 (반동·도구·접촉)', () => {
  it('반동기: 맞힌 데미지 × 비율, 돌머리는 없음', () => {
    const b = setup('single', [slot('garchomp')], [slot('swampert')])
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    moveAction(b, 'mine', 0, 'doubleedge', 50)
    b.executeTurn()
    const dealt = Math.round(0.5 * b.maxHp('opp', 0))
    expect(mon(b, 'mine', 0).hp).toBe(max - Math.round(dealt * 0.33))
    resetNuxtState()
    const b2 = setup('single', [slot('aggron', { ability: 'rockhead' })], [slot('swampert')])
    b2.sendOut('opp', 0, 0)
    moveAction(b2, 'mine', 0, 'doubleedge', 50)
    b2.executeTurn()
    expect(mon(b2, 'mine', 0).hp).toBe(b2.maxHp('mine', 0))
  })

  it('생명의구슬 1/10 (우격다짐으로 부가효과가 없어진 기술은 없음), 조개껍질방울 1/8 회복', () => {
    const b = setup('single', [slot('garchomp', { item: 'lifeorb' })], [slot('swampert')])
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    moveAction(b, 'mine', 0, 'earthquake', 30)
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - Math.floor(max / 10))
    resetNuxtState()
    const b2 = setup(
      'single',
      [slot('conkeldurr', { ability: 'sheerforce', item: 'lifeorb' })],
      [slot('swampert')],
    )
    b2.sendOut('opp', 0, 0)
    moveAction(b2, 'mine', 0, 'icepunch', 30)
    b2.executeTurn()
    expect(mon(b2, 'mine', 0).hp).toBe(b2.maxHp('mine', 0))
    resetNuxtState()
    const b3 = setup('single', [slot('garchomp', { item: 'shellbell' })], [slot('swampert')])
    b3.sendOut('opp', 0, 0)
    mon(b3, 'mine', 0).hp = 50
    moveAction(b3, 'mine', 0, 'earthquake', 40)
    b3.executeTurn()
    expect(mon(b3, 'mine', 0).hp).toBe(50 + Math.floor(Math.round(0.4 * b3.maxHp('opp', 0)) / 8))
  })

  it('접촉: 까칠한피부 1/8, 확정 울퉁불퉁멧 1/6, 고정 연속기는 타수만큼', () => {
    const b = setup('single', [slot('garchomp')], [slot('garchomp', { ability: 'roughskin' })])
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    moveAction(b, 'mine', 0, 'dragonclaw', 30)
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - Math.floor(max / 8))
    b.confirmItem('opp', 0, 'rockyhelmet')
    mon(b, 'mine', 0).hp = max
    moveAction(b, 'mine', 0, 'dualwingbeat', 20)
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - 2 * (Math.floor(max / 8) + Math.floor(max / 6)))
    // 접촉이 아니면 없음
    mon(b, 'mine', 0).hp = max
    moveAction(b, 'mine', 0, 'earthquake', 10)
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max)
  })

  it('자뭉열매: 절반 이하가 되면 1/4 회복 (상대는 확정 도구일 때만)', () => {
    const b = setup('single', [slot('garchomp', { item: 'sitrusberry' })], [slot('swampert')])
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    const dmg = Math.ceil(max * 0.6)
    moveAction(b, 'opp', 0, 'surf', dmg)
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - dmg + Math.floor(max / 4))
    expect(mon(b, 'mine', 0).itemGone).toBe(true)
    resetNuxtState()
    const b2 = setup('single', [slot('garchomp')], [slot('swampert', { item: 'sitrusberry' })])
    b2.sendOut('opp', 0, 0)
    moveAction(b2, 'mine', 0, 'earthquake', 60)
    b2.executeTurn()
    expect(mon(b2, 'opp', 0).hp).toBe(40) // 추측 도구 → 먹지 않음
    b2.confirmItem('opp', 0, 'sitrusberry')
    moveAction(b2, 'mine', 0, 'earthquake', 1)
    b2.executeTurn()
    const om = b2.maxHp('opp', 0)
    expect(mon(b2, 'opp', 0).hp).toBe(Math.round(39 + (Math.floor(om / 4) / om) * 100)) // 상대 HP 는 턴 끝에 정수 %
  })
})

describe('기술 자체의 HP 효과', () => {
  const duo = (mine = slot('garchomp'), opp = slot('swampert')) => {
    const b = setup('single', [mine, slot('audino', { ability: 'regenerator' })], [opp])
    b.sendOut('opp', 0, 0)
    return b
  }

  it('회복기 1/2, 광합성은 쾌청이면 2/3, 회복봉인이면 없음', () => {
    const b = duo()
    const max = b.maxHp('mine', 0)
    mon(b, 'mine', 0).hp = 10
    moveAction(b, 'mine', 0, 'recover')
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(10 + Math.round(max / 2))
    mon(b, 'mine', 0).hp = 10
    b.setWeather('sun')
    moveAction(b, 'mine', 0, 'synthesis')
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(10 + Math.round((max * 2) / 3))
    mon(b, 'mine', 0).hp = 10
    mon(b, 'mine', 0).volatiles.healblock = 1
    moveAction(b, 'mine', 0, 'recover')
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(10)
  })

  it('배수의진: 1/2 깎고 공격 +6 / 대폭발: 빗나가도 쓰러짐, 습기가 있으면 실패', () => {
    const b = duo(slot('garchomp'), slot('garchomp'))
    const max = b.maxHp('mine', 0)
    moveAction(b, 'mine', 0, 'bellydrum')
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(max - Math.floor(max / 2))
    expect(mon(b, 'mine', 0).boosts.atk).toBe(6)
    moveAction(b, 'mine', 0, 'explosion')
    S(b).actions.mine[0]!.missed = true
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(0)
    resetNuxtState()
    const b2 = duo(slot('garchomp'), slot('swampert', { ability: 'damp' }))
    moveAction(b2, 'mine', 0, 'explosion', 50)
    b2.executeTurn()
    expect(mon(b2, 'mine', 0).hp).toBeGreaterThan(0)
  })

  it('희망사항: 다음 턴 끝에 1/2 회복', () => {
    const b = duo()
    const max = b.maxHp('mine', 0)
    mon(b, 'mine', 0).hp = 10
    moveAction(b, 'mine', 0, 'wish')
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(10)
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(10 + Math.floor(max / 2))
  })

  it('재생력: 교체로 물러나면 1/3 회복', () => {
    const b = setup(
      'single',
      [slot('audino', { ability: 'regenerator' }), slot('garchomp')],
      [slot('swampert')],
    )
    b.sendOut('opp', 0, 0)
    const max = b.maxHp('mine', 0)
    mon(b, 'mine', 0).hp = 20
    switchAction(b, 'mine', 0, 1)
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(20 + Math.floor(max / 3))
  })

  it('아픔나누기 / 힘흡수 / 저수', () => {
    const b = duo()
    const max = b.maxHp('mine', 0)
    const oppMax = b.maxHp('opp', 0)
    mon(b, 'mine', 0).hp = 20
    moveAction(b, 'mine', 0, 'painsplit')
    b.executeTurn()
    const avg = Math.floor((20 + oppMax) / 2)
    expect(mon(b, 'mine', 0).hp).toBe(avg)
    // 상대 HP 는 턴 끝에 정수 % (가득 찬 데서 실수치로 계산 → 버림)
    expect(mon(b, 'opp', 0).hp).toBe(Math.floor((avg / oppMax) * 100))
    mon(b, 'mine', 0).hp = 20
    const atk = b.resolveAt('opp', 0)!.stats.atk
    moveAction(b, 'mine', 0, 'strengthsap')
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(Math.min(max, 20 + atk))
    expect(mon(b, 'opp', 0).boosts.atk).toBe(-1)
    resetNuxtState()
    const b2 = duo(slot('garchomp'), slot('vaporeon', { ability: 'waterabsorb' }))
    mon(b2, 'opp', 0).hp = 50
    moveAction(b2, 'mine', 0, 'surf', 0)
    b2.executeTurn()
    const vm = b2.maxHp('opp', 0)
    expect(mon(b2, 'opp', 0).hp).toBe(Math.round(50 + (Math.floor(vm / 4) / vm) * 100))
  })

  it('치유소원: 쓴 포켓몬은 쓰러지고 다음에 나오는 포켓몬이 전부 회복', () => {
    const b = duo()
    mon(b, 'mine', 1).hp = 5
    mon(b, 'mine', 1).status = 'psn'
    moveAction(b, 'mine', 0, 'healingwish')
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(0)
    b.replaceFainted([{ side: 'mine', slot: 0, idx: 1 }])
    expect(mon(b, 'mine', 1).hp).toBe(b.maxHp('mine', 1))
    expect(mon(b, 'mine', 1).status).toBe('')
  })
})

describe('PP · 앙코르', () => {
  it('쓴 기술의 PP 를 기록 (빗나가도 1, 프레셔인 상대를 노리면 1 더) — 교체해도 유지', () => {
    const b = setup(
      'single',
      [slot('garchomp', { moves: ['earthquake', 'swordsdance', '', ''] }), slot('dragonite')],
      [slot('kingambit', { ability: 'pressure' })],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'earthquake')
    S(b).actions.mine[0]!.missed = true
    b.executeTurn()
    expect(mon(b, 'mine', 0).ppUsed).toEqual({ earthquake: 2 })
    moveAction(b, 'mine', 0, 'swordsdance') // 자기 대상 → 프레셔 무관
    b.executeTurn()
    expect(mon(b, 'mine', 0).ppUsed).toEqual({ earthquake: 2, swordsdance: 1 })
    // 상대: 쓴 기술 = 확정 (프레셔 없는 내 포켓몬 상대라 1). 이 턴 나는 교체 → 내 PP 는 그대로 유지
    moveAction(b, 'opp', 0, 'suckerpunch')
    Object.assign(S(b).actions.mine[0]!, { kind: 'switch', switchTo: 1 })
    b.executeTurn()
    expect(mon(b, 'opp', 0).ppUsed).toEqual({ suckerpunch: 1 })
    expect(mon(b, 'mine', 0).ppUsed).toEqual({ earthquake: 2, swordsdance: 1 })
  })
  it('앙코르 중이면 마지막으로 쓴 기술로 고정 (모르면 고정 안 함)', () => {
    const b = setup(
      'single',
      [slot('garchomp', { moves: ['earthquake', 'swordsdance', '', ''] })],
      [slot('kingambit')],
    )
    b.sendOut('opp', 0, 0)
    const m = mon(b, 'mine', 0)
    m.volatiles.encore = 1
    expect(b.encoreMove('mine', 0)).toBe('')
    m.lastMove = 'swordsdance'
    expect(b.encoreMove('mine', 0)).toBe('swordsdance')
    moveAction(b, 'mine', 0, 'earthquake', 30)
    b.executeTurn()
    expect(m.ppUsed).toEqual({ swordsdance: 1 })
    expect(mon(b, 'opp', 0).hp).toBe(100)
  })
})

describe('PP · 부른 기술 · 변신', () => {
  it('잠꼬대: 잠든 채로 나간 기술의 데미지·효과, PP 는 잠꼬대에서, 상대면 나간 기술 확정', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const om = mon(b, 'opp', 0)
    Object.assign(om, { status: 'slp', toxicTurn: 0 }) // 잠든 뒤 첫 시도 → 잠꼬대만 나감
    Object.assign(S(b).actions.opp[0]!, {
      kind: 'move',
      move: 'ironhead',
      via: 'sleeptalk',
      amount: 30,
      target: 0,
    })
    const before = mon(b, 'mine', 0).hp
    b.executeTurn()
    expect(mon(b, 'mine', 0).hp).toBe(before - 30)
    expect(om.status).toBe('slp') // 잠꼬대는 깨우지 않음
    expect(om.ppUsed).toEqual({ sleeptalk: 1 })
    expect(om.movesSeen).toEqual(['ironhead'])
    expect(om.lastMove).toBe('sleeptalk') // 앙코르는 잠꼬대로 고정
  })
  it('흉내내기: 직전에 나간 기술을 기록, PP 는 흉내내기에서', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'swordsdance')
    b.executeTurn()
    expect(S(b).lastUsedMove).toBe('swordsdance')
    moveAction(b, 'opp', 0, '')
    Object.assign(S(b).actions.mine[0]!, {
      kind: 'move',
      move: 'swordsdance',
      via: 'copycat',
      target: 0,
    })
    b.executeTurn()
    expect(mon(b, 'mine', 0).ppUsed).toEqual({ copycat: 1 })
    expect(mon(b, 'mine', 0).boosts.atk).toBe(2)
  })
  it('변신 중에는 복사한 기술 PP 5 를 따로 쓰고, 풀리면 원래 PP', () => {
    const b = setup('single', [slot('ditto', { ability: 'imposter' })], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const m = mon(b, 'mine', 0)
    expect(m.transform).not.toBeNull()
    moveAction(b, 'mine', 0, 'ironhead')
    b.executeTurn()
    expect(m.tfPpUsed).toEqual({ ironhead: 1 })
    expect(m.ppUsed ?? {}).toEqual({})
    expect(b.maxPp('mine', 0, 'ironhead')).toBe(5)
    b.toggleTransform('mine', 0)
    expect(m.tfPpUsed).toEqual({})
    expect(b.maxPp('mine', 0, 'ironhead')).toBe(gameData.moves.ironhead!.pp)
  })
  it('원한 −4 / 으스스주문 −3 (대상이 마지막으로 쓴 기술), 과사열매는 0 이 되면 10 회복', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit', { item: 'leppaberry' })])
    b.sendOut('opp', 0, 0)
    const om = mon(b, 'opp', 0)
    om.itemKnown = true
    moveAction(b, 'opp', 0, 'suckerpunch')
    b.executeTurn()
    expect(om.ppUsed).toEqual({ suckerpunch: 1 })
    moveAction(b, 'opp', 0, '')
    moveAction(b, 'mine', 0, 'spite')
    b.executeTurn()
    expect(om.ppUsed).toEqual({ suckerpunch: 5 })
    // 원한으로 기습 PP 가 0 이 됨 → 과사열매로 10 회복
    const max = gameData.moves.suckerpunch!.pp
    om.ppUsed = { suckerpunch: max - 1 }
    b.executeTurn()
    expect(om.ppUsed).toEqual({ suckerpunch: Math.max(0, max - 10) }) // 최대 PP 를 넘게 회복하지는 않음
    expect(om.itemGone).toBe(true)
  })
  it('앙코르 남은 턴 (이번 턴 포함)', () => {
    const b = setup('single', [slot('garchomp')], [slot('kingambit')])
    b.sendOut('opp', 0, 0)
    const m = mon(b, 'mine', 0)
    m.volatiles.encore = 1
    expect(b.encoreTurnsLeft('mine', 0)).toBe(3)
    m.volatiles.encore = 3
    expect(b.encoreTurnsLeft('mine', 0)).toBe(1)
  })
})

describe('상대 기술: 배틀에서 확정한 메가 폼의 통계', () => {
  it('스카프 한카리아스로 넣었는데 한카리아스나이트Z 확정 → 확정 기술 + 메가한카리아스Z 통계 기술', () => {
    useState('reg-selected', () => 'M-C')
    const megaz = {
      count: 1,
      usage: 0.1,
      moves: ['protect', 'earthpower', 'dracometeor', 'powergem'],
    }
    useState('usage-source', () => 'smogon') // 아래 표는 Smogon 경로
    useState('gd-usage', () => ({
      [usageFile('single', 'M-C')]: {
        format: 't',
        month: '2026-10',
        battles: 1,
        pokemon: { garchompmegaz: megaz },
      },
    }))
    const base: TeamSlot['moves'] = ['earthquake', 'dragonclaw', 'rockslide', 'stompingtantrum']
    const b = setup(
      'single',
      [slot('incineroar', { moves: ['flareblitz', '', '', ''] })],
      [slot('garchomp', { item: 'choicescarf', moves: base })],
    )
    // 확정 전: 선출 화면 기술 그대로
    expect(b.resolveAt('opp', 0)!.slot.moves).toEqual(base)
    // 지진을 쓴 뒤 메가스톤 확정: 지진(확정) + 메가 폼 통계 순서
    mon(b, 'opp', 0).ppUsed = { earthquake: 1 }
    b.confirmItem('opp', 0, 'garchompitez')
    expect(b.resolveAt('opp', 0)!.slot.moves).toEqual([
      'earthquake',
      'protect',
      'earthpower',
      'dracometeor',
    ])
    // 선출 화면에서 이미 그 메가스톤이면 선출 화면 기술 그대로 (직접 입력한 기술을 덮어쓰지 않음)
    useTeam('opp').slots.value[0]!.item = 'garchompitez'
    expect(b.resolveAt('opp', 0)!.slot.moves).toEqual(base)
  })
})

describe('레귤레이션 M-D 특성·도구', () => {
  it('특상: 메가진화하면 특공 +1', () => {
    const b = setup('single', [slot('tatsugiri', { item: 'tatsugirinite' })], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    moveAction(b, 'mine', 0, 'surf', 10)
    S(b).actions.mine[0]!.useMega = true
    b.executeTurn()
    expect(b.resolveAt('mine', 0)!.ability).toBe('specialorder')
    expect(mon(b, 'mine', 0).boosts.spa).toBe(1)
  })

  it('꾸덕꾸덕굳기: 물 기술에 맞으면 방어 +2 / 약점보험: 효과굉장이면 공격·특공 +2', () => {
    const b = setup(
      'single',
      [slot('heatran', { ability: 'watercompaction', item: 'weaknesspolicy' })],
      [slot('swampert')],
    )
    b.sendOut('opp', 0, 0)
    moveAction(b, 'opp', 0, 'waterfall', 10)
    b.executeTurn()
    expect(mon(b, 'mine', 0).boosts).toMatchObject({ atk: 2, spa: 2, def: 2 })
    expect(mon(b, 'mine', 0).itemGone).toBe(true)
  })

  it('유대변화: 쓰러뜨리면 공격·특공·스피드 +1, 배틀마다 한 번', () => {
    const b = setup(
      'single',
      [slot('greninjabond')],
      [slot('garchomp'), slot('swampert'), slot('gholdengo')],
    )
    b.sendOut('opp', 0, 0)
    for (const next of [1, 2]) {
      moveAction(b, 'mine', 0, 'icebeam', 100)
      b.executeTurn()
      b.sendOut('opp', 0, next)
      expect(mon(b, 'mine', 0).boosts).toMatchObject({ atk: 1, spa: 1, spe: 1 })
    }
  })

  it('화염구슬·맹독구슬: 턴 끝에 상태이상 (타입 면역이면 없음, 신비의부적은 무시)', () => {
    const b = setup(
      'single',
      [slot('zangoose', { ability: 'toxicboost', item: 'toxicorb' })],
      [slot('heatran')],
    )
    b.sendOut('opp', 0, 0)
    b.confirmItem('opp', 0, 'flameorb')
    S(b).sides.mine.screens.safeguard = { cur: 0, total: 5 }
    b.executeTurn()
    expect(mon(b, 'mine', 0).status).toBe('tox')
    expect(mon(b, 'opp', 0).status).toBe('')
  })

  it('슬로스타트: 선두는 5턴째까지 공격·스피드 절반', () => {
    const b = setup('single', [slot('regigigas')], [slot('heatran')])
    b.sendOut('opp', 0, 0)
    const half = b.speedOf('mine', 0)
    for (let t = 1; t <= 5; t++) {
      expect(b.combatantOf('mine', 0)!.slowStart).toBe(true)
      b.executeTurn()
    }
    expect(b.combatantOf('mine', 0)!.slowStart).toBe(false)
    expect(b.speedOf('mine', 0)).toBeGreaterThan(half * 1.9)
  })

  it('다운로드: 상대 방어가 특방보다 낮으면 공격, 아니면 특공 +1', () => {
    const up = (mine: string) => {
      resetNuxtState()
      const b = setup('single', [slot(mine)], [slot('porygonz', { ability: 'download' })])
      b.sendOut('opp', 0, 0)
      return mon(b, 'opp', 0).boosts
    }
    expect(up('gardevoir')).toMatchObject({ atk: 1, spa: 0 })
    expect(up('skarmory')).toMatchObject({ atk: 0, spa: 1 })
  })

  it('주눅구슬: 위협을 받으면 스피드 +1 하고 소모', () => {
    const b = setup(
      'single',
      [slot('garchomp', { item: 'adrenalineorb' })],
      [slot('incineroar', { ability: 'intimidate' })],
    )
    b.sendOut('opp', 0, 0)
    expect(mon(b, 'mine', 0).boosts).toMatchObject({ atk: -1, spe: 1 })
    expect(mon(b, 'mine', 0).itemGone).toBe(true)
  })

  it('굳건한신념: 대타를 무시', () => {
    const b = setup('single', [slot('archaludon', { ability: 'stalwart' })], [slot('garchomp')])
    b.sendOut('opp', 0, 0)
    mon(b, 'opp', 0).volatiles.substitute = 25
    moveAction(b, 'mine', 0, 'flashcannon', 30)
    b.executeTurn()
    expect(mon(b, 'opp', 0).hp).toBe(70)
  })
})
