// 도움말·사용 방법·소개 문구 검사: 세 언어의 구조가 같고, 토큰([m:id] 등)의 이름이 게임 데이터에 있는지
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  parseGuideText,
  priorityGroups,
  rankMult,
  type GuideEntry,
  type GuideKind,
} from '~/utils/guideText'
import type { Move } from '~/utils/types'

const json = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8'))
const LANGS = ['ko', 'en', 'ja'] as const
const L = Object.fromEntries(LANGS.map((l) => [l, json(`i18n/locales/${l}.json`)]))
const DATA: Record<GuideKind, Record<string, unknown>> = {
  moves: json('public/data/moves.json'),
  abilities: json('public/data/abilities.json'),
  items: json('public/data/items.json'),
  types: json('public/data/types.json').chart,
}

interface Section {
  title: string
  intro?: string
  items: GuideEntry[]
}
const sections = (l: string) => L[l].guide.sec as Record<string, Section>
const tokens = (texts: string[]) =>
  texts
    .flatMap(parseGuideText)
    .flatMap((s) => ('id' in s ? [s.kind + ':' + s.id] : []))
    .sort()
// 언어별 문구 전부: 위치 → 그 자리의 줄들
const allTexts = (l: string) => {
  const out: Record<string, string[]> = {}
  for (const [id, s] of Object.entries(sections(l))) {
    out[id] = [s.intro ?? '']
    s.items.forEach((e, i) => (out[`${id}.${i}`] = [e.h, ...e.p]))
  }
  for (const k of ['typeNote', 'typeField'])
    for (const [ty, list] of Object.entries(L[l].guide[k] as Record<string, string[]>))
      out[`${k}.${ty}`] = list
  for (const k of ['flow', 'calc'])
    (L[l].help[k] as GuideEntry[]).forEach((e, i) => (out[`help.${k}.${i}`] = [e.h, ...e.p]))
  ;(L[l].about.sources as GuideEntry[]).forEach((e, i) => (out[`about.${i}`] = [e.h, ...e.p]))
  return out
}

describe('도움말 문구', () => {
  const ko = allTexts('ko')
  it.each(LANGS)('%s: 이름 토큰이 모두 게임 데이터에 있음', (l) => {
    const missing = Object.values(allTexts(l))
      .flatMap((v) => v.flatMap(parseGuideText))
      .flatMap((s) => ('id' in s && !DATA[s.kind][s.id] ? [s.kind + ':' + s.id] : []))
    expect(missing).toEqual([])
  })
  it.each(['en', 'ja'])('%s: 한국어와 섹션·항목·줄 수·이름이 같음', (l) => {
    const other = allTexts(l)
    expect(Object.keys(other)).toEqual(Object.keys(ko))
    for (const [k, v] of Object.entries(ko)) {
      expect([k, other[k]!.length]).toEqual([k, v.length])
      expect([k, tokens(other[k]!)]).toEqual([k, tokens(v)])
    }
  })
  // 잘못 쓴 토큰([x:..], 띄어쓰기 등)이 글자 그대로 나오지 않게
  it.each(LANGS)('%s: 해석되지 않은 대괄호가 없음', (l) => {
    for (const s of Object.values(allTexts(l)).flatMap((v) => v.flatMap(parseGuideText)))
      if ('text' in s) expect(s.text).not.toMatch(/[[\]]/)
  })
  // "본가와 다른 점"의 "없는 도구": 게임에 추가되면 이 검사가 실패한다 → 문구에서 뺄 것
  it('없는 도구로 적은 것이 실제로 데이터에 없음', () => {
    for (const id of [
      'heavydutyboots',
      'safetygoggles',
      'covertcloak',
      'clearamulet',
      'loadeddice',
      'eviolite',
      'ejectpack',
    ])
      expect(DATA.items[id]).toBeUndefined()
  })
})

describe('도움말 표', () => {
  it('토큰 해석', () => {
    expect(parseGuideText('안 걸림: [t:fire], [a:guts]')).toEqual([
      { text: '안 걸림: ' },
      { kind: 'types', id: 'fire' },
      { text: ', ' },
      { kind: 'abilities', id: 'guts' },
    ])
    expect(parseGuideText('글자만')).toEqual([{ text: '글자만' }])
  })
  it('랭크 배율', () => {
    expect([-6, -1, 0, 1, 6].map((n) => rankMult(n, 2))).toEqual([0.25, 2 / 3, 1, 1.5, 4])
    expect([-6, 0, 6].map((n) => rankMult(n, 3))).toEqual([1 / 3, 1, 3])
  })
  it('우선도 표: 높은 순, 0은 빠짐', () => {
    const g = priorityGroups(Object.values(DATA.moves) as Move[])
    const order = g.map((x) => x.priority)
    expect(order).toEqual([...order].sort((a, b) => b - a))
    expect(order).not.toContain(0)
    expect(g.at(-1)!.moves.map((m) => m.id)).toEqual(['trickroom'])
  })
})
