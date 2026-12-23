// 상위 파티 포챔스 출처: PokeDB 오픈데이터 → 상위 파티 형식 (utils/pokedbTeams.ts) + 생성된 public/data/teams/champions/
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { convertPokedb, pokedbLookup, type PokedbFile, type PokedbLook } from '~/utils/pokedbTeams'
import type { TopTeamsFile, TopTeamsIndex } from '~/utils/topTeams'

const read = <T>(f: string): T =>
  JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')) as T
const names = read<PokedbLook['jaNames']>('public/data/names.ja.json')
const look: PokedbLook = {
  pokemon: read('public/data/pokemon.json'),
  items: read('public/data/items.json'),
  jaNames: { pokemon: names.pokemon, items: names.items },
  overrides: read('scripts/sources/pokedb-names.json'),
}
const mon = (id: string, pokemon: string, form = '', item = '持ち物なし') => ({
  id,
  pokemon,
  form,
  item,
})

// ── 이름 찾기 ─────────────
describe('pokedbLookup', () => {
  const { species, item, megaOf } = pokedbLookup(look)
  it('기본 폼 / 일본어 폼 이름', () => {
    expect(species(mon('0445-00', 'ガブリアス'))).toBe('garchomp')
    expect(species(mon('0038-01', 'キュウコン', 'アローラのすがた'))).toBe('ninetalesalola')
    expect(species(mon('0479-02', 'ロトム', 'ウォッシュロトム'))).toBe('rotomwash')
    expect(species(mon('0902-01', 'イダイトウ', 'メスのすがた'))).toBe('basculegionf')
  })
  it('폼 이름 표기가 달라도 폼 번호 00 = 기본 폼', () => {
    expect(species(mon('0778-00', 'ミミッキュ', 'ばけたすがた'))).toBe('mimikyu')
    expect(species(mon('0681-00', 'ギルガルド', 'シールドフォルム'))).toBe('aegislash')
    expect(species(mon('0849-00', 'ストリンダー', 'ハイなすがた'))).toBe('toxtricity')
  })
  it('일본어 이름이 같은 폼은 대응표', () => {
    expect(species(mon('0128-03', 'ケンタロス', 'パルデアのすがた・ウォーターしゅ'))).toBe(
      'taurospaldeaaqua',
    )
    expect(species(mon('0711-02', 'パンプジン', 'おおだましゅ'))).toBe('gourgeistlarge')
  })
  it('겉모습만 다른 폼은 그 종', () => {
    expect(species(mon('0666-18', 'ビビヨン', 'ファンシーなもよう'))).toBe('vivillon')
  })
  it('없는 포켓몬은 undefined', () => {
    expect(species(mon('9999-00', '？？？'))).toBeUndefined()
  })
  it('도구: 전각 문자 · 대응표 · 없음', () => {
    expect(item('ルカリオナイトＺ')).toBe('lucarionitez')
    expect(item('こだわりスカーフ')).toBe('choicescarf')
    expect(item('ロゼルのみ')).toBe('roseliberry')
    expect(item('持ち物なし')).toBeUndefined()
    expect(item('')).toBeUndefined()
  })
  it('메가스톤 → 메가 폼', () => {
    expect(megaOf('lucario', 'lucarionitez')).toBe('lucariomegaz')
    expect(megaOf('garchomp', 'choicescarf')).toBeUndefined()
  })
})

// ── 파일 → 파티 ─────────────
describe('convertPokedb', () => {
  const six = [
    mon('0448-00', 'ルカリオ', '', 'ルカリオナイトＺ'),
    mon('0902-00', 'イダイトウ', 'オスのすがた', 'しんぴのしずく'),
    mon('0445-00', 'ガブリアス', '', 'オボンのみ'),
    mon('0143-00', 'カビゴン', '', 'たべのこし'),
    mon('0038-01', 'キュウコン', 'アローラのすがた', 'ひかりのねんど'),
    mon('0006-00', 'リザードン', '', '謎の道具'),
  ]
  const file: PokedbFile = {
    season: 'M-8',
    season_number: 8,
    rule: 'シングル',
    teams: [
      { rank: 4, rating_value: 2449.4, team: six },
      { rank: 1, rating_value: 2498.624, team: six },
      { rank: 2, rating_value: 2400, team: [six[0]!, mon('', '', '', '')] }, // 빈 칸
      { rank: 3, rating_value: 2450, team: [...six.slice(0, 5), mon('9999-00', '？？？')] },
    ],
  }
  const out = convertPokedb(file, look)
  it('시즌 이름 · 순위 순 · 레이트 반올림', () => {
    expect(out.season).toBe('M8')
    expect(out.teams.map((t) => [t.rank, t.rating, t.season])).toEqual([
      [1, 2499, 'M8'],
      [4, 2449, 'M8'],
    ])
  })
  it('6마리 · 도구 · 메가 (배틀 기록 칸은 없음)', () => {
    const t = out.teams[0]!
    expect(t.mons.map((m) => m.id)).toEqual([
      'lucario',
      'basculegion',
      'garchomp',
      'snorlax',
      'ninetalesalola',
      'charizard',
    ])
    expect(t.mons[0]).toEqual({
      id: 'lucario',
      item: 'lucarionitez',
      mega: 'lucariomegaz',
      moves: [],
    })
    expect(t.mons[5]).toEqual({ id: 'charizard', moves: [] }) // 모르는 도구
    expect(t.player).toBeUndefined()
    expect(t.games).toBeUndefined()
  })
  it('빈 칸 · 모르는 포켓몬이 든 파티는 빼고 알림', () => {
    expect(out.teams.some((t) => t.rank === 2 || t.rank === 3)).toBe(false)
    expect(out.unknownMons).toEqual(['9999-00 ？？？'])
    expect(out.unknownItems).toEqual(['謎の道具'])
  })
})

// ── 생성된 자료 ─────────────
describe('public/data/teams/champions', () => {
  const index = read<TopTeamsIndex>('public/data/teams/index.json')
  const pokemon = look.pokemon
  it('index 의 레귤레이션마다 파일 · 수가 맞고 모든 포켓몬·도구가 데이터에 있음', () => {
    const champ = index.champions ?? {}
    expect(Object.keys(champ.single ?? {}).length).toBeGreaterThan(0)
    for (const [kind, regs] of Object.entries(champ))
      for (const [reg, meta] of Object.entries(regs ?? {})) {
        const f = read<TopTeamsFile>(`public/data/teams/champions/${kind}-${reg}.json`)
        expect(f.teams.length).toBe(meta.teams)
        expect(f.seasons?.length).toBeGreaterThan(0)
        const seasons = new Set(f.seasons!.map((s) => s.id))
        for (const t of f.teams) {
          expect(seasons.has(t.season!)).toBe(true)
          expect(t.mons).toHaveLength(6)
          for (const m of t.mons) {
            expect(pokemon[m.id], m.id).toBeDefined()
            if (m.item) expect(look.items[m.item], m.item).toBeDefined()
            if (m.mega) expect(pokemon[m.mega], m.mega).toBeDefined()
          }
        }
      }
  })
  it('Showdown 출처 자료는 그대로 있음', () => {
    expect(Object.keys(index.showdown?.single ?? {}).length).toBeGreaterThan(0)
  })
})
