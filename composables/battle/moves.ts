// composables/battle/moves.ts
// 기술을 쓴 결과: 기술 효과 자동 반영(랭크·상태이상·날씨·필드·벽·설치기·매직미러·대타), 기술의 HP 효과(회복기·HP 소모·자기 기절),
// 맞은 직후(도구 소모·맞았을 때 특성), 공격한 쪽 HP 변화(반동·생명의구슬·접촉 데미지), 흡수 특성, 배분 추정 관측 기록.

import { critChance } from '~/utils/accuracy'
import {
  effectiveMoveType,
  hasSecondary,
  hitInfo,
  hitsAllFoes,
  isSpreadMove,
  makesContact,
  RESIST_BERRIES,
  type DamageOptions,
} from '~/utils/damage'
import { holdsOnAtFull } from '~/utils/ko'
import { targetsFoe, TYPE_ABSORB } from '~/utils/moveBlock'
import { applyBoost, highestStat } from '~/utils/stats'
import { mergeScarf } from '~/utils/speedInference'
import { drainLostRange } from '~/utils/statInference'
import type { MoveEffect, RankKey, TypeId } from '~/utils/types'
import {
  BASE_TURNS,
  CALLER_MOVES,
  DEFOG_SCREENS,
  EXTENDED_TURNS,
  HAZARD_MAX,
  HELD_VOLATILES,
  SCREEN_TURNS,
  SCREENS,
  SPIN_MOVES,
  THAW_MOVES,
  zeroBoosts,
  type ActionState,
  type BattleSide,
  type StatObservation,
} from '~/utils/battleState'
import type { BattleCore, Holder } from '~/composables/battle/core'
import type { BattleOrder, Guard } from '~/composables/battle/order'
import type { BattleQueries } from '~/composables/battle/queries'
import type { BattleField } from '~/composables/battle/field'
import type { BattleHp } from '~/composables/battle/hp'

export function createMoves(b: BattleCore & BattleOrder & BattleQueries & BattleField & BattleHp) {
  const {
    gd,
    calc,
    state,
    mon,
    resolveAt,
    maxHp,
    isFainted,
    realHp,
    heldItem,
    guessedItem,
    quarterHp,
    behindSub,
    statusBlocked,
    volatileBlocked,
    moveBlockedBy,
    bouncesBack,
    guarded,
    combatantOf,
    fieldFor,
    allyOf,
    attackOpts,
    attractable,
    replaceOptions,
    drainAfterOf,
    setWeather,
    setTerrain,
    clearTerrain,
    useRoom,
    statChange,
    whiteHerb,
    loseHp,
    healHp,
    checkBerry,
    cureBerry,
    eatBerry,
    oppItemOf,
    spreadActive,
    speedRangesOf,
    absorbHeal,
    inflictStatus,
    mentalHerb,
    inflictYawn,
  } = b

  // 기술 자체의 HP 효과 (회복기·HP 소모·자기 기절·아픔나누기·힘흡수·희망사항 등). hitTargets: 맞은 상대 칸,
  // hit: 기술이 나갔는지 (빗나감·실패면 false), blocked: 대타에 막힌 상대
  const WEATHER_HEAL = new Set(['synthesis', 'morningsun', 'moonlight'])
  function hpMoveEffects(
    moveId: string,
    side: BattleSide,
    userIdx: number,
    hitTargets: number[],
    hit: boolean,
    blocked: (tIdx: number) => boolean,
  ) {
    const s = state.value!
    const move = gd.move(moveId)
    const r = resolveAt(side, userIdx)
    if (!move || !r) return
    const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
    const um = mon(side, userIdx)
    const max = maxHp(side, userIdx)
    const cur = realHp(side, userIdx, um.hp)
    const slot = s.sides[side].active.indexOf(userIdx)
    const faint = () => (um.hp = 0)
    // 쓰기만 하면 (빗나가도): 철제광선 최대 HP 1/2(반올림, 매직가드 제외), 대폭발·자폭은 쓰러짐
    if (moveId === 'steelbeam' && r.ability !== 'magicguard')
      loseHp(side, userIdx, Math.round(max / 2))
    // 습기가 필드에 있으면 대폭발·자폭은 실패 (틀깨기면 무시)
    const damp = (['mine', 'opp'] as const).some((sd) =>
      s.sides[sd].active.some(
        (i) => i != null && !isFainted(sd, i) && resolveAt(sd, i)?.ability === 'damp',
      ),
    )
    if (
      (moveId === 'explosion' || moveId === 'selfdestruct') &&
      (!damp || r.ability === 'moldbreaker')
    )
      faint()
    if (!hit) return
    // 회복기: HP회복·날개쉬기 등 1/2, 생명의물방울 1/4 (아군도), 광합성·아침햇살·달의불빛은 날씨에 따라,
    // 꿀꺽은 비축 수에 따라 (1 → 1/4, 2 → 1/2, 3 → 전부). 회복봉인이면 없음
    const healEff = move.effects.find((e) => e.type === 'heal')
    let ratio = healEff?.type === 'heal' ? healEff.ratio : 0
    if (WEATHER_HEAL.has(moveId)) {
      const w = fieldFor(side, userIdx).weather ?? ''
      ratio = w === 'sun' || w === 'harshsun' ? 2 / 3 : w ? 1 / 4 : 1 / 2
    }
    if (moveId === 'swallow') ratio = [0, 1 / 4, 1 / 2, 1][um.volatiles.stockpile || 0] ?? 0
    if (ratio) {
      const ally = moveId === 'lifedew' ? allyOf(side, slot) : null
      for (const i of [userIdx, ally]) {
        if (i == null || isFainted(side, i) || mon(side, i).volatiles.healblock) continue
        healHp(side, i, Math.round(maxHp(side, i) * ratio))
      }
    }
    // 치유파동: 대상 1/2 (메가런처 3/4)
    if (moveId === 'healpulse')
      for (const tIdx of hitTargets)
        if (!mon(foe, tIdx).volatiles.healblock)
          healHp(
            foe,
            tIdx,
            Math.round(maxHp(foe, tIdx) * (r.ability === 'megalauncher' ? 0.75 : 0.5)),
          )
    // HP 소모: 배수의진 1/2 → 공격 최대 (HP 가 1/2 이하이거나 이미 최대면 실패), 스케일노이즈 1/3 (1/3 이하면 실패),
    // 저주(고스트 타입) 1/2 → 대상 저주. 고스트가 아니면 공격·방어 +1, 스피드 −1
    if (moveId === 'bellydrum') {
      const cost = Math.floor(max / 2)
      if (cur > cost && um.boosts.atk < 6) {
        loseHp(side, userIdx, cost)
        statChange(side, userIdx, 'atk', 12)
      }
    }
    if (moveId === 'clangoroussoul' && cur > Math.floor(max / 3))
      loseHp(side, userIdx, Math.floor(max / 3))
    if (moveId === 'curse') {
      if (r.species.types.includes('ghost')) {
        const tIdx = hitTargets[0]
        if (tIdx != null && !mon(foe, tIdx).volatiles.curse) {
          loseHp(side, userIdx, Math.floor(max / 2))
          mon(foe, tIdx).volatiles.curse = 1
        }
      } else {
        statChange(side, userIdx, 'atk', 1, undefined, true)
        statChange(side, userIdx, 'def', 1, undefined, true)
        statChange(side, userIdx, 'spe', -1)
      }
    }
    // 아픔나누기: 둘의 HP 합의 절반으로 (대타면 실패). 상대 HP 는 추정 최대 HP 기준
    if (moveId === 'painsplit')
      for (const tIdx of hitTargets) {
        if (blocked(tIdx)) continue
        const t = mon(foe, tIdx)
        const avg = Math.floor((cur + realHp(foe, tIdx, t.hp)) / 2)
        const set = (sd: BattleSide, i: number) => {
          const mx = maxHp(sd, i)
          mon(sd, i).hp = sd === 'mine' ? Math.min(mx, avg) : Math.min(100, (avg / (mx || 1)) * 100)
        }
        set(side, userIdx)
        set(foe, tIdx)
        checkBerry(side, userIdx)
        checkBerry(foe, tIdx)
      }
    // 힘흡수: 대상의 공격 실능치(랭크 반영)만큼 회복하고 대상 공격 −1 (이미 −6 이거나 대타면 실패)
    if (moveId === 'strengthsap')
      for (const tIdx of hitTargets) {
        const t = mon(foe, tIdx)
        if (blocked(tIdx) || (t.boosts.atk ?? 0) <= -6) continue
        const atk = applyBoost(resolveAt(foe, tIdx)?.stats.atk ?? 0, t.boosts.atk ?? 0)
        statChange(foe, tIdx, 'atk', -1, [side, userIdx])
        absorbHeal(side, userIdx, foe, tIdx, atk)
      }
    // 희망사항: 다음 턴 끝에 이 칸의 포켓몬이 쓴 포켓몬 최대 HP 1/2 회복 (이미 걸려 있으면 실패)
    if (moveId === 'wish' && slot >= 0) {
      const w = (s.sides[side].wishes ??= {})
      if (!w[slot]) w[slot] = { turn: s.turn, hp: Math.floor(max / 2) }
    }
    // 자기 기절: 추억의선물·목숨던지기 (맞혔을 때), 치유소원 (교체할 포켓몬이 있을 때 → 다음에 나오는 포켓몬 전부 회복)
    if ((moveId === 'memento' || moveId === 'finalgambit') && hitTargets.length) faint()
    if (moveId === 'healingwish' && replaceOptions(side).length && slot >= 0) {
      faint()
      const hw = (s.sides[side].healingWish ??= [])
      if (!hw.includes(slot)) hw.push(slot)
    }
  }

  // ── 공격한 쪽 HP 변화 ─────────────
  // 기술을 쓴 뒤 (맞힌 데미지 합 dealt, 실수치): 반동(돌머리·매직가드 제외, 반올림 최소 1) → 생명의구슬(최대 HP 1/10,
  // 매직가드·우격다짐으로 부가효과가 없어진 기술 제외) → 조개껍질방울(1/8 회복, 회복봉인 제외)
  function afterAttack(moveId: string, side: BattleSide, userIdx: number, dealt: number) {
    const move = gd.move(moveId)
    const r = resolveAt(side, userIdx)
    if (!move || !r || dealt <= 0 || isFainted(side, userIdx)) return
    const ab = r.ability
    const recoil = move.effects.find((e) => e.type === 'recoil')
    if (recoil?.type === 'recoil' && ab !== 'rockhead' && ab !== 'magicguard')
      loseHp(side, userIdx, Math.max(1, Math.round(dealt * recoil.ratio)))
    const item = heldItem(side, userIdx)
    const max = maxHp(side, userIdx)
    if (
      item === 'lifeorb' &&
      ab !== 'magicguard' &&
      !(ab === 'sheerforce' && hasSecondary(move)) &&
      !isFainted(side, userIdx)
    )
      loseHp(side, userIdx, Math.max(1, Math.floor(max / 10)))
    if (item === 'shellbell' && !mon(side, userIdx).volatiles.healblock)
      healHp(side, userIdx, Math.max(1, Math.floor(dealt / 8)))
  }
  // 맞은 쪽 때문에 공격한 쪽에 생기는 것: 접촉이면 미끈미끈 스피드 −1·까칠한피부 1/8·울퉁불퉁멧 1/6 (맞은 횟수 hits 만큼),
  // 하바네로분출 화상, 쓰러뜨리면 유폭(접촉) 1/4·내용물분출(맞기 전 HP 만큼). 매직가드면 HP 는 그대로
  function hitPunish(
    moveId: string,
    side: BattleSide,
    userIdx: number,
    foe: BattleSide,
    tIdx: number,
    hpBefore: number,
    hits = 1,
  ) {
    const move = gd.move(moveId)
    const ur = resolveAt(side, userIdx)
    const tr = resolveAt(foe, tIdx)
    if (!move || !ur || !tr || isFainted(side, userIdx)) return
    const contact = makesContact(move, ur.ability)
    if (contact && tr.ability === 'gooey') statChange(side, userIdx, 'spe', -hits, [foe, tIdx])
    if (tr.ability === 'spicyspray') inflictStatus(side, userIdx, 'brn', false, [foe, tIdx])
    if (ur.ability === 'magicguard') return
    const max = maxHp(side, userIdx)
    const fainted = hpBefore > 0 && mon(foe, tIdx).hp <= 0
    let lose = 0
    if (contact) {
      if (tr.ability === 'roughskin' || tr.ability === 'ironbarbs')
        lose += Math.floor(max / 8) * hits
      if (heldItem(foe, tIdx) === 'rockyhelmet') lose += Math.floor(max / 6) * hits
      if (tr.ability === 'aftermath' && fainted) lose += Math.floor(max / 4)
    }
    if (tr.ability === 'innardsout' && fainted) lose += realHp(foe, tIdx, hpBefore)
    loseHp(side, userIdx, lose)
  }
  // 방어에 막힌 접촉 기술 (utils/guard): 킹실드 공격 −1 / 니들가드 최대 HP 1/8 (매직가드 제외) / 토치카 독
  function guardReact(g: Guard | null, side: BattleSide, userIdx: number) {
    if (!g?.reaction || isFainted(side, userIdx)) return
    const by: Holder = [g.side, g.idx]
    if (g.reaction === 'atk') {
      statChange(side, userIdx, 'atk', -1, [g.side, g.idx], true)
      whiteHerb(side, userIdx)
    } else if (g.reaction === 'psn') inflictStatus(side, userIdx, 'psn', false, by)
    else if (resolveAt(side, userIdx)?.ability !== 'magicguard')
      loseHp(side, userIdx, Math.max(1, Math.floor(maxHp(side, userIdx) / 8)))
  }
  // 탁쳐서떨구기: 맞은 쪽 도구를 없앰 (열매를 먹기 전). 메가스톤·끈적끈적이면 그대로, 공격한 쪽이 쓰러졌으면 없음.
  // 상대는 도구를 확정했을 때만 (모르면 필드 패널에서 직접)
  function knockOff(
    moveId: string,
    side: BattleSide,
    userIdx: number,
    foe: BattleSide,
    tIdx: number,
  ) {
    const c = combatantOf(foe, tIdx)
    if (moveId !== 'knockoff' || !c?.item || c.itemLocked || isFainted(side, userIdx)) return
    if (c.ability === 'stickyhold' && resolveAt(side, userIdx)?.ability !== 'moldbreaker') return
    mon(foe, tIdx).itemGone = true
  }
  // ── 도구 빼앗기 ─────────────
  // 도둑질·탐내다·매지션(공격한 쪽이) / 나쁜손버릇(접촉한 상대의 것을 맞은 쪽이). 빼앗는 쪽은 도구가 없어야 하고,
  // 점착(살아 있을 때)·메가스톤은 못 빼앗음.
  //   ok: 자동으로 옮김 / unknown: 상대 도구를 확정해야 옮길 수 있음 / ask: 상대가 빈손인지(또는 그 특성인지) 몰라 체크로 입력받음
  interface Theft {
    via: 'move' | 'magician' | 'pickpocket'
    taker: Holder
    holder: Holder
    state: 'ok' | 'unknown' | 'ask'
  }
  const itemUnknown = ([side, idx]: Holder) =>
    side === 'opp' && !mon(side, idx).itemKnown && !mon(side, idx).itemGone
  // 지금 특성이면 true, 상대가 확정 전이고 그 종이 가질 수 있으면 'maybe'
  const hasAbility = ([side, idx]: Holder, ability: string) => {
    const r = resolveAt(side, idx)
    if (!r) return false
    if (r.ability === ability) return true
    const open = side === 'opp' && !r.isMega && !r.transformedFrom && !mon(side, idx).abilityKnown
    return open && r.base.abilities.includes(ability) ? 'maybe' : false
  }
  // 떼어 낼 수 있는 도구 (없으면 ''). byBreaker: 틀깨기로 공격해서 떼는 경우
  function looseItem([side, idx]: Holder, byBreaker: boolean) {
    const c = combatantOf(side, idx)
    if (!c?.item || c.itemLocked) return ''
    return c.ability === 'stickyhold' && !byBreaker && !isFainted(side, idx) ? '' : c.item
  }
  function theftState(taker: Holder, holder: Holder, sure: boolean, byBreaker: boolean) {
    if (isFainted(...taker) || combatantOf(...taker)?.item) return null
    const hc = combatantOf(...holder)
    if (hc?.item ? !looseItem(holder, byBreaker) : !itemUnknown(holder)) return null
    if (!hc?.item && hc?.ability === 'stickyhold' && !byBreaker) return null
    if (itemUnknown(taker) || !sure) return 'ask'
    return hc?.item ? 'ok' : 'unknown'
  }
  function thefts(moveId: string, side: BattleSide, userIdx: number, tIdx: number): Theft[] {
    const move = gd.move(moveId)
    if (!move || move.category === 'status') return []
    const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
    const user: Holder = [side, userIdx]
    const target: Holder = [foe, tIdx]
    const breaker = resolveAt(side, userIdx)?.ability === 'moldbreaker'
    const out: Theft[] = []
    const add = (via: Theft['via'], taker: Holder, holder: Holder, sure: boolean) => {
      const state = theftState(taker, holder, sure, via !== 'pickpocket' && breaker)
      if (state) out.push({ via, taker, holder, state })
    }
    const magician = moveId !== 'fling' && hasAbility(user, 'magician')
    if (moveId === 'thief' || moveId === 'covet') add('move', user, target, true)
    else if (magician) add('magician', user, target, magician === true)
    const ab = resolveAt(side, userIdx)?.ability ?? ''
    const pick = makesContact(move, ab) && hasAbility(target, 'pickpocket')
    // 우격다짐으로 부가효과를 없앤 기술에는 발동 안 함
    if (pick && !(ab === 'sheerforce' && hasSecondary(move)))
      add('pickpocket', target, user, pick === true)
    return out
  }
  // 화면용: 이 행동(주 대상)에서 도구를 빼앗을 수 있는 경우 (대타·무효·빗나감이면 없음)
  function theftsOf(side: BattleSide, slot: number, tIdx: number | null) {
    const s = state.value!
    const a = s.actions[side][slot]
    const ui = s.sides[side].active[slot]
    if (a?.kind !== 'move' || !a.move || a.missed || ui == null || tIdx == null) return []
    if (a.amount === 0 || a.selfSwitch != null) return []
    const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
    if (behindSub(side, ui, foe, tIdx, a.move) || guarded(side, slot)) return []
    const list = thefts(a.move, side, ui, tIdx)
    if (!list.length) return list
    const atk = combatantOf(side, ui, undefined, true)
    const def = combatantOf(foe, tIdx)
    const c = atk && def ? calc.cell(a.move, atk, def, fieldFor(foe, tIdx)) : null
    return c?.immune ? [] : list
  }
  function steal(
    via: Theft['via'],
    moveId: string,
    side: BattleSide,
    userIdx: number,
    tIdx: number,
    stolen: boolean, // "내 도구를 빼앗김" 체크
  ) {
    const t = thefts(moveId, side, userIdx, tIdx).find((x) => x.via === via)
    if (!t || t.state === 'unknown') return
    // 체크로 확인하는 건 상대가 내 도구를 빼앗은 경우뿐
    if (t.state === 'ask' && !(stolen && t.taker[0] === 'opp')) return
    const item = combatantOf(...t.holder)!.item
    receiveItem(...t.taker, item)
    receiveItem(...t.holder, '')
    checkBerry(...t.taker)
    cureBerry(...t.taker)
    whiteHerb(...t.taker)
  }
  // 벌레먹기·쪼아대기: 맞은 쪽 열매를 먹음 (맞은 쪽이 먹기 전에)
  function eatFoeBerry(
    moveId: string,
    side: BattleSide,
    userIdx: number,
    foe: BattleSide,
    tIdx: number,
  ) {
    if ((moveId !== 'bugbite' && moveId !== 'pluck') || isFainted(side, userIdx)) return
    const item = looseItem([foe, tIdx], resolveAt(side, userIdx)?.ability === 'moldbreaker')
    if (!item.endsWith('berry')) return
    mon(foe, tIdx).itemGone = true
    eatBerry(side, userIdx, item)
  }
  // 내던지기: 쓰면(빗나가도) 자기 도구를 잃음. 던진 도구를 돌려줌 (모르면 '')
  function throwItem(side: BattleSide, userIdx: number) {
    const c = combatantOf(side, userIdx)
    if (!c || c.itemLocked || state.value!.rooms.magicroom || c.ability === 'klutz') return ''
    if (!c.item && !itemUnknown([side, userIdx])) return ''
    mon(side, userIdx).itemGone = true
    return c.item
  }
  // 던진 도구에 맞은 효과: 열매는 먹고, 화염구슬 등은 상태이상 (인분이면 없음)
  const FLING_STATUS: Record<string, 'brn' | 'tox' | 'par' | 'psn'> = {
    flameorb: 'brn',
    toxicorb: 'tox',
    lightball: 'par',
    poisonbarb: 'psn',
  }
  function flungAt(item: string, side: BattleSide, userIdx: number, foe: BattleSide, tIdx: number) {
    if (!item || isFainted(foe, tIdx)) return
    eatBerry(foe, tIdx, item)
    const st = FLING_STATUS[item]
    if (
      st &&
      resolveAt(foe, tIdx)?.ability !== 'shielddust' &&
      resolveAt(side, userIdx)?.ability !== 'sheerforce'
    )
      inflictStatus(foe, tIdx, st, false, [side, userIdx])
  }

  // ── 타입 변경 ─────────────
  const typesOf = (side: BattleSide, idx: number) => resolveAt(side, idx)?.species.types ?? []
  const setTypes = (side: BattleSide, idx: number, types: TypeId[], added: TypeId | null = null) =>
    Object.assign(mon(side, idx), { typeChange: types, addedType: added })
  const TYPE_SET: Record<string, TypeId> = { soak: 'water', magicpowder: 'psychic' }
  const TYPE_ADD: Record<string, TypeId> = { forestscurse: 'grass', trickortreat: 'ghost' }
  const TYPE_BURN: Record<string, TypeId> = { burnup: 'fire', doubleshock: 'electric' }
  // 물붓기·마법가루(그 타입 하나로) / 숲의저주·핼러윈(타입 하나 더함, 먼저 더한 것과 바뀜) /
  // 미러타입(쓴 쪽이 대상과 같은 타입으로) / 불사르기·전광쌍격(맞히면 자기 불꽃·전기 타입을 잃음)
  function typeMoves(
    moveId: string,
    side: BattleSide,
    userIdx: number,
    receivers: Holder[], // 대타·매직미러까지 따진 받는 쪽
    hitTargets: number[],
  ) {
    const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
    for (const [sd, i] of receivers) {
      const now = typesOf(sd, i)
      const to = TYPE_SET[moveId]
      if (to && now.join() !== to) setTypes(sd, i, [to])
      const add = TYPE_ADD[moveId]
      if (add && !now.includes(add)) {
        const before = mon(sd, i).addedType
        setTypes(sd, i, [...now.filter((x) => x !== before), add], add)
      }
    }
    if (moveId === 'reflecttype' && hitTargets.length) {
      const types = typesOf(foe, hitTargets[0]!)
      if (types.length) setTypes(side, userIdx, [...types], mon(foe, hitTargets[0]!).addedType)
    }
    const burn = TYPE_BURN[moveId]
    if (burn && hitTargets.length)
      setTypes(
        side,
        userIdx,
        typesOf(side, userIdx).filter((x) => x !== burn),
        mon(side, userIdx).addedType,
      )
  }

  // ── 연속기 맞은 횟수 ─────────────
  // 이 행동의 기술이 때리는 횟수 범위 (연속기가 아니면 1~1). 드래곤애로는 더블에서 상대가 둘이면 한 번씩 나눠 때려 알 수 없음
  function hitSpan(side: BattleSide, userIdx: number, moveId: string) {
    const move = gd.move(moveId)
    const atk = combatantOf(side, userIdx, undefined, true)
    if (!move || !atk || move.category === 'status') return { min: 1, max: 1 }
    const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
    const spread = isSpreadMove(move) && spreadActive(foe)
    const { min, max } = hitInfo(move, atk, spread, attackOpts(side, userIdx, moveId))
    return moveId === 'dragondarts' && spreadActive(foe) ? { min: 1, max } : { min, max }
  }
  // 맞은 횟수: 타수가 정해진 기술은 그대로, 아니면 입력한 값 (비었으면 null)
  function hitsOf(side: BattleSide, userIdx: number, a: ActionState): number | null {
    const { min, max } = hitSpan(side, userIdx, a.move)
    if (min === max) return max
    return a.hits ? Math.min(max, Math.max(1, Math.round(a.hits))) : null
  }
  // 화면에서 맞은 횟수를 물어볼 기술이면 최대 타수, 아니면 0
  function hitChoices(side: BattleSide, slot: number) {
    const a = state.value!.actions[side][slot]
    const ui = state.value!.sides[side].active[slot]
    if (a?.kind !== 'move' || !a.move || ui == null) return 0
    const { min, max } = hitSpan(side, ui, a.move)
    return min === max ? 0 : max
  }

  // ── 변환자재·리베로 ─────────────
  // 기술을 쓰기 직전 그 기술 타입이 됨 (나올 때마다 한 번, 변화기도. 이미 그 타입 하나뿐이면 발동 안 함). 빗나가도 바뀜
  function changeType(moveId: string, side: BattleSide, userIdx: number) {
    const move = gd.move(moveId)
    const r = resolveAt(side, userIdx)
    const m = mon(side, userIdx)
    if (!move || !r || (r.ability !== 'protean' && r.ability !== 'libero') || r.typeChanged) return
    if (CALLER_MOVES.has(moveId) || moveId === 'struggle' || move.flags.includes('futuremove'))
      return
    const type = effectiveMoveType(move, r.ability, fieldFor(side, userIdx), r.species)
    if (r.species.types.join() === type) return
    setTypes(side, userIdx, [type])
    m.proteanUsed = true
  }

  // ── 트릭·바꿔치기 ─────────────
  // 서로 도구를 바꿈. 대타·끈적끈적·메가스톤·둘 다 도구 없음이면 실패('fail'), 상대 도구를 확정하지 않았으면 'unknown' (바꾸지 않음)
  function swapCheck(moveId: string, side: BattleSide, userIdx: number, tIdx: number) {
    const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
    const uc = combatantOf(side, userIdx)
    const tc = combatantOf(foe, tIdx)
    if (!uc || !tc || behindSub(side, userIdx, foe, tIdx, moveId)) return 'fail'
    if (tc.ability === 'stickyhold' || tc.ability === 'goodasgold') return 'fail'
    if ((uc.item && uc.itemLocked) || (tc.item && tc.itemLocked)) return 'fail'
    const oi = side === 'opp' ? userIdx : tIdx
    const om = mon('opp', oi)
    if (!om.itemKnown && !om.itemGone) return 'unknown'
    return uc.item || tc.item ? 'ok' : 'fail'
  }
  function receiveItem(side: BattleSide, idx: number, item: string) {
    const m = mon(side, idx)
    if (side === 'opp') {
      // 지금까지의 관측은 원래 도구로 계산하고, 스피드는 스카프 여부와 떼어 놓는다
      if (m.speedSp) m.speedSp = mergeScarf(speedRangesOf(idx, false))
      if (m.firstItem === undefined) m.firstItem = m.itemKnown ? oppItemOf(idx) : null
    }
    if (item) Object.assign(m, { item, itemKnown: true, itemGone: false })
    else m.itemGone = true
    m.itemFresh = true
  }
  function swapItems(moveId: string, side: BattleSide, userIdx: number, tIdx: number) {
    if (swapCheck(moveId, side, userIdx, tIdx) !== 'ok') return
    const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
    const mine = combatantOf(side, userIdx)!.item
    const theirs = combatantOf(foe, tIdx)!.item
    receiveItem(side, userIdx, theirs)
    receiveItem(foe, tIdx, mine)
    // 받자마자 쓰는 도구
    for (const [sd, i] of [
      [side, userIdx],
      [foe, tIdx],
    ] as const) {
      checkBerry(sd, i)
      cureBerry(sd, i)
      whiteHerb(sd, i)
    }
  }
  // 흡수 특성 (utils/moveBlock TYPE_ABSORB): 그 타입 기술(변화기도)을 맞으면 무효로 하고
  // 최대 HP 1/4 회복(저수·건조피부·축전·흙먹기) / 능력 +1(피뢰침·마중물·전기엔진·초식) / 불꽃 강화(타오르는불꽃)
  function absorbAbility(
    moveId: string,
    side: BattleSide,
    userIdx: number,
    foe: BattleSide,
    tIdx: number,
  ) {
    const move = gd.move(moveId)
    const absorb = TYPE_ABSORB[resolveAt(foe, tIdx)?.ability ?? '']
    if (!move || !absorb || isFainted(foe, tIdx)) return
    if (move.category === 'status') {
      const breaker = resolveAt(side, userIdx)?.ability === 'moldbreaker'
      if (move.type !== absorb.type || !targetsFoe(move) || breaker) return
    } else {
      const atkC = combatantOf(side, userIdx, undefined, true)
      const defC = combatantOf(foe, tIdx)
      const c = atkC && defC ? calc.cell(moveId, atkC, defC, fieldFor(foe, tIdx)) : null
      if (!c?.immune || c.type !== absorb.type) return
    }
    const t = mon(foe, tIdx)
    if (absorb.heal && !t.volatiles.healblock) healHp(foe, tIdx, Math.floor(maxHp(foe, tIdx) / 4))
    if (absorb.boost) statChange(foe, tIdx, absorb.boost, 1)
    if (absorb.flashFire) t.volatiles.flashfire = 1
  }

  // 설치기를 없애거나 바꾸는 기술: 고속스핀·킬러스핀(자기 쪽) / 안개제거(양쪽 설치기 + 대상 쪽 벽 + 필드, 회피 −1) /
  // 정리정돈(양쪽 설치기 + 모든 대타) / 코트체인지(양쪽 벽·설치기를 맞바꿈)
  function clearHazards(
    moveId: string,
    side: BattleSide,
    userIdx: number,
    hitTargets: number[],
    hit: boolean,
    bounces: (tIdx: number) => boolean,
  ) {
    const s = state.value!
    const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
    if (SPIN_MOVES.has(moveId)) {
      if (!hitTargets.length || resolveAt(side, userIdx)?.ability === 'sheerforce') return
      s.sides[side].hazards = {}
      const v = mon(side, userIdx).volatiles
      delete v.leechseed
      delete v.partiallytrapped
    }
    if (moveId === 'defog' && hitTargets.length) {
      const tIdx = hitTargets[0]!
      // 매직미러면 되돌아가 쓴 쪽이 대상이 됨
      const [tSide, tI, src]: [BattleSide, number, [BattleSide, number]] = bounces(tIdx)
        ? [side, userIdx, [foe, tIdx]]
        : [foe, tIdx, [side, userIdx]]
      if (!mon(tSide, tI).volatiles.substitute) statChange(tSide, tI, 'evasion', -1, src)
      for (const k of DEFOG_SCREENS) delete s.sides[tSide].screens[k]
      for (const sd of Object.values(s.sides)) sd.hazards = {}
      clearTerrain()
    }
    if (moveId === 'tidyup' && hit)
      for (const sd of Object.values(s.sides)) {
        sd.hazards = {}
        for (const i of sd.active) if (i != null) delete sd.mons[i]!.volatiles.substitute
      }
    if (moveId === 'courtchange' && hit) {
      const { mine, opp } = s.sides
      ;[mine.hazards, opp.hazards] = [opp.hazards, mine.hazards]
      ;[mine.screens, opp.screens] = [opp.screens, mine.screens]
    }
  }

  const THAWS_TARGET = (moveId: string) => {
    const mv = gd.move(moveId)
    return !!mv && mv.category !== 'status' && (mv.type === 'fire' || THAW_MOVES.has(moveId))
  }

  // 기술의 효과 자동 반영. targets: 맞은 상대 칸들 (광역기면 여럿), hit: 기술이 맞았는지 (빗나감·실패·데미지 0 이면 false)
  //   allyIdx: 아군에게도 가는 기술(땅고르기·흔들흔들댄스 등)이면 맞은 아군
  //   랭크 변화·상태이상·혼란: 확정 효과와 확률 100% 부가효과만 (나머지 확률 효과는 "이번 턴 확률 효과"로 보여 주고 직접 입력)
  //   공격기의 효과는 맞혔을 때만, 상성상 무효인 상대에게는 없음. 부가효과는 우격다짐이면 없음, 맞는 쪽 인분이면 막음
  //   통하지 않는 변화기(utils/moveBlock)는 효과 없음. 반사 가능한 변화기는 매직미러가 쓴 쪽에게 되돌림 (틀깨기면 되돌리지 않음)
  function applyMoveEffects(
    moveId: string,
    side: BattleSide,
    userIdx: number,
    targetIdx: number | null,
    targets: number[] = targetIdx == null ? [] : [targetIdx],
    hit = true,
    allyIdx: number | null = null,
  ) {
    const move = gd.move(moveId)
    if (!move) return
    const s = state.value!
    const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
    const user = resolveAt(side, userIdx)
    const damaging = move.category !== 'status'
    // 매직미러: 이 상대 칸이 되돌리는지
    const self: [BattleSide, number] = [side, userIdx]
    const bounces = (tIdx: number) => bouncesBack(moveId, self, [foe, tIdx])
    // 되돌아온 변화기를 받는 쪽: 쓴 포켓몬, 광역 변화기면 쓴 쪽 필드 모두 (통하지 않는 포켓몬 제외)
    const returnedTo = (tIdx: number) =>
      (hitsAllFoes(move) ? s.sides[side].active : [userIdx])
        .filter((i) => i != null && !isFainted(side, i))
        .map((i): Holder => [side, i!])
        .filter((h) => !moveBlockedBy(moveId, [foe, tIdx], h))
    const immuneTo = (tSide: BattleSide, tIdx: number) => {
      const atkC = combatantOf(side, userIdx, undefined, true)
      const defC = combatantOf(tSide, tIdx)
      return !!atkC && !!defC && !!calc.cell(moveId, atkC, defC, fieldFor(tSide, tIdx))?.immune
    }
    // 맞은 상대 (무효 제외. 매직미러가 되돌린 변화기는 되돌아온 쪽에게 통하는지)
    const hitTargets = !hit
      ? []
      : targets.filter((tIdx) => {
          if (!damaging)
            return bounces(tIdx)
              ? returnedTo(tIdx).length > 0
              : !moveBlockedBy(moveId, self, [foe, tIdx])
          return !immuneTo(foe, tIdx)
        })
    // 상대 필드에 거는 기술(스텔스록 등)을 되돌리는지
    const sideBounced = s.sides[foe].active.some(
      (i) => i != null && !isFainted(foe, i) && bounces(i),
    )
    // 대타: 상대에게 거는 효과(랭크 하락·상태이상·혼란·씨뿌리기·하품, 공격기 부가효과)를 막음 (매직미러로 되돌린 건 제외)
    const blocked = (tIdx: number) => !bounces(tIdx) && behindSub(side, userIdx, foe, tIdx, moveId)
    // 효과를 받는 [받는 쪽, 건 쪽] — 매직미러면 되돌아온 쪽이 받고 건 쪽은 매직미러 포켓몬
    const landed = hitTargets
      .filter((tIdx) => !blocked(tIdx))
      .flatMap((tIdx): [Holder, Holder][] =>
        bounces(tIdx)
          ? returnedTo(tIdx).map((h) => [h, [foe, tIdx]])
          : [
              [
                [foe, tIdx],
                [side, userIdx],
              ],
            ],
      )
    // 아군: 공격기는 무효·텔레파시가 아니면, 변화기는 통하면
    const allyHit =
      damaging &&
      allyIdx != null &&
      !immuneTo(side, allyIdx) &&
      resolveAt(side, allyIdx)?.ability !== 'telepathy'
    if (allyIdx != null && (allyHit || !damaging)) {
      const ally: Holder = [side, allyIdx]
      if (bouncesBack(moveId, self, ally)) landed.push([self, ally])
      else if (!moveBlockedBy(moveId, self, ally) && !behindSub(...self, ...ally, moveId))
        landed.push([ally, self])
    }
    for (const e of move.effects as MoveEffect[]) {
      if (e.type === 'boost' || e.type === 'status' || e.type === 'volatile') {
        const chance = 'chance' in e ? e.chance : undefined
        if (chance && chance < 100) continue
        if (chance && user?.ability === 'sheerforce') continue
        const onSelf = e.target === 'self'
        // 공격기: 자기 효과(니트로차지 등)는 하나라도 맞혔을 때, 상대 효과는 맞은 상대에게
        if (damaging && !hitTargets.length && !allyHit) continue
        if (!damaging && !hit) continue
        const list: [Holder, Holder | undefined][] = onSelf ? [[self, undefined]] : landed
        for (const [[tSide, tIdx], src] of list) {
          if (!onSelf && chance && resolveAt(tSide, tIdx)?.ability === 'shielddust') continue
          if (e.type === 'boost') {
            for (const [k, v] of Object.entries(e.stats)) {
              if (k in zeroBoosts()) statChange(tSide, tIdx, k as RankKey, v || 0, src, true)
            }
            whiteHerb(tSide, tIdx)
          } else if (e.type === 'status') inflictStatus(tSide, tIdx, e.status, false, src)
          else if (e.type === 'volatile' && e.status !== 'flinch') {
            // 혼란·도발·앙코르·트집·사슬묶기·헤롱헤롱·회복봉인·조이기류·문어굳히기·소금절이 (이미 걸렸으면 그대로)
            // 막는 특성·신비의부적·미스트필드는 volatileBlocked
            const tm = mon(tSide, tIdx)
            // 헤롱헤롱은 서로 다른 성별일 때만 (성별을 모르면 자동으로 걸지 않고 행동 아래 체크로)
            const other = src ?? [side, userIdx]
            const immune =
              volatileBlocked(tSide, tIdx, e.status, src) ||
              (e.status === 'attract' && attractable(other[0], other[1], tSide, tIdx) !== 'yes')
            if (!tm.volatiles[e.status] && !immune) {
              tm.volatiles[e.status] = 1
              if (HELD_VOLATILES.includes(e.status))
                tm.heldBy = { ...tm.heldBy, [e.status]: other[1] }
              if (e.status === 'partiallytrapped')
                tm.tightBand = heldItem(...other) === 'bindingband'
            }
            if (e.status === 'confusion') cureBerry(tSide, tIdx)
            mentalHerb(tSide, tIdx)
          }
        }
      } else if (e.type === 'weather' && !s.weather.permanent)
        setWeather(e.key, { item: heldItem(side, userIdx), by: self })
      else if (e.type === 'terrain') setTerrain(e.key, heldItem(side, userIdx), self)
      else if (e.type === 'room') useRoom(e.key)
      else if (e.type === 'side') {
        // 공격기(암석액스·비검천중파): 하나라도 맞혔을 때만 (대타에 맞아도 깔림), 우격다짐이면 없음
        if (damaging && (!hitTargets.length || user?.ability === 'sheerforce')) continue
        const sd = s.sides[e.side === 'self' || (e.side === 'foe' && sideBounced) ? side : foe]
        if (SCREENS.has(e.key)) {
          if (sd.screens[e.key]) continue // 이미 있으면 실패 (남은 턴이 늘지 않음)
          const ext =
            (e.key === 'reflect' || e.key === 'lightscreen' || e.key === 'auroraveil') &&
            heldItem(side, userIdx) === 'lightclay'
          sd.screens[e.key] = {
            cur: 0,
            total: ext ? EXTENDED_TURNS : (SCREEN_TURNS[e.key] ?? BASE_TURNS),
          }
        } else
          sd.hazards[e.key] = Math.min(
            e.maxStack ?? HAZARD_MAX[e.key] ?? 1,
            (sd.hazards[e.key] || 0) + 1,
          )
      } else if (e.type === 'recharge' && hitTargets.length) {
        // 빗나가거나 무효면 반동 없음
        mon(side, userIdx).volatiles.mustrecharge = 1
      }
    }
    clearHazards(moveId, side, userIdx, hitTargets, hit, bounces)
    // 아이스스피너·아이언롤러: 맞히면(대타 포함) 필드를 없앰
    if ((moveId === 'icespinner' || moveId === 'steelroller') && hitTargets.length) clearTerrain()
    if ((moveId === 'trick' || moveId === 'switcheroo') && hitTargets.length)
      swapItems(moveId, side, userIdx, hitTargets[0]!)
    const receivers = landed.map(([to]) => to)
    typeMoves(moveId, side, userIdx, receivers, hitTargets)
    // 부식가스: 도구를 못 쓰게 됨 (상대는 확정한 도구만)
    if (moveId === 'corrosivegas')
      for (const h of receivers) if (looseItem(h, false)) mon(...h).itemGone = true
    if (moveId === 'haze')
      for (const sd of Object.values(s.sides))
        for (const i of sd.active) if (i != null) sd.mons[i]!.boosts = zeroBoosts()
    if (moveId === 'fairylock') s.fairyLock = 2
    // 씨뿌리기: 맞은 상대에게 (풀 타입·이미 심어짐이면 실패, 매직미러면 쓴 쪽에게). 턴 끝에 1/8 흡수
    if (moveId === 'leechseed')
      for (const tIdx of hitTargets) {
        if (blocked(tIdx)) continue
        const bounce = bounces(tIdx)
        const [tSide, tI, fromSide] = bounce ? [side, userIdx, foe] : [foe, tIdx, side]
        const tm = mon(tSide, tI)
        if (tm.volatiles.leechseed || resolveAt(tSide, tI)?.species.types.includes('grass'))
          continue
        tm.volatiles.leechseed = 1
        const fromIdx = bounce ? tIdx : userIdx
        tm.seedFrom = Math.max(0, s.sides[fromSide].active.indexOf(fromIdx))
      }
    if (moveId === 'ingrain' || moveId === 'aquaring') mon(side, userIdx).volatiles[moveId] = 1
    // 하품: 맞은 상대를 졸음으로 (매직미러면 쓴 쪽에게 되돌아감)
    if (moveId === 'yawn')
      for (const tIdx of hitTargets) {
        if (blocked(tIdx)) continue
        if (bounces(tIdx)) inflictYawn(side, userIdx)
        else inflictYawn(foe, tIdx)
      }
    if (moveId === 'chillyreception')
      setWeather('snow', { item: heldItem(side, userIdx), by: self })

    const um = mon(side, userIdx)
    hpMoveEffects(moveId, side, userIdx, hitTargets, hit, blocked)
    // 잠자기: HP 를 모두 회복하고 2턴 잠듦 (다른 상태이상은 풀림). HP 가 가득이거나 이미 잠듦·잠들 수 없으면 실패
    if (moveId === 'rest' && hit && um.status !== 'slp') {
      const max = side === 'mine' ? maxHp(side, userIdx) : 100
      const prev = um.status
      um.status = ''
      const blockedSleep = statusBlocked(side, userIdx, 'slp')
      um.status = prev
      if (um.hp < max && !blockedSleep)
        Object.assign(um, { hp: max, status: 'slp', toxicTurn: 0, restSleep: true })
      cureBerry(side, userIdx)
    }
    // 대타출동: 최대 HP 1/4 를 깎아 대타 (HP 가 1/4 이하이거나 이미 대타면 실패)
    if (moveId === 'substitute' && hit && !um.volatiles.substitute) {
      const q = quarterHp(side, userIdx)
      if (um.hp > q) {
        um.hp -= q
        um.volatiles.substitute = q
      }
    }
    // 꼬리자르기: 최대 HP 1/2(올림)를 깎아 대타를 만듦 → 교체로 나오는 포켓몬이 대타를 받음 (교체 처리에서)
    if (moveId === 'shedtail' && hit && !um.volatiles.substitute) {
      const cost = side === 'mine' ? Math.ceil(maxHp(side, userIdx) / 2) : 50
      if (um.hp > cost) {
        um.hp -= cost
        um.volatiles.substitute = quarterHp(side, userIdx)
      }
    }
    // 멸망의노래: 필드의 모든 포켓몬이 카운트 3 (턴 끝마다 줄고 0 이면 쓰러짐). 방음은 쓴 포켓몬이 아니면 무효
    if (moveId === 'perishsong' && hit)
      for (const sd of ['mine', 'opp'] as const)
        for (const i of s.sides[sd].active) {
          if (i == null || isFainted(sd, i) || mon(sd, i).volatiles.perishsong) continue
          if (!(sd === side && i === userIdx) && resolveAt(sd, i)?.ability === 'soundproof')
            continue
          mon(sd, i).volatiles.perishsong = 4
        }
    // 전자부유: 5턴 동안 땅에 있지 않음 (뿌리박기·중력이면 실패)
    if (
      moveId === 'magnetrise' &&
      hit &&
      !um.volatiles.magnetrise &&
      !um.volatiles.ingrain &&
      !s.rooms.gravity
    )
      um.volatiles.magnetrise = 1
    // 소란: 3턴. 그동안 아무도 잠들지 않고 잠든 포켓몬은 깨어남 (방음 제외)
    if (moveId === 'uproar' && hitTargets.length && !um.volatiles.uproar) {
      um.volatiles.uproar = 1
      for (const sd of ['mine', 'opp'] as const)
        for (const i of s.sides[sd].active) {
          if (i == null || mon(sd, i).status !== 'slp') continue
          if (resolveAt(sd, i)?.ability !== 'soundproof')
            Object.assign(mon(sd, i), { status: '', toxicTurn: 0 })
        }
    }
  }

  // 데미지를 받은 직후 (입력한 데미지가 있을 때만). hpBefore 는 받기 전 HP (mine: 실수치, opp: %)
  //   도구: 반감열매(해당 타입 효과굉장, 노말은 그냥) / 풍선 / 기합의띠(만피에서 HP 1. 상대는 100% → 1% 이하로 남으면,
  //     도구를 확정하지 않았어도 추측 도구가 기합의띠면 확정하고 소모)
  //   맞은 쪽 특성: 분노의경혈(급소에 맞고 버티면 공격 +6) 지구력(방어+1) 깨어진갑옷(물리: 방어−1 스피드+2) 정의의마음(악: 공격+1) 열교환(불꽃: 공격+1)
  //     발끈(HP 절반 이하로: 특공+1) 모래뿜기(모래바람) 넘치는씨(그래스필드) 전기로바꾸기(충전) 독치장(물리: 공격 측에 독압정)
  //   연속기는 맞은 횟수(hits)만큼: 지구력·깨어진갑옷·꾸덕꾸덕굳기·정의의마음·열교환·독치장
  //   공격한 쪽: 자기과신(쓰러뜨리면 공격+1)
  function onHit(
    moveId: string,
    side: BattleSide,
    userIdx: number,
    tSide: BattleSide,
    targetIdx: number,
    hpBefore: number,
    crit = false, // 입력에서 급소 체크 (반드시 급소인 경우는 아래에서 판정)
    hits = 1,
  ) {
    const t = mon(tSide, targetIdx)
    const r = resolveAt(tSide, targetIdx)
    const move = gd.move(moveId)
    const atk = combatantOf(side, userIdx, undefined, true)
    const def = combatantOf(tSide, targetIdx)
    const c = atk && def && move ? calc.cell(moveId, atk, def, fieldFor(tSide, targetIdx)) : null
    if (!r || !move || !c || c.immune) return
    const full = tSide === 'mine' ? maxHp(tSide, targetIdx) : 100
    const alive = t.hp > 0
    const item = t.itemGone ? '' : r.slot.item
    if (item && RESIST_BERRIES[item] === c.type && (c.effectiveness > 1 || c.type === 'normal'))
      t.itemGone = true
    else if (item === 'airballoon') t.itemGone = true
    else if (item === 'focussash' && tSide === 'mine' && hpBefore >= full && t.hp === 1)
      t.itemGone = true
    else if (tSide === 'opp' && hpBefore >= full && t.hp > 0 && t.hp <= 1) {
      const sash = item === 'focussash' || (!item && guessedItem(targetIdx) === 'focussash')
      if (sash && !t.itemGone) {
        if (!t.itemKnown) Object.assign(t, { item: 'focussash', itemKnown: true })
        t.itemGone = true
      }
    }

    const ab = r.ability
    const physical = move.category === 'physical'
    // 탈(따라큐): 공격을 한 번 받으면 풀린 모습으로 (틀깨기 공격이면 탈은 그대로)
    if (ab === 'disguise' && !t.alt && atk?.ability !== 'moldbreaker') t.alt = true
    if (alive) {
      if (
        ab === 'angerpoint' &&
        (crit ||
          (!!atk && !!def && critChance(move, atk, def, attackOpts(side, userIdx, moveId)) >= 1))
      )
        t.boosts.atk = 6
      if (ab === 'stamina') statChange(tSide, targetIdx, 'def', hits)
      if (ab === 'weakarmor' && physical) {
        statChange(tSide, targetIdx, 'def', -hits)
        statChange(tSide, targetIdx, 'spe', 2 * hits)
      }
      if (ab === 'watercompaction' && c.type === 'water')
        statChange(tSide, targetIdx, 'def', 2 * hits)
      // 약점보험: 효과굉장이면 공격·특공 +2 하고 소모
      if (heldItem(tSide, targetIdx) === 'weaknesspolicy' && c.effectiveness > 1) {
        t.itemGone = true
        statChange(tSide, targetIdx, 'atk', 2)
        statChange(tSide, targetIdx, 'spa', 2)
      }
      if (ab === 'justified' && c.type === 'dark') statChange(tSide, targetIdx, 'atk', hits)
      if (ab === 'thermalexchange' && c.type === 'fire') statChange(tSide, targetIdx, 'atk', hits)
      if (ab === 'berserk' && hpBefore * 2 > full && t.hp * 2 <= full)
        statChange(tSide, targetIdx, 'spa', 1)
      // 변색: 맞은 기술의 타입으로 (이미 가진 타입이면 그대로)
      if (ab === 'colorchange' && moveId !== 'struggle' && !r.species.types.includes(c.type))
        setTypes(tSide, targetIdx, [c.type])
      if (ab === 'electromorphosis') t.volatiles.charge = 1
    }
    if (ab === 'sandspit' && !state.value!.weather.permanent)
      setWeather('sand', { item: heldItem(tSide, targetIdx), by: [tSide, targetIdx] })
    // (아이스스피너는 필드가 깔린 뒤에 없앰)
    if (ab === 'seedsower' && moveId !== 'icespinner')
      setTerrain('grassy', heldItem(tSide, targetIdx), [tSide, targetIdx])
    if (ab === 'toxicdebris' && physical && side !== tSide) {
      const hz = state.value!.sides[side].hazards
      hz.toxicspikes = Math.min(2, (hz.toxicspikes || 0) + hits)
    }
    if (!alive && side !== tSide) {
      const u = resolveAt(side, userIdx)
      if (u?.ability === 'moxie') statChange(side, userIdx, 'atk', 1)
      // 유대변화: 배틀마다 한 번 공격·특공·스피드 +1
      if (u?.ability === 'battlebond' && !mon(side, userIdx).bondUsed) {
        mon(side, userIdx).bondUsed = true
        for (const k of ['atk', 'spa', 'spe'] as const) statChange(side, userIdx, k, 1)
      }
      // 천정부지(메가저리더프): 가장 높은 능력 +1
      if (u?.ability === 'eelevate') statChange(side, userIdx, highestStat(u.stats), 1)
    }
  }

  // ── 상대 배분 추정용 관측 ─────────────
  // 상대 실능치만으로 설명할 수 없는 기술은 제외 (상대 공격·방어를 쓰는 기술, 고정 데미지, 스피드 의존, 조건부 위력)
  const UNESTIMABLE = new Set([
    'foulplay',
    'bodypress',
    'shellsidearm',
    'gyroball',
    'electroball',
    'seismictoss',
    'nightshade',
    'superfang',
    'ruination',
    'finalgambit',
    'endeavor',
    'counter',
    'mirrorcoat',
    'metalburst',
    'comeuppance',
    'beatup',
    'fling',
    'spitup',
    'ficklebeam',
    'assurance',
    'stompingtantrum',
    'temperflare',
    'lashout',
    'round',
  ])
  // 연속기를 맞는 도중에 다음 타의 데미지가 달라지는 특성 → 관측으로 쓰지 않음
  const SHIFTS_PER_HIT = new Set([
    'stamina',
    'weakarmor',
    'watercompaction',
    'multiscale',
    'shadowshield',
  ])
  function recordObservation(
    side: BattleSide,
    a: ActionState,
    userIdx: number,
    foe: BattleSide,
    targetIdx: number,
    opts: DamageOptions,
  ) {
    const move = gd.move(a.move)
    if (!move || move.category === 'status' || UNESTIMABLE.has(a.move) || !a.amount) return
    const oppIdx = side === 'mine' ? targetIdx : userIdx
    const mineIdx = side === 'mine' ? userIdx : targetIdx
    if (side === 'mine' && foe !== 'opp') return
    const om = mon('opp', oppIdx)
    const mm = mon('mine', mineIdx)
    if (om.transform) return // 변신한 상대의 실능치는 내 포켓몬에서 복사한 값
    const atkC = combatantOf(side, userIdx, undefined, true)
    if (!atkC) return
    // 연속기는 맞은 횟수를 알 때만. 타마다 데미지가 달라지는 상대(지구력·반감열매 등)는 제외
    const hits = hitsOf(side, userIdx, a)
    if (hits == null) return
    if (
      hits > 1 &&
      (SHIFTS_PER_HIT.has(resolveAt(foe, targetIdx)?.ability ?? '') ||
        RESIST_BERRIES[heldItem(foe, targetIdx)])
    )
      return
    // 탈이 막은 공격은 최대 HP 1/8 고정이라 실능치와 무관
    const tm = mon(foe, targetIdx)
    if (
      resolveAt(foe, targetIdx)?.ability === 'disguise' &&
      !tm.alt &&
      atkC.ability !== 'moldbreaker'
    )
      return
    // 쓰러뜨렸으면 알 수 있는 건 "남은 HP 이상" 뿐 → 입력값이 남은 HP 보다 커도 남은 HP 로 기록
    const left = side === 'mine' ? om.hp : mm.hp
    // 내 포켓몬이 HP 가득에서 기합의띠·옹골참으로 1 남았으면 이것도 "그 이상" 만 안다
    const defC = side === 'opp' ? combatantOf('mine', mineIdx) : null
    const heldOn = !!defC && holdsOnAtFull(atkC, defC) && a.amount === left - 1
    const ko = a.amount >= left || heldOn
    const obs: StatObservation = {
      kind: side === 'mine' ? 'dealt' : 'taken',
      move: a.move,
      amount: ko && !heldOn ? left : a.amount,
      ko,
      crit: !!a.crit,
      mine: {
        idx: mineIdx,
        megaOn: mm.megaOn,
        alt: mm.alt,
        transform: mm.transform ? { ...mm.transform } : null,
        boosts: { ...mm.boosts },
        status: mm.status,
        hp: mm.hp,
        itemGone: mm.itemGone,
        item: resolveAt('mine', mineIdx)?.slot.item,
        typeChange: mm.typeChange,
        proteanUsed: mm.proteanUsed,
      },
      opp: {
        megaOn: om.megaOn,
        alt: om.alt,
        boosts: { ...om.boosts },
        status: om.status,
        hpPct: om.hp,
        itemGone: om.itemGone,
        item: om.firstItem === undefined ? undefined : oppItemOf(oppIdx),
        typeChange: om.typeChange,
        proteanUsed: om.proteanUsed,
      },
      field: fieldFor(foe, targetIdx),
      opts,
    }
    if (hits > 1) obs.hits = hits
    // 내 흡수기: 입력한 흡수 후 HP − 지금 HP = 회복량 → 상대가 잃은 실수치 HP 범위 (가득 찼으면 회복량이 잘려서 모름)
    const after = drainAfterOf(side, userIdx, targetIdx, a)
    const eff = move.effects.find((e) => e.type === 'drain')
    if (hits === 1 && after != null && eff?.type === 'drain' && after < maxHp('mine', mineIdx)) {
      const bigRoot = heldItem('mine', mineIdx) === 'bigroot'
      const range = drainLostRange(after - mm.hp, eff.ratio, bigRoot)
      if (range) obs.drainLost = range
    }
    om.obs = [...(om.obs ?? []), obs]
  }

  return {
    hpMoveEffects,
    afterAttack,
    hitPunish,
    guardReact,
    knockOff,
    hitsOf,
    hitChoices,
    changeType,
    swapCheck,
    theftsOf,
    steal,
    eatFoeBerry,
    throwItem,
    flungAt,
    absorbAbility,
    THAWS_TARGET,
    applyMoveEffects,
    onHit,
    recordObservation,
  }
}

export type BattleMoves = ReturnType<typeof createMoves>
