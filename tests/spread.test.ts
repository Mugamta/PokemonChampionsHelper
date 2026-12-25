// tests/spread.test.ts — 더블에서 여러 대상에게 가는 기술: 변화기 (실뿜기·목화포자·달콤한향기 / 흔들흔들댄스·부식가스는 아군도),
// 사이코필드의 와이드포스, 아군도 맞히는 공격기의 부가효과 (땅고르기·방전 등)
// 기준: Showdown champions getMoveTargets (allAdjacentFoes / allAdjacent), 매직미러 onTryHit

import { gameData, resetNuxtState, slot } from './nuxt-env'
import { beforeEach, describe, expect, it } from 'vitest'
import { useBattle } from '../composables/useBattle'
import { useBattleAnalysis } from '../composables/useBattleAnalysis'
import { PICK_COUNT, useEntry, type BattleMode } from '../composables/useEntry'
import { useTeam } from '../composables/useTeam'
import type { ActionState, BattleSide } from '../utils/battleState'
import { hitsAllFoes, isSpreadMove } from '../utils/damage'
import { emptySlot, type TeamSlot } from '../utils/types'

const pad6 = (s: TeamSlot[]) => [...s, ...Array.from({ length: 6 - s.length }, emptySlot)]
function setup(mine: TeamSlot[], opp: TeamSlot[], mode: BattleMode = 'double') {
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
const spe = (b: Battle, side: BattleSide) => [0, 1].map((i) => mon(b, side, i).boosts.spe)
const dizzy = (b: Battle, side: BattleSide) =>
  [0, 1].map((i) => !!mon(b, side, i).volatiles.confusion)

const chomp = slot('garchomp')
const scizor = slot('scizor')
const king = slot('kingambit', { ability: 'supremeoverlord' })
const gyara = slot('gyarados', { ability: 'moxie' }) // 위협이 섞이지 않게
// 내 왼쪽 포켓몬이 상대 둘 앞에서 move 를 씀
const cast = (
  move: string,
  opp: TeamSlot[] = [chomp, king],
  x: Partial<ActionState> = {},
  mine: TeamSlot[] = [gyara, scizor],
  before?: (b: Battle) => void,
) => {
  const b = setup([...mine, slot('dragonite'), slot('incineroar')], opp)
  before?.(b)
  plan(b, 'mine', move, x)
  b.executeTurn()
  return b
}

beforeEach(() => resetNuxtState())

describe('더블: 상대 둘에게 가는 변화기', () => {
  it('데미지가 줄어드는 광역기와 대상 판정은 따로', () => {
    const m = (id: string) => gameData.moves[id]
    expect([isSpreadMove(m('stringshot')), hitsAllFoes(m('stringshot'))]).toEqual([false, true])
    expect([isSpreadMove(m('earthquake')), hitsAllFoes(m('earthquake'))]).toEqual([true, true])
    expect(hitsAllFoes(m('thunderwave'))).toBe(false)
  })
  it('실뿜기·목화포자·달콤한향기: 어느 칸을 골라도 둘 다 −2, 아군은 아님', () => {
    for (const target of [0, 1]) {
      const b = cast('stringshot', undefined, { target })
      expect(spe(b, 'opp')).toEqual([-2, -2])
      expect(spe(b, 'mine')).toEqual([0, 0])
    }
    expect(spe(cast('cottonspore'), 'opp')).toEqual([-2, -2])
    const b = cast('sweetscent')
    expect([0, 1].map((i) => mon(b, 'opp', i).boosts.evasion)).toEqual([-2, -2])
  })
  it('상대가 내 둘에게 써도 같음, 한 대상 변화기는 그대로 하나', () => {
    const b = setup([gyara, scizor], [chomp, king])
    plan(b, 'opp', 'stringshot', { target: 1 })
    b.executeTurn()
    expect(spe(b, 'mine')).toEqual([-2, -2])
    const c = cast('thunderwave', [gyara, king], { target: 1 })
    expect([mon(c, 'opp', 0).status, mon(c, 'opp', 1).status]).toEqual(['', 'par'])
  })
  it('싱글은 그대로', () => {
    const b = setup([gyara, scizor], [chomp, king], 'single')
    plan(b, 'mine', 'stringshot')
    b.executeTurn()
    expect(spe(b, 'opp')).toEqual([-2, 0])
  })
  it('빗나감·실패면 둘 다 없음', () => {
    expect(spe(cast('stringshot', undefined, { missed: true }), 'opp')).toEqual([0, 0])
  })
  it('통하지 않는 상대·대타·방어는 상대마다 따로', () => {
    // 가루 → 풀 타입, 초식 → 공격 +1
    expect(spe(cast('cottonspore', [chomp, slot('venusaur')]), 'opp')).toEqual([-2, 0])
    expect(spe(cast('cottonspore', [slot('venusaur'), chomp]), 'opp')).toEqual([0, -2])
    const sap = cast('cottonspore', [chomp, slot('goodra', { ability: 'sapsipper' })])
    expect([mon(sap, 'opp', 1).boosts.spe, mon(sap, 'opp', 1).boosts.atk]).toEqual([0, 1])
    const sub = cast('stringshot', undefined, {}, undefined, (b) => {
      mon(b, 'opp', 1).volatiles.substitute = 25
    })
    expect(spe(sub, 'opp')).toEqual([-2, 0])
    for (const at of [0, 1]) {
      const b = cast('stringshot', undefined, {}, undefined, (x) =>
        plan(x, 'opp', 'protect', {}, at),
      )
      expect(spe(b, 'opp')).toEqual(at ? [-2, 0] : [0, -2])
    }
    const wide = cast('stringshot', undefined, {}, undefined, (x) =>
      plan(x, 'opp', 'wideguard', {}, 1),
    )
    expect(spe(wide, 'opp')).toEqual([0, 0])
  })
  it('오기: 떨어진 쪽만 공격 +2', () => {
    const b = cast('stringshot', [chomp, slot('kingambit', { ability: 'defiant' })])
    expect([0, 1].map((i) => mon(b, 'opp', i).boosts.atk)).toEqual([0, 2])
  })
  it('매직미러: 다른 상대는 그대로 걸리고, 되돌아온 것은 내 필드 둘 다 받음', () => {
    const b = cast('stringshot', [chomp, slot('hatterene', { ability: 'magicbounce' })])
    expect(spe(b, 'opp')).toEqual([-2, 0])
    expect(spe(b, 'mine')).toEqual([-2, -2])
    // 한 대상 변화기는 쓴 쪽만
    const c = cast('charm', [slot('hatterene', { ability: 'magicbounce' }), chomp])
    expect([0, 1].map((i) => mon(c, 'mine', i).boosts.atk)).toEqual([-2, 0])
  })
  it('프레셔는 노린 칸이 아니어도 PP 1 더', () => {
    const spent = (opp: TeamSlot[]) => {
      const b = cast('stringshot', opp)
      return mon(b, 'mine').ppUsed?.stringshot
    }
    const press = slot('corviknight', { ability: 'pressure' })
    expect([spent([chomp, scizor]), spent([chomp, press])]).toEqual([1, 2])
  })
  it('이미 쓰러진 칸은 빼고 남은 상대에게', () => {
    const b = cast('stringshot', undefined, {}, undefined, (x) => {
      mon(x, 'opp', 0).hp = 0
    })
    expect(spe(b, 'opp')).toEqual([0, -2])
  })
})

describe('더블: 아군에게도 가는 변화기', () => {
  it('흔들흔들댄스: 상대 둘 + 아군이 혼란 (마이페이스·방어한 아군 제외), 쓴 쪽은 아님', () => {
    const b = cast('teeterdance')
    expect(dizzy(b, 'opp')).toEqual([true, true])
    expect(dizzy(b, 'mine')).toEqual([false, true])
    const calm = cast('teeterdance', undefined, {}, [
      gyara,
      slot('slowbro', { ability: 'owntempo' }),
    ])
    expect(dizzy(calm, 'mine')).toEqual([false, false])
    const safe = cast('teeterdance', undefined, {}, undefined, (x) =>
      plan(x, 'mine', 'protect', {}, 1),
    )
    expect(dizzy(safe, 'opp')).toEqual([true, true])
    expect(dizzy(safe, 'mine')).toEqual([false, false])
    expect(dizzy(cast('teeterdance', undefined, { missed: true }), 'mine')).toEqual([false, false])
  })
  it('부식가스: 상대 둘과 아군의 도구 (점착 제외)', () => {
    const held = (id: string, ability?: string) =>
      slot(id, { item: 'leftovers', ...(ability ? { ability } : {}) })
    const known = (x: Battle) =>
      [0, 1].forEach((i) => Object.assign(mon(x, 'opp', i), { item: 'leftovers', itemKnown: true }))
    const mine = [held('gyarados'), held('scizor')]
    const b = cast('corrosivegas', [chomp, king], {}, mine, known)
    expect([0, 1].map((i) => !!mon(b, 'opp', i).itemGone)).toEqual([true, true])
    expect([0, 1].map((i) => !!mon(b, 'mine', i).itemGone)).toEqual([false, true])
    const sticky = [chomp, slot('swalot', { ability: 'stickyhold' })]
    const c = cast('corrosivegas', sticky, {}, mine, known)
    expect([0, 1].map((i) => !!mon(c, 'opp', i).itemGone)).toEqual([true, false])
  })
})

// ── 와이드포스 (사이코필드) ─────────────
describe('더블: 사이코필드의 와이드포스는 상대 둘 다', () => {
  const lele = slot('hatterene', { ability: 'healer' })
  const psychic = (b: Battle) => Object.assign(S(b).terrain, { key: 'psychic', cur: 0, total: 5 })
  const force = (x: Partial<ActionState> = {}): Partial<ActionState> => ({
    amount: 20,
    amount2: 30,
    ...x,
  })
  const hps = (b: Battle) => [0, 1].map((i) => mon(b, 'opp', i).hp)
  const foes = [chomp, scizor]
  it('필드가 있으면 두 칸에 데미지, 없거나 떠 있으면 노린 칸만', () => {
    expect(hps(cast('expandingforce', foes, force(), [lele, scizor]))).toEqual([80, 100])
    expect(hps(cast('expandingforce', foes, force(), [lele, scizor], psychic))).toEqual([80, 70])
    const air = slot('hatterene', { ability: 'healer', item: 'airballoon' })
    expect(hps(cast('expandingforce', foes, force(), [air, scizor], psychic))).toEqual([80, 100])
  })
  it('아군의 교체기로 사이코메이커가 나오면 인식, 무효라 물러나지 못하면 아님', () => {
    const both = (target: number) => {
      const jolt = slot('jolteon')
      const b = setup([lele, jolt, slot('indeedee', { ability: 'psychicsurge' })], foes)
      plan(b, 'mine', 'expandingforce', force())
      plan(b, 'mine', 'voltswitch', { target, selfSwitch: 2 }, 1)
      return b.hitsBoth('mine', 0)
    }
    // 핫삼에게는 맞고, 한카리아스(땅)에게는 무효
    expect([both(1), both(0)]).toEqual([true, false])
  })
  it('같은 턴에 사이코메이커가 나오거나 아군이 먼저 필드를 깔아도 인식 (입력 전 예상도)', () => {
    const b = setup([lele, scizor, slot('indeedee', { ability: 'psychicsurge' })], foes)
    plan(b, 'mine', 'expandingforce', force())
    expect(b.hitsBoth('mine', 0)).toBe(false)
    Object.assign(S(b).actions.mine[1]!, { kind: 'switch', switchTo: 2 })
    expect(b.hitsBoth('mine', 0)).toBe(true)
    b.executeTurn()
    expect(hps(b)).toEqual([80, 70])

    const c = setup([lele, slot('alakazam')], foes)
    plan(c, 'mine', 'expandingforce', force())
    plan(c, 'mine', 'psychicterrain', {}, 1) // 후딘이 더 빠름
    expect(c.hitsBoth('mine', 0)).toBe(true)
    S(c).actions.mine[1]!.missed = true
    expect(c.hitsBoth('mine', 0)).toBe(false)
  })
  it('싱글이면 사이코필드여도 하나', () => {
    const b = setup([lele, scizor], foes, 'single')
    psychic(b)
    plan(b, 'mine', 'expandingforce', force())
    expect(b.hitsBoth('mine', 0)).toBe(false)
  })
  it('두 번째 데미지 미입력 안내, 와이드가드에 둘 다 막힘, 한쪽만 방어하면 다른 쪽은 맞음', () => {
    const b = setup([lele, scizor], foes)
    psychic(b)
    plan(b, 'mine', 'expandingforce', { amount: 20 })
    plan(b, 'opp', 'swordsdance')
    const missing = () =>
      useBattleAnalysis(b).missingInputs.value.filter(
        (m) => m.what === 'amount' && m.side === 'mine',
      )
    expect(missing().map((m) => m.target)).toEqual([1])
    plan(b, 'opp', 'wideguard', {}, 1)
    expect(missing()).toEqual([])
    expect([b.guarded('mine', 0, 'opp', 0), b.guarded('mine', 0, 'opp', 1)]).toEqual([true, true])
    plan(b, 'opp', 'protect', {}, 1)
    Object.assign(S(b).actions.mine[0]!, force())
    b.executeTurn()
    expect(hps(b)).toEqual([80, 100])
  })
  it('예상 데미지는 0.75배 (상대가 하나 남으면 아님)', () => {
    const b = setup([lele, scizor], foes)
    psychic(b)
    plan(b, 'mine', 'expandingforce')
    const spread = () => b.actionOpts('mine', 0, 0, 'expandingforce', b.turnOrder()).spread
    expect(spread()).toBe(true)
    mon(b, 'opp', 1).hp = 0
    expect(spread()).toBe(false)
  })
})

// ── 아군도 맞히는 공격기의 부가효과 ─────────────
describe('더블: 아군도 맞히는 공격기의 부가효과', () => {
  const hit = (x: Partial<ActionState> = {}): Partial<ActionState> => ({
    amount: 20,
    amount2: 20,
    allyAmount: 10,
    ...x,
  })
  const ground = [chomp, king]
  const quake = (ally: TeamSlot, x: Partial<ActionState> = {}, before?: (b: Battle) => void) =>
    mon(cast('bulldoze', ground, hit(x), [slot('hippowdon'), ally], before), 'mine', 1).boosts
  it('땅고르기: 상대 둘과 아군 스피드 −1, 데미지를 비워 둬도 (0 이면 안 맞음)', () => {
    const b = cast('bulldoze', ground, hit(), [slot('hippowdon'), scizor])
    expect(spe(b, 'opp')).toEqual([-1, -1])
    expect(spe(b, 'mine')).toEqual([0, -1])
    expect(quake(scizor, { allyAmount: null }).spe).toBe(-1)
    expect(quake(scizor, { allyAmount: 0 }).spe).toBe(0)
  })
  it('무효(비행)·텔레파시·방어·인분·대타면 없음', () => {
    expect(quake(gyara).spe).toBe(0)
    expect(quake(slot('gardevoir', { ability: 'telepathy' })).spe).toBe(0)
    expect(quake(scizor, {}, (b) => plan(b, 'mine', 'protect', {}, 1)).spe).toBe(0)
    expect(quake(scizor, {}, (b) => (mon(b, 'mine', 1).volatiles.substitute = 20)).spe).toBe(0)
  })
  it('상대 둘이 무효여도 아군에게는 생김, 아군이 떨어뜨린 것이라 오기는 발동 안 함', () => {
    const b = cast('bulldoze', [gyara, slot('dragonite')], hit({ amount: null, amount2: null }), [
      slot('hippowdon'),
      slot('kingambit', { ability: 'defiant' }),
    ])
    expect(spe(b, 'opp')).toEqual([0, 0])
    expect([mon(b, 'mine', 1).boosts.spe, mon(b, 'mine', 1).boosts.atk]).toEqual([-1, 0])
  })
  it('방전·분연: 체크하면 아군도 마비·화상 (걸릴 수 있을 때만), 상대 쪽 체크와 따로', () => {
    const par = cast(
      'discharge',
      [king, scizor],
      hit({ inflicts: ['par'], inflictsAlly: ['par'] }),
      [slot('hippowdon'), gyara],
    )
    expect([mon(par, 'opp', 0).status, mon(par, 'opp', 1).status]).toEqual(['par', ''])
    expect([mon(par, 'mine', 0).status, mon(par, 'mine', 1).status]).toEqual(['', 'par'])
    const burn = (ally: TeamSlot) =>
      mon(
        cast('lavaplume', [king, scizor], hit({ inflictsAlly: ['brn'] }), [slot('torkoal'), ally]),
        'mine',
        1,
      ).status
    expect([burn(scizor), burn(slot('incineroar'))]).toEqual(['brn', ''])
  })
  it('상대가 써도 같음', () => {
    const b = setup([gyara, scizor], [slot('hippowdon'), king])
    plan(b, 'opp', 'bulldoze', hit())
    b.executeTurn()
    expect(spe(b, 'opp')).toEqual([0, -1])
    expect(spe(b, 'mine')).toEqual([0, -1]) // 갸라도스는 비행
  })
})
