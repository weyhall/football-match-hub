#!/usr/bin/env node
/**
 * 从 openfootball/football.json (GitHub 公共领域仓库) 拉取 2026-27 赛季五大联赛赛程，
 * 生成精简兜底文件 data/openfootball-fallback.json（供 R2 托管及 Worker 降级使用）。
 * 用法：node scripts/sync-openfootball.mjs
 */
import { writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SEASON = '2026-27'
const BASE = `https://raw.githubusercontent.com/openfootball/football.json/master/${SEASON}`

const MAP = [
  { code: 'eng.1', file: 'en.1.json' },
  { code: 'esp.1', file: 'es.1.json' },
  { code: 'ita.1', file: 'it.1.json' },
  { code: 'ger.1', file: 'de.1.json' },
  { code: 'fra.1', file: 'fr.1.json' },
]

async function fetchJson(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'football-match-hub/1.0' },
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.json()
    } catch (err) {
      if (i === 2) throw err
      await new Promise((r) => setTimeout(r, 600 * (i + 1)))
    }
  }
}

async function main() {
  console.log(`同步 openfootball/football.json (${SEASON})...`)
  const leagues = {}
  for (const { code, file } of MAP) {
    const raw = await fetchJson(`${BASE}/${file}`)
    const matches = (raw.matches || []).map((m) => {
      const ft = Array.isArray(m.score?.ft) && m.score.ft.length === 2
        ? [Number(m.score.ft[0]), Number(m.score.ft[1])]
        : null
      return {
        round: m.round || '',
        date: m.date || '',
        time: m.time || '',
        team1: m.team1 || '',
        team2: m.team2 || '',
        ft,
      }
    }).filter((m) => m.date && m.team1 && m.team2)
    const played = matches.filter((m) => m.ft).length
    leagues[code] = { name: raw.name || code, total: matches.length, played, matches }
    console.log(`  ▸ ${code} (${file}): ${matches.length} 场（已完赛 ${played} 场）`)
  }

  const out = {
    source: 'openfootball/football.json',
    season: SEASON,
    syncedAt: new Date().toISOString(),
    leagues,
  }
  await mkdir(join(ROOT, 'data'), { recursive: true })
  const outPath = join(ROOT, 'data', 'openfootball-fallback.json')
  await writeFile(outPath, JSON.stringify(out))
  console.log(`✓ 已写入 ${outPath}`)
}

main().catch((e) => { console.error('✗', e.message); process.exit(1) })
