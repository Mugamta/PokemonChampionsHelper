// 화면 인식 (선출 화면 스크린샷 → 상대 6마리 / 내 6마리)
// 브라우저 API 없이 RGBA 픽셀 배열만 다루는 순수 계산. 이미지 디코딩·스프라이트 축소·OCR 은 composables/useScreenRecog.ts.
//
// 방법: 게임 선출 화면의 아이콘은 앱의 포켓몬 스프라이트(공식 메뉴 스프라이트)와 같은 그림이다.
// ① 색으로 칸(상대 = 진홍, 내 쪽 = 보라 / 고른 칸 연두)을 찾고
// ② 6칸이 공유하는 아이콘 크기·위치를 고른 뒤 (칸마다 따로 맞추면 엉뚱한 큰 스프라이트가 배경에 맞는다)
// ③ 스프라이트를 칸 바탕색 위에 합성해서 화면과 비교한다 (투명한 부분도 비교 → 윤곽·크기가 다른 포켓몬이 밀려남).

export interface Rgba {
  data: Uint8ClampedArray | Uint8Array
  width: number
  height: number
}
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export type RecogSide = 'opp' | 'mine'
/** size×size 로 줄인 스프라이트 (RGBA) */
export interface IconTemplate {
  id: string
  data: Uint8ClampedArray | Uint8Array
}
export interface IconGeometry {
  /** 칸 높이 대비 아이콘 한 변 */
  size: number
  /** 칸 기준 아이콘 중심 (칸 높이 단위, x 는 상대 = 왼쪽 끝 기준 / 내 쪽 = 오른쪽 끝 기준) */
  cx: number
  cy: number
}
export interface IconCandidate {
  id: string
  /** 픽셀당 색 차이 (RGB 거리, 낮을수록 비슷함) */
  score: number
}
export interface SlotMatch {
  panel: Rect
  icon: Rect
  candidates: IconCandidate[]
}

// ── 칸 색 ─────────────────────────────────────────────
// 상대 칸 = 진홍 (예: 137,3,55 / 169,10,34), 내 칸 = 보라 (105,90,220), 고른 칸 = 연두 (200,240,40)
const isOppPanel = (r: number, g: number, b: number) =>
  r > 85 && g < 45 && b < 120 && r - g > 70 && r > b * 1.3
const isMinePanel = (r: number, g: number, b: number) =>
  (b > 150 && r > 50 && r < 160 && g < b - 70 && r < b - 40) || // 보라
  (g > 190 && r > 140 && b < 130 && g > r) // 연두 (지금 고른 칸)

// 칸 안에서 아이콘 위치 (두 해상도·비율의 스크린샷에서 잰 값. 공통 배치 탐색의 출발점)
export const DEFAULT_GEOMETRY: Record<RecogSide, IconGeometry> = {
  opp: { size: 0.95, cx: 1.0, cy: 0.52 },
  mine: { size: 1.2, cx: 0.45, cy: 0.5 },
}

// ── ① 칸 찾기 ─────────────────────────────────────────────

/**
 * 한쪽 6칸의 위치. 못 찾으면 null.
 * 상대는 화면 오른쪽 절반, 내 쪽은 왼쪽 절반에서 칸 색이 많은 열 범위 → 그 범위에서 칸 색이 많은 행의 덩어리 6개.
 */
export function findPanels(img: Rgba, side: RecogSide): Rect[] | null {
  const { data, width: W, height: H } = img
  const test = side === 'opp' ? isOppPanel : isMinePanel
  const x0 = side === 'opp' ? Math.floor(W * 0.5) : 0
  const x1 = side === 'opp' ? W : Math.ceil(W * 0.5)
  const mask = new Uint8Array(W * H)
  const col = new Float64Array(W)
  for (let y = 0; y < H; y++)
    for (let x = x0; x < x1; x++) {
      const j = (y * W + x) * 4
      if (test(data[j]!, data[j + 1]!, data[j + 2]!)) {
        mask[y * W + x] = 1
        col[x]!++
      }
    }
  // 열: 칸 색이 화면 높이의 20% 이상인 열의 연속 범위 중 가장 넓은 것
  // (아이콘이 지나가는 열은 칸 색이 거의 없으므로 화면 폭 8% 이하의 틈은 이어 붙인다)
  const colRun = longestRun(col, x0, x1, H * 0.2, W * 0.08)
  if (!colRun || colRun[1] - colRun[0] < W * 0.05) return null
  const [cl, cr] = colRun
  // 행: 그 범위에서 칸 색 비율 20% 이상인 연속 행 덩어리
  const rowFrac = new Float64Array(H)
  for (let y = 0; y < H; y++) {
    let n = 0
    for (let x = cl; x < cr; x++) n += mask[y * W + x]!
    rowFrac[y] = n / (cr - cl)
  }
  const runs: [number, number][] = []
  let start = -1
  for (let y = 0; y <= H; y++) {
    const on = y < H && rowFrac[y]! >= 0.2
    if (on && start < 0) start = y
    if (!on && start >= 0) {
      if (y - start >= H * 0.04) runs.push([start, y])
      start = -1
    }
  }
  const six = pickSixPanels(runs)
  if (!six) return null
  // 6칸은 세로로 줄 맞춰 있으므로 좌우 끝은 6칸의 중앙값 (레이저 이펙트 등으로 한 칸만 길게 잡히는 것 방지)
  const edges = six.map(([top, bottom]) => panelEdges(img, side, top, bottom, cl, cr, x0, x1))
  const left = median(edges.map((e) => e[0]))
  const right = median(edges.map((e) => e[1]))
  return six.map(([top, bottom]) => ({ x: left, y: top, w: right - left, h: bottom - top }))
}

// 흰 테두리·사선 (내 칸의 양 끝)
const isLight = (r: number, g: number, b: number) => r > 170 && g > 160 && b > 200

/**
 * 칸 좌우 끝. 칸 높이 안에서 칸 색(+ 흰 테두리)이 20% 이상인 열을 칸으로 보고,
 * 열 범위 가운데에서 바깥으로 훑되 아이콘이 가린 구간(칸 높이의 0.8배까지)은 건너뛴다.
 */
function panelEdges(
  img: Rgba,
  side: RecogSide,
  top: number,
  bottom: number,
  cl: number,
  cr: number,
  x0: number,
  x1: number,
): [number, number] {
  const { data, width: W } = img
  const test = side === 'opp' ? isOppPanel : isMinePanel
  const h = bottom - top
  const on = (x: number) => {
    let n = 0
    for (let y = top; y < bottom; y++) {
      const j = (y * W + x) * 4
      const r = data[j]!
      const g = data[j + 1]!
      const b = data[j + 2]!
      if (test(r, g, b) || isLight(r, g, b)) n++
    }
    return n >= h * 0.2
  }
  const gap = Math.round(h * 0.8)
  const scan = (from: number, step: 1 | -1, lim: number) => {
    let edge = from
    let miss = 0
    for (let x = from; step > 0 ? x < lim : x >= lim; x += step) {
      if (on(x)) {
        edge = x
        miss = 0
      } else if (++miss > gap) break
    }
    return edge
  }
  const mid = Math.round((cl + cr) / 2)
  return [scan(mid, -1, x0), scan(mid, 1, x1) + 1]
}

function longestRun(
  arr: Float64Array,
  a: number,
  b: number,
  min: number,
  maxGap: number,
): [number, number] | null {
  const runs: [number, number][] = []
  let s = -1
  for (let i = a; i <= b; i++) {
    const on = i < b && arr[i]! >= min
    if (on && s < 0) s = i
    if (!on && s >= 0) {
      const last = runs[runs.length - 1]
      if (last && s - last[1] <= maxGap) last[1] = i
      else runs.push([s, i])
      s = -1
    }
  }
  let best: [number, number] | null = null
  for (const r of runs) if (!best || r[1] - r[0] > best[1] - best[0]) best = r
  return best
}

// 행 덩어리 중 높이·간격이 고른 연속 6개 (위아래의 이름 띠·"선택 완료" 띠를 빼기 위해)
function pickSixPanels(runs: [number, number][]): [number, number][] | null {
  if (runs.length < 6) return null
  let best: [number, number][] | null = null
  let bestCost = Infinity
  for (let i = 0; i + 6 <= runs.length; i++) {
    const g = runs.slice(i, i + 6)
    const hs = g.map(([a, b]) => b - a)
    const pitch = g.slice(1).map(([a], k) => a - g[k]![0])
    const spread = (v: number[]) => {
      const m = v.reduce((s, x) => s + x, 0) / v.length
      return Math.max(...v.map((x) => Math.abs(x - m))) / m
    }
    const cost = spread(hs) + spread(pitch)
    if (cost < bestCost) {
      bestCost = cost
      best = g
    }
  }
  return bestCost < 0.6 ? best : null
}

// ── ②③ 아이콘 비교 ─────────────────────────────────────────────

const CLAMP = 3 * 100 * 100 // 한 픽셀 차이 상한 (이펙트·글자에 가린 픽셀이 점수를 지배하지 않게)

/**
 * 아이콘 창(x0,y0,size)과 스프라이트를 바탕색 bg 위에 합성한 것의 평균 제곱 차.
 * clip 밖 픽셀은 세지 않는다 (내 쪽 아이콘은 칸보다 크게 그려지고 칸 밖이 잘린다).
 */
export function iconDiff(
  img: Rgba,
  tpl: Uint8ClampedArray | Uint8Array,
  size: number,
  x0: number,
  y0: number,
  bg: [number, number, number],
  clip: Rect,
): number {
  const { data, width: W, height: H } = img
  const xa = Math.max(0, x0, clip.x)
  const ya = Math.max(0, y0, clip.y)
  const xb = Math.min(W, x0 + size, clip.x + clip.w)
  const yb = Math.min(H, y0 + size, clip.y + clip.h)
  if (xb - xa < size * 0.5 || yb - ya < size * 0.5) return CLAMP
  let sum = 0
  for (let sy = ya; sy < yb; sy++) {
    const ty = sy - y0
    for (let sx = xa; sx < xb; sx++) {
      const i = (ty * size + (sx - x0)) * 4
      const a = tpl[i + 3]! / 255
      const j = (sy * W + sx) * 4
      const dr = a * tpl[i]! + (1 - a) * bg[0] - data[j]!
      const dg = a * tpl[i + 1]! + (1 - a) * bg[1] - data[j + 1]!
      const db = a * tpl[i + 2]! + (1 - a) * bg[2] - data[j + 2]!
      sum += Math.min(dr * dr + dg * dg + db * db, CLAMP)
    }
  }
  return sum / ((xb - xa) * (yb - ya))
}

/** 사각형 테두리 픽셀의 채널별 중앙값 = 칸 바탕색 */
export function borderColor(img: Rgba, r: Rect): [number, number, number] {
  const { data, width: W, height: H } = img
  const ch: number[][] = [[], [], []]
  const add = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return
    const j = (y * W + x) * 4
    for (let c = 0; c < 3; c++) ch[c]!.push(data[j + c]!)
  }
  for (let k = 0; k < r.w; k++) {
    add(r.x + k, r.y)
    add(r.x + k, r.y + r.h - 1)
  }
  for (let k = 0; k < r.h; k++) {
    add(r.x, r.y + k)
    add(r.x + r.w - 1, r.y + k)
  }
  const med = (a: number[]) => (a.length ? a.sort((p, q) => p - q)[a.length >> 1]! : 0)
  return [med(ch[0]!), med(ch[1]!), med(ch[2]!)]
}

const intersect = (a: Rect, b: Rect): Rect => {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  }
}
/** 칸 안쪽 (테두리 선 제외) */
const inner = (p: Rect): Rect => {
  const k = Math.max(1, Math.round(p.h * 0.08))
  return { x: p.x + k, y: p.y + k, w: p.w - 2 * k, h: p.h - 2 * k }
}

/** 칸 + 배치 → 아이콘 창 (정수 좌표) */
export function iconRect(panel: Rect, side: RecogSide, g: IconGeometry, size: number): Rect {
  const cx = side === 'opp' ? panel.x + g.cx * panel.h : panel.x + panel.w - g.cx * panel.h
  const cy = panel.y + g.cy * panel.h
  return { x: Math.round(cx - size / 2), y: Math.round(cy - size / 2), w: size, h: size }
}

/** 배치 탐색 범위: 칸 높이 기준 크기 배율·중심 이동 (기본 배치 주변, 1단계 = 절반 해상도라 성기게) */
export function geometryCandidates(side: RecogSide): IconGeometry[] {
  const d = DEFAULT_GEOMETRY[side]
  const out: IconGeometry[] = []
  for (const ds of [-0.16, -0.08, 0, 0.08, 0.16])
    for (const dx of [-0.24, -0.12, 0, 0.12, 0.24])
      for (const dy of [-0.08, 0, 0.08])
        out.push({ size: d.size + ds, cx: d.cx + dx, cy: d.cy + dy })
  return out
}

/** 1단계에서 고른 배치 주변 (2단계 = 원래 해상도) */
function geometryNeighbors(g: IconGeometry): IconGeometry[] {
  const out: IconGeometry[] = []
  for (const ds of [-0.04, 0, 0.04])
    for (const dx of [-0.06, 0, 0.06])
      for (const dy of [-0.04, 0, 0.04])
        out.push({ size: g.size + ds, cx: g.cx + dx, cy: g.cy + dy })
  return out
}

/** 가로세로 절반으로 줄인 이미지 (2×2 평균) */
export function halve(img: Rgba): Rgba {
  const W = img.width >> 1
  const H = img.height >> 1
  const out = new Uint8ClampedArray(W * H * 4)
  const s = img.data
  const SW = img.width
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const a = (2 * y * SW + 2 * x) * 4
      const b = a + SW * 4
      const o = (y * W + x) * 4
      for (let c = 0; c < 4; c++)
        out[o + c] = (s[a + c]! + s[a + 4 + c]! + s[b + c]! + s[b + 4 + c]!) >> 2
    }
  return { data: out, width: W, height: H }
}

/** 칸 높이 → 이 배치의 아이콘 한 변 (픽셀) */
export const iconSize = (panels: Rect[], g: IconGeometry) =>
  Math.max(8, Math.round(median(panels.map((p) => p.h)) * g.size))

function median(v: number[]) {
  const s = [...v].sort((a, b) => a - b)
  return s[s.length >> 1]!
}

/**
 * 6칸 아이콘 매칭.
 * templatesAt(size) = 후보 스프라이트를 size×size 로 줄인 목록 (호출 쪽이 크기별로 캐시, 크기와 상관없이 같은 순서).
 * 1단계 (절반 해상도): 배치 후보마다 칸별 최소 차이의 합 → 가장 작은 배치, 그 배치에서 칸마다 후보를 shortlist 개로 좁힘.
 * 2단계 (원래 해상도): 그 배치 주변에서 좁힌 후보만으로 배치를 다시 고르고, ±1px 로 순위.
 */
export function matchIcons(
  img: Rgba,
  panels: Rect[],
  side: RecogSide,
  templatesAt: (size: number) => IconTemplate[],
  top = 5,
  shortlist = 24,
): SlotMatch[] {
  // 칸 p(원래 좌표), 배치 g, 축척 scale → 비교할 창·잘라낼 범위·바탕색
  const windowOf = (im: Rgba, p: Rect, g: IconGeometry, scale: number) => {
    const size = Math.max(4, Math.round(iconSize(panels, g) / scale))
    const q = { x: p.x / scale, y: p.y / scale, w: p.w / scale, h: p.h / scale }
    const r = iconRect(q, side, g, size)
    const clip = inner({
      x: Math.round(q.x),
      y: Math.round(q.y),
      w: Math.round(q.w),
      h: Math.round(q.h),
    })
    const vis = intersect(r, clip)
    return { size, r, clip, bg: borderColor(im, vis.w > 2 && vis.h > 2 ? vis : r) }
  }
  // 칸 하나의 후보별 차이 (idx = 비교할 후보 번호, 없으면 전부)
  const scores = (
    im: Rgba,
    p: Rect,
    g: IconGeometry,
    scale: number,
    idx?: number[],
    jitter = 0,
  ) => {
    const w = windowOf(im, p, g, scale)
    const tpls = templatesAt(w.size)
    return (idx ?? tpls.map((_, k) => k)).map((k) => {
      let m = Infinity
      for (let dy = -jitter; dy <= jitter; dy++)
        for (let dx = -jitter; dx <= jitter; dx++)
          m = Math.min(m, iconDiff(im, tpls[k]!.data, w.size, w.r.x + dx, w.r.y + dy, w.bg, w.clip))
      return { k, m }
    })
  }
  const small = halve(img)
  let coarseBest: IconGeometry | null = null
  let coarseSum = Infinity
  for (const g of geometryCandidates(side)) {
    let sum = 0
    for (const p of panels) {
      sum += Math.min(...scores(small, p, g, 2).map((s) => s.m))
      if (sum >= coarseSum) break
    }
    if (sum < coarseSum) {
      coarseSum = sum
      coarseBest = g
    }
  }
  const lists = panels.map((p) =>
    scores(small, p, coarseBest!, 2)
      .sort((a, b) => a.m - b.m)
      .slice(0, shortlist)
      .map((s) => s.k),
  )
  let g = coarseBest!
  let bestSum = Infinity
  for (const n of geometryNeighbors(coarseBest!)) {
    let sum = 0
    for (let i = 0; i < panels.length && sum < bestSum; i++)
      sum += Math.min(...scores(img, panels[i]!, n, 1, lists[i]).map((s) => s.m))
    if (sum < bestSum) {
      bestSum = sum
      g = n
    }
  }
  return panels.map((p, i) => {
    const w = windowOf(img, p, g, 1)
    const tpls = templatesAt(w.size)
    const candidates = scores(img, p, g, 1, lists[i], 1)
      .sort((a, b) => a.m - b.m)
      .slice(0, top)
      .map((s) => ({ id: tpls[s.k]!.id, score: Math.round(Math.sqrt(s.m)) }))
    return { panel: p, icon: w.r, candidates }
  })
}

/**
 * 인식 결과를 믿을 만한지: 1순위가 2순위보다 충분히 낫다 (실제 스크린샷에서 맞힌 경우 2순위/1순위 ≈ 1.4~2.5).
 */
export const isConfident = (c: IconCandidate[]) => c.length < 2 || c[1]!.score >= c[0]!.score * 1.25

// ── OCR 글자 → 이름 맞추기 ─────────────────────────────────────────────

/** 비교용으로 공백·기호를 뺀 소문자 */
export const normalizeName = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s·・.,:;'"`’()[\]{}\-_/\\|!?~<>«»「」『』]/g, '')

/** 편집 거리 (한글은 음절 단위) */
export function editDistance(a: string, b: string): number {
  const A = [...a]
  const B = [...b]
  let prev = Array.from({ length: B.length + 1 }, (_, j) => j)
  for (let i = 1; i <= A.length; i++) {
    const cur = [i]
    for (let j = 1; j <= B.length; j++)
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (A[i - 1] === B[j - 1] ? 0 : 1),
      )
    prev = cur
  }
  return prev[B.length]!
}

/** 비교용 이름: 폼 표시 "(알로라의 모습)" 같은 괄호를 뺀 것 (게임 선출 화면은 종 이름만 보여 준다) */
export const baseName = (s: string) => s.replace(/[(（][^)）]*[)）]/g, '').trim()

/** OCR 한 줄 정리: 큰 공백 뒤(성별 기호 등 잡음)를 버리고 앞뒤 기호 제거 */
export const cleanOcrLine = (s: string) =>
  (s.split(/\s{2,}/)[0] ?? '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').trim()

/** 글자와 이름의 틀린 비율 (0 = 같음) */
export const nameRate = (text: string, name: string) => {
  const q = normalizeName(text)
  const n = normalizeName(baseName(name))
  if (!q || !n) return 1
  return editDistance(q, n) / Math.max(q.length, n.length)
}

/**
 * 아이콘 후보 + OCR 로 읽은 이름 → 종 id.
 * 아이콘 후보(이미 모양이 비슷한 것만) 중 이름이 1순위보다 2글자 이상 덜 틀린 것이 있으면 그것
 * (로토무 폼처럼 아이콘이 잘려 비슷한 경우. OCR 이 흐려도 후보끼리 비교라 틀린 비율 70% 까지 허용),
 * 아이콘 후보에 없어도 전체 이름 중 거의 같은 것(틀린 비율 20% 이하)이 있으면 그것. 아니면 아이콘 1순위.
 */
export function pickWithOcr(
  candidates: IconCandidate[],
  text: string,
  nameOf: (id: string) => string,
  allIds: string[],
): string {
  const top = candidates[0]?.id ?? ''
  const q = normalizeName(cleanOcrLine(text))
  if (!q) return top
  // 후보끼리는 틀린 글자 수로 비교 (비율은 긴 이름이 유리해서 '로로' → 로토무 2 / 프로스트로토무 5 가 비슷해짐)
  const rated = candidates.map((c) => {
    const n = normalizeName(baseName(nameOf(c.id)))
    const d = editDistance(q, n)
    return { id: c.id, d, r: d / Math.max(q.length, n.length, 1) }
  })
  const first = rated[0]
  let best = first
  for (const x of rated) if (x.d < best!.d) best = x
  if (first && best && best.d <= first.d - 2 && best.r <= 0.7) return best.id
  if (!first || first.r <= 0.2) return top
  let all: { id: string; r: number } | null = null
  for (const id of allIds) {
    const r = nameRate(q, nameOf(id))
    if (!all || r < all.r) all = { id, r }
  }
  return all && all.r <= 0.2 ? all.id : top
}

/**
 * OCR 로 읽은 도구 이름 → 가장 가까운 도구 id 들 (틀린 비율 50% 이하일 때만, 없으면 빈 배열).
 * 동점이면 전부 (리자몽나이트 X/Y 처럼 끝 글자를 못 읽은 경우 하나로 단정하지 않음)
 */
export function pickItem(text: string, items: [string, string][]): string[] {
  const q = cleanOcrLine(text)
  if (!q) return []
  let best: string[] = []
  let bestRate = Infinity
  for (const [id, nm] of items) {
    const r = nameRate(q, nm)
    if (r < bestRate - 1e-9) {
      bestRate = r
      best = [id]
    } else if (Math.abs(r - bestRate) < 1e-9) best.push(id)
  }
  return bestRate <= 0.5 ? best : []
}

// ── OCR 전처리 · 칸 안의 글자 위치 ─────────────────────────────────────────────

/** 내 칸에서 이름 줄 / 도구 줄 (칸 기준 비율, 아이콘 앞까지) */
export function textLines(p: Rect): { name: Rect; item: Rect } {
  const right = p.x + p.w - p.h * 1.3
  const line = (y0: number, y1: number, x0: number): Rect => {
    const x = p.x + p.w * x0
    return { x, y: p.y + p.h * y0, w: Math.max(1, right - x), h: p.h * (y1 - y0) }
  }
  return { name: line(0.06, 0.52, 0.105), item: line(0.5, 0.96, 0.195) }
}

/**
 * OCR 입력: 회색조로 바꾸고 글자가 밝으면(보라 칸의 흰 글자) 반전해서 "밝은 바탕 + 어두운 글자"로.
 * 글자 밝기는 Otsu 문턱으로 나눈 두 무리 중 적은 쪽 = 글자로 판단. 이진화는 하지 않는다 (Tesseract 가 직접 하는 쪽이 더 잘 읽음).
 */
export function ocrPrep(img: Rgba): Uint8ClampedArray {
  const n = img.width * img.height
  const L = new Uint8Array(n)
  const hist = new Array<number>(256).fill(0)
  for (let k = 0; k < n; k++) {
    const v = Math.round(
      0.299 * img.data[k * 4]! + 0.587 * img.data[k * 4 + 1]! + 0.114 * img.data[k * 4 + 2]!,
    )
    L[k] = v
    hist[v]!++
  }
  const th = otsu(hist, n)
  let bright = 0
  for (let k = 0; k < n; k++) if (L[k]! > th) bright++
  const invert = bright < n / 2
  const out = new Uint8ClampedArray(n * 4)
  for (let k = 0; k < n; k++) {
    const v = invert ? 255 - L[k]! : L[k]!
    out[k * 4] = out[k * 4 + 1] = out[k * 4 + 2] = v
    out[k * 4 + 3] = 255
  }
  return out
}

function otsu(hist: number[], n: number) {
  let sum = 0
  for (let t = 0; t < 256; t++) sum += t * hist[t]!
  let sB = 0
  let wB = 0
  let best = 0
  let th = 128
  for (let t = 0; t < 256; t++) {
    wB += hist[t]!
    if (!wB) continue
    const wF = n - wB
    if (!wF) break
    sB += t * hist[t]!
    const v = wB * wF * (sB / wB - (sum - sB) / wF) ** 2
    if (v > best) {
      best = v
      th = t
    }
  }
  return th
}

// ── 성별 기호 (상대 칸) ─────────────────────────────────────────────

/**
 * 상대 칸의 성별 기호: 타입 아이콘 아래(칸 높이 기준 x 1.87, y 0.76 근처)의 파랑 ♂ / 빨강 ♀ 픽셀 수.
 * 성별 없는 포켓몬은 기호가 없다 → ''.
 */
export function genderMark(img: Rgba, p: Rect): '' | 'M' | 'F' {
  const { data, width: W, height: H } = img
  const cx = p.x + p.h * 1.87
  const cy = p.y + p.h * 0.76
  const r = p.h * 0.2
  let blue = 0
  let red = 0
  for (let y = Math.max(0, Math.round(cy - r)); y < Math.min(H, Math.round(cy + r)); y++)
    for (let x = Math.max(0, Math.round(cx - r)); x < Math.min(W, Math.round(cx + r)); x++) {
      const j = (y * W + x) * 4
      const R = data[j]!
      const G = data[j + 1]!
      const B = data[j + 2]!
      if (B > 170 && R < 110 && G < 160 && B - R > 90) blue++
      else if (R > 190 && G < 90 && B < 110) red++
    }
  const min = r * r * 0.15
  if (blue >= min && blue > red * 2) return 'M'
  if (red >= min && red > blue * 2) return 'F'
  return ''
}

// ── 배틀 화면 이름표 ─────────────────────────────────────────────
// 배틀 중 화면: 상대 이름표 = 오른쪽 위 분홍, 내 이름표 = 왼쪽 아래 보라 (활성 중이면 연두 테두리).
// 이름표는 ㄱ자 모양: 위쪽 넓은 띠(이름·성별) + 왼쪽 아래 아이콘 칸, 그 오른쪽에 HP 바와 HP 글자.
// 후보는 그 진영 파티(와 메가·배틀 폼)뿐이라 아이콘의 불투명한 픽셀만 비교해도 충분하다 (이름표 바탕이 그라데이션이라 합성 비교보다 낫다).

// 분홍 (212,40,119) → 띠 오른쪽·아래로 갈수록 어두운 진홍 (120,0,49)
const isOppPlate = (r: number, g: number, b: number) =>
  r > 110 && r - g > 80 && b > g + 15 && b < r * 0.85
// r ≥ g: 이름표 보라 (141,123,234 ~ 61,56,157). 경기장의 파란 바닥 (54,105,227) 을 빼기 위한 조건
const isMinePlate = (r: number, g: number, b: number) =>
  b > 150 && b - r > 55 && b - g > 50 && r >= g - 10
// 이름표를 찾는 화면 영역 (비율)
const PLATE_REGION: Record<RecogSide, [number, number, number, number]> = {
  opp: [0.55, 1, 0, 0.3],
  mine: [0, 0.45, 0.65, 1],
}

export interface Plate {
  /** 위쪽 이름 띠 (이름표 왼쪽 끝 ~ 성별 기호 앞) */
  strip: Rect
  /** 이름표 높이 (띠 위 ~ 아이콘 칸 아래) */
  h: number
}

/** 한쪽 이름표 (싱글: 1개). 못 찾으면 null */
export function findPlate(img: Rgba, side: RecogSide): Plate | null {
  const { data, width: W, height: H } = img
  const f = side === 'opp' ? isOppPlate : isMinePlate
  const [rx0, rx1, ry0, ry1] = PLATE_REGION[side]
  const X0 = Math.round(rx0 * W)
  const X1 = Math.round(rx1 * W)
  const Y0 = Math.round(ry0 * H)
  const Y1 = Math.round(ry1 * H)
  const hit = (x: number, y: number) => {
    const j = (y * W + x) * 4
    return f(data[j]!, data[j + 1]!, data[j + 2]!)
  }
  // 행마다 이름표 색 픽셀 수(count)와 가장 긴 가로 구간(rows).
  // 구간은 흰 이름 글자에 끊긴 곳을 이어 재고, 화면 폭 30% 를 넘으면 배경(이름표 띠는 15~20%)이라 0 으로 본다
  const count: number[] = []
  const rows: number[] = []
  const textGap = Math.max(2, Math.round(W * 0.03))
  for (let y = Y0; y < Y1; y++) {
    const line: boolean[] = []
    let n = 0
    for (let x = X0; x < X1; x++) {
      const on = hit(x, y)
      line.push(on)
      if (on) n++
    }
    count.push(n)
    const span = Math.max(0, ...longestRuns(line, textGap).map(([p, q]) => q - p + 1))
    rows.push(span > W * 0.3 ? 0 : span)
  }
  // 이름표 색이 조금이라도 있는 행의 덩어리 → 덩어리마다 위쪽의 넓은 행(최대의 55% 이상) = 이름 띠, 그 아래 좁은 행 = 아이콘 칸
  const runs = longestRuns(count.map((n) => n >= W * 0.005))
  const textRows = Math.max(2, Math.round(H * 0.02))
  const found: { a: number; b: number; bottom: number }[] = []
  for (const [r0, r1] of runs) {
    let peak = 0
    for (let y = r0; y <= r1; y++) peak = Math.max(peak, rows[y]!)
    if (peak < W * 0.06) continue
    const wide = peak * 0.55
    let a = r0
    while (a <= r1 && rows[a]! < wide) a++
    let b = a
    // 이름 글자가 큰 언어(영어)는 띠 가운데 몇 줄이 글자에 끊겨 좁게 나온다 → 그만큼은 건너뛰고 이어 본다
    for (let y = a + 1; y <= r1 && y - b <= textRows; y++) if (rows[y]! >= wide) b = y
    const L = b - a + 1
    if (L < H * 0.025) continue
    // 띠 아래 아이콘 칸 (이름표 색이 조금 있는 행)이 이어져야 이름표
    let bottom = b
    for (let y = b + 1; y <= Math.min(r1, b + L * 1.6); y++) {
      if (rows[y]! >= wide) break
      bottom = y
    }
    if (bottom - b >= L * 0.6) found.push({ a, b, bottom })
  }
  if (!found.length) return null
  const pick = side === 'opp' ? found[0]! : found[found.length - 1]!
  // 띠의 가로 범위: 띠 행의 40% 이상이 이름표 색인 열 (흰 글자로 끊긴 곳은 이어 붙임)
  const L = pick.b - pick.a + 1
  const cols: boolean[] = []
  for (let x = X0; x < X1; x++) {
    let n = 0
    for (let y = pick.a; y <= pick.b; y++) if (hit(x, Y0 + y)) n++
    cols.push(n >= L * 0.4)
  }
  const xr = longestRuns(cols, Math.max(2, Math.round(L * 1.2))).sort(
    (p, q) => q[1] - q[0] - (p[1] - p[0]),
  )[0]
  if (!xr) return null
  return {
    strip: { x: X0 + xr[0], y: Y0 + pick.a, w: xr[1] - xr[0] + 1, h: L },
    h: pick.bottom - pick.a + 1,
  }
}

// true 가 이어진 구간들 [시작, 끝] (gap 칸까지 끊겨도 이어 봄)
function longestRuns(v: boolean[], gap = 1): [number, number][] {
  const out: [number, number][] = []
  let start = -1
  let last = -1
  v.forEach((on, i) => {
    if (!on) return
    if (start >= 0 && i - last > gap + 1) {
      out.push([start, last])
      start = -1
    }
    if (start < 0) start = i
    last = i
  })
  if (start >= 0) out.push([start, last])
  return out
}

// 스프라이트의 불투명한 픽셀만 비교 (픽셀당 RGB 거리², 화면 밖이 많으면 CLAMP)
function maskedDiff(
  img: Rgba,
  tpl: Uint8ClampedArray | Uint8Array,
  size: number,
  x0: number,
  y0: number,
): number {
  const { data, width: W, height: H } = img
  let sum = 0
  let n = 0
  let out = 0
  for (let ty = 0; ty < size; ty++) {
    const sy = y0 + ty
    for (let tx = 0; tx < size; tx++) {
      const i = (ty * size + tx) * 4
      if (tpl[i + 3]! < 128) continue
      const sx = x0 + tx
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) {
        out++
        continue
      }
      const j = (sy * W + sx) * 4
      const dr = tpl[i]! - data[j]!
      const dg = tpl[i + 1]! - data[j + 1]!
      const db = tpl[i + 2]! - data[j + 2]!
      sum += Math.min(dr * dr + dg * dg + db * db, CLAMP)
      n++
    }
  }
  return n && out < n * 0.3 ? sum / n : CLAMP
}

export interface PlateMatch {
  icon: Rect
  candidates: IconCandidate[]
}

/**
 * 이름표 아이콘 → 후보 순위. 아이콘 크기·위치는 이름표 높이 기준 범위에서 2px 간격으로 찾고, 후보마다 가장 좋은 자리 근처를 1px 로 다듬는다.
 * templatesAt(size) = 그 진영 후보 스프라이트를 size×size 로 줄인 것
 */
export function matchPlate(
  img: Rgba,
  plate: Plate,
  templatesAt: (size: number) => IconTemplate[],
): PlateMatch {
  const { strip, h } = plate
  const best = new Map<string, { score: number; x: number; y: number; s: number }>()
  const sizeStep = Math.max(1, Math.round(h * 0.05))
  const try1 = (t: IconTemplate, s: number, x: number, y: number) => {
    const d = maskedDiff(img, t.data, s, x, y)
    const b = best.get(t.id)
    if (!b || d < b.score) best.set(t.id, { score: d, x, y, s })
  }
  for (let s = Math.round(h * 0.8); s <= Math.round(h * 1.4); s += sizeStep) {
    const tpls = templatesAt(s)
    for (let y = Math.round(strip.y - h * 0.4); y <= Math.round(strip.y + h * 0.2); y += 2)
      for (let x = Math.round(strip.x - h * 0.7); x <= Math.round(strip.x + h * 0.3); x += 2)
        for (const t of tpls) try1(t, s, x, y)
  }
  // 다듬기
  for (const [id, b0] of [...best]) {
    for (let ds = -sizeStep; ds <= sizeStep; ds++) {
      const s = b0.s + ds
      const t = templatesAt(s).find((q) => q.id === id)
      if (!t) continue
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) try1(t, s, b0.x + dx, b0.y + dy)
    }
  }
  const ranked = [...best].sort((p, q) => p[1].score - q[1].score)
  const top = ranked[0]?.[1]
  return {
    icon: top ? { x: top.x, y: top.y, w: top.s, h: top.s } : { ...strip, w: h, h },
    candidates: ranked.map(([id, b]) => ({ id, score: Math.round(Math.sqrt(b.score)) })),
  }
}

// ── 이름표 HP ─────────────────────────────────────────────
// HP 바는 아이콘 오른쪽(아이콘 오른쪽 끝 + 0.1h 부터)의 기울어진 막대, 가득 차면 길이 ≈ 이름표 높이 × 2.17.
// 채워진 색: 초록 / 노랑 / 빨강 (이름표 분홍·보라와 달리 파랑 성분이 작다). HP 글자는 바 오른쪽 아래.
const BAR_LEN = 2.17

const isBarFill = (r: number, g: number, b: number) =>
  Math.max(r, g, b) - Math.min(r, g, b) > 80 && b < Math.max(r, g) * 0.45

/** HP 바로 잰 남은 HP 비율 (0~1, 바가 비었거나 못 찾으면 0) */
export function hpBarRatio(img: Rgba, plate: Plate, icon: Rect): number {
  const { data, width: W, height: H } = img
  const { strip, h } = plate
  const fill = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return false
    const j = (y * W + x) * 4
    return isBarFill(data[j]!, data[j + 1]!, data[j + 2]!)
  }
  const lens: number[] = []
  for (const fy of [0.66, 0.72, 0.78, 0.84]) {
    const y = Math.round(strip.y + h * fy)
    // 바 시작 후보: 아이콘 오른쪽 0.1h~0.6h 에서 채워진 구간이 시작되는 곳. 가장 긴 구간 = 바 (이름표 연두 테두리는 짧다)
    const run = (s: number) => {
      let e = s
      let gap = 0
      for (let x = s + 1; x < s + h * BAR_LEN * 1.05; x++) {
        if (fill(x, y)) {
          e = x
          gap = 0
        } else if (++gap > 2) break
      }
      return e - s + 1
    }
    let len = 0
    const x0 = Math.round(icon.x + icon.w + h * 0.1)
    for (let x = x0; x < x0 + h * 0.5; x++)
      if (fill(x, y) && (x === x0 || !fill(x - 1, y))) len = Math.max(len, run(x))
    lens.push(len)
  }
  const len = median(lens)
  return Math.min(1, len / (h * BAR_LEN))
}

/** HP 글자가 있는 곳 (상대 "100%" / 내 쪽 "58/163") */
export function hpTextRect(plate: Plate, icon: Rect): Rect {
  const { strip, h } = plate
  return { x: icon.x + icon.w + h * 0.8, y: strip.y + h * 0.68, w: h * 1.9, h: h * 0.55 }
}

/**
 * OCR 로 읽은 HP 글자 → 값. 상대 = % (0~100), 내 쪽 = 실수치. 못 읽었거나 바로 잰 비율(bar)과 크게 다르면(오독) null.
 * 내 쪽은 기울어진 '/' 가 자주 빠진다: "145217" = 145/217 (최대 HP 를 알고 있으므로 뒤를 떼어 냄), "185" = 앞 숫자만 읽힘
 */
export function readHpText(
  text: string,
  side: RecogSide,
  bar: number | null,
  maxHp: number,
): number | null {
  const t = text.replace(/[oO]/g, '0').replace(/[lI|]/g, '1').replace(/\s+/g, '')
  const full = side === 'opp' ? 100 : maxHp
  const near = (v: number) => bar == null || Math.abs(v - Math.round(bar * full)) <= full * 0.12
  if (side === 'opp') {
    const m = t.match(/(\d{1,3})%?/)
    const v = m ? Number(m[1]) : NaN
    return v >= 0 && v <= 100 && near(v) ? v : null
  }
  const m = t.match(/(\d{1,3})\/(\d{1,3})/)
  if (m) {
    const cur = Number(m[1])
    if (Number(m[2]) === maxHp && cur <= maxHp) return cur
    return cur <= maxHp && near(cur) ? cur : null
  }
  const d = t.replace(/\D/g, '')
  const max = String(maxHp)
  const head = d.length > max.length && d.endsWith(max) ? d.slice(0, -max.length) : d
  if (!head || head.length > 3) return null
  const cur = Number(head)
  // 최대 HP 와 같은 숫자 하나뿐이면 뒤쪽(최대 HP)만 읽은 것일 수 있음 → 바가 거의 가득일 때만
  if (head === d && cur === maxHp && bar != null && bar < 0.95) return null
  return cur <= maxHp && near(cur) ? cur : null
}

/** HP 값: 글자로 읽었으면 그 값, 아니면 바 길이로 잰 근삿값. 둘 다 없으면 null */
export function readHp(
  text: string,
  side: RecogSide,
  bar: number | null,
  maxHp: number,
): number | null {
  const v = readHpText(text, side, bar, maxHp)
  if (v != null || bar == null) return v
  return Math.round(bar * (side === 'opp' ? 100 : maxHp))
}

/** 내 쪽 HP 글자 "58/163" 의 최대 HP (못 읽으면 null) */
export function readMaxHp(text: string): number | null {
  const m = text.replace(/\s+/g, '').match(/\d{1,3}\/(\d{2,3})/)
  return m ? Number(m[1]) : null
}

// ── 화면 공유 (미러링 창) ─────────────────────────────────────────────

/**
 * 공유한 창에서 게임 화면만: 가장자리의 검은 띠(미러링 프로그램의 여백)와, 검은 띠 위에 떠 있는 얇은 제목 표시줄을 뺀 범위.
 * 남는 부분이 너무 작으면(화면 전환 중의 검은 화면 등) 전체를 그대로 돌려준다.
 */
export function contentRect(img: Rgba): Rect {
  const { data, width: W, height: H } = img
  const full = { x: 0, y: 0, w: W, h: H }
  const lit = (x: number, y: number) => {
    const j = (y * W + x) * 4
    return Math.max(data[j]!, data[j + 1]!, data[j + 2]!) > 24
  }
  const rows: boolean[] = []
  for (let y = 0; y < H; y++) {
    let n = 0
    for (let x = 0; x < W; x++) if (lit(x, y)) n++
    rows.push(n > W * 0.02)
  }
  const runs = longestRuns(rows, Math.round(H * 0.02))
  // 맨 위 얇은 덩어리 + 검은 띠 = 창 제목 표시줄
  if (runs.length > 1 && runs[0]![0] <= 2 && runs[0]![1] < H * 0.08) runs.shift()
  if (!runs.length) return full
  const y0 = runs[0]![0]
  const y1 = runs[runs.length - 1]![1]
  const h = y1 - y0 + 1
  let x0 = W
  let x1 = -1
  for (let x = 0; x < W; x++) {
    let n = 0
    for (let y = y0; y <= y1; y++) if (lit(x, y)) n++
    if (n > h * 0.02) {
      x0 = Math.min(x0, x)
      x1 = x
    }
  }
  const w = x1 - x0 + 1
  return w < W * 0.3 || h < H * 0.3 ? full : { x: x0, y: y0, w, h }
}

/** 두 이미지의 같은 사각형이 거의 같은 그림인지 (픽셀당 채널 평균 차이) — 실시간 인식에서 같은 아이콘을 다시 비교하지 않으려고 */
export function sameRegion(a: Rgba, b: Rgba, r: Rect, max = 10): boolean {
  if (a.width !== b.width || a.height !== b.height) return false
  let sum = 0
  let n = 0
  for (let y = Math.max(0, r.y); y < Math.min(a.height, r.y + r.h); y++)
    for (let x = Math.max(0, r.x); x < Math.min(a.width, r.x + r.w); x++) {
      const j = (y * a.width + x) * 4
      for (let c = 0; c < 3; c++) sum += Math.abs(a.data[j + c]! - b.data[j + c]!)
      n += 3
    }
  return n > 0 && sum / n <= max
}

// ── 실시간 인식: 믿을 만한 값만 고르기 ─────────────────────────────────────────────

/** 이름표 아이콘이 후보와 실제로 같은 그림일 때의 점수 상한 (실제 화면: 맞음 41~59, 틀린 후보 72 이상) */
export const LIVE_MAX_SCORE = 68

/** 이번 프레임에서 읽은 한쪽 (hp = null 이면 이번에는 HP 를 모름) */
export interface LiveRead {
  id: string
  hp: number | null
  /** HP 를 숫자 글자로 읽음 (false = 바 길이로 잰 근삿값) */
  exact: boolean
}

/** 인식 결과 → 실시간으로 쓸 값. 아이콘이 애매하면 null, 글자 없이 바가 0 이면(연출에 가려진 것일 수 있음) HP 는 모름 */
export function liveRead(r: {
  id: string
  candidates: IconCandidate[]
  hp: number | null
  hpExact: boolean
}): LiveRead | null {
  if (!isConfident(r.candidates) || (r.candidates[0]?.score ?? Infinity) > LIVE_MAX_SCORE)
    return null
  return { id: r.id, hp: r.hp === 0 && !r.hpExact ? null : r.hp, exact: r.hpExact }
}

/** 연속한 두 프레임이 같은 값인가 (HP 바가 줄어드는 중·교체 연출 중의 값을 쓰지 않기 위해) */
export const isSettled = (prev: LiveRead | null, cur: LiveRead | null): cur is LiveRead =>
  !!prev && !!cur && prev.id === cur.id && prev.hp === cur.hp && prev.exact === cur.exact

/** 화면의 HP 로 지금 값을 바꿀지: 숫자로 읽었으면 다를 때, 바로 잰 근삿값이면 최대의 5% 넘게 다를 때만 */
export function hpChanged(r: LiveRead, cur: number, full: number): boolean {
  if (r.hp == null) return false
  const d = Math.abs(Math.round(r.hp) - Math.round(cur))
  return r.exact ? d > 0 : d > full * 0.05
}
