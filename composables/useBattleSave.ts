// composables/useBattleSave.ts
// 배틀 상태 자동 저장: localStorage 'pch-battle-{single|double}'. 새로고침하거나 휴대폰이 탭을 내려도 이어서 할 수 있게.
// 입력할 때마다 상태 전체를 쓰지 않도록 잠깐 모았다가 저장하고, 화면을 떠날 때는 바로 저장한다.

import type { Ref } from 'vue'
import type { BattleMode } from '~/composables/useEntry'
import type { BattleState } from '~/utils/battleState'
import { packBattle, unpackBattle } from '~/utils/battleSave'

const SAVE_DELAY = 300
const hydrated: Record<BattleMode, boolean> = { single: false, double: false }

export function useBattleSave(mode: BattleMode, state: Ref<BattleState | null>) {
  if (!import.meta.client || hydrated[mode]) return
  hydrated[mode] = true
  const key = `pch-battle-${mode}`
  try {
    state.value ??= unpackBattle(localStorage.getItem(key), mode === 'single' ? 1 : 2)
  } catch {
    // 저장소 차단은 무시
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    try {
      if (state.value) localStorage.setItem(key, packBattle(state.value))
      else localStorage.removeItem(key)
    } catch {
      // 저장 실패(용량 초과/차단)는 무시
    }
  }
  // 배틀 화면을 떠나도 계속 저장되도록 컴포넌트와 분리
  effectScope(true).run(() =>
    watch(
      state,
      () => {
        timer ??= setTimeout(flush, SAVE_DELAY)
      },
      { deep: true },
    ),
  )
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
}
