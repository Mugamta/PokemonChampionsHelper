// utils/guard.ts
// 방어 기술 (방어·판별·킹실드·니들가드·토치카 / 와이드가드·패스트가드) 이 공격을 막는지, 막았을 때 접촉 반응 (순수 계산).
// 버티기는 공격을 그대로 맞으므로 여기에 없다. 근거: Showdown onTryHit (checkMoveBypassesProtect) + champions 모드.

import { isSpreadMove, makesContact, priorityOf, SPREAD_TARGETS } from './damage'
import type { Combatant, FieldState } from './damage'
import type { Move } from './types'

// 접촉한 쪽에 생기는 것: 공격 −1 / 최대 HP 1/8 데미지 / 독
export type GuardReaction = 'atk' | 'damage' | 'psn'

// 자신을 지키는 기술 → 접촉 반응
const SELF_GUARDS: Record<string, GuardReaction | null> = {
  protect: null,
  detect: null,
  kingsshield: 'atk',
  spikyshield: 'damage',
  banefulbunker: 'psn',
}
// 자기 쪽 전체를 지키는 기술 (접촉 반응 없음)
const SIDE_GUARDS = new Set(['wideguard', 'quickguard'])
export const isSideGuard = (moveId: string) => SIDE_GUARDS.has(moveId)
export const isGuardMove = (moveId: string) => moveId in SELF_GUARDS || SIDE_GUARDS.has(moveId)

// 관통드릴·보이지않는주먹: 접촉 기술이 방어를 뚫고 1/4 데미지 (챔피언스)
const PIERCERS = new Set(['piercingdrill', 'unseenfist'])

// guardMove 를 쓴 상대에게 move 를 쓰면: 'block' = 막힘 / 'pierce' = 뚫고 1/4 데미지 / null = 이 방어와 상관없음
export function guardResult(
  guardMove: string,
  move: Move,
  attacker: Combatant,
  field: FieldState,
): 'block' | 'pierce' | null {
  // 페인트·고스트다이브·울부짖기 등은 막히지 않는다
  if (!isGuardMove(guardMove) || !move.flags.includes('protect')) return null
  const spread = SPREAD_TARGETS.includes(move.target) || isSpreadMove(move, { attacker, field })
  if (guardMove === 'wideguard' && !spread) return null
  if (guardMove === 'quickguard' && priorityOf(move, attacker, field) <= 0) return null
  if (guardMove === 'kingsshield' && move.category === 'status') return null
  return PIERCERS.has(attacker.ability) && makesContact(move, attacker.ability) ? 'pierce' : 'block'
}

// 막혔을 때 공격한 쪽에 생기는 것 (접촉 기술만)
export const guardReaction = (guardMove: string, move: Move, ability: string) =>
  makesContact(move, ability) ? (SELF_GUARDS[guardMove] ?? null) : null
