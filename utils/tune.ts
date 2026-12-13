// utils/tune.ts
// 세부조정 화면(/tune): 내 포켓몬 하나를 사용률 상위 포켓몬들(가장 많이 쓴 배치)과 견주어 본다.
// 여기서는 상대의 주력기 고르기, 데미지 칸의 KO 판정 분류·비교·집계만 (데미지 계산은 useTeamCalc().cell)

import type { UsageSet } from './autoSet'
import type { KoInfo } from './ko'
import type { Move } from './types'

// ── 기준 ─────────────
export const TUNE_TOP_N = 100 // 사용률 상위 몇 마리와 견주나
export const MAIN_MOVE_SHARE = 0.33 // 주력기: 채용률이 이 이상인 공격기

// ── 주력기 ─────────────
export interface MainMove {
  id: string
  share: number // 채용률 (0~1)
}

// 통계의 기술 채용률(moveUsage, 없으면 moves + moveShare)에서 채용률 MAIN_MOVE_SHARE 이상인 공격기, 많이 쓴 순
export function mainMoves(
  u: UsageSet | undefined,
  moves: Record<string, Move>,
  threshold = MAIN_MOVE_SHARE,
): MainMove[] {
  if (!u) return []
  const shares: [string, number][] = u.moveUsage
    ? Object.entries(u.moveUsage)
    : u.moves.map((id, i) => [id, u.moveShare?.[i] ?? 0])
  return shares
    .filter(([id, v]) => v >= threshold && moves[id] && moves[id].category !== 'status')
    .sort((a, b) => b[1] - a[1])
    .map(([id, share]) => ({ id, share }))
}

// ── KO 판정 ─────────────
// 데미지 칸(useTeamCalc Cell)에서 쓰는 부분만
export interface KoCell {
  ko: KoInfo | null // 단타: 확정/난수 N타 (난수만)
  koHit: { best: number; worst: number | null } | null // 연속기: 한 번 써서 몇 타째 KO (최대 난수 / 최소 난수)
  hits: { min: number; max: number } | null // 연속기 타수
  koReal: number | null // 명중·급소까지 넣은 KO 확률(%) — 연속기는 koRealUses 번 써서
  koRealUses: number
  immune: boolean
  pctMax: number
}

// 몇 번 써서 쓰러뜨리나: hits 번, sure = 확정, percent = 그 횟수 안에 쓰러뜨릴 확률(%)
// 단타 = 난수만 본 확정/난수 N타 (화면의 데미지 칸과 같음).
// 연속기 = 한 번에 가장 적게 맞고 가장 낮은 난수여도 쓰러지면 확정 1타, 한 번에 쓰러뜨릴 수 있으면 난수 1타,
// 아니면 처음 쓰러뜨릴 수 있는 사용 횟수의 난수 (확률은 타수·급소·명중 포함 koReal).
// 4번 안에 못 쓰러뜨리거나 무효면 null
export interface KoClass {
  hits: number
  sure: boolean
  percent: number
}
export function koClass(c: KoCell | null | undefined): KoClass | null {
  if (!c || c.immune) return null
  if (c.hits) {
    if (c.koHit) {
      const sure = c.koHit.worst != null && c.hits.min >= c.koHit.worst
      return { hits: 1, sure, percent: sure ? 100 : (c.koReal ?? 0) }
    }
    return c.koReal ? { hits: c.koRealUses, sure: false, percent: c.koReal } : null
  }
  if (!c.ko) return null
  return { hits: c.ko.hits, sure: c.ko.guaranteed, percent: c.ko.guaranteed ? 100 : c.ko.percent }
}

// 더 강한 결과가 앞으로 (적은 횟수 → 확정 → 확률 높은 순 → 데미지 큰 순). 정렬 비교 함수
export function compareKo(a: KoCell | null | undefined, b: KoCell | null | undefined): number {
  const ka = koClass(a)
  const kb = koClass(b)
  const ha = ka?.hits ?? 99
  const hb = kb?.hits ?? 99
  if (ha !== hb) return ha - hb
  if (ka && kb) {
    if (ka.sure !== kb.sure) return ka.sure ? -1 : 1
    if (ka.percent !== kb.percent) return kb.percent - ka.percent
  }
  return (b?.immune ? 0 : (b?.pctMax ?? 0)) - (a?.immune ? 0 : (a?.pctMax ?? 0))
}

// 가장 강한 칸 (없으면 null)
export function strongest<T extends KoCell>(cells: readonly (T | null | undefined)[]): T | null {
  let best: T | null = null
  for (const c of cells) if (c && (!best || compareKo(c, best) < 0)) best = c
  return best
}

// ── 집계 ─────────────
// 확정 1타 / 난수 1타 / 확정 2타 / 난수 2타 / 3타 이상 / 4타 안에 못 잡음
export const KO_BUCKETS = ['sure1', 'chance1', 'sure2', 'chance2', 'more', 'none'] as const
export type KoBucket = (typeof KO_BUCKETS)[number]
export function koBucket(c: KoCell | null | undefined): KoBucket {
  const k = koClass(c)
  if (!k) return 'none'
  if (k.hits === 1) return k.sure ? 'sure1' : 'chance1'
  if (k.hits === 2) return k.sure ? 'sure2' : 'chance2'
  return 'more'
}
export function countBuckets(
  cells: readonly (KoCell | null | undefined)[],
): Record<KoBucket, number> {
  const out = Object.fromEntries(KO_BUCKETS.map((b) => [b, 0])) as Record<KoBucket, number>
  for (const c of cells) out[koBucket(c)]++
  return out
}
