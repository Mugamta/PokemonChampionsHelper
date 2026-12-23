// utils/pokedbTeams.ts
// 포켓몬 챔피언스 랭크배틀 상위 구축 (バトルデータベース チャンピオンズ = PokeDB 오픈데이터) → 상위 파티 형식(TopTeam).
//   원본: https://champs.pokedb.tokyo/opendata/s{시즌}_{single|double}_ranked_teams.json
//   = { season: 'M-8', season_number, rule, updated_at, teams: [{ rank, rating_value, team: [{ id: '0479-02', pokemon, form, item, … }] }] }
//   시즌 최종 순위 중 구축을 공개한 파티만, 6마리 + 도구 (특성·기술·배분·트레이너 이름은 없음). 이름은 전부 일본어.
// 빌드(scripts/pokedb.mjs)가 esbuild 로 변환해서 불러오므로 이 파일은 다른 모듈을 (값으로) import 하지 않는다 (타입만).

import type { TopTeam, TopTeamMon } from '~/utils/topTeams'

// ── 형식 ─────────────
export interface PokedbMon {
  id: string // '{도감번호 4자리}-{폼 번호 2자리}' (폼 번호 = 게임 내 폼 순서, Showdown formeOrder 와 같음)
  pokemon: string // 종 이름 (일본어)
  form: string // 폼 이름 (일본어, 기본 폼은 '' 또는 'ばけたすがた' 같은 이름)
  item: string // 도구 이름 (일본어, '持ち物なし' = 없음/모름)
}
export interface PokedbFile {
  season: string // 'M-8'
  season_number: number
  rule: string
  updated_at?: string // 'YYYY-MM-DD hh:mm:ss' (JST)
  teams: { rank: number; rating_value: number; team: PokedbMon[] }[]
}

// 앱 데이터에서 필요한 것 (build-data 의 pokemon·items·names.ja)
export interface PokedbLook {
  pokemon: Record<string, { id: string; num: number; forme: string }>
  items: Record<string, { megaStone?: Record<string, string> }>
  jaNames: { pokemon: Record<string, string>; items: Record<string, string> }
  // 이름으로 못 찾는 것: scripts/sources/pokedb-names.json
  //   pokemon = { 'PokeDB id': 종 id } (일본어 이름이 같은 폼 — 켄타로스 팔데아 3종, 펌킨인 크기 등)
  //   items = { 일본어 이름: 도구 id } (우리 데이터에 일본어 이름이 없는 도구)
  overrides?: { pokemon?: Record<string, string>; items?: Record<string, string> }
}

// 전각 영숫자·괄호를 반각으로, 공백·괄호를 지우고 비교 ('ルカリオナイトＺ' = 'ルカリオナイトZ', 'キュウコン (アローラのすがた)' = 'キュウコンアローラのすがた')
const norm = (s: string | undefined) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[\s()]/g, '')

export const NO_ITEM = '持ち物なし'

// ── 이름 찾기 ─────────────
export function pokedbLookup(look: PokedbLook) {
  const megaIds = new Set(
    Object.values(look.items).flatMap((i) => Object.values(i.megaStone ?? {})),
  )
  // 도감번호 → 메가가 아닌 폼들
  const byNum = new Map<number, { id: string; forme: string }[]>()
  for (const p of Object.values(look.pokemon)) {
    if (megaIds.has(p.id)) continue
    const list = byNum.get(p.num) ?? []
    list.push(p)
    byNum.set(p.num, list)
  }
  const itemByName = new Map<string, string>()
  for (const id of Object.keys(look.items)) {
    const n = norm(look.jaNames.items[id])
    if (n) itemByName.set(n, id)
  }
  for (const [name, id] of Object.entries(look.overrides?.items ?? {}))
    itemByName.set(norm(name), id)

  // 순서: 대응표 → 일본어 폼 이름(폼 이름만 / 종+폼) → 폼 번호 00 = 기본 폼 → 그 도감번호의 폼이 하나뿐
  // (겉모습만 다른 폼 — 비비용 무늬·파밀리쥐 네 식구 등 — 은 우리 데이터에 기본 폼 하나뿐이라 마지막 규칙으로)
  const species = (m: PokedbMon): string | undefined => {
    const fixed = look.overrides?.pokemon?.[m.id]
    if (fixed) return look.pokemon[fixed] ? fixed : undefined
    const [num, formNo] = m.id.split('-')
    const cands = byNum.get(Number(num)) ?? []
    if (!cands.length) return undefined
    if (m.form) {
      const want = [norm(m.form), norm(m.pokemon + m.form)]
      const hit = cands.filter((c) => want.includes(norm(look.jaNames.pokemon[c.id])))
      if (hit.length === 1) return hit[0]!.id
    }
    if (formNo === '00') {
      const base = cands.filter((c) => !c.forme)
      if (base.length === 1) return base[0]!.id
    }
    return cands.length === 1 ? cands[0]!.id : undefined
  }
  const item = (name: string): string | undefined =>
    name && name !== NO_ITEM ? itemByName.get(norm(name)) : undefined
  // 메가스톤을 든 종 → 메가 폼
  const megaOf = (id: string, itemId: string | undefined) =>
    itemId ? look.items[itemId]?.megaStone?.[id] : undefined
  return { species, item, megaOf }
}

// ── 파일 → 파티 ─────────────
// 'M-8' → 'M8' (championsbattledata·scripts/sources/champions-seasons.json 과 같은 시즌 이름)
export const pokedbSeason = (s: string) => String(s).replace('-', '')

export interface PokedbConverted {
  season: string // 'M8'
  teams: TopTeam[] // 순위 순
  unknownMons: string[] // 'PokeDB id 이름 폼' — 이 포켓몬이 든 파티는 뺌
  unknownItems: string[] // 일본어 도구 이름 — 도구는 모름으로
}

export function convertPokedb(file: PokedbFile, look: PokedbLook): PokedbConverted {
  const { species, item, megaOf } = pokedbLookup(look)
  const season = pokedbSeason(file.season)
  const unknownMons = new Set<string>()
  const unknownItems = new Set<string>()
  const teams: TopTeam[] = []
  for (const t of file.teams) {
    // 빈 칸이 있는 파티(원본 입력 누락)는 뺌
    if (t.team.length !== 6 || t.team.some((m) => !m.id)) continue
    const mons: TopTeamMon[] = []
    for (const m of t.team) {
      const id = species(m)
      if (!id) {
        unknownMons.add(`${m.id} ${m.pokemon} ${m.form}`.trim())
        break
      }
      const itemId = item(m.item)
      if (m.item && m.item !== NO_ITEM && !itemId) unknownItems.add(m.item)
      const mon: TopTeamMon = { id, moves: [] }
      if (itemId) mon.item = itemId
      const mega = megaOf(id, itemId)
      if (mega) mon.mega = mega
      mons.push(mon)
    }
    if (mons.length !== 6) continue
    teams.push({ season, rank: t.rank, rating: Math.round(t.rating_value), mons })
  }
  teams.sort((a, b) => a.rank! - b.rank! || b.rating - a.rating)
  return { season, teams, unknownMons: [...unknownMons], unknownItems: [...unknownItems] }
}
