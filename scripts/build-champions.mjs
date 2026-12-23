// scripts/build-champions.mjs
//
// 포챔스 랭크배틀 사용률만 다시 받아서 public/data/usage/champions/·stats/champions/ 를 갱신한다.
// 상위 파티 화면의 포챔스 출처(teams/champions/, scripts/pokedb.mjs)도 같이 갱신한다 — 실패해도 사용률은 쓰고 기존 파일 유지.
// 게임 데이터(포켓몬·기술·도구·레귤레이션)는 받지 않고 이미 생성된 public/data/*.json 을 쓴다.
// 진행 중인 시즌(과 끝난 직후의 바로 앞 시즌)만 다시 받고, 끝난 시즌은 scripts/.cache/champions/ 캐시를 쓴다
// (캐시가 없으면 처음 한 번 전부 받음). 매일 자동 갱신: .github/workflows/champions-daily.yml
//
// 실행:  node scripts/build-champions.mjs   (npm run build:champions)
// 사용률 받기에 실패하면 파일을 쓰지 않고 종료 코드 1 (우리 데이터에 없는 이름은 경고만)

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { buildChampions, writeChampions } from './champions.mjs'
import { buildPokedbTeams, seasonRegOf, writePokedbTeams } from './pokedb.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CACHE = path.join(ROOT, 'scripts', '.cache')
const OUT = path.join(ROOT, 'public', 'data')
const UA = 'PokemonChampionsHelper/1.0 (non-commercial fan tool)'
const esbuild = createRequire(import.meta.url)('esbuild')

// fixed = 끝난 시즌 (캐시가 있으면 다시 받지 않음). 나머지는 항상 다시 받음
async function cached(url, name, fixed = false) {
  const file = path.join(CACHE, name)
  if (fixed && fs.existsSync(file)) return fs.readFileSync(file, 'utf8')
  const res = await fetch(url, { headers: { 'User-Agent': UA } })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  const text = await res.text()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  return text
}
async function importTS(rel) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8')
  const js = esbuild.transformSync(src, { loader: 'ts', format: 'esm' }).code
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
}
async function pool(list, n, fn) {
  const out = new Array(list.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(n, list.length) }, async () => {
      while (next < list.length) {
        const i = next++
        out[i] = await fn(list[i], i)
      }
    }),
  )
  return out
}

const read = (name) => JSON.parse(fs.readFileSync(path.join(OUT, name), 'utf8'))
const warn = []
const champions = await buildChampions({
  ROOT,
  cached,
  importTS,
  pool,
  warn,
  regulations: read('regulations.json'),
  pokemon: read('pokemon.json'),
  moves: read('moves.json'),
  items: read('items.json'),
  abilities: read('abilities.json'),
  natures: read('natures.json'),
})
// 우리 데이터에 없는 이름(새 폼·새 기술 등)은 빼고 진행, 받기 실패·레귤레이션 모름은 중단
const soft = (w) => w.startsWith('포챔스: 데이터에 없는')
for (const w of warn.filter(soft)) console.warn(`  - ${w}`)
const hard = warn.filter((w) => !soft(w))
if (hard.length || !champions.stats.index.single.length || !champions.stats.index.double.length) {
  console.error(`실패 (파일을 쓰지 않음):`)
  for (const w of hard) console.error(`  - ${w}`)
  process.exit(1)
}
writeChampions(OUT, champions)
const index = champions.stats.index
for (const kind of Object.keys(index)) {
  const last = index[kind].at(-1)
  console.log(`포챔스 ${kind}: 시즌 ${index[kind].length}개, 최근 ${last?.period} (${last?.date})`)
}

// ── 상위 파티 포챔스 출처 ─────────────
const teamWarn = []
try {
  const teams = await buildPokedbTeams({
    ROOT,
    importTS,
    warn: teamWarn,
    pokemon: read('pokemon.json'),
    items: read('items.json'),
    jaNames: read('names.ja.json'),
    regIds: new Set(read('regulations.json').map((r) => r.id)),
    seasonReg: seasonRegOf(champions),
  })
  writePokedbTeams(OUT, teams)
  for (const kind of Object.keys(teams.index))
    console.log(
      `상위 파티 포챔스 ${kind}: ${Object.entries(teams.index[kind])
        .map(([reg, m]) => `${reg} ${m.teams}`)
        .join(', ')}`,
    )
} catch (e) {
  teamWarn.push(`상위 파티 포챔스 자료 받기 실패 (기존 teams/champions/ 유지): ${e.message}`)
}
for (const w of teamWarn) console.warn(`  - ${w}`)
