// composables/useScreenRecog.ts
// 화면 인식: 선출 화면 스크린샷(붙여넣기·파일·화면 캡처) → 상대 6마리(아이콘 + 성별 기호) / 내 6마리(아이콘 + 이름·도구 글자).
// 배틀 화면 스크린샷 → 지금 나와 있는 상대·내 포켓몬(이름표 아이콘, 후보 = 그 진영 파티) + HP (HP 바 + 숫자 글자).
// 계산은 utils/screenRecog.ts (순수 TS), 여기서는 브라우저 일: 이미지 디코딩, 스프라이트 축소 캐시, OCR(tesseract.js), 화면 공유.
// 이미지는 기기 안에서만 처리한다 (OCR 도 브라우저 안의 WebAssembly. 처음 한 번 엔진·언어 데이터를 CDN 에서 받음).

import {
  contentRect,
  findPanels,
  findPlate,
  genderMark,
  hpBarRatio,
  hpTextRect,
  isConfident,
  matchIcons,
  matchPlate,
  readHp,
  readHpText,
  ocrPrep,
  pickItem,
  pickWithOcr,
  sameRegion,
  textLines,
  type RecogSide,
  type IconCandidate,
  type IconTemplate,
  type PlateMatch,
  type Rect,
  type Rgba,
} from '~/utils/screenRecog'
import {
  abilityRects,
  cardGender,
  findCards,
  nameRect,
  parseNumber,
  statusRects,
  summaryTab,
  whiteTextPrep,
  type CardRead,
  type SummaryRead,
} from '~/utils/partyRecog'
import { STAT_KEYS, type Gender } from '~/utils/types'

export type OcrLang = 'ko' | 'ja' | 'en'
const TESS_LANG: Record<OcrLang, string> = { ko: 'kor', ja: 'jpn', en: 'eng' }

export interface RecogMon {
  /** 고른 종 (아이콘 1순위, 내 쪽은 OCR 이름으로 보정) */
  species: string
  candidates: IconCandidate[]
  /** 1순위가 2순위보다 충분히 나음 */
  confident: boolean
  /** 화면에서 잘라 낸 아이콘 (data URL, 결과 확인용) */
  crop: string
  /** 상대: 화면의 성별 기호 */
  gender?: Gender
  /** 내 쪽: OCR 로 읽은 도구 (동점이면 여러 개, 못 읽으면 빈 배열) */
  items?: string[]
  /** 내 쪽: OCR 로 읽은 글자 (확인용) */
  nameText?: string
  itemText?: string
}
export interface RecogResult {
  opp: RecogMon[] | null
  mine: RecogMon[] | null
  /** 내 쪽 글자 인식: 진행 중 / 완료 / 끔 / 실패 */
  ocr: 'pending' | 'ok' | 'off' | 'failed'
}
export type RecogStatus = 'idle' | 'working' | 'done' | 'notFound' | 'error'

/** 배틀 화면 한쪽 이름표의 인식 결과 */
export interface PlateRecog {
  /** 고른 폼 id (원종 / 메가 / 배틀 폼) */
  id: string
  candidates: IconCandidate[]
  confident: boolean
  crop: string
  /** 상대 = %, 내 쪽 = 실수치 (못 읽으면 null) */
  hp: number | null
  /** hp 를 숫자 글자로 읽음 (false = 바 길이로 잰 근삿값) */
  hpExact: boolean
  hpText: string
}
/** 배틀 화면 인식의 한쪽 입력: 후보 폼 id 들, 폼의 최대 HP (내 쪽 HP 글자 확인용) */
export interface PlateSideInput {
  ids: string[]
  maxHpOf: (id: string) => number
}
export type BattleRecog = Record<RecogSide, PlateRecog | null>
/** 실시간 인식용: 직전 프레임의 아이콘 비교 결과 (이름표 그림이 그대로면 다시 비교하지 않음) */
export type PlateCache = Partial<
  Record<RecogSide, { key: string; img: Rgba; match: PlateMatch; crop: string }>
>

// 매칭용 이미지 높이 (이보다 크면 줄임. 칸 높이 ≈ 화면 높이의 10% → 아이콘 약 50px 이면 충분하고 계산은 크기² 에 비례)
const MATCH_HEIGHT = 480

// ── 모듈 전역 캐시 (다이얼로그를 다시 열어도 유지) ─────────────
const spriteCache = new Map<string, Promise<HTMLImageElement | null>>()
// 후보 목록(id 들)별 size → 줄인 스프라이트. 선출 화면(레귤레이션 전체)과 배틀 화면(양쪽 파티)이 번갈아 쓰므로 최근 몇 개만 둔다
const tplCaches = new Map<string, Map<number, IconTemplate[]>>()
let ocrWorker: Promise<import('tesseract.js').Worker> | null = null
let ocrWorkerLang: OcrLang | null = null
let digitWorker: Promise<import('tesseract.js').Worker> | null = null
const stream = shallowRef<MediaStream | null>(null)
// 실시간 인식: 공유 화면을 계속 재생해 두는 video (프레임마다 새로 만들면 느림)
let liveVideo: HTMLVideoElement | null = null

type Canvas2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
function makeCanvas(
  w: number,
  h: number,
): { canvas: OffscreenCanvas | HTMLCanvasElement; g: Canvas2D } {
  const canvas: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(w, h)
      : Object.assign(document.createElement('canvas'), { width: w, height: h })
  const g = canvas.getContext('2d', { willReadFrequently: true }) as Canvas2D
  return { canvas, g }
}
const toDataUrl = async (c: OffscreenCanvas | HTMLCanvasElement) => {
  if ('toDataURL' in c) return c.toDataURL()
  const blob = await c.convertToBlob()
  return await new Promise<string>((res) => {
    const r = new FileReader()
    r.onload = () => res(r.result as string)
    r.readAsDataURL(blob)
  })
}

export function useScreenRecog() {
  const gd = useGameData()
  const reg = useRegulation()
  const status = ref<RecogStatus>('idle')
  const result = ref<RecogResult | null>(null)
  const canCapture = computed(() => import.meta.client && !!navigator.mediaDevices?.getDisplayMedia)

  // ── 스프라이트 → size×size RGBA (후보 = 현재 레귤레이션에서 고를 수 있는 포켓몬, 메가 제외) ─────────────
  const loadSprite = (id: string) => {
    let p = spriteCache.get(id)
    if (!p) {
      p = new Promise((res) => {
        const img = new Image()
        img.onload = () => res(img)
        img.onerror = () => res(null)
        img.src = gd.pokemonSprite(id)
      })
      spriteCache.set(id, p)
    }
    return p
  }
  const prepareTemplates = async (ids: string[]) => {
    const key = ids.join(',')
    const imgs = await Promise.all(ids.map(loadSprite))
    let tplCache = tplCaches.get(key)
    if (!tplCache) {
      tplCache = new Map()
      tplCaches.set(key, tplCache)
      if (tplCaches.size > 4) tplCaches.delete(tplCaches.keys().next().value!)
    }
    const cache = tplCache
    const list = ids.map((id, k) => ({ id, img: imgs[k]! })).filter((x) => x.img)
    return (size: number): IconTemplate[] => {
      let t = cache.get(size)
      if (!t) {
        const { g } = makeCanvas(size, size)
        g.imageSmoothingQuality = 'high'
        t = list.map(({ id, img }) => {
          g.clearRect(0, 0, size, size)
          g.drawImage(img, 0, 0, size, size)
          return { id, data: g.getImageData(0, 0, size, size).data }
        })
        cache.set(size, t)
      }
      return t
    }
  }

  // ── OCR ─────────────
  const getOcr = async (lang: OcrLang) => {
    if (ocrWorker && ocrWorkerLang !== lang) {
      const old = ocrWorker
      ocrWorker = null
      void old.then((w) => w.terminate()).catch(() => {})
    }
    if (!ocrWorker) {
      ocrWorkerLang = lang
      ocrWorker = import('tesseract.js').then(async ({ createWorker, PSM }) => {
        const w = await createWorker(TESS_LANG[lang])
        await w.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
        return w
      })
      ocrWorker.catch(() => {
        ocrWorker = null
      })
    }
    return ocrWorker
  }
  // HP 숫자 전용 (영어 데이터 + 숫자·/·% 만)
  const getDigitOcr = () => {
    if (!digitWorker) {
      digitWorker = import('tesseract.js').then(async ({ createWorker, PSM }) => {
        const w = await createWorker('eng')
        await w.setParameters({
          tessedit_pageseg_mode: PSM.SINGLE_LINE,
          tessedit_char_whitelist: '0123456789/%',
        })
        return w
      })
      digitWorker.catch(() => {
        digitWorker = null
      })
    }
    return digitWorker
  }
  // 원본 이미지의 사각형 r 을 줄 높이 64px 정도로 키워 OCR 전처리 후 읽기 (작은 글자는 Tesseract 가 잘 못 읽음)
  const readLine = async (
    worker: import('tesseract.js').Worker,
    src: ImageBitmap,
    r: Rect,
    prep: (img: Rgba) => Uint8ClampedArray = ocrPrep,
  ) => {
    const k = Math.max(1, 64 / Math.max(r.h, 1))
    const W = Math.max(1, Math.round(r.w * k))
    const H = Math.max(1, Math.round(r.h * k))
    const { canvas, g } = makeCanvas(W, H)
    g.imageSmoothingQuality = 'high'
    g.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, W, H)
    const d = g.getImageData(0, 0, W, H)
    d.data.set(prep(d))
    g.putImageData(d, 0, 0)
    const input = 'toDataURL' in canvas ? canvas : await canvas.convertToBlob()
    const res = await worker.recognize(input as HTMLCanvasElement | Blob)
    return res.data.text
  }

  // ── 인식 ─────────────
  // 이미지 → 매칭용 축소본 (높이 MATCH_HEIGHT 이하) + 그 축소본에서 잘라 data URL 로 만드는 함수. 디코딩 실패면 null
  const prepare = async (src: Blob | ImageBitmap, live = false) => {
    // 스피너가 먼저 그려지도록 한 프레임 양보 (매칭은 메인 스레드에서 1초 안팎)
    if (!live) await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
    let bmp: ImageBitmap
    try {
      bmp = src instanceof Blob ? await createImageBitmap(src) : src
    } catch {
      return null
    }
    const shrink = (r: Rect) => {
      const scale = Math.min(1, MATCH_HEIGHT / r.h)
      const W = Math.round(r.w * scale)
      const H = Math.round(r.h * scale)
      const { canvas, g } = makeCanvas(W, H)
      g.imageSmoothingQuality = 'high'
      g.drawImage(bmp, r.x, r.y, r.w, r.h, 0, 0, W, H)
      const img: Rgba = g.getImageData(0, 0, W, H)
      return { scale, canvas, img, area: r }
    }
    let view = shrink({ x: 0, y: 0, w: bmp.width, h: bmp.height })
    // 공유한 창(미러링 프로그램 등)은 게임 둘레에 검은 여백·제목 표시줄이 있을 수 있음 → 게임 화면만 다시 잘라 줄임
    if (!(src instanceof Blob)) {
      const c = contentRect(view.img)
      if (c.w < view.img.width || c.h < view.img.height) {
        const k = view.scale
        view = shrink({ x: c.x / k, y: c.y / k, w: c.w / k, h: c.h / k })
      }
    }
    const { scale, canvas, img, area } = view
    const crop = async (r: Rect) => {
      const c = makeCanvas(r.w, r.h)
      c.g.drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h)
      return toDataUrl(c.canvas)
    }
    // 축소본 좌표 → 원본 좌표 (OCR 은 원본에서 자름)
    const up = (r: Rect): Rect => ({
      x: area.x + r.x / scale,
      y: area.y + r.y / scale,
      w: r.w / scale,
      h: r.h / scale,
    })
    return { bmp, img, crop, up }
  }

  /**
   * 이미지 → 결과. 상대 쪽이 먼저 채워지고(result.opp), 내 쪽 글자 인식은 이어서 (result.mine / ocr).
   * ocrLang = null 이면 글자 인식 없이 아이콘만.
   */
  const recognize = async (src: Blob | ImageBitmap, ocrLang: OcrLang | null) => {
    status.value = 'working'
    result.value = null
    const pre = await prepare(src)
    if (!pre) {
      status.value = 'error'
      return
    }
    const { bmp, img, crop, up } = pre

    const ids = reg.selectableSpecies.value.filter((id) => !gd.pokemon(id)?.battleForm?.from)
    const templatesAt = await prepareTemplates(ids)

    const oppPanels = findPanels(img, 'opp')
    const minePanels = findPanels(img, 'mine')
    if (!oppPanels && !minePanels) {
      status.value = 'notFound'
      return
    }
    const opp = oppPanels
      ? await Promise.all(
          matchIcons(img, oppPanels, 'opp', templatesAt).map(async (m, i) => ({
            species: m.candidates[0]?.id ?? '',
            candidates: m.candidates,
            confident: isConfident(m.candidates),
            crop: await crop(m.icon),
            gender: genderMark(img, oppPanels[i]!),
          })),
        )
      : null
    const mineMatches = minePanels ? matchIcons(img, minePanels, 'mine', templatesAt) : null
    const mine = mineMatches
      ? await Promise.all(
          mineMatches.map(async (m) => ({
            species: m.candidates[0]?.id ?? '',
            candidates: m.candidates,
            confident: isConfident(m.candidates),
            crop: await crop(m.icon),
            items: [] as string[],
          })),
        )
      : null
    result.value = { opp, mine, ocr: mine && ocrLang ? 'pending' : 'off' }
    status.value = 'done'
    if (!mine || !minePanels || !ocrLang) return

    // 내 쪽 이름·도구 글자 (원본 해상도에서 자름)
    try {
      const worker = await getOcr(ocrLang)
      await gd.loadLocale(ocrLang)
      const names = gd.names.value[ocrLang]
      const nameOf = (id: string) => names?.pokemon?.[id] || id
      const items = Object.keys(gd.data.value?.items ?? {}).map(
        (id) => [id, names?.items?.[id] || id] as [string, string],
      )
      for (let i = 0; i < mine.length; i++) {
        const lines = textLines(minePanels[i]!)
        const nameText = await readLine(worker, bmp, up(lines.name))
        const itemText = await readLine(worker, bmp, up(lines.item))
        const m = mine[i]!
        m.species = pickWithOcr(m.candidates, nameText, nameOf, ids)
        m.items = pickItem(itemText, items)
        Object.assign(m, { nameText: nameText.trim(), itemText: itemText.trim() })
      }
      result.value = { opp, mine: [...mine], ocr: 'ok' }
    } catch {
      result.value = { opp, mine, ocr: 'failed' }
    }
  }

  /**
   * 배틀 화면 → 양쪽 이름표의 포켓몬(sides 의 후보 중) + HP. 이름표를 하나도 못 찾으면 'notFound', 이미지가 깨졌으면 'error'.
   * HP 는 바 길이로 재고, 숫자 글자(OCR)가 바와 맞으면 그 값을 쓴다 (글자 인식이 안 되면 바 값).
   * cache = 실시간 인식(같은 화면을 되풀이해서 읽음)일 때만: 이름표 아이콘이 직전과 같으면 비교 결과를 다시 쓴다.
   */
  const recognizeBattle = async (
    src: Blob | ImageBitmap,
    sides: Record<RecogSide, PlateSideInput>,
    cache?: PlateCache,
  ): Promise<BattleRecog | 'notFound' | 'error'> => {
    const pre = await prepare(src, !!cache)
    if (!pre) return 'error'
    const { bmp, img, crop, up } = pre
    const out: BattleRecog = { opp: null, mine: null }
    const reads: { side: RecogSide; r: Rect; bar: number }[] = []
    for (const side of ['opp', 'mine'] as const) {
      const plate = findPlate(img, side)
      if (!plate || !sides[side].ids.length) continue
      const key = sides[side].ids.join(',')
      const old = cache?.[side]
      const same = !!old && old.key === key && sameRegion(old.img, img, old.match.icon)
      const m = same ? old.match : matchPlate(img, plate, await prepareTemplates(sides[side].ids))
      const id = m.candidates[0]?.id
      if (!id) continue
      const cropUrl = same ? old.crop : await crop(m.icon)
      if (cache && !same) cache[side] = { key, img, match: m, crop: cropUrl }
      const bar = hpBarRatio(img, plate, m.icon)
      out[side] = {
        id,
        candidates: m.candidates,
        confident: isConfident(m.candidates),
        crop: cropUrl,
        hp: readHp('', side, bar, sides[side].maxHpOf(id)),
        hpExact: false,
        hpText: '',
      }
      reads.push({ side, r: up(hpTextRect(plate, m.icon)), bar })
    }
    if (!out.opp && !out.mine) return 'notFound'
    try {
      const worker = await getDigitOcr()
      for (const { side, r, bar } of reads) {
        const o = out[side]!
        const text = (await readLine(worker, bmp, r, whiteTextPrep)).trim()
        o.hpText = text
        const maxHp = sides[side].maxHpOf(o.id)
        o.hpExact = readHpText(text, side, bar, maxHp) != null
        o.hp = readHp(text, side, bar, maxHp)
      }
    } catch {
      // 글자 인식 실패 → 바로 잰 값 그대로
    }
    return out
  }

  /**
   * 파티 요약 화면(능력 / 스테이터스 탭) → 카드 6장에서 읽은 글자. 글자 → id 는 utils/partyRecog.ts resolveParty.
   * 카드를 못 찾으면 'notFound', 탭을 모르면 'noTab', 이미지가 깨졌거나 글자 인식을 못 불러오면 'error'.
   * onProgress(읽은 줄, 전체 줄) — 줄마다 OCR 이라 수 초 걸린다.
   */
  const recognizeSummary = async (
    src: Blob | ImageBitmap,
    ocrLang: OcrLang,
    onProgress?: (done: number, total: number) => void,
  ): Promise<SummaryRead | 'notFound' | 'noTab' | 'error'> => {
    const pre = await prepare(src)
    if (!pre) return 'error'
    const { bmp, img, crop, up } = pre
    const cards = findCards(img)
    if (!cards) return 'notFound'
    const tab = summaryTab(img, cards)
    if (!tab) return 'noTab'
    const crops = await Promise.all(
      cards.map((c) => {
        // 카드 위로 삐져나온 아이콘까지 + 이름
        const y = Math.max(0, Math.round(c.y - c.h * 0.15))
        return crop({
          x: Math.round(c.x),
          y,
          w: Math.round(c.w * 0.42),
          h: Math.round(c.y + c.h * 0.27 - y),
        })
      }),
    )
    try {
      const text = await getOcr(ocrLang)
      const digits = tab === 'status' ? await getDigitOcr() : null
      const perCard = tab === 'ability' ? 7 : 13
      const total = perCard * cards.length
      let done = 0
      const read = async (w: import('tesseract.js').Worker, r: Rect) => {
        const t = (await readLine(w, bmp, up(r), whiteTextPrep)).trim()
        onProgress?.(++done, total)
        return t
      }
      const out: CardRead[] = []
      for (const c of cards) {
        const card: CardRead = {
          nameText: await read(text, nameRect(c)),
          gender: cardGender(img, c),
        }
        if (tab === 'ability') {
          const r = abilityRects(c)
          card.abilityText = await read(text, r.ability)
          card.itemText = await read(text, r.item)
          card.moveTexts = []
          for (const m of r.moves) card.moveTexts.push(await read(text, m))
        } else {
          const r = statusRects(c)
          card.stats = {}
          for (const k of STAT_KEYS) {
            const value = parseNumber(await read(digits!, r[k].value))
            const sp = parseNumber(await read(digits!, r[k].sp))
            card.stats[k] = { value, sp }
          }
        }
        out.push(card)
      }
      return { tab, cards: out, crops }
    } catch {
      return 'error'
    }
  }

  // ── 화면 공유 (캡처보드 화면 등). 한 번 허락하면 공유를 멈출 때까지 같은 화면을 다시 캡처 ─────────────
  /** 공유할 화면을 고르게 함 (이미 공유 중이면 그대로). 취소하면 false */
  const startCapture = async (): Promise<boolean> => {
    if (stream.value) return true
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
      s.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (stream.value === s) stream.value = null
      })
      stream.value = s
      return true
    } catch {
      return false // 사용자가 취소
    }
  }
  /** 공유 중인 화면의 지금 프레임 (처음이면 공유할 화면을 고르게 함, 취소하면 null) */
  const grabFrame = async (): Promise<ImageBitmap | null> => {
    if (!(await startCapture())) return null
    const video = document.createElement('video')
    video.muted = true
    video.srcObject = stream.value
    await video.play()
    await new Promise((r) => setTimeout(r, 150)) // 첫 프레임이 검게 나오는 브라우저가 있음
    const bmp = await createImageBitmap(video)
    video.pause()
    video.srcObject = null
    return bmp
  }
  /** 실시간 인식용 지금 프레임: 공유 화면을 계속 재생하는 video 하나에서 꺼낸다. 공유가 끝났으면 null */
  const liveFrame = async (): Promise<ImageBitmap | null> => {
    if (!stream.value) return null
    try {
      if (!liveVideo || liveVideo.srcObject !== stream.value) {
        releaseLive()
        liveVideo = document.createElement('video')
        liveVideo.muted = true
        liveVideo.srcObject = stream.value
        await liveVideo.play()
        await new Promise((r) => setTimeout(r, 150))
      }
      return await createImageBitmap(liveVideo)
    } catch {
      return null // 공유가 막 끝났거나 아직 첫 프레임이 없음
    }
  }
  const releaseLive = () => {
    if (!liveVideo) return
    liveVideo.pause()
    liveVideo.srcObject = null
    liveVideo = null
  }
  const stopCapture = () => {
    releaseLive()
    stream.value?.getTracks().forEach((t) => t.stop())
    stream.value = null
  }

  return {
    status,
    result,
    recognize,
    recognizeBattle,
    recognizeSummary,
    canCapture,
    capturing: computed(() => !!stream.value),
    startCapture,
    grabFrame,
    liveFrame,
    releaseLive,
    stopCapture,
  }
}
