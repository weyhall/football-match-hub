// 将 data/snapshot.json 拆分为：
// 1. data/snapshot-lite.json（去除球队详细 roster，保留 rosterCount 与基础信息，用于首屏秒开）
// 2. data/rosters/<leagueCode>.json（按联赛拆分各队球员阵容，供抽屉/球员搜索按需加载）
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const srcPath = join(root, 'data/snapshot.json')
const litePath = join(root, 'data/snapshot-lite.json')
const rostersDir = join(root, 'data/rosters')

const raw = readFileSync(srcPath, 'utf8')
const snap = JSON.parse(raw)
mkdirSync(rostersDir, { recursive: true })

const lite = {
  ...snap,
  lite: true,
  leagues: snap.leagues.map((l) => ({
    ...l,
    teams: (l.teams || []).map(({ roster, ...rest }) => ({
      ...rest,
      rosterCount: Array.isArray(roster) ? roster.length : (rest.rosterCount || 0),
    })),
  })),
}

const liteStr = JSON.stringify(lite)
writeFileSync(litePath, liteStr, 'utf8')

const fullBytes = Buffer.byteLength(raw)
const liteBytes = Buffer.byteLength(liteStr)
const savedPct = ((1 - liteBytes / fullBytes) * 100).toFixed(1)
console.log(`snapshot-lite.json ready: ${(liteBytes / 1024).toFixed(1)} KB (was ${(fullBytes / 1024).toFixed(1)} KB, saved ${savedPct}%)`)

for (const l of snap.leagues) {
  const teamsMap = {}
  for (const t of l.teams || []) {
    teamsMap[t.id] = {
      coach: t.coach || null,
      roster: Array.isArray(t.roster) ? t.roster : [],
    }
  }
  const rObj = {
    league: l.code,
    generatedAt: snap.generatedAt,
    teams: teamsMap,
  }
  const rStr = JSON.stringify(rObj)
  writeFileSync(join(rostersDir, `${l.code}.json`), rStr, 'utf8')
  console.log(`  rosters/${l.code}.json: ${(Buffer.byteLength(rStr) / 1024).toFixed(1)} KB (${(l.teams || []).length} teams)`)
}
