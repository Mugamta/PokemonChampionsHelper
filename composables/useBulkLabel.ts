// composables/useBulkLabel.ts
// 파티·VS 화면의 내구 지수 표시: 값 + 값을 바꾼 특성·도구 설명 (마우스를 올리면 보임)

import type { Combatant } from '~/utils/damage'
import { bulkSources } from '~/utils/perfTable'

type Side = 'def' | 'spd'

export function useBulkLabel() {
  const { t } = useI18n()
  const gd = useGameData()
  return (c: Combatant | null, k: Side, value: (c: Combatant, k: Side) => number) => {
    if (!c) return { text: '0', by: undefined }
    const src = bulkSources(c, (x) => value(x, k))
    const names = [
      src.ability && gd.name('abilities', src.ability),
      src.item && gd.name('items', src.item),
    ].filter(Boolean)
    return {
      text: value(c, k).toLocaleString(),
      by: names.length ? t('stat.bulkBy', { by: names.join(' + ') }) : undefined,
    }
  }
}
