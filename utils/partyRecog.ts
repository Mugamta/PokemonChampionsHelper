// 파티 요약 화면 인식 (게임의 박스 → 파티 요약 "능력" / "스테이터스" 탭 스크린샷 → 내 파티 6마리)
// 브라우저 API 없이 RGBA 픽셀 배열과 OCR 글자만 다루는 순수 계산. 이미지 디코딩·OCR 실행은 composables/useScreenRecog.ts.
//
// 화면: 보라 카드 6장 (2열 × 3줄, 순서 = 1 2 / 3 4 / 5 6), 위쪽에 탭 버튼(고른 탭 = 연두).
//   능력 탭      = 이름 · 성별/타입 아이콘 · 특성 · 도구 · 기술 4개
//   스테이터스 탭 = 이름 · 스탯 6개마다 실능치 + 능력 포인트 (성격은 스탯 이름 옆 화살표)
// 성격은 화살표를 읽지 않고 실능치·능력 포인트·종족값으로 역산한다 (OCR 이 숫자 하나를 틀려도 공식으로 걸러짐).

import type { Rect, Rgba } from './screenRecog'
import { nameRate, normalizeName, cleanOcrLine } from './screenRecog'
import { calcStat, SP_PER_STAT_MAX, SP_TOTAL_MAX } from './stats'
import { STAT_KEYS, type Gender, type Nature, type StatKey, type StatTable } from './types'

export type SummaryTab = 'ability' | 'status'

// ── 카드 찾기 ─────────────────────────────────────────────

// 카드 보라 (예: 124,110,182 / 146,127,202 / 158,142,206)
const isCard = (r: number, g: number, b: number) => b > 150 && b - r > 40 && b - g > 45 && r < 190
// 고른 탭 연두 (예: 190,230,40)
const isLime = (r: number, g: number, b: number) => g > 180 && r > 120 && b < 120 && g - b > 90

/** 참인 구간들 [시작, 끝) — gap 이하로 끊긴 곳은 이어 붙임 */
function runs(v: boolean[], gap: number): [number, number][] {
  const out: [number, number][] = []
  let s = -1
  let last = -1
  for (let i = 0; i < v.length; i++) {
    if (!v[i]) continue
    if (s < 0) s = i
    else if (i - last > gap + 1) {
      out.push([s, last + 1])
      s = i
    }
    last = i
  }
  if (s >= 0) out.push([s, last + 1])
  return out
}

/**
 * 카드 6장 (순서 = 화면의 1~6번). 못 찾으면 null.
 * 보라 픽셀이 많은 행의 덩어리 중 높이가 비슷한 가장 큰 3개 = 카드 3줄 (위쪽 제목 줄·탭은 낮아서 빠짐),
 * 각 줄에서 보라가 많은 열의 덩어리 중 가장 넓은 2개 = 왼쪽·오른쪽 카드.
 */
export function findCards(img: Rgba): Rect[] | null {
  const { width: W, height: H, data } = img
  const mask = new Uint8Array(W * H)
  const rowCount = new Array<number>(H).fill(0)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4
      if (isCard(data[k]!, data[k + 1]!, data[k + 2]!)) {
        mask[y * W + x] = 1
        rowCount[y]!++
      }
    }
  // 이름 줄은 흰 글자·밝은 띠 때문에 보라가 적다 → 낮은 문턱 + 틈 허용
  const bands = runs(
    rowCount.map((c) => c > W * 0.15),
    Math.round(H * 0.02),
  ).filter(([a, b]) => b - a > H * 0.08)
  if (bands.length < 3) return null
  const top3 = [...bands]
    .sort((p, q) => q[1] - q[0] - (p[1] - p[0]))
    .slice(0, 3)
    .sort((p, q) => p[0] - q[0])
  const hs = top3.map(([a, b]) => b - a)
  if (Math.max(...hs) > Math.min(...hs) * 1.35) return null

  const out: Rect[] = []
  for (const [y0, y1] of top3) {
    const h = y1 - y0
    const col = new Array<boolean>(W)
    for (let x = 0; x < W; x++) {
      let c = 0
      for (let y = y0; y < y1; y++) c += mask[y * W + x]!
      // 기술 앞 타입 아이콘 줄·글자가 많은 열도 보라가 15% 는 넘는다 (카드 사이 틈은 0)
      col[x] = c > h * 0.15
    }
    const cols = runs(col, Math.round(h * 0.06))
      .filter(([a, b]) => b - a > h * 2)
      .sort((p, q) => q[1] - q[0] - (p[1] - p[0]))
      .slice(0, 2)
      .sort((p, q) => p[0] - q[0])
    if (cols.length < 2) return null
    for (const [x0, x1] of cols) out.push({ x: x0, y: y0, w: x1 - x0, h })
  }
  // 카드 비율 (가로 ≈ 세로 × 4) 이 크게 다르면 다른 화면
  if (out.some((r) => r.w < r.h * 2.8 || r.w > r.h * 5.5)) return null
  return out
}

/** 고른 탭 (연두 버튼이 카드 가운데보다 왼쪽 = 능력, 오른쪽 = 스테이터스). 탭이 안 보이면 null */
export function summaryTab(img: Rgba, cards: Rect[]): SummaryTab | null {
  const { width: W, data } = img
  const c0 = cards[0]!
  const c1 = cards[1]!
  const y0 = Math.max(0, Math.round(c0.y - c0.h * 0.5))
  const y1 = Math.max(0, Math.round(c0.y - c0.h * 0.05))
  const mid = (c0.x + c1.x + c1.w) / 2
  let n = 0
  let sx = 0
  for (let y = y0; y < y1; y++)
    for (let x = c0.x; x < c1.x + c1.w; x++) {
      const k = (y * W + x) * 4
      if (isLime(data[k]!, data[k + 1]!, data[k + 2]!)) {
        n++
        sx += x
      }
    }
  if (n < c0.h * c0.h * 0.05) return null
  return sx / n < mid ? 'ability' : 'status'
}

// ── 카드 안 글자 위치 (카드 기준 비율, 폰 캡처 2556×1179 에서 잰 값) ─────────────

const at = (c: Rect, x0: number, y0: number, x1: number, y1: number): Rect => ({
  x: c.x + c.w * x0,
  y: c.y + c.h * y0,
  w: c.w * (x1 - x0),
  h: c.h * (y1 - y0),
})

export const nameRect = (c: Rect) => at(c, 0.105, 0.03, 0.42, 0.25)

export function abilityRects(c: Rect): { ability: Rect; item: Rect; moves: Rect[] } {
  const moveRows: [number, number][] = [
    [0.03, 0.25],
    [0.275, 0.49],
    [0.51, 0.72],
    [0.745, 0.96],
  ]
  return {
    ability: at(c, 0.115, 0.28, 0.55, 0.49),
    item: at(c, 0.115, 0.52, 0.55, 0.74),
    moves: moveRows.map(([a, b]) => at(c, 0.665, a, 0.99, b)),
  }
}

/** 스테이터스 탭: 스탯마다 실능치 / 능력 포인트 숫자 칸 (왼쪽 열 HP·공격·방어, 오른쪽 열 특공·특방·스피드) */
export function statusRects(c: Rect): Record<StatKey, { value: Rect; sp: Rect }> {
  const rows: [number, number][] = [
    [0.28, 0.48],
    [0.51, 0.71],
    [0.745, 0.945],
  ]
  const cell = (k: number, right: boolean) => {
    const [a, b] = rows[k]!
    return right
      ? { value: at(c, 0.755, a, 0.84, b), sp: at(c, 0.885, a, 0.95, b) }
      : { value: at(c, 0.255, a, 0.36, b), sp: at(c, 0.425, a, 0.49, b) }
  }
  return {
    hp: cell(0, false),
    atk: cell(1, false),
    def: cell(2, false),
    spa: cell(0, true),
    spd: cell(1, true),
    spe: cell(2, true),
  }
}

/**
 * 이름 오른쪽 첫 아이콘의 색: 파랑 = ♂, 빨강 = ♀.
 * 성별이 없는 종은 이 자리가 타입 아이콘이므로, 성별을 고를 수 있는 종에서만 쓸 것.
 */
export function cardGender(img: Rgba, c: Rect): Gender {
  const r = at(c, 0.425, 0.05, 0.472, 0.22)
  const { width: W, data } = img
  let blue = 0
  let red = 0
  let n = 0
  for (let y = Math.round(r.y); y < Math.round(r.y + r.h); y++)
    for (let x = Math.round(r.x); x < Math.round(r.x + r.w); x++) {
      const k = (y * W + x) * 4
      const R = data[k]!
      const G = data[k + 1]!
      const B = data[k + 2]!
      n++
      if (B > 150 && B - R > 70 && B - G > 30) blue++
      else if (R > 150 && R - G > 80 && R - B > 40) red++
    }
  if (!n) return ''
  if (red > n * 0.15 && red > blue) return 'F'
  if (blue > n * 0.3) return 'M'
  return ''
}

/**
 * OCR 입력: 이 화면의 글자는 흰색 → RGB 중 가장 작은 값(흰 글자만 높고, 보라 바탕·주황 막대·타입 색은 낮음)을
 * "밝은 바탕 + 검은 글자"로 늘인다. 카드 구석의 옅은 번호(1~6)도 거의 지워진다.
 */
export function whiteTextPrep(img: Rgba): Uint8ClampedArray {
  const n = img.width * img.height
  const out = new Uint8ClampedArray(n * 4)
  for (let k = 0; k < n; k++) {
    const m = Math.min(img.data[k * 4]!, img.data[k * 4 + 1]!, img.data[k * 4 + 2]!)
    const v = 255 - Math.max(0, Math.min(255, ((m - 150) * 255) / 80))
    out[k * 4] = out[k * 4 + 1] = out[k * 4 + 2] = v
    out[k * 4 + 3] = 255
  }
  return out
}

/** OCR 숫자 글자 → 정수 (숫자가 없으면 null) */
export function parseNumber(text: string): number | null {
  const d = text.replace(/[^0-9]/g, '')
  return d ? Number(d) : null
}

// ── 실능치 → 성격 · 능력 포인트 ─────────────────────────────────────────────

export interface StatRead {
  value: number | null
  sp: number | null
}
export interface StatSolve {
  nature: string
  sp: StatTable
  /** 0 = 모든 숫자가 공식과 맞음. 클수록 OCR 숫자와 어긋남 */
  cost: number
}

/**
 * 종족값 + 화면의 실능치·능력 포인트 → 가장 잘 맞는 성격과 능력 포인트.
 * 성격마다: 스탯별로 실능치를 만드는 능력 포인트(0~32) 중 화면의 포인트와 같은 것 (없으면 가장 가까운 것, 비용 1),
 * 실능치를 만들 수 있는 포인트가 아예 없으면 비용 3, 합계가 66 을 넘으면 비용 2. 비용이 가장 낮은 성격.
 * 동점이면 natures 순서상 앞의 것 (무보정 성격이 여럿 맞으면 첫 번째).
 */
export function solveStats(
  base: StatTable,
  read: Partial<Record<StatKey, StatRead>>,
  natures: Nature[],
): StatSolve {
  let best: StatSolve | null = null
  for (const nature of natures) {
    let cost = 0
    const sp = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 } as StatTable
    for (const k of STAT_KEYS) {
      const r = read[k]
      const want = r?.sp ?? null
      if (r?.value == null) {
        sp[k] = want != null && want <= SP_PER_STAT_MAX ? want : 0
        if (want == null) cost += 0.5
        continue
      }
      const ok: number[] = []
      for (let s = 0; s <= SP_PER_STAT_MAX; s++)
        if (calcStat(k, base[k], s, nature) === r.value) ok.push(s)
      if (!ok.length) {
        cost += 3
        sp[k] = want != null && want <= SP_PER_STAT_MAX ? want : 0
      } else if (want != null && ok.includes(want)) sp[k] = want
      else {
        cost += 1
        sp[k] =
          want == null
            ? ok[0]!
            : ok.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a))
      }
    }
    if (STAT_KEYS.reduce((s, k) => s + sp[k], 0) > SP_TOTAL_MAX) cost += 2
    if (!best || cost < best.cost) best = { nature: nature.id, sp, cost }
  }
  return best!
}

// ── 읽은 글자 → id ─────────────────────────────────────────────

/** 글자와 가장 가까운 이름의 id 들과 틀린 비율 (동점이면 전부) */
export function closest(
  text: string,
  entries: [string, string][],
): { ids: string[]; rate: number } {
  const q = cleanOcrLine(text)
  if (!normalizeName(q)) return { ids: [], rate: 1 }
  let ids: string[] = []
  let rate = Infinity
  for (const [id, nm] of entries) {
    const r = nameRate(q, nm)
    if (r < rate - 1e-9) {
      rate = r
      ids = [id]
    } else if (Math.abs(r - rate) < 1e-9) ids.push(id)
  }
  return { ids, rate }
}

/** 카드 하나에서 읽은 글자 (탭에 없는 칸은 빈 값) */
export interface CardRead {
  nameText: string
  gender: Gender
  abilityText?: string
  itemText?: string
  moveTexts?: string[]
  stats?: Partial<Record<StatKey, StatRead>>
}
export interface SummaryRead {
  tab: SummaryTab
  cards: CardRead[]
  /** 카드 이름 부분을 잘라 낸 그림 (data URL, 결과 확인용) */
  crops: string[]
}

export interface PartyRecogContext {
  /** 고를 수 있는 종 (원종 + 폼, 메가·배틀 폼 제외) */
  speciesIds: string[]
  pokemon: (id: string) => { stats: StatTable; abilities: string[]; gender?: string } | null
  learnset: (id: string) => string[]
  itemIds: string[]
  /** 메가스톤이면 그 스톤으로 메가진화하는 원종들 */
  megaStoneFor: (item: string) => string[]
  natures: Nature[]
  /** 게임 언어의 이름 */
  nameOf: (kind: 'pokemon' | 'abilities' | 'items' | 'moves', id: string) => string
}

export interface ResolvedMon {
  species: string
  /** 이름이 같은 다른 폼 (실능치로 못 가른 경우 고를 수 있게) */
  speciesAlts: string[]
  gender: Gender
  ability: string
  item: string
  moves: [string, string, string, string]
  nature: string
  sp: StatTable
  /** 스테이터스 탭을 읽었으면 역산 비용 (0 = 실능치와 모두 맞음), 안 읽었으면 null */
  statCost: number | null
  /** 확실하지 않은 칸 */
  unsure: ('species' | 'ability' | 'item' | 'moves' | 'stats')[]
}

const NAME_OK = 0.5 // 이름 글자가 이보다 많이 틀리면 못 읽은 것으로
const PICK_OK = 0.6 // 후보가 좁혀진 목록(특성·기술)에서는 조금 더 너그럽게

/**
 * 능력 탭 / 스테이터스 탭에서 읽은 글자 → 슬롯 값. 두 화면은 같은 파티라 카드 순서로 짝을 맞춘다.
 * 종: 이름 글자와 가장 가까운 종 (폼이 여럿이면 실능치가 맞는 폼), 특성: 그 종의 특성 중, 기술: 배우는 기술 중,
 * 도구: 전체 도구 중 (동점이면 그 종의 메가스톤), 성격·능력 포인트: solveStats.
 */
export function resolveParty(
  ability: SummaryRead | null,
  status: SummaryRead | null,
  ctx: PartyRecogContext,
): (ResolvedMon | null)[] {
  const speciesEntries = ctx.speciesIds.map(
    (id) => [id, ctx.nameOf('pokemon', id)] as [string, string],
  )
  const itemEntries = ctx.itemIds.map((id) => [id, ctx.nameOf('items', id)] as [string, string])
  const out: (ResolvedMon | null)[] = []
  for (let i = 0; i < 6; i++) {
    const a = ability?.cards[i]
    const s = status?.cards[i]
    if (!a && !s) {
      out.push(null)
      continue
    }
    const unsure: ResolvedMon['unsure'] = []
    // 종: 두 화면의 이름 중 더 잘 맞는 쪽
    let pick = { ids: [] as string[], rate: 1 }
    for (const t of [a?.nameText, s?.nameText]) {
      if (!t) continue
      const c = closest(t, speciesEntries)
      if (c.rate < pick.rate) pick = c
    }
    if (!pick.ids.length || pick.rate > NAME_OK) {
      out.push(null)
      continue
    }
    let species = pick.ids[0]!
    let solve: StatSolve | null = null
    if (s?.stats) {
      let bestCost = Infinity
      for (const id of pick.ids) {
        const p = ctx.pokemon(id)
        if (!p) continue
        const r = solveStats(p.stats, s.stats, ctx.natures)
        if (r.cost < bestCost) {
          bestCost = r.cost
          species = id
          solve = r
        }
      }
    }
    // 이름 글자가 조금 틀려도 실능치 6개가 그 종의 종족값과 모두 맞으면 확인된 것으로
    if (pick.rate > 0.25 && solve?.cost !== 0) unsure.push('species')
    const p = ctx.pokemon(species)!

    // 특성
    let abilityId = p.abilities[0] ?? ''
    if (a?.abilityText) {
      const c = closest(
        a.abilityText,
        p.abilities.map((id) => [id, ctx.nameOf('abilities', id)]),
      )
      if (c.ids.length && c.rate <= PICK_OK) abilityId = c.ids[0]!
      else unsure.push('ability')
    } else if (ability) unsure.push('ability')

    // 도구 (리자몽나이트 X/Y 처럼 동점이면 이 종의 메가스톤)
    let item = ''
    if (a?.itemText) {
      const c = closest(a.itemText, itemEntries)
      if (c.ids.length && c.rate <= NAME_OK) {
        item = c.ids.find((id) => ctx.megaStoneFor(id).includes(species)) ?? c.ids[0]!
        if (c.ids.length > 1 && !ctx.megaStoneFor(item).includes(species)) unsure.push('item')
      } else if (normalizeName(cleanOcrLine(a.itemText))) unsure.push('item')
    }

    // 기술 (배우는 기술 중, 겹치지 않게)
    const moves: [string, string, string, string] = ['', '', '', '']
    if (a?.moveTexts) {
      const learn = ctx
        .learnset(species)
        .map((id) => [id, ctx.nameOf('moves', id)] as [string, string])
      let missed = false
      a.moveTexts.slice(0, 4).forEach((t, k) => {
        if (!normalizeName(cleanOcrLine(t))) return
        const c = closest(
          t,
          learn.filter(([id]) => !moves.includes(id)),
        )
        if (c.ids.length && c.rate <= PICK_OK) moves[k] = c.ids[0]!
        else missed = true
      })
      if (missed) unsure.push('moves')
    }

    // 성격·능력 포인트
    if (s?.stats && !solve) solve = solveStats(p.stats, s.stats, ctx.natures)
    if (solve && solve.cost > 0) unsure.push('stats')

    out.push({
      species,
      speciesAlts: pick.ids.length > 1 ? pick.ids : [],
      gender: p.gender ? '' : a?.gender || s?.gender || '',
      ability: abilityId,
      item,
      moves,
      nature: solve?.nature ?? 'serious',
      sp: solve?.sp ?? { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
      statCost: solve ? solve.cost : null,
      unsure,
    })
  }
  return out
}
