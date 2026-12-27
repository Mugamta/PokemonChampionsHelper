// composables/battle/order.ts
// 스피드와 행동 순서: 실전 스피드·우선도 → 이번 턴 기술 순서(turnOrder), 맞는 포켓몬(hitTarget), 그때의 공격 보정(actionOpts),
// 이번 턴 앞선 행동의 확정 효과(turnStateBefore, 예상용), 상대 스피드 구간·선후공 판정(speedOrder). 상태를 바꾸지 않는다.

import {
  hitsAllFoes,
  priorityBlock,
  priorityOf,
  type Combatant,
  type DamageOptions,
  type FieldState,
} from '~/utils/damage'
import { guardReaction, guardResult, isGuardMove, isSideGuard } from '~/utils/guard'
import type { GuardReaction } from '~/utils/guard'
import { clampBoost, effectiveSpeed } from '~/utils/stats'
import {
  compareSpeed,
  fullRanges,
  narrowRanges,
  oppSpeedSpan,
  SPEED_BANDS,
  type SpeedEnv,
  type SpeedRanges,
} from '~/utils/speedInference'
import type { BoostTable, MoveEffect, RankKey, Status, Terrain, Weather } from '~/utils/types'
import {
  BLOCK_FOE_DROPS,
  BLOCK_STAT_DROP,
  INTIMIDATE_IMMUNE,
  parseBoostKey,
  slowStartOn,
  TERRAIN_ABILITY,
  wakeTable,
  zeroBoosts,
  type BattleSide,
  type TurnEntry,
} from '~/utils/battleState'
import type { BattleCore } from '~/composables/battle/core'

// 이번 턴 새로 순풍이 분 진영 (배틀 상태에는 아직 없는 것)
type Winds = ReadonlySet<BattleSide>
const NO_WINDS: Winds = new Set()
// 맞히거나 쓰면 필드가 사라지는 기술
const TERRAIN_CLEARERS = new Set(['icespinner', 'steelroller', 'defog'])

// 이번 턴 공격을 막은 방어 기술 (guardOf)
export interface Guard {
  move: string // 방어 기술
  side: BattleSide // 방어 기술을 쓴 쪽
  slot: number
  idx: number
  pierce: boolean // 뚫고 1/4 데미지 (관통드릴·보이지않는주먹). false = 막힘
  reaction: GuardReaction | null // 접촉한 쪽에 생기는 것 (막혔을 때만)
}

export function createOrder(b: BattleCore) {
  const {
    N,
    gd,
    calc,
    state,
    mon,
    resolveAt,
    maxHp,
    shedFails,
    isFainted,
    foeOf,
    isStatusMove,
    oppItemOf,
    canMegaEvolve,
    combatantOf,
    fieldFor,
    attackOpts,
    spreadActive,
    allyOf,
    hitsAlly,
    statusBlocked,
    moveBlockedBy,
    bouncesBack,
    behindSub,
  } = b

  // ── 행동 순서 ─────────────
  // 실전 스피드 (랭크 / 특성 / 스카프(매직룸·도구 잃음이면 무효) / 순풍 / 마비). megaOverride: 이번 턴 메가진화 반영
  // itemOverride: 이 도구를 지녔다면 (상대 추측 도구로 선후공이 바뀌는지 볼 때)
  const speedOf = (
    side: BattleSide,
    idx: number,
    megaOverride?: boolean,
    itemOverride?: string,
    winds: Winds = NO_WINDS,
  ) => {
    const s = state.value!
    const r = resolveAt(side, idx, megaOverride)
    const m = mon(side, idx)
    if (!r) return 0
    return effectiveSpeed(r.stats.spe, {
      boost: m.boosts.spe,
      item: m.itemGone || s.rooms.magicroom ? '' : (itemOverride ?? r.slot.item),
      slowStart: slowStartOn(m.enteredTurn, s.turn),
      itemLost: m.itemGone,
      status: m.status,
      ability: r.ability,
      weather: s.weather.key,
      terrain: s.terrain.key,
      tailwind: !!s.sides[side].screens.tailwind || winds.has(side),
    })
  }
  // 우선도 (특성·그래스필드 반영 — utils/damage priorityOf). mega: 메가진화 여부 지정, 생략하면 이번 턴 입력대로
  //   (메가진화는 기술보다 먼저라, 메가 폼의 특성으로 우선도가 정해진다)
  const movePriority = (side: BattleSide, idx: number, moveId: string, mega?: boolean) => {
    const mv = gd.move(moveId)
    const slot = state.value!.sides[side].active.indexOf(idx)
    const user = combatantOf(side, idx, mega ?? (slot < 0 ? undefined : turnMega(side, slot, idx)))
    return mv && user ? priorityOf(mv, user, fieldFor(side, idx)) : 0
  }
  // 이번 턴 메가진화하는 포켓몬은 메가 폼 기준
  const turnMega = (side: BattleSide, slot: number, idx: number) => {
    const a = state.value!.actions[side][slot]
    return a?.kind === 'move' && a.useMega && canMegaEvolve(side, idx) ? true : undefined
  }
  // 이번 턴 기술을 쓰는 순서: 우선도 → 스피드(트릭룸이면 느린 쪽부터, 내 쪽 vs 상대는 speedOrder 로 확정되면 그대로).
  // 분석 대상 칸끼리는 관찰한 선후공이 있으면 그대로 (우선도가 같을 때). 교체하는 칸은 기술을 안 씀.
  // 순풍이 불면 아직 행동하지 않은 포켓몬은 그 턴부터 빨라진 스피드로 다시 정렬한다 (8세대부터)
  type OrderItem = TurnEntry & { pri: number; mega?: true }
  const sortItems = (items: OrderItem[], winds: Winds): OrderItem[] => {
    const s = state.value!
    const list = items.map((e) => ({ e, spe: speedOf(e.side, e.idx, e.mega, undefined, winds) }))
    const tr = !!s.rooms.trickroom
    // 내 쪽 vs 상대: 스피드 범위로 선후공이 정해지면 그대로, 아니면 상대 스피드 범위의 가운데로 (화면은 이때 본 순서를 입력받는다)
    const bySpeed = (x: (typeof list)[number], y: (typeof list)[number]) => {
      if (x.e.side !== y.e.side) {
        const [m, o] = x.e.side === 'mine' ? [x.e, y.e] : [y.e, x.e]
        const v = speedOrder(m.idx, o.idx, m.mega, o.mega, winds)?.first
        if (v === 'mine' || v === 'opp') return v === x.e.side ? -1 : 1
      }
      return tr ? x.spe - y.spe : y.spe - x.spe
    }
    const out = list
      .sort((x, y) => y.e.pri - x.e.pri || bySpeed(x, y) || (x.e.side === 'mine' ? -1 : 1))
      .map((x) => x.e)
    if (s.observedOrder !== 'unknown') {
      const a = out.findIndex((e) => e.side === 'mine' && e.slot === s.focus.mine)
      const b = out.findIndex((e) => e.side === 'opp' && e.slot === s.focus.opp)
      if (a >= 0 && b >= 0 && out[a]!.pri === out[b]!.pri) {
        const wantFirst = s.observedOrder === 'mine' ? a : b
        const other = wantFirst === a ? b : a
        if (wantFirst > other) [out[a], out[b]] = [out[b]!, out[a]!]
      }
    }
    return out
  }
  // 입력한 결과로 보아 e 가 행동하지 못하는지: 먼저 행동한 것(done)에게 쓰러지거나 풀죽음 (예상용)
  const stoppedBefore = (e: TurnEntry, done: TurnEntry[]) => {
    const s = state.value!
    let left = mon(e.side, e.idx).hp
    for (const [i, d] of done.entries()) {
      const a = s.actions[d.side][d.slot]
      const mv = gd.move(d.move)
      if (d.side === e.side || !a || !mv || a.missed || mv.category === 'status') continue
      const main = a.target === e.slot
      if (!main && !reachesBoth(d.side, d.slot, d.move, done.slice(0, i))) continue
      const amount = main ? a.amount : a.amount2
      if (amount === 0 || blocks(guardFrom(done.slice(0, i), d, e.side, e.slot))) continue
      const flinch =
        (main ? a.inflicts : a.inflicts2)?.includes('flinch') ||
        mv.effects.some((f) => f.type === 'volatile' && f.status === 'flinch' && f.chance === 100)
      const ab = resolveAt(e.side, e.idx)?.ability ?? ''
      if (flinch && ab !== 'innerfocus' && ab !== 'shielddust') return true
      left -= amount ?? 0
      if (left <= 0) return true
    }
    return false
  }
  // e 의 기술이 나가서 성공하는지: 빗나감·실패 체크, 깨어나지 못하는 잠듦, 먼저 쓰러짐·풀죽음이면 아님 (예상용)
  const succeeds = (e: TurnEntry, done: TurnEntry[], ignoreFailed = false) => {
    const m = mon(e.side, e.idx)
    const a = state.value!.actions[e.side][e.slot]!
    const asleep =
      m.status === 'slp' &&
      wakeTable('slp', !!m.restSleep, resolveAt(e.side, e.idx)?.ability)[m.toxicTurn] === 0
    return a.kind === 'move' && (ignoreFailed || !a.missed) && !asleep && !stoppedBefore(e, done)
  }
  // e 가 이번 턴 새로 순풍을 일으키는지
  const raisesTailwind = (e: TurnEntry, done: TurnEntry[]) =>
    e.move === 'tailwind' && !state.value!.sides[e.side].screens.tailwind && succeeds(e, done)

  // ── 상대 둘 다에게 가는 기술 ─────────────
  // done 까지 행동한 뒤의 필드. 턴 적용 중이면 지금 필드, 아니면 입력으로 예상:
  // 이번 턴 교체·메가진화로 나오는 특성 → 먼저 행동하는 것들의 필드 기술·필드 제거·교체기로 나오는 특성
  const terrainAfter = (done: TurnEntry[]): Terrain => {
    const s = state.value!
    let key = s.terrain.key
    if (running) return key
    const enter = (side: BattleSide, idx: number | null | undefined, mega?: boolean) => {
      const set =
        idx == null ? undefined : TERRAIN_ABILITY[resolveAt(side, idx, mega)?.ability ?? '']
      if (set) key = set
    }
    const both = ['mine', 'opp'] as const
    for (const side of both)
      for (const a of s.actions[side]) if (a.kind === 'switch') enter(side, a.switchTo)
    for (const side of both)
      s.sides[side].active.forEach((i, slot) => {
        if (i != null && turnMega(side, slot, i)) enter(side, i, true)
      })
    done.forEach((e, i) => {
      const set = (gd.move(e.move)?.effects as MoveEffect[] | undefined)?.find(
        (x) => x.type === 'terrain',
      )
      const out = s.actions[e.side][e.slot]?.selfSwitch
      const pivot = out != null && pivotFails(e.side, e.slot, done.slice(0, i + 1)) ? null : out
      if (!set && pivot == null && !TERRAIN_CLEARERS.has(e.move)) return
      if (!succeeds(e, done.slice(0, i))) return
      if (set?.type === 'terrain') key = set.key
      else if (TERRAIN_CLEARERS.has(e.move)) key = ''
      enter(e.side, pivot)
    })
    return key
  }
  // side 의 slot 이 moveId 를 쓰면 (데미지·변화기 모두) 상대 두 칸에 다 가는가. done: 이보다 먼저 행동하는 것들.
  // 와이드포스는 나가는 시점에 사이코필드이고 쓰는 포켓몬이 땅에 있을 때만
  const reachesBoth = (side: BattleSide, slot: number, moveId: string, done: TurnEntry[]) => {
    const move = gd.move(moveId)
    if (N < 2 || !move) return false
    if (moveId !== 'expandingforce') return hitsAllFoes(move)
    const ui = state.value!.sides[side].active[slot]
    const attacker = ui == null ? null : combatantOf(side, ui, turnMega(side, slot, ui), true)
    const field = { ...fieldFor(foeOf(side)), terrain: terrainAfter(done) }
    return hitsAllFoes(move, { attacker, field })
  }
  const doneBefore = (side: BattleSide, slot: number, order: TurnEntry[]) =>
    order.slice(
      0,
      Math.max(
        0,
        order.findIndex((e) => e.side === side && e.slot === slot),
      ),
    )
  // 지금 고른 행동이 상대 두 칸에 다 가는가 (화면·턴 적용용)
  const hitsBoth = (side: BattleSide, slot: number, order: TurnEntry[] = turnOrder()) => {
    const a = state.value!.actions[side][slot]
    return a?.kind === 'move' && reachesBoth(side, slot, a.move, doneBefore(side, slot, order))
  }

  // ── 방어 기술 ─────────────
  // 턴 적용 중 실제로 성공한 방어 기술 (raiseGuard). 적용 중이 아니면 null → 입력으로 예상
  let raised: TurnEntry[] | null = null
  const raiseGuard = (e: TurnEntry) => {
    if (isGuardMove(e.move)) raised?.push(e)
  }
  // 먼저 행동한 것(done) 중 지금 서 있는 방어 기술
  const guardsUp = (done: TurnEntry[], ignoreFailed = false) =>
    done.filter(
      (e, i) =>
        isGuardMove(e.move) &&
        (raised
          ? raised.some((x) => x.side === e.side && x.slot === e.slot)
          : succeeds(e, done.slice(0, i), ignoreFailed)),
    )
  // e 의 기술이 (tSide, k) 칸을 노릴 때 걸리는 방어 (없으면 null). done: e 보다 먼저 행동한 것들.
  // 와이드가드·패스트가드가 먼저 막는다
  const guardFrom = (
    done: TurnEntry[],
    e: Pick<TurnEntry, 'side' | 'slot'>,
    tSide: BattleSide,
    k: number,
    ignoreFailed = false,
  ): Guard | null => {
    const near = guardsUp(done, ignoreFailed).filter(
      (g) => g.side === tSide && (isSideGuard(g.move) || g.slot === k),
    )
    if (!near.length) return null
    const s = state.value!
    const ui = s.sides[e.side].active[e.slot]
    const move = gd.move(s.actions[e.side][e.slot]?.move ?? '')
    if (ui == null || !move) return null
    const atk = combatantOf(e.side, ui, turnMega(e.side, e.slot, ui), true)
    const ti = s.sides[tSide].active[k]
    const def = ti == null ? null : combatantOf(tSide, ti)
    if (!atk) return null
    const field = { ...fieldFor(tSide, ti), terrain: terrainAfter(done) }
    for (const g of [...near].sort((x, y) => +isSideGuard(y.move) - +isSideGuard(x.move))) {
      const r = guardResult(g.move, move, atk, field)
      if (!r) continue
      // 사이코필드·테일아머 등에 먼저 막힌 선공기는 방어에 닿지 않는다
      const reaches = !def || !priorityBlock(move, atk, def, field)
      const reaction = r === 'block' && reaches ? guardReaction(g.move, move, atk.ability) : null
      return { ...g, pierce: r === 'pierce', reaction }
    }
    return null
  }
  const blocks = (g: Guard | null) => !!g && !g.pierce
  // side 의 slot 행동이 (tSide, k) 칸을 노릴 때 걸리는 방어. ignoreFailed: 실패로 체크한 방어도 (화면의 체크 칸용)
  const guardOf = (
    side: BattleSide,
    slot: number,
    tSide: BattleSide = foeOf(side),
    k: number = state.value!.actions[side][slot]?.target ?? 0,
    order: TurnEntry[] = turnOrder(),
    ignoreFailed = false,
  ): Guard | null => {
    if (state.value!.actions[side][slot]?.kind !== 'move') return null
    const at = order.findIndex((e) => e.side === side && e.slot === slot)
    if (at <= 0) return null
    return guardFrom(order.slice(0, at), { side, slot }, tSide, k, ignoreFailed)
  }
  const guarded = (
    side: BattleSide,
    slot: number,
    tSide?: BattleSide,
    k?: number,
    order?: TurnEntry[],
  ) => blocks(guardOf(side, slot, tSide, k, order))
  // 노린 상대가 모두 방어로 막아서 아무도 맞지 않는가 (광역기는 두 칸 다)
  const allGuarded = (side: BattleSide, slot: number, order: TurnEntry[] = turnOrder()) => {
    const s = state.value!
    const a = s.actions[side][slot]
    const foe = foeOf(side)
    if (!a || !guarded(side, slot, foe, a.target, order)) return false
    const other = hitsBoth(side, slot, order) ? s.sides[foe].active[1 - a.target] : null
    return other == null || isFainted(foe, other) || guarded(side, slot, foe, 1 - a.target, order)
  }
  const planOrder = (): OrderItem[] => {
    const s = state.value!
    const list: OrderItem[] = []
    for (const side of ['mine', 'opp'] as const) {
      s.actions[side].forEach((a, slot) => {
        const idx = s.sides[side].active[slot]
        if (a.kind !== 'move' || idx == null || isFainted(side, idx)) return
        const mega = turnMega(side, slot, idx)
        const pri = movePriority(side, idx, a.via || a.move)
        list.push({ side, slot, idx, move: a.move, mega, pri })
      })
    }
    const winds = new Set<BattleSide>()
    const out: OrderItem[] = []
    let rest = sortItems(list, winds)
    while (rest.length) {
      const e = rest.shift()!
      if (raisesTailwind(e, out)) {
        winds.add(e.side)
        rest = sortItems(rest, winds)
      }
      out.push(e)
    }
    return out
  }
  // 턴 적용 중에는 처음 정한 순서로 고정 (도중에 바뀐 스피드로 이미 행동한 포켓몬까지 다시 정렬되지 않게)
  let running: OrderItem[] | null = null
  const turnOrder = (): TurnEntry[] =>
    (running ?? planOrder()).map(({ side, slot, idx, move }) => ({ side, slot, idx, move }))
  // 순서대로 실행. 순풍을 쓴 뒤에는 실제 결과(기절·풀죽음이면 안 붐)에 맞춰 남은 순서를 다시 정한다
  const runInOrder = (run: (e: TurnEntry) => void) => {
    running = planOrder()
    raised = []
    try {
      for (let i = 0; i < running.length; i++) {
        const e = running[i]!
        run(e)
        if (e.move === 'tailwind')
          running = [...running.slice(0, i + 1), ...sortItems(running.slice(i + 1), NO_WINDS)]
      }
    } finally {
      running = null
      raised = null
    }
  }
  // 분석 대상 짝이 스피드를 겨루기 전에 이번 턴 새로 부는 순풍 (둘 중 하나가 쓰는 순풍은 겨룬 뒤라 제외).
  // sure: 우선도가 높아 반드시 먼저 (장난꾸러기·질풍날개), maybe: 우선도가 같아 먼저인지 스피드에 달림
  const pairWinds = (ms: number, os: number) => {
    const sure = new Set<BattleSide>()
    const maybe = new Set<BattleSide>()
    if (N < 2) return { sure, maybe }
    const order = running ?? planOrder()
    const inPair = (e: TurnEntry) => e.slot === (e.side === 'mine' ? ms : os)
    const pri = Math.max(...order.filter(inPair).map((e) => e.pri))
    order.forEach((e, i) => {
      if (inPair(e) || e.pri < pri || !raisesTailwind(e, order.slice(0, i))) return
      ;(e.pri > pri ? sure : maybe).add(e.side)
    })
    return { sure, maybe }
  }
  // 분석 대상 짝의 이번 턴 선후공 (speedOrder + 이번 턴 부는 순풍). 순풍이 먼저인지에 따라 달라지면 모름(first null)
  const pairOrder = (ms: number, os: number) => {
    const s = state.value!
    const mi = s.sides.mine.active[ms]
    const oi = s.sides.opp.active[os]
    if (mi == null || oi == null) return null
    const { sure, maybe } = pairWinds(ms, os)
    const at = (w: Winds) =>
      speedOrder(mi, oi, turnMega('mine', ms, mi), turnMega('opp', os, oi), w)
    const base = at(sure)
    if (!maybe.size || !base) return base
    const alt = at(new Set([...sure, ...maybe]))
    return alt?.first === base.first ? base : { ...base, first: null }
  }
  // side 의 slot 공격기가 tIdx 에게 무효인가 (타입·특성·도구·필드. 땅고르기 → 비행 등). 변화기는 statusMoveFails
  const immuneIdx = (
    side: BattleSide,
    slot: number,
    tIdx: number,
    tSide: BattleSide = foeOf(side),
  ) => {
    const a = state.value!.actions[side][slot]
    const ui = state.value!.sides[side].active[slot]
    if (!a?.move || ui == null || isStatusMove(a.move)) return false
    const atk = combatantOf(side, ui, turnMega(side, slot, ui), true)
    const def = combatantOf(tSide, tIdx)
    return !!atk && !!def && !!calc.cell(a.move, atk, def, fieldFor(tSide, tIdx))?.immune
  }
  // 공격 후 교체(유턴·볼트체인지 등, 상대 레드카드)를 못 하는가: 방어로 막힘 / 빗나감·실패 / 맞는 포켓몬에게 무효 /
  // 이미 대타거나 HP 가 1/2 이하인 꼬리자르기.
  // 데미지를 입력했으면 실제로 맞은 것이라 (상대 특성 추측이 틀림) 무효로 보지 않음
  const pivotFails = (side: BattleSide, slot: number, order: TurnEntry[] = turnOrder()) => {
    const a = state.value!.actions[side][slot]
    if (!a || a.missed || allGuarded(side, slot, order)) return true
    const user = state.value!.sides[side].active[slot]
    if (a.move === 'shedtail' && user != null && shedFails(side, user)) return true
    const t = hitTarget(side, slot, order).idx
    return t != null && !a.amount && immuneIdx(side, slot, t)
  }
  // 순서에서 이 기술의 그때 보정: 대상이 먼저 행동 / 이번 턴 교체로 등장 / 대상에게 먼저 맞음
  // side 의 slot 이 행동할 때 (tSide, k) 칸에 있는 포켓몬: 그 칸이 이번 턴 교체하면 들어오는 포켓몬 (교체는 기술보다 먼저),
  // 이 행동보다 먼저 교체기(유턴·볼트체인지·배턴터치 등)를 쓰고 물러나면 그때 나오는 포켓몬
  const standingAt = (
    side: BattleSide,
    slot: number,
    tSide: BattleSide,
    k: number,
    order: TurnEntry[] = turnOrder(),
  ): { idx: number | null; switchedIn: boolean } => {
    const s = state.value!
    const ta = s.actions[tSide][k]
    if (ta?.kind === 'switch' && ta.switchTo != null) return { idx: ta.switchTo, switchedIn: true }
    const cur = s.sides[tSide].active[k] ?? null
    if (cur != null && ta?.kind === 'move' && ta.selfSwitch != null) {
      const me = order.findIndex((e) => e.side === side && e.slot === slot)
      const them = order.findIndex((e) => e.side === tSide && e.slot === k)
      // pivotFails 는 더 먼저 행동한 것만 거슬러 봐서 서로 끝없이 부르지 않는다
      if (me >= 0 && them >= 0 && them < me && !pivotFails(tSide, k, order))
        return { idx: ta.selfSwitch, switchedIn: true }
    }
    return { idx: cur, switchedIn: false }
  }
  // side 의 slot 행동이 맞히는 포켓몬.
  // k: 맞는 상대 칸 (생략하면 행동의 대상 칸, 더블 광역기의 다른 칸은 직접 지정)
  const hitTarget = (
    side: BattleSide,
    slot: number,
    order: TurnEntry[] = turnOrder(),
    k = state.value!.actions[side][slot]?.target ?? 0,
  ) => standingAt(side, slot, foeOf(side), k, order)
  const actionOpts = (
    side: BattleSide,
    slot: number,
    userIdx: number,
    moveId: string,
    order: TurnEntry[],
  ): DamageOptions => {
    const s = state.value!
    const foe: BattleSide = side === 'mine' ? 'opp' : 'mine'
    const a = s.actions[side][slot]!
    const hit = hitTarget(side, slot, order)
    const targetIdx = hit.idx
    const pos = order.findIndex((e) => e.side === side && e.idx === userIdx)
    const tPos =
      targetIdx == null ? -1 : order.findIndex((e) => e.side === foe && e.idx === targetIdx)
    const targetSwitchedIn = hit.switchedIn
    const targetFirst = tPos >= 0 && pos >= 0 && tPos < pos
    const ta = targetFirst ? s.actions[foe][order[tPos]!.slot] : undefined
    const tMove = ta?.kind === 'move' ? gd.move(ta.move) : null
    const userSlotOf = s.sides[side].active.indexOf(userIdx)
    const damagedByTarget =
      !!tMove &&
      tMove.category !== 'status' &&
      (ta!.target === userSlotOf || hitsBoth(foe, order[tPos]!.slot, order)) &&
      (ta!.amount == null || ta!.amount > 0) &&
      !guarded(foe, order[tPos]!.slot, side, userSlotOf, order)
    const move = gd.move(moveId)
    // 이 행동보다 먼저 행동하는 것들 (순서대로)
    const earlier = pos >= 0 ? order.slice(0, pos) : []
    const actOf = (e: TurnEntry) => s.actions[e.side][e.slot]
    // e 가 (defSide, defSlot) 칸을 공격기로 맞히는지
    const hitsSlot = (e: TurnEntry, defSide: BattleSide, defSlot: number) => {
      const ea = actOf(e)
      if (!ea || ea.kind !== 'move' || ea.missed) return false
      const mv = gd.move(ea.move)
      if (!mv || mv.category === 'status') return false
      const aimed =
        e.side === defSide
          ? hitsAlly(ea.move) && e.slot !== defSlot
          : ea.target === defSlot || hitsBoth(e.side, e.slot, order)
      return aimed && !guarded(e.side, e.slot, defSide, defSlot, order)
    }
    const user = mon(side, userIdx)
    // 승부굳히기: 대상이 이번 턴 이미 맞음
    const targetDamagedThisTurn =
      targetIdx != null &&
      (!!mon(foe, targetIdx).turnDamaged || earlier.some((e) => hitsSlot(e, foe, a.target)))
    // 분풀이: 이번 턴 능력이 떨어짐 (먼저 맞은 기술의 확정 능력 하락, 이번 턴 교체로 나온 상대의 위협)
    const lowersUser = (e: TurnEntry) => {
      const ea = actOf(e)
      if (e.side === side || !ea || ea.kind !== 'move' || ea.missed) return false
      const mv = gd.move(ea.move)
      return (
        !!mv &&
        (ea.target === userSlotOf || hitsAllFoes(mv)) &&
        !guarded(e.side, e.slot, side, userSlotOf, order) &&
        mv.effects.some(
          (ef) =>
            ef.type === 'boost' &&
            ef.target === 'target' &&
            (!ef.chance || ef.chance >= 100) &&
            Object.values(ef.stats).some((v) => (v ?? 0) < 0),
        )
      )
    }
    const intimidatedNow = s.actions[foe].some(
      (fa) =>
        fa.kind === 'switch' &&
        fa.switchTo != null &&
        resolveAt(foe, fa.switchTo)?.ability === 'intimidate',
    )
    const statsLoweredThisTurn = !!user.turnLowered || earlier.some(lowersUser) || intimidatedNow
    // 돌림노래: 같은 편이 이번 턴 먼저 돌림노래를 씀
    const roundBoost = earlier.some(
      (e) => e.side === side && e.idx !== userIdx && actOf(e)?.move === 'round',
    )
    // 카운터·미러코트·메탈버스트·앙갚음: 이번 턴 먼저 받은 데미지 (HP)
    const taken = { ...(user.turnTaken ?? { physical: 0, special: 0, last: 0 }) }
    for (const e of earlier) {
      if (e.side === side || !hitsSlot(e, side, userSlotOf)) continue
      const ea = actOf(e)!
      const mv = gd.move(ea.move)!
      const amt = ea.target === userSlotOf ? ea.amount : ea.amount2
      if (!amt) continue
      const hp = e.side === 'mine' ? Math.round((amt / 100) * maxHp(side, userIdx)) : amt
      if (mv.category === 'physical') taken.physical += hp
      else taken.special += hp
      taken.last = hp
    }
    return {
      ...attackOpts(side, userIdx, moveId),
      spread:
        spreadActive(foe) &&
        move?.category !== 'status' &&
        reachesBoth(side, slot, moveId, earlier),
      movesLast: targetSwitchedIn || targetFirst,
      targetSwitchedIn,
      damagedByTarget,
      targetDamagedThisTurn,
      statsLoweredThisTurn,
      roundBoost,
      damageTaken: taken,
      throughGuard: !!guardOf(side, slot, foe, a.target, order)?.pierce,
    }
  }
  // 맞는 시점의 배틀 폼 (킬가르도): 같은 턴에 먼저 공격기를 쓰면 블레이드폼, 킹실드면 실드폼. 해당 없으면 undefined
  const formAtHit = (
    defSide: BattleSide,
    defIdx: number,
    attackerSide: BattleSide,
    attackerIdx: number,
    order: TurnEntry[],
  ): boolean | undefined => {
    if (resolveAt(defSide, defIdx)?.ability !== 'stancechange') return undefined
    const aPos = order.findIndex((e) => e.side === attackerSide && e.idx === attackerIdx)
    const dPos = order.findIndex((e) => e.side === defSide && e.idx === defIdx)
    if (aPos < 0 || dPos < 0 || dPos > aPos) return undefined
    const dm = order[dPos]!.move
    if (dm === 'kingsshield') return false
    const mv = gd.move(dm)
    return mv && mv.category !== 'status' ? true : undefined
  }

  // ── 이번 턴 앞선 행동의 확정 효과 (예상 계산용) ─────────────
  // 이번 턴 (atkSide, atkIdx) 가 행동하기 직전의 랭크·상태이상·벽·날씨·필드. 실제 턴 적용(executeTurn)은 순서대로 상태를 바꾸므로
  // 이건 예상(이번 턴 예상 흐름·행동 칸 예상 데미지·입력 경고)용이다. 반영하는 것:
  //   - 교체로 나오는 포켓몬의 위협 (기술보다 먼저)
  //   - 먼저 행동하는 기술의 확정 효과·확률 100% 부가효과 (applyMoveEffects 와 같은 조건: 빗나감·방어에 막힘·데미지 0·상성 무효·대타·
  //     인분·우격다짐·통하지 않는 변화기(utils/moveBlock)·매직미러면 없음): 랭크(심술꾸러기·클리어바디류·오기·승기), 상태이상, 벽(리플렉터·빛의장막·오로라베일), 날씨, 필드, 흑안개
  //   - 행동 칸에서 체크한 "이번 턴 확률 효과"의 상태이상
  interface TurnSnapshot {
    boosts: Map<string, Partial<BoostTable>>
    status: Map<string, Status>
    screens: Record<BattleSide, Set<string>>
    weather?: Weather
    terrain?: Terrain
  }
  const turnStateBefore = (
    atkSide: BattleSide,
    atkIdx: number,
    order: TurnEntry[] = turnOrder(),
  ): TurnSnapshot => {
    const s = state.value!
    const snap: TurnSnapshot = {
      boosts: new Map(),
      status: new Map(),
      screens: { mine: new Set(), opp: new Set() },
    }
    const key = (sd: BattleSide, i: number) => `${sd}:${i}`
    const boostsOf = (sd: BattleSide, i: number) => {
      const k = key(sd, i)
      if (!snap.boosts.has(k)) snap.boosts.set(k, { ...mon(sd, i).boosts })
      return snap.boosts.get(k)!
    }
    const statusOf = (sd: BattleSide, i: number) => snap.status.get(key(sd, i)) ?? mon(sd, i).status
    const setStatus = (
      sd: BattleSide,
      i: number,
      st: Exclude<Status, ''>,
      by: readonly [BattleSide, number],
    ) => {
      if (!statusOf(sd, i) && !statusBlocked(sd, i, st, false, by)) snap.status.set(key(sd, i), st)
    }
    // statChange 와 같은 규칙 (상태를 바꾸지 않는 사본)
    const change = (sd: BattleSide, i: number, k: RankKey, delta: number, byFoe: boolean) => {
      const ab = resolveAt(sd, i)?.ability || ''
      if (ab === 'contrary') delta = -delta
      if (delta < 0 && byFoe && (BLOCK_FOE_DROPS.has(ab) || BLOCK_STAT_DROP[ab] === k)) return
      if (delta < 0 && byFoe && ab === 'mirrorarmor') return
      const b = boostsOf(sd, i)
      const before = b[k] ?? 0
      b[k] = clampBoost(before + delta)
      if (b[k]! >= before || !byFoe) return
      if (ab === 'defiant') change(sd, i, 'atk', 2, false)
      if (ab === 'competitive') change(sd, i, 'spa', 2, false)
    }
    // 교체로 나오는 위협
    for (const sd of ['mine', 'opp'] as const) {
      const foe = foeOf(sd)
      for (const a of s.actions[sd]) {
        if (a?.kind !== 'switch' || a.switchTo == null) continue
        if (resolveAt(sd, a.switchTo)?.ability !== 'intimidate') continue
        s.sides[foe].active.forEach((fi, fSlot) => {
          if (fi == null || isFainted(foe, fi) || s.actions[foe][fSlot]?.kind === 'switch') return
          const ab = resolveAt(foe, fi)?.ability || ''
          if (ab === 'guarddog') return change(foe, fi, 'atk', 1, false)
          if (INTIMIDATE_IMMUNE.has(ab) || mon(foe, fi).volatiles.substitute) return
          change(foe, fi, 'atk', -1, true)
          if (ab === 'rattled') change(foe, fi, 'spe', 1, false)
        })
      }
    }
    for (const e of order) {
      if (e.side === atkSide && e.idx === atkIdx) break
      const a = s.actions[e.side][e.slot]
      const move = gd.move(e.move)
      if (!a || a.kind !== 'move' || a.missed || !move || isFainted(e.side, e.idx)) continue
      const foe = foeOf(e.side)
      const user = resolveAt(e.side, e.idx)
      const by = [e.side, e.idx] as const
      const damaging = move.category !== 'status'
      // 맞은 상대 칸 (입력한 데미지가 0 이면 안 맞음, 공격기는 상성 무효 제외)
      const hits: number[] = []
      const reactions: Guard[] = [] // 방어에 막힌 접촉 (킹실드 공격 −1·토치카 독)
      const tryHit = (k: number, amount: number | null | undefined) => {
        const t = hitTarget(e.side, e.slot, order, k).idx
        if (t == null || isFainted(foe, t) || hits.includes(t)) return
        const g = guardOf(e.side, e.slot, foe, k, order)
        if (blocks(g)) {
          if (g?.reaction) reactions.push(g)
          return
        }
        if (damaging && amount === 0) return
        if (damaging) {
          const atkC = combatantOf(e.side, e.idx, undefined, true)
          const defC = combatantOf(foe, t)
          if (atkC && defC && calc.cell(e.move, atkC, defC, fieldFor(foe, t))?.immune) return
        } else if (bouncesBack(e.move, by, [foe, t]) || moveBlockedBy(e.move, by, [foe, t])) return
        hits.push(t)
      }
      if (move.target !== 'self') {
        tryHit(a.target, a.amount)
        if (hitsBoth(e.side, e.slot, order)) tryHit(1 - a.target, a.amount2)
      }
      for (const g of reactions) {
        if (g.reaction === 'atk') change(e.side, e.idx, 'atk', -1, true)
        if (g.reaction === 'psn') setStatus(e.side, e.idx, 'psn', [g.side, g.idx])
      }
      const blocked = (t: number) => behindSub(e.side, e.idx, foe, t, e.move)
      for (const ef of move.effects as MoveEffect[]) {
        if (ef.type === 'boost' || ef.type === 'status') {
          const chance = 'chance' in ef ? ef.chance : undefined
          if (chance && (chance < 100 || user?.ability === 'sheerforce')) continue
          if (damaging && !hits.length) continue
          if (ef.target === 'self') {
            if (ef.type === 'boost')
              for (const [k, v] of Object.entries(ef.stats))
                if (k in zeroBoosts()) change(e.side, e.idx, k as RankKey, v || 0, false)
            continue
          }
          for (const t of hits) {
            if (blocked(t) || (chance && resolveAt(foe, t)?.ability === 'shielddust')) continue
            if (ef.type === 'boost') {
              for (const [k, v] of Object.entries(ef.stats))
                if (k in zeroBoosts()) change(foe, t, k as RankKey, v || 0, true)
            } else setStatus(foe, t, ef.status, by)
          }
        } else if (ef.type === 'side' && ['reflect', 'lightscreen', 'auroraveil'].includes(ef.key))
          snap.screens[ef.side === 'self' ? e.side : foe].add(ef.key)
        else if (ef.type === 'weather' && !s.weather.permanent) snap.weather = ef.key
      }
      if (e.move === 'haze')
        for (const sd of ['mine', 'opp'] as const)
          for (const i of s.sides[sd].active)
            if (i != null) snap.boosts.set(key(sd, i), zeroBoosts())
      // 행동 칸에서 체크한 이번 턴 상태이상 (맞은 상대에게, 대타 뒤면 없음)
      const checked: [number | null, string[] | undefined][] = [
        [hitTarget(e.side, e.slot, order, a.target).idx, a.inflicts],
        [N > 1 ? hitTarget(e.side, e.slot, order, 1 - a.target).idx : null, a.inflicts2],
      ]
      for (const [t, list] of checked) {
        if (t == null || !hits.includes(t)) continue
        for (const k of list ?? []) {
          const bk = parseBoostKey(k)
          if (bk?.target === 'self')
            for (const [st, v] of bk.stats) change(e.side, e.idx, st, v, false)
          if (blocked(t)) continue
          if (bk?.target === 'target') for (const [st, v] of bk.stats) change(foe, t, st, v, true)
          else if (['brn', 'par', 'psn', 'tox', 'slp', 'frz'].includes(k))
            setStatus(foe, t, k as Exclude<Status, ''>, by)
        }
      }
      // 아군도 맞히는 공격기로 아군에게 생긴 상태이상
      const ally = allyOf(e.side, e.slot)
      if (ally == null || !hitsAlly(e.move) || a.allyAmount === 0) continue
      if (guarded(e.side, e.slot, e.side, 1 - e.slot, order)) continue
      for (const k of a.inflictsAlly ?? [])
        if (['brn', 'par', 'psn', 'tox', 'slp', 'frz'].includes(k))
          setStatus(e.side, ally, k as Exclude<Status, ''>, by)
    }
    // 필드: 이번 턴 교체로 나온 특성까지 (사라졌으면 '')
    const at = order.findIndex((e) => e.side === atkSide && e.idx === atkIdx)
    const terrain = terrainAfter(at < 0 ? order : order.slice(0, at))
    if (terrain !== s.terrain.key) snap.terrain = terrain
    return snap
  }
  // turnStateBefore 결과를 계산용 포켓몬에 덮어씀 (랭크는 필드에 나와 있는 포켓몬만)
  const withTurnState = <C extends Combatant>(
    snap: TurnSnapshot,
    side: BattleSide,
    idx: number,
    c: C,
  ): C => {
    const b = snap.boosts.get(`${side}:${idx}`)
    const st = snap.status.get(`${side}:${idx}`)
    if (!b && !st) return c
    const active = state.value!.sides[side].active.includes(idx)
    return { ...c, ...(b && active ? { boosts: b } : {}), ...(st ? { status: st } : {}) }
  }
  const fieldWithTurnState = (
    snap: TurnSnapshot,
    defSide: BattleSide,
    f: FieldState,
  ): FieldState => ({
    ...f,
    ...(snap.weather ? { weather: snap.weather } : {}),
    ...(snap.terrain != null ? { terrain: snap.terrain } : {}),
    reflect: f.reflect || snap.screens[defSide].has('reflect'),
    lightScreen: f.lightScreen || snap.screens[defSide].has('lightscreen'),
    auroraVeil: f.auroraVeil || snap.screens[defSide].has('auroraveil'),
  })

  // ── 상대 스피드 추정 ─────────────
  // 상대의 그때 스피드 계산 조건 (종족값 + 랭크/특성/순풍/마비/도구 상태). 변신 중이면 스피드 실능치가 정해짐
  const speedEnvOf = (
    oi: number,
    megaOverride?: boolean,
    winds: Winds = NO_WINDS,
  ): { base: number; env: SpeedEnv } | null => {
    const s = state.value!
    const r = resolveAt('opp', oi, megaOverride)
    const m = mon('opp', oi)
    if (!r) return null
    return {
      base: r.species.stats.spe,
      env: {
        boost: m.boosts.spe,
        status: m.status,
        ability: r.ability,
        weather: s.weather.key,
        terrain: s.terrain.key,
        tailwind: !!s.sides.opp.screens.tailwind || winds.has('opp'),
        slowStart: slowStartOn(m.enteredTurn, s.turn),
        itemLost: m.itemGone,
        magicRoom: !!s.rooms.magicroom,
        fixedStat: r.transformedFrom ? r.stats.spe : undefined,
      },
    }
  }
  // 이번 턴 관찰한 선후공 (분석 대상 칸끼리, 둘 다 기술 + 우선도가 같거나 둘 다 교체일 때만 스피드 비교가 됨)
  // 둘 다 교체하면 교체 순서도 스피드 순 → 나가는 포켓몬끼리 비교 (메가진화 안 함). 한쪽만 교체면 교체가 항상 먼저라 정보 없음
  const pendingSpeedObservation = () => {
    const s = state.value!
    if (s.observedOrder === 'unknown') return null
    const ms = s.focus.mine
    const os = s.focus.opp
    const ma = s.actions.mine[ms]
    const oa = s.actions.opp[os]
    const mi = s.sides.mine.active[ms]
    const oi = s.sides.opp.active[os]
    if (mi == null || oi == null || isFainted('mine', mi) || isFainted('opp', oi)) return null
    const bothSwitch = ma?.kind === 'switch' && oa?.kind === 'switch'
    if (!bothSwitch) {
      if (ma?.kind !== 'move' || oa?.kind !== 'move') return null
      if (
        movePriority('mine', mi, ma.via || ma.move) !== movePriority('opp', oi, oa.via || oa.move)
      )
        return null
    }
    // 이번 턴 순풍이 먼저 불었으면 빨라진 스피드로 비교한 것. 순풍이 먼저였는지 모르면 스피드를 좁히지 않음
    const { sure, maybe } = pairWinds(ms, os)
    if (!bothSwitch && maybe.size) return null
    const winds = bothSwitch ? NO_WINDS : sure
    const se = speedEnvOf(oi, bothSwitch ? undefined : turnMega('opp', os, oi), winds)
    if (!se) return null
    return {
      oi,
      ...se,
      mySpeed: speedOf(
        'mine',
        mi,
        bothSwitch ? undefined : turnMega('mine', ms, mi),
        undefined,
        winds,
      ),
      // 트릭룸에서는 느린 쪽이 먼저
      oppAtLeast: (s.observedOrder === 'opp') !== !!s.rooms.trickroom,
    }
  }
  // 상대 oi 의 스피드 구간: 저장된 관찰 + 이번 턴 관찰(미리보기). 변신 중이면 이번 턴 관찰만
  // 도구를 확정했으면 구애스카프 여부도 확정 → 스카프로 확정이면 스카프 구간만, 다른 도구면 스카프 없는 구간만
  const speedRangesOf = (oi: number, withPending = true): SpeedRanges => {
    const m = mon('opp', oi)
    const transformed = !!m.transform
    const base = transformed ? fullRanges() : (m.speedSp ?? fullRanges())
    const p = withPending ? pendingSpeedObservation() : null
    const ranges =
      p && p.oi === oi ? narrowRanges(base, p.base, p.env, p.mySpeed, p.oppAtLeast) : base
    if (!m.itemKnown) return ranges
    const scarf = oppItemOf(oi) === 'choicescarf'
    const out = { ...ranges }
    for (const band of SPEED_BANDS) if (band.scarf !== scarf) out[band.key] = null
    return out
  }

  // ── 선후공 판정 (스피드) ─────────────
  // 내 mi 와 상대 oi 가 같은 우선도로 기술을 쓸 때, 상대 스피드 범위(선후공 관찰·확정 도구로 좁힌 것)를 지금 조건
  // (랭크·마비·순풍·날씨·필드·이번 턴 메가진화)으로 환산해 내 스피드와 비교. 트릭룸이면 느린 쪽이 먼저.
  //   first: 'mine' | 'opp' = 먼저 행동 확정, 'tie' = 반드시 동속(무작위), null = 범위가 겹쳐 모름 (화면은 본 순서를 입력받고, 적용은 범위 가운데 스피드로)
  //   tiePossible: 동속일 수도 있음 (그러면 무작위)
  //   random: 선제공격손톱(상대 도구 미확정이면 가능)·퀵드로로 순서가 바뀔 수 있음
  //   선공하수(sableye 등)는 다루지 않음 → null
  const speedOrder = (
    mi: number,
    oi: number,
    megaMine?: boolean,
    megaOpp?: boolean,
    winds: Winds = NO_WINDS,
  ) => {
    const s = state.value!
    const se = speedEnvOf(oi, megaOpp, winds)
    const r = resolveAt('opp', oi, megaOpp)
    const mr = resolveAt('mine', mi, megaMine)
    if (!se || !r || !mr) return null
    const om = mon('opp', oi)
    const abilities =
      r.isMega || r.transformedFrom || om.abilityKnown
        ? [r.ability]
        : [...new Set(r.base.abilities)]
    if (abilities.includes('stall') || mr.ability === 'stall') return null
    // 관찰이 한 번도 없으면 스피드 하락 성격도 가능하다고 본다
    const span = oppSpeedSpan(
      se.base,
      speedRangesOf(oi, false),
      se.env,
      abilities,
      !om.speedSp && se.env.fixedStat == null,
    )
    if (!span) return null
    const my = speedOf('mine', mi, megaMine, undefined, winds)
    const c = compareSpeed(my, span)
    const tr = !!s.rooms.trickroom
    const first =
      c.faster === 'mine' || c.faster === 'opp'
        ? (c.faster === 'mine') !== tr
          ? ('mine' as const)
          : ('opp' as const)
        : c.faster
    const itemsOn = !s.rooms.magicroom
    const mm = mon('mine', mi)
    // 선제공격손톱·퀵드로는 가진 쪽을 먼저 움직이게만 함 → 순서가 정해졌으면 나중에 움직일 쪽만 본다
    const oppCan =
      (itemsOn &&
        ((!om.itemKnown && !om.itemGone) || (oppItemOf(oi) === 'quickclaw' && !om.itemGone))) ||
      abilities.includes('quickdraw')
    const mineCan =
      (itemsOn && mr.slot.item === 'quickclaw' && !mm.itemGone) || mr.ability === 'quickdraw'
    const random = first === 'mine' ? oppCan : first === 'opp' ? mineCan : oppCan || mineCan
    return { first, tiePossible: c.tiePossible, random, mySpeed: my, span }
  }

  // 더블: 이번 턴 이 행동보다 먼저 같은 상대 칸(k)을 때리는 같은 편 행동의 데미지 합 (대타가 받은 건 제외)
  const earlierDamage = (side: BattleSide, slot: number, k: number) => {
    const order = turnOrder()
    const me = order.findIndex((e) => e.side === side && e.slot === slot)
    const foe = foeOf(side)
    const ti = state.value!.sides[foe].active[k]
    if (me < 0 || ti == null) return 0
    let sum = 0
    for (const e of order.slice(0, me)) {
      if (e.side !== side) continue
      const a = state.value!.actions[side][e.slot]!
      if (a.kind !== 'move' || a.missed || guarded(side, e.slot, foe, k, order)) continue
      if (behindSub(side, e.idx, foe, ti, a.move)) continue
      if (a.target === k) sum += a.amount || 0
      else if (hitsBoth(side, e.slot, order)) sum += a.amount2 || 0
    }
    return sum
  }

  // side 의 slot 행동이 이번 턴 기술 순서상 foe 의 tIdx 보다 먼저인가 (풀죽음은 아직 행동하지 않은 상대에게만)
  const actsBefore = (side: BattleSide, slot: number, foe: BattleSide, tIdx: number) => {
    const order = turnOrder()
    const me = order.findIndex((e) => e.side === side && e.slot === slot)
    const them = order.findIndex((e) => e.side === foe && e.idx === tIdx)
    return me >= 0 && them > me
  }

  return {
    speedOf,
    movePriority,
    turnMega,
    turnOrder,
    runInOrder,
    stoppedBefore,
    raiseGuard,
    hitsBoth,
    guardOf,
    guarded,
    allGuarded,
    pairOrder,
    standingAt,
    hitTarget,
    immuneIdx,
    pivotFails,
    actionOpts,
    formAtHit,
    turnStateBefore,
    withTurnState,
    fieldWithTurnState,
    speedEnvOf,
    pendingSpeedObservation,
    speedRangesOf,
    speedOrder,
    earlierDamage,
    actsBefore,
  }
}

export type BattleOrder = ReturnType<typeof createOrder>
