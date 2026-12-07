// composables/useUsageSource.ts
// 사용률 통계 출처 선택 (포챔스 / Smogon). 앱 전체가 같이 쓴다 — 통계 화면·도감·첫 화면 TOP·파티 추천·
// 상대 자동 배치·VS·배틀 비율. 브라우저에 기억한다. 기본 = 포챔스 (실제 게임 랭크배틀, 매일 갱신)
//   champions: Pokémon Champions Battle Data (상위 10개 목록 + 순위만, 채용률·사용 수·대면 없음)
//   smogon: Smogon 월별 통계 (Pokémon Showdown)

import type { UsageSource } from '~/utils/autoSet'

const KEY = 'pch_usage_source'
let hydrated = false

export function useUsageSource() {
  const source = useState<UsageSource>('usage-source', () => 'champions')
  if (import.meta.client && !hydrated) {
    hydrated = true
    try {
      const v = localStorage.getItem(KEY)
      if (v === 'champions' || v === 'smogon') source.value = v
    } catch {
      // 저장소 차단
    }
    watch(source, (v) => {
      try {
        localStorage.setItem(KEY, v)
      } catch {
        // 저장 실패 무시
      }
    })
  }
  return source
}

// ── 화면 문구 ─────────────
// 출처마다 다른 "자료 시점"·"많이 쓴 정도" 문구. Smogon = 'YYYY-MM' · 사용 N회, 포챔스 = 'M9 시즌 12/07' · N위
export function useUsageLabel() {
  const { t } = useI18n()
  const mmdd = (date: string) => date.slice(5).replace('-', '/')
  // 자료 시점 (표의 출처 정보 — month 만 있으면 Smogon)
  const basis = (meta: { month: string; season?: string; date?: string } | null | undefined) =>
    !meta
      ? ''
      : meta.season
        ? t('usage.champBasis', { season: meta.season, date: meta.date ? mmdd(meta.date) : '' })
        : meta.month
  // 많이 쓴 정도: 사용 수(Smogon) 또는 순위(포챔스)
  const amount = (u: { count?: number; rank?: number } | null | undefined) =>
    u?.count != null
      ? t('usage.countN', { n: u.count.toLocaleString() })
      : u?.rank != null
        ? t('usage.rankN', { n: u.rank })
        : ''
  // 통계 화면·도감의 기간 이름: Smogon 시즌(레귤레이션 합산) / Smogon 달 / 포챔스 시즌
  const periodLabel = (p: { reg: string; period: string; date?: string }) =>
    p.period === 'season'
      ? t('usageStats.season', { reg: p.reg })
      : p.date
        ? t('usageStats.champSeason', { season: p.period, reg: p.reg })
        : t('usageStats.month', { month: p.period, reg: p.reg })
  // 기간 범위: Smogon = 달 (여러 달이면 처음 ~ 끝), 포챔스 = 스냅숏 날짜
  const periodRange = (p: { months: string[]; date?: string }) =>
    p.date
      ? t('usageStats.asOf', { date: p.date.replace(/-/g, '/') })
      : p.months.length > 1
        ? `${p.months[0]} ~ ${p.months.at(-1)}`
        : (p.months[0] ?? '')
  return { basis, amount, mmdd, periodLabel, periodRange }
}
