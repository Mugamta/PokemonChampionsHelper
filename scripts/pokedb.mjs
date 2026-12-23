// scripts/pokedb.mjs
// 상위 파티 화면의 포켓몬 챔피언스 출처: 랭크배틀 시즌 최종 순위 중 구축을 공개한 파티 받기·정리·쓰기.
//   - scripts/build-data.mjs "6.9" 에서 전체 빌드와 함께
//   - scripts/build-champions.mjs 에서 포챔스 사용률과 함께 (매일 자동 갱신 → 시즌이 끝나 새 파일이 나오면 반영)
//
// 출처: バトルデータベース チャンピオンズ (https://champs.pokedb.tokyo/guide/opendata) 의 상위 구축 오픈데이터.
// 프로그램으로 받아도 되지만 사용자 기기에서 직접 받지 말고 자기 서버에 받아 두고 쓰라는 조건이라 빌드 때 받아 public/data 에 둔다.
// 화면에 출처(사이트 이름·링크)를 표시한다. 시즌 목록은 안내 페이지의 다운로드 링크에서 읽고,
// 시즌 → 레귤레이션은 포챔스 사용률과 같은 기준(scripts/sources/champions-seasons.json, 없으면 사용률 빌드가 기간으로 정한 것).
//   teams/champions/{kind}-{레귤레이션}.json = { format, fetched, seasons: [{ id, updated }], teams: [TopTeam] }
//   (시즌 최근 순 → 순위 순, 형식은 utils/topTeams.ts), teams/index.json 의 champions 키
// 끝난 시즌 파일도 나중에 고쳐지므로(공개 구축 추가 등) 매번 ETag 조건부 요청으로 바뀐 파일만 다시 받는다
// (캐시 scripts/.cache/pokedb/, 304 면 캐시). 받기 실패면 기존 teams/champions/ 를 유지한다

import fs from 'node:fs'
import path from 'node:path'

const POKEDB = 'https://champs.pokedb.tokyo'
const KINDS = ['single', 'double']
const UA = 'PokemonChampionsHelper/1.0 (non-commercial fan tool)'

// ETag 조건부 받기: 캐시가 있으면 If-None-Match, 304 면 캐시를 씀
async function fetchCached(ROOT, url, name) {
  const file = path.join(ROOT, 'scripts/.cache/pokedb', name)
  const tagFile = file + '.etag'
  const headers = { 'User-Agent': UA }
  if (fs.existsSync(file) && fs.existsSync(tagFile))
    headers['If-None-Match'] = fs.readFileSync(tagFile, 'utf8')
  const res = await fetch(url, { headers })
  if (res.status === 304) return fs.readFileSync(file, 'utf8')
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  const text = await res.text()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  const tag = res.headers.get('etag')
  if (tag) fs.writeFileSync(tagFile, tag)
  else fs.rmSync(tagFile, { force: true })
  return text
}

/** 받아서 정리 (파일은 쓰지 않음). 실패하면 throw.
 *  ctx = { ROOT, importTS, warn, pokemon, items, jaNames, regIds(Set), seasonReg?({ M8: 'M-C' }) } */
export async function buildPokedbTeams(ctx) {
  const { ROOT, importTS, warn, pokemon, items, jaNames, regIds } = ctx
  const { convertPokedb } = await importTS('utils/pokedbTeams.ts')
  const src = (name) =>
    JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/sources', name), 'utf8'))
  const seasonReg = { ...src('champions-seasons.json'), ...(ctx.seasonReg ?? {}) }
  const overrides = src('pokedb-names.json')
  const look = { pokemon, items, jaNames, overrides }

  // 안내 페이지의 다운로드 링크 → 시즌 번호
  const guide = await fetchCached(ROOT, `${POKEDB}/guide/opendata`, 'opendata.html')
  const nums = [
    ...new Set(
      [...guide.matchAll(/opendata\/s(\d+)_single_ranked_teams\.json/g)].map((m) => Number(m[1])),
    ),
  ].sort((a, b) => a - b)
  if (!nums.length) throw new Error('오픈데이터 안내 페이지에서 시즌 목록을 못 찾음')

  const unknownMons = new Set()
  const unknownItems = new Set()
  const index = { single: {}, double: {} }
  const files = []
  for (const kind of KINDS) {
    // 레귤레이션 → [{ season, updated, teams }] (오래된 시즌 순)
    const byReg = new Map()
    for (const n of nums) {
      const raw = JSON.parse(
        await fetchCached(
          ROOT,
          `${POKEDB}/opendata/s${n}_${kind}_ranked_teams.json`,
          `s${n}_${kind}.json`,
        ),
      )
      const conv = convertPokedb(raw, look)
      for (const u of conv.unknownMons) unknownMons.add(u)
      for (const u of conv.unknownItems) unknownItems.add(u)
      const reg = seasonReg[conv.season]
      if (!reg || !regIds.has(reg)) {
        warn.push(
          `PokeDB 시즌 ${conv.season}: 레귤레이션을 모름 (scripts/sources/champions-seasons.json 에 추가)`,
        )
        continue
      }
      if (!conv.teams.length) continue
      const list = byReg.get(reg) ?? []
      list.push({
        id: conv.season,
        updated: String(raw.updated_at ?? '').slice(0, 10),
        teams: conv.teams,
      })
      byReg.set(reg, list)
    }
    for (const [reg, list] of byReg) {
      const fetched =
        list
          .map((s) => s.updated)
          .sort()
          .at(-1) ?? ''
      const teams = [...list].reverse().flatMap((s) => s.teams)
      const seasons = list.map(({ id, updated }) => ({ id, updated }))
      index[kind][reg] = { format: 'PokeDB', fetched, teams: teams.length }
      files.push([`${kind}-${reg}`, { format: 'PokeDB', fetched, seasons, teams }])
    }
  }
  if (unknownMons.size)
    warn.push(`PokeDB: 데이터에 없는 포켓몬 (그 파티는 뺌) ${[...unknownMons].join(', ')}`)
  if (unknownItems.size)
    warn.push(`PokeDB: 데이터에 없는 도구 (모름으로) ${[...unknownItems].join(', ')}`)
  if (!files.length) throw new Error('정리된 파티가 없음')
  return { index, files }
}

/** teams/champions/ 를 새로 쓰고 teams/index.json 의 champions 키만 바꿈 (다른 출처는 그대로) */
export function writePokedbTeams(OUT, result) {
  const write = (name, data) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(data))
  const dir = path.join(OUT, 'teams', 'champions')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  for (const [name, file] of result.files) write(`teams/champions/${name}.json`, file)
  const indexFile = path.join(OUT, 'teams', 'index.json')
  let index = {}
  try {
    index = JSON.parse(fs.readFileSync(indexFile, 'utf8'))
  } catch {
    // 처음 만드는 경우
  }
  write('teams/index.json', { ...index, champions: result.index })
}

/** 포챔스 사용률 결과(champions.mjs)에서 시즌 → 레귤레이션 (대응표에 없어 기간으로 정한 새 시즌 포함) */
export function seasonRegOf(champions) {
  const out = {}
  for (const list of Object.values(champions?.stats?.index ?? {}))
    for (const m of list) out[m.period] = m.reg
  return out
}
