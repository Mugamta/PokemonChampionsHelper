// composables/useDocText.ts
// 도움말·사용 방법·소개 화면의 문구(i18n)를 항목 목록으로 읽기.
//   entries(key): [{ h: 이름표, p: [짧은 줄] }] / lines(key): [짧은 줄]  (형식은 utils/guideText.ts)

import type { GuideEntry } from '~/utils/guideText'

export function useDocText() {
  const { tm, rt } = useI18n()
  const lines = (key: string): string[] => {
    const v = tm(key) as unknown
    return Array.isArray(v) ? v.map((m) => rt(m)) : []
  }
  const entries = (key: string): GuideEntry[] => {
    const v = tm(key) as unknown
    const list = Array.isArray(v) ? v : v && typeof v === 'object' && 'h' in v ? [v] : []
    return list.map((e) => ({ h: rt(e.h), p: (e.p ?? []).map((m: string) => rt(m)) }))
  }
  return { lines, entries }
}
