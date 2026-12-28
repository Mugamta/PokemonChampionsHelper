// tests/recommend.test.ts — 추천 플레이 (utils/recommend.ts 계산 + composables/useRecommend.ts 배틀 상태 연결)

import { resetNuxtState, slot } from './nuxt-env'
import { beforeEach, describe, expect, it } from 'vitest'
import { useBattle } from '../composables/useBattle'
import { PICK_COUNT, useEntry } from '../composables/useEntry'
import { useTeam } from '../composables/useTeam'
import {
  useRecOppPrefs,
  useRecWeights,
  useRecommend,
  type MineOption,
  type OppOption,
} from '../composables/useRecommend'
import {
  DEFAULT_WEIGHTS,
  advanceSkip,
  cappedDamage,
  duelValue,
  evaluate,
  firstChance,
  heldSkip,
  hitsToKo,
  normalizeWeights,
  outlook,
  rankOptions,
  safest,
  skipDist,
  responseWeights,
  playWeights,
  comboHit,
  blendOutcome,
  type Exchange,
  type Hit,
} from '../utils/recommend'
import { emptySlot, type TeamSlot } from '../utils/types'
import { usageFile } from '../utils/autoSet'

const hit = (min: number, max: number, ko = 0, acc = 1): Hit => ({ min, max, acc, ko })
const ex = (x: Partial<Exchange>): Exchange => ({
  pFirst: 1,
  myHp: 1,
  oppHp: 1,
  mine: null,
  opp: null,
  after: [],
  ...x,
})

describe('utils/recommend', () => {
  it('남은 HP 로 자른 기대 데미지', () => {
    expect(cappedDamage(hit(0.4, 0.6), 1)).toBeCloseTo(0.5)
    expect(cappedDamage(hit(0.4, 0.6), 0.3)).toBeCloseTo(0.3)
    expect(cappedDamage(hit(0.4, 0.6, 0, 0.5), 1)).toBeCloseTo(0.25)
    // hp 가 범위 안: 아래 절반은 평균 0.45, 위 절반은 0.5 → 0.475
    expect(cappedDamage(hit(0.4, 0.6), 0.5)).toBeCloseTo(0.475)
  })

  it('맞대결: 같은 2타면 빠른 쪽이 이김, 남은 HP 가 많을수록 큼', () => {
    const fast = duelValue({ mine: 0.6, opp: 0.6, pFirst: 1 }, 1, 1)
    const slow = duelValue({ mine: 0.6, opp: 0.6, pFirst: 0 }, 1, 1)
    expect(fast).toBeCloseTo(0.5 + 0.5 * 0.4) // 한 번 맞고 이김
    expect(slow).toBeCloseTo(-(0.5 + 0.5 * 0.4))
    expect(duelValue({ mine: 0, opp: 0, pFirst: 0.5 }, 1, 1)).toBe(0)
  })

  it('맞대결: 기합의띠·옹골참이면 HP 가 가득일 때 한 번 더 맞아야 쓰러짐', () => {
    const d = { mine: 1.2, opp: 0.6, pFirst: 1 }
    expect(duelValue(d, 1, 1)).toBeGreaterThan(0) // 한 방
    // 상대가 버티면 2타 → 그 사이 상대도 2타를 침 (내가 먼저라 이기긴 하지만 HP 가 깎임)
    expect(duelValue({ ...d, holdOpp: true }, 1, 1)).toBeCloseTo(0.5 + 0.5 * 0.4)
    // 가득이 아니면 효과 없음
    expect(duelValue({ ...d, holdOpp: true }, 1, 0.9)).toBeCloseTo(duelValue(d, 1, 0.9))
  })

  it('맞대결: 멸망의노래로 둘 다 먼저 쓰러지면 0, 내 카운트가 먼저 끝나면 짐', () => {
    const lose = { mine: 0.2, opp: 0.2, pFirst: 0 }
    expect(duelValue(lose, 1, 1)).toBeLessThan(0)
    expect(duelValue({ ...lose, perishMine: 2, perishOpp: 2 }, 1, 1)).toBe(0)
    expect(duelValue({ ...lose, perishMine: 1, perishOpp: 3 }, 1, 1)).toBeLessThan(-0.5)
    // 쓰러뜨리는 게 먼저면 그대로
    const win = { mine: 1, opp: 0.2, pFirst: 1 }
    expect(duelValue({ ...win, perishMine: 2, perishOpp: 2 }, 1, 1)).toBeCloseTo(
      duelValue(win, 1, 1),
    )
  })

  it('맞대결: 상대가 잠들어 있으면 느려도 이김', () => {
    const d = { mine: 0.6, opp: 0.6, pFirst: 0 }
    expect(duelValue({ ...d, skipOpp: [{ turns: 2, p: 1 }] }, 1, 1)).toBeCloseTo(1)
    // 반동으로 한 턴 쉬면 빨라도 짐
    expect(duelValue({ ...d, pFirst: 1, skipMine: [{ turns: 1, p: 1 }] }, 1, 1)).toBeLessThan(0)
  })

  it('잠듦 턴 분포 (챔피언스: 0 → 33 → 100%)', () => {
    const fresh = skipDist([0, 33, 100], 0)
    expect(fresh.map((s) => s.turns)).toEqual([1, 2])
    expect(fresh[0]!.p).toBeCloseTo(0.33)
    expect(fresh[1]!.p).toBeCloseTo(0.67)
    expect(skipDist([0, 33, 100], 2)).toEqual([{ turns: 0, p: 1 }])
  })

  it('잠든 채 교체로 물러남: 이번 턴 시도하지 않은 분포로 되돌림', () => {
    // skip = 이번 턴 시도했을 때의 뒤 분포 (table[tried] 로 풀리지 않으면 tried + 1 번부터)
    const table = [0, 33, 100]
    for (const tried of [0, 1, 2]) {
      const now = table[tried]! / 100
      const after = [
        { turns: 0, p: now },
        ...skipDist(table, tried + 1).map((s) => ({ ...s, p: s.p * (1 - now) })),
      ]
      const held = heldSkip(after, now)
      const want = skipDist(table, tried)
      expect(held.map((s) => s.turns)).toEqual(want.map((s) => s.turns))
      held.forEach((s, i) => expect(s.p).toBeCloseTo(want[i]!.p))
    }
    // 이번 턴에 못 풀리면 다음 턴에는 반드시 풀림 (남은 분포가 없음)
    expect(heldSkip(undefined, 0.25)).toEqual([
      { turns: 0, p: 0.25 },
      { turns: 1, p: 0.75 },
    ])
  })

  it('선공 확정 1타: 상대 공격을 받지 않음', () => {
    const o = evaluate(ex({ mine: hit(1, 1.2, 1), opp: hit(0.5, 0.6) }))
    expect(o.oppKo).toBe(1)
    expect(o.myKo).toBe(0)
    expect(o.myLoss).toBe(0)
  })

  it('후공이면 상대 1타에 쓰러질 몫만큼 내 공격이 줄어듦', () => {
    const o = evaluate(ex({ pFirst: 0, mine: hit(0.5, 0.5), opp: hit(1, 1, 0.5, 0.5) }))
    expect(o.myKo).toBeCloseTo(0.5)
    expect(o.oppLoss).toBeCloseTo(0.25)
  })

  describe('무릎차기류: 빗나가거나 무효면 쓴 쪽이 잃는 HP (crash)', () => {
    const crash = { perDealt: 0, onHit: 0, crash: 0.5 }
    // 공격한 쪽을 내 쪽·상대 쪽에 번갈아 [공격한 쪽 손실, 쓰러짐, 맞는 쪽 손실, 쓰러짐]
    const both = (h: Hit, hp = 1, foeHp = 1, extra: Partial<Exchange> = {}) => {
      const m = evaluate(ex({ mine: h, mySelf: crash, myHp: hp, oppHp: foeHp, ...extra }))
      const o = evaluate(ex({ opp: h, oppSelf: crash, oppHp: hp, myHp: foeHp, ...extra }))
      const a = [m.myLoss, m.myKo, m.oppLoss, m.oppKo]
      const z = [o.oppLoss, o.oppKo, o.myLoss, o.myKo]
      a.forEach((v, i) => expect(z[i]).toBeCloseTo(v, 9))
      return a
    }
    const near = (got: number[], want: number[]) =>
      want.forEach((v, i) => expect(got[i]).toBeCloseTo(v, 9))

    it('빗나갈 확률만큼. 준 데미지·KO 확률은 그대로', () => {
      near(both(hit(0.4, 0.6, 0, 0.9)), [0.05, 0, 0.45, 0])
      near(both(hit(1.2, 1.4, 0.9, 0.9)), [0.05, 0, 0.9, 0.9])
      const h = hit(0.8, 1.2, 0.45, 0.9)
      const plain = evaluate(ex({ mine: h }))
      near(both(h), [0.05, 0, plain.oppLoss, plain.oppKo])
    })

    it('HP 가 1/2 이하면 빗나갈 확률만큼 쓰러짐', () => {
      near(both(hit(0.4, 0.4, 0, 0.9), 0.5), [0.05, 0.1, 0.36, 0])
      near(both(hit(0.4, 0.4, 0, 0.9), 0.51), [0.05, 0, 0.36, 0])
    })

    it('무효면 늘 잃고, 행동하지 못하거나 맞을 상대가 없으면 잃지 않음', () => {
      const none = { ...hit(0, 0, 0, 0), immune: true }
      near(both(none), [0.5, 0, 0, 0])
      near(both(none, 0.4), [0.4, 1, 0, 0])
      near(both(none, 1, 1, { myActs: 0.5, oppActs: 0.5 }), [0.25, 0, 0, 0])
      near(both(none, 1, 0), [0, 0, 0, 0])
    })

    it('맞으면 생명의구슬·접촉 데미지만, 빗나가면 반동만', () => {
      const e = evaluate(
        ex({ mine: hit(0.4, 0.4, 0, 0.9), mySelf: { ...crash, onHit: 0.1 }, myHp: 0.3 }),
      )
      expect(e.myLoss).toBeCloseTo(0.9 * 0.1 + 0.1 * 0.3)
      expect(e.myKo).toBeCloseTo(0.1)
    })
  })

  it('교체: 설치기 + 상대 공격을 들어오는 포켓몬이 받고, 내 공격은 없음', () => {
    const o = evaluate(
      ex({ switchIn: true, entryChip: 0.125, mine: hit(1, 1, 1), opp: hit(0.2, 0.2) }),
    )
    expect(o.oppLoss).toBe(0)
    expect(o.myLoss).toBeCloseTo(0.325)
  })

  it('상대 교체: 상대 공격 없음, 내 공격은 들어오는 포켓몬이 받음', () => {
    const o = evaluate(
      ex({
        pFirst: 0,
        oppSwitchIn: true,
        oppHp: 0.5,
        oppEntryChip: 0.25,
        mine: hit(0.2, 0.2),
        opp: hit(1, 1, 1),
      }),
    )
    expect(o.myLoss).toBe(0)
    expect(o.oppLoss).toBeCloseTo(0.45)
  })

  it('회복: 잃은 만큼까지만', () => {
    const healed = evaluate(ex({ myHp: 0.8, myHeal: 0.5, opp: hit(0.1, 0.1) }))
    expect(healed.myLoss).toBeCloseTo(-0.2)
  })

  it('풀죽음: 먼저 맞히면 상대 행동을 막음, 나중이면 효과 없음', () => {
    const base = { mine: hit(0.1, 0.1), opp: hit(0.5, 0.5), mineStops: 1 }
    expect(evaluate(ex(base)).myLoss).toBe(0)
    expect(evaluate(ex({ ...base, pFirst: 0 })).myLoss).toBeCloseTo(0.5)
  })

  it('행동 불가 확률: 잠든 상대는 공격하지 않음', () => {
    expect(evaluate(ex({ pFirst: 0, oppActs: 0, opp: hit(0.5, 0.5) })).myLoss).toBe(0)
    expect(evaluate(ex({ pFirst: 0, oppActs: 0.5, opp: hit(0.5, 0.5) })).myLoss).toBeCloseTo(0.25)
  })

  it('반동·흡수: 준 데미지 비율만큼', () => {
    const recoil = evaluate(ex({ mine: hit(0.6, 0.6), mySelf: { perDealt: 0.33, onHit: 0 } }))
    expect(recoil.myLoss).toBeCloseTo(0.198)
    const drain = evaluate(
      ex({ myHp: 0.5, mine: hit(0.4, 0.4), mySelf: { perDealt: -0.5, onHit: 0 } }),
    )
    expect(drain.myLoss).toBeCloseTo(-0.2)
  })

  it('교체기: 먼저 쓰면 상대 공격은 들어온 포켓몬이 받고, 맞대결도 들어온 포켓몬 기준', () => {
    const pivot = { myHp: 1, entryChip: 0, opp: hit(0.1, 0.1) }
    const good = { mine: 0.6, opp: 0.1, pFirst: 1 }
    const bad = { mine: 0.1, opp: 0.6, pFirst: 0 }
    const x = ex({
      mine: hit(0.2, 0.2),
      opp: hit(0.5, 0.5),
      pivot,
      after: [{ p: 1, duel: bad }],
      afterPivot: [{ p: 1, duel: good }],
    })
    const first = evaluate(x)
    expect(first.myLoss).toBeCloseTo(0.1)
    expect(first.duel).toBeGreaterThan(0)
    const second = evaluate({ ...x, pFirst: 0 })
    expect(second.myLoss).toBeCloseTo(0.5)
    expect(second.duel).toBeGreaterThan(0) // 맞고 나서 교체해도 들어온 포켓몬 기준
  })

  it('상대 교체기: 상대가 먼저 쓰면 내 공격은 들어온 포켓몬이 받고, 맞대결도 그 포켓몬 기준', () => {
    const good = { mine: 0.6, opp: 0.1, pFirst: 1 }
    const bad = { mine: 0.1, opp: 0.6, pFirst: 0 }
    const x = ex({
      pFirst: 0,
      mine: hit(0.5, 0.5),
      opp: hit(0.2, 0.2),
      oppPivot: { oppHp: 1, entryChip: 0.125, mine: hit(0.1, 0.1) },
      after: [{ p: 1, duel: good }],
      afterOppPivot: [{ p: 1, duel: bad }],
    })
    const o = evaluate(x)
    // 상대 쪽: 설치기 0.125 + 들어온 포켓몬이 받은 0.1
    expect(o.oppLoss).toBeCloseTo(0.225)
    expect(o.duel).toBeLessThan(0)
    expect(o.ends).toEqual([
      {
        pivoted: false,
        oppPivoted: true,
        myAte: false,
        oppAte: false,
        p: 1,
        myHp: 0.8,
        oppHp: expect.closeTo(0.775),
      },
    ])
    // 내가 먼저면 원래 포켓몬이 맞고 나서 물러남
    const first = evaluate({ ...x, pFirst: 1 })
    expect(first.oppLoss).toBeCloseTo(0.625)
    // 먼저 쓰러뜨리면 물러나지 못함
    const ko = evaluate({ ...x, pFirst: 1, mine: hit(1, 1, 1) })
    expect(ko.oppKo).toBeCloseTo(1)
    expect(ko.ends).toEqual([])
  })

  it('무효인 교체기는 물러나지 못함 (상대가 먼저 바뀌면 들어온 포켓몬 기준, 대타에 막힌 것은 물러남)', () => {
    const none: Hit = { ...hit(0, 0), immune: true }
    const ends = (x: Partial<Exchange>) =>
      evaluate(ex({ pivot: { myHp: 1, entryChip: 0, opp: null }, ...x })).ends.map((e) => e.pivoted)
    expect(ends({ mine: hit(0.2, 0.2) })).toEqual([true])
    expect(ends({ mine: none })).toEqual([false])
    // 데미지 0 (대타) 과 변화기는 무효가 아님
    expect(ends({ mine: hit(0, 0) })).toEqual([true])
    expect(ends({ mine: null })).toEqual([true])
    // 무효면 상대가 먼저 깐 대타와 상관없이
    expect(ends({ mine: none, pFirst: 0, oppSub: { vs: hit(0, 0) } })).toEqual([false])
    expect(ends({ mine: hit(0.2, 0.2), pFirst: 0, oppSub: { vs: hit(0, 0) } })).toEqual([true])
    // 상대가 먼저 교체기로 물러남: 들어온 포켓몬에게 무효인지로
    const swap = (now: Hit, next: Hit, pFirst: number) =>
      ends({ mine: now, pFirst, oppPivot: { oppHp: 1, entryChip: 0, mine: next } })
    expect(swap(none, hit(0.2, 0.2), 0)).toEqual([true])
    expect(swap(hit(0.2, 0.2), none, 0)).toEqual([false])
    expect(swap(none, hit(0.2, 0.2), 1)).toEqual([false])
    // 남아 있으므로 상대 공격은 원래 포켓몬이 받음
    const stay = ex({
      mine: none,
      opp: hit(0.5, 0.5),
      pivot: { myHp: 1, entryChip: 0.25, opp: null },
    })
    expect(evaluate(stay).myLoss).toBeCloseTo(0.5)
    // 상대 교체기도 같음
    const opp = (now: Hit, next: Hit | null = null) =>
      evaluate(
        ex({
          opp: now,
          oppPivot: { oppHp: 1, entryChip: 0, mine: null },
          ...(next ? { mine: hit(0.1, 0.1), pivot: { myHp: 1, entryChip: 0, opp: next } } : {}),
        }),
      ).ends.map((e) => e.oppPivoted)
    expect([opp(hit(0.2, 0.2)), opp(none)]).toEqual([[true], [false]])
    expect([opp(none, hit(0.2, 0.2)), opp(hit(0.2, 0.2), none)]).toEqual([[true], [false]])
  })

  it('교체기로 들어오는 포켓몬: 상대가 먼저 설치기를 깔았을 때만 그 데미지', () => {
    const x = ex({
      mine: null,
      opp: null,
      pivot: { myHp: 1, entryChip: 0, lateChip: 0.25, opp: null },
    })
    expect(evaluate({ ...x, pFirst: 1 }).myLoss).toBeCloseTo(0)
    expect(evaluate({ ...x, pFirst: 0 }).myLoss).toBeCloseTo(0.25)
  })

  it('되돌려 주는 기술: 나중에 움직여 받은 데미지 × 배율, 먼저면 실패', () => {
    const x = ex({ pFirst: 0, opp: hit(0.4, 0.4), mineRevenge: 2 })
    const o = evaluate(x)
    expect(o.myLoss).toBeCloseTo(0.4)
    expect(o.oppLoss).toBeCloseTo(0.8)
    // 받은 데미지 × 2 가 상대 HP 이상이면 쓰러뜨림
    expect(evaluate({ ...x, oppHp: 0.7 }).oppKo).toBeCloseTo(1)
    // 먼저 움직이면 받은 게 없어서 실패
    expect(evaluate({ ...x, pFirst: 1 }).oppLoss).toBe(0)
    // 상대가 공격하지 않으면 실패
    expect(evaluate({ ...x, opp: null }).oppLoss).toBe(0)
  })

  it('설치기 가치: 기술이 나갔을 때만, 가중치를 곱함', () => {
    const x = ex({ myUtility: 0.3 })
    expect(evaluate(x).score).toBeCloseTo(0.3)
    expect(evaluate(x, { ...DEFAULT_WEIGHTS, hazard: 0 }).score).toBe(0)
    expect(evaluate({ ...x, myActs: 0 }).utility).toBe(0)
  })

  it('가중치: ko 가 0 이면 KO 확률은 점수에 안 들어감', () => {
    const x = ex({ mine: hit(1, 1, 1), oppHp: 0.1 })
    const w0 = { ...DEFAULT_WEIGHTS, ko: 0 }
    expect(evaluate(x, w0).score).toBeCloseTo(0.1)
    expect(evaluate(x).score).toBeCloseTo(0.1 + DEFAULT_WEIGHTS.ko)
  })

  it('가중치 정리: 숫자가 아니면 기본값, 음수 0, 안전 기준은 1 이하', () => {
    expect(normalizeWeights(null)).toEqual(DEFAULT_WEIGHTS)
    const w = normalizeWeights({ ko: '1.5', duel: -1, plausible: 3, smart: 'x' })
    expect(w.ko).toBe(1.5)
    expect(w.duel).toBe(0)
    expect(w.plausible).toBe(1)
    expect(w.smart).toBe(DEFAULT_WEIGHTS.smart)
  })

  it('순위: 기대값 높은 순, 안전 추천은 최악의 경우가 가장 나은 것', () => {
    // 선택지 0: 상대가 0번 기술이면 크게 이득, 1번이면 크게 손해 / 선택지 1: 언제나 약간 이득
    const matrix = [
      [ex({ mine: hit(1, 1, 1) }), ex({ pFirst: 0, opp: hit(1, 1, 1) })],
      [ex({ mine: hit(0.2, 0.2) }), ex({ mine: hit(0.2, 0.2) })],
    ]
    const ranked = rankOptions(matrix, [0.8, 0.2])
    expect(ranked[0]!.index).toBe(0)
    expect(safest(ranked)!.index).toBe(1)
    expect(ranked[0]!.worstAgainst).toBe(1)
    // 안전 기준을 높이면 1번 상대 기술은 안 봄 → 안전 추천도 0번
    expect(
      safest(rankOptions(matrix, [0.8, 0.2], { ...DEFAULT_WEIGHTS, plausible: 0.5 }))!.index,
    ).toBe(0)
  })

  it('상대 선택지 비중: 상대에게 유리할수록 큼, smart 0 이면 사전 비중만', () => {
    // 상대 선택지 0 은 내 점수를 낮추고(상대에게 유리), 1 은 내 점수를 높임
    const o = (score: number) => ({ ...evaluate(ex({})), score })
    const table = [
      [o(-0.5), o(0.5)],
      [o(-0.3), o(0.7)],
    ]
    const w = responseWeights([1, 1], table)
    expect(w[0]! + w[1]!).toBeCloseTo(1)
    expect(w[0]).toBeGreaterThan(w[1]!)
    expect(w[1]! / w[0]!).toBeCloseTo(Math.exp(-DEFAULT_WEIGHTS.smart * 1))
    expect(responseWeights([1, 3], table, { ...DEFAULT_WEIGHTS, smart: 0 })[0]).toBeCloseTo(0.25)
    expect(responseWeights([0, 0], table)).toEqual([0.5, 0.5])
  })

  it('상대 비중을 내 예상 선택과 주고받아 다듬음: 내가 고르지 않을 선택지에 끌려가지 않음', () => {
    const o = (score: number) => ({ ...evaluate(ex({})), score })
    // 내 0 번은 상대 0 에 강하고 1 에 약함. 1~4 번(쓸모없는 선택지)은 상대 0 에 크게 짐
    const junk = () => [o(-1), o(0.2)]
    const table = [[o(0.5), o(-0.5)], junk(), junk(), junk(), junk()]
    const naive = responseWeights([1, 1], table)
    const play = playWeights([1, 1], table)
    expect(naive[0]).toBeGreaterThan(naive[1]!)
    expect(play[1]).toBeGreaterThan(naive[1]!)
    expect(play[0]! + play[1]!).toBeCloseTo(1)
    // smart 0 이면 사전 비중 그대로
    expect(playWeights([1, 3], table, { ...DEFAULT_WEIGHTS, smart: 0 })[0]).toBeCloseTo(0.25)
  })

  it('협공: 둘이 합쳐 쓰러뜨리는 확률 · 남은 HP 로 자른 데미지', () => {
    const h = { min: 0.3, max: 0.4, acc: 1, ko: 0 }
    expect(comboHit(h, h, 0.6).ko).toBeCloseTo(1)
    expect(comboHit(h, h, 0.6).dealt).toBeCloseTo(0.6)
    expect(comboHit(h, h, 1).ko).toBe(0)
    expect(comboHit(h, h, 1).dealt).toBeCloseTo(0.7)
    // 하나가 빗나갈 수 있으면 그만큼
    expect(comboHit(h, { ...h, acc: 0.5 }, 0.6).ko).toBeCloseTo(0.5)
    const a = { ...evaluate(ex({})), score: 1 }
    const z = { ...evaluate(ex({})), score: -1 }
    expect(blendOutcome(a, z, 0.25).score).toBeCloseTo(-0.5)
  })

  it('선후공 확률: 범위 밖이면 확정, 안이면 비율 + 추측, 트릭룸 반대', () => {
    expect(firstChance(150, [100, 140], null)).toBe(1)
    expect(firstChance(90, [100, 140], null)).toBe(0)
    expect(firstChance(120, [100, 140], null)).toBeCloseTo(0.5)
    expect(firstChance(120, [100, 140], 110)).toBeCloseTo(0.75)
    expect(firstChance(150, [100, 140], null, true)).toBe(0)
    expect(firstChance(100, [100, 100], null)).toBe(0.5)
  })
})

// ── 배틀 상태 연결 ─────────────
const pad6 = (s: TeamSlot[]) => [...s, ...Array.from({ length: 6 - s.length }, emptySlot)]
const moves = (...m: string[]) => [...m, '', '', '', ''].slice(0, 4) as TeamSlot['moves']
function setup(mine: TeamSlot[], opp: TeamSlot[]) {
  useTeam('mine').slots.value = pad6(mine)
  useTeam('opp').slots.value = pad6(opp)
  useEntry('single').picks.value = mine.map((_, i) => i).slice(0, PICK_COUNT.single)
  const b = useBattle('single')
  b.ensure()
  b.sendOut('opp', 0, 0)
  return b
}
// 바로 계산 (화면은 1턴을 먼저 보여 주고 깊은 계산은 이어서 하지만, 테스트는 기다리지 않고)
const open = (b: ReturnType<typeof setup>) => useRecommend(b).run()!
const isMove = (o: MineOption, move: string) => o.kind === 'move' && o.move === move

beforeEach(() => resetNuxtState())

describe('useRecommend', () => {
  it('닫혀 있으면 계산하지 않음, 열면 기술 + 교체 선택지', () => {
    const b = setup(
      [
        slot('garchomp', { moves: moves('earthquake', 'dragonclaw', 'swordsdance', 'protect') }),
        slot('gholdengo', { moves: moves('makeitrain', 'shadowball') }),
        slot('incineroar', { moves: moves('flareblitz') }),
      ],
      [slot('charizard', { moves: moves('flamethrower', 'airslash') })],
    )
    const rec = useRecommend(b)
    expect(rec.result.value).toBeNull()
    rec.enabled.value = true
    const r = rec.result.value!
    expect(r.mode).toBe('turn')
    expect(r.options).toHaveLength(6) // 기술 4 + 교체 2
    // 공개된 대기 포켓몬이 없으면 상대 교체는 없음
    expect(r.opp.map((o) => (o.kind === 'move' ? o.move : ''))).toEqual([
      'flamethrower',
      'airslash',
    ])
    // 비행 타입에 지진은 무효 → 드래곤클로보다 아래
    const rank = (move: string) => r.ranked.findIndex((x) => isMove(r.options[x.index]!, move))
    expect(rank('dragonclaw')).toBeLessThan(rank('earthquake'))
    expect(r.ranked[rank('earthquake')]!.summary.oppLoss).toBe(0)
  })

  it('앙코르로 묶이면 그 기술 + 교체만', () => {
    const b = setup(
      [slot('garchomp', { moves: moves('earthquake', 'dragonclaw') }), slot('gholdengo')],
      [slot('charizard', { moves: moves('flamethrower') })],
    )
    const m = b.state.value!.sides.mine.mons[0]!
    m.lastMove = 'dragonclaw'
    m.volatiles.encore = 1
    expect(open(b).options.filter((o) => o.kind === 'move')).toEqual([
      { kind: 'move', move: 'dragonclaw', mega: false },
    ])
  })

  it('속이기: 나온 첫 턴만 선택지, 첫 턴에는 풀죽음으로 상대 공격을 막음', () => {
    const b = setup(
      [slot('incineroar', { moves: moves('fakeout', 'flareblitz') })],
      [slot('garchomp', { moves: moves('earthquake') })],
    )
    const r = open(b)
    const fo = r.ranked.find((x) => isMove(r.options[x.index]!, 'fakeout'))!
    expect(fo.summary.pFirst).toBe(1)
    expect(fo.summary.myLoss).toBe(0)
    // 다음 턴에는 실패하므로 선택지에서 빠짐
    b.state.value!.turn = 3
    expect(open(b).options.some((o) => isMove(o, 'fakeout'))).toBe(false)
  })

  it('교체기는 들어갈 포켓몬마다 선택지', () => {
    const b = setup(
      [
        slot('rotomwash', { moves: moves('voltswitch', 'hydropump') }),
        slot('garchomp', { moves: moves('earthquake') }),
        slot('gholdengo', { moves: moves('makeitrain') }),
      ],
      [slot('charizard', { moves: moves('flamethrower') })],
    )
    const pivots = open(b).options.filter((o) => isMove(o, 'voltswitch'))
    expect(pivots.map((o) => (o.kind === 'move' ? o.pivotTo : -1))).toEqual([1, 2])
  })

  describe('무효인 교체기는 물러나지 못함', () => {
    const rotom = () => slot('rotomwash', { moves: moves('voltswitch', 'hydropump') })
    const chomp = () => slot('garchomp', { moves: moves('dragonclaw') })
    const zard = () => slot('charizard', { moves: moves('flamethrower') })
    // 내 move(→ to 번) × 상대 선택지마다: 상대 선택지 이름 → 물러났는가
    const pivots = (mine: TeamSlot[], opp: TeamSlot[], move: string, seen: number[] = []) => {
      resetNuxtState()
      const b = setup(mine, opp)
      for (const i of [...seen, 0]) b.sendOut('opp', 0, i)
      const r = open(b)
      const rows = r.ranked.filter((x) => isMove(r.options[x.index]!, move))
      return rows.map((x) =>
        Object.fromEntries(
          r.opp.map((o, j) => [
            o.kind === 'switch' ? `>${o.to}` : o.move + (o.pivotTo != null ? `>${o.pivotTo}` : ''),
            x.outcomes[j]!.ends.every((e) => e.pivoted),
          ]),
        ),
      )
    }

    it('볼트체인지 → 땅 타입·피뢰침이면 남음, 상대가 교체하면 들어온 포켓몬 기준', () => {
      const mine = [rotom(), slot('gholdengo', { moves: moves('makeitrain') })]
      expect(pivots(mine, [chomp(), zard()], 'voltswitch', [1])).toEqual([
        { dragonclaw: false, '>1': true },
      ])
      expect(pivots(mine, [zard(), chomp()], 'voltswitch', [1])).toEqual([
        { flamethrower: true, '>1': false },
      ])
      const rod = slot('raichu', { ability: 'lightningrod', moves: moves('nuzzle') })
      expect(pivots(mine, [rod], 'voltswitch')).toEqual([{ nuzzle: false }])
      // 유턴은 땅 타입에게도 맞음
      const uturn = [slot('scizor', { moves: moves('uturn') }), zard()]
      expect(pivots(uturn, [chomp()], 'uturn')).toEqual([{ dragonclaw: true }])
    })

    it('남은 포켓몬이 상대 공격을 받아서, 어느 포켓몬으로 나가려 했는지와 상관없이 같은 점수', () => {
      const b = setup([rotom(), zard(), slot('scizor', { moves: moves('uturn') })], [chomp()])
      const r = open(b)
      const rows = r.ranked.filter((x) => isMove(r.options[x.index]!, 'voltswitch'))
      expect(rows).toHaveLength(2)
      expect(rows[0]!.expected).toBeCloseTo(rows[1]!.expected, 9)
      // 이번 턴 결과는 같은 포켓몬이 아무 데미지도 못 준 것과 같음
      expect(rows[0]!.summary.oppLoss).toBe(0)
      expect(rows[0]!.outcomes[0]!.myLoss).toBeGreaterThan(0)
    })

    it('상대의 볼트체인지: 내 땅 타입이 받으면 상대가 남음 (교체로 들어와도)', () => {
      const b = setup([chomp(), zard()], [rotom(), slot('scizor', { moves: moves('bulletpunch') })])
      const out = (b2: typeof b, pick: (o: MineOption) => boolean) => {
        const r = open(b2)
        const j = r.opp.findIndex((o) => o.kind === 'move' && o.move === 'voltswitch')
        const x = r.ranked.find((y) => pick(r.options[y.index]!))!
        return x.outcomes[j]!.ends.map((e) => e.oppPivoted)
      }
      expect(out(b, (o) => isMove(o, 'dragonclaw'))).toEqual([false])
      expect(out(b, (o) => o.kind === 'switch')).toEqual([true]) // 리자몽으로 교체
      resetNuxtState()
      const c = setup([zard(), chomp()], [rotom(), slot('scizor', { moves: moves('uturn') })])
      expect(out(c, (o) => isMove(o, 'flamethrower'))).toEqual([true])
      expect(out(c, (o) => o.kind === 'switch')).toEqual([false]) // 한카리아스로 교체
    })

    it('상대가 먼저 유턴으로 땅 타입을 내보내면 내 볼트체인지는 실패', () => {
      // 상대가 더 빨라서 유턴이 먼저
      const slow = slot('rotomwash', { nature: 'quiet', moves: moves('voltswitch') })
      const fast = slot('charizard', { moves: moves('uturn', 'flamethrower') })
      const mine = [slow, slot('gholdengo', { moves: moves('makeitrain') })]
      expect(pivots(mine, [fast, chomp()], 'voltswitch', [1])[0]).toMatchObject({
        'uturn>1': false,
        flamethrower: true,
      })
    })

    it('설치기 손해는 남은 포켓몬을 빼고 (물러난 것으로 치지 않음)', () => {
      const rocks = () => {
        resetNuxtState()
        const b = setup(
          [slot('rotomwash', { moves: moves('voltswitch', 'thunderbolt') }), zard()],
          [slot('hippowdon', { ability: 'sandforce', moves: moves('stealthrock') })],
        )
        const r = open(b)
        const at = (move: string) =>
          r.ranked.find((x) => isMove(r.options[x.index]!, move))!.outcomes[0]!.parts.hazard
        return [at('voltswitch'), at('thunderbolt')]
      }
      // 똑같이 무효인 10만볼트를 쓴 것과 같음 (로토무가 남고 앞으로 리자몽이 밟음)
      const [stay, base] = rocks()
      expect(stay).toBeCloseTo(base!)
      expect(stay).toBeLessThan(0)
      // 상대가 남을 때 내가 까는 설치기도 같음
      resetNuxtState()
      const b = setup(
        [slot('garchomp', { moves: moves('stealthrock') }), zard()],
        [
          slot('rotomwash', { moves: moves('voltswitch', 'thunderbolt') }),
          slot('charizard'),
          slot('scizor'),
        ],
      )
      b.sendOut('opp', 0, 1) // 바위에 약한 리자몽을 공개
      b.sendOut('opp', 0, 0)
      const r = open(b)
      const row = r.ranked.find((x) => isMove(r.options[x.index]!, 'stealthrock'))!
      const gain = (move: string) =>
        r.opp.flatMap((o, j) =>
          o.kind === 'move' && o.move === move ? [row.outcomes[j]!.parts.hazard] : [],
        )
      const [plain] = gain('thunderbolt')
      expect(gain('voltswitch')).toHaveLength(2)
      for (const v of gain('voltswitch')) expect(v).toBeCloseTo(plain!)
    })

    it('약점보험이 먼저 발동해도 무효는 무효', () => {
      const boost = slot('rotomwash', { item: 'weaknesspolicy', moves: moves('voltswitch') })
      const grass = slot('garchomp', { moves: moves('leafblade') })
      expect(pivots([boost, zard()], [grass], 'voltswitch')).toEqual([{ leafblade: false }])
    })

    it('더블: 땅 타입을 노리면 누구로 나가려 했든 같은 점수, 다른 상대를 노리면 다름', () => {
      const mine = [rotom(), slot('incineroar', { moves: moves('flareblitz') }), zard(), chomp()]
      useTeam('mine').slots.value = pad6(mine)
      useTeam('opp').slots.value = pad6([chomp(), slot('scizor', { moves: moves('uturn') })])
      useEntry('double').picks.value = [0, 1, 2, 3]
      const b = useBattle('double')
      b.ensure()
      b.sendOut('opp', 0, 0)
      b.sendOut('opp', 1, 1)
      const plans = useRecommend(b).runDoubles()!.slots[0]!.plans
      const at = (target: number) =>
        plans
          .filter((p) => isMove(p.option, 'voltswitch') && p.target === target)
          .map((p) => p.expected)
      expect([at(0).length, at(1).length]).toEqual([2, 2])
      expect(at(0)[0]).toBeCloseTo(at(0)[1]!, 9)
      expect(Math.abs(at(1)[0]! - at(1)[1]!)).toBeGreaterThan(0.01)
    })

    it('도발을 먼저 맞은 막말내뱉기는 실패해서 물러나지 못함', () => {
      const mine = [slot('garchomp', { moves: moves('partingshot', 'dragonclaw') }), zard()]
      const foe = slot('whimsicott', { ability: 'prankster', moves: moves('taunt', 'moonblast') })
      expect(pivots(mine, [foe], 'partingshot')).toEqual([{ taunt: false, moonblast: true }])
    })
  })

  describe('무효인 공격은 기술만 쓴 것 (뒤따르는 효과 없음)', () => {
    // move 와, 똑같이 무효이고 아무 효과가 없는 plain 을 함께 들고 두 기술의 결과를 비교
    const rock = (b: ReturnType<typeof setup>) => {
      for (const side of ['mine', 'opp'] as const)
        b.state.value!.sides[side].hazards.stealthrock = 1
    }
    const result = (o: {
      myLoss: number
      oppLoss: number
      duel: number
      utility: number
    }): number[] => [o.myLoss, o.oppLoss, o.duel, o.utility]
    const bench = [
      slot('gyarados', { ability: 'moxie', moves: moves('waterfall') }),
      slot('scizor', { moves: moves('bulletpunch') }),
    ]
    const cases: [string, string, string, string, Partial<TeamSlot>, Partial<TeamSlot>][] = [
      ['생명의구슬', 'charizard', 'earthquake', 'earthquake', { item: 'lifeorb' }, {}],
      ['울퉁불퉁멧', 'gengar', 'bodyslam', 'hypervoice', {}, { item: 'rockyhelmet' }],
      ['드래곤테일 강제 교체', 'clefable', 'dragontail', 'dragonclaw', {}, {}],
      ['배대뒤치기 강제 교체', 'gengar', 'circlethrow', 'hypervoice', {}, {}],
      ['고속스핀 설치기 제거·스피드', 'gengar', 'rapidspin', 'hypervoice', {}, {}],
      ['파괴광선 반동 턴', 'gengar', 'hyperbeam', 'hypervoice', {}, {}],
    ]
    // 다음 턴에 쓸 통하는 기술(스톤샤워)이 있어야 반동 턴·랭크 차이가 보임
    const attacker = (x: Partial<TeamSlot>, ...m: string[]) =>
      slot('garchomp', { ...x, moves: moves(...new Set(m), 'rockslide') })
    it.each(cases)('%s: 내 공격 (→ %s)', (_, foe, move, plain, me, x) => {
      const user = attacker(me, move, plain)
      const b = setup([user, bench[0]!], [slot(foe, { ...x, moves: moves('recover') }), bench[1]!])
      rock(b)
      b.sendOut('opp', 0, 1)
      b.sendOut('opp', 0, 0)
      const r = open(b)
      const at = (m: string) =>
        r.ranked.find((y) => isMove(r.options[y.index]!, m))!.outcomes[
          r.opp.findIndex((o) => o.kind === 'move')
        ]!
      expect(at(move).myLoss).toBe(0)
      expect(at(move).utility).toBe(0)
      result(at(plain)).forEach((v, i) => expect(result(at(move))[i]).toBeCloseTo(v, 9))
    })
    it.each(cases)('%s: 상대 공격 (→ %s), 내가 교체해 들어와도', (_, foe, move, plain, me, x) => {
      const user = attacker(me, move, plain)
      const target = slot(foe, { ...x, moves: moves('recover', 'shadowball') })
      for (const first of [true, false]) {
        resetNuxtState()
        const b = setup(first ? [target, bench[0]!] : [bench[0]!, target], [user, bench[1]!])
        if (me.item) b.confirmItem('opp', 0, me.item)
        rock(b)
        const r = open(b)
        const row = r.ranked.find((y) => {
          const o = r.options[y.index]!
          return first ? isMove(o, 'recover') : o.kind === 'switch'
        })!
        const at = (m: string) =>
          row.outcomes[r.opp.findIndex((o) => o.kind === 'move' && o.move === m)]!
        expect(at(move).oppLoss).toBe(0)
        expect(at(move).utility).toBe(0)
        result(at(plain)).forEach((v, i) => expect(result(at(move))[i]).toBeCloseTo(v, 9))
      }
    })
    it('맞는 쪽이 먼저 교체기로 물러나면 들어온 포켓몬에게 맞은 것으로', () => {
      const spin = slot('hippowdon', { moves: moves('rapidspin', 'earthquake') }) // 확실히 느림
      const ghost = slot('gengar', { moves: moves('uturn', 'recover') })
      // 상대 팬텀이 유턴으로 핫삼을 내보냄 → 고속스핀이 핫삼에게 맞아 내 쪽 설치기를 치움
      const b = setup([spin, bench[0]!], [ghost, bench[1]!])
      rock(b)
      b.sendOut('opp', 0, 1)
      b.sendOut('opp', 0, 0)
      const r = open(b)
      const mine = r.ranked.find((y) => isMove(r.options[y.index]!, 'rapidspin'))!
      const gain = (m: string) =>
        mine.outcomes[r.opp.findIndex((o) => o.kind === 'move' && o.move === m)]!.utility
      expect(gain('uturn')).toBeGreaterThan(0)
      expect(gain('recover')).toBe(0)
      // 내 팬텀이 먼저 유턴
      resetNuxtState()
      const c = setup([ghost, bench[1]!], [spin, bench[0]!])
      rock(c)
      c.sendOut('opp', 0, 1)
      c.sendOut('opp', 0, 0)
      const q = open(c)
      const j = q.opp.findIndex((o) => o.kind === 'move' && o.move === 'rapidspin')
      const loss = (m: string) =>
        q.ranked.find((y) => isMove(q.options[y.index]!, m))!.outcomes[j]!.utility
      expect(loss('uturn')).toBeLessThan(0)
      expect(loss('recover')).toBe(0)
    })
  })

  it('스텔스록: 먼저 교체하면 들어간 포켓몬은 밟지 않고, 설치기 손해도 그 포켓몬을 뺀 앞으로 들어올 포켓몬 기준', () => {
    const b = setup(
      [
        slot('garchomp', { moves: moves('earthquake', 'dragonclaw') }),
        slot('charizard', { moves: moves('flamethrower') }),
        slot('rotomwash', { moves: moves('hydropump') }),
      ],
      [slot('glimmora', { moves: moves('stealthrock') })],
    )
    const r = open(b)
    const row = (to: number) =>
      r.ranked.find((x) => {
        const o = r.options[x.index]!
        return o.kind === 'switch' && o.to === to
      })!.outcomes[0]!
    // 리자몽(바위 4배)으로 교체: 리자몽은 이미 들어갔으므로 한카리아스(1/16)·워시로토무(1/8) 몫만
    expect(row(1).myLoss).toBe(0)
    expect(row(1).utility).toBeCloseTo(-0.7 * (1 / 16 + 1 / 8))
    // 워시로토무로 교체: 물러난 한카리아스와 리자몽이 앞으로 밟음
    expect(row(2).utility).toBeCloseTo(-0.7 * (1 / 16 + 1 / 2))
  })

  it('두 턴 앞: 이번 턴 깐 설치기는 계산 안에서만 반영하고 배틀 상태는 그대로', () => {
    const b = setup(
      [
        slot('garchomp', { moves: moves('dragonclaw') }),
        slot('charizard', { moves: moves('flamethrower') }),
      ],
      [slot('glimmora', { moves: moves('stealthrock', 'sludgebomb') })],
    )
    useRecWeights().setDepth(2)
    const r = open(b)
    expect(r.ranked.length).toBeGreaterThan(0)
    // 실제 상태는 바뀌지 않음
    expect(b.state.value!.sides.mine.hazards.stealthrock || 0).toBe(0)
  })

  it('역린: 두 턴 앞에서 다음 턴은 역린 고정·교체 불가', () => {
    const b = setup(
      [
        slot('garchomp', { moves: moves('outrage', 'earthquake') }),
        slot('incineroar', { moves: moves('flareblitz') }),
      ],
      [slot('gholdengo', { moves: moves('shadowball') })],
    )
    useRecWeights().setDepth(2)
    const r = open(b)
    const row = r.ranked.find((x) => isMove(r.options[x.index]!, 'outrage'))!
    const next = row.summary.next!
    // 강철에 반감인 역린이지만 고정 (안 고정되면 지진·교체를 고름)
    expect(next.option).toMatchObject({ kind: 'move', move: 'outrage' })
    const eq = r.ranked.find((x) => isMove(r.options[x.index]!, 'earthquake'))!
    expect(eq.summary.next!.option).not.toMatchObject({ move: 'outrage' })
  })

  it('배턴터치: 들어가는 포켓몬이 랭크를 넘겨받아 맞대결이 나아짐', () => {
    const duelAfter = (atk: number) => {
      resetNuxtState()
      const b = setup(
        [
          slot('garchomp', { moves: moves('batonpass', 'earthquake') }),
          slot('gholdengo', { moves: moves('makeitrain', 'shadowball') }),
        ],
        [slot('snorlax', { moves: moves('crunch') })],
      )
      b.state.value!.sides.mine.mons[0]!.boosts.spa = atk
      const r = open(b)
      const bp = r.ranked.find((x) => isMove(r.options[x.index]!, 'batonpass'))!
      return bp.outcomes[0]!.duel
    }
    expect(duelAfter(2)).toBeGreaterThan(duelAfter(0))
  })

  it('카운터: 물리 공격을 받으면 되돌려 주고, 특수 공격이면 실패', () => {
    const dealt = (oppMove: string) => {
      resetNuxtState()
      const b = setup(
        [slot('snorlax', { moves: moves('counter', 'bodyslam') })],
        [slot('garchomp', { moves: moves(oppMove) })],
      )
      const r = open(b)
      return r.ranked.find((x) => isMove(r.options[x.index]!, 'counter'))!.summary.oppLoss
    }
    expect(dealt('earthquake')).toBeGreaterThan(0.3)
    expect(dealt('dracometeor')).toBe(0)
  })

  it('이번 턴 끝나는 트릭룸은 턴 뒤 맞대결에서 빼고 봄', () => {
    const duel = (left: number) => {
      resetNuxtState()
      const b = setup(
        [slot('snorlax', { moves: moves('bodyslam') })],
        [slot('garchomp', { moves: moves('dragonclaw') })],
      )
      b.state.value!.rooms.trickroom = { cur: 5 - left, total: 5 }
      const r = open(b)
      return r.ranked.find((x) => isMove(r.options[x.index]!, 'bodyslam'))!.summary.duel
    }
    // 트릭룸이 남으면 느린 잠만보가 먼저 → 끝나면 한카리아스가 먼저라 전망이 나빠짐
    expect(duel(1)).toBeLessThan(duel(3))
  })

  it('멸망의노래: 카운트 1 이면 기술을 쓰면 쓰러지고 교체하면 살아남음', () => {
    const b = setup(
      [
        slot('garchomp', { moves: moves('dragonclaw') }),
        slot('gholdengo', { moves: moves('makeitrain') }),
      ],
      [slot('snorlax', { moves: moves('bodyslam') })],
    )
    b.state.value!.sides.mine.mons[0]!.volatiles.perishsong = 1
    const r = open(b)
    const dc = r.ranked.find((x) => isMove(r.options[x.index]!, 'dragonclaw'))!
    expect(dc.summary.myKo).toBeCloseTo(1)
    const sw = r.ranked.find((x) => r.options[x.index]!.kind === 'switch')!
    expect(sw.summary.myKo).toBe(0)
    expect(r.best).toBe(sw.index)
  })

  it('멸망의노래: 지는 맞대결이면 무승부로 끌고 감', () => {
    const b = setup(
      [slot('gengar', { moves: moves('perishsong', 'shadowball') })],
      [slot('tyranitar', { moves: moves('icebeam') })],
    )
    // 서로 오래 걸리는 맞대결 (내 쪽이 조금 느리게 짐)
    b.state.value!.sides.mine.mons[0]!.boosts.spa = -6
    b.state.value!.sides.opp.mons[0]!.boosts.spa = -2
    const r = open(b)
    const duel = (m: string) =>
      r.ranked.find((x) => isMove(r.options[x.index]!, m))!.outcomes[0]!.duel
    expect(duel('perishsong')).toBeGreaterThan(duel('shadowball'))
  })

  it('회생의기도: 쓰러진 포켓몬이 있을 때만 HP 1/2 + 쓰러짐 하나만큼 가치', () => {
    const b = setup(
      [
        slot('pawmot', { moves: moves('revivalblessing', 'nuzzle') }),
        slot('garchomp', { moves: moves('earthquake') }),
        slot('gholdengo', { moves: moves('makeitrain') }),
      ],
      [slot('snorlax', { moves: moves('bodyslam') })],
    )
    const rb = () => {
      const r = open(b)
      return r.ranked.find((x) => isMove(r.options[x.index]!, 'revivalblessing'))!.outcomes[0]!
    }
    expect(rb().revive).toBe(0)
    b.state.value!.sides.mine.mons[1]!.hp = 0
    const o = rb()
    expect(o.revive).toBeGreaterThan(0.5)
    // 두 턴 앞에서도 계산됨 (되살린 포켓몬이 다음 턴 교체 후보)
    useRecWeights().setDepth(2)
    expect(open(b).ranked.length).toBeGreaterThan(0)
  })

  it('아직 안 나온 상대 파티: 남은 선출 수만큼 나눈 비중으로 교체 후보, 교체기는 들어올 포켓몬마다', () => {
    const b = setup(
      [slot('garchomp', { moves: moves('earthquake', 'dragonclaw') })],
      [
        slot('incineroar', { moves: moves('flareblitz', 'uturn') }),
        slot('corviknight', { moves: moves('bravebird') }),
        slot('gholdengo', { moves: moves('makeitrain') }),
        slot('rotomwash', { moves: moves('hydropump') }),
      ],
    )
    const r = open(b)
    // 선두만 공개 → 남은 선출 2 / 후보 3
    const sw = r.opp
      .filter((o) => o.kind === 'switch')
      .map((o) => (o.kind === 'switch' ? o.to : -1))
    expect(sw).toEqual([1, 2, 3])
    const uturn = r.opp.filter((o) => o.kind === 'move' && o.move === 'uturn')
    expect(uturn.map((o) => (o.kind === 'move' ? o.pivotTo : -1))).toEqual([1, 2, 3])
    expect(r.opp.reduce((s, o) => s + o.weight, 0)).toBeCloseTo(1)
    // 선출 3 마리가 다 공개되면 나머지는 후보가 아님
    b.sendOut('opp', 0, 1)
    b.sendOut('opp', 0, 2)
    b.sendOut('opp', 0, 0)
    const r2 = open(b)
    expect(
      r2.opp.filter((o) => o.kind === 'switch').map((o) => (o.kind === 'switch' ? o.to : -1)),
    ).toEqual([1, 2])
    // 두 턴 앞도 계산됨
    useRecWeights().setDepth(2)
    expect(open(b).ranked.length).toBeGreaterThan(0)
  })

  it('상대 교체기로 들어오는 포켓몬이 위협이면 턴 뒤 맞대결이 더 나쁨', () => {
    const duelAgainst = (ability: string) => {
      resetNuxtState()
      const b = setup(
        [slot('garchomp', { moves: moves('earthquake', 'dragonclaw') })],
        [
          slot('corviknight', { moves: moves('uturn', 'bodypress') }),
          slot('snorlax', { ability, moves: moves('bodyslam') }),
        ],
      )
      const r = open(b)
      const j = r.opp.findIndex((o) => o.kind === 'move' && o.move === 'uturn' && o.pivotTo === 1)
      const dc = r.ranked.find((x) => isMove(r.options[x.index]!, 'earthquake'))!
      expect(dc.outcomes[j]!.ends.some((e) => e.oppPivoted)).toBe(true)
      return dc.outcomes[j]!.duel
    }
    expect(duelAgainst('intimidate')).toBeLessThan(duelAgainst('thickfat'))
  })

  it('공개된 상대 대기 포켓몬: 불리하면 교체도 상대 선택지', () => {
    const b = setup(
      [slot('garchomp', { moves: moves('earthquake', 'dragonclaw') })],
      [
        slot('incineroar', { moves: moves('flareblitz') }),
        slot('corviknight', { moves: moves('bravebird') }),
      ],
    )
    // 상대 어흥염을 한 번 내보냈다가 다시 어흥염 (아머까오도 공개)
    b.sendOut('opp', 0, 1)
    b.sendOut('opp', 0, 0)
    const r = open(b)
    const sw = r.opp.find((o) => o.kind === 'switch')
    expect(sw?.weight).toBeGreaterThan(0)
    expect(r.opp.reduce((s, o) => s + o.weight, 0)).toBeCloseTo(1)
    // 상대 교체를 0 으로 하면 사라짐
    useRecWeights().set('oppSwitch', 0)
    expect(open(b).opp.some((o) => o.kind === 'switch')).toBe(false)
  })

  it('맞대결 교체 통계(switchVs): 상대가 내 포켓몬을 만나면 자주 물러나는 쌍이면 교체 비중이 큼', () => {
    const switchWeight = (mult: number | null) => {
      resetNuxtState()
      useState('reg-selected', () => 'M-C')
      const table = {
        format: 'test',
        month: '2026-10',
        battles: 1,
        pokemon: {
          incineroar: {
            count: 1000,
            usage: 0.1,
            moves: [],
            moveShare: [],
            ...(mult != null && { switchVs: { garchomp: mult } }),
          },
        },
      }
      useState('usage-source', () => 'smogon') // 아래 표는 Smogon 경로
      useState('gd-usage', () => ({ [usageFile('single', 'M-C')]: table }))
      const b = setup(
        [slot('garchomp', { moves: moves('earthquake', 'dragonclaw') })],
        [
          slot('incineroar', { moves: moves('flareblitz') }),
          slot('corviknight', { moves: moves('bravebird') }),
        ],
      )
      b.sendOut('opp', 0, 1)
      b.sendOut('opp', 0, 0)
      return open(b).opp.find((o) => o.kind === 'switch')!.weight
    }
    const none = switchWeight(null)
    expect(switchWeight(2)).toBeGreaterThan(none)
    expect(switchWeight(0.5)).toBeLessThan(none)
  })

  it('내 포켓몬이 쓰러지면 내보낼 포켓몬 추천', () => {
    const b = setup(
      [
        slot('garchomp', { moves: moves('earthquake') }),
        slot('gholdengo', { moves: moves('makeitrain') }),
        slot('venusaur', { moves: moves('gigadrain') }),
      ],
      [slot('charizard', { moves: moves('flamethrower') })],
    )
    b.state.value!.sides.mine.mons[0]!.hp = 0
    const r = open(b)
    expect(r.mode).toBe('replace')
    expect(r.options.map((o) => (o.kind === 'switch' ? o.to : -1)).sort()).toEqual([1, 2])
    // 불꽃에 약한 이상해꽃보다 골디가 나음
    expect(r.options[r.best]).toEqual({ kind: 'switch', to: 1 })
  })
})

describe('useRecommend — 날씨·특성·특수 상태', () => {
  const jolly = { nature: 'jolly', sp: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 } }
  const summaryOf = (r: ReturnType<typeof open>, pick: (o: MineOption) => boolean) =>
    r.ranked.find((x) => pick(r.options[x.index]!))!.summary

  it('대타: 먼저 깔면 대타 비용만 내고 상대 공격은 막힘', () => {
    const b = setup(
      [slot('garchomp', { ...jolly, moves: moves('substitute', 'dragonclaw') })],
      [slot('snorlax', { moves: moves('bodyslam') })],
    )
    const s = summaryOf(open(b), (o) => isMove(o, 'substitute'))
    expect(s.pFirst).toBe(1)
    expect(s.myLoss).toBeCloseTo(0.25)
  })

  it('위협으로 들어가면 이번 턴 받는 물리 데미지가 줄어듦', () => {
    const taken = (ability: string) => {
      resetNuxtState()
      const b = setup(
        [slot('garchomp', { moves: moves('earthquake') }), slot('incineroar', { ability })],
        [slot('snorlax', { moves: moves('bodyslam') })],
      )
      return summaryOf(open(b), (o) => o.kind === 'switch' && o.to === 1).myLoss
    }
    expect(taken('intimidate')).toBeLessThan(taken('blaze'))
  })

  it('잔비로 들어가면 이번 턴 받는 불꽃 데미지가 줄어듦', () => {
    const taken = (ability: string) => {
      resetNuxtState()
      const b = setup(
        [slot('garchomp', { moves: moves('earthquake') }), slot('pelipper', { ability })],
        [slot('charizard', { moves: moves('flamethrower') })],
      )
      return summaryOf(open(b), (o) => o.kind === 'switch' && o.to === 1).myLoss
    }
    expect(taken('drizzle')).toBeLessThan(taken('keeneye'))
  })

  it('앙코르: 상대가 변화기를 쓴 뒤면 이후 맞대결이 좋아짐', () => {
    const duel = (last: string) => {
      resetNuxtState()
      const b = setup(
        [slot('garchomp', { ...jolly, moves: moves('encore', 'dragonclaw') })],
        [slot('snorlax', { moves: moves('bodyslam', 'curse') })],
      )
      b.state.value!.sides.opp.mons[0]!.lastMove = last
      return summaryOf(open(b), (o) => isMove(o, 'encore')).duel
    }
    expect(duel('curse')).toBeGreaterThan(duel(''))
  })
})

describe('utils/recommend — 대타', () => {
  it('맞대결: 대타가 막는 만큼 상대가 한 번 더 공격해야 함', () => {
    const d = { mine: 0.6, opp: 0.6, pFirst: 0 }
    expect(duelValue(d, 1, 1)).toBeLessThan(0)
    expect(duelValue({ ...d, absorbMine: 1 }, 1, 1)).toBeGreaterThan(0)
    // 대타가 막은 공격은 본체 HP 를 깎지 않음: 내가 먼저면 2번 공격하는 동안 1번 맞는데 그것을 대타가 막음
    const first = { ...d, pFirst: 1 }
    expect(duelValue(first, 1, 1)).toBeCloseTo(0.5 + 0.5 * 0.4)
    expect(duelValue({ ...first, absorbMine: 1 }, 1, 1)).toBeCloseTo(1)
    expect(duelValue({ ...d, absorbOpp: 1 }, 1, 1)).toBeCloseTo(-1)
  })

  it('대타출동: 그때 HP 가 1/4 보다 많아야 성공, 실패하면 HP 를 내지 않음', () => {
    const x = ex({ opp: hit(0.4, 0.4), mySub: { vs: null }, pFirst: 0 })
    expect(evaluate({ ...x, myHp: 0.66 }).myLoss).toBeCloseTo(0.65)
    const low = evaluate({ ...x, myHp: 0.6 })
    expect(low.myLoss).toBeCloseTo(0.4)
    expect(low.myKo).toBe(0)
    // 상대도 같음
    const y = ex({ mine: hit(0.4, 0.4), oppSub: { vs: null } })
    expect(evaluate({ ...y, oppHp: 0.66 }).oppLoss).toBeCloseTo(0.65)
    expect(evaluate({ ...y, oppHp: 0.6 }).oppLoss).toBeCloseTo(0.4)
  })

  it('먼저 깐 대타를 때림: 통과하는 공격은 본체에, 반동은 대타가 받은 데미지로', () => {
    const recoil = { perDealt: 0.5, onHit: 0.1 }
    const on = (vs: Hit) =>
      evaluate(ex({ mine: hit(0.4, 0.4), pFirst: 0, mySelf: recoil, oppSub: { vs, self: recoil } }))
    expect(on(hit(0.3, 0.3)).oppLoss).toBeCloseTo(0.55)
    expect(on(hit(0.3, 0.3)).myLoss).toBeCloseTo(0.25)
    const blocked = on({ ...hit(0, 0), sub: { dealt: 0.2, broken: 1 } })
    expect(blocked.oppLoss).toBeCloseTo(0.25)
    expect(blocked.myLoss).toBeCloseTo(0.2)
  })

  it('먼저 깔았을 때만 이번 턴 공격을 막고, 비용은 맞힘과 상관없이', () => {
    const x = ex({ opp: hit(0.4, 0.4), mySub: { vs: null } })
    expect(evaluate(x).myLoss).toBeCloseTo(0.25)
    expect(evaluate({ ...x, pFirst: 0 }).myLoss).toBeCloseTo(0.65)
  })
})

describe('utils/recommend — 다음 턴', () => {
  it('쉬는 턴을 하나씩 줄임', () => {
    expect(advanceSkip(undefined)).toEqual({ acts: 1, rest: undefined })
    const a = advanceSkip([
      { turns: 1, p: 0.33 },
      { turns: 2, p: 0.67 },
    ])
    expect(a.acts).toBe(0)
    expect(a.rest).toEqual([
      { turns: 0, p: 0.33 },
      { turns: 1, p: 0.67 },
    ])
    expect(advanceSkip([{ turns: 1, p: 1 }])).toEqual({ acts: 0, rest: undefined })
  })

  it('결과에 둘 다 살아 있는 경우의 HP 와 이번 턴 몫', () => {
    const o = evaluate(ex({ mine: hit(0.3, 0.3), opp: hit(0.2, 0.2) }))
    expect(o.ends).toEqual([
      {
        pivoted: false,
        oppPivoted: false,
        myAte: false,
        oppAte: false,
        p: 1,
        myHp: 0.8,
        oppHp: expect.closeTo(0.7),
      },
    ])
    expect(o.immediate).toBeCloseTo(0.1)
  })
})

describe('useRecommend — 두 턴 앞 · 하품 · 도발', () => {
  const jolly = { nature: 'jolly', sp: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 } }
  const summaryOf = (r: ReturnType<typeof open>, pick: (o: MineOption) => boolean) =>
    r.ranked.find((x) => pick(r.options[x.index]!))!.summary

  it('2턴: 선택지마다 다음 턴 추천이 붙고, 1턴과 같은 선택지', () => {
    const team = () => {
      const b = setup(
        [
          slot('garchomp', { ...jolly, moves: moves('earthquake', 'dragonclaw', 'swordsdance') }),
          slot('rotomwash', { moves: moves('hydropump', 'voltswitch') }),
        ],
        [slot('incineroar', { moves: moves('flareblitz', 'knockoff') })],
      )
      return b
    }
    const one = open(team())
    resetNuxtState()
    useRecWeights().setDepth(2)
    const two = open(team())
    expect(two.depth).toBe(2)
    expect(two.options).toEqual(one.options)
    expect(two.ranked.some((x) => x.summary.next)).toBe(true)
    const next = summaryOf(two, (o) => isMove(o, 'swordsdance')).next!
    expect(next.mi).toBe(0)
  })

  it('하품: 불면이면 효과 없음', () => {
    const duel = (ability: string) => {
      resetNuxtState()
      const b = setup(
        [slot('garchomp', { ...jolly, moves: moves('yawn', 'dragonclaw') })],
        [slot('snorlax', { ability, moves: moves('bodyslam') })],
      )
      return summaryOf(open(b), (o) => isMove(o, 'yawn')).duel
    }
    expect(duel('thickfat')).toBeGreaterThan(duel('insomnia'))
  })

  it('도발: 먼저 맞히면 HP 가 적은 상대의 이번 턴 회복을 막음 (둔감이면 못 막음)', () => {
    const score = (ability: string) => {
      resetNuxtState()
      const b = setup(
        [slot('garchomp', { ...jolly, moves: moves('taunt', 'dragonclaw') })],
        [slot('slowbro', { ability, moves: moves('recover', 'scald') })],
      )
      b.state.value!.sides.opp.mons[0]!.hp = 30
      const r = open(b)
      const x = r.ranked.find((x) => isMove(r.options[x.index]!, 'taunt'))!
      const j = r.opp.findIndex((o) => o.kind === 'move' && o.move === 'recover')
      return x.outcomes[j]!.score
    }
    expect(score('regenerator')).toBeGreaterThan(score('oblivious'))
  })
})

describe('utils/recommend — 길동무', () => {
  it('먼저 쓰고 쓰러지면 상대도 쓰러짐, 나중이면 효과 없음', () => {
    const x = ex({ opp: hit(1, 1, 1), myDestinyBond: true })
    expect(evaluate(x).oppKo).toBe(1)
    expect(evaluate({ ...x, pFirst: 0 }).oppKo).toBe(0)
  })
})

describe('useRecommend — 데이터에 효과가 없는 기술', () => {
  const jolly = { nature: 'jolly', sp: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 } }
  const pick = (r: ReturnType<typeof open>, move: string) =>
    r.ranked.find((x) => isMove(r.options[x.index]!, move))!

  it('잠자기: HP 가 적으면 크게 회복, 가득이면 실패', () => {
    const loss = (hp: number) => {
      resetNuxtState()
      const b = setup(
        [slot('snorlax', { moves: moves('rest', 'bodyslam') })],
        [slot('slowbro', { moves: moves('scald') })],
      )
      const m = b.state.value!.sides.mine.mons[0]!
      m.hp = Math.round(b.maxHp('mine', 0) * hp)
      return pick(open(b), 'rest').summary.myLoss
    }
    expect(loss(0.3)).toBeLessThan(0)
    expect(loss(1)).toBeGreaterThan(0)
  })

  it('아픔나누기: 내 HP 가 적으면 상대 HP 를 깎고 나는 회복', () => {
    const b = setup(
      [slot('gengar', { moves: moves('painsplit', 'shadowball') })],
      [slot('snorlax', { moves: moves('bodyslam') })],
    )
    const m = b.state.value!.sides.mine.mons[0]!
    m.hp = Math.round(b.maxHp('mine', 0) * 0.2)
    const s = pick(open(b), 'painsplit').summary
    expect(s.oppLoss).toBeGreaterThan(0.2)
  })

  it('울부짖기: 랭크를 올린 상대를 공개된 대기 포켓몬으로 바꾸면 이후 맞대결이 좋아짐', () => {
    const duel = (withBench: boolean) => {
      resetNuxtState()
      const b = setup(
        [slot('garchomp', { ...jolly, moves: moves('roar', 'earthquake') })],
        [
          slot('snorlax', { moves: moves('bodyslam') }),
          ...(withBench ? [slot('incineroar', { moves: moves('flareblitz') })] : []),
        ],
      )
      if (withBench) {
        b.sendOut('opp', 0, 1)
        b.sendOut('opp', 0, 0)
      }
      b.state.value!.sides.opp.mons[0]!.boosts.atk = 4
      useRecWeights().set('oppSwitch', 0)
      return pick(open(b), 'roar').summary.duel
    }
    expect(duel(true)).toBeGreaterThan(duel(false))
  })

  // ── 상대가 모두 공개된 배틀에서 칸 하나의 턴 뒤 맞대결 ──
  type Battle = ReturnType<typeof setup>
  type Mon = Battle['state']['value'] & object
  const chomp = (...m: string[]) => slot('garchomp', { ...jolly, moves: moves(...m) })
  const lax = (x: Partial<TeamSlot> = {}) =>
    slot('snorlax', { moves: moves('bodyslam', 'batonpass', 'recover'), ...x })
  const cat = slot('incineroar', { moves: moves('flareblitz', 'batonpass', 'recover') })
  const zard = slot('charizard', { moves: moves('flamethrower') })
  // 상대는 모두 공개, 대기 포켓몬과의 맞대결은 빼고 필드 포켓몬끼리만
  const start = (mine: TeamSlot[], opp: TeamSlot[], edit?: (s: Mon) => void) => {
    resetNuxtState()
    const b = setup(mine, opp)
    for (let i = opp.length - 1; i >= 0; i--) b.sendOut('opp', 0, i)
    edit?.(b.state.value!)
    useRecWeights().set('bench', 0)
    return b
  }
  // 선택지: 기술 id 또는 교체할 포켓몬 번호 (교체기는 'batonpass>1')
  const is = (key: string | number) => (o: MineOption | OppOption) => {
    if (typeof key === 'number') return o.kind === 'switch' && o.to === key
    const [m, to] = key.split('>')
    return o.kind === 'move' && o.move === m && (to == null || o.pivotTo === Number(to))
  }
  const weather =
    (key: string, cur = 0) =>
    (s: Mon) =>
      void Object.assign(s.weather, { key, cur, total: 5 })
  const duel = (b: Battle, my: string | number, foe: string | number) => {
    const r = open(b)
    return r.ranked.find((x) => is(my)(r.options[x.index]!))!.outcomes[r.opp.findIndex(is(foe))]!
      .duel
  }

  // 이번 턴 물러난 포켓몬이 같은 턴에 다시 끌려 나옴 = 처음부터 대기하던 그 포켓몬이 끌려 나온 것과 같음
  describe('강제 교체: 방금 물러난 포켓몬도 다시 나올 수 있음', () => {
    it('상대가 교체·배턴터치로 물러남 (랭크는 사라짐)', () => {
      const me = [chomp('roar', 'earthquake')]
      const want = duel(start(me, [cat, lax()]), 'roar', 'recover')
      const b = start(me, [lax(), cat], (s) => (s.sides.opp.mons[0]!.boosts.atk = 4))
      expect(duel(b, 'roar', 1)).toBeCloseTo(want, 9)
      expect(duel(b, 'roar', 'batonpass')).toBeCloseTo(want, 9)
      // 끌려 나오지 않으면 들어온 포켓몬과의 맞대결
      expect(duel(b, 'earthquake', 'batonpass')).not.toBeCloseTo(want, 2)
    })

    it('내가 교체·배턴터치로 물러난 뒤 상대가 울부짖기', () => {
      const foe = [chomp('roar', 'earthquake')]
      const want = duel(start([cat, lax()], foe), 'recover', 'roar')
      const b = start([lax(), cat], foe, (s) => (s.sides.mine.mons[0]!.boosts.atk = 4))
      expect(duel(b, 1, 'roar')).toBeCloseTo(want, 9)
      expect(duel(b, 'batonpass', 'roar')).toBeCloseTo(want, 9)
    })

    it('다른 대기 포켓몬이 있으면 고르게 나눔 (들어온 포켓몬은 빠짐)', () => {
      const only = (x: TeamSlot) => duel(start([chomp('roar')], [cat, x]), 'roar', 'recover')
      const want = (only(lax()) + only(zard)) / 2
      const b = start([chomp('roar')], [lax(), cat, zard])
      expect(duel(b, 'roar', 1)).toBeCloseTo(want, 9)
      expect(duel(b, 'roar', 'batonpass>1')).toBeCloseTo(want, 9)
      const mine = (x: TeamSlot) => duel(start([cat, x], [chomp('roar')]), 'recover', 'roar')
      const c = start([lax(), cat, zard], [chomp('roar')])
      const both = (mine(lax()) + mine(zard)) / 2
      expect(duel(c, 1, 'roar')).toBeCloseTo(both, 9)
      expect(duel(c, 'batonpass>1', 'roar')).toBeCloseTo(both, 9)
    })

    it('드래곤테일은 명중률만큼, 빗나가면 들어온 포켓몬 그대로', () => {
      // 들어온 포켓몬이 받은 데미지는 끌려 나온 포켓몬에게 없음
      const me = [chomp('dragontail', 'dragonclaw', 'roar')]
      const back = duel(start(me, [cat, lax()]), 'roar', 'recover')
      const b = start(me, [lax(), cat])
      const r = open(b)
      const at = (m: string) =>
        r.ranked.find((x) => is(m)(r.options[x.index]!))!.outcomes[r.opp.findIndex(is(1))]!
      expect(at('dragontail').oppLoss).toBeGreaterThan(0.1)
      // 0.9 × 끌려 나온 잠만보 + 0.1 × (−1 ~ 1)
      expect(Math.abs(at('dragontail').duel - 0.9 * back)).toBeLessThanOrEqual(0.1)
      expect(at('dragonclaw').duel).not.toBeCloseTo(at('dragontail').duel, 1)
    })

    it('설치기를 다시 밟고, 재생력은 회복한 HP 로', () => {
      const rock = (s: Mon) => {
        for (const side of ['mine', 'opp'] as const) s.sides[side].hazards.stealthrock = 1
      }
      const at = (species: string, hp: number, ability: string) => {
        const x = slot(species, { ability, moves: moves('bodyslam', 'batonpass') })
        const set = (i: number) => (s: Mon) => {
          rock(s)
          s.sides.opp.mons[i]!.hp = hp
        }
        const b = start([chomp('roar')], [x, cat], set(0))
        const heal = ability === 'regenerator' ? 100 / 3 : 0
        const want = start([chomp('roar')], [cat, x], (s) => {
          rock(s)
          s.sides.opp.mons[1]!.hp = Math.min(100, hp + heal)
        })
        return [
          duel(b, 'roar', 1),
          duel(b, 'roar', 'batonpass'),
          duel(want, 'roar', 'recover'),
        ] as const
      }
      for (const [species, hp, ability] of [
        ['charizard', 70, 'blaze'],
        ['slowbro', 40, 'regenerator'],
        ['slowbro', 40, 'oblivious'],
      ] as const) {
        const [swap, pass, want] = at(species, hp, ability)
        expect(swap).toBeCloseTo(want, 6)
        expect(pass).toBeCloseTo(want, 6)
      }
      expect(at('slowbro', 40, 'regenerator')[0]).toBeLessThan(at('slowbro', 40, 'oblivious')[0])
    })

    it('잠든 채 교체한 포켓몬이 다시 나오면 아직 잠들어 있음', () => {
      const at = (status: '' | 'slp', tried = 0) =>
        duel(
          start([chomp('roar', 'earthquake')], [lax(), cat], (s) =>
            Object.assign(s.sides.opp.mons[0]!, { status, toxicTurn: tried }),
          ),
          'roar',
          1,
        )
      // 다음 턴에 반드시 깨면(2번 시도) 깨어 있는 것과 같음
      expect(at('slp')).toBeGreaterThan(at('slp', 1))
      expect(at('slp', 1)).toBeGreaterThan(at(''))
      expect(at('slp', 2)).toBeCloseTo(at(''), 9)
    })

    it('이번 턴 메가진화하고 물러난 포켓몬은 메가진화한 채로 다시 나옴', () => {
      const y = slot('charizard', {
        item: 'charizarditey',
        moves: moves('flamethrower', 'batonpass'),
      })
      const foe = [chomp('roar', 'dragonclaw')]
      // 다시 나올 때 메가리자몽Y 의 가뭄이 발동
      const want = duel(start([cat, y], foe, weather('sun')), 'recover', 'roar')
      const r = open(start([y, cat], foe))
      const at = (mega: boolean) =>
        r.ranked.find((x) => {
          const o = r.options[x.index]!
          return isMove(o, 'batonpass') && o.kind === 'move' && o.mega === mega
        })!.outcomes[r.opp.findIndex(is('roar'))]!.duel
      expect(at(true)).toBeCloseTo(want, 9)
      expect(at(false)).not.toBeCloseTo(want, 3)
    })

    // 끌려 나오며 발동한 등장 특성 = 그 특성이 아닌 포켓몬이 끌려 나왔고, 효과는 처음부터 있던 배틀
    describe('끌려 나온 포켓몬의 등장 특성', () => {
      // side: 끌려 나오는 쪽. how: 맞는 쪽이 이번 턴 고르는 행동
      const drag = (
        side: 'mine' | 'opp',
        team: TeamSlot[],
        how: string | number,
        edit?: (s: Mon) => void,
        user: Partial<TeamSlot> = {},
      ) => {
        const roar = [{ ...chomp('roar', 'dragonclaw'), ...user }]
        return side === 'opp'
          ? duel(start(roar, team, edit), 'roar', how)
          : duel(start(team, roar, edit), how, 'roar')
      }
      const sides = ['mine', 'opp'] as const
      const foeOf = (side: 'mine' | 'opp') => (side === 'mine' ? 'opp' : 'mine')
      const as = (species: string, ability: string, ...m: string[]) =>
        slot(species, { ability, moves: moves(...m) })
      const atk = (side: 'mine' | 'opp', n: number) => (s: Mon) => {
        s.sides[foeOf(side)].mons[0]!.boosts.atk = n
      }

      it('위협: 강제 교체를 쓴 쪽의 공격 −1 (양쪽 공통)', () => {
        const fire = (ability: string) => as('incineroar', ability, 'flareblitz', 'batonpass')
        for (const side of sides) {
          const got = drag(side, [lax(), fire('intimidate')], 'recover')
          expect(got).toBeCloseTo(drag(side, [lax(), fire('blaze')], 'recover', atk(side, -1)), 9)
          expect(got).not.toBeCloseTo(drag(side, [lax(), fire('blaze')], 'recover'), 3)
          // 정신력이면 그대로, 오기면 +1
          const with2 = (ability: string, inAb: string, n = 0) =>
            drag(side, [lax(), fire(inAb)], 'recover', atk(side, n), { ability })
          expect(with2('innerfocus', 'intimidate')).toBeCloseTo(with2('innerfocus', 'blaze'), 9)
          expect(with2('defiant', 'intimidate')).toBeCloseTo(with2('defiant', 'blaze', 1), 9)
        }
      })

      it('날씨·필드: 끌려 나온 경우에만 바뀜', () => {
        const cases = [
          ['charizard', 'drought', 'blaze', 'flamethrower', weather('sun')],
          ['pelipper', 'drizzle', 'keeneye', 'surf', weather('rain')],
          [
            'raichu',
            'electricsurge',
            'static',
            'thunderbolt',
            (s: Mon) => void Object.assign(s.terrain, { key: 'electric', cur: 0, total: 5 }),
          ],
        ] as const
        for (const side of sides)
          for (const [species, ability, plain, move, on] of cases) {
            // 땅 타입에 전기는 통하지 않아서 상대는 한카리아스 대신 잠만보
            const user = lax({ moves: moves('roar', 'bodyslam') })
            const got = drag(side, [cat, as(species, ability, move)], 'recover', undefined, user)
            const want = drag(side, [cat, as(species, plain, move)], 'recover', on, user)
            const none = drag(side, [cat, as(species, plain, move)], 'recover', undefined, user)
            expect(got).toBeCloseTo(want, 9)
            expect(got).not.toBeCloseTo(none, 3)
          }
      })

      it('후보가 여럿이면 그 포켓몬이 나온 경우에만 적용', () => {
        const sun = as('charizard', 'drought', 'flamethrower')
        const fire = as('incineroar', 'intimidate', 'flareblitz')
        for (const side of sides) {
          const one = (x: TeamSlot) => drag(side, [lax(), x], 'recover')
          expect(drag(side, [lax(), sun, fire], 'recover')).toBeCloseTo(
            (one(sun) + one(fire)) / 2,
            9,
          )
        }
      })

      it('이미 켜져 있던 같은 날씨는 남은 턴 그대로 (이번 턴에 끝남)', () => {
        const sun = (ability: string) => as('charizard', ability, 'flamethrower')
        for (const side of sides) {
          const at = (ability: string, cur: number) =>
            drag(side, [lax(), sun(ability)], 'recover', weather('sun', cur))
          expect(at('drought', 4)).toBeCloseTo(at('blaze', 4), 9)
          expect(at('drought', 3)).not.toBeCloseTo(at('drought', 4), 3)
        }
      })

      it('이번 턴 교체·배턴터치로 바뀐 뒤 끌려 나와도 (물러난 포켓몬은 다시 발동)', () => {
        const back = (ability: string) => as('incineroar', ability, 'flareblitz', 'batonpass')
        const sun = (ability: string) => as('charizard', ability, 'flamethrower', 'batonpass')
        for (const side of sides)
          for (const how of [1, 'batonpass']) {
            // 처음 나올 때 이미 발동한 것은 없앤 뒤
            expect(drag(side, [back('intimidate'), lax()], how, atk(side, 0))).toBeCloseTo(
              drag(side, [back('blaze'), lax()], how, atk(side, -1)),
              9,
            )
            expect(drag(side, [sun('drought'), lax()], how, weather(''))).toBeCloseTo(
              drag(side, [sun('blaze'), lax()], how, weather('sun')),
              9,
            )
          }
      })

      it('대기 포켓몬으로 바꿔 받을 여지와 두 턴 앞에도 같은 날씨·랭크로', () => {
        const at = (
          side: 'mine' | 'opp',
          x: TeamSlot,
          edit?: (s: Mon) => void,
          depth: 1 | 2 = 1,
        ) => {
          const roar = [chomp('roar', 'dragonclaw'), zard]
          const team = [lax(), x]
          const b = side === 'opp' ? start(roar, team, edit) : start(team, roar, edit)
          useRecWeights().set('bench', 0.5)
          useRecWeights().set('oppSwitch', 0)
          useRecWeights().setDepth(depth)
          const r = open(b)
          expect(r.depth).toBeGreaterThanOrEqual(depth)
          const [my, foe] = side === 'opp' ? ['roar', 'recover'] : ['recover', 'roar']
          return r.ranked.find((o) => is(my)(r.options[o.index]!))!.outcomes[
            r.opp.findIndex(is(foe))
          ]!.score
        }
        const sun = (ability: string) => as('charizard', ability, 'flamethrower')
        const fire = (ability: string) => as('incineroar', ability, 'flareblitz')
        for (const side of sides)
          for (const depth of [1, 2] as const) {
            expect(at(side, sun('drought'), undefined, depth)).toBeCloseTo(
              at(side, sun('blaze'), weather('sun'), depth),
              6,
            )
            // 두 턴 앞에서는 또 끌려 나오며 다시 발동할 수 있어서 방향만
            const got = at(side, fire('intimidate'), undefined, depth)
            if (depth === 1)
              expect(got).toBeCloseTo(at(side, fire('blaze'), atk(side, -1), depth), 6)
            const gain = got - at(side, fire('blaze'), undefined, depth)
            expect(side === 'mine' ? gain : -gain).toBeGreaterThan(0.005)
          }
      })
    })

    it('들어온 포켓몬에게 통하지 않으면 끌려 나오지 않음', () => {
      const same = (move: string, plain: string, into: TeamSlot, how: string | number) => {
        const b = start([chomp(move, plain, 'earthquake')], [lax(), into])
        expect(duel(b, move, how)).toBeCloseTo(duel(b, plain, how), 9)
        const c = start([lax(), into], [chomp(move, plain, 'earthquake')])
        expect(duel(c, how, move)).toBeCloseTo(duel(c, how, plain), 9)
      }
      const kommo = slot('kommoo', { ability: 'soundproof', moves: moves('dragonclaw') })
      const fairy = slot('clefable', { ability: 'unaware', moves: moves('moonblast') })
      for (const how of [1, 'batonpass']) {
        same('roar', 'recover', kommo, how)
        same('dragontail', 'dragonclaw', fairy, how)
      }
    })

    describe('맞아도 교체되지 않음 (흡반·파수견·뿌리박기·대타)', () => {
      type Case = { foe: TeamSlot; ability?: string; edit?: (s: Mon, side: 'mine' | 'opp') => void }
      const claw = 'dragonclaw'
      // 대기 포켓몬이 있을 때와 없을 때 턴 뒤 맞대결이 같으면 강제 교체가 없는 것 [내 기술, 상대 기술]
      const drags = (move: string, x: Case, foeMove = 'recover') =>
        (['opp', 'mine'] as const).map((side) => {
          const at = (bench: TeamSlot[]) => {
            const user = [chomp(move, claw)].map((u) => ({
              ...u,
              ability: x.ability ?? 'roughskin',
            }))
            const team = [x.foe, ...bench]
            const edit = (s: Mon) => x.edit?.(s, side)
            return side === 'opp'
              ? duel(start(user, team, edit), move, foeMove)
              : duel(start(team, user, edit), foeMove, move)
          }
          return Math.abs(at([cat]) - at([])) > 1e-9
        })
      const both = [true, true]
      const none = [false, false]
      const all = ['dragontail', 'circlethrow', 'roar', 'whirlwind']
      const use = moves('bodyslam', 'recover', 'substitute', 'ingrain')
      const mala = (ability: string) => slot('malamar', { ability, moves: use })
      const vol =
        (key: string): Case['edit'] =>
        (s, side) => {
          s.sides[side].mons[0]!.volatiles[key] = 1
        }

      it('흡반·파수견은 교체되지 않고, 틀깨기는 특성을 무시', () => {
        for (const move of all) {
          expect(drags(move, { foe: mala('contrary') })).toEqual(both)
          expect(drags(move, { foe: mala('suctioncups') })).toEqual(none)
          expect(drags(move, { foe: mala('suctioncups'), ability: 'moldbreaker' })).toEqual(both)
          const dog = slot('mabosstiff', { ability: 'guarddog', moves: use })
          expect(drags(move, { foe: dog })).toEqual(none)
        }
      })

      it('뿌리박기: 지금 뿌리내렸거나 이번 턴 먼저 쓰면 (틀깨기여도)', () => {
        for (const move of all) {
          const x = { foe: lax({ moves: use }), ability: 'moldbreaker' }
          expect(drags(move, { ...x, edit: vol('ingrain') })).toEqual(none)
          expect(drags(move, x, 'ingrain')).toEqual(none)
        }
      })

      it('대타는 드래곤테일·배대뒤치기만 막고, 틈새포착은 통과', () => {
        const x = { foe: lax({ moves: use }) }
        for (const move of all) {
          const want = move === 'roar' || move === 'whirlwind' ? both : none
          expect(drags(move, { ...x, edit: vol('substitute') })).toEqual(want)
          expect(drags(move, x, 'substitute')).toEqual(want)
          const pierce = { ...x, ability: 'infiltrator' }
          expect(drags(move, { ...pierce, edit: vol('substitute') })).toEqual(both)
        }
      })

      it('두 턴 앞: 이번 턴 쓴 뿌리박기는 다음 턴에도 남아 있음', () => {
        // 대기 포켓몬이 있어도 없을 때와 점수가 같으면 다음 턴에도 교체되지 않는 것
        const at = (move: string, bench: TeamSlot[]) => {
          const b = start([chomp('roar')], [lax({ moves: moves('ingrain', 'recover') }), ...bench])
          useRecWeights().set('oppSwitch', 0)
          useRecWeights().setDepth(2)
          const r = open(b)
          expect(r.depth).toBe(2)
          return r.ranked[0]!.outcomes[r.opp.findIndex(is(move))]!.score
        }
        expect(at('ingrain', [cat])).toBeCloseTo(at('ingrain', []), 9)
        expect(at('recover', [cat])).not.toBeCloseTo(at('recover', []), 3)
      })

      it('교체로 들어온 흡반, 배턴터치로 넘긴 대타·뿌리박기도', () => {
        // 들어온 포켓몬이 그대로 있으면 물러난 포켓몬의 HP 와 상관없음
        const same = (move: string, into: TeamSlot, how: string | number, edit?: Case['edit']) => {
          for (const side of ['opp', 'mine'] as const) {
            const at = (hp: number) => {
              const set = (s: Mon) => {
                edit?.(s, side)
                const m = s.sides[side].mons[0]!
                m.hp = side === 'opp' ? hp : Math.round((m.hp * hp) / 100)
              }
              const user = [chomp(move, claw)]
              return side === 'opp'
                ? duel(start(user, [lax(), into], set), move, how)
                : duel(start([lax(), into], user, set), how, move)
            }
            expect(at(40)).toBeCloseTo(at(100), 9)
          }
        }
        for (const move of ['roar', 'dragontail'])
          for (const how of [1, 'batonpass']) same(move, mala('suctioncups'), how)
        same('roar', cat, 'batonpass', vol('ingrain'))
        same('dragontail', cat, 'batonpass', vol('substitute'))
      })
    })

    it('두 턴 앞: 다시 끌려 나온 포켓몬으로 다음 턴을 계산', () => {
      const b = start([lax(), cat], [chomp('roar')])
      useRecWeights().setDepth(2)
      const r = open(b)
      expect(r.ranked.find((x) => is(1)(r.options[x.index]!))!.summary.next!.mi).toBe(0)
      expect(r.ranked.find((x) => is('batonpass')(r.options[x.index]!))!.summary.next!.mi).toBe(0)
    })
  })

  // 쓰는 쪽을 내 쪽·상대 쪽에 번갈아 [쓴 쪽이 잃은 HP, 쓰러짐]
  describe('무릎차기류의 반동', () => {
    const lop = (x: Partial<TeamSlot> = {}) =>
      slot('lopunny', { ...jolly, moves: moves('highjumpkick', 'return'), ...x })
    const ghost = slot('gengar', { moves: moves('shadowball', 'protect', 'recover') })
    const guard = slot('snorlax', { moves: moves('protect', 'spikyshield', 'recover') })
    const kick = (
      side: 'mine' | 'opp',
      user: TeamSlot,
      foe: TeamSlot[],
      how: string | number,
      edit?: (s: Mon) => void,
    ) => {
      const b = side === 'mine' ? start([user], foe, edit) : start(foe, [user], edit)
      const r = open(b)
      const [my, opp] = side === 'mine' ? ['highjumpkick', how] : [how, 'highjumpkick']
      const o = r.ranked.find((x) => is(my)(r.options[x.index]!))!.outcomes[
        r.opp.findIndex(is(opp))
      ]!
      const max = b.maxHp(side, 0)
      return {
        loss: side === 'mine' ? o.myLoss : o.oppLoss,
        ko: side === 'mine' ? o.myKo : o.oppKo,
        half: Math.floor(max / 2) / max,
      }
    }
    const sides = ['mine', 'opp'] as const

    it('무효(고스트)·교체로 들어온 고스트·방어에 막히면 최대 HP 1/2', () => {
      for (const side of sides) {
        for (const [foe, how] of [
          [[ghost], 'recover'],
          [[lax(), ghost], 1],
          [[guard], 'protect'],
          [[ghost], 'protect'],
        ] as const) {
          const got = kick(side, lop(), [...foe], how)
          expect(got.loss).toBeCloseTo(got.half, 9)
          expect(got.ko).toBe(0)
        }
        // 최대 HP 가 홀수면 내림
        const odd = (hp: number) => kick(side, lop({ sp: { ...jolly.sp, hp } }), [ghost], 'recover')
        const got = [odd(0), odd(1)]
        if (side === 'mine') expect(got.some((x) => x.half < 0.5)).toBe(true)
        for (const x of got) expect(x.loss).toBeCloseTo(x.half, 9)
        // 니들가드의 1/8 도 같이
        const spiky = kick(side, lop(), [guard], 'spikyshield')
        expect(spiky.loss).toBeCloseTo(spiky.half + 1 / 8, 9)
      }
    })

    it('빗나갈 확률(10%)만큼, 노가드면 없음. 매직가드면 무효여도 없음', () => {
      for (const side of sides) {
        const miss = kick(side, lop(), [lax()], 'recover')
        expect(miss.loss).toBeCloseTo(0.1 * miss.half, 9)
        expect(kick(side, lop({ ability: 'noguard' }), [lax()], 'recover').loss).toBeCloseTo(0, 9)
        for (const foe of [ghost, guard])
          for (const how of foe === ghost ? ['recover'] : ['protect', 'spikyshield'])
            expect(kick(side, lop({ ability: 'magicguard' }), [foe], how).loss).toBeCloseTo(0, 9)
      }
    })

    it('HP 가 1/2 이하면 쓰러짐 (무효면 늘, 빗나갈 확률만큼)', () => {
      const low = (side: 'mine' | 'opp') => (s: Mon) => {
        const m = s.sides[side].mons[0]!
        m.hp = Math.floor(m.hp * 0.4)
      }
      for (const side of sides) {
        expect(kick(side, lop(), [ghost], 'recover', low(side)).ko).toBeCloseTo(1, 9)
        expect(kick(side, lop(), [guard], 'protect', low(side)).ko).toBeCloseTo(1, 9)
        expect(kick(side, lop(), [lax()], 'recover', low(side)).ko).toBeCloseTo(0.1, 9)
      }
    })

    it('턴 뒤 맞대결에서도 빗나갈 확률만큼 잃음', () => {
      const at = (ability: string) => {
        // 이번 턴에는 쓰지 않고, 다음 턴부터 쓸 때의 몫만
        const user = lop({ ability, moves: moves('highjumpkick', 'recover') })
        return [
          duel(start([user], [lax()]), 'recover', 'recover'),
          -duel(start([lax()], [user]), 'recover', 'recover'),
        ]
      }
      const guard = at('magicguard')
      at('limber').forEach((v, i) => expect(v).toBeLessThan(guard[i]! - 0.01))
    })
  })

  // 메가진화하며 발동한 특성 = 그 효과가 처음부터 있던 배틀. user 를 내 쪽·상대 쪽에 번갈아
  describe('메가진화하며 발동하는 특성', () => {
    const sides = ['mine', 'opp'] as const
    type Side = (typeof sides)[number]
    const foeOf = (side: Side): Side => (side === 'mine' ? 'opp' : 'mine')
    const as = (species: string, x: Partial<TeamSlot>, ...m: string[]) =>
      slot(species, { ...jolly, ...x, moves: moves(...m) })
    const megaY = as('charizard', { item: 'charizarditey' }, 'flamethrower', 'recover', 'uturn')
    const terrain = (key: string) => (s: Mon) =>
      void Object.assign(s.terrain, { key, cur: 0, total: 5 })
    const atk = (side: Side, n: number) => (s: Mon) => {
      s.sides[side].mons[0]!.boosts.atk = n
    }
    // [쓴 쪽이 준·받은 데미지, 턴 뒤 맞대결, 먼저 움직일 확률, 점수] (쓴 쪽 기준 부호)
    const run = (
      side: Side,
      user: TeamSlot[],
      foe: TeamSlot[],
      move: string | number,
      how: string | number,
      edit?: (s: Mon) => void,
      x: { mega?: boolean; set?: () => void } = {},
    ) => {
      const b = side === 'mine' ? start(user, foe, edit) : start(foe, user, edit)
      x.set?.()
      const r = open(b)
      const mega = x.mega ?? true
      const [my, opp] = side === 'mine' ? [move, how] : [how, move]
      // 이미 메가진화한 포켓몬은 선택지가 한 가지
      const rows = r.ranked.filter((o) => is(my)(r.options[o.index]!))
      const cols = r.opp.map((o, i) => ({ o, i })).filter(({ o }) => is(opp)(o))
      const megaOf = (y: MineOption) => y.kind === 'move' && y.mega
      const row =
        (side === 'mine' && rows.find((o) => megaOf(r.options[o.index]!) === mega)) || rows[0]!
      const delayed = ({ o }: (typeof cols)[number]) => o.kind === 'move' && !!o.noMega
      const col = ((side === 'opp' && cols.find((o) => delayed(o) !== mega)) || cols[0]!).i
      const o = row.outcomes[col]!
      const k = side === 'mine' ? 1 : -1
      const [dealt, taken] = side === 'mine' ? [o.oppLoss, o.myLoss] : [o.myLoss, o.oppLoss]
      return [dealt, taken, k * o.duel, k * (o.pFirst - 0.5), k * o.score]
    }
    const same = (a: number[], z: number[], digits = 9) =>
      a.forEach((v, i) => expect(v).toBeCloseTo(z[i]!, digits))

    it('날씨·필드: 이번 턴 공격과 턴 뒤에 반영, 미루면 없음', () => {
      const raichu = as('raichu', { item: 'raichunitex' }, 'thunderbolt')
      for (const side of sides)
        for (const [user, move, on] of [
          [megaY, 'flamethrower', weather('sun')],
          [raichu, 'thunderbolt', terrain('electric')],
        ] as const) {
          const got = run(side, [user], [lax()], move, 'bodyslam')
          same(got, run(side, [user], [lax()], move, 'bodyslam', on))
          const late = run(side, [user], [lax()], move, 'bodyslam', undefined, { mega: false })
          const lateOn = run(side, [user], [lax()], move, 'bodyslam', on, { mega: false })
          expect(late[0]).toBeLessThan(lateOn[0]! - 0.02)
        }
    })

    it('위협: 상대의 공격 −1 (정신력이면 그대로)', () => {
      const mane = as('manectric', { item: 'manectite' }, 'thunderbolt')
      for (const side of sides) {
        const foe = (ability: string) => [lax({ ability })]
        const got = run(side, [mane], foe('immunity'), 'thunderbolt', 'bodyslam')
        const calm = foe('innerfocus')
        same(got, run(side, [mane], calm, 'thunderbolt', 'bodyslam', atk(foeOf(side), -1)))
        expect(got[1]).toBeLessThan(run(side, [mane], calm, 'thunderbolt', 'bodyslam')[1]! - 0.02)
      }
    })

    it('교체가 먼저: 들어온 잔비 뒤에 가뭄이 남고, 들어온 포켓몬이 위협을 받음', () => {
      const mane = as('manectric', { item: 'manectite' }, 'thunderbolt')
      const bird = (ability: string) => as('pelipper', { ability }, 'surf')
      for (const side of sides) {
        same(
          run(side, [megaY], [lax(), bird('drizzle')], 'flamethrower', 1),
          run(side, [megaY], [lax(), bird('keeneye')], 'flamethrower', 1, weather('sun')),
        )
        const into = (ability: string) =>
          run(side, [mane], [cat, lax({ ability })], 'thunderbolt', 1)[2]!
        expect(into('immunity')).toBeGreaterThan(into('innerfocus') + 0.005)
      }
    })

    it('둘 다 메가진화하면 느린 쪽(트릭룸이면 빠른 쪽)의 날씨가 남음', () => {
      const tar = as('tyranitar', { ability: 'unnerve', item: 'tyranitarite' }, 'crunch')
      // 한쪽은 이미 메가진화한 배틀 (그쪽 특성은 지금 발동하지 않음)
      const done = (side: Side) => (s: Mon) =>
        void Object.assign(s.sides[side].mons[0]!, { megaOn: true, megaUsed: true })
      const room = (s: Mon) => void (s.rooms.trickroom = { cur: 0, total: 5 })
      for (const side of sides) {
        const at = (edit?: (s: Mon) => void) =>
          run(side, [megaY], [tar], 'flamethrower', 'crunch', edit)
        same(at(), at(done(side)))
        same(
          at(room),
          at((s) => {
            room(s)
            done(foeOf(side))(s)
          }),
        )
        expect(at(room)[0]).toBeGreaterThan(at()[0]! + 0.02)
      }
    })

    it('스피드: 새 쾌청에 엽록소는 빨라지고, 메가이상해꽃(두꺼운지방)은 그대로', () => {
      for (const side of sides)
        for (const item of ['', 'venusaurite']) {
          const saur = as('venusaur', { ability: 'chlorophyll', item }, 'sludgebomb')
          const at = (edit?: (s: Mon) => void) =>
            run(side, [megaY], [saur], 'flamethrower', 'sludgebomb', (s) => {
              s.sides.opp.mons[0]!.abilityKnown = true
              edit?.(s)
            })
          same(at(), at(weather('sun')))
          if (item) expect(at()[3]).toBeGreaterThan(-0.4)
          else expect(at()[3]).toBeCloseTo(-0.5, 9)
        }
    })

    it('아직 메가진화하지 않은 포켓몬도 턴 뒤 맞대결에서는 발동하는 것으로', () => {
      for (const side of sides) {
        // 교체로 들어온 뒤
        const into = (edit?: (s: Mon) => void) =>
          run(side, [cat, megaY], [lax()], 1, 'recover', edit)
        expect(into()[2]).toBeCloseTo(into(weather('sun'))[2]!, 9)
        // 교체기로 들어온 뒤, 다른 포켓몬이 이미 메가진화했으면 못 함
        const chomped = as('garchomp', { item: 'garchompite' }, 'dragonclaw')
        const turn = as('incineroar', { ability: 'blaze' }, 'uturn')
        const pivot = (used: boolean, edit?: (s: Mon) => void) =>
          run(
            side,
            [turn, megaY, chomped],
            [lax()],
            'uturn>1',
            'recover',
            (s) => {
              if (used) s.sides[side].mons[2]!.megaUsed = true
              edit?.(s)
            },
            { mega: false },
          )
        if (side === 'mine') {
          expect(pivot(false)[2]).toBeGreaterThan(pivot(true)[2]! + 0.01)
        }
      }
    })

    it('쓰러진 뒤 교체: 상대가 곧 메가진화할 날씨를 반영', () => {
      const at = (edit?: (s: Mon) => void) => {
        const b = start([cat, lax()], [megaY], (s) => {
          s.sides.mine.mons[0]!.hp = 0
          edit?.(s)
        })
        const r = open(b)
        expect(r.mode).toBe('replace')
        return r.ranked[0]!.summary.duel
      }
      expect(at()).toBeCloseTo(at(weather('sun')), 9)
    })

    it('이번 턴 메가진화하면 대기 포켓몬은 더 메가진화하지 못하는 것으로', () => {
      const chomped = as('garchomp', { item: 'garchompite' }, 'dragonclaw')
      const set = () => useRecWeights().set('bench', 0.5)
      for (const side of sides) {
        const at = (item: string) =>
          run(
            side,
            [megaY, { ...chomped, item }],
            [as('garchomp', {}, 'rockslide', 'recover')],
            'flamethrower',
            'recover',
            undefined,
            { set },
          )
        // 메가스톤은 도구 효과가 없어서 도구 없음과 같음
        same(at('garchompite'), at(''))
      }
    })

    it('메가진화할 수 있는 포켓몬이 교체로 물러나면 발동하지 않음', () => {
      for (const side of sides) {
        const at = (item: string) => run(side, [{ ...megaY, item }, cat], [lax()], 1, 'bodyslam')
        same(at('charizarditey'), at(''))
      }
    })

    it('메가진화하고 교체기로 물러난 포켓몬이 끌려 나오면 메가 폼의 위협이 한 번 더', () => {
      const mane = as('manectric', { item: 'manectite' }, 'voltswitch', 'thunderbolt')
      const foe = (ability: string) => [lax({ ability, moves: moves('roar', 'bodyslam') })]
      for (const side of sides) {
        const at = (ability: string, n: number, depth = 1) =>
          run(side, [mane, cat], foe(ability), 'voltswitch>1', 'roar', atk(foeOf(side), n), {
            set: () => useRecWeights().setDepth(depth as 1 | 2),
          })
        same(at('immunity', 0), at('innerfocus', -2))
        expect(at('immunity', 0)[2]).toBeGreaterThan(at('innerfocus', -1)[2]! + 0.005)
        // 다음 턴에도 메가 폼 그대로 (랭크 하한에서 비교 → 다음 턴에 또 끌려 나오는 위협의 영향 없음)
        same(at('immunity', -4, 2), at('innerfocus', -6, 2), 6)
      }
    })

    // 상대 선두가 이번 턴 how 를 한 뒤, 다음 턴에 나올 수 있는 한카리아스가 메가진화할 수 있는지
    it('두 턴 앞: 상대가 메가진화했을 때만 다음 턴의 메가진화 기회가 없어짐', () => {
      // 비중이 작은 선택지는 두 턴 앞을 보지 않으므로 볼 선택지가 충분히 쓰이게
      const at = (item: string, last: string, how: string | number, mega: boolean) =>
        run(
          'opp',
          [
            as('lucario', { item }, 'batonpass'),
            lax({ moves: moves('batonpass', 'bodyslam') }),
            as('garchomp', { item: last }, 'dragonclaw'),
          ],
          [lax({ moves: moves('recover', 'bodyslam') })],
          how,
          'recover',
          undefined,
          {
            mega,
            set: () => {
              useRecWeights().set('oppSwitch', typeof how === 'number' ? 1 : 0)
              useRecWeights().setDepth(2)
            },
          },
        )[4]!
      const kept = at('', 'garchompite', 'batonpass>1', false)
      const used = at('lucarionite', '', 'batonpass>1', true)
      expect(at('lucarionite', 'garchompite', 'batonpass>1', false)).toBeCloseTo(kept, 6)
      expect(at('lucarionite', 'garchompite', 'batonpass>1', true)).toBeCloseTo(used, 6)
      expect(Math.abs(kept - used)).toBeGreaterThan(0.002)
      // 교체로 물러나면 기회가 남음 = 한카리아스의 메가스톤이 의미가 있음
      const swap = (last: string) => at('lucarionite', last, 1, true)
      expect(Math.abs(swap('garchompite') - swap(''))).toBeGreaterThan(0.002)
    })

    it('메가진화한 뒤에는 메가 폼의 특성으로 위협을 받음 (정신력 → 적응력)', () => {
      const luca = (ability: string) =>
        as('lucario', { ability, item: 'lucarionite' }, 'ironhead', 'recover')
      const fire = as('incineroar', { ability: 'intimidate' }, 'knockoff')
      const foe = [as('scizor', { ability: 'technician' }, 'uturn'), fire]
      for (const side of sides) {
        const at = (ability: string, how: string | number) =>
          run(side, [luca(ability)], foe, 'recover', how)[2]!
        // 교체기는 메가진화 뒤, 교체는 메가진화 전
        expect(at('innerfocus', 'uturn>1')).toBeCloseTo(at('justified', 'uturn>1'), 9)
        expect(at('innerfocus', 1)).toBeGreaterThan(at('justified', 1) + 0.005)
      }
    })

    // 이번 턴 메가진화한 포켓몬은 가속·재생력·도발 면역도 메가 폼의 특성으로
    it('가속: 메가진화한 턴 끝부터 스피드 +1 (맹화 번치코 = 가속 번치코)', () => {
      const foe = [as('garchomp', {}, 'dragonclaw', 'recover')]
      for (const side of sides) {
        const at = (ability: string, mega: boolean, entered = 1) =>
          run(
            side,
            [as('blaziken', { ability, item: 'blazikenite' }, 'flareblitz', 'recover')],
            foe,
            'recover',
            'recover',
            (s) => {
              s.turn = 2
              s.sides[side].mons[0]!.enteredTurn = entered
              s.sides.opp.mons[0]!.abilityKnown = true
            },
            { mega },
          )
        same(at('blaze', true), at('speedboost', true))
        // 나온 턴에는 오르지 않음, 메가진화를 미루면 메가 전 특성 그대로
        expect(at('blaze', true)[2]).toBeGreaterThan(at('blaze', true, 2)[2]! + 0.005)
        expect(at('speedboost', false)[2]).toBeGreaterThan(at('blaze', false)[2]! + 0.005)
      }
    })

    it('재생력: 메가진화하고 교체기로 물러나면 메가 폼의 특성으로', () => {
      const foe = [lax({ moves: moves('recover') })]
      for (const side of sides) {
        const heal = (species: string, ability: string, item: string, mega: boolean) =>
          -run(
            side,
            [as(species, { ability, item }, 'uturn'), cat],
            foe,
            'uturn>1',
            'recover',
            (s) => {
              const m = s.sides[side].mons[0]!
              m.hp = Math.floor(m.hp / 2)
            },
            { mega },
          )[1]!
        // 메가드래캄 = 재생력, 메가야도란 = 조가비갑옷
        expect(heal('dragalge', 'poisonpoint', 'dragalgite', true)).toBeCloseTo(1 / 3, 6)
        expect(heal('dragalge', 'poisonpoint', 'dragalgite', false)).toBeCloseTo(0, 6)
        expect(heal('slowbro', 'regenerator', 'slowbronite', true)).toBeCloseTo(0, 6)
        expect(heal('slowbro', 'regenerator', 'slowbronite', false)).toBeCloseTo(1 / 3, 6)
      }
    })

    it('두 턴 앞의 재생력: 물러난 뒤의 HP 도 메가 폼의 특성으로', () => {
      const set = () => {
        useRecWeights().set('oppSwitch', 0)
        useRecWeights().setDepth(2)
      }
      // 야도란이 다시 나오는 것이 가장 좋은 상대
      const foe = [as('rhyperior', {}, 'earthquake')]
      const at = (ability: string, mega: boolean) =>
        run(
          'mine',
          [as('slowbro', { ability, item: 'slowbronite' }, 'uturn', 'surf'), cat],
          foe,
          'uturn>1',
          'earthquake',
          (s) => void (s.sides.mine.mons[0]!.hp = Math.floor(s.sides.mine.mons[0]!.hp / 4)),
          { set, mega },
        )[4]!
      expect(at('regenerator', true)).toBeCloseTo(at('owntempo', true), 6)
      expect(at('regenerator', false)).toBeGreaterThan(at('owntempo', false) + 0.1)
    })

    it('도발: 메가진화하면 메가 전의 둔감이 없어져서 통함', () => {
      const foe = [as('gengar', {}, 'taunt')]
      for (const side of sides) {
        const heal = (ability: string, mega: boolean) =>
          -run(
            side,
            [as('slowbro', { ability, item: 'slowbronite' }, 'recover')],
            foe,
            'recover',
            'taunt',
            (s) => {
              const m = s.sides[side].mons[0]!
              m.hp = Math.floor(m.hp / 2)
            },
            { mega },
          )[1]!
        expect(heal('oblivious', false)).toBeGreaterThan(0.45)
        expect(heal('oblivious', true)).toBeCloseTo(0, 6)
        expect(heal('owntempo', false)).toBeCloseTo(0, 6)
      }
    })

    it('두 턴 앞: 다음 턴에 메가진화해도 반영', () => {
      const set = () => {
        useRecWeights().set('oppSwitch', 0)
        useRecWeights().setDepth(2)
      }
      for (const side of sides) {
        const at = (edit?: (s: Mon) => void) =>
          run(
            side,
            [cat, megaY],
            [lax({ moves: moves('recover') })],
            'batonpass>1',
            'recover',
            edit,
            {
              mega: side === 'opp',
              set,
            },
          )
        same(at(), at(weather('sun')), 6)
      }
    })
  })

  // 대타를 쓰는 쪽(user)을 내 쪽·상대 쪽에 번갈아 두고, "이번 턴 깐 대타" = "처음부터 그 상태였던 배틀" 인지 비교
  describe('대타', () => {
    type Side = 'mine' | 'opp'
    type MonS = Mon['sides']['mine']['mons'][number]
    interface Setup {
      hp?: number // 쓰는 쪽 HP 비율
      sub?: number // 이미 깔린 대타 (최대 HP 비율)
      user?: Partial<MonS>
      foe?: Partial<MonS>
      depth?: 1 | 2
      bench?: number // 대기 포켓몬으로 받을 여지의 가중치 (기본 0)
    }
    const both: Side[] = ['mine', 'opp']
    const idle = 'safeguard' // 결과에 영향이 없는 기술
    const sp = (x: Partial<TeamSlot['sp']>) => ({
      hp: 0,
      atk: 0,
      def: 0,
      spa: 0,
      spd: 0,
      spe: 0,
      ...x,
    })
    const quick = { nature: 'timid', sp: sp({ spa: 32, spe: 32 }) }
    const slowly = { nature: 'brave', sp: sp({ hp: 1, atk: 32 }) }
    // 최대 HP 140 / 236 (둘 다 4의 배수)
    const jolt = (...m: string[]) =>
      slot('jolteon', { ...quick, ability: 'quickfeet', moves: moves('icebeam', idle, ...m) })
    const heavy = (x: Partial<TeamSlot> = {}) =>
      slot('snorlax', {
        ...slowly,
        moves: moves('bodyslam', idle, 'substitute', 'batonpass'),
        ...x,
      })
    // 때리는 쪽: 상대 쪽에 두고 구애스카프일 가능성까지 봐도 느린 / 빠른 포켓몬
    const late = (m: string[], x: Partial<TeamSlot> = {}) => heavy({ moves: moves(...m), ...x })
    const early = (m: string[], x: Partial<TeamSlot> = {}) =>
      slot('garchomp', { ...jolly, ability: 'sandveil', moves: moves(...m), ...x })
    const at = (
      side: Side,
      user: TeamSlot | TeamSlot[],
      foe: TeamSlot | TeamSlot[],
      use: string | number,
      foeUse: string | number,
      x: Setup = {},
    ) => {
      const [u, f] = [[user].flat(), [foe].flat()]
      const b = side === 'mine' ? start(u, f) : start(f, u)
      const max = side === 'mine' ? b.maxHp('mine', 0) : 100
      const s = b.state.value!
      const m = s.sides[side].mons[0]!
      if (x.hp != null) m.hp = max * x.hp
      if (x.sub) m.volatiles.substitute = max * x.sub
      Object.assign(m, x.user)
      Object.assign(s.sides[side === 'mine' ? 'opp' : 'mine'].mons[0]!, x.foe)
      useRecWeights().setDepth(x.depth ?? 1)
      if (x.bench) useRecWeights().set('bench', x.bench)
      // 두 턴 앞은 비중이 작은 상대 선택지를 건너뛰므로 고르게
      if (x.depth === 2) useRecWeights().set('smart', 0)
      const r = open(b)
      const [my, op] = side === 'mine' ? [use, foeUse] : [foeUse, use]
      const o = r.ranked.find((y) => is(my)(r.options[y.index]!))!.outcomes[
        r.opp.findIndex(is(op))
      ]!
      const [lost, foeLost, ko, sign] =
        side === 'mine' ? [o.myLoss, o.oppLoss, o.myKo, 1] : [o.oppLoss, o.myLoss, o.oppKo, -1]
      return {
        lost,
        foeLost,
        ko,
        duel: sign * o.duel,
        future: sign * o.parts.future,
        utility: sign * o.utility,
        first: side === 'mine' ? o.pFirst : 1 - o.pFirst, // 대타를 쓰는 쪽이 먼저 움직일 확률
      }
    }
    const subbed: Setup = { hp: 0.75, sub: 0.25 } // 대타를 깐 뒤
    const broken: Setup = { hp: 0.75 } // 깔았다가 깨진 뒤

    it('먼저 깔면 공격은 대타가 받고 깨짐, 약한 공격·빈 턴·교체면 대타가 남음', () => {
      const user = jolt('substitute')
      const foe = [late(['dragonclaw', 'nuzzle', idle]), cat]
      for (const side of both) {
        const claw = at(side, user, foe, 'substitute', 'dragonclaw')
        expect(claw.lost).toBeCloseTo(0.25, 9)
        expect(claw.duel).toBeCloseTo(at(side, user, foe, idle, idle, broken).duel, 9)
        // 볼부비부비는 효과가 별로라 대타를 깨기에 부족
        const kept = at(side, user, foe, idle, idle, subbed).duel
        expect(kept).toBeGreaterThan(claw.duel)
        for (const m of ['nuzzle', idle]) {
          const x = at(side, user, foe, 'substitute', m)
          expect(x.lost).toBeCloseTo(0.25, 9)
          expect(x.duel).toBeCloseTo(kept, 9)
        }
        const swap = at(side, user, foe, 'substitute', 1)
        expect(swap.lost).toBeCloseTo(0.25, 9)
        expect(swap.duel).toBeCloseTo(at(side, user, foe, idle, 1, subbed).duel, 9)
      }
    })

    it('소리 기술·틈새포착은 대타를 통과하고 대타는 남음', () => {
      const user = jolt('substitute')
      for (const side of both)
        for (const [m, ability] of [
          ['hypervoice', 'sandveil'],
          ['dragonclaw', 'infiltrator'],
        ] as const) {
          const foe = late([m, idle], { ability })
          const plain = at(side, user, foe, idle, m, { hp: 0.75 })
          expect(plain.lost).toBeGreaterThan(0.1)
          const now = at(side, user, foe, 'substitute', m)
          expect(now.lost).toBeCloseTo(0.25 + plain.lost, 6)
          const had = at(side, user, foe, idle, m, subbed)
          expect(had.lost).toBeCloseTo(plain.lost, 6)
          expect(now.duel).toBeCloseTo(had.duel, 6)
        }
    })

    it('턴 뒤 전망: 상대의 가장 센 기술이 대타를 통과하면 대타가 막아 주지 않음', () => {
      const user = jolt('substitute')
      for (const side of both) {
        const gain = (m: string) => {
          const foe = late([m, idle])
          return (
            at(side, user, foe, idle, idle, subbed).duel -
            at(side, user, foe, idle, idle, broken).duel
          )
        }
        expect(gain('hypervoice')).toBeCloseTo(0, 9)
        expect(gain('dragonclaw')).toBeGreaterThan(0.01)
      }
    })

    it('누가 먼저일지 모르면 상대가 먼저일 확률만큼만 변화기가 걸림', () => {
      const user = slot('lucario', { ...quick, moves: moves('ironhead', idle, 'substitute') })
      const foe = early(['dragonclaw', 'leechseed', 'strengthsap', idle])
      const seen: number[] = []
      for (const side of both) {
        const go = (m: string, x: Setup = {}) => at(side, user, foe, 'substitute', m, x)
        const no = go(idle).duel
        const yes = go(idle, { user: { volatiles: { leechseed: 1 } } }).duel
        const x = go('leechseed')
        expect(yes).toBeLessThan(no - 0.1)
        // 씨뿌리기 명중 90%
        expect(x.duel).toBeCloseTo(no + (1 - x.first) * 0.9 * (yes - no), 9)
        // 쓴 쪽도 회복하는 기술은 나누지 않고 절반 기준
        const sap = go('strengthsap', { foe: { hp: 60 } }).duel
        const none = go(idle, { foe: { hp: 60 } }).duel
        if (x.first > 0.5) expect(sap).toBeCloseTo(none, 9)
        else expect(sap).toBeLessThan(none - 0.01)
        seen.push(x.first)
      }
      // 두 경우를 모두 봤는지
      expect(Math.max(...seen)).toBeGreaterThan(0.5)
      expect(Math.max(...seen)).toBeLessThan(0.95)
      expect(Math.min(...seen)).toBeGreaterThan(0.05)
      expect(Math.min(...seen)).toBeLessThan(0.5)
    })

    it('HP 가 모자라거나 행동하지 못해 대타를 못 깔면 변화기를 그대로 맞음', () => {
      const user = jolt('substitute')
      const foe = late(['dragonclaw', 'leechseed', 'strengthsap', idle])
      const asleep = { status: 'slp' as const, toxicTurn: 0 }
      for (const side of both)
        for (const x of [{ hp: 0.2 }, { user: asleep }] as Setup[])
          for (const m of ['leechseed', 'strengthsap']) {
            const go = (use: string, foeUse: string) =>
              at(side, user, foe, use, foeUse, { ...x, foe: { hp: 60 } }).duel
            expect(go('substitute', m)).toBeCloseTo(go(idle, m), 9)
            expect(go('substitute', m)).toBeLessThan(go('substitute', idle) - 0.001)
          }
    })

    it('변화기와 공격의 랭크 하락은 대타에 막힘 (대타를 무시하는 변화기는 통과)', () => {
      const user = jolt('substitute')
      const list = ['thunderwave', 'charm', 'leechseed', 'encore']
      for (const side of both) {
        const foe = late(['dragonclaw', idle])
        for (const m of list) {
          const f = late(['dragonclaw', idle, m])
          const none = at(side, user, foe, idle, idle, subbed).duel
          const got = at(side, user, f, idle, m, subbed).duel
          const now = at(side, user, f, 'substitute', m)
          expect(now.lost).toBeCloseTo(0.25, 9)
          if (m === 'encore') expect(now.duel).not.toBeCloseTo(none, 3)
          else {
            expect(got).toBeCloseTo(none, 9)
            expect(now.duel).toBeCloseTo(none, 9)
          }
        }
        // 덤벼들기: 대타가 받으면 공격이 떨어지지 않아서 대타 없이 가만히 있던 것과 같음
        const biter = slot('jolteon', { ...quick, moves: moves('ironhead', idle, 'substitute') })
        const f = late(['dragonclaw', 'lunge', idle])
        const calm = at(side, biter, f, idle, idle, broken).duel
        expect(at(side, biter, f, 'substitute', 'lunge').duel).toBeCloseTo(calm, 9)
        const had = at(side, biter, f, idle, 'lunge', { sub: 0.25 }).duel
        expect(had).toBeCloseTo(at(side, biter, f, idle, idle).duel, 9)
        const down = at(side, biter, f, idle, 'lunge')
        const same = at(side, biter, f, idle, idle, { hp: 1 - down.lost })
        expect(down.duel).toBeLessThan(same.duel - 0.01)
      }
    })

    it('나중에 깔면 맞은 뒤에 대타가 남고, HP 가 1/4 이하면 실패 (쓰러지지 않음)', () => {
      const user = heavy()
      const foe = early(['dragonclaw', 'leechseed', idle])
      for (const side of both) {
        const plain = at(side, user, foe, idle, 'dragonclaw')
        const x = at(side, user, foe, 'substitute', 'dragonclaw')
        expect(x.lost).toBeCloseTo(plain.lost + 0.25, 9)
        const want = at(side, user, foe, idle, idle, { hp: 0.75 - plain.lost, sub: 0.25 })
        expect(x.duel).toBeCloseTo(want.duel, 6)
        // 먼저 맞은 씨뿌리기는 걸림
        const seed = at(side, user, foe, 'substitute', 'leechseed').duel
        expect(seed).toBeLessThan(at(side, user, foe, 'substitute', idle).duel)
        // 맞고 나서 1/4 이하 / 처음부터 1/4 이하
        for (const hp of [plain.lost + 0.2, 0.25]) {
          const m = hp > 0.25 ? 'dragonclaw' : idle
          const low = at(side, user, foe, 'substitute', m, { hp })
          const noSub = at(side, user, foe, idle, m, { hp })
          expect(low.lost).toBeCloseTo(noSub.lost, 9)
          expect(low.ko).toBeCloseTo(noSub.ko, 9)
          expect(low.duel).toBeCloseTo(noSub.duel, 9)
        }
      }
    })

    it('행동하지 못하면 대타도 없고, 상대가 행동하지 못하면 맞지 않고 깖', () => {
      const asleep = { status: 'slp' as const, toxicTurn: 0 } // 이번 턴은 반드시 못 깸
      for (const side of both) {
        for (const [user, foe] of [
          [heavy(), early(['dragonclaw', idle])],
          [jolt('substitute'), late(['dragonclaw', idle])],
        ] as const)
          for (const m of [idle, 1]) {
            const zzz = at(side, user, [foe, cat], 'substitute', m, { user: asleep })
            expect(zzz.lost).toBeCloseTo(0, 9)
            const want = at(side, user, [foe, cat], idle, m, { user: asleep })
            expect(zzz.duel).toBeCloseTo(want.duel, 9)
          }
        // HP 40%: 맞으면 실패하지만 상대가 잠들어 있으면 성공
        const foe = early(['dragonclaw', idle])
        const free = at(side, heavy(), foe, 'substitute', 'dragonclaw', { hp: 0.4, foe: asleep })
        expect(free.lost).toBeCloseTo(0.25, 9)
        const want = at(side, heavy(), foe, idle, idle, { hp: 0.15, sub: 0.25, foe: asleep })
        expect(free.duel).toBeCloseTo(want.duel, 6)
        // 이미 있는 대타도 상대가 행동하지 못하면 깨지지 않고, 잠꼬대로 때리면 깨짐
        const talk = late(['sleeptalk', 'dragonclaw'])
        const hits = (m: string, sub?: number) =>
          at(side, jolt(), talk, idle, m, { sub, foe: asleep }).duel
        expect(hits('dragonclaw', 0.25)).toBeGreaterThan(hits('dragonclaw') + 0.01)
        expect(hits('sleeptalk', 0.25)).toBeCloseTo(hits('dragonclaw'), 9)
      }
    })

    it('먼저 맞은 속이기에 풀이 죽으면 대타를 깔지 못함', () => {
      const foe = early(['fakeout', 'dragonclaw', idle])
      for (const side of both) {
        const x = at(side, heavy(), foe, 'substitute', 'fakeout')
        const none = at(side, heavy(), foe, idle, 'fakeout')
        expect(x.lost).toBeCloseTo(none.lost, 9)
        expect(x.duel).toBeCloseTo(none.duel, 9)
      }
    })

    it('대타를 때리면 접촉 데미지는 없고 생명의구슬·반동은 있음', () => {
      const user = (item = '') => ({ ...jolt('substitute'), item })
      for (const side of both)
        for (const how of ['now', 'had'] as const) {
          const hurt = (m: string, x: Partial<TeamSlot>, item = '') =>
            how === 'now'
              ? at(side, user(item), late([m, idle], x), 'substitute', m).foeLost
              : at(side, user(item), late([m, idle], x), idle, m, subbed).foeLost
          expect(hurt('dragonclaw', {}, 'rockyhelmet')).toBeCloseTo(0, 9)
          expect(hurt('dragonclaw', { item: 'lifeorb' })).toBeCloseTo(0.1, 9)
          // 반동 = 대타가 받은 데미지(35) 의 33%, 잠만보 최대 HP 236
          expect(hurt('flareblitz', {})).toBeCloseTo((35 * 0.33) / 236, 1.5)
        }
    })

    it('연속기는 대타가 깨진 뒤 남은 타수만 본체에 맞음', () => {
      const foe = late(['dualwingbeat', idle], { ability: 'noguard' })
      const user = jolt('substitute')
      for (const side of both) {
        const plain = at(side, user, foe, idle, 'dualwingbeat').lost
        // 한 타(HP 1/4 미만)로는 HP 1% 짜리 대타만 깨짐 → 절반
        const x = at(side, user, foe, idle, 'dualwingbeat', { sub: 0.01 }).lost
        expect(x).toBeCloseTo(plain / 2, 2)
      }
    })

    it('카운터는 대타 뒤의 본체에 데미지가 없음', () => {
      const user = jolt('dragonclaw')
      for (const side of both) {
        const foe = late(['counter', idle])
        expect(at(side, user, foe, 'dragonclaw', 'counter').lost).toBeGreaterThan(0.3)
        expect(at(side, user, foe, 'dragonclaw', 'counter', { sub: 0.25 }).lost).toBeCloseTo(0, 9)
      }
    })

    it('대타 뒤에 있으면 등장 위협을 받지 않음', () => {
      const user = jolt('dragonclaw')
      const enter = (ability: string) => [
        late(['dragonclaw', idle]),
        slot('incineroar', { ability, moves: moves('flareblitz') }),
      ]
      for (const side of both) {
        const go = (ability: string, sub?: number) =>
          at(side, user, enter(ability), 'dragonclaw', 1, { sub }).foeLost
        expect(go('intimidate', 0.25)).toBeCloseTo(go('blaze', 0.25), 9)
        expect(go('intimidate')).toBeLessThan(go('blaze'))
      }
    })

    it('교체기로 들어온 위협: 먼저 깐 대타는 막고, 나중에 깔면 이미 받은 뒤', () => {
      const cats = (ability: string) => slot('incineroar', { ability, moves: moves('flareblitz') })
      const biter = slot('jolteon', { ...quick, moves: moves('ironhead', idle, 'substitute') })
      for (const side of both) {
        const go = (user: TeamSlot, foe: TeamSlot, m: string) => {
          const [scared, calm] = ['intimidate', 'blaze'].map(
            (x) => at(side, user, [foe, cats(x)], 'substitute', m).duel,
          )
          return calm! - scared!
        }
        expect(go(biter, late(['chillyreception', idle]), 'chillyreception')).toBeCloseTo(0, 9)
        expect(go(heavy(), early(['uturn', idle]), 'uturn')).toBeGreaterThan(0.01)
      }
    })

    it('대타가 맞으면 약점보험·독치장은 발동하지 않음', () => {
      const strong = early(['closecombat', idle])
      const foe = [late(['dragonclaw', idle]), cat]
      for (const side of both) {
        const hurt = (item: string, sub?: number) =>
          at(side, heavy({ item }), strong, 'bodyslam', 'closecombat', { sub }).foeLost
        expect(hurt('weaknesspolicy', 0.25)).toBeCloseTo(hurt('', 0.25), 9)
        expect(hurt('weaknesspolicy')).toBeGreaterThan(hurt('') + 0.01)
        const user = { ...jolt('substitute'), ability: 'toxicdebris' }
        const debris = (use: string, sub?: number) =>
          at(side, user, foe, use, 'dragonclaw', { sub }).utility
        expect(debris(idle)).toBeGreaterThan(0.01)
        expect(debris(idle, 0.25)).toBeCloseTo(0, 9)
        expect(debris('substitute')).toBeCloseTo(0, 9)
      }
    })

    describe('배턴터치', () => {
      const team = (...m: string[]) => [jolt('batonpass', ...m), cat]

      it('먼저 넘긴 대타가 상대 공격을 받고 깨짐 (약한 공격이면 남음, 소리 기술은 통과)', () => {
        const foe = late(['earthquake', 'nuzzle', idle])
        const loud = late(['hypervoice', 'earthquake', idle])
        for (const side of both) {
          const pass = (f: TeamSlot, m: string, sub?: number) =>
            at(side, team(), f, 'batonpass', m, { sub })
          expect(pass(foe, 'earthquake').lost).toBeGreaterThan(0.2)
          const x = pass(foe, 'earthquake', 0.25)
          expect(x.lost).toBeCloseTo(0, 9)
          expect(x.duel).toBeCloseTo(pass(foe, idle).duel, 9)
          const kept = pass(foe, idle, 0.25).duel
          expect(kept).toBeGreaterThan(x.duel)
          expect(pass(foe, 'nuzzle', 0.25).duel).toBeCloseTo(kept, 9)
          const voice = pass(loud, 'hypervoice', 0.25)
          expect(voice.lost).toBeCloseTo(pass(loud, 'hypervoice').lost, 9)
          expect(voice.duel).toBeGreaterThan(pass(loud, 'hypervoice').duel)
        }
      })

      it('넘긴 대타는 변화기도 막음', () => {
        const foe = late(['dragonclaw', 'leechseed', idle])
        for (const side of both) {
          const go = (m: string, sub?: number) =>
            at(side, team(), foe, 'batonpass', m, { sub }).duel
          expect(go('leechseed', 0.25)).toBeCloseTo(go(idle, 0.25), 9)
          expect(go('leechseed')).toBeLessThan(go(idle))
        }
      })

      it('상대가 먼저 대타를 깨면 넘길 대타가 없음', () => {
        const foe = early(['dragonclaw', 'nuzzle', idle])
        for (const side of both) {
          const go = (m: string, sub?: number) =>
            at(side, [heavy(), cat], foe, 'batonpass', m, { sub })
          expect(go('dragonclaw', 0.05).lost).toBeCloseTo(0, 9)
          expect(go('dragonclaw', 0.05).duel).toBeCloseTo(go(idle).duel, 9)
          expect(go('nuzzle', 0.25).duel).toBeCloseTo(go(idle, 0.25).duel, 9)
          expect(go(idle, 0.25).duel).toBeGreaterThan(go(idle).duel)
        }
      })

      it('넘긴 대타의 HP 는 물러난 포켓몬 기준 (받는 포켓몬의 1/4 이 아님)', () => {
        // 지구던지기(50): 레지드래고가 넘긴 대타(68 이상)는 버티고 쥬피썬더가 넘긴 대타(35)는 깨짐
        const foe = slot('torkoal', { ...slowly, moves: moves('seismictoss', idle) })
        const pass = { nature: 'timid', moves: moves('batonpass', idle, 'icebeam') }
        for (const side of both) {
          const lossOf = (species: string) => {
            const from = slot(species, { ...pass, sp: sp({ spe: 32 }) })
            const go = (m: string) => at(side, [from, cat], foe, 'batonpass', m, { sub: 0.25 }).duel
            return go(idle) - go('seismictoss')
          }
          expect(lossOf('regidrago')).toBeCloseTo(0, 9)
          expect(lossOf('jolteon')).toBeGreaterThan(0.01)
        }
      })

      it('넘긴 대타가 맞으면 들어온 포켓몬의 랭크가 떨어지지 않음', () => {
        const foe = late(['lunge', idle])
        for (const side of both) {
          const go = (m: string, sub?: number) => at(side, team(), foe, 'batonpass', m, { sub })
          expect(go('lunge', 0.05).duel).toBeCloseTo(go(idle).duel, 9)
          const hit = go('lunge')
          expect(hit.duel).toBeLessThan(go(idle).duel - 0.01)
        }
      })

      it('턴 끝에 오르는 가속은 넘기지 않음', () => {
        const into = slot('incineroar', { ...quick, moves: moves('flareblitz') })
        for (const side of both) {
          for (const [foe, m] of [
            [late(['dragonclaw', idle]), idle],
            [early(['dragonclaw', idle]), idle],
            [early(['dragonclaw', idle]), 1],
          ] as const) {
            const go = (ability: string) => {
              const b = slot('blaziken', { ...quick, ability, moves: moves('batonpass', idle) })
              const x = { user: { enteredTurn: -1 } }
              return at(side, [b, into], [foe, foe], 'batonpass', m, x).duel
            }
            expect(go('speedboost')).toBeCloseTo(go('blaze'), 9)
          }
        }
      })
    })

    // 성공한 꼬리자르기 = HP 1/2 을 내고 대타를 깐 상태에서 배턴터치한 것
    describe('꼬리자르기', () => {
      const user = () => [jolt('shedtail', 'batonpass'), cat]
      const paid: Setup = { hp: 0.5, sub: 0.25 }

      it('먼저 쓰면 HP 1/2 을 내고, 나온 포켓몬의 대타가 상대 기술을 받음', () => {
        const slots = [
          ['earthquake', 'nuzzle', 'hypervoice', idle],
          ['leechseed', 'charm', 'dragontail', 'strengthsap'],
        ]
        for (const side of both)
          for (const list of slots) {
            const foe = [late(list), cat]
            for (const m of list)
              for (const depth of m === 'earthquake' ? ([1, 2] as const) : ([1] as const)) {
                const x = at(side, user(), foe, 'shedtail', m, { depth, foe: { hp: 60 } })
                const want = at(side, user(), foe, 'batonpass', m, {
                  ...paid,
                  depth,
                  foe: { hp: 60 },
                })
                expect(x.lost).toBeCloseTo(want.lost + 0.5, 9)
                expect(x.duel).toBeCloseTo(want.duel, 9)
                if (depth === 1) expect(x.future).toBeCloseTo(want.future, 9)
              }
          }
      })

      it('대타를 넘기는 만큼 턴 뒤 전망이 좋아짐', () => {
        const foe = late(['earthquake', idle])
        for (const side of both) {
          const go = (m: string) => at(side, user(), foe, m, idle).duel
          expect(go('shedtail')).toBeGreaterThan(go('batonpass') + 0.01)
        }
      })

      it('물러난 포켓몬은 HP 를 1/2 잃은 채로 대기', () => {
        // 나온 포켓몬은 지고, 물러난 쥬피썬더가 다시 나오면 이기는 상대
        const foe = slot('garchomp', { ...slowly, moves: moves('earthquake', idle) })
        for (const side of both) {
          const go = (m: string, x: Setup) =>
            at(side, user(), foe, m, idle, { ...x, bench: 1 }).duel
          expect(go('shedtail', {})).toBeCloseTo(go('batonpass', paid), 9)
          expect(go('shedtail', {})).toBeLessThan(go('batonpass', { sub: 0.25 }) - 0.01)
        }
      })

      it('먼저 맞고 쓰면 맞은 데미지에 1/2 을 더 잃고, 걸린 변화기는 넘기지 않음', () => {
        const foe = early(['dragonclaw', 'leechseed', 'charm', idle])
        const from = () => [heavy({ moves: moves('bodyslam', idle, 'shedtail') }), cat]
        for (const side of both) {
          const go = (m: string) => at(side, from(), foe, 'shedtail', m)
          const hurt = at(side, from(), foe, idle, 'dragonclaw').lost
          expect(hurt).toBeGreaterThan(0.1)
          expect(go('dragonclaw').lost).toBeCloseTo(hurt + 0.5, 9)
          for (const m of ['dragonclaw', 'leechseed', 'charm'])
            expect(go(m).duel).toBeCloseTo(go(idle).duel, 9)
        }
      })

      it('누가 먼저인지 몰라도 변화기는 나온 포켓몬에게 걸리지 않음', () => {
        const from = slot('lucario', { ...quick, moves: moves('ironhead', idle, 'shedtail') })
        const foe = early(['dragonclaw', 'leechseed', 'charm', idle])
        for (const side of both) {
          const go = (m: string) => at(side, [from, cat], foe, 'shedtail', m)
          expect(go(idle).first).toBeGreaterThan(0.05)
          expect(go(idle).first).toBeLessThan(0.95)
          for (const m of ['leechseed', 'charm']) expect(go(m).duel).toBeCloseTo(go(idle).duel, 9)
        }
      })

      it('HP 가 1/2 이하 · 이미 대타 · 나올 포켓몬이 없으면 실패해서 그대로 남음', () => {
        const foe = late(['earthquake', 'leechseed', idle])
        for (const side of both)
          for (const [team, x] of [
            [user(), { hp: 0.5 }],
            [user(), { hp: 0.75, sub: 0.25 }],
            [[jolt('shedtail')], {}],
          ] as [TeamSlot[], Setup][])
            for (const m of ['earthquake', 'leechseed', idle]) {
              const got = at(side, team, foe, 'shedtail', m, x)
              const want = at(side, team, foe, idle, m, x)
              expect(got.lost).toBeCloseTo(want.lost, 9)
              expect(got.duel).toBeCloseTo(want.duel, 9)
            }
      })

      it('먼저 맞아서 HP 가 1/2 이하가 되거나 잠들어 있으면 실패', () => {
        const foe = early(['dragonclaw', idle])
        const from = [heavy({ moves: moves('bodyslam', idle, 'shedtail') }), cat]
        const asleep = { status: 'slp' as const, toxicTurn: 0 }
        for (const side of both)
          for (const x of [{ hp: 0.55 }, { user: asleep }] as Setup[]) {
            const got = at(side, from, foe, 'shedtail', 'dragonclaw', x)
            const want = at(side, from, foe, idle, 'dragonclaw', x)
            expect(got.lost).toBeCloseTo(want.lost, 9)
            expect(got.duel).toBeCloseTo(want.duel, 9)
          }
      })
    })

    it('교체기로 물러나기 전에 맞은 변화기는 들어온 포켓몬에게 걸리지 않음', () => {
      const foe = (m: string) =>
        [
          [early(['dragonclaw', m, idle]), false],
          [late(['dragonclaw', m, idle]), true],
        ] as const
      for (const side of both)
        for (const m of ['leechseed', 'charm'])
          for (const [f, hits] of foe(m)) {
            const user = hits ? [jolt('uturn'), cat] : [heavy({ moves: moves('uturn', idle) }), cat]
            const got = at(side, user, f, 'uturn', m).duel
            const want = at(side, user, f, 'uturn', idle).duel
            if (hits) expect(got).toBeLessThan(want)
            else expect(got).toBeCloseTo(want, 9)
          }
    })

    it('대타를 두고 유턴으로 물러나면 들어온 포켓몬은 대타 없이 변화기를 맞음', () => {
      const foe = late(['dragonclaw', 'leechseed', idle])
      for (const side of both) {
        const go = (m: string, sub?: number) =>
          at(side, [jolt('uturn'), cat], foe, 'uturn', m, { sub }).duel
        expect(go('leechseed', 0.25)).toBeCloseTo(go('leechseed'), 9)
        expect(go('leechseed')).toBeLessThan(go(idle) - 0.01)
      }
    })

    describe('도발을 먼저 맞은 변화기', () => {
      const cases = [
        ['swordsdance', 'bodyslam'],
        ['reflect', 'bodyslam'],
        ['sunnyday', 'flareblitz'],
        ['charm', 'bodyslam'],
      ] as const

      it('랭크 변화·벽·날씨가 남지 않음', () => {
        const foe = early(['taunt', 'dragonclaw', idle])
        for (const side of both)
          for (const [m, hit] of cases) {
            const user = heavy({ moves: moves(m, hit, idle) })
            const go = (use: string, foeUse: string) => at(side, user, foe, use, foeUse).duel
            expect(go(m, 'taunt')).toBeCloseTo(go(idle, 'taunt'), 9)
            expect(Math.abs(go(m, idle) - go(idle, idle))).toBeGreaterThan(0.01)
          }
      })

      it('내가 먼저 쓰거나 상대가 잠들어 있거나 둔감이면 그대로 성공', () => {
        const asleep = { status: 'slp' as const, toxicTurn: 0 }
        for (const side of both)
          for (const [m, hit] of cases) {
            const own = moves(m, hit, idle)
            for (const [user, foe, x] of [
              [early([]), late(['taunt', 'dragonclaw', idle]), {}],
              [late([]), early(['taunt', 'dragonclaw', idle]), { foe: asleep }],
              [heavy({ ability: 'oblivious' }), early(['taunt', 'dragonclaw', idle]), {}],
            ] as [TeamSlot, TeamSlot, Setup][]) {
              const go = (foeUse: string) => at(side, { ...user, moves: own }, foe, m, foeUse, x)
              expect(go('taunt').duel).toBeCloseTo(go(idle).duel, 9)
            }
          }
      })
    })

    it('두 턴 앞: 깨진 대타는 다음 턴에 없고, 깐 대타는 다음 턴에도 있음', () => {
      const user = jolt('substitute')
      const foe = late(['dragonclaw', idle])
      for (const side of both) {
        const go = (use: string, m: string, x: Setup) =>
          at(side, user, foe, use, m, { ...x, depth: 2 }).future
        expect(go(idle, 'dragonclaw', { sub: 0.25 })).toBeCloseTo(go(idle, idle, {}), 9)
        const kept = go('substitute', idle, {})
        expect(kept).toBeCloseTo(go(idle, idle, subbed), 9)
        expect(kept).not.toBeCloseTo(go(idle, idle, broken), 3)
      }
    })
  })

  describe('행동하지 못하는 턴: 대기 중인 잠든(얼은) 포켓몬, 쓰러진 뒤 교체할 때의 상대', () => {
    type Asleep = { status: 'slp' | 'frz' | 'psn' | ''; toxicTurn: number; restSleep?: boolean }
    const awake: Asleep = { status: '', toxicTurn: 0 }
    const slp = (tried: number): Asleep => ({ status: 'slp', toxicTurn: tried })
    const put = (side: 'mine' | 'opp', i: number, x: Asleep) => (s: Mon) => {
      Object.assign(s.sides[side].mons[i]!, x)
    }
    const foe = chomp('roar', 'recover', 'earthquake')

    it('필드에서 한 번 시도하고 못 깬 것 = 대기 중에 한 번 시도한 채로 나온 것', () => {
      // 필드에서 시도 0번(이번 턴은 반드시 못 깸) → 턴 뒤에는 1번. 잠자기는 0 → 0 → 100%
      for (const restSleep of [false, true]) {
        const x = { restSleep }
        const field = put('mine', 0, { ...slp(0), ...x })
        const bench = put('mine', 1, { ...slp(1), ...x })
        const want = duel(start([lax(), cat], [foe], field), 'recover', 'recover')
        const b = start([cat, lax()], [foe], bench)
        expect(duel(b, 1, 'recover')).toBeCloseTo(want, 9)
        expect(duel(b, 'batonpass', 'recover')).toBeCloseTo(want, 9)
        // 상대도 같음 (내 울부짖기로 끌려 나와도)
        const oField = put('opp', 0, { ...slp(0), ...x })
        const oBench = put('opp', 1, { ...slp(1), ...x })
        const oWant = duel(start([foe], [lax(), cat], oField), 'recover', 'recover')
        const c = start([foe], [cat, lax()], oBench)
        expect(duel(c, 'recover', 1)).toBeCloseTo(oWant, 9)
        expect(duel(c, 'recover', 'batonpass')).toBeCloseTo(oWant, 9)
        expect(duel(c, 'roar', 'recover')).toBeCloseTo(oWant, 9)
      }
    })

    it('많이 시도했을수록 낫고, 다음에 반드시 깨면 깨어 있는 것과 같음 (얼음도)', () => {
      const at = (x: Asleep) => duel(start([cat, lax()], [foe], put('mine', 1, x)), 1, 'recover')
      expect(at(slp(0))).toBeLessThan(at(slp(1)))
      expect(at(slp(1))).toBeLessThan(at(awake))
      expect(at(slp(2))).toBeCloseTo(at(awake), 9)
      expect(at({ status: 'frz', toxicTurn: 0 })).toBeLessThan(at(awake))
      expect(at({ status: 'frz', toxicTurn: 2 })).toBeCloseTo(at(awake), 9)
    })

    it('교체 추천 점수: 한 턴 앞·두 턴 앞·쓰러진 뒤 교체 모두 잠든 쪽이 낮음', () => {
      const at = (x: Asleep, depth: 1 | 2, fainted: boolean) => {
        const b = start([cat, lax(), zard], [foe, cat, zard], (s) => {
          put('mine', 1, x)(s)
          if (fainted) s.sides.mine.mons[0]!.hp = 0
        })
        useRecWeights().setDepth(depth)
        const r = open(b)
        expect(r.mode).toBe(fainted ? 'replace' : 'turn')
        return r.ranked.find((y) => is(1)(r.options[y.index]!))!.expected
      }
      for (const depth of [1, 2] as const)
        for (const fainted of [false, true])
          expect(at(slp(0), depth, fainted)).toBeLessThan(at(awake, depth, fainted) - 0.05)
    })

    it('쓰러진 뒤 교체, 두 턴 앞: 잠든 채 나온 다음 턴은 공격하지 못함', () => {
      const at = (x: Asleep) => {
        const b = start([cat, lax()], [slot('gyarados', { moves: moves('dragondance') })], (s) => {
          put('mine', 1, x)(s)
          s.sides.mine.mons[0]!.hp = 0
          s.sides.opp.mons[0]!.hp = 1
        })
        // 이번·다음 턴에 주고받는 것만 (맞대결 전망 빼고)
        useRecWeights().set('duel', 0)
        useRecWeights().setDepth(2)
        const r = open(b)
        expect([r.mode, r.depth]).toEqual(['replace', 2])
        return r.ranked[0]!.expected
      }
      expect(at(awake)).toBeGreaterThan(0.5)
      expect(at(slp(0))).toBeCloseTo(0, 6)
    })

    it('쓰러진 뒤 교체: 필드의 잠든 상대는 다음 턴부터 깨려고 함', () => {
      // 쓰러진 자리에 1번이 들어갈 때의 맞대결 (한 턴 앞)
      const at = (x: Asleep) => {
        const b = start([cat, lax()], [foe], (s) => {
          put('opp', 0, x)(s)
          s.sides.mine.mons[0]!.hp = 0
        })
        useRecWeights().setDepth(1)
        const r = open(b)
        expect([r.mode, r.depth]).toEqual(['replace', 1])
        return r.ranked[0]!.outcomes[0]!.duel
      }
      // 반드시 못 깨는 턴에 살아 있는 채로 교체한 뒤 = 그만큼 시도한 상대 앞에 쓰러진 뒤 나온 것
      for (const [tried, restSleep] of [
        [0, false],
        [0, true],
        [1, true],
      ] as const) {
        const turn = start([cat, lax()], [foe], put('opp', 0, { ...slp(tried), restSleep }))
        expect(at({ ...slp(tried + 1), restSleep })).toBeCloseTo(duel(turn, 1, 'recover'), 9)
      }
      // 덜 시도했을수록 나에게 유리하고, 다음에 반드시 깨면 깨어 있는 것과 같음 (얼음도)
      expect(at(slp(0))).toBeGreaterThan(at(slp(1)))
      expect(at(slp(1))).toBeGreaterThan(at(awake))
      expect(at(slp(2))).toBeCloseTo(at(awake), 9)
      expect(at({ status: 'frz', toxicTurn: 0 })).toBeGreaterThan(at(awake))
      expect(at({ status: 'frz', toxicTurn: 2 })).toBeCloseTo(at(awake), 9)
    })

    it('쓰러진 뒤 교체: 반동·게으름으로 쉬는 상대는 다음 한 턴 행동하지 못함', () => {
      const at = (x: Asleep, volatiles: Record<string, number> = {}) => {
        const b = start([cat, lax()], [foe], (s) => {
          put('opp', 0, x)(s)
          Object.assign(s.sides.opp.mons[0]!.volatiles, volatiles)
          s.sides.mine.mons[0]!.hp = 0
        })
        useRecWeights().setDepth(1)
        const r = open(b)
        expect([r.mode, r.depth]).toEqual(['replace', 1])
        return r.ranked[0]!.outcomes[0]!.duel
      }
      // 잠자기로 한 번 시도한 상대 = 다음 턴은 반드시 못 깨고 그다음 턴 반드시 깸 → 한 턴만 쉬는 것과 같음
      const oneTurn = at({ ...slp(1), restSleep: true })
      expect(oneTurn).toBeGreaterThan(at(awake))
      for (const key of ['mustrecharge', 'truant']) {
        expect(at(awake, { [key]: 2 })).toBeCloseTo(oneTurn, 9)
        // 쉬는 턴에는 깨려고 하지도 못함 → 잠들어 있으면 그만큼 더 늦게 깸
        expect(at(slp(2), { [key]: 2 })).toBeCloseTo(oneTurn, 9)
        expect(at(slp(1), { [key]: 2 })).toBeGreaterThan(at(slp(1)))
      }
    })

    it('기가임팩트에 쓰러진 턴을 적용하면 교체 추천에 상대의 반동이 들어감', () => {
      const at = (move: string) => {
        const b = start([cat, lax()], [chomp('gigaimpact', 'earthquake')])
        Object.assign(b.state.value!.actions.mine[0]!, { kind: 'cant', cantReason: 'other' })
        const amount = b.maxHp('mine', 0)
        Object.assign(b.state.value!.actions.opp[0]!, { kind: 'move', move, amount, target: 0 })
        b.executeTurn()
        expect(b.isFainted('mine', 0)).toBe(true)
        useRecWeights().setDepth(1)
        const r = open(b)
        expect([r.mode, r.depth]).toEqual(['replace', 1])
        return r.ranked[0]!.outcomes[0]!.duel
      }
      expect(at('gigaimpact')).toBeGreaterThan(at('earthquake') + 0.05)
    })

    it('턴 뒤 교체해 받을 여지(대기 포켓몬 가중치)도 잠든 만큼 줄어듦', () => {
      const at = (x: Asleep) => {
        const b = start(
          [zard, lax()],
          [slot('rotomwash', { moves: moves('hydropump', 'recover') })],
        )
        put('mine', 1, x)(b.state.value!)
        useRecWeights().set('bench', 1)
        return duel(b, 'flamethrower', 'recover')
      }
      expect(at(slp(0))).toBeLessThan(at(awake))
    })

    it('자연회복: 잠든 채 물러나면 바로 나음 (다시 끌려 나와도, 턴 뒤 교체 여지도)', () => {
      const at = (ability: string, x: Asleep) => {
        const star = slot('starmie', { ability, moves: moves('hydropump', 'icebeam') })
        const b = start([star, cat], [foe], put('mine', 0, x))
        const back = duel(b, 1, 'roar')
        useRecWeights().set('bench', 1)
        return [back, duel(b, 1, 'recover')] as const
      }
      const [back, bench] = at('naturalcure', slp(0))
      const [back0, bench0] = at('naturalcure', awake)
      expect(back).toBeCloseTo(back0, 9)
      expect(bench).toBeCloseTo(bench0, 9)
      expect(at('naturalcure', { status: 'psn', toxicTurn: 0 })[0]).toBeCloseTo(back0, 9)
      const [other, otherBench] = at('illuminate', slp(0))
      expect(other).toBeLessThan(back)
      expect(otherBench).toBeLessThan(bench)
    })
  })

  it('흑안개: 먼저 쓰면 이번 턴 상대 공격도 랭크 없이 → 점수가 더 높음', () => {
    const duel = (move: string) => {
      resetNuxtState()
      const b = setup(
        [slot('gengar', { ...jolly, moves: moves(move, 'sludgebomb') })],
        [slot('snorlax', { moves: moves('crunch') })],
      )
      b.state.value!.sides.opp.mons[0]!.boosts.atk = 2
      return pick(open(b), move).expected
    }
    expect(duel('haze')).toBeGreaterThan(duel('calmmind'))
  })
})

describe('utils/recommend — 맞대결 보정 · 점수 구성 · 승산', () => {
  it('쓰러뜨리는 타수: 열매·기합의띠·첫 공격 배율(탈)·가득일 때 배율(멀티스케일)', () => {
    expect(hitsToKo(1, 0.4)).toBe(3)
    // 0.6 에서 1/2 이하가 아니라 0.2 에서 먹음 → 0.45 → 2타 더
    expect(hitsToKo(1, 0.4, { berry: 0.25 })).toBe(4)
    expect(hitsToKo(1, 1.2, { hold: true })).toBe(2)
    expect(hitsToKo(0.9, 1.2, { hold: true })).toBe(1)
    expect(hitsToKo(1, 0.5, { first: 0.1 })).toBe(3)
    expect(hitsToKo(1, 0.6, { full: 0.5 })).toBe(3)
    expect(hitsToKo(0.9, 0.6, { full: 0.5 })).toBe(2)
    expect(hitsToKo(1, 0.0001)).toBe(Infinity)
  })

  it('턴 뒤 전망: 대기 포켓몬이 더 잘 받으면 그 차이를 bench 가중치만큼', () => {
    const field = { p: 1, duel: { mine: 0.3, opp: 0.6, pFirst: 0 } }
    const base = outlook(field, 1, 1)
    expect(base).toBeLessThan(0)
    const withBench = outlook(
      { ...field, benchMine: [{ duel: { mine: 0.6, opp: 0.2, pFirst: 1 }, hp: 1 }] },
      1,
      1,
    )
    expect(withBench).toBeGreaterThan(base)
    expect(
      outlook(
        { ...field, benchMine: [{ duel: { mine: 0.6, opp: 0.2, pFirst: 1 }, hp: 1 }] },
        1,
        1,
        { ...DEFAULT_WEIGHTS, bench: 0 },
      ),
    ).toBeCloseTo(base)
  })

  it('점수 구성의 합 = 점수, 재생력 교체는 받는 손해를 줄임, 열매는 1/2 이하에서 회복', () => {
    const x = ex({ mine: hit(0.3, 0.3), opp: hit(0.2, 0.2) })
    const o = evaluate(x)
    const sum = o.parts.damage + o.parts.ko + o.parts.hazard + o.parts.future
    expect(sum).toBeCloseTo(o.score)
    const sw = ex({ switchIn: true, opp: hit(0.2, 0.2) })
    expect(evaluate({ ...sw, myRegen: { hp: 0.5, heal: 1 / 3 } }).myLoss).toBeCloseTo(
      evaluate(sw).myLoss - 1 / 3,
    )
    const big = ex({ opp: hit(0.6, 0.6) })
    expect(evaluate({ ...big, myBerry: 0.25 }).myLoss).toBeCloseTo(0.35)
    expect(evaluate({ ...big, myBerry: 0.25 }).ends[0]!.myAte).toBe(true)
  })

  it('승산: 마지막 포켓몬을 쓰러뜨리면 1, 쓰러지면 0', () => {
    expect(evaluate(ex({ mine: hit(1, 1, 1), oppLeft: 0 })).win).toBe(1)
    expect(evaluate(ex({ pFirst: 0, opp: hit(1, 1, 1), myLeft: 0 })).win).toBe(0)
    // 남은 포켓몬이 있으면 결판은 아님
    expect(evaluate(ex({ mine: hit(1, 1, 1), oppLeft: 2 })).win).toBeLessThan(1)
  })
})

describe('useRecommend — 도구 · 특성', () => {
  const jolly = { nature: 'jolly', sp: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 } }
  const pick = (r: ReturnType<typeof open>, f: (o: MineOption) => boolean) =>
    r.ranked.find((x) => f(r.options[x.index]!))!

  it('울퉁불퉁멧: 접촉 공격을 쓰면 내가 잃는 HP 가 늘어남', () => {
    const loss = (item: string) => {
      resetNuxtState()
      const b = setup(
        [slot('garchomp', { ...jolly, moves: moves('dragonclaw') })],
        [slot('corviknight', { item, moves: moves('roost') })],
      )
      return pick(open(b), (o) => isMove(o, 'dragonclaw')).summary.myLoss
    }
    expect(loss('rockyhelmet') - loss('leftovers')).toBeGreaterThan(0.1)
  })

  it('매직미러: 스텔스록은 내 쪽에 깔림 (설치기 가치가 음수)', () => {
    const util = (ability: string) => {
      resetNuxtState()
      const b = setup(
        [
          slot('garchomp', { ...jolly, moves: moves('stealthrock', 'dragonclaw') }),
          slot('gholdengo', { moves: moves('makeitrain') }),
          slot('charizard', { moves: moves('flamethrower') }),
        ],
        [slot('hatterene', { ability, moves: moves('psychic') })],
      )
      return pick(open(b), (o) => isMove(o, 'stealthrock')).summary.utility
    }
    expect(util('healer')).toBeGreaterThan(0)
    expect(util('magicbounce')).toBeLessThan(0)
  })

  it('황금몸: 상대에게 거는 변화기는 실패', () => {
    const b = setup(
      [slot('rotomwash', { moves: moves('willowisp', 'hydropump') })],
      [slot('gholdengo', { moves: moves('makeitrain') })],
    )
    const r = open(b)
    const wisp = pick(r, (o) => isMove(o, 'willowisp'))
    // 화상이 걸리지 않으므로 이후 맞대결이 나아지지 않음 — 받는 데미지만
    expect(wisp.summary.oppLoss).toBe(0)
    expect(wisp.summary.duel).toBeLessThanOrEqual(
      pick(r, (o) => isMove(o, 'hydropump')).summary.duel,
    )
  })

  it('재생력: 물러나는 포켓몬이 회복하는 만큼 교체 손해가 줄어듦', () => {
    const loss = (ability: string) => {
      resetNuxtState()
      const b = setup(
        [slot('slowbro', { ability, moves: moves('scald') }), slot('garchomp')],
        [slot('incineroar', { moves: moves('flareblitz') })],
      )
      const m = b.state.value!.sides.mine.mons[0]!
      m.hp = Math.round(b.maxHp('mine', 0) * 0.5)
      return pick(open(b), (o) => o.kind === 'switch').summary.myLoss
    }
    expect(loss('oblivious') - loss('regenerator')).toBeCloseTo(1 / 3, 2)
  })

  it('잠꼬대: 잠들어 있을 때만 선택지, 다른 기술로 데미지', () => {
    const b = setup(
      [slot('snorlax', { moves: moves('sleeptalk', 'bodyslam', 'rest') })],
      [slot('garchomp', { moves: moves('earthquake') })],
    )
    expect(open(b).options.some((o) => isMove(o, 'sleeptalk'))).toBe(false)
    const m = b.state.value!.sides.mine.mons[0]!
    m.status = 'slp'
    m.toxicTurn = 0
    const r = open(b)
    expect(pick(r, (o) => isMove(o, 'sleeptalk')).summary.oppLoss).toBeGreaterThan(0)
  })

  it('트집: 지난 턴 기술은 선택지에서 빠짐', () => {
    const b = setup(
      [slot('garchomp', { moves: moves('earthquake', 'dragonclaw') })],
      [slot('charizard', { moves: moves('flamethrower') })],
    )
    const m = b.state.value!.sides.mine.mons[0]!
    m.lastMove = 'dragonclaw'
    m.volatiles.torment = 1
    expect(open(b).options.some((o) => isMove(o, 'dragonclaw'))).toBe(false)
  })
})

describe('useRecommend — 메가진화 시점 · 상대 비중 · 깊이', () => {
  it('메가진화할 수 있으면 이번 턴 메가 / 미룸 둘 다 선택지', () => {
    const b = setup(
      [slot('garchomp', { item: 'garchompite', moves: moves('earthquake', 'dragonclaw') })],
      [slot('charizard', { moves: moves('flamethrower') })],
    )
    const eq = open(b).options.filter((o) => isMove(o, 'earthquake'))
    expect(eq.map((o) => o.kind === 'move' && o.mega).sort()).toEqual([false, true])
  })

  it('상대도 메가진화할 수 있으면 같은 기술을 "메가 미룸"으로도 (비중은 메가보다 작음)', () => {
    const b = setup(
      [slot('gholdengo', { moves: moves('shadowball') })],
      [slot('garchomp', { item: 'garchompite', moves: moves('earthquake') })],
    )
    const r = open(b)
    const eq = r.opp.filter((o) => o.kind === 'move' && o.move === 'earthquake')
    expect(eq).toHaveLength(2)
    const delayed = eq.find((o) => o.kind === 'move' && o.noMega)!
    const mega = eq.find((o) => o.kind === 'move' && !o.noMega)!
    expect(delayed.weight).toBeLessThan(mega.weight)
    // 메가 전 폼의 지진은 메가 폼보다 약함 → 받는 데미지가 작음
    const row = r.ranked[0]!.outcomes
    expect(row[r.opp.indexOf(delayed)]!.myLoss).toBeLessThan(row[r.opp.indexOf(mega)]!.myLoss)
  })

  it('상대 선택지를 "안 씀"으로 바꾸면 비중 0, "자주 씀"이면 커짐', () => {
    const b = setup(
      [slot('garchomp', { moves: moves('earthquake', 'dragonclaw') })],
      [slot('charizard', { moves: moves('flamethrower', 'airslash') })],
    )
    const sig = b.state.value!.signature
    const weightOf = (move: string) =>
      open(b).opp.find((o) => o.kind === 'move' && o.move === move)!.weight
    const before = weightOf('airslash')
    const prefs = useRecOppPrefs()
    prefs.cycle(sig, 0, { kind: 'move', move: 'airslash' })
    expect(weightOf('airslash')).toBeGreaterThan(before)
    prefs.cycle(sig, 0, { kind: 'move', move: 'airslash' })
    expect(weightOf('airslash')).toBe(0)
    prefs.cycle(sig, 0, { kind: 'move', move: 'airslash' })
    expect(weightOf('airslash')).toBeCloseTo(before)
  })

  it('상대가 교체를 자주 했으면 교체 비중이 커짐', () => {
    const b = setup(
      [slot('garchomp', { moves: moves('earthquake') })],
      [slot('charizard', { moves: moves('flamethrower') }), slot('gholdengo')],
    )
    b.sendOut('opp', 0, 1)
    b.sendOut('opp', 0, 0)
    const sw = () =>
      open(b)
        .opp.filter((o) => o.kind === 'switch')
        .reduce((a, o) => a + o.weight, 0)
    const before = sw()
    const act = (kind: 'move' | 'switch') => ({
      idx: 0,
      kind,
      move: kind === 'move' ? 'flamethrower' : '',
      switchTo: kind === 'switch' ? 1 : null,
      selfSwitch: null,
      mega: false,
    })
    b.state.value!.log = [1, 2, 3, 4].map((turn) => ({
      turn,
      mine: [act('move')],
      opp: [act('switch')],
    }))
    expect(sw()).toBeGreaterThan(before)
  })

  it('3턴 앞: 계산되고 다음 턴 추천이 붙음', () => {
    useRecWeights().setDepth(3)
    const b = setup(
      [
        slot('garchomp', { moves: moves('earthquake', 'swordsdance') }),
        slot('gholdengo', { moves: moves('makeitrain') }),
        slot('rotomwash', { moves: moves('hydropump') }),
      ],
      [slot('incineroar', { moves: moves('flareblitz', 'knockoff') })],
    )
    const r = open(b)
    expect(r.depth).toBe(3)
    expect(r.ranked.some((x) => x.summary.next)).toBe(true)
  })

  it('끝판: 남은 포켓몬이 적으면 세 턴(1:1 이면 네 턴) 앞까지 + 승산', () => {
    const b = setup(
      [slot('garchomp', { moves: moves('earthquake', 'dragonclaw') })],
      [slot('incineroar', { moves: moves('flareblitz') }), slot('gholdengo')],
    )
    // 상대 선출 3 중 둘이 쓰러졌다고 (공개 후 HP 0)
    const opp = b.state.value!.sides.opp
    opp.revealed.push(1, 2)
    opp.mons[1]!.hp = 0
    opp.mons[2]!.hp = 0
    const r = open(b)
    expect(r.endgame).toBe(true)
    // 1:1 이면 네 턴 앞까지
    expect(r.depth).toBe(4)
    for (const x of r.ranked) expect(x.summary.win).toBeGreaterThanOrEqual(0)
  })

  it('턴 적용 때 행동과 그 턴 추천 결과를 기록', () => {
    const b = setup(
      [slot('garchomp', { moves: moves('earthquake', 'dragonclaw') })],
      [slot('charizard', { moves: moves('flamethrower') })],
    )
    const s = b.state.value!
    s.recNote = {
      turn: s.turn,
      depth: 1,
      slots: [
        {
          slot: 0,
          best: 0,
          safe: 0,
          options: [{ pick: { kind: 'move', move: 'dragonclaw', mega: false }, expected: 0.3 }],
        },
      ],
    }
    Object.assign(s.actions.mine[0]!, { kind: 'move', move: 'dragonclaw' })
    Object.assign(s.actions.opp[0]!, { kind: 'move', move: 'flamethrower' })
    b.executeTurn()
    const log = b.state.value!.log!
    expect(log).toHaveLength(1)
    expect(log[0]!.mine[0]!.move).toBe('dragonclaw')
    expect(log[0]!.rec?.slots[0]!.best).toBe(0)
    expect(b.state.value!.recNote).toBeNull()
  })
})

describe('useRecommend: 더블', () => {
  const setup2 = (mine: TeamSlot[], opp: TeamSlot[]) => {
    useTeam('mine').slots.value = pad6(mine)
    useTeam('opp').slots.value = pad6(opp)
    useEntry('double').picks.value = mine.map((_, i) => i).slice(0, PICK_COUNT.double)
    const b = useBattle('double')
    b.ensure()
    b.sendOut('opp', 0, 0)
    b.sendOut('opp', 1, 1)
    return b
  }

  it('내 필드 칸마다 순위, 한 대상 기술은 상대 칸마다, 광역기·교체는 한 줄', () => {
    const b = setup2(
      [
        slot('garchomp', { moves: moves('earthquake', 'dragonclaw', 'protect') }),
        slot('incineroar', { moves: moves('flareblitz', 'fakeout') }),
        slot('gholdengo', { moves: moves('makeitrain') }),
      ],
      [
        slot('charizard', { moves: moves('flamethrower', 'airslash') }),
        slot('kingambit', { moves: moves('kowtowcleave', 'suckerpunch') }),
      ],
    )
    const r = useRecommend(b).runDoubles()!
    expect(r.slots.map((x) => x.slot)).toEqual([0, 1])
    const chomp = r.slots[0]!
    expect(r.foes).toHaveLength(2)
    const of = (move: string) => chomp.plans.filter((p) => isMove(p.option, move))
    expect(
      of('dragonclaw')
        .map((p) => p.target)
        .sort(),
    ).toEqual([0, 1])
    expect(of('earthquake').map((p) => p.target)).toEqual([null])
    expect(of('protect')).toHaveLength(1)
    // 교체 대상은 필드에 없는 포켓몬만 (사로벨 → 2)
    const sw = chomp.plans.filter((p) => p.option.kind === 'switch')
    expect(sw.map((p) => (p.option.kind === 'switch' ? p.option.to : -1))).toEqual([2])
    // 리자몽 쪽 드래곤클로가 지진(리자몽에 무효)보다 위
    const rank = (p: (typeof chomp.plans)[number]) => chomp.plans.indexOf(p)
    const clawZard = of('dragonclaw').find((p) => p.target === 0)!
    expect(rank(clawZard)).toBeLessThan(rank(of('earthquake')[0]!))
    expect(chomp.safe).toBeGreaterThanOrEqual(0)
  })

  it('와이드포스: 사이코필드면 광역기처럼 한 줄, 아니면 상대 칸마다', () => {
    const targets = (psychic: boolean) => {
      const b = setup2(
        [
          slot('hatterene', { moves: moves('expandingforce') }),
          slot('incineroar', { moves: moves('flareblitz') }),
        ],
        [
          slot('garchomp', { moves: moves('dragonclaw') }),
          slot('scizor', { moves: moves('bulletpunch') }),
        ],
      )
      if (psychic) Object.assign(b.state.value!.terrain, { key: 'psychic', cur: 0, total: 5 })
      const r = useRecommend(b).runDoubles()!
      return r.slots[0]!.plans.filter((p) => isMove(p.option, 'expandingforce'))
        .map((p) => p.target)
        .sort()
    }
    expect(targets(true)).toEqual([null])
    resetNuxtState()
    expect(targets(false)).toEqual([0, 1])
  })

  it('두 칸 조합: 같은 포켓몬으로 교체하는 조합은 없음, 상대 비중은 상대 포켓몬마다 합 1', () => {
    const b = setup2(
      [
        slot('garchomp', { moves: moves('earthquake', 'dragonclaw', 'protect') }),
        slot('incineroar', { moves: moves('flareblitz', 'fakeout') }),
        slot('gholdengo', { moves: moves('makeitrain') }),
      ],
      [
        slot('charizard', { moves: moves('flamethrower', 'airslash') }),
        slot('kingambit', { moves: moves('kowtowcleave', 'suckerpunch') }),
      ],
    )
    const r = useRecommend(b).runDoubles()!
    expect(r.combos.length).toBeGreaterThan(0)
    for (const f of r.foes) expect(f.opp.reduce((a, o) => a + o.weight, 0)).toBeCloseTo(1)
    const into = (slot: number, k: number) => {
      const o = r.slots.find((x) => x.slot === slot)!.plans[k]!.option
      return o.kind === 'switch' ? o.to : (o.pivotTo ?? null)
    }
    for (const c of r.combos) {
      const [a, z] = c.picks.map((p) => into(p.slot, p.plan))
      if (a != null) expect(a).not.toBe(z)
    }
    // 기대값 순
    for (let k = 1; k < r.combos.length; k++)
      expect(r.combos[k - 1]!.expected).toBeGreaterThanOrEqual(r.combos[k]!.expected)
  })

  it('쓰러진 칸은 들어갈 포켓몬 추천 (필드에 있는 아군은 후보 아님)', () => {
    const b = setup2(
      [
        slot('garchomp', { moves: moves('earthquake') }),
        slot('incineroar', { moves: moves('flareblitz') }),
        slot('gholdengo', { moves: moves('makeitrain') }),
        slot('venusaur', { moves: moves('gigadrain') }),
      ],
      [
        slot('charizard', { moves: moves('flamethrower') }),
        slot('kingambit', { moves: moves('kowtowcleave') }),
      ],
    )
    b.state.value!.sides.mine.mons[0]!.hp = 0
    const r = useRecommend(b).runDoubles()!
    const rep = r.slots.find((x) => x.slot === 0)!
    expect(rep.mode).toBe('replace')
    const to = rep.plans.map((p) => (p.option.kind === 'switch' ? p.option.to : -1)).sort()
    expect(to).toEqual([2, 3])
    expect(r.slots.find((x) => x.slot === 1)!.mode).toBe('turn')
  })

  it('쓰러진 칸: 필드의 잠든 상대는 다음 턴부터 깨려고 함', () => {
    // 상대 한 마리가 잠들었을 때 들어갈 포켓몬의 턴 뒤 전망 합
    const at = (status: 'slp' | '', tried: number) => {
      resetNuxtState()
      const b = setup2(
        [
          slot('incineroar', { moves: moves('flareblitz') }),
          slot('gholdengo', { moves: moves('makeitrain') }),
          slot('snorlax', { moves: moves('bodyslam') }),
        ],
        [
          slot('garchomp', { moves: moves('earthquake') }),
          slot('kingambit', { moves: moves('kowtowcleave') }),
        ],
      )
      const s = b.state.value!
      s.sides.mine.mons[0]!.hp = 0
      Object.assign(s.sides.opp.mons[0]!, { status, toxicTurn: tried })
      const r = useRecommend(b).runDoubles()!
      return r.slots.find((x) => x.mode === 'replace')!.plans[0]!.summary.parts.future
    }
    expect(at('slp', 0)).toBeGreaterThan(at('slp', 1))
    expect(at('slp', 1)).toBeGreaterThan(at('', 0))
    expect(at('slp', 2)).toBeCloseTo(at('', 0), 9)
  })

  it('싱글 계산은 하지 않음', () => {
    const b = setup2(
      [slot('garchomp', { moves: moves('earthquake') }), slot('incineroar')],
      [slot('charizard'), slot('kingambit')],
    )
    const rec = useRecommend(b)
    rec.enabled.value = true
    expect(rec.result.value).toBeNull()
  })
})

// 한 칸이 메가진화·교체로 발동하는 날씨·필드·위협 = 그 효과가 처음부터 있던 배틀의 옆 칸.
// 상대 비중이 두 배틀에서 달라지지 않게 smart 0 (상대를 돕는 가치로 비중이 바뀌는 것은 따로)
describe('useRecommend: 더블 — 옆 칸의 메가진화·등장 특성', () => {
  type B = ReturnType<typeof setup>
  type State = NonNullable<B['state']['value']>
  type Edit = (s: State) => void
  const jolly = { nature: 'jolly', sp: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 } }
  const as = (species: string, x: Partial<TeamSlot>, ...m: string[]) =>
    slot(species, { ...jolly, ...x, moves: moves(...m) })
  const boot = (mine: TeamSlot[], opp: TeamSlot[], edit?: Edit) => {
    resetNuxtState()
    useTeam('mine').slots.value = pad6(mine)
    useTeam('opp').slots.value = pad6(opp)
    useEntry('double').picks.value = mine.map((_, i) => i).slice(0, PICK_COUNT.double)
    const b = useBattle('double')
    b.ensure()
    if (opp.length > 1) b.sendOut('opp', 1, 1)
    b.sendOut('opp', 0, 0)
    // 대기 포켓몬은 공개만 (내보내면 등장 특성이 발동함)
    b.state.value!.sides.opp.revealed = opp.map((_, i) => i)
    edit?.(b.state.value!)
    useRecWeights().set('smart', 0)
    useRecWeights().set('oppSwitch', 0)
    return b
  }
  // off: 상대 칸이 쓰지 않을 선택지 (비중 0)
  const go = (
    mine: TeamSlot[],
    opp: TeamSlot[],
    edit?: Edit,
    x: { off?: [number, OppOption][]; set?: () => void } = {},
  ) => {
    const b = boot(mine, opp, edit)
    x.set?.()
    for (const [oi, o] of x.off ?? [])
      for (let n = 0; n < 2; n++) useRecOppPrefs().cycle(b.state.value!.signature, oi, o)
    return useRecommend(b).runDoubles()!
  }
  type R = ReturnType<typeof go>
  type Plan = R['slots'][number]['plans'][number]
  const keyOf = (p: Plan) => JSON.stringify([p.option, p.target])
  const alone = (p: Plan) => p.expected - p.allySave - p.allyAbility
  const megaOf = (p: Plan) => p.option.kind === 'move' && p.option.mega
  const find = (r: R, k: number, f: (p: Plan) => boolean) => r.slots[k]!.plans.find(f)!
  const at = (r: R, k: number, p: Plan) => find(r, k, (q) => keyOf(q) === keyOf(p))
  const picks = (r: R, c: R['combos'][number]) =>
    c.picks.map((x) => r.slots.find((y) => y.slot === x.slot)!.plans[x.plan]!)
  const comboLike = (r: R, ps: Plan[]) =>
    r.combos.find((c) => picks(r, c).every((p, k) => keyOf(p) === keyOf(ps[k]!)))
  const sky =
    (key: string): Edit =>
    (s) =>
      void Object.assign(s.weather, { key, cur: 0, total: 5 })
  const ground =
    (key: string): Edit =>
    (s) =>
      void Object.assign(s.terrain, { key, cur: 0, total: 5 })
  // 상대 둘 다 공격 −1
  const scared: Edit = (s) => s.sides.opp.mons.forEach((m) => (m.boosts.atk = -1))

  const megaY = as('charizard', { item: 'charizarditey' }, 'flamethrower')
  const lax = (x: Partial<TeamSlot> = {}, ...m: string[]) =>
    slot('snorlax', { ability: 'immunity', ...x, moves: moves(...(m.length ? m : ['bodyslam'])) })
  const cat = (...m: string[]) => as('incineroar', { ability: 'blaze' }, ...m)
  const foes = [lax(), slot('kingambit', { ability: 'innerfocus', moves: moves('kowtowcleave') })]

  it('내 옆 칸: 날씨·필드·위협이 처음부터 있던 배틀과 같음', () => {
    const calm = [lax({ ability: 'innerfocus' }), foes[1]!]
    for (const [lead, ally, now, then, on] of [
      [megaY, cat('flareblitz', 'knockoff'), foes, foes, sky('sun')],
      [
        as('raichu', { item: 'raichunitex' }, 'thunderbolt'),
        as('manectric', {}, 'thunderbolt', 'flamethrower'),
        foes,
        foes,
        ground('electric'),
      ],
      [
        as('manectric', { item: 'manectite' }, 'thunderbolt'),
        cat('flareblitz', 'protect'),
        [lax(), lax()],
        [calm[0]!, calm[0]!],
        scared,
      ],
    ] as const) {
      const a = go([lead, ally], [...now])
      const z = go([lead, ally], [...then], on)
      expect(megaOf(a.slots[0]!.plans[0]!)).toBe(true)
      // 메가진화하는 칸과 옆 칸의 점수 모두 (한 대상 기술로 노리지 않는 상대와의 짝도)
      for (const p of a.slots[0]!.plans.filter(megaOf))
        expect(alone(p)).toBeCloseTo(alone(at(z, 0, p)), 9)
      for (const p of a.slots[1]!.plans) {
        expect(p.expected).toBeCloseTo(alone(at(z, 1, p)), 9)
      }
      expect(a.slots[1]!.plans.some((p) => Math.abs(p.allyAbility) > 0.02)).toBe(true)
      // 메가진화하는 쪽 순위에는 옆 칸(1순위 행동)이 얻는 만큼, 미루면 없음
      for (const p of a.slots[0]!.plans) {
        const best = [...a.slots[1]!.plans].sort((x, y) => alone(y) - alone(x))[0]!
        expect(p.allyAbility).toBeCloseTo(megaOf(p) ? best.allyAbility : 0, 9)
      }
      // 두 칸 조합 (협공 포함)
      const combos = a.combos.flatMap((c) => {
        const w = comboLike(z, picks(a, c))
        return w && megaOf(picks(a, c)[0]!) ? [{ c, w }] : []
      })
      expect(combos.length).toBeGreaterThan(0)
      for (const { c, w } of combos) {
        expect(c.expected).toBeCloseTo(w.expected, 9)
        expect(c.focus).toBeCloseTo(w.focus, 9)
        expect(w.ability).toBeCloseTo(0, 9)
      }
      expect(combos.some(({ c }) => Math.abs(c.ability) > 0.02)).toBe(true)
    }
  })

  it('교체로 들어온 날씨·위협도 옆 칸에, 메가진화한 옆 칸의 날씨가 나중', () => {
    const bench = (ability: string) => as('pelipper', { ability }, 'focusenergy')
    const ally = as('rotomwash', {}, 'hydropump')
    const lead = cat('focusenergy')
    const into = (r: R) => find(r, 0, (p) => p.option.kind === 'switch')
    const rain = go([lead, ally, bench('drizzle')], foes)
    const wet = go([lead, ally, bench('drizzle')], foes, sky('rain'))
    const first = rain.slots[1]!.plans[0]!
    expect(into(rain).allyAbility).toBeCloseTo(alone(at(wet, 1, first)) - alone(first), 9)
    expect(into(rain).allyAbility).toBeGreaterThan(0.02)
    expect(into(go([lead, ally, bench('keeneye')], foes)).allyAbility).toBeCloseTo(0, 9)
    // 위협으로 들어옴
    const scare = (ability: string) =>
      go(
        [as('scizor', {}, 'focusenergy'), ally, as('incineroar', { ability }, 'focusenergy')],
        [lax(), lax()],
      )
    expect(into(scare('intimidate')).allyAbility).toBeGreaterThan(0.02)
    expect(into(scare('blaze')).allyAbility).toBeCloseTo(0, 9)
    // 잔비로 교체해도 옆 칸이 메가진화하면 쾌청
    const both = (ability: string) =>
      go([megaY, lead, bench(ability)], foes).slots[1]!.plans.find(
        (p) => p.option.kind === 'switch',
      )!
    expect(both('drizzle').expected).toBeCloseTo(both('keeneye').expected, 9)
  })

  it('쓰러진 칸에 들어가는 포켓몬의 날씨도 옆 칸에', () => {
    const mine = [
      cat('focusenergy'),
      as('rotomwash', {}, 'hydropump'),
      as('pelipper', { ability: 'drizzle' }, 'focusenergy'),
    ]
    const down: Edit = (s) => void (s.sides.mine.mons[0]!.hp = 0)
    const a = go(mine, foes, down)
    const z = go(mine, foes, (s) => {
      down(s)
      sky('rain')(s)
    })
    expect(a.slots[0]!.mode).toBe('replace')
    for (const p of a.slots[1]!.plans)
      if (p.option.kind === 'move') expect(p.expected).toBeCloseTo(alone(at(z, 1, p)), 9)
    expect(a.slots[1]!.plans[0]!.allyAbility).toBeGreaterThan(0.02)
  })

  it('메가진화는 진영당 한 번: 두 칸이 같이 메가진화하는 조합은 없음', () => {
    const r = go([megaY, as('manectric', { item: 'manectite' }, 'thunderbolt')], [lax(), lax()])
    expect(r.combos.length).toBeGreaterThan(0)
    for (const c of r.combos) expect(picks(r, c).every(megaOf)).toBe(false)
    // 칸 순위도 아군이 메가진화하지 않는 것으로 → 서로 주는 것은 자기가 메가진화한 몫만
    const mane = find(r, 1, megaOf)
    const quiet = [...r.slots[0]!.plans]
      .sort((x, y) => alone(y) - alone(x))
      .find((p) => !megaOf(p))!
    const low = go(
      [megaY, as('manectric', { item: 'manectite' }, 'thunderbolt')],
      [lax({ ability: 'innerfocus' }), lax({ ability: 'innerfocus' })],
      scared,
    )
    expect(mane.allyAbility).toBeCloseTo(alone(at(low, 0, quiet)) - alone(quiet), 9)
  })

  it('상대 옆 칸: 메가진화·교체로 발동하는 날씨·위협을 그 선택지의 비중만큼', () => {
    const fire = { kind: 'move', move: 'flamethrower' } as const
    const late = { ...fire, noMega: true }
    const mine = [cat('knockoff', 'flareblitz'), lax()]
    const arc = as('arcanine', { ability: 'justified' }, 'flareblitz')
    const scores = (r: R) =>
      r.slots.map((sl) => sl.plans.map((p) => [keyOf(p), p.expected] as const))
    const sameAll = (a: R, z: R) =>
      a.slots.forEach((sl, k) =>
        sl.plans.forEach((p) => expect(p.expected).toBeCloseTo(at(z, k, p).expected, 9)),
      )
    const opp = [megaY, arc]
    // 반드시 메가진화 = 처음부터 쾌청, 반드시 미룸 = 메가스톤 없음
    const sure = go(mine, opp, undefined, { off: [[0, late]] })
    const never = go(mine, opp, undefined, { off: [[0, fire]] })
    sameAll(sure, go(mine, opp, sky('sun'), { off: [[0, late]] }))
    expect(scores(sure)).not.toEqual(scores(never))
    const plain = go(mine, [{ ...megaY, item: '' }, arc])
    never.slots.forEach((sl, k) =>
      sl.plans.forEach((p) =>
        expect(p.summary.parts.damage).toBeCloseTo(at(plain, k, p).summary.parts.damage, 9),
      ),
    )
    // 내 와이드가드가 아군을 지키는 이득도 쾌청으로 세진 데미지로
    const guard = [cat('wideguard'), lax()]
    const wave = [megaY, as('arcanine', { ability: 'justified' }, 'heatwave')]
    const kept = go(guard, wave, undefined, { off: [[0, late]] })
    sameAll(kept, go(guard, wave, sky('sun'), { off: [[0, late]] }))
    expect(find(kept, 0, (p) => isMove(p.option, 'wideguard')).allySave).toBeGreaterThan(0.02)
    // 둘 다 할 수 있으면 비중대로
    const both = go(mine, opp)
    const wt = both.foes[0]!.opp.find((o) => o.kind === 'move' && !o.noMega)!.weight
    expect(wt).toBeCloseTo(0.8, 9)
    both.slots.forEach((sl, k) =>
      sl.plans.forEach((p) =>
        expect(p.expected).toBeCloseTo(
          wt * at(sure, k, p).expected + (1 - wt) * at(never, k, p).expected,
          9,
        ),
      ),
    )
    // 교체로 들어오는 위협: 옆 칸이 노리는 내 포켓몬의 공격 −1
    const into = { kind: 'switch', to: 2 } as const
    const swap = (ability: string) =>
      go(
        [as('scizor', {}, 'ironhead'), as('garchomp', {}, 'dragonclaw')],
        [
          as('kingambit', { ability: 'innerfocus' }, 'focusenergy'),
          lax(),
          as('incineroar', { ability }, 'focusenergy'),
        ],
        undefined,
        {
          // 0번 칸은 반드시 교체, 1번 칸은 교체하지 않음
          off: [
            [0, { kind: 'move', move: 'focusenergy' }],
            [1, into],
          ],
          set: () => useRecWeights().set('oppSwitch', 1),
        },
      )
    const hit = (r: R) => find(r, 0, (p) => p.target === 1).summary.oppLoss
    expect(swap('blaze').foes[0]!.opp.find((o) => o.kind === into.kind)!.weight).toBeCloseTo(1, 9)
    expect(hit(swap('intimidate'))).toBeLessThan(hit(swap('blaze')) - 0.02)
  })

  it('상대는 옆 칸의 불꽃 기술을 돕는 메가진화를 더 자주', () => {
    // 메가진화 ÷ 미룸
    const odds = (move: string) => {
      const o = go(
        [cat('knockoff'), lax()],
        [megaY, as('arcanine', { ability: 'justified' }, move)],
        undefined,
        { set: () => useRecWeights().set('smart', 1) },
      ).foes[0]!.opp
      const w = (late: boolean) => o.find((x) => x.kind === 'move' && !!x.noMega === late)!.weight
      return w(false) / w(true)
    }
    expect(odds('flareblitz')).toBeGreaterThan(odds('closecombat') * 1.05)
    expect(odds('closecombat')).toBeGreaterThan(odds('aquajet') * 1.01)
  })

  it('상대 옆 칸의 날씨는 화면에 보이는 비중대로 (돕는 가치로 바뀐 비중까지)', () => {
    const fire = { kind: 'move', move: 'heatwave' } as const
    const late = { ...fire, noMega: true }
    const mine = [cat('knockoff'), lax()]
    const opp = [
      { ...megaY, moves: moves('heatwave') },
      as('arcanine', { ability: 'justified' }, 'heatwave'),
    ]
    const set = () => useRecWeights().set('smart', 1)
    const both = go(mine, opp, undefined, { set })
    const sure = go(mine, opp, undefined, { set, off: [[0, late]] })
    const never = go(mine, opp, undefined, { set, off: [[0, fire]] })
    const wt = both.foes[0]!.opp.find((o) => o.kind === 'move' && !o.noMega)!.weight
    expect(wt).toBeGreaterThan(0.81)
    expect(wt).toBeLessThan(0.999)
    both.slots.forEach((sl, k) =>
      sl.plans.forEach((p) =>
        expect(p.expected).toBeCloseTo(
          wt * at(sure, k, p).expected + (1 - wt) * at(never, k, p).expected,
          9,
        ),
      ),
    )
  })

  it('협공: 옆 칸이 바꾼 날씨로 세진 데미지로 (메가진화하는 칸이 앞이든 뒤든)', () => {
    const ally = cat('flareblitz')
    for (const mine of [
      [megaY, ally],
      [ally, megaY],
    ]) {
      const a = go(mine, [lax()])
      const z = go(mine, [lax()], sky('sun'))
      const c = a.combos.find((x) => picks(a, x).some(megaOf))!
      const w = comboLike(z, picks(a, c))!
      expect(Math.abs(c.focus)).toBeGreaterThan(0.02)
      expect(c.focus).toBeCloseTo(w.focus, 9)
      expect(c.expected).toBeCloseTo(w.expected, 9)
    }
  })

  it('옆 칸이 메가진화해도 메가스톤을 지닌 채 물러나는 포켓몬은 메가 전 특성', () => {
    const into = (item: string) => {
      const bro = as('slowbro', { ability: 'regenerator', item }, 'focusenergy')
      const r = go([megaY, bro, cat('knockoff')], foes, (s) => {
        s.sides.mine.mons[1]!.hp = Math.floor(s.sides.mine.mons[1]!.hp / 2)
      })
      expect(megaOf(r.slots[0]!.plans[0]!)).toBe(true)
      return find(r, 1, (p) => p.option.kind === 'switch').expected
    }
    expect(into('slowbronite')).toBeCloseTo(into(''), 9)
  })

  it('상대의 와이드가드에 막힐 몫은 날씨가 있어도 막힌 결과로', () => {
    const guard = [lax({}, 'wideguard', 'bodyslam'), lax()]
    const mine = [megaY, cat('heatwave')]
    const a = go(mine, guard)
    const z = go(mine, guard, sky('sun'))
    const wave = find(a, 1, (p) => p.option.kind === 'move')
    expect(wave.expected).toBeCloseTo(alone(at(z, 1, wave)), 9)
    expect(wave.allyAbility).toBeGreaterThan(0.02)
  })
})

describe('useRecommend: 방어 기술', () => {
  type B = ReturnType<typeof setup>
  // 1턴 결과표의 한 칸: 내 기술 × 상대 기술
  const at = (b: B, mine: string, opp: string) => {
    const r = useRecommend(b).run()!
    const row = r.ranked.find((x) => isMove(r.options[x.index]!, mine))!
    const j = r.opp.findIndex((o) => o.kind === 'move' && o.move === opp)
    return row.outcomes[j]!
  }
  beforeEach(() => {
    useRecWeights().depth.value = 1
  })
  // 방어하는 쪽은 공격 랭크 하나로 쓰러뜨리는 타수가 갈리는 야도란, 공격하는 쪽은 접촉(드래곤클로)·비접촉(지진)을 가진 한카리아스
  const foeGuard = (guard: string, mine: TeamSlot) =>
    setup([mine], [slot('slowbro', { moves: moves(guard, 'shadowball') })])
  const chomp = (extra: Partial<TeamSlot> = {}) =>
    slot('garchomp', { ability: 'sandveil', moves: moves('dragonclaw', 'earthquake'), ...extra })
  // 내가 방어, 상대가 공격
  const myGuard = (guard: string, foe: TeamSlot) =>
    setup([slot('slowbro', { moves: moves(guard, 'shadowball') })], [foe])

  it('킹실드에 접촉하면 내 공격이 떨어져 턴 뒤 전망이 나빠짐, 비접촉은 그대로', () => {
    const b = foeGuard('kingsshield', chomp())
    const hitIt = at(b, 'dragonclaw', 'kingsshield')
    const safe = at(b, 'earthquake', 'kingsshield')
    expect([hitIt.oppLoss, hitIt.myLoss, safe.oppLoss, safe.myLoss]).toEqual([0, 0, 0, 0])
    expect(hitIt.duel).toBeLessThan(safe.duel)
    // 방어는 막기만 함
    resetNuxtState()
    const p = foeGuard('protect', chomp())
    expect(at(p, 'dragonclaw', 'protect').duel).toBeCloseTo(at(p, 'earthquake', 'protect').duel)
  })

  it('킹실드: 클리어바디는 그대로, 오기는 오히려 오름, 하양허브는 되돌림', () => {
    const diff = (mine: TeamSlot) => {
      resetNuxtState()
      const b = foeGuard('kingsshield', mine)
      return at(b, 'dragonclaw', 'kingsshield').duel - at(b, 'earthquake', 'kingsshield').duel
    }
    expect(diff(chomp())).toBeLessThan(0)
    expect(diff(chomp({ ability: 'clearbody' }))).toBeCloseTo(0)
    expect(diff(chomp({ ability: 'defiant' }))).toBeGreaterThan(0)
    expect(diff(chomp({ item: 'whiteherb' }))).toBeCloseTo(0)
    // 원격이면 접촉이 아님
    expect(diff(chomp({ ability: 'longreach' }))).toBeCloseTo(0)
  })

  it('니들가드에 접촉하면 최대 HP 1/8, 매직가드면 없음. 상대가 접촉해도 같음', () => {
    const b = foeGuard('spikyshield', chomp())
    expect(at(b, 'dragonclaw', 'spikyshield').myLoss).toBeCloseTo(1 / 8)
    expect(at(b, 'earthquake', 'spikyshield').myLoss).toBe(0)
    resetNuxtState()
    const m = foeGuard('spikyshield', chomp({ ability: 'magicguard' }))
    expect(at(m, 'dragonclaw', 'spikyshield').myLoss).toBe(0)
    resetNuxtState()
    const d = myGuard('spikyshield', chomp())
    expect(at(d, 'spikyshield', 'dragonclaw')).toMatchObject({ myLoss: 0 })
    expect(at(d, 'spikyshield', 'dragonclaw').oppLoss).toBeCloseTo(1 / 8)
    expect(at(d, 'spikyshield', 'earthquake').oppLoss).toBe(0)
    // HP 가 1/8 이하면 쓰러짐
    d.state.value!.sides.opp.mons[0]!.hp = 10
    expect(at(d, 'spikyshield', 'dragonclaw').oppKo).toBe(1)
  })

  it('토치카에 접촉하면 독, 이미 상태이상이거나 면역이면 없음', () => {
    const diff = (mine: TeamSlot, touch: (b: B) => void = () => {}) => {
      resetNuxtState()
      const b = foeGuard('banefulbunker', mine)
      touch(b)
      const [touching, safe] = mine.moves
      return at(b, touching, 'banefulbunker').duel - at(b, safe, 'banefulbunker').duel
    }
    expect(diff(chomp())).toBeLessThan(0)
    // 강철 타입
    const meta = slot('metagross', { moves: moves('zenheadbutt', 'earthquake') })
    expect(diff(meta)).toBeCloseTo(0)
    expect(diff(chomp(), (b) => (b.state.value!.sides.mine.mons[0]!.status = 'par'))).toBeCloseTo(0)
    const guarded = (b: B) =>
      (b.state.value!.sides.mine.screens.safeguard = { cur: 0, total: 5 } as never)
    expect(diff(chomp(), guarded)).toBeCloseTo(0)
  })

  it('내가 막으면 상대에게 반응: 킹실드·토치카가 방어보다 턴 뒤 전망이 좋음 (접촉기만)', () => {
    const duel = (guard: string, move: string) => {
      resetNuxtState()
      return at(myGuard(guard, chomp()), guard, move).duel
    }
    const base = duel('protect', 'dragonclaw')
    expect(duel('kingsshield', 'dragonclaw')).toBeGreaterThan(base)
    expect(duel('banefulbunker', 'dragonclaw')).toBeGreaterThan(base)
    expect(duel('kingsshield', 'earthquake')).toBeCloseTo(duel('protect', 'earthquake'))
  })

  it('연속으로 쓰거나 잠들어 있으면 막지 못하고 반응도 없음', () => {
    const b = myGuard('spikyshield', chomp())
    const m = b.state.value!.sides.mine.mons[0]!
    m.lastMove = 'protect'
    expect(at(b, 'spikyshield', 'dragonclaw').myLoss).toBeGreaterThan(0)
    expect(at(b, 'spikyshield', 'dragonclaw').oppLoss).toBe(0)
    m.lastMove = null as never
    expect(at(b, 'spikyshield', 'dragonclaw').myLoss).toBe(0)
    m.status = 'slp'
    expect(at(b, 'spikyshield', 'dragonclaw').myLoss).toBeGreaterThan(0)
  })

  it('막힌 기술은 부가효과·교체기도 없음, 킹실드는 변화기를 막지 못함', () => {
    const burn = (guard: string) => {
      resetNuxtState()
      const foe = slot('gyarados', { ability: 'moxie', moves: moves('willowisp', 'earthquake') })
      const b = setup([slot('garchomp', { moves: moves(guard, 'dragonclaw') })], [foe])
      return at(b, guard, 'willowisp').duel - at(b, guard, 'earthquake').duel
    }
    expect(burn('protect')).toBeCloseTo(0)
    expect(burn('kingsshield')).toBeLessThan(0)
    // 유턴이 막히면 물러나지 못함: 어느 포켓몬으로 나갈지와 상관없이 같은 결과
    resetNuxtState()
    const b = setup(
      [
        slot('scizor', { moves: moves('uturn') }),
        slot('garchomp', { moves: moves('earthquake') }),
        slot('charizard', { moves: moves('flamethrower') }),
      ],
      [slot('aegislash', { moves: moves('protect', 'shadowball') })],
    )
    const r = useRecommend(b).run()!
    const j = r.opp.findIndex((o) => o.kind === 'move' && o.move === 'protect')
    const turns = r.ranked.filter((x) => isMove(r.options[x.index]!, 'uturn'))
    expect(turns).toHaveLength(2)
    expect(turns[0]!.outcomes[j]!.score).toBeCloseTo(turns[1]!.outcomes[j]!.score)
    expect(turns[0]!.outcomes[j]!.ends.every((e) => !e.pivoted)).toBe(true)
  })

  it('페인트는 막히지 않고, 관통드릴은 1/4 데미지에 반응 없음', () => {
    const c = setup(
      [chomp({ moves: moves('feint', 'dragonclaw') })],
      [slot('chesnaught', { moves: moves('spikyshield', 'woodhammer') })],
    )
    expect(at(c, 'feint', 'spikyshield').oppLoss).toBeGreaterThan(0)
    expect(at(c, 'feint', 'spikyshield').myLoss).toBe(0)
    resetNuxtState()
    const d = setup(
      [slot('excadrill', { item: 'excadrite', moves: moves('ironhead', 'earthquake') })],
      [slot('clefable', { moves: moves('spikyshield', 'moonblast') })],
    )
    const open1 = at(d, 'ironhead', 'moonblast')
    const pierced = at(d, 'ironhead', 'spikyshield')
    expect(pierced.oppLoss).toBeGreaterThan(0)
    expect(pierced.oppLoss).toBeLessThan(open1.oppLoss)
    expect(pierced.myLoss).toBe(0)
    expect(at(d, 'earthquake', 'spikyshield').oppLoss).toBe(0)
  })

  it('막혀도 구애 도구는 그 기술로 고정: 다른 기술이 있어도 다음 턴 값이 같음', () => {
    const score = (item: string, ...foe: string[]) => {
      resetNuxtState()
      useRecWeights().depth.value = 2
      const b = setup(
        [
          slot('slowbro', { moves: moves('protect', 'shadowball') }),
          slot('corviknight', { moves: moves('bravebird') }),
          slot('clefable', { moves: moves('moonblast') }),
        ],
        [chomp({ item, moves: moves(...foe) })],
      )
      b.state.value!.sides.opp.mons[0]!.itemKnown = true
      return at(b, 'protect', 'earthquake').score
    }
    const locked = score('choicescarf', 'earthquake')
    expect(score('choicescarf', 'earthquake', 'crunch')).toBeCloseTo(locked)
    // 고정이 아니면 야도란에게 더 아픈 깨물어부수기를 쓸 수 있음
    expect(score('', 'earthquake', 'crunch')).toBeLessThan(score('', 'earthquake') - 0.01)
  })

  it('더블: 니들가드를 쓰는 상대에게 접촉하면 그 상대를 노린 줄만 손해', () => {
    useTeam('mine').slots.value = pad6([
      chomp(),
      slot('incineroar', { moves: moves('flareblitz') }),
    ])
    useTeam('opp').slots.value = pad6([
      slot('chesnaught', { moves: moves('spikyshield') }),
      slot('clefable', { moves: moves('protect') }),
    ])
    useEntry('double').picks.value = [0, 1]
    const b = useBattle('double')
    b.ensure()
    b.sendOut('opp', 0, 0)
    b.sendOut('opp', 1, 1)
    const r = useRecommend(b).runDoubles()!
    const loss = (target: number) =>
      r.slots[0]!.plans.find((p) => isMove(p.option, 'dragonclaw') && p.target === target)!.summary
        .myLoss
    expect(loss(0)).toBeCloseTo(1 / 8)
    expect(loss(1)).toBe(0)
  })
})

describe('useRecommend: 와이드가드 · 패스트가드', () => {
  type B = ReturnType<typeof setup>
  const at = (b: B, mine: string, opp: string) => {
    const r = useRecommend(b).run()!
    const row = r.ranked.find((x) => isMove(r.options[x.index]!, mine))!
    const j = r.opp.findIndex((o) => o.kind === 'move' && o.move === opp)
    return row.outcomes[j]!
  }
  const double = (mine: TeamSlot[], opp: TeamSlot[], prep?: (b: B) => void) => {
    resetNuxtState()
    useTeam('mine').slots.value = pad6(mine)
    useTeam('opp').slots.value = pad6(opp)
    useEntry('double').picks.value = mine.map((_, i) => i).slice(0, PICK_COUNT.double)
    const b = useBattle('double')
    b.ensure()
    b.sendOut('opp', 0, 0)
    b.sendOut('opp', 1, 1)
    prep?.(b)
    return useRecommend(b).runDoubles()!
  }
  type R = ReturnType<typeof double>
  const planOf = (r: R, s: number, move: string, target?: number) =>
    r.slots[s]!.plans.find(
      (p) => isMove(p.option, move) && (target == null || p.target === target),
    )!
  const weightOf = (r: R, slotNo: number, move: string) =>
    r.foes[slotNo]!.opp.find((o) => o.kind === 'move' && o.move === move)!.weight
  // 두 칸 조합의 점수 (보여 주는 상위 조합에 없으면 undefined)
  const comboOf = (r: R, a: string, z: string) =>
    r.combos.find((c) => {
      const o = c.picks.map((p) => r.slots.find((x) => x.slot === p.slot)!.plans[p.plan]!.option)
      return isMove(o[0]!, a) && isMove(o[1]!, z)
    })
  beforeEach(() => {
    useRecWeights().depth.value = 1
  })

  it('와이드가드는 광역기만, 패스트가드는 선공기만 막음 (양쪽 모두)', () => {
    const atk = slot('garchomp', { moves: moves('earthquake', 'dragonclaw', 'aquajet') })
    const def = (guard: string) => slot('gallade', { moves: moves(guard, 'closecombat') })
    for (const [guard, stopped, through] of [
      ['wideguard', 'earthquake', ['dragonclaw', 'aquajet']],
      ['quickguard', 'aquajet', ['dragonclaw', 'earthquake']],
    ] as const) {
      const foe = setup([atk], [def(guard)])
      expect(at(foe, stopped, guard).oppLoss).toBe(0)
      for (const m of through) expect(at(foe, m, guard).oppLoss).toBeGreaterThan(0)
      resetNuxtState()
      useRecWeights().depth.value = 1
      const mine = setup([def(guard)], [atk])
      expect(at(mine, guard, stopped).myLoss).toBe(0)
      for (const m of through) expect(at(mine, guard, m).myLoss).toBeGreaterThan(0)
      resetNuxtState()
      useRecWeights().depth.value = 1
    }
  })

  it('패스트가드와 속이기는 우선도가 같아서 빠른 쪽이 먼저, 장난꾸러기 변화기도 막음', () => {
    const fake = (foe: string, trickRoom = false) => {
      resetNuxtState()
      useRecWeights().depth.value = 1
      const b = setup(
        [slot('incineroar', { moves: moves('fakeout') })],
        [slot(foe, { moves: moves('quickguard') })],
      )
      if (trickRoom) Object.assign(b.state.value!.rooms, { trickroom: { cur: 0, total: 5 } })
      return at(b, 'fakeout', 'quickguard').oppLoss
    }
    expect(fake('sneasler')).toBe(0) // 상대가 빠름
    expect(fake('sneasler', true)).toBeGreaterThan(0)
    expect(fake('torkoal')).toBeGreaterThan(0) // 내가 빠름
    const wisp = (ability: string) => {
      resetNuxtState()
      useRecWeights().depth.value = 1
      const b = setup(
        [slot('sableye', { ability, moves: moves('willowisp') })],
        [slot('kingambit', { moves: moves('quickguard', 'kowtowcleave') })],
      )
      return at(b, 'willowisp', 'quickguard').duel
    }
    expect(wisp('prankster')).toBeLessThan(wisp('keeneye'))
  })

  it('연속으로 써도 막지만, 그다음 방어는 실패로 봄', () => {
    const b = setup(
      [slot('garchomp', { moves: moves('earthquake') })],
      [slot('gallade', { moves: moves('wideguard', 'protect') })],
    )
    b.state.value!.sides.opp.mons[0]!.lastMove = 'wideguard'
    expect(at(b, 'earthquake', 'wideguard').oppLoss).toBe(0)
    expect(at(b, 'earthquake', 'protect').oppLoss).toBeGreaterThan(0)
  })

  it('더블: 상대가 와이드가드를 쓸 비중만큼 다른 상대에게 가는 광역기도 약해짐', () => {
    const run = (guard: string, pref?: 'off') =>
      double(
        [
          slot('garchomp', { moves: moves('rockslide', 'dragonclaw') }),
          slot('incineroar', { moves: moves('flareblitz') }),
        ],
        [
          slot('gallade', { moves: moves(guard, 'closecombat') }),
          slot('charizard', { moves: moves('heatwave', 'airslash') }),
        ],
        (b) => {
          if (!pref) return
          const prefs = useRecOppPrefs()
          const o = { kind: 'move' as const, move: guard }
          prefs.cycle(b.state.value!.signature, 0, o)
          prefs.cycle(b.state.value!.signature, 0, o)
        },
      )
    const wide = run('wideguard')
    const off = run('wideguard', 'off')
    const w = weightOf(wide, 0, 'wideguard')
    expect(w).toBeGreaterThan(0)
    expect(weightOf(off, 0, 'wideguard')).toBe(0)
    const loss = (r: R) => planOf(r, 0, 'rockslide').summary.oppLoss
    // 두 상대 모두 와이드가드를 쓸 비중만큼 데미지가 줄어듦 (한 대상 기술은 그대로)
    expect(loss(wide)).toBeCloseTo(loss(off) * (1 - w), 2)
    const claw = (r: R) => planOf(r, 0, 'dragonclaw', 1).summary.oppLoss
    expect(claw(wide)).toBeCloseTo(claw(off), 5)
  })

  it('더블: 아군을 지키는 이득이 있으면 상대가 와이드가드를 더 고른다고 봄', () => {
    // 지진이 히드런에게는 4배, 리자몽에게는 무효 → 히드런 옆의 엘레이드가 와이드가드를 더 고름
    const run = (ally: string) =>
      double(
        [
          slot('garchomp', { moves: moves('earthquake') }),
          slot('dragonite', { moves: moves('extremespeed') }),
        ],
        [
          slot('gallade', { moves: moves('wideguard', 'closecombat') }),
          slot(ally, { moves: moves('heatwave') }),
        ],
      )
    expect(weightOf(run('heatran'), 0, 'wideguard')).toBeGreaterThan(
      weightOf(run('charizard'), 0, 'wideguard') + 0.05,
    )
  })

  it('더블: 내 와이드가드는 아군이 광역기에 덜 맞는 만큼 더함 (광역기가 없으면 0)', () => {
    const run = (foeMove: string, guard = 'wideguard') =>
      double(
        [
          slot('gallade', { moves: moves(guard, 'closecombat') }),
          slot('incineroar', { moves: moves('flareblitz') }),
        ],
        [
          slot('garchomp', { moves: moves(foeMove) }),
          slot('clefable', { moves: moves('moonblast') }),
        ],
      )
    const r = run('earthquake')
    const p = planOf(r, 0, 'wideguard')
    expect(p.allySave).toBeGreaterThan(0.3)
    // 막히는 기술이 없거나 자신만 지키는 방어면 없음
    expect(planOf(run('dragonclaw'), 0, 'wideguard').allySave).toBe(0)
    expect(planOf(run('earthquake', 'protect'), 0, 'protect').allySave).toBe(0)
    // 최악의 경우에는 넣지 않고, 순위는 더한 점수로
    expect(p.worst).toBeLessThan(p.expected)
    const plans = r.slots[0]!.plans
    for (let k = 1; k < plans.length; k++)
      expect(plans[k - 1]!.expected).toBeGreaterThanOrEqual(plans[k]!.expected)
    // 조합: 아군이 1순위 행동(플레어드라이브)을 하면 칸 순위에 넣은 이득과 같음
    const c = comboOf(r, 'wideguard', 'flareblitz')!
    const [a, z] = c.picks.map((x) => r.slots.find((y) => y.slot === x.slot)!.plans[x.plan]!)
    expect(z).toBe(r.slots[1]!.plans[0])
    expect(c.save).toBeCloseTo(a!.allySave, 9)
    expect(c.expected).toBeCloseTo(a!.expected - a!.allySave + z!.expected + c.focus + c.save, 9)
  })

  it('더블: 둘 다 와이드가드면 이득을 두 번 세지 않음', () => {
    const r = double(
      [
        slot('gallade', { moves: moves('wideguard') }),
        slot('incineroar', { moves: moves('wideguard') }),
      ],
      [
        slot('garchomp', { moves: moves('earthquake') }),
        slot('clefable', { moves: moves('moonblast') }),
      ],
    )
    expect(comboOf(r, 'wideguard', 'wideguard')!.save).toBeCloseTo(0, 9)
  })

  it('더블: 내 패스트가드는 아군에게 오는 속이기를 막음 (상대가 더 빠르면 못 막음)', () => {
    const save = (foe: string) =>
      planOf(
        double(
          [
            slot('gallade', { moves: moves('quickguard') }),
            slot('charizard', { moves: moves('heatwave') }),
          ],
          [slot(foe, { moves: moves('fakeout') }), slot('clefable', { moves: moves('moonblast') })],
        ),
        0,
        'quickguard',
      ).allySave
    expect(save('incineroar')).toBeGreaterThan(0.05)
    expect(save('sneasler')).toBe(0)
  })

  it('더블: 상대가 와이드가드를 쓰면 광역기 둘의 협공도 없음, 자신만 지키는 방어면 다른 상대에게는 그대로', () => {
    const focus = (guard: string) =>
      double(
        [
          slot('garchomp', { moves: moves('rockslide') }),
          slot('charizard', { moves: moves('heatwave') }),
        ],
        [
          slot('gallade', { moves: moves(guard) }),
          slot('volcarona', { moves: moves('quiverdance') }),
        ],
      ).combos[0]!.focus
    expect(Math.abs(focus('protect'))).toBeGreaterThan(0.01)
    expect(focus('wideguard')).toBeCloseTo(0, 9)
  })

  // 속이기(칸 0) + 다른 기술(칸 1) 조합. target: 속이기를 맞는 상대 칸
  const fakeCombo = (r: R, target: number, move: string) =>
    r.combos.find((c) => {
      const [a, z] = c.picks.map((p) => r.slots.find((x) => x.slot === p.slot)!.plans[p.plan]!)
      return isMove(a!.option, 'fakeout') && a!.target === target && isMove(z!.option, move)
    })
  const breaker = (
    guard: TeamSlot,
    fake = 'sneasler',
    prep?: (b: B) => void,
    ally = slot('garchomp', { moves: moves('rockslide') }),
  ) =>
    double(
      [slot(fake, { moves: moves('fakeout') }), ally],
      [guard, slot('charizard', { moves: moves('heatwave') })],
      prep,
    )

  it('더블: 먼저 들어간 속이기가 와이드가드를 끊으면 가드가 없는 것과 같은 점수', () => {
    // 패스트가드는 스톤샤워를 막지 않으므로 "해가 없는 가드"로 비교 (둘 다 속이기에 풀이 죽음)
    const run = (guard: string, hp: number) =>
      breaker(slot('avalugg', { moves: moves(guard) }), 'sneasler', (b) => {
        b.state.value!.sides.opp.mons[0]!.hp = hp
      })
    const wide = run('wideguard', 100)
    const c = fakeCombo(wide, 0, 'rockslide')!
    const none = fakeCombo(run('quickguard', 100), 0, 'rockslide')!
    expect(c.unguard).toBeGreaterThan(0.3)
    expect(c.expected).toBeCloseTo(none.expected, 9)
    expect(none.unguard).toBe(0)
    // HP 가 적어 둘이 같이 치면 데미지가 넘치는 경우 (협공 보정도 같음)
    const low = fakeCombo(run('wideguard', 20), 0, 'rockslide')!
    const lowNone = fakeCombo(run('quickguard', 20), 0, 'rockslide')!
    expect(Math.abs(low.focus)).toBeGreaterThan(0.01)
    expect(low.focus).toBeCloseTo(lowNone.focus, 9)
    expect(low.expected).toBeCloseTo(lowNone.expected, 9)
    // 가드를 쓰는 포켓몬이 아닌 쪽을 노리면 그대로 막힘
    expect(fakeCombo(wide, 1, 'rockslide')!.unguard).toBe(0)
  })

  it('더블: 속이기가 늦거나 통하지 않으면 가드를 끊지 못함', () => {
    const got = (...x: Parameters<typeof breaker>) =>
      fakeCombo(breaker(...x), 0, 'rockslide')!.unguard
    const user = slot('gallade', { moves: moves('wideguard') })
    const room = (b: B) => {
      Object.assign(b.state.value!.rooms, { trickroom: { cur: 0, total: 5 } })
    }
    expect(got(user, 'incineroar')).toBe(0) // 어흥염이 더 느림
    expect(got(user, 'incineroar', room)).toBeGreaterThan(0.3)
    // 배분을 몰라 스피드가 겹치면 빠를 확률만큼만
    const some = got(user, 'sneasler')
    const sure = got(user, 'sneasler', (b) => {
      b.state.value!.sides.opp.mons[0]!.boosts.spe = -6
    })
    expect(some).toBeGreaterThan(0.1)
    expect(some).toBeLessThan(sure - 0.1)
    // 트릭룸이면 확실히 느린 상대가 먼저
    expect(got(slot('avalugg', { moves: moves('wideguard') }), 'sneasler', room)).toBe(0)
    expect(got(slot('gallade', { ability: 'innerfocus', moves: moves('wideguard') }))).toBe(0)
    expect(got(slot('aegislash', { moves: moves('wideguard') }))).toBe(0) // 고스트
    const psychic = (b: B) => {
      Object.assign(b.state.value!.terrain, { key: 'psychic', cur: 0, total: 5 })
    }
    expect(got(user, 'sneasler', psychic)).toBe(0)
  })

  it('더블: 가드를 끊는 속이기는 혼자서는 순위가 낮아도 조합 후보에 넣음', () => {
    const r = double(
      [
        slot('sneasler', { moves: moves('closecombat', 'gunkshot', 'acrobatics', 'fakeout') }),
        slot('garchomp', { moves: moves('rockslide') }),
        slot('incineroar', { moves: moves('flareblitz') }),
        slot('gyarados', { moves: moves('waterfall') }),
      ],
      [
        slot('avalugg', { moves: moves('wideguard') }),
        slot('charizard', { moves: moves('protect', 'heatwave') }),
      ],
    )
    const fake = r.slots[0]!.plans.findIndex((p) => isMove(p.option, 'fakeout') && p.target === 0)
    expect(fake).toBeGreaterThanOrEqual(8)
    expect(r.combos[0]!.picks[0]!.plan).toBe(fake)
    expect(r.combos[0]!.unguard).toBeGreaterThan(0.3)
  })

  it('더블: 다른 상대의 패스트가드가 먼저면 속이기가 막혀 와이드가드를 못 끊음', () => {
    const got = (spe: number) =>
      fakeCombo(
        double(
          [
            slot('sneasler', { moves: moves('fakeout') }),
            slot('garchomp', { moves: moves('rockslide') }),
          ],
          [
            slot('avalugg', { moves: moves('wideguard') }),
            slot('gallade', { moves: moves('quickguard') }),
          ],
          (b) => {
            b.state.value!.sides.opp.mons[1]!.boosts.spe = spe
          },
        ),
        0,
        'rockslide',
      )!.unguard
    expect(got(-6)).toBeGreaterThan(0.2)
    expect(got(6)).toBeCloseTo(0, 9)
  })

  it('더블: 패스트가드도 끊음 (아군의 선공기가 통함)', () => {
    const r = breaker(
      slot('gallade', { moves: moves('quickguard') }),
      'sneasler',
      undefined,
      slot('dragonite', { moves: moves('extremespeed') }),
    )
    for (const c of r.combos) {
      const [a, z] = c.picks.map((p) => r.slots.find((x) => x.slot === p.slot)!.plans[p.plan]!)
      expect(isMove(z!.option, 'extremespeed')).toBe(true)
      if (a!.target === 0) expect(c.unguard).toBeGreaterThan(0.05)
      else expect(c.unguard).toBe(0)
    }
    expect(fakeCombo(r, 0, 'extremespeed')).toBeTruthy()
  })

  it('속이기가 통하지 않는 상대(고스트·사이코필드·테일아머·대타)는 풀이 죽지 않음', () => {
    const taken = (foe: TeamSlot, prep?: (b: B) => void) => {
      resetNuxtState()
      useRecWeights().depth.value = 1
      const b = setup([slot('sneasler', { moves: moves('fakeout') })], [foe])
      prep?.(b)
      return at(b, 'fakeout', foe.moves[0]!).myLoss
    }
    const chomp = slot('garchomp', { moves: moves('dragonclaw') })
    expect(taken(chomp)).toBe(0)
    expect(taken(slot('gholdengo', { moves: moves('makeitrain') }))).toBeGreaterThan(0)
    expect(
      taken(slot('farigiraf', { ability: 'armortail', moves: moves('psychic') })),
    ).toBeGreaterThan(0)
    expect(
      taken(chomp, (b) => {
        Object.assign(b.state.value!.terrain, { key: 'psychic', cur: 0, total: 5 })
      }),
    ).toBeGreaterThan(0)
    expect(
      taken(chomp, (b) => {
        b.state.value!.sides.opp.mons[0]!.volatiles.substitute = 1
      }),
    ).toBeGreaterThan(0)
  })

  it('더블: 아군의 지진은 와이드가드가 막아 줌', () => {
    const run = (guard: string) => {
      const r = double(
        [
          slot('incineroar', { moves: moves(guard) }),
          slot('garchomp', { moves: moves('earthquake') }),
        ],
        [
          slot('clefable', { moves: moves('moonblast') }),
          slot('kingambit', { moves: moves('ironhead') }),
        ],
      )
      const c = comboOf(r, guard, 'earthquake')!
      const [a, z] = c.picks.map((x) => r.slots.find((y) => y.slot === x.slot)!.plans[x.plan]!)
      expect(z!.allyLoss).toBeGreaterThan(0)
      return (c.expected - a!.expected + a!.allySave - z!.expected - c.focus - c.save) / z!.allyLoss
    }
    expect(run('wideguard')).toBeCloseTo(1, 6)
    expect(run('protect')).toBeCloseTo(1, 6)
    expect(run('quickguard')).toBeCloseTo(0, 6)
  })
})

describe('useRecommend: 하양허브', () => {
  it('자기 랭크가 떨어지는 기술의 턴 뒤 전망이 하양허브면 덜 나빠짐', () => {
    const score = (item: string) => {
      resetNuxtState()
      const b = setup(
        [slot('garchomp', { item, moves: moves('dracometeor', 'earthquake') })],
        [slot('dragonite', { moves: moves('extremespeed') })],
      )
      const r = open(b)
      const x = r.ranked.find((y) => isMove(r.options[y.index]!, 'dracometeor'))!
      return x.summary.duel
    }
    expect(score('whiteherb')).toBeGreaterThan(score('leftovers'))
  })
})
