#!/usr/bin/env node
/**
 * 生成球员中文译名映射 data/player-zh.json
 *
 * 思路（优先「确切」，不做机器音译）：
 *  1. 从快照收集每名球员的英文全名 + 出生日期（ESPN dateOfBirth）
 *  2a. 精确路径：Wikidata SPARQL 按 rdfs:label / skos:altLabel 精确匹配，取中文 label
 *  2b. 索引路径：按出生年份分段拉取「有中文维基条目 + 职业足球运动员」全量实体
 *      （英文 label / 中文维基标题 / P569），本地规范化名字后匹配，
 *      并用「完整生日 + 姓氏唯一候选」补上 en label 缺失或为昵称的球员。
 *      相比逐个 wbsearchentities 模糊搜索，请求数从上千次降到 7 次，不会触发 429
 *  3. 两条路径都用 ESPN 出生日期与 Wikidata P569 严格校验（年份一致、日期完全相同优先），
 *     剔除同名不同人的错配；无出生日期的球员一律不采纳中文译名
 *  4. 本地 OpenCC 繁→简（离线、可重复，避免 Wikimedia API 429）
 *  5. 未命中者不写入映射，前端回退显示英文原名
 *
 * 运行：node scripts/build-player-zh.mjs
 * 依赖：先跑 node scripts/build-snapshot.mjs（需要快照里的 dob 字段）；
 *       构建依赖 opencc-js（npm install opencc-js）
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as OpenCC from 'opencc-js'   // 本地繁→简，离线可重复（npm install opencc-js）

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SPARQL = 'https://query.wikidata.org/sparql'
const UA = 'FootballHub/1.0 (local data build; non-commercial fan tool)'
// 快照实测出生年份 1985–2010，分段避免单条 SPARQL 触发 60s 硬超时导致响应被截断
const YEAR_BANDS = [[1985, 1990], [1990, 1994], [1994, 1998], [1998, 2001], [2001, 2004], [2004, 2007], [2007, 2011]]
const CONCURRENCY = 2
const BATCH = 110
const LANG_ORDER = ['zh-hans', 'zh-cn', 'zh', 'zh-hant', 'zh-tw']

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// Wikidata 的某些 label 含裸控制字符，会让严格 JSON.parse 失败；先清洗再解析
function parseLoose(txt) {
  return JSON.parse(String(txt).replace(/[\x00-\x1f]/g, ' '))
}
async function getJson(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(90000),
        headers: { 'User-Agent': UA, Accept: 'application/json' },
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return parseLoose(await res.text())
    } catch (e) {
      if (i === tries - 1) throw e
      await sleep(e.message.includes('429') ? 4000 * (i + 1) : 800 * (i + 1))
    }
  }
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let idx = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) { const i = idx++; out[i] = await fn(items[i], i) }
  }))
  return out
}

// 英文名字规范化：去变音符（é→e、ğ→g、š→s）、土耳其无点 i、ł/ø/đ/ß/æ 等、
// 撇号与标点统一为空格、大小写归一。用于对齐 ESPN 与 Wikidata 的拼写差异。
function normName(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i').replace(/ł/g, 'l').replace(/ø/g, 'o').replace(/đ/g, 'd')
    .replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe')
    .replace(/ð/g, 'd').replace(/þ/g, 'th')
    .replace(/[’'`´]/g, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim().toLowerCase()
}
// 中文维基标题常带消歧义括号，如「杰克·波特 (足球运动员)」
function cleanTitle(t) {
  return String(t || '').replace(/\s*[（(][^)）]*[)）]\s*$/, '').trim()
}

// 精确路径：按 rdfs:label / skos:altLabel 精确匹配英文全名，直接取 Wikidata 中文 label
function sparqlExact(labels) {
  const values = labels.map((l) => '"' + l.replace(/["\\]/g, '') + '"@en').join(' ')
  return `SELECT DISTINCT ?en ?item ?zhLabel ?zhLang ?dob WHERE {
  VALUES ?en { ${values} }
  { ?item rdfs:label ?en } UNION { ?item skos:altLabel ?en }
  OPTIONAL { ?item rdfs:label ?zhLabel FILTER(LANG(?zhLabel) IN ("zh-hans","zh-cn","zh","zh-hant","zh-tw")) }
  BIND(LANG(?zhLabel) AS ?zhLang)
  OPTIONAL { ?item wdt:P569 ?dob }
} LIMIT 6000`
}

async function fetchBand(a, b) {
  const query = `SELECT ?item ?enLabel ?zhTitle ?dob WHERE {
    ?z schema:about ?item ; schema:isPartOf <https://zh.wikipedia.org/> ; schema:name ?zhTitle .
    ?item wdt:P106 wd:Q937857 ; wdt:P569 ?dob .
    FILTER(YEAR(?dob) >= ${a} && YEAR(?dob) < ${b})
    OPTIONAL { ?item rdfs:label ?enLabel . FILTER(LANG(?enLabel) = "en") }
  }`
  const u = new URL(SPARQL)
  u.searchParams.set('query', query)
  u.searchParams.set('format', 'json')
  const d = await getJson(u.toString())
  return d.results?.bindings || []
}

async function main() {
  const snap = JSON.parse(await readFile(join(ROOT, 'data/snapshot.json'), 'utf8'))

  // key = 英文名 + 出生日期，避免同名不同人串名
  const players = new Map()
  for (const l of snap.leagues) {
    for (const t of l.teams) {
      for (const p of t.roster) {
        if (!p.name) continue
        const key = `${p.name}|${p.dob || ''}`
        if (!players.has(key)) players.set(key, { key, name: p.name, fullName: p.fullName || p.name, dob: p.dob || null, team: t.name })
      }
    }
  }
  const list = [...players.values()]
  console.log(`球员 ${list.length} 人；按出生年份分 ${YEAR_BANDS.length} 批拉取中文维基足球运动员 ...`)

  // 1) 全量索引（请求数少，避免 w/api.php 的 429 限流）
  const bands = await mapLimit(YEAR_BANDS, CONCURRENCY, async ([a, b]) => {
    const rows = await fetchBand(a, b)
    console.log(`  · ${a}–${b}: ${rows.length} 行`)
    return rows
  })
  const all = bands.flat()
  console.log(`合计 ${all.length} 条中文维基球员记录`)

  const index = new Map()
  const dobIndex = new Map()   // 完整出生日期 -> Map<qid, 记录>；供 en label 缺失 / 昵称球员兜底
  for (const r of all) {
    const en = r.enLabel?.value
    const zh = cleanTitle(r.zhTitle?.value)
    const dob = (r.dob?.value || '').slice(0, 10)
    const qid = (r.item?.value || '').split('/').pop()
    if (!zh || !dob || !qid) continue
    const rec = { zh, dob, qid, enNorm: en ? normName(en) : '' }
    if (rec.enNorm) {
      if (!index.has(rec.enNorm)) index.set(rec.enNorm, [])
      index.get(rec.enNorm).push(rec)
    }
    if (!dobIndex.has(dob)) dobIndex.set(dob, new Map())
    if (!dobIndex.get(dob).has(qid)) dobIndex.get(dob).set(qid, rec)
  }

  // 2a) 精确路径：rdfs:label / skos:altLabel + Wikidata 中文 label（打底）
  const labelToKeys = new Map()
  for (const p of list) {
    for (const label of [...new Set([p.name, p.fullName].filter(Boolean))]) {
      if (!labelToKeys.has(label)) labelToKeys.set(label, new Set())
      labelToKeys.get(label).add(p.key)
    }
  }
  const labels = [...labelToKeys.keys()]
  const batches = []
  for (let i = 0; i < labels.length; i += BATCH) batches.push(labels.slice(i, i + BATCH))
  const exactRows = await mapLimit(batches, 3, async (batch) => {
    const u = new URL(SPARQL)
    u.searchParams.set('query', sparqlExact(batch))
    u.searchParams.set('format', 'json')
    try { const d = await getJson(u.toString()); return d.results?.bindings || [] }
    catch (e) { console.warn(`  ! 精确批次失败: ${e.message}`); return [] }
  })
  const byLabel = new Map()
  for (const r of exactRows.flat()) {
    const label = r.en?.value
    if (!label) continue
    if (!byLabel.has(label)) byLabel.set(label, [])
    byLabel.get(label).push(r)
  }
  const raw = new Map()
  for (const [label, rs] of byLabel) {
    for (const key of labelToKeys.get(label) || []) {
      const p = players.get(key)
      if (!p.dob) continue
      const best = rs
        .filter((r) => r.zhLabel?.value)
        .map((r) => {
          const wd = (r.dob?.value || '').slice(0, 10)
          return { r, score: wd === p.dob ? 3 : (wd && wd.slice(0, 4) === p.dob.slice(0, 4) ? 2 : 0) }
        })
        .filter((c) => c.score > 0)
        .sort((a, b) => b.score - a.score ||
          (LANG_ORDER.indexOf(a.r.zhLang?.value) + 9) - (LANG_ORDER.indexOf(b.r.zhLang?.value) + 9))[0]
      if (!best) continue
      const prev = raw.get(key)
      if (!prev || best.score > prev.score) {
        raw.set(key, { zh: best.r.zhLabel.value, qid: (best.r.item?.value || '').split('/').pop(), score: best.score })
      }
    }
  }
  console.log(`精确路径命中 ${raw.size} 人`)

  // 2b) 索引路径补充：规范化名字匹配中文维基标题（解决变音符 / 拼写差异）
  let noDob = 0, rejected = 0, added = 0
  for (const p of list) {
    if (!p.dob) { noDob++; continue }              // 无出生日期 → 不采纳，保证确切
    if (raw.has(p.key)) continue
    const cands = index.get(normName(p.name)) || []
    let best = cands
      .map((c) => ({ ...c, score: c.dob === p.dob ? 3 : (c.dob.slice(0, 4) === p.dob.slice(0, 4) ? 2 : 0) }))
      .filter((c) => c.score > 0)
      .sort((x, y) => y.score - x.score)[0]
    if (!best) {
      // 兜底：按「完整出生日期 + 姓氏」在中文维基球员索引里找唯一候选。
      // 可补上 en label 缺失（Jaka Bijol）或为昵称（Oli McBurnie）的情况；
      // 只在候选唯一时采纳，多个同生日候选一律放弃，避免错配。
      const byDob = [...(dobIndex.get(p.dob)?.values() || [])]
      const surname = normName(p.name).split(' ').pop()
      const refined = byDob.filter((c) => c.enNorm && surname && c.enNorm.split(' ').includes(surname))
      const pool = refined.length ? refined : byDob
      if (pool.length === 1) best = { ...pool[0], score: 3 }
    }
    if (!best) { if (cands.length) rejected++; continue }
    raw.set(p.key, { zh: best.zh, qid: best.qid, score: best.score })
    added++
  }
  console.log(`索引路径补充 ${added} 人；合计 ${raw.size} / ${list.length}；出生日期不符剔除 ${rejected} 人；无出生日期 ${noDob} 人`)
  console.log('未命中样例:', list.filter((p) => !raw.has(p.key)).slice(0, 15)
    .map((p) => `${p.name}(${p.team},${p.dob || '无dob'})`).join(' | '))

  // 3) 繁→简：本地 OpenCC（离线、可重复，避免 Wikimedia API 429）
  const toSimplified = OpenCC.Converter({ from: 't', to: 'cn' })
  const names = {}
  for (const [key, v] of raw) {
    names[key] = { zh: toSimplified(v.zh), qid: v.qid, verified: true }
  }
  console.log(`繁简转换完成: ${Object.keys(names).length}（本地 OpenCC，简体输入幂等）`)

  // 4) 输出
  const out = {
    generatedAt: new Date().toISOString(),
    source: 'Wikidata SPARQL (zhwiki sitelink + P106 + P569) + OpenCC t2s',
    method: 'Wikidata 精确 label/别名匹配 + 全量中文维基球员索引（名字规范化、完整生日+姓氏唯一候选兜底）+ ESPN 出生日期校验；本地 OpenCC 繁转简',
    totalPlayers: list.length,
    matched: Object.keys(names).length,
    names,
  }
  await writeFile(join(ROOT, 'data/player-zh.json'), JSON.stringify(out))
  console.log(`\n✓ 已写入 data/player-zh.json（${out.matched}/${out.totalPlayers}，${Math.round(out.matched / out.totalPlayers * 100)}%）`)
  console.log('  未命中者前端保留英文原名，不做音译。')
  console.log('  样例:', Object.entries(names).slice(0, 6).map(([k, v]) => k.split('|')[0] + '→' + v.zh).join(' | '))
}

main().catch((e) => { console.error('✗', e.message); process.exit(1) })
