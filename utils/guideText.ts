// utils/guideText.ts
// 도움말 문구(i18n guide.*)의 형식: 이름표 + 짧은 줄 목록, 줄 안의 데이터 이름은 토큰으로 적는다.
//   [m:thunderwave] 기술 / [a:levitate] 특성 / [i:airballoon] 도구 / [t:fire] 타입
// 이름을 문구에 직접 쓰지 않아서 세 언어 모두 게임 데이터의 공식 이름이 나오고, 없는 이름은 테스트에서 걸린다
// (tests/guide.test.ts).

export type GuideKind = 'moves' | 'abilities' | 'items' | 'types'
export type GuideSegment = { text: string } | { kind: GuideKind; id: string }
export interface GuideEntry {
  h: string // 이름표
  p: string[] // 짧은 줄
}

const KINDS: Record<string, GuideKind> = { m: 'moves', a: 'abilities', i: 'items', t: 'types' }
const TOKEN = /\[([mait]):([a-z0-9]+)\]/g

export function parseGuideText(line: string): GuideSegment[] {
  const out: GuideSegment[] = []
  let last = 0
  for (const m of line.matchAll(TOKEN)) {
    if (m.index > last) out.push({ text: line.slice(last, m.index) })
    out.push({ kind: KINDS[m[1]!]!, id: m[2]! })
    last = m.index + m[0].length
  }
  if (last < line.length) out.push({ text: line.slice(last) })
  return out
}

// ── 표 (문구 없이 규칙으로 만드는 값) ─────────────
// 능력 랭크 배율: 공격·방어·특공·특방·스피드 = (2+n)/2, 명중·회피 = (3+n)/3 (음수면 뒤집음)
export const rankMult = (stage: number, base: 2 | 3) =>
  stage >= 0 ? (base + stage) / base : base / (base - stage)

// 우선도 표: 우선도가 0이 아닌 기술을 높은 순으로 묶음
export const priorityGroups = <T extends { priority: number }>(moves: T[]) => {
  const by = new Map<number, T[]>()
  for (const m of moves) if (m.priority) by.set(m.priority, [...(by.get(m.priority) ?? []), m])
  return [...by].sort(([a], [b]) => b - a).map(([priority, list]) => ({ priority, moves: list }))
}
