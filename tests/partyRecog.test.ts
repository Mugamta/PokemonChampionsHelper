// 파티 요약 화면 인식 (utils/partyRecog.ts) — 합성 이미지로 카드·탭·성별, 숫자로 성격·능력 포인트 역산, 글자 → id
// 실제 게임 스크린샷은 저작물이라 레포에 넣지 않는다 (실제 화면으로 확인한 결과는 docs/KNOWN_ISSUES.md "화면 인식")
import { describe, expect, it } from 'vitest'
import {
  cardGender,
  closest,
  findCards,
  parseNumber,
  resolveParty,
  solveStats,
  summaryTab,
  whiteTextPrep,
  type PartyRecogContext,
  type StatRead,
  type SummaryRead,
} from '~/utils/partyRecog'
import type { Rgba } from '~/utils/screenRecog'
import type { Nature, StatKey, StatTable } from '~/utils/types'

// ── 합성 이미지 ─────────────────────────────────────────────
function canvas(w: number, h: number, rgb: number[]): Rgba {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let k = 0; k < w * h; k++) data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], k * 4)
  return { data, width: w, height: h }
}
function fill(img: Rgba, x: number, y: number, w: number, h: number, rgb: number[]) {
  for (let j = y; j < y + h; j++)
    for (let i = x; i < x + w; i++)
      img.data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (j * img.width + i) * 4)
}
const PURPLE = [124, 110, 182]
const LIME = [190, 230, 40]
const BG = [255, 238, 198]

// 폰 캡처(2556×1179)를 높이 480 으로 줄인 배치: 카드 333×84, 2열 × 3줄
function summaryImage(tab: 'ability' | 'status', genders: ('M' | 'F')[]) {
  const img = canvas(1041, 480, BG)
  fill(img, 286, 30, 468, 31, PURPLE) // 위쪽 제목 줄 (카드보다 낮아서 빠져야 함)
  fill(img, 362, 86, 316, 20, [155, 164, 221]) // 탭 막대
  fill(img, tab === 'ability' ? 362 : 520, 86, 158, 20, LIME) // 고른 탭
  const xs = [175, 533]
  const ys = [118, 215, 312]
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 2; c++) {
      const x = xs[c]!
      const y = ys[r]!
      fill(img, x, y, 333, 84, PURPLE)
      fill(img, x + 40, y + 4, 90, 14, [250, 250, 250]) // 이름 글자
      fill(img, x + 230, y + 4, 4, 76, [240, 120, 40]) // 기술 앞 아이콘 줄 (보라가 끊기는 열)
      const g = genders[r * 2 + c]
      fill(img, x + 143, y + 5, 14, 13, g === 'M' ? [40, 100, 230] : [230, 40, 60])
    }
  return img
}

describe('카드·탭·성별', () => {
  it('카드 6장을 화면 순서(1 2 / 3 4 / 5 6)로 찾는다', () => {
    const img = summaryImage('ability', ['M', 'M', 'F', 'M', 'F', 'M'])
    const cards = findCards(img)!
    expect(cards).toHaveLength(6)
    expect(cards.map((c) => [c.x, c.y])).toEqual([
      [175, 118],
      [533, 118],
      [175, 215],
      [533, 215],
      [175, 312],
      [533, 312],
    ])
    expect(cards[0]!.w).toBe(333)
    expect(cards[0]!.h).toBe(84)
  })
  it('연두 탭 위치로 능력 / 스테이터스를 가른다', () => {
    const a = summaryImage('ability', ['M', 'M', 'M', 'M', 'M', 'M'])
    const s = summaryImage('status', ['M', 'M', 'M', 'M', 'M', 'M'])
    expect(summaryTab(a, findCards(a)!)).toBe('ability')
    expect(summaryTab(s, findCards(s)!)).toBe('status')
  })
  it('이름 오른쪽 첫 아이콘 색 = 성별', () => {
    const img = summaryImage('status', ['M', 'F', 'F', 'M', 'M', 'F'])
    expect(findCards(img)!.map((c) => cardGender(img, c))).toEqual(['M', 'F', 'F', 'M', 'M', 'F'])
  })
  it('카드가 없는 화면은 null', () => {
    expect(findCards(canvas(1041, 480, BG))).toBeNull()
  })
})

describe('OCR 전처리 · 숫자', () => {
  it('흰 글자 → 검정, 보라·주황 바탕 → 흰색', () => {
    const img = canvas(3, 1, [0, 0, 0])
    img.data.set([250, 250, 250, 255, ...PURPLE, 255, 240, 120, 40, 255])
    const out = whiteTextPrep(img)
    expect([out[0], out[4], out[8]]).toEqual([0, 255, 255])
  })
  it('숫자 이외 글자는 버린다', () => {
    expect(parseNumber(' 1 57')).toBe(157)
    expect(parseNumber('3/2%')).toBe(32)
    expect(parseNumber('—')).toBeNull()
  })
})

// ── 실능치 → 성격·능력 포인트 ─────────────────────────────────────────────
const N = (id: string, plus: StatKey | null, minus: StatKey | null): Nature =>
  ({ id, plus, minus }) as Nature
const NATURES: Nature[] = [
  N('serious', null, null),
  N('hardy', null, null),
  N('adamant', 'atk', 'spa'),
  N('jolly', 'spe', 'spa'),
  N('timid', 'spe', 'atk'),
  N('modest', 'spa', 'atk'),
  N('impish', 'def', 'spa'),
  N('brave', 'atk', 'spe'),
]
// 입치트 종족값, 고집 H32 A32 S2 → 157 150 105 67 75 72 (게임 화면 값)
const MAWILE: StatTable = { hp: 50, atk: 85, def: 85, spa: 55, spd: 55, spe: 50 }
const mawileRead = (): Record<StatKey, StatRead> => ({
  hp: { value: 157, sp: 32 },
  atk: { value: 150, sp: 32 },
  def: { value: 105, sp: 0 },
  spa: { value: 67, sp: 0 },
  spd: { value: 75, sp: 0 },
  spe: { value: 72, sp: 2 },
})

describe('solveStats', () => {
  it('화면 값 그대로면 성격·포인트가 정확하고 비용 0', () => {
    const r = solveStats(MAWILE, mawileRead(), NATURES)
    expect(r).toEqual({
      nature: 'adamant',
      sp: { hp: 32, atk: 32, def: 0, spa: 0, spd: 0, spe: 2 },
      cost: 0,
    })
  })
  it('포인트 숫자를 잘못 읽어도 실능치로 바로잡는다', () => {
    const read = mawileRead()
    read.spe.sp = 7 // "2" 를 "7" 로
    const r = solveStats(MAWILE, read, NATURES)
    expect(r.nature).toBe('adamant')
    expect(r.sp.spe).toBe(2)
    expect(r.cost).toBe(1)
  })
  it('실능치를 못 읽은 칸은 포인트 숫자를 쓴다', () => {
    const read = mawileRead()
    read.def = { value: null, sp: 0 }
    expect(solveStats(MAWILE, read, NATURES)).toMatchObject({ nature: 'adamant', cost: 0 })
  })
  it('보정 없는 성격은 목록의 첫 무보정 성격', () => {
    const read: Partial<Record<StatKey, StatRead>> = {
      hp: { value: 125, sp: 0 },
      atk: { value: 105, sp: 0 },
      def: { value: 105, sp: 0 },
      spa: { value: 75, sp: 0 },
      spd: { value: 75, sp: 0 },
      spe: { value: 70, sp: 0 },
    }
    expect(solveStats(MAWILE, read, NATURES).nature).toBe('serious')
  })
})

// ── 글자 → id ─────────────────────────────────────────────
describe('resolveParty', () => {
  const NAMES: Record<string, Record<string, string>> = {
    pokemon: {
      mawile: '입치트',
      heatran: '히드런',
      rotom: '로토무',
      rotomwash: '로토무 (워시폼)',
      rotomheat: '로토무 (히트폼)',
    },
    abilities: {
      intimidate: '위협',
      hypercutter: '괴력집게',
      flashfire: '타오르는불꽃',
      levitate: '부유',
    },
    items: {
      mawilite: '입치트나이트',
      charizarditex: '리자몽나이트 X',
      charizarditey: '리자몽나이트 Y',
      airballoon: '풍선',
      rockyhelmet: '울퉁불퉁멧',
    },
    moves: {
      playrough: '치근거리기',
      firefang: '불꽃엄니',
      suckerpunch: '기습',
      swordsdance: '칼춤',
      protect: '방어',
      hydropump: '하이드로펌프',
    },
  }
  const ROTOM_FORM: StatTable = { hp: 50, atk: 65, def: 107, spa: 105, spd: 107, spe: 86 }
  const DEX: Record<string, { stats: StatTable; abilities: string[]; gender?: string }> = {
    mawile: { stats: MAWILE, abilities: ['hypercutter', 'intimidate'] },
    heatran: {
      stats: { hp: 91, atk: 90, def: 106, spa: 130, spd: 106, spe: 77 },
      abilities: ['flashfire'],
    },
    rotom: {
      stats: { hp: 50, atk: 50, def: 77, spa: 95, spd: 77, spe: 91 },
      abilities: ['levitate'],
      gender: 'N',
    },
    rotomwash: { stats: ROTOM_FORM, abilities: ['levitate'], gender: 'N' },
    rotomheat: { stats: ROTOM_FORM, abilities: ['levitate'], gender: 'N' },
  }
  const ctx: PartyRecogContext = {
    speciesIds: Object.keys(DEX),
    pokemon: (id) => DEX[id] ?? null,
    learnset: (id) =>
      id === 'mawile'
        ? ['playrough', 'firefang', 'suckerpunch', 'swordsdance', 'protect']
        : ['protect', 'hydropump'],
    itemIds: Object.keys(NAMES.items!),
    megaStoneFor: (id) =>
      id === 'mawilite' ? ['mawile'] : id.startsWith('charizardite') ? ['charizard'] : [],
    natures: NATURES,
    nameOf: (kind, id) => NAMES[kind]?.[id] ?? id,
  }
  const read = (tab: 'ability' | 'status', cards: SummaryRead['cards']): SummaryRead => ({
    tab,
    cards,
    crops: [],
  })

  it('능력 + 스테이터스 탭 → 슬롯 값 (글자가 조금 틀려도 가장 가까운 이름)', () => {
    const ab = read('ability', [
      {
        nameText: '입치트',
        gender: 'M',
        abilityText: '위혐',
        itemText: '입치트나이트',
        moveTexts: ['치근거리기', '불꽃엄니', '기습', "칼춤        '"],
      },
    ])
    const st = read('status', [{ nameText: '입치트', gender: 'M', stats: mawileRead() }])
    const [m] = resolveParty(ab, st, ctx)
    expect(m).toMatchObject({
      species: 'mawile',
      gender: 'M',
      ability: 'intimidate',
      item: 'mawilite',
      moves: ['playrough', 'firefang', 'suckerpunch', 'swordsdance'],
      nature: 'adamant',
      sp: { hp: 32, atk: 32, def: 0, spa: 0, spd: 0, spe: 2 },
      statCost: 0,
      unsure: [],
    })
  })
  it('이름이 한 글자 틀려도 실능치가 맞으면 확인 필요로 표시하지 않는다', () => {
    // 히드런 겁쟁이 H25 C9 S32 → 191 99 126 159 126 141
    const stats: Record<StatKey, StatRead> = {
      hp: { value: 191, sp: 25 },
      atk: { value: 99, sp: 0 },
      def: { value: 126, sp: 0 },
      spa: { value: 159, sp: 9 },
      spd: { value: 126, sp: 0 },
      spe: { value: 141, sp: 32 },
    }
    const [withStats] = resolveParty(
      null,
      read('status', [{ nameText: '이드런', gender: 'M', stats }]),
      ctx,
    )
    expect(withStats).toMatchObject({ species: 'heatran', nature: 'timid', unsure: [] })
    const [noStats] = resolveParty(
      read('ability', [
        {
          nameText: '이드런',
          gender: 'M',
          abilityText: '타오르는불꽃',
          itemText: '풍선',
          moveTexts: [],
        },
      ]),
      null,
      ctx,
    )
    expect(noStats).toMatchObject({ species: 'heatran', unsure: ['species'] })
  })
  it('이름이 같은 폼: 실능치로 고르고, 못 가르면 후보로 남긴다', () => {
    // 원종 로토무와 폼은 종족값이 다름 → 폼 쪽. 워시·히트는 종족값이 같아 후보로
    const stats: Record<StatKey, StatRead> = {
      hp: { value: 125, sp: 0 },
      atk: { value: 85, sp: 0 },
      def: { value: 127, sp: 0 },
      spa: { value: 157, sp: 32 },
      spd: { value: 127, sp: 0 },
      spe: { value: 138, sp: 32 },
    }
    const [m] = resolveParty(null, read('status', [{ nameText: '로토무', gender: '', stats }]), ctx)
    expect(m!.species).toBe('rotomwash')
    expect(m!.speciesAlts).toEqual(['rotom', 'rotomwash', 'rotomheat'])
    expect(m!.gender).toBe('') // 무성
  })
  it('도구 동점이면 그 종의 메가스톤, 글자를 못 읽은 기술은 비우고 확인 필요', () => {
    const [m] = resolveParty(
      read('ability', [
        {
          nameText: '입치트',
          gender: 'F',
          abilityText: '',
          itemText: '',
          moveTexts: ['방어', '@#', '', ''],
        },
      ]),
      null,
      ctx,
    )
    expect(m).toMatchObject({ ability: 'hypercutter', item: '', moves: ['protect', '', '', ''] })
    expect(m!.unsure).toContain('ability')
    expect(m!.unsure).not.toContain('moves') // 기호뿐인 줄은 빈 칸으로 본다
    expect(
      closest('리자몽나이트', [
        ['charizarditex', '리자몽나이트 X'],
        ['charizarditey', '리자몽나이트 Y'],
      ]).ids,
    ).toEqual(['charizarditex', 'charizarditey'])
  })
  it('이름을 못 읽은 칸은 null', () => {
    expect(
      resolveParty(read('ability', [{ nameText: '가나다라마', gender: '' }]), null, ctx)[0],
    ).toBeNull()
  })
})
