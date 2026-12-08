// scripts/champions.mjs
// 포챔스 랭크배틀 사용률 (Pokémon Champions Battle Data) 받기·정리·쓰기.
//   - scripts/build-data.mjs "6.8" 에서 전체 빌드와 함께
//   - scripts/build-champions.mjs 에서 포챔스만 (매일 자동 갱신, .github/workflows/champions-daily.yml)

import fs from 'node:fs'
import path from 'node:path'

// 실제 게임 랭크배틀 통계 (https://championsbattledata.com/api_guide, 출처 표기 필수 · 영구 미러/일괄 배포 금지).
// 포켓몬마다 상위 10개 목록(기술·도구·특성·성격·배분·동료 순서)과 시즌 순위뿐 — 채용률·사용 수·배틀 수·대면은 없다.
// 시즌(약 한 달, 배틀패스 시즌과 같음) → 레귤레이션은 scripts/sources/champions-seasons.json, 거기 없는 새 시즌은
// 시즌 첫 날이 들어가는 레귤레이션 기간(scripts/sources/regulation 의 period)으로 정한다. 시즌마다 마지막 스냅숏 1개만 쓴다 (날짜별 이력은 저장 안 함).
//   usage/champions/index.json = { single | double: { [레귤레이션]: { format, month, season, date } } },
//   usage/champions/{kind}-{레귤레이션}.json = 그 레귤레이션의 가장 최근 시즌 표 (UsageSet: rank, count·usage 없음, 메가는 원종에 합쳐짐)
//   stats/champions/index.json = { single | double: [{ reg, period: 시즌, months: [], date }] } (시간 순),
//   stats/champions/{kind}-{레귤레이션}-{시즌}.json, stats/champions/trend-{kind}.json = { [id]: ([순위] | 0)[] }
// 끝난 시즌은 내용이 바뀌지 않으므로 한 번만 받고(캐시 고정), 진행 중인 시즌은 --refresh 로 다시 받는다.
// 받기 실패면 기존 usage/champions/·stats/champions/ 를 유지한다
const CHAMP = 'https://championsbattledata.com'
const CHAMP_FORMATS = { single: 'Singles', double: 'Doubles' }
const CHAMP_POOL = 3 // 동시 요청 수 (서버 부담)
/** 받아서 정리 (파일은 쓰지 않음). ctx = build-data.mjs 의 공용 함수·데이터 (또는 public/data 에서 읽은 것) */
export async function buildChampions(ctx) {
  const { ROOT, cached, importTS, pool, warn, regulations } = ctx
  const { pokemon, moves, items, abilities, natures } = ctx
  const { groupRows, champUsageSet, champStatsMon, champDate, seasonRegulation } =
    await importTS('utils/championsUsage.ts')
  const seasonReg = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'scripts/sources/champions-seasons.json'), 'utf8'),
  )
  const index = JSON.parse(await cached(`${CHAMP}/api/index`, 'champions/index.json'))
  // 'M9' 같은 시즌만, 오래된 순
  const seasons = (index.seasons ?? [])
    .filter((s) => /^M\d+$/.test(s))
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
  const current = seasons[seasons.length - 1]
  const previous = seasons[seasons.length - 2]
  const regIds = new Set(regulations.map((r) => r.id))
  // 대응표에 없는 시즌: 그 시즌 첫 날(dailyDataFolders 'M9/DD_MM_YYYY' 중 가장 이른 날)이 들어가는 레귤레이션 기간으로
  const firstDay = {}
  for (const f of index.dailyDataFolders ?? []) {
    const [s, d] = f.split('/')
    const day = d && champDate(d)
    if (day && (!firstDay[s] || day < firstDay[s])) firstDay[s] = day
  }
  // 그 시즌 순위 캐시를 day('YYYY-MM-DD') 전에 받았는지 (캐시가 없으면 false = 어차피 받음)
  const cachedBefore = (season, format, day) => {
    if (!day) return false
    try {
      const t = fs.statSync(
        path.join(ROOT, 'scripts/.cache', `champions/${season}/${format}-rankings.json`),
      )
      return t.mtime.toISOString().slice(0, 10) < day
    } catch {
      return false
    }
  }
  const regOf = (season) => {
    if (seasonReg[season]) return seasonReg[season]
    const reg = firstDay[season] && seasonRegulation(firstDay[season], regulations)
    if (reg) {
      seasonReg[season] = reg // 싱글·더블에서 두 번 출력하지 않게
      console.log(`  포챔스 시즌 ${season}: ${firstDay[season]} 시작 → ${reg} (기간으로 판단)`)
    }
    return reg
  }
  // 겉모습만 다른 폼(비비용 무늬·파밀리쥐 네 식구 등)은 우리 데이터에 없음 → 앞부분이 가장 길게 맞는 종으로
  const aliased = new Map()
  const resolveMon = (id) => {
    if (pokemon[id]) return id
    for (let n = id.length - 1; n >= 4; n--)
      if (pokemon[id.slice(0, n)]) {
        aliased.set(id, id.slice(0, n))
        return id.slice(0, n)
      }
    return undefined
  }
  const look = { pokemon, moves, items, abilities, natures, resolveMon }
  const unknownMons = new Set()
  const unknownNames = new Set()
  const usageOut = { single: {}, double: {} }
  const statsIndex = { single: [], double: [] }
  const files = []
  for (const [kind, format] of Object.entries(CHAMP_FORMATS)) {
    for (const season of seasons) {
      const reg = regOf(season)
      if (!reg || !regIds.has(reg)) {
        warn.push(
          `포챔스 시즌 ${season}: 레귤레이션을 모름 (scripts/sources/champions-seasons.json 에 추가)`,
        )
        continue
      }
      // 끝난 시즌은 고정. 바로 앞 시즌은 끝난 뒤에 한 번 더 받아서 마지막 날까지 반영 (진행 중에 받은 캐시면 다시)
      const fixed =
        season !== current &&
        !(season === previous && cachedBefore(season, format, firstDay[current]))
      const rk = JSON.parse(
        await cached(
          `${CHAMP}/api/rankings?format=${format}&season=${season}&limit=1000`,
          `champions/${season}/${format}-rankings.json`,
          fixed,
        ),
      )
      const seen = new Set()
      const list = (rk.rankings ?? [])
        .map((r) => ({ ...r, id: resolveMon(r.showdownId) }))
        .filter((r) => {
          if (!r.id) unknownMons.add(r.showdownId)
          if (!r.id || seen.has(r.id)) return false
          seen.add(r.id)
          return true
        })
      let date = ''
      const mons = await pool(list, CHAMP_POOL, async (r) => {
        try {
          const j = JSON.parse(
            await cached(
              `${CHAMP}/api/battle/${format}/${r.showdownId}?season=${season}&days=1`,
              `champions/${season}/${format}/${r.showdownId}.json`,
              fixed,
            ),
          )
          const day = j.daily?.[0]
          if (!day?.rows?.length) return null
          if (day.date && champDate(day.date) > date) date = champDate(day.date)
          const g = groupRows(day.rows, look, r.id)
          for (const u of g.unknown) unknownNames.add(u)
          return { id: r.id, rank: r.position, g }
        } catch (e) {
          warn.push(`포챔스 ${season} ${format} ${r.showdownId}: ${e.message}`)
          return null
        }
      })
      const ok = mons.filter(Boolean).sort((a, b) => a.rank - b.rank)
      if (!ok.length) continue
      // 레귤레이션마다 가장 최근 시즌 표 (시즌을 오래된 순으로 돌므로 덮어쓰면 됨)
      usageOut[kind][reg] = {
        format,
        month: date.slice(0, 7),
        season,
        date,
        pokemon: Object.fromEntries(ok.map((m) => [m.id, champUsageSet(m.rank, m.g)])),
      }
      files.push([
        `${kind}-${reg}-${season}`,
        {
          reg,
          period: season,
          months: [],
          date,
          pokemon: ok.map((m) => champStatsMon(m.id, m.rank, m.g)),
        },
      ])
      statsIndex[kind].push({ reg, period: season, months: [], date })
    }
    // 추이: index 순서대로 [순위] (그 시즌 순위표에 없으면 0)
    const byName = new Map(files)
    const trend = {}
    statsIndex[kind].forEach((m, i) => {
      for (const p of byName.get(`${kind}-${m.reg}-${m.period}`).pokemon) {
        const row = (trend[p.id] ??= new Array(statsIndex[kind].length).fill(0))
        row[i] = [p.rank]
      }
    })
    files.push([`trend-${kind}`, trend])
  }
  if (aliased.size)
    console.log(`  포챔스 폼 → 종: ${[...aliased].map(([a, b]) => `${a}→${b}`).join(', ')}`)
  if (unknownMons.size) warn.push(`포챔스: 데이터에 없는 포켓몬 ${[...unknownMons].join(', ')}`)
  if (unknownNames.size)
    warn.push(`포챔스: 데이터에 없는 이름 ${[...unknownNames].sort().join(', ')}`)
  return { usage: usageOut, stats: { index: statsIndex, files } }
}

/** usage/champions/·stats/champions/ 를 새로 씀 (예전 파일은 지움) */
export function writeChampions(OUT, champions) {
  const write = (name, data) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(data))
  for (const sub of ['usage', 'stats']) {
    const dir = path.join(OUT, sub, 'champions')
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir, { recursive: true })
  }
  const index = { single: {}, double: {} }
  for (const [kind, regs] of Object.entries(champions.usage))
    for (const [reg, table] of Object.entries(regs)) {
      const { pokemon: _, ...meta } = table
      index[kind][reg] = meta
      write(`usage/champions/${kind}-${reg}.json`, table)
    }
  write('usage/champions/index.json', index)
  for (const [name, table] of champions.stats.files) write(`stats/champions/${name}.json`, table)
  write('stats/champions/index.json', champions.stats.index)
}
