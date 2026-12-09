#!/usr/bin/env node
/**
 * 生成五大联赛数据快照 data/snapshot.json
 * 数据源：ESPN 公开 scoreboard / standings / roster 接口（免 key、CORS 开放）
 * 仅在需要更新快照时运行：node scripts/build-snapshot.mjs
 * 站点运行时优先读快照（保证国内可打开），再尝试在线刷新。
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SITE = 'https://site.web.api.espn.com/apis/site/v2/sports/soccer'
const SEASON = 2026 // 2026-27 赛季
const CONCURRENCY = 6

const LEAGUES = [
  { code: 'eng.1', name: '英超', en: 'Premier League' },
  { code: 'esp.1', name: '西甲', en: 'La Liga' },
  { code: 'ita.1', name: '意甲', en: 'Serie A' },
  { code: 'ger.1', name: '德甲', en: 'Bundesliga' },
  { code: 'fra.1', name: '法甲', en: 'Ligue 1' },
  { code: 'uefa.champions', name: '欧冠', en: 'Champions League', scheduleMode: 'team' },
  { code: 'uefa.europa', name: '欧联', en: 'Europa League', scheduleMode: 'team' },
]

// 中文队名映射（覆盖当季全部球队；未命中则回退英文）
import { ZH_NAMES } from './zh-names.mjs'

// 英文国名 → 中文：用 Intl.DisplayNames 离线生成 ISO 国家表（零维护），
// 再补 ESPN 特有写法。实测快照 107 种 citizenship，自动生成覆盖 81% 球员，
// 其余 11 种由下方特例补齐。
const COUNTRY_EXTRA = {
  England: '英格兰', Scotland: '苏格兰', Wales: '威尔士',
  'Northern Ireland': '北爱尔兰', USA: '美国',
  'Republic of Ireland': '爱尔兰', 'Bosnia and Herzegovina': '波黑',
  'Congo DR': '刚果（金）', Congo: '刚果（布）',
  'Ivory Coast': '科特迪瓦', 'Cape Verde Islands': '佛得角',
}
const _enRegion = new Intl.DisplayNames(['en'], { type: 'region' })
const _zhRegion = new Intl.DisplayNames(['zh-CN'], { type: 'region' })
const COUNTRY_ZH = (() => {
  const m = {}
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b)
      try {
        const en = _enRegion.of(code)
        if (en && en !== code) m[en] = _zhRegion.of(code)
      } catch (_) { /* 非 ISO 代码，忽略 */ }
    }
  }
  return { ...m, ...COUNTRY_EXTRA }
})()
const countryZh = (name) => (name ? (COUNTRY_ZH[name] || name) : '')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function getJson(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.json()
    } catch (err) {
      if (i === tries - 1) throw err
      await sleep(400 * (i + 1))
    }
  }
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let idx = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (idx < items.length) {
        const i = idx++
        out[i] = await fn(items[i], i)
      }
    }),
  )
  return out
}
const ymd = (d) => new Date(d).toISOString().slice(0, 10).replace(/-/g, '')

function parseScore(s) {
  if (s == null || s === '') return null
  const v = typeof s === 'object' ? (s.value ?? s.displayValue) : s
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function normalizeEvent(ev, leagueCode) {
  const comp = ev.competitions?.[0]
  if (!comp) return null
  const homeC = comp.competitors?.find((c) => c.homeAway === 'home')
  const awayC = comp.competitors?.find((c) => c.homeAway === 'away')
  if (!homeC || !awayC) return null
  const state = comp.status?.type?.state
  const played = state === 'post' && comp.status?.type?.completed
  const hasScore = played || state === 'in'
  const tv = [...new Set((comp.broadcasts || []).flatMap((b) => [
    ...(b.names || []),
    ...(b.media?.shortName ? [b.media.shortName] : []),
  ]))]
  return {
    id: ev.id,
    league: leagueCode,
    ko: new Date(ev.date).toISOString(),
    timeTbd: comp.timeValid === false || undefined,
    clock: state === 'in' ? (comp.status?.displayClock || '') : undefined,
    home: {
      id: homeC.team?.id,
      name: ZH_NAMES[homeC.team?.displayName] || homeC.team?.displayName,
      en: homeC.team?.displayName,
      abbr: homeC.team?.abbreviation,
      logo: homeC.team?.logo || homeC.team?.logos?.[0]?.href || null,
      score: hasScore ? parseScore(homeC.score) : null,
      win: played ? homeC.winner === true : null,
    },
    away: {
      id: awayC.team?.id,
      name: ZH_NAMES[awayC.team?.displayName] || awayC.team?.displayName,
      en: awayC.team?.displayName,
      abbr: awayC.team?.abbreviation,
      logo: awayC.team?.logo || awayC.team?.logos?.[0]?.href || null,
      score: hasScore ? parseScore(awayC.score) : null,
      win: played ? awayC.winner === true : null,
    },
    status: state, // pre | in | post
    statusText: comp.status?.type?.description,
    venue: comp.venue?.fullName || null,
    tv,
  }
}

async function buildLeague(lg) {
  console.log(`  ▸ ${lg.name} (${lg.code})`)
  // 积分榜
  const stData = await getJson(`https://site.web.api.espn.com/apis/v2/sports/soccer/${lg.code}/standings?season=${SEASON}`)
  const entries = stData.children?.[0]?.standings?.entries || []

  const standings = entries.map((e, i) => {
    const stat = (n) => e.stats?.find((s) => s.name === n)?.displayValue
    const t = e.team
    return {
      rank: Number(stat('rank') || i + 1),
      team: { id: t.id, name: ZH_NAMES[t.displayName] || t.displayName, en: t.displayName, abbr: t.abbreviation, logo: t.logos?.[0]?.href || t.logo },
      played: Number(stat('gamesPlayed') || 0),
      w: Number(stat('wins') || 0),
      d: Number(stat('ties') || 0),
      l: Number(stat('losses') || 0),
      gf: Number(stat('pointsFor') || 0),
      ga: Number(stat('pointsAgainst') || 0),
      gd: stat('pointDifferential') || '0',
      pts: Number(stat('points') || 0),
      form: e.stats?.find((s) => s.name === 'streak')?.displayValue || '',
    }
  }).sort((a, b) => a.rank - b.rank)

  const teamIds = [...new Set(entries.map((e) => e.team?.id).filter(Boolean))]
  let calendar = []
  let rawFixtures = []

  if (lg.scheduleMode === 'team') {
    const schedChunks = await mapLimit(teamIds, CONCURRENCY, async (id) => {
      const out = []
      for (const qs of [`season=${SEASON}`, `season=${SEASON}&fixture=true`]) {
        try {
          const data = await getJson(`${SITE}/${lg.code}/teams/${id}/schedule?${qs}`)
          for (const ev of data.events || []) {
            const norm = normalizeEvent(ev, lg.code)
            if (norm) out.push(norm)
          }
        } catch (e) {
          console.warn(`    ! schedule ${id} (${qs}): ${e.message}`)
        }
      }
      return out
    })
    rawFixtures = schedChunks.flat()
  } else {
    const calData = await getJson(`${SITE}/${lg.code}/scoreboard?dates=${SEASON}0801`)
    calendar = (calData.leagues?.[0]?.calendar || []).map(ymd)
    if (!calendar.length) throw new Error(`${lg.name} 无赛程日历`)
    const days = await mapLimit(calendar, CONCURRENCY, async (d) => {
      try {
        const data = await getJson(`${SITE}/${lg.code}/scoreboard?dates=${d}`)
        return (data.events || []).map((ev) => normalizeEvent(ev, lg.code)).filter(Boolean)
      } catch (e) {
        console.warn(`    ! ${d}: ${e.message}`)
        return []
      }
    })
    rawFixtures = days.flat()
  }

  const fixtures = rawFixtures.sort((a, b) => a.ko.localeCompare(b.ko))
  // 去重
  const seen = new Set()
  const uniq = fixtures.filter((f) => (seen.has(f.id) ? false : (seen.add(f.id), true)))
  if (lg.scheduleMode === 'team') {
    calendar = [...new Set(uniq.map((f) => f.ko.slice(0, 10).replace(/-/g, '')))].sort()
  }
  // 阵容（按球队并发抓取，裁成精简字段）
  const teams = await mapLimit(teamIds, CONCURRENCY, async (id) => {
    try {
      const data = await getJson(`${SITE}/${lg.code}/teams/${id}/roster`)
      const roster = (data.athletes || []).map((a) => {
        const citizenship = a.citizenship || a.nationality || ''
        const card = (a.links || []).find((l) => (l.rel || []).includes('playercard'))?.href
        return {
          id: a.id,
          name: a.displayName,
          fullName: a.fullName || a.displayName,
          shortName: a.shortName || '',
          firstName: a.firstName || '',
          lastName: a.lastName || '',
          pos: a.position?.abbreviation || '',
          posName: a.position?.name || '',
          jersey: a.jersey || '',
          age: a.age ?? null,
          dob: (a.dateOfBirth || '').slice(0, 10) || null,
          heightIn: a.height ?? null,   // 英寸，前端换算为 cm
          weightLb: a.weight ?? null,   // 磅，前端换算为 kg
          citizenship,
          countryZh: countryZh(citizenship),
          countryCode: a.citizenshipCountry?.abbreviation || '',
          status: a.status?.name || '',
          espnUrl: card || (a.id ? `https://www.espn.com/soccer/player/_/id/${a.id}` : null),
          nationality: citizenship,    // 兼容旧字段
          headshot: a.headshot?.href || null,
        }
      })
      const t = entries.find((e) => e.team?.id === id)?.team
      return {
        id,
        name: ZH_NAMES[t?.displayName] || t?.displayName,
        en: t?.displayName,
        abbr: t?.abbreviation,
        logo: t?.logos?.[0]?.href || null,
        // ESPN roster.coach 长期滞后（如仍显示温格/休斯），主帅统一由 scripts/sync-coaches.mjs 从 Wikidata 同步
        coach: null,
        coachEn: null,
        roster,
      }
    } catch (e) {
      console.warn(`    ! roster ${id}: ${e.message}`)
      const t = entries.find((e) => e.team?.id === id)?.team
      return { id, name: ZH_NAMES[t?.displayName] || t?.displayName, en: t?.displayName, abbr: t?.abbreviation, logo: t?.logos?.[0]?.href || null, coach: null, coachEn: null, roster: [] }
    }
  })
  console.log(`    ${uniq.length} 场 / ${standings.length} 队 / ${teams.reduce((s, t) => s + t.roster.length, 0)} 名球员`)
  return { code: lg.code, name: lg.name, en: lg.en, calendar, fixtures: uniq, standings, teams }
}

async function main() {
  const onlyArg = process.argv.find((a) => a.startsWith('--only='))
  const onlySet = onlyArg ? new Set(onlyArg.slice(7).split(',').map((s) => s.trim()).filter(Boolean)) : null
  const out = join(ROOT, 'data', 'snapshot.json')

  let existingByCode = new Map()
  if (onlySet) {
    try {
      const old = JSON.parse(await readFile(out, 'utf8'))
      existingByCode = new Map((old.leagues || []).map((l) => [l.code, l]))
    } catch (_) { /* 无旧快照则全量构建目标 */ }
  }

  console.log(`生成赛事快照（赛季 ${SEASON}${onlySet ? `，仅更新: ${[...onlySet].join(', ')}` : ''}）...`)
  const leagues = []
  for (const lg of LEAGUES) {
    if (onlySet && !onlySet.has(lg.code)) {
      if (existingByCode.has(lg.code)) leagues.push(existingByCode.get(lg.code))
      continue
    }
    leagues.push(await buildLeague(lg))
  }
  const snapshot = {
    generatedAt: new Date().toISOString(),
    season: `${SEASON}-${String(SEASON + 1).slice(-2)}`,
    source: 'ESPN public API (site.web.api.espn.com)',
    leagues,
  }
  await mkdir(join(ROOT, 'data'), { recursive: true })
  await writeFile(out, JSON.stringify(snapshot))
  console.log(`\n✓ 已写入 ${out}`)
}

main().catch((e) => { console.error('✗', e.message); process.exit(1) })
