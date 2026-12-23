// utils/battleSave.ts
// 진행 중인 배틀을 저장할 문자열로 바꾸고 되살리기 (브라우저 저장은 composables/useBattleSave.ts).

import { newAction, newMon, type BattleSide, type BattleState } from '~/utils/battleState'

const VERSION = 1
// 되돌리기 기록은 한 단계가 상태 전체라 커서 최근 것만 저장한다 (저장소 용량)
export const SAVED_HISTORY = 10

export const packBattle = (s: BattleState) =>
  JSON.stringify({ v: VERSION, state: { ...s, history: s.history.slice(-SAVED_HISTORY) } })

// 저장분 → 상태. 형식이 다르거나 깨졌으면 null (새 배틀로 시작). n = 진영당 필드 칸 수
export function unpackBattle(raw: string | null, n: number): BattleState | null {
  if (!raw) return null
  try {
    const { v, state: s } = JSON.parse(raw) as { v: number; state: BattleState }
    if (v !== VERSION || typeof s.signature !== 'string' || !(s.turn >= 1)) return null
    if (!s.weather || !s.terrain || !s.rooms || !s.focus || !Array.isArray(s.history)) return null
    for (const side of ['mine', 'opp'] as BattleSide[]) {
      const sd = s.sides[side]
      if (!Array.isArray(sd.mons) || !Array.isArray(sd.revealed)) return null
      if (sd.active.length !== n || s.actions[side].length !== n) return null
      if (sd.active.some((i) => i != null && !sd.mons[i])) return null
      // 저장한 뒤 앱에 새로 생긴 필드는 기본값으로 채움
      sd.mons = sd.mons.map((m) => ({ ...newMon(0), ...m }))
      s.actions[side] = s.actions[side].map((a) => ({ ...newAction(), ...a }))
    }
    return s
  } catch {
    return null
  }
}
