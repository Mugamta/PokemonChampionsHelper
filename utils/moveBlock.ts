// utils/moveBlock.ts
// 변화기·상태이상이 통하지 않는 조건 (순수 계산). 배틀 턴 적용·행동 예상·추천 플레이가 같이 쓴다.
// 공격기의 무효는 damage.ts (typeEffectiveness / priorityBlock) 에서 판정한다.

import {
  FOE_TARGETS,
  STATUS_ABILITY_IMMUNE,
  STATUS_TYPE_IMMUNE,
  SUB_PIERCE_ABILITIES,
} from './battleState'
import { isGrounded, priorityBlock, type Combatant, type FieldState } from './damage'
import type { Move, RankKey, Status, TypeId } from './types'

// ── 타입 흡수 특성 ─────────────
// 그 타입 기술(변화기 포함)을 무효로 하고: heal = 최대 HP 1/4 회복 / boost = 능력 +1 / flashFire = 불꽃 기술 1.5배
export const TYPE_ABSORB: Record<
  string,
  { type: TypeId; heal?: true; boost?: RankKey; flashFire?: true }
> = {
  voltabsorb: { type: 'electric', heal: true },
  lightningrod: { type: 'electric', boost: 'spa' },
  motordrive: { type: 'electric', boost: 'spe' },
  waterabsorb: { type: 'water', heal: true },
  dryskin: { type: 'water', heal: true },
  stormdrain: { type: 'water', boost: 'spa' },
  sapsipper: { type: 'grass', boost: 'atk' },
  eartheater: { type: 'ground', heal: true },
  flashfire: { type: 'fire', flashFire: true },
}

// ── 변화기 ─────────────
// 상대 포켓몬 한 마리에게 거는 변화기인가 (상대 필드 전체에 까는 설치기·모두에게 쓰는 기술은 아님)
export const targetsFoe = (move: Move) => move.target !== 'foeSide' && FOE_TARGETS.has(move.target)

// 변화기가 target 에게 통하지 않는 이유 ('' = 통함): 특성 id / 'dark'(짓궂은마음 → 악) / 'grass'(가루 → 풀) /
//   'ground'(전기자석파 → 땅) / 도구 id / 'psychicterrain'. 매직미러(반사)·대타는 부르는 쪽에서 따로 본다
export function statusMoveBlock(
  move: Move,
  user: Combatant,
  target: Combatant,
  field: FieldState,
): string {
  if (move.category !== 'status' || !targetsFoe(move)) return ''
  // 저주는 고스트 타입이 쓸 때만 상대에게 건다
  if (move.id === 'curse' && !user.species.types.includes('ghost')) return ''
  const ab = user.ability === 'moldbreaker' ? '' : target.ability
  const types = target.species.types
  if (ab === 'goodasgold') return ab
  if (TYPE_ABSORB[ab]?.type === move.type) return ab
  if (ab === 'soundproof' && move.flags.includes('sound')) return ab
  const guard = priorityBlock(move, user, target, field)
  if (guard) return guard
  if (move.id === 'thunderwave' && types.includes('ground')) return 'ground'
  if (move.flags.includes('powder')) {
    if (types.includes('grass')) return 'grass'
    if (ab === 'overcoat') return ab
    if (target.item === 'safetygoggles') return target.item
  }
  if (user.ability === 'prankster' && types.includes('dark')) return 'dark'
  return ''
}

// ── 대타 · 강제 교체 ─────────────
// 대타를 통과하는가: 대타를 무시하는 기술(소리 기술·날려버리기 등) / 쓰는 쪽 특성이 틈새포착 등
export const hitsThroughSub = (move: Move | null | undefined, ability: string) =>
  !!move?.flags.includes('bypasssub') || SUB_PIERCE_ABILITIES.has(ability)

// 강제로 교체되지 않는 특성 (틀깨기면 무시)
const DRAG_IMMUNE = new Set(['suctioncups', 'guarddog'])
// 강제 교체 기술(FORCE_MOVES)에 맞아도 교체되지 않는 이유 ('' = 교체됨):
//   'substitute'(대타가 대신 맞음) / 'ingrain'(뿌리박기 — 틀깨기도 못 뚫음) / 특성 id(흡반·파수견)
export function dragBlock(
  move: Move,
  userAbility: string,
  target: { ability: string; sub: boolean; rooted: boolean },
): string {
  if (target.sub && !hitsThroughSub(move, userAbility)) return 'substitute'
  if (target.rooted) return 'ingrain'
  return userAbility !== 'moldbreaker' && DRAG_IMMUNE.has(target.ability) ? target.ability : ''
}

// ── 상태이상 ─────────────
// 포켓몬 자신·날씨·필드 때문에 이 상태이상에 걸리지 않는가 (이미 걸린 상태이상·신비의부적·아군 특성·소란은 부르는 쪽에서).
//   by: 건 쪽. 부식이면 강철·독 타입도 독에 걸리고, 틀깨기면 특성을 무시 (면역 특성은 걸려도 바로 나으므로 그대로 무효)
export function statusImmune(
  status: Exclude<Status, ''>,
  target: Combatant,
  field: FieldState,
  by?: Combatant | null,
): boolean {
  const poison = status === 'psn' || status === 'tox'
  const typeImmune = STATUS_TYPE_IMMUNE[status]?.some((t) =>
    target.species.types.includes(t as TypeId),
  )
  if (typeImmune && !(poison && by?.ability === 'corrosion')) return true
  if (STATUS_ABILITY_IMMUNE[status]?.includes(target.ability) || target.ability === 'comatose')
    return true
  const sunny = field.weather === 'sun' || field.weather === 'harshsun'
  if (status === 'frz' && sunny) return true
  if (by?.ability !== 'moldbreaker') {
    if (target.ability === 'purifyingsalt') return true
    if (target.ability === 'leafguard' && sunny) return true
  }
  return (
    !!isGrounded(target, field) &&
    (field.terrain === 'misty' || (field.terrain === 'electric' && status === 'slp'))
  )
}

// ── 특수 상태 ─────────────
// 아로마베일(자신·아군)이 막는 특수 상태
export const AROMA_VEIL_BLOCKS = new Set([
  'attract',
  'disable',
  'encore',
  'healblock',
  'taunt',
  'torment',
])
