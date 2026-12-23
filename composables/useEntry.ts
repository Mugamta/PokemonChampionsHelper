// composables/useEntry.ts
// 선출 순서 (내 파티 인덱스 배열). 싱글 3마리 / 더블 4마리, 모드별로 따로 저장해서 서로 영향 없음.
// localStorage 'pch-entry-{mode}' 에 자동 저장 (새로고침해도 배틀을 이어갈 수 있게).

export type BattleMode = 'single' | 'double'
export const PICK_COUNT: Record<BattleMode, number> = { single: 3, double: 4 }

const hydrated: Record<BattleMode, boolean> = { single: false, double: false }

export function useEntry(mode: BattleMode) {
  const picks = useState<number[]>(`entry-${mode}`, () => [])
  const max = PICK_COUNT[mode]

  if (import.meta.client && !hydrated[mode]) {
    hydrated[mode] = true
    const key = `pch-entry-${mode}`
    const { slots } = useTeam('mine')
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
      // 그 사이 비운 슬롯은 뺀다
      if (Array.isArray(saved))
        picks.value = [...new Set<number>(saved)]
          .filter((i) => slots.value[i]?.species)
          .slice(0, max)
    } catch {
      // 저장소 차단·깨진 값은 무시
    }
    // 화면을 떠나도 계속 저장되도록 컴포넌트와 분리
    effectScope(true).run(() =>
      watch(
        picks,
        (v) => {
          try {
            localStorage.setItem(key, JSON.stringify(v))
          } catch {
            // 무시
          }
        },
        { deep: true },
      ),
    )
  }

  const toggle = (i: number) => {
    const at = picks.value.indexOf(i)
    if (at !== -1)
      picks.value.splice(at, 1) // 해제하면 뒤 순서가 당겨짐
    else if (picks.value.length < max) picks.value.push(i)
  }
  const order = (i: number) => {
    const at = picks.value.indexOf(i)
    return at === -1 ? null : at + 1
  }
  const isFull = computed(() => picks.value.length === max)

  return { picks, max, toggle, order, isFull }
}
