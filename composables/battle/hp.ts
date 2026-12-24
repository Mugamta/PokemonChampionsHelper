// composables/battle/hp.ts
// 포켓몬 하나의 상태 변화: 랭크(특성·하양허브 반응 포함), HP 회복·감소(회복 열매), 턴 끝 회복·데미지, 흡수, 상태이상·졸음, PP.

import { isGrounded } from '~/utils/damage'
import type { HpStep } from '~/utils/hpDisplay'
import { clampBoost } from '~/utils/stats'
import type { RankKey, Status } from '~/utils/types'
import {
  BLOCK_FOE_DROPS,
  BLOCK_STAT_DROP,
  MENTAL_VOLATILES,
  type BattleSide,
} from '~/utils/battleState'
import type { BattleCore, Holder } from '~/composables/battle/core'
import type { BattleQueries } from '~/composables/battle/queries'

// ── 턴 끝 처리 순서 ─────────────
// Showdown 의 onResidualOrder. 앞 단계부터 필드의 포켓몬 모두에게 처리한 뒤 다음 단계로 (독 데미지보다 먹다남은음식이 먼저)
export const RESIDUAL_ORDER = {
  weather: 1, // 날씨 데미지·회복
  wish: 4, // 희망사항
  grassy: 5.2, // 그래스필드 회복
  hydration: 5.3, // 촉촉바디
  item: 5.4, // 먹다남은음식·검은진흙
  aquaring: 6,
  ingrain: 7,
  leechseed: 8,
  poison: 9, // 독·맹독 데미지, 포이즌힐
  burn: 10,
  nightmare: 11,
  curse: 12,
  trap: 13, // 조이기류·소금절이
  octolock: 14, // 문어굳히기 (방어·특방 −1)
} as const

export function createHp(b: BattleCore & BattleQueries) {
  const {
    gd,
    state,
    mon,
    resolveAt,
    maxHp,
    isFainted,
    realHp,
    heldItem,
    statusBlocked,
    weatherNow,
    combatantOf,
    fieldFor,
    maxPp,
    ppUsedOf,
  } = b

  // 배틀 중 자동으로 생기는 랭크 변화 (수동 조절 changeBoost 와 구분)
  //   심술꾸러기: 반대로 / source(상대가 내린 경우): 클리어바디류·괴력집게·부풀린가슴 무효, 미러아머 반사,
  //   실제로 내려가면 오기(공격 +2)·승기(특공 +2), 하양허브는 내려간 능력치를 되돌리고 소모
  //   batch: 기술 하나의 여러 능력치 변화를 한꺼번에 처리할 때 (하양허브는 끝난 뒤 whiteHerb 로 한 번만)
  function statChange(
    side: BattleSide,
    idx: number,
    key: RankKey,
    delta: number,
    source?: Holder,
    batch = false,
  ) {
    const r = resolveAt(side, idx)
    const m = mon(side, idx)
    const ab = r?.ability || ''
    if (ab === 'contrary') delta = -delta
    if (delta < 0 && source) {
      if (BLOCK_FOE_DROPS.has(ab) || BLOCK_STAT_DROP[ab] === key) return
      if (ab === 'mirrorarmor') return statChange(source[0], source[1], key, delta)
    }
    const before = m.boosts[key] ?? 0
    m.boosts[key] = clampBoost(before + delta)
    if (m.boosts[key]! >= before) return
    m.turnLowered = true
    // 오기·승기는 상대가 떨어뜨렸을 때만 (아군의 땅고르기 등은 아님)
    const byFoe = !!source && source[0] !== side
    if (byFoe && ab === 'defiant') statChange(side, idx, 'atk', 2)
    if (byFoe && ab === 'competitive') statChange(side, idx, 'spa', 2)
    if (!batch) whiteHerb(side, idx)
  }
  function whiteHerb(side: BattleSide, idx: number) {
    const m = mon(side, idx)
    if (m.itemGone || resolveAt(side, idx)?.slot.item !== 'whiteherb') return
    const lowered = (Object.keys(m.boosts) as RankKey[]).filter((k) => (m.boosts[k] ?? 0) < 0)
    if (!lowered.length) return
    for (const k of lowered) m.boosts[k] = 0
    m.itemGone = true
  }

  // ── 턴 끝 회복·데미지 ─────────────
  // 상태이상 데미지(독·화상)는 따로. frac: 최대 HP 대비 (+ 회복 / − 데미지).
  //   날씨 특성: 젖은접시(비 +1/16) 아이스바디(설경 +1/16) 건조피부(비 +1/8, 쾌청 −1/8) / 포이즌힐(독 +1/8)
  //   그래스필드(땅에 있음 +1/16) / 도구: 먹다남은음식 +1/16, 검은진흙(독 타입 +1/16, 아니면 −1/8)
  //     — 상대는 도구가 확인됐을 때만 (itemKnown), 도구를 잃었거나 매직룸·서투름이면 없음
  //   아쿠아링·뿌리박기 +1/16 (큰뿌리 1.3배) / 조이기류 −1/8 (조임밴드 −1/6) / 씨뿌리기 −1/8 (심은 상대가 그만큼 회복, 해감액이면 그쪽이 데미지)
  //   저주 −1/4 / 악몽(잠듦) −1/4 / 소금절이 −1/16 (물·강철 −1/8)
  //   모래바람 −1/16 (바위·땅·강철, 모래 특성·방진, 방진고글 제외) / 날씨부정·에어록이 필드에 있으면 날씨 효과 없음
  //   회복봉인이면 회복 없음, 매직가드면 데미지 없음
  // order: 턴 끝에 처리되는 순서 (RESIDUAL_ORDER). 이 순서대로 돌려주고, 턴 적용도 단계마다 양쪽을 함께 처리한다
  type Residual = { key: string; frac: number; order: number }
  // 턴 끝 처리에 쓰는 날씨: 이번 턴 끝에 끝나는 날씨는 효과 없이 가라앉는다 (모래바람이 그친 턴은 데미지 없음)
  const residualWeather = () => {
    const w = state.value!.weather
    return !w.permanent && w.cur + 1 >= w.total ? '' : weatherNow()
  }
  function residualPlan(side: BattleSide, idx: number): Residual[] {
    const s = state.value!
    const m = mon(side, idx)
    const r = resolveAt(side, idx)
    if (!r || m.hp <= 0) return []
    const out: Residual[] = []
    const O = RESIDUAL_ORDER
    const ab = r.ability
    const w = residualWeather()
    const rain = w === 'rain' || w === 'heavyrain'
    const sun = w === 'sun' || w === 'harshsun'
    const add = (order: number, key: string, frac: number) => out.push({ key, frac, order })
    if (ab === 'raindish' && rain) add(O.weather, 'raindish', 1 / 16)
    if (ab === 'icebody' && w === 'snow') add(O.weather, 'icebody', 1 / 16)
    if (ab === 'dryskin' && rain) add(O.weather, 'dryskin', 1 / 8)
    if (ab === 'dryskin' && sun) add(O.weather, 'dryskin', -1 / 8)
    // 모래바람: 바위·땅·강철 타입과 모래숨기·모래헤치기·모래의힘·방진·매직가드, 방진고글이면 없음
    if (
      w === 'sand' &&
      !r.species.types.some((t) => t === 'rock' || t === 'ground' || t === 'steel') &&
      !['sandveil', 'sandrush', 'sandforce', 'overcoat'].includes(ab) &&
      !(r.slot.item === 'safetygoggles' && !m.itemGone)
    )
      add(O.weather, 'sand', -1 / 16)
    const c = combatantOf(side, idx)
    if (s.terrain.key === 'grassy' && c && isGrounded(c, fieldFor(side, idx)))
      add(O.grassy, 'grassy', 1 / 16)
    const item = r.slot.item
    const itemOn =
      !m.itemGone && !s.rooms.magicroom && ab !== 'klutz' && (side === 'mine' || !!m.itemKnown)
    if (itemOn && item === 'leftovers') add(O.item, 'leftovers', 1 / 16)
    if (itemOn && item === 'blacksludge')
      add(O.item, 'blacksludge', r.species.types.includes('poison') ? 1 / 16 : -1 / 8)
    // 아쿠아링·뿌리박기는 큰뿌리면 1.3배
    const root = itemOn && item === 'bigroot' ? 5324 / 4096 : 1
    if (m.volatiles.aquaring) add(O.aquaring, 'aquaring', root / 16)
    if (m.volatiles.ingrain) add(O.ingrain, 'ingrain', root / 16)
    if (m.volatiles.leechseed) add(O.leechseed, 'leechseed', -1 / 8)
    if (ab === 'poisonheal' && (m.status === 'psn' || m.status === 'tox'))
      add(O.poison, 'poisonheal', 1 / 8)
    // 저주(고스트) 1/4, 악몽(잠듦) 1/4, 소금절이 1/16 (물·강철 1/8) — 챔피언스 수치
    if (m.volatiles.nightmare && m.status === 'slp') add(O.nightmare, 'nightmare', -1 / 4)
    if (m.volatiles.curse) add(O.curse, 'curse', -1 / 4)
    // 조이기류(김밥말이·회오리불꽃 등) 1/8, 건 쪽이 조임밴드면 1/6
    if (m.volatiles.partiallytrapped) add(O.trap, 'partiallytrapped', m.tightBand ? -1 / 6 : -1 / 8)
    if (m.volatiles.saltcure) {
      const weak = r.species.types.some((t) => t === 'water' || t === 'steel')
      add(O.trap, 'saltcure', weak ? -1 / 8 : -1 / 16)
    }
    return out.filter(
      (x) => (x.frac > 0 ? !m.volatiles.healblock : ab !== 'magicguard') && x.frac !== 0,
    )
  }
  // HP 를 최대 HP 의 frac 만큼 바꾸고 바뀐 실제 HP 를 돌려줌 (mine: 실수치, opp: %)
  function changeHpFrac(side: BattleSide, idx: number, frac: number): number {
    const m = mon(side, idx)
    const max = maxHp(side, idx)
    if (!max) return 0
    const amount = Math.max(1, Math.floor(max * Math.abs(frac)))
    const before = m.hp
    if (side === 'mine') m.hp = Math.max(0, Math.min(max, m.hp + Math.sign(frac) * amount))
    else m.hp = Math.max(0, Math.min(100, m.hp + (Math.sign(frac) * amount * 100) / max))
    const diff = Math.abs(m.hp - before)
    return side === 'mine' ? diff : (diff / 100) * max
  }
  // 실제 HP(hp) 만큼 회복 (씨뿌리기 흡수)
  function healHp(side: BattleSide, idx: number, hp: number) {
    const m = mon(side, idx)
    const max = maxHp(side, idx)
    if (!max || m.hp <= 0 || hp <= 0) return
    if (side === 'mine') m.hp = Math.min(max, m.hp + Math.round(hp))
    else m.hp = Math.min(100, m.hp + (hp / max) * 100)
  }
  // 실제 HP(hp) 만큼 잃음 (반동·접촉 데미지·HP 소모 등). 상대는 추정 최대 HP 기준 %. 절반 이하가 되면 회복 열매
  function loseHp(side: BattleSide, idx: number, hp: number) {
    const m = mon(side, idx)
    const max = maxHp(side, idx)
    if (!max || m.hp <= 0 || hp <= 0) return
    if (side === 'mine') m.hp = Math.max(0, m.hp - Math.round(hp))
    else m.hp = Math.max(0, m.hp - (hp / max) * 100)
    checkBerry(side, idx)
  }
  // 회복 열매: HP 가 절반 이하가 되면 자뭉열매 최대 HP 1/4, 오랭열매 10 (숙성 2배, 볼주머니 +1/3).
  // 상대 필드에 긴장감이 있거나 회복봉인이면 먹지 않음
  const UNNERVE = new Set(['unnerve', 'asoneglastrier', 'asonespectrier'])
  // 상대 필드의 긴장감 때문에 열매를 못 먹는가
  const unnerved = (side: BattleSide) => {
    const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
    return state.value!.sides[foe].active.some(
      (i) => i != null && !isFainted(foe, i) && UNNERVE.has(resolveAt(foe, i)?.ability || ''),
    )
  }
  function checkBerry(side: BattleSide, idx: number) {
    const m = mon(side, idx)
    const r = resolveAt(side, idx)
    const max = maxHp(side, idx)
    if (!r || m.hp <= 0 || !max || m.volatiles.healblock) return
    const item = heldItem(side, idx)
    if (item !== 'sitrusberry' && item !== 'oranberry') return
    if (side === 'mine' ? m.hp * 2 > max : m.hp > 50) return
    if (unnerved(side)) return
    m.itemGone = true
    eatBerry(side, idx, item)
  }
  // 열매를 먹은 효과 (자기 것 / 벌레먹기·쪼아대기로 뺏은 것 / 내던지기로 맞은 것): 회복·상태 회복, 볼주머니
  function eatBerry(side: BattleSide, idx: number, item: string) {
    const m = mon(side, idx)
    const max = maxHp(side, idx)
    if (!item.endsWith('berry') || m.hp <= 0 || !max) return
    const ab = resolveAt(side, idx)?.ability
    const cures = CURE_BERRY[item] ?? []
    if (m.status && cures.includes(m.status))
      Object.assign(m, { status: '', toxicTurn: 0, restSleep: false })
    if (cures.includes('confusion')) delete m.volatiles.confusion
    if (m.volatiles.healblock) return
    const amt = item === 'sitrusberry' ? Math.floor(max / 4) : item === 'oranberry' ? 10 : 0
    healHp(side, idx, ab === 'ripen' ? amt * 2 : amt)
    if (ab === 'cheekpouch') healHp(side, idx, Math.floor(max / 3))
  }
  // 상태 회복 열매: 걸리자마자 먹고 나음 (리샘열매는 상태이상·혼란 모두). 긴장감이면 못 먹음, 상대는 확정한 도구만
  const CURE_BERRY: Record<string, readonly string[]> = {
    lumberry: ['psn', 'tox', 'brn', 'par', 'slp', 'frz', 'confusion'],
    pechaberry: ['psn', 'tox'],
    rawstberry: ['brn'],
    cheriberry: ['par'],
    chestoberry: ['slp'],
    aspearberry: ['frz'],
    persimberry: ['confusion'],
  }
  function cureBerry(side: BattleSide, idx: number) {
    const m = mon(side, idx)
    const item = heldItem(side, idx)
    const cures = CURE_BERRY[item]
    if (!cures || m.hp <= 0) return
    const status = !!m.status && cures.includes(m.status)
    const confused = !!m.volatiles.confusion && cures.includes('confusion')
    if ((!status && !confused) || unnerved(side)) return
    m.itemGone = true
    eatBerry(side, idx, item)
  }
  // 빼앗아 회복 (흡수기·힘흡수): 큰뿌리 1.3배, 회복봉인이면 없음, 대상이 해감액이면 그만큼 데미지(매직가드면 없음)
  function absorbHeal(
    side: BattleSide,
    userIdx: number,
    foe: BattleSide,
    tIdx: number,
    hp: number,
  ) {
    const u = mon(side, userIdx)
    if (hp <= 0 || u.hp <= 0) return
    const ur = resolveAt(side, userIdx)
    if (resolveAt(foe, tIdx)?.ability === 'liquidooze') {
      if (ur?.ability !== 'magicguard') loseHp(side, userIdx, hp)
      return
    }
    if (u.volatiles.healblock) return
    const amt = heldItem(side, userIdx) === 'bigroot' ? Math.floor((hp * 5324 + 2047) / 4096) : hp
    healHp(side, userIdx, amt)
  }
  // 턴 끝 처리 중 한 단계(order)만. log: 이 포켓몬 HP 를 바꾼 비율 (턴 끝 HP 관측용)
  function applyResidual(side: BattleSide, idx: number, order: number, log?: HpStep[]) {
    const s = state.value!
    for (const x of residualPlan(side, idx)) {
      if (x.order !== order) continue
      if (mon(side, idx).hp <= 0) break
      log?.push({ frac: x.frac })
      const lost = changeHpFrac(side, idx, x.frac)
      if (x.key !== 'leechseed') continue
      // 씨뿌리기: 심은 쪽 칸의 포켓몬이 뺏은 만큼 회복 (큰뿌리 1.3배, 해감액이면 데미지)
      const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
      const act = s.sides[foe].active
      const to = act[mon(side, idx).seedFrom ?? 0] ?? act.find((i) => i != null)
      if (to == null || isFainted(foe, to)) continue
      absorbHeal(foe, to, side, idx, Math.round(lost))
    }
  }
  // 촉촉바디: 비가 오면 턴 끝에 상태이상이 나음
  function hydrate(side: BattleSide, idx: number) {
    const m = mon(side, idx)
    const w = residualWeather()
    if (resolveAt(side, idx)?.ability !== 'hydration' || (w !== 'rain' && w !== 'heavyrain')) return
    if (m.status) Object.assign(m, { status: '', toxicTurn: 0, restSleep: false })
  }

  // 흡수기 (기가드레인·드레인펀치·드레인키스 등): 대상이 실제로 잃은 HP(쓰러뜨리면 남은 HP까지, 대타면 대타가 받은 만큼)의
  // ratio 만큼 회복 (반올림, 최소 1). 큰뿌리 1.3배, 회복봉인이면 없음, 대상이 해감액이면 그만큼 데미지(매직가드면 없음).
  // lost: 대상 단위 (상대 = %, 내 쪽 = 실수치). 상대 HP 실수치는 추정 최대 HP 기준
  function drainHeal(
    moveId: string,
    side: BattleSide,
    userIdx: number,
    foe: BattleSide,
    tIdx: number,
    lost: number,
  ) {
    const eff = gd.move(moveId)?.effects.find((e) => e.type === 'drain')
    const ratio = eff?.type === 'drain' ? eff.ratio : 0
    if (!ratio || lost <= 0) return
    const dealt = realHp(foe, tIdx, lost)
    if (dealt > 0) absorbHeal(side, userIdx, foe, tIdx, Math.max(1, Math.round(dealt * ratio)))
  }

  // 상태이상을 검. own: 자기 도구·졸음 (신비의부적 무시), by: 건 쪽 (자기 것·독압정이면 없음)
  // 싱크로: 상대가 건 독·맹독·마비·화상을 건 쪽에게도 (걸릴 수 있으면)
  function inflictStatus(
    side: BattleSide,
    idx: number,
    st: Exclude<Status, ''>,
    own = false,
    by?: Holder,
  ) {
    if (statusBlocked(side, idx, st, own, by)) return
    const m = mon(side, idx)
    m.status = st
    m.toxicTurn = 0
    m.restSleep = false
    if (by && st !== 'slp' && st !== 'frz' && resolveAt(side, idx)?.ability === 'synchronize')
      inflictStatus(by[0], by[1], st, false, [side, idx])
    cureBerry(side, idx)
  }
  // 멘탈허브: 헤롱헤롱·도발·앙코르·트집·사슬묶기·회복봉인에 걸리자마자 모두 고치고 소모
  function mentalHerb(side: BattleSide, idx: number) {
    const m = mon(side, idx)
    if (heldItem(side, idx) !== 'mentalherb' || !MENTAL_VOLATILES.some((k) => m.volatiles[k]))
      return
    for (const k of MENTAL_VOLATILES) delete m.volatiles[k]
    m.itemGone = true
  }
  // n 만큼 PP 를 씀 (0 아래로는 안 내려감). 과사열매: PP 가 0 이 되면 10 회복하고 소모
  function spendPp(side: BattleSide, idx: number, moveId: string, n: number) {
    const m = mon(side, idx)
    const max = maxPp(side, idx, moveId)
    const used = { ...ppUsedOf(side, idx) }
    used[moveId] = Math.min(max || Infinity, (used[moveId] ?? 0) + n)
    if (max && used[moveId]! >= max && heldItem(side, idx) === 'leppaberry') {
      used[moveId] = max - Math.min(max, 10)
      m.itemGone = true
    }
    if (m.transform) m.tfPpUsed = used
    else m.ppUsed = used
  }
  // 하품: 졸음 상태로 (이미 졸음이거나 잠들 수 없으면 실패). 다음 턴 끝에 잠듦
  function inflictYawn(side: BattleSide, idx: number) {
    const m = mon(side, idx)
    if (m.volatiles.yawn || statusBlocked(side, idx, 'slp')) return
    m.volatiles.yawn = 1
  }

  return {
    statChange,
    whiteHerb,
    residualPlan,
    changeHpFrac,
    healHp,
    loseHp,
    checkBerry,
    cureBerry,
    eatBerry,
    absorbHeal,
    applyResidual,
    hydrate,
    drainHeal,
    inflictStatus,
    mentalHerb,
    spendPp,
    inflictYawn,
  }
}

export type BattleHp = ReturnType<typeof createHp>
