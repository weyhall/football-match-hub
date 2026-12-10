// 轻量增量更新近期已完赛/逾期比赛的比分、关键事件（进球/红黄牌）和最新积分榜，
// 完整保留现有球队阵容及 Wikidata 校准后的主帅信息。
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ZH_NAMES } from './zh-names.mjs'

const SITE = 'https://site.web.api.espn.com/apis/site/v2/sports/soccer'
const V2 = 'https://site.web.api.espn.com/apis/v2/sports/soccer'
const SEASON = 2026

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const snapPath = join(root, 'data/snapshot.json')

function parseScore(s) {
  if (s == null || s === '') return null
  const v = typeof s === 'object' ? (s.value ?? s.displayValue) : s
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function normalizeScoreboardDetails(details) {
  const out = []
  for (const d of details || []) {
    if (!d?.scoringPlay && !d?.redCard && !d?.yellowCard) continue
    let kind = 'yellow'
    if (d.ownGoal) kind = 'og'
    else if (d.penaltyKick && d.scoringPlay) kind = 'pen'
    else if (d.scoringPlay) kind = 'goal'
    else if (d.redCard) kind = 'red'
    const athlete = d.athletesInvolved?.[0]
    out.push({
      clock: d.clock?.displayValue || '',
      sec: Number(d.clock?.value || 0),
      teamId: String(d.team?.id || ''),
      kind,
      player: athlete?.displayName || athlete?.shortName || '',
    })
  }
  return out.sort((a, b) => a.sec - b.sec)
}

function normalizeEvent(ev, leagueCode, teamNameById) {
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
  const hId = homeC.team?.id
  const aId = awayC.team?.id
  const hEn = homeC.team?.displayName
  const aEn = awayC.team?.displayName
  return {
    id: ev.id,
    league: leagueCode,
    ko: new Date(ev.date).toISOString(),
    timeTbd: comp.timeValid === false || undefined,
    clock: state === 'in' ? (comp.status?.displayClock || '') : undefined,
    home: {
      id: hId,
      name: teamNameById.get(String(hId)) || ZH_NAMES[hEn] || hEn,
      en: hEn,
      abbr: homeC.team?.abbreviation,
      logo: homeC.team?.logo || homeC.team?.logos?.[0]?.href || null,
      score: hasScore ? parseScore(homeC.score) : null,
      win: played ? homeC.winner === true : null,
    },
    away: {
      id: aId,
      name: teamNameById.get(String(aId)) || ZH_NAMES[aEn] || aEn,
      en: aEn,
      abbr: awayC.team?.abbreviation,
      logo: awayC.team?.logo || awayC.team?.logos?.[0]?.href || null,
      score: hasScore ? parseScore(awayC.score) : null,
      win: played ? awayC.winner === true : null,
    },
    status: state,
    statusText: comp.status?.type?.description,
    venue: comp.venue?.fullName || null,
    tv,
    events: normalizeScoreboardDetails(comp.details),
  }
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`)
  return res.json()
}

const snap = JSON.parse(readFileSync(snapPath, 'utf8'))
const now = Date.now()
const minMs = now - 10 * 86400 * 1000
const overdueCutoff = now - 90 * 60 * 1000
const todayUtc = new Date(now).toISOString().slice(0, 10).replace(/-/g, '')
const yesterdayUtc = new Date(now - 86400 * 1000).toISOString().slice(0, 10).replace(/-/g, '')

for (const lg of snap.leagues) {
  const teamNameById = new Map()
  for (const t of lg.teams || []) {
    if (t.id && t.name) teamNameById.set(String(t.id), t.name)
  }

  const dates = new Set([todayUtc, yesterdayUtc])
  for (const f of lg.fixtures || []) {
    if (!f.ko) continue
    const koMs = new Date(f.ko).getTime()
    if (f.status !== 'post' && koMs >= minMs && koMs <= overdueCutoff) {
      dates.add(f.ko.slice(0, 10).replace(/-/g, ''))
    }
  }

  const byId = new Map((lg.fixtures || []).map((f) => [f.id, f]))
  let updated = 0
  for (const d of [...dates].sort()) {
    try {
      const data = await getJson(`${SITE}/${lg.code}/scoreboard?dates=${d}`)
      for (const rawEv of data.events || []) {
        const norm = normalizeEvent(rawEv, lg.code, teamNameById)
        if (!norm) continue
        const prev = byId.get(norm.id)
        byId.set(norm.id, {
          ...norm,
          events: norm.events?.length ? norm.events : prev?.events,
        })
        updated++
      }
    } catch (err) {
      console.warn(`  ! [${lg.code}] ${d} failed: ${err.message}`)
    }
  }
  lg.fixtures = [...byId.values()].sort((a, b) => a.ko.localeCompare(b.ko))

  try {
    const stData = await getJson(`${V2}/${lg.code}/standings?season=${SEASON}`)
    const entries = stData.children?.[0]?.standings?.entries || []
    if (entries.length) {
      lg.standings = entries.map((e, i) => {
        const stat = (n) => e.stats?.find((s) => s.name === n)?.displayValue
        const t = e.team
        return {
          rank: Number(stat('rank') || i + 1),
          team: {
            id: t.id,
            name: teamNameById.get(String(t.id)) || ZH_NAMES[t.displayName] || t.displayName,
            en: t.displayName,
            abbr: t.abbreviation,
            logo: t.logos?.[0]?.href || t.logo,
          },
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
    }
  } catch (err) {
    console.warn(`  ! [${lg.code}] standings failed: ${err.message}`)
  }

  const stillStale = lg.fixtures.filter((f) => f.status !== 'post' && new Date(f.ko).getTime() >= minMs && new Date(f.ko).getTime() <= overdueCutoff).length
  console.log(`  ✓ ${lg.code}: synced ${dates.size} dates (${updated} events), remaining stale=${stillStale}, standings=${lg.standings?.length || 0}`)
}

snap.generatedAt = new Date().toISOString()
writeFileSync(snapPath, JSON.stringify(snap), 'utf8')
console.log('snapshot.json updated at', snap.generatedAt)
