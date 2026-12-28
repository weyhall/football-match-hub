import { createD1KV, migrateKvToD1, purgeExpiredKv } from './d1kv.js'

const SESSION_COOKIE = 'fmh_session'
const SESSION_TTL = 60 * 60 * 24 * 30 // 30 days
const PBKDF2_ITERS = 100000
const MAX_FAVORITES = 30
const TEAM_KEY_RE = /^((eng|esp|ita|ger|fra)\.1|uefa\.(champions|europa)):\d{1,8}$/
const USERNAME_RE = /^[\p{L}\p{N}_-]+$/u

const ESPN_SITE = 'https://site.web.api.espn.com/apis/site/v2/sports/soccer'
const ESPN_V2 = 'https://site.web.api.espn.com/apis/v2/sports/soccer'
const ESPN_NBA_SITE = 'https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba'
const ESPN_NBA_V2 = 'https://site.web.api.espn.com/apis/v2/sports/basketball/nba'
const UEFA_STANDINGS = 'https://standings.uefa.com/v1/standings'
const APIFB_BASE = 'https://v3.football.api-sports.io'
const SEASON = 2026
const APIFB_DAILY_CAP = 90 // 为 100/天免费额度留安全余量

const LEAGUE_CFG = {
  'eng.1': { apifb: 39 },
  'esp.1': { apifb: 140 },
  'ita.1': { apifb: 135 },
  'ger.1': { apifb: 78 },
  'fra.1': { apifb: 61 },
  'uefa.champions': { uefa: 1, apifb: 2 },
  'uefa.europa': { uefa: 14, apifb: 3 },
}

const R2_DATA_PATHS = {
  '/data/snapshot.json': 'snapshot.json',
  '/data/snapshot-lite.json': 'snapshot-lite.json',
  '/data/player-zh.json': 'player-zh.json',
  '/data/openfootball-fallback.json': 'openfootball-fallback.json',
}

const OPENFOOTBALL_LEAGUES = new Set(['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'])
const OPENFOOTBALL_FILES = [
  { code: 'eng.1', file: 'en.1.json' },
  { code: 'esp.1', file: 'es.1.json' },
  { code: 'ita.1', file: 'it.1.json' },
  { code: 'ger.1', file: 'de.1.json' },
  { code: 'fra.1', file: 'fr.1.json' },
]
const CRON_SCHEDULE = '0 20 * * *'

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  })
}

function parseCookies(request) {
  const raw = request.headers.get('Cookie') || ''
  const out = {}
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) out[k] = decodeURIComponent(v)
  }
  return out
}

function makeSessionCookie(token, isHttps, maxAge = SESSION_TTL) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAge}`,
  ]
  if (isHttps) parts.push('Secure')
  return parts.join('; ')
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function fromHex(hex) {
  const len = hex.length / 2
  const out = new Uint8Array(len)
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

function randomHex(byteLength) {
  const buf = new Uint8Array(byteLength)
  crypto.getRandomValues(buf)
  return toHex(buf)
}

/* ---------- Telegram Mini App initData 校验 ----------
   initData 形如 user=%7B...%7D&auth_date=...&hash=...
   校验算法（官方）：secret = HMAC_SHA256("WebAppData", bot_token)
                    data_check_string = 所有字段按 key 排序后 "k=v" 用 \n 连接（去掉 hash）
                    hash = HMAC_SHA256(secret, data_check_string)
   注意 bot_token 是 HMAC 的 key、"WebAppData" 是消息，不是反过来。 */
async function hmacSha256Raw(keyBytes, msgBytes) {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, msgBytes))
}

async function timingSafeSecretEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !provided || !expected) return false
  const enc = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(provided)),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ])
  return crypto.subtle.timingSafeEqual(a, b)
}

async function isTgSecretValid(provided, env) {
  return timingSafeSecretEqual(provided, env.TG_SECRET)
}

async function isCommentarySecretValid(provided, env) {
  return (await timingSafeSecretEqual(provided, env.TG_SECRET))
    || (await timingSafeSecretEqual(provided, env.TG_COMMENTARY_SECRET))
}

async function verifyTgInitData(initData, botToken, maxAgeSec = 86400) {
  if (typeof initData !== 'string' || !initData) return { ok: false, error: 'empty initData' }
  if (!botToken) return { ok: false, error: 'bot token 未配置' }
  const params = new URLSearchParams(initData)
  const hash = params.get('hash') || ''
  if (!hash) return { ok: false, error: 'missing hash' }
  params.delete('hash')

  const pairs = []
  for (const [k, v] of params.entries()) pairs.push(`${k}=${v}`)
  pairs.sort()
  const dataCheckString = pairs.join('\n')

  const enc = new TextEncoder()
  const secret = await hmacSha256Raw(enc.encode('WebAppData'), enc.encode(botToken))
  const expected = await hmacSha256Raw(secret, enc.encode(dataCheckString))
  const expectedHex = toHex(expected)
  // 定长比较，避免时序侧信道（经 SHA-256 归一化长度）
  if (!(await timingSafeSecretEqual(hash.toLowerCase(), expectedHex))) {
    return { ok: false, error: 'hash 校验失败' }
  }

  // 防重放：auth_date 不能太久远
  const authDate = Number(params.get('auth_date') || 0)
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSec) {
    return { ok: false, error: 'initData 已过期' }
  }

  let user = null
  try { user = JSON.parse(params.get('user') || 'null') } catch { /* ignore */ }
  if (!user?.id) return { ok: false, error: 'initData 缺少 user' }
  return { ok: true, user }
}

async function sha256Hex(str) {
  const data = new TextEncoder().encode(str)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return toHex(new Uint8Array(digest))
}

async function derivePasswordHash(password, saltHex) {
  const enc = new TextEncoder()
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: fromHex(saltHex),
      iterations: PBKDF2_ITERS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  )
  return toHex(new Uint8Array(bits))
}

async function verifyPassword(password, saltHex, expectedHex) {
  const derivedHex = await derivePasswordHash(password, saltHex)
  const a = fromHex(derivedHex)
  const b = fromHex(expectedHex)
  if (a.byteLength !== b.byteLength) return false
  return crypto.subtle.timingSafeEqual(a, b)
}

function validateUsername(raw) {
  if (typeof raw !== 'string') return { ok: false, error: '请输入用户名' }
  const trimmed = raw.trim()
  if (trimmed.length < 2 || trimmed.length > 24) {
    return { ok: false, error: '用户名长度需为 2–24 个字符' }
  }
  if (!USERNAME_RE.test(trimmed)) {
    return { ok: false, error: '用户名仅支持中英文、数字、下划线或短横线' }
  }
  return { ok: true, username: trimmed, key: trimmed.toLowerCase() }
}

function validatePassword(raw) {
  if (typeof raw !== 'string' || raw.length < 6 || raw.length > 64) {
    return { ok: false, error: '密码长度需为 6–64 个字符' }
  }
  return { ok: true, password: raw }
}

function sanitizeFavorites(arr) {
  const out = []
  const seen = new Set()
  for (const item of arr) {
    if (typeof item !== 'string' || !TEAM_KEY_RE.test(item)) return null
    if (!seen.has(item)) {
      seen.add(item)
      out.push(item)
    }
    if (out.length > MAX_FAVORITES) return null
  }
  return out
}

async function kvGetJson(env, key) {
  if (!env?.USERS_KV) return null
  try {
    return await env.USERS_KV.get(key, 'json')
  } catch {
    return null
  }
}

async function readJsonBody(request) {
  const ct = request.headers.get('Content-Type') || ''
  if (!ct.includes('application/json')) return null
  try {
    return await request.json()
  } catch (_) {
    return null
  }
}

async function createSession(env, user, isHttps) {
  const token = randomHex(32)
  const tokenHash = await sha256Hex(token)
  await env.USERS_KV.put(
    `session:${tokenHash}`,
    JSON.stringify({ usernameLower: user.username.toLowerCase(), username: user.username }),
    { expirationTtl: SESSION_TTL },
  )
  return makeSessionCookie(token, isHttps, SESSION_TTL)
}

/* Mini App 专用：账号 key 不一定是用户名的 lower，所以单独指定 */
async function createSessionForKey(env, userKey, displayName, isHttps) {
  const token = randomHex(32)
  const tokenHash = await sha256Hex(token)
  await env.USERS_KV.put(
    `session:${tokenHash}`,
    JSON.stringify({ usernameLower: userKey, username: displayName, via: 'telegram' }),
    { expirationTtl: SESSION_TTL },
  )
  return { cookie: makeSessionCookie(token, isHttps, SESSION_TTL), token }
}

async function getAuthedUser(request, env) {
  const cookies = parseCookies(request)
  // Mini App 的 WebView 可能不保存 cookie，允许用 Bearer 会话令牌兜底
  const bearer = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  const token = cookies[SESSION_COOKIE] || bearer
  if (!token) return null
  try {
    const tokenHash = await sha256Hex(token)
    const session = await env.USERS_KV.get(`session:${tokenHash}`, 'json')
    if (!session?.usernameLower) return null
    const user = await env.USERS_KV.get(`user:${session.usernameLower}`, 'json')
    if (!user) return null
    return { tokenHash, usernameLower: session.usernameLower, user }
  } catch (err) {
    // KV 抖动不应把已登录用户踢成匿名，更不该冒泡成 500
    console.error('[auth] KV read failed, treating as anonymous:', err?.message)
    return null
  }
}

function normalizeEtagToken(tag) {
  return String(tag || '').trim().replace(/^W\//i, '')
}

function etagMatches(inm, etag) {
  if (!inm || !etag) return false
  const target = normalizeEtagToken(etag)
  if (!target) return false
  for (const part of String(inm).split(',')) {
    const t = part.trim()
    if (t === '*' || normalizeEtagToken(t) === target) return true
  }
  return false
}

const DATA_CACHE_CONTROL = 'public, max-age=0, s-maxage=60, must-revalidate'

/* ---------- R2 静态数据托管（含 Cloudflare Edge Cache） ---------- */
async function serveDataFromR2(request, env, key, ctx) {
  if (!env.DATA_R2) return env.ASSETS.fetch(request)
  let cache = null
  let cacheKey = null
  try {
    cache = caches?.default || null
    if (cache) {
      cacheKey = new Request(request.url, { method: 'GET' })
      const cached = await cache.match(cacheKey)
      if (cached) {
        const etag = cached.headers.get('ETag')
        const inm = request.headers.get('If-None-Match')
        if (etagMatches(inm, etag)) {
          return new Response(null, {
            status: 304,
            headers: {
              ETag: etag,
              'Cache-Control': cached.headers.get('Cache-Control') || DATA_CACHE_CONTROL,
              'X-Storage-Source': 'r2-edge',
            },
          })
        }
        const headers = new Headers(cached.headers)
        headers.set('X-Storage-Source', 'r2-edge')
        return new Response(cached.body, { status: cached.status, headers })
      }
    }
  } catch (_) { /* 本地/无 Cache API 环境回退直读 R2 */ }

  try {
    const inm = request.headers.get('If-None-Match')
    const singleInm = inm && !inm.includes(',') && inm.trim() !== '*' ? normalizeEtagToken(inm) : ''
    const obj = await env.DATA_R2.get(key, singleInm ? { onlyIf: { etagDoesNotMatch: singleInm } } : undefined)
    if (!obj) return env.ASSETS.fetch(request)
    const etag = obj.httpEtag
    if (inm && (!('body' in obj) || !obj.body)) {
      return new Response(null, {
        status: 304,
        headers: {
          ...(etag ? { ETag: etag } : {}),
          'Cache-Control': DATA_CACHE_CONTROL,
          'X-Storage-Source': 'r2',
        },
      })
    }
    if (etagMatches(inm, etag)) {
      obj.body?.cancel?.().catch(() => {})
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': DATA_CACHE_CONTROL,
          'X-Storage-Source': 'r2',
        },
      })
    }
    const headers = new Headers()
    obj.writeHttpMetadata(headers)
    headers.set('Content-Type', 'application/json; charset=utf-8')
    if (etag) headers.set('ETag', etag)
    headers.set('Cache-Control', DATA_CACHE_CONTROL)
    headers.set('X-Storage-Source', 'r2')
    const res = new Response(obj.body, { status: 200, headers })
    if (cache && cacheKey) {
      try {
        const toCache = res.clone()
        if (ctx?.waitUntil) ctx.waitUntil(cache.put(cacheKey, toCache))
        else await cache.put(cacheKey, toCache)
      } catch (_) { /* 忽略边缘缓存写入失败 */ }
    }
    return res
  } catch (_) {
    return env.ASSETS.fetch(request)
  }
}

/* ---------- 多源实时数据代理 + KV 缓存 ---------- */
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

function normalizeEspnEvents(data, leagueCode) {
  return (data.events || []).map((ev) => {
    const c = ev.competitions?.[0]
    if (!c) return null
    const h = c.competitors?.find((x) => x.homeAway === 'home')
    const a = c.competitors?.find((x) => x.homeAway === 'away')
    if (!h || !a) return null
    const stateType = c.status?.type?.state
    const played = stateType === 'post' && c.status?.type?.completed
    const hasScore = played || stateType === 'in'
    return {
      id: ev.id,
      league: leagueCode,
      ko: new Date(ev.date).toISOString(),
      timeTbd: c.timeValid === false || undefined,
      clock: stateType === 'in' ? (c.status?.displayClock || '') : undefined,
      home: {
        id: h.team?.id,
        en: h.team?.displayName,
        abbr: h.team?.abbreviation,
        logo: h.team?.logo || h.team?.logos?.[0]?.href || null,
        score: hasScore ? parseScore(h.score) : null,
        win: played ? h.winner === true : null,
      },
      away: {
        id: a.team?.id,
        en: a.team?.displayName,
        abbr: a.team?.abbreviation,
        logo: a.team?.logo || a.team?.logos?.[0]?.href || null,
        score: hasScore ? parseScore(a.score) : null,
        win: played ? a.winner === true : null,
      },
      status: stateType,
      statusText: c.status?.type?.description,
      venue: c.venue?.fullName || null,
      tv: [...new Set((c.broadcasts || []).flatMap((b) => [
        ...(b.names || []),
        ...(b.media?.shortName ? [b.media.shortName] : []),
      ]))],
      events: normalizeScoreboardDetails(c.details),
    }
  }).filter(Boolean)
}

async function fetchJsonWithTimeout(url, init = {}, timeoutMs = 8000) {
  const headers = {
    'Accept': 'application/json',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    ...(init.headers || {}),
  }
  const started = Date.now()
  try {
    const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200)
      throw new Error(`HTTP ${res.status} ${body}`)
    }
    return await res.json()
  } catch (err) {
    // 关键：保留上游失败的具体原因，避免全局空 catch 吞掉
    console.error(`[upstream] ${url} failed after ${Date.now() - started}ms:`, err?.name, err?.message)
    throw err
  }
}

async function consumeApiFootballQuota(env) {
  if (!env.API_FOOTBALL_KEY || !env.USERS_KV) return false
  const day = new Date().toISOString().slice(0, 10)
  const key = `apifb:daily:${day}`
  const cur = Number((await env.USERS_KV.get(key)) || '0')
  if (cur >= APIFB_DAILY_CAP) return false
  await env.USERS_KV.put(key, String(cur + 1), { expirationTtl: 60 * 60 * 36 })
  return true
}

function mapApiFootballStatus(short) {
  if (['FT', 'AET', 'PEN'].includes(short)) return 'post'
  if (['1H', 'HT', '2H', 'ET', 'BT', 'P', 'LIVE', 'INT'].includes(short)) return 'in'
  return 'pre'
}

async function fetchApiFootballScoreboard(env, leagueCode, tokens) {
  const cfg = LEAGUE_CFG[leagueCode]
  if (!cfg?.apifb) return null
  const dateTok = tokens.find((t) => /^\d{8}$/.test(t)) || new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const isoDate = `${dateTok.slice(0, 4)}-${dateTok.slice(4, 6)}-${dateTok.slice(6, 8)}`
  if (!(await consumeApiFootballQuota(env))) return null
  const data = await fetchJsonWithTimeout(
    `${APIFB_BASE}/fixtures?league=${cfg.apifb}&season=${SEASON}&date=${isoDate}`,
    { headers: { 'x-apisports-key': env.API_FOOTBALL_KEY } },
  )
  return (data.response || []).map((f) => {
    const st = mapApiFootballStatus(f.fixture?.status?.short)
    const hg = f.goals?.home
    const ag = f.goals?.away
    return {
      id: `apifb-${f.fixture?.id}`,
      league: leagueCode,
      ko: new Date(f.fixture?.date).toISOString(),
      clock: st === 'in' && f.fixture?.status?.elapsed ? `${f.fixture.status.elapsed}'` : undefined,
      home: {
        id: String(f.teams?.home?.id || ''),
        en: f.teams?.home?.name,
        logo: f.teams?.home?.logo || null,
        score: hg != null ? Number(hg) : null,
        win: st === 'post' ? Boolean(f.teams?.home?.winner) : null,
      },
      away: {
        id: String(f.teams?.away?.id || ''),
        en: f.teams?.away?.name,
        logo: f.teams?.away?.logo || null,
        score: ag != null ? Number(ag) : null,
        win: st === 'post' ? Boolean(f.teams?.away?.winner) : null,
      },
      status: st,
      statusText: f.fixture?.status?.long || '',
      venue: f.fixture?.venue?.name || null,
      tv: [],
    }
  })
}

async function fetchApiFootballStandings(env, leagueCode) {
  const cfg = LEAGUE_CFG[leagueCode]
  if (!cfg?.apifb || !(await consumeApiFootballQuota(env))) return null
  const data = await fetchJsonWithTimeout(
    `${APIFB_BASE}/standings?league=${cfg.apifb}&season=${SEASON}`,
    { headers: { 'x-apisports-key': env.API_FOOTBALL_KEY } },
  )
  const rows = data.response?.[0]?.league?.standings?.[0] || []
  if (!rows.length) return null
  return rows.map((r) => ({
    rank: Number(r.rank),
    team: { en: r.team?.name || '', logo: r.team?.logo || null },
    played: Number(r.all?.played || 0),
    w: Number(r.all?.win || 0),
    d: Number(r.all?.draw || 0),
    l: Number(r.all?.lose || 0),
    gf: Number(r.all?.goals?.for || 0),
    ga: Number(r.all?.goals?.against || 0),
    gd: (r.goalsDiff > 0 ? `+${r.goalsDiff}` : String(r.goalsDiff ?? 0)),
    pts: Number(r.points || 0),
  }))
}

async function recordEdgeSync(env, source, league, kind) {
  if (!env.USERS_KV) return
  try {
    await env.USERS_KV.put(
      'live:meta:lastSync',
      JSON.stringify({ at: new Date().toISOString(), source, league, kind }),
      { expirationTtl: 60 * 60 * 24 * 7 },
    )
  } catch (_) { /* 忽略元信息写入失败 */ }
}

async function loadOpenFootball(env, url) {
  if (env.DATA_R2) {
    try {
      const obj = await env.DATA_R2.get('openfootball-fallback.json')
      if (obj) return await obj.json()
    } catch (_) { /* 继续尝试静态资产 */ }
  }
  if (env.ASSETS) {
    try {
      const res = await env.ASSETS.fetch(new URL('/data/openfootball-fallback.json', url))
      if (res.ok) return await res.json()
    } catch (_) { /* 不可用 */ }
  }
  return null
}

function localDateTimeToUtcIso(dateStr, timeStr, league) {
  const safeTime = /^\d{2}:\d{2}$/.test(timeStr || '') ? timeStr : '15:00'
  const month = Number(String(dateStr || '').slice(5, 7)) || 1
  const isSummer = month >= 4 && month <= 10
  // 英国: GMT(+0) / BST(+1)；欧陆: CET(+1) / CEST(+2)
  const offsetHours = league === 'eng.1' ? (isSummer ? 1 : 0) : (isSummer ? 2 : 1)
  const utcMs = Date.parse(`${dateStr}T${safeTime}:00Z`) - offsetHours * 3600 * 1000
  return Number.isNaN(utcMs) ? `${dateStr}T${safeTime}:00Z` : new Date(utcMs).toISOString()
}

function expandTargetDates(rawDates) {
  const out = new Set()
  const fmt = (ms) => new Date(ms).toISOString().slice(0, 10)
  for (const token of rawDates) {
    if (token === 'current') {
      const now = Date.now()
      out.add(fmt(now - 86400 * 1000))
      out.add(fmt(now))
      out.add(fmt(now + 86400 * 1000))
    } else if (/^\d{8}$/.test(token)) {
      out.add(`${token.slice(0, 4)}-${token.slice(4, 6)}-${token.slice(6, 8)}`)
    }
  }
  return out
}

async function getOpenFootballEvents(env, url, league, rawDates) {
  if (!OPENFOOTBALL_LEAGUES.has(league)) return null
  const data = await loadOpenFootball(env, url)
  const lg = data?.leagues?.[league]
  if (!lg || !Array.isArray(lg.matches)) return null

  const targetDates = expandTargetDates(rawDates)
  const events = []
  for (const m of lg.matches) {
    if (!m.date || !targetDates.has(m.date)) continue
    const hasFt = Array.isArray(m.ft) && m.ft.length === 2
    const hScore = hasFt ? Number(m.ft[0]) : null
    const aScore = hasFt ? Number(m.ft[1]) : null
    const slug = `${m.team1 || ''}-${m.team2 || ''}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)
    events.push({
      id: `of-${league}-${m.date}-${slug}`,
      league,
      ko: localDateTimeToUtcIso(m.date, m.time, league),
      round: m.round || null,
      home: {
        en: m.team1 || '',
        score: hScore,
        win: hasFt ? hScore > aScore : null,
      },
      away: {
        en: m.team2 || '',
        score: aScore,
        win: hasFt ? aScore > hScore : null,
      },
      status: hasFt ? 'post' : 'pre',
      statusText: hasFt ? '完场' : '未开赛',
      venue: null,
      tv: [],
    })
  }
  return { syncedAt: data.syncedAt || null, season: data.season || null, events }
}

async function handleOpenFootballFallback(env, url) {
  const league = url.searchParams.get('league') || ''
  if (!OPENFOOTBALL_LEAGUES.has(league)) {
    return json({ ok: false, error: '该赛事暂无 OpenFootball 兜底数据' }, 404)
  }
  const rawDates = (url.searchParams.get('dates') || 'current').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 4)
  if (!rawDates.length || !rawDates.every((d) => d === 'current' || /^\d{8}$/.test(d))) {
    return json({ ok: false, error: '无效的日期参数' }, 400)
  }
  const res = await getOpenFootballEvents(env, url, league, rawDates)
  if (!res) {
    return json({ ok: false, error: 'OpenFootball 兜底文件暂不可用' }, 503)
  }
  return json({
    ok: true,
    source: 'openfootball',
    degraded: true,
    cached: true,
    season: res.season,
    updatedAt: res.syncedAt,
    events: res.events,
  })
}

async function handleLiveScoreboard(env, url) {
  const league = url.searchParams.get('league') || ''
  if (!LEAGUE_CFG[league]) return json({ error: '无效的联赛代码' }, 400)
  const rawDates = (url.searchParams.get('dates') || 'current').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 5)
  if (!rawDates.length || !rawDates.every((d) => d === 'current' || /^\d{8}$/.test(d))) {
    return json({ error: '无效的日期参数' }, 400)
  }

  const cacheKey = `live:sb:${league}:${rawDates.join(',')}`
  if (env.USERS_KV) {
    const cached = await env.USERS_KV.get(cacheKey, 'json')
    if (cached) return json({ ...cached, cached: true })
  }

  // ESPN 的 Akamai 会封锁 Cloudflare Worker 出口 IP（实测 403）。
  // 一旦确认被封，在 KV 里记 1 小时，期间直接跳过 ESPN，避免每次请求都白打 403。
  const blockedKey = 'upstream:espn:blocked'
  let espnBlocked = false
  try {
    espnBlocked = Boolean(await env.USERS_KV?.get(blockedKey, 'json'))
  } catch (_) { /* KV 不可用时按未封禁处理 */ }

  let events = null
  let source = null
  if (!espnBlocked) {
    try {
      const payloads = await Promise.all(
        rawDates.map((d) => {
          const u = d === 'current'
            ? `${ESPN_SITE}/${league}/scoreboard`
            : `${ESPN_SITE}/${league}/scoreboard?dates=${d}`
          return fetchJsonWithTimeout(u)
        }),
      )
      const map = new Map()
      for (const data of payloads) {
        for (const ev of normalizeEspnEvents(data, league)) map.set(ev.id, ev)
      }
      events = [...map.values()]
      source = 'espn'
    } catch (err) {
      const msg = String(err?.message || '')
      if (/\b403\b|Forbidden/i.test(msg)) {
        // 全局封禁：记录到 KV，1 小时内所有联赛都跳过 ESPN
        console.warn('[scoreboard] ESPN blocked (403) from Worker egress, cooling down 1h')
        try {
          await env.USERS_KV?.put(blockedKey, JSON.stringify({ at: new Date().toISOString(), reason: msg.slice(0, 120) }), { expirationTtl: 3600 })
        } catch (_) { /* 忽略 KV 写入失败 */ }
      } else {
        console.error(`[scoreboard] ESPN failed for ${league}/${rawDates.join(',')}:`, msg.slice(0, 200))
      }
      // ESPN 失败时按需降级到 API-Football（若配置了 API_FOOTBALL_KEY）
      try {
        const fb = await fetchApiFootballScoreboard(env, league, rawDates)
        if (fb) {
          events = fb
          source = 'api-football'
        } else {
          console.warn(`[scoreboard] api-football unavailable for ${league}`)
        }
      } catch (err2) {
        console.error(`[scoreboard] api-football failed for ${league}:`, err2?.message)
      }
    }
  } else {
    console.log(`[scoreboard] ESPN in cooldown, skipping upstream for ${league}`)
  }

  if (!events) {
    // Fallback #2: OpenFootball R2 静态兜底（标记 degraded: true，避免阻断浏览器直连 ESPN）
    const ofRes = await getOpenFootballEvents(env, url, league, rawDates)
    const payload = ofRes
      ? { ok: true, source: 'openfootball', degraded: true, cached: true, updatedAt: ofRes.syncedAt, events: ofRes.events }
      : { ok: false, fallback: 'snapshot', source: 'snapshot', degraded: true, cached: true, events: [] }
    // 关键修复：降级结果也写 KV，避免每次请求都重新走完整降级链
    if (env.USERS_KV) {
      try {
        await env.USERS_KV.put(cacheKey, JSON.stringify(payload), { expirationTtl: 300 })
        await recordEdgeSync(env, payload.source, league, 'scoreboard')
      } catch (err) {
        console.error('[scoreboard] cache write failed:', err?.message)
      }
    }
    return json(payload)
  }

  const todayYmd = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const isNearToday = rawDates.includes('current') || rawDates.includes(todayYmd)
  const ttl = isNearToday ? 90 : 600
  const payload = { ok: true, source, degraded: false, cached: false, updatedAt: new Date().toISOString(), events }
  if (env.USERS_KV) {
    await env.USERS_KV.put(cacheKey, JSON.stringify(payload), { expirationTtl: ttl })
    await recordEdgeSync(env, source, league, 'scoreboard')
  }
  return json(payload)
}

async function handleLiveStandings(env, url) {
  const league = url.searchParams.get('league') || ''
  const cfg = LEAGUE_CFG[league]
  if (!cfg) return json({ error: '无效的联赛代码' }, 400)

  const cacheKey = `live:st:${league}`
  if (env.USERS_KV) {
    const cached = await env.USERS_KV.get(cacheKey, 'json')
    if (cached) return json({ ...cached, cached: true })
  }

  const blockedKey = 'upstream:espn:blocked'
  let espnBlocked = false
  try {
    espnBlocked = Boolean(await env.USERS_KV?.get(blockedKey, 'json'))
  } catch (_) { /* KV 不可用时按未封禁处理 */ }

  let standings = null
  let source = null
  try {
    if (espnBlocked) throw new Error('ESPN in cooldown')
    const stData = await fetchJsonWithTimeout(`${ESPN_V2}/${league}/standings?season=${SEASON}`)
    const entries = stData.children?.[0]?.standings?.entries || []
    if (!entries.length) throw new Error('empty standings')
    standings = entries.map((e, i) => {
      const stat = (n) => e.stats?.find((s) => s.name === n)?.displayValue
      const t = e.team
      return {
        rank: Number(stat('rank') || i + 1),
        team: { id: t.id, en: t.displayName, abbr: t.abbreviation, logo: t.logos?.[0]?.href || t.logo || null },
        played: Number(stat('gamesPlayed') || 0),
        w: Number(stat('wins') || 0),
        d: Number(stat('ties') || 0),
        l: Number(stat('losses') || 0),
        gf: Number(stat('pointsFor') || 0),
        ga: Number(stat('pointsAgainst') || 0),
        gd: stat('pointDifferential') || '0',
        pts: Number(stat('points') || 0),
      }
    }).sort((a, b) => a.rank - b.rank)
    source = 'espn'
  } catch (err) {
    console.error(`[standings] ESPN failed for ${league}:`, err?.message)
    // 与 scoreboard 共用 ESPN 封禁冷却标记；403 时续期 1 小时
    if (/\b403\b|Forbidden/i.test(String(err?.message || ''))) {
      try {
        await env.USERS_KV?.put(blockedKey, JSON.stringify({ at: new Date().toISOString(), reason: '403 from standings' }), { expirationTtl: 3600 })
      } catch (_) { /* 忽略 */ }
    }
    // 欧冠 / 欧联降级到 UEFA 官方公开积分接口
    if (cfg.uefa) {
      try {
        const uefaData = await fetchJsonWithTimeout(
          `${UEFA_STANDINGS}?competitionId=${cfg.uefa}&seasonYear=${SEASON + 1}`,
          { headers: { 'User-Agent': 'Mozilla/5.0' } },
        )
        const items = uefaData?.[0]?.items || []
        if (items.length) {
          standings = items.map((it) => ({
            rank: Number(it.rank),
            team: { en: it.team?.internationalName || '' },
            played: Number(it.played || 0),
            w: Number(it.won || 0),
            d: Number(it.drawn || 0),
            l: Number(it.lost || 0),
            gf: Number(it.goalsFor || 0),
            ga: Number(it.goalsAgainst || 0),
            gd: it.goalDifference > 0 ? `+${it.goalDifference}` : String(it.goalDifference ?? 0),
            pts: Number(it.points || 0),
          })).sort((a, b) => a.rank - b.rank)
          source = 'uefa'
        }
      } catch (err2) {
        console.error(`[standings] UEFA failed for ${league}:`, err2?.message)
      }
    }
    if (!standings) {
      try {
        const fb = await fetchApiFootballStandings(env, league)
        if (fb) {
          standings = fb
          source = 'api-football'
        }
      } catch (err3) {
        console.error(`[standings] api-football failed for ${league}:`, err3?.message)
      }
    }
  }

  if (!standings) {
    const payload = { ok: false, fallback: 'snapshot', source: 'snapshot', degraded: true, cached: true, standings: [] }
    // 关键修复：降级结果也写 KV，避免每次请求都重新走完整降级链
    if (env.USERS_KV) {
      try {
        await env.USERS_KV.put(cacheKey, JSON.stringify(payload), { expirationTtl: 300 })
        await recordEdgeSync(env, payload.source, league, 'standings')
      } catch (err) {
        console.error('[standings] cache write failed:', err?.message)
      }
    }
    return json(payload)
  }

  const payload = { ok: true, source, cached: false, updatedAt: new Date().toISOString(), standings }
  if (env.USERS_KV) {
    try {
      await env.USERS_KV.put(cacheKey, JSON.stringify(payload), { expirationTtl: 300 })
      await recordEdgeSync(env, source, league, 'standings')
    } catch (err) {
      console.error('[standings] cache write failed:', err?.message)
    }
  }
  return json(payload)
}

async function handleLiveEnrich(env, url) {
  if (!env.API_FOOTBALL_KEY) return json({ enabled: false })
  const league = url.searchParams.get('league') || ''
  const teamName = (url.searchParams.get('team') || '').trim()
  const cfg = LEAGUE_CFG[league]
  if (!cfg || !teamName) return json({ error: '参数无效' }, 400)

  const slug = `${league}_${teamName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  const r2Key = `cache/enrich/${slug}.json`
  if (env.DATA_R2) {
    const obj = await env.DATA_R2.get(r2Key)
    if (obj) {
      const data = await obj.json()
      if (Date.now() - new Date(data.updatedAt || 0).getTime() < 86400 * 1000) {
        return json({ enabled: true, cached: true, ...data })
      }
    }
  }

  if (!(await consumeApiFootballQuota(env))) {
    return json({ enabled: true, quotaReached: true })
  }
  try {
    const teamSearch = await fetchJsonWithTimeout(
      `${APIFB_BASE}/teams?search=${encodeURIComponent(teamName)}`,
      { headers: { 'x-apisports-key': env.API_FOOTBALL_KEY } },
    )
    const fbTeamId = teamSearch.response?.[0]?.team?.id
    if (!fbTeamId) return json({ enabled: true, found: false })
    if (!(await consumeApiFootballQuota(env))) return json({ enabled: true, quotaReached: true })

    const [coachRes, squadRes] = await Promise.all([
      fetchJsonWithTimeout(`${APIFB_BASE}/coachs?team=${fbTeamId}`, { headers: { 'x-apisports-key': env.API_FOOTBALL_KEY } }),
      fetchJsonWithTimeout(`${APIFB_BASE}/players/squads?team=${fbTeamId}`, { headers: { 'x-apisports-key': env.API_FOOTBALL_KEY } }),
    ])
    const payload = {
      updatedAt: new Date().toISOString(),
      source: 'api-football',
      coach: coachRes.response?.[0]?.name || null,
      players: (squadRes.response?.[0]?.players || []).map((p) => ({
        name: p.name,
        photo: p.photo || null,
        number: p.number || null,
      })),
    }
    if (env.DATA_R2) {
      await env.DATA_R2.put(r2Key, JSON.stringify(payload), { httpMetadata: { contentType: 'application/json' } })
    }
    return json({ enabled: true, cached: false, ...payload })
  } catch (_) {
    return json({ enabled: true, error: '补充数据源暂不可用' }, 502)
  }
}

const DETAIL_KIND_TAG = {
  goal: '进球',
  pen: '点球',
  og: '乌龙',
  red: '红牌',
  yellow: '黄牌',
}

function normalizeEspnSummary(raw) {
  const headerComp = raw?.header?.competitions?.[0]
  const competitors = headerComp?.competitors || []
  const homeSide = competitors.find((x) => x.homeAway === 'home')
  const awaySide = competitors.find((x) => x.homeAway === 'away')
  const homeTeamId = String(homeSide?.id || homeSide?.team?.id || '')
  const awayTeamId = String(awaySide?.id || awaySide?.team?.id || '')
  const completed = Boolean(headerComp?.status?.type?.completed)

  const events = []
  for (const k of raw?.keyEvents || []) {
    const typeSlug = String(k.type?.type || '').toLowerCase()
    const typeText = String(k.type?.text || '')
    const combined = `${typeSlug} ${typeText}`
    const isCard = /card/i.test(combined)
    const isMissedPen = /missed.*penal|penalty.*saved|penalty.*missed/i.test(combined)
    if (!k.scoringPlay && !isCard && !isMissedPen) continue

    let kind = null
    let tag = ''
    if (/own.?goal/i.test(combined)) {
      kind = 'og'
      tag = '乌龙'
    } else if (/penal/i.test(combined) && k.scoringPlay) {
      kind = 'pen'
      tag = '点球'
    } else if (isMissedPen) {
      kind = 'pen-miss'
      tag = '失点'
    } else if (k.scoringPlay) {
      kind = 'goal'
      if (/header/i.test(combined)) tag = '头球'
      else if (/volley/i.test(combined)) tag = '凌空'
      else if (/free.?kick/i.test(combined)) tag = '任意球'
      else tag = '进球'
    } else if (/yellow.*red|second.*yellow/i.test(combined)) {
      kind = 'yellow-red'
      tag = '两黄变红'
    } else if (/red/i.test(combined)) {
      kind = 'red'
      tag = '红牌'
    } else if (/yellow/i.test(combined)) {
      kind = 'yellow'
      tag = '黄牌'
    }
    if (!kind) continue

    const p0 = k.participants?.[0]?.athlete
    const p1 = k.scoringPlay ? k.participants?.[1]?.athlete : null
    const player = p0?.displayName || p0?.shortName || ''
    const rawAssist = p1?.displayName || p1?.shortName || ''
    const assist = rawAssist && rawAssist !== player ? rawAssist : ''
    events.push({
      clock: k.clock?.displayValue || '',
      sec: Number(k.clock?.value || 0),
      teamId: String(k.team?.id || ''),
      kind,
      tag,
      player,
      assist,
    })
  }

  if (!events.length && headerComp?.details?.length) {
    for (const d of normalizeScoreboardDetails(headerComp.details)) {
      events.push({ ...d, tag: DETAIL_KIND_TAG[d.kind] || '', assist: '' })
    }
  } else {
    events.sort((a, b) => a.sec - b.sec)
  }

  const boxTeams = raw?.boxscore?.teams || []
  const hBox = boxTeams.find((t) => String(t.team?.id || '') === homeTeamId) || boxTeams[0]
  const aBox = boxTeams.find((t) => String(t.team?.id || '') === awayTeamId) || boxTeams[1]
  const findStat = (box, names) => {
    const row = (box?.statistics || []).find((s) => names.includes(s.name) || names.includes(s.label))
    return row?.displayValue ?? null
  }
  const pairStat = (names) => {
    const hv = findStat(hBox, names)
    const av = findStat(aBox, names)
    return hv != null && av != null ? [String(hv), String(av)] : null
  }
  const stats = {
    possession: pairStat(['possessionPct', 'Possession']),
    shots: pairStat(['totalShots', 'SHOTS']),
    shotsOnTarget: pairStat(['shotsOnTarget', 'Shots on Target']),
    corners: pairStat(['wonCorners', 'Corner Kicks']),
    fouls: pairStat(['foulsCommitted', 'Fouls']),
    yellows: pairStat(['yellowCards', 'Yellow Cards']),
    reds: pairStat(['redCards', 'Red Cards']),
  }

  return { completed, homeTeamId, awayTeamId, events, stats }
}

async function handleLiveSummary(env, url) {
  const league = url.searchParams.get('league') || ''
  const eventId = (url.searchParams.get('event') || '').trim()
  if (!LEAGUE_CFG[league] || !/^\d{4,12}$/.test(eventId)) {
    return json({ ok: false, error: '参数无效' }, 400)
  }

  const cacheKey = `live:sum:${league}:${eventId}`
  if (env.USERS_KV) {
    const cached = await env.USERS_KV.get(cacheKey, 'json')
    if (cached) return json({ ...cached, cached: true })
  }

  const blockedKey = 'upstream:espn:blocked'
  let espnBlocked = false
  try {
    espnBlocked = Boolean(await env.USERS_KV?.get(blockedKey, 'json'))
  } catch (_) { /* 忽略 KV 错误 */ }

  if (espnBlocked) {
    return json({ ok: false, fallback: 'direct' })
  }

  try {
    const raw = await fetchJsonWithTimeout(`${ESPN_SITE}/${league}/summary?event=${eventId}`)
    const summary = normalizeEspnSummary(raw)
    const payload = { ok: true, source: 'espn', cached: false, ...summary }
    if (env.USERS_KV) {
      await env.USERS_KV.put(cacheKey, JSON.stringify(payload), {
        expirationTtl: summary.completed ? 86400 : 60,
      })
    }
    return json(payload)
  } catch (err) {
    const msg = String(err?.message || '')
    if (/\b403\b|Forbidden/i.test(msg)) {
      try {
        await env.USERS_KV?.put(blockedKey, JSON.stringify({ at: new Date().toISOString(), reason: msg.slice(0, 120) }), { expirationTtl: 3600 })
      } catch (_) { /* 忽略 */ }
    }
    return json({ ok: false, fallback: 'direct' })
  }
}

async function handleSourcesStatus(env) {
  let apifbUsedToday = null
  const [snapHead, liteHead, ofHead, lastEdgeLiveSync, lastCronRun, apifbCountRaw] = await Promise.all([
    env.DATA_R2 ? env.DATA_R2.head('snapshot.json').catch(() => null) : Promise.resolve(null),
    env.DATA_R2 ? env.DATA_R2.head('snapshot-lite.json').catch(() => null) : Promise.resolve(null),
    env.DATA_R2 ? env.DATA_R2.head('openfootball-fallback.json').catch(() => null) : Promise.resolve(null),
    env.USERS_KV ? env.USERS_KV.get('live:meta:lastSync', 'json').catch(() => null) : Promise.resolve(null),
    env.USERS_KV ? env.USERS_KV.get('cron:meta:lastRun', 'json').catch(() => null) : Promise.resolve(null),
    (env.API_FOOTBALL_KEY && env.USERS_KV)
      ? env.USERS_KV.get(`apifb:daily:${new Date().toISOString().slice(0, 10)}`).catch(() => null)
      : Promise.resolve(null),
  ])
  if (env.API_FOOTBALL_KEY && env.USERS_KV) {
    apifbUsedToday = Number(apifbCountRaw || '0')
  }
  return json({
    checkedAt: new Date().toISOString(),
    primary: 'espn',
    snapshot: {
      storage: snapHead ? 'r2' : 'assets',
      uploadedAt: snapHead?.uploaded ? new Date(snapHead.uploaded).toISOString() : null,
      sizeBytes: snapHead?.size ?? null,
      etag: snapHead?.httpEtag || snapHead?.etag || null,
    },
    snapshotLite: {
      available: Boolean(liteHead),
      storage: liteHead ? 'r2' : 'assets',
      uploadedAt: liteHead?.uploaded ? new Date(liteHead.uploaded).toISOString() : null,
      sizeBytes: liteHead?.size ?? null,
    },
    openfootball: {
      available: Boolean(ofHead),
      storage: ofHead ? 'r2' : 'assets',
      uploadedAt: ofHead?.uploaded ? new Date(ofHead.uploaded).toISOString() : null,
      sizeBytes: ofHead?.size ?? null,
      leagues: [...OPENFOOTBALL_LEAGUES],
    },
    lastEdgeLiveSync: lastEdgeLiveSync || null,
    cron: {
      enabled: true,
      schedule: CRON_SCHEDULE,
      lastRun: lastCronRun || null,
    },
    fallbacks: {
      uefaOfficial: true,
      openfootball: Boolean(ofHead),
      apiFootball: Boolean(env.API_FOOTBALL_KEY),
      wikidataCoaches: true,
    },
    storage: {
      kv: Boolean(env.USERS_KV),
      r2: Boolean(env.DATA_R2),
      d1: Boolean(env.DB),
    },
    apifb: env.API_FOOTBALL_KEY ? { usedToday: apifbUsedToday, dailyCap: APIFB_DAILY_CAP } : null,
  })
}

async function checkAuthRateLimit(request, env, action) {
  if (!env.USERS_KV) return { allowed: true }
  try {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
    const bucket = Math.floor(Date.now() / 120000)
    const key = `rl:${action}:${ip}:${bucket}`
    const count = Number((await env.USERS_KV.get(key)) || '0')
    if (count >= 12) return { allowed: false }
    await env.USERS_KV.put(key, String(count + 1), { expirationTtl: 180 })
    return { allowed: true }
  } catch (_) {
    return { allowed: true }
  }
}

/* ---------- 资讯频道（新浪体育国际足球 roll 接口 + 图片代理 + 正文提取） ---------- */
const SINA_NEWS_API = 'https://feed.mix.sina.com.cn/api/roll/get'
const SINA_IMG_HOST_OK = (host) => host === 'sinaimg.cn' || host.endsWith('.sinaimg.cn')
const SINA_ARTICLE_HOSTS = new Set(['sports.sina.com.cn', 'sports.sina.cn', 'lotto.sina.cn'])

function toHttpsUrl(raw) {
  if (typeof raw !== 'string') return ''
  const s = raw.trim()
  if (!s) return ''
  if (s.startsWith('//')) return `https:${s}`
  if (s.startsWith('http://')) return `https://${s.slice(7)}`
  return s
}

function proxySinaImageUrl(rawUrl) {
  const httpsUrl = toHttpsUrl(rawUrl)
  if (!httpsUrl) return ''
  try {
    const u = new URL(httpsUrl)
    if (u.protocol === 'https:' && SINA_IMG_HOST_OK(u.hostname)) {
      return `/api/news/img?u=${encodeURIComponent(u.toString())}`
    }
  } catch { /* ignore */ }
  return ''
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = parseInt(h, 16)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
    })
}

async function fetchSinaNewsList(limit = 20, page = 1, lid = '2504') {
  const upstreamUrl = `${SINA_NEWS_API}?pageid=13&lid=${lid}&k=&num=${limit}&page=${page}`
  const data = await fetchJsonWithTimeout(upstreamUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      Referer: 'https://sports.sina.com.cn/',
    },
  }, 8000)

  const rawList = Array.isArray(data?.result?.data) ? data.result.data : []
  const seen = new Set()
  const items = []
  for (const it of rawList) {
    const title = String(it?.title || '').trim()
    const articleUrl = toHttpsUrl(it?.url || it?.wapurl || '')
    if (!title || !articleUrl) continue
    const id = String(it?.docid || articleUrl)
    if (seen.has(id)) continue
    seen.add(id)
    const imgRaw = it?.img?.u || it?.images?.[0]?.u || ''
    const ctime = Number(it?.ctime || 0)
    items.push({
      id,
      title,
      intro: String(it?.intro || '').replace(/\s+/g, ' ').trim(),
      source: '新浪体育',
      media: String(it?.media_name || '新浪体育').trim(),
      keywords: String(it?.keywords || '').trim(),
      ctime,
      publishedAt: ctime > 0 ? new Date(ctime * 1000).toISOString() : '',
      image: proxySinaImageUrl(imgRaw),
      url: articleUrl,
    })
  }
  return items
}

const TRANSFER_RE = /转会|签约|加盟|租借|官宣|转会费|解约|续约|自由身|报价|求购|引进|离队|转投|买断|违约金|转会窗|冬窗|夏窗/

async function handleTransferNews(env, ctx) {
  const kvKey = 'news:transfer:v1'
  try {
    const pages = await Promise.all([1, 2, 3, 4, 5, 6].map((pg) =>
      fetchSinaNewsList(20, pg).catch(() => [])))
    const seen = new Set()
    const items = []
    for (const it of pages.flat()) {
      if (seen.has(it.id)) continue
      if (!TRANSFER_RE.test(`${it.title} ${it.keywords || ''} ${it.intro || ''}`)) continue
      seen.add(it.id)
      items.push(it)
    }
    items.sort((a, b) => (b.ctime || 0) - (a.ctime || 0))
    const payload = {
      ok: true, source: '新浪体育', cat: 'transfer', page: 1, limit: items.length,
      hasMore: false, items: items.slice(0, 60), fetchedAt: new Date().toISOString(),
    }
    if (env.USERS_KV && payload.items.length) {
      const w = env.USERS_KV.put(kvKey, JSON.stringify(payload), { expirationTtl: 1800 }).catch(() => {})
      if (ctx?.waitUntil) ctx.waitUntil(w)
    }
    return json(payload, 200, { 'Cache-Control': 'public, max-age=300' })
  } catch (err) {
    console.error('[transfer-news] failed:', err?.message)
    const fb = await kvGetJson(env, kvKey)
    if (fb?.items?.length) return json({ ...fb, stale: true }, 200, { 'Cache-Control': 'public, max-age=60' })
    return json({ ok: false, error: '转会资讯源暂时不可用，请稍后重试', items: [] }, 502)
  }
}

const FIFA_CODES = 'ESP FRA ARG ENG POR BRA NED BEL CRO ITA MAR GER COL MEX URU USA SUI SEN JPN DEN IRN AUT KOR ECU AUS CAN TUR UKR PAN WAL NOR SWE RUS SRB EGY POL PAR ALG CZE GRE HUN SVK SCO CIV NGA TUN CRC PER VEN SVN ROU CMR QAT UZB RSA MLI CHI IRQ KSA COD IRL JOR MKD BFA HON ALB UAE GEO JAM CPV FIN NIR BIH ISL GHA ISR BOL OMA GAB MNE GUI UGA NZL CUW ZAM BUL HAI BHR ANG SLV KOS SYR BEN CHN EQG LUX MOZ GUA PLE BLR THA TRI ARM TJK COM KGZ TAN MAD NAM MTN KEN LBY LBN VIE GAM SDN NIG KAZ IDN TOG PRK SLE MAS AZE ZIM MWI RWA CYP EST GNB SUR NCA CGO IND KUW FRO LVA TKM BOT CTA BDI DOM PHI LBR LTU HKG ETH SOL SKN NCL GUY FIJ LES YEM PUR MDA TAH SGP SWZ MYA AFG ATG VAN LCA BER MLT CUB GRN SSD PNG MDV VIN TPE AND CHA NEP BRB MSR MRI CAM BLZ DMA BRU BAN LAO BHU ASA MNG COK SAM MAC ARU DJI TLS STP CAY SRI TGA PAK GIB SOM GUM SEY LIE BAH TCA VIR VGB AIA SMR'.split(' ')

// FIFA ranking-overview 对新一期 FRS id 返回空表，只能逐国查 by-country；
// Worker 单请求子请求上限约 50，故分批汇总进 KV，前端轮询到 complete。
async function handleFifaRanking(env, ctx) {
  const kvKey = 'fifa:ranking:men:v5'
  const ua = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' }
  const cached = await kvGetJson(env, kvKey)
  if (cached?.complete && Date.now() - (cached.fetchedAtMs || 0) < 7 * 86400e3) {
    return json(cached, 200, { 'Cache-Control': 'public, max-age=300' })
  }
  try {
    const done = new Set(cached?.doneCodes || [])
    const items = Array.isArray(cached?.items) ? cached.items : []
    const batch = FIFA_CODES.filter((c) => !done.has(c)).slice(0, 40)
    const rs = await Promise.all(batch.map((c) => fetchJsonWithTimeout(
      `https://inside.fifa.com/api/rankings/by-country?gender=male&countryCode=${c}&footballType=football&locale=en`,
      { headers: ua }, 10000).then((d) => d?.rankings?.[0] || null).catch(() => null)))
    let updatedAt = cached?.updatedAt || null
    rs.forEach((r, i) => {
      done.add(batch[i])
      if (!r || r.Rank == null) return
      updatedAt = r.PublicationDateUtc || updatedAt
      items.push({
        rank: r.Rank, code: r.IdCountry || batch[i], teamId: r.IdTeam || null,
        name: r.TeamName?.[0]?.Description || batch[i],
        points: typeof r.TotalPoints === 'number' ? r.TotalPoints : null,
        prevRank: r.PrevRank ?? null,
        prevPoints: typeof r.PrevPoints === 'number' ? r.PrevPoints : null,
      })
    })
    items.sort((a, b) => a.rank - b.rank)
    // 战绩分批补：每请求再查 40 队近 18 个月比赛，取最近 5 场胜平负 + 最近一场
    const formDone = new Set(cached?.formDoneCodes || [])
    if (done.size >= FIFA_CODES.length) {
      const need = items.filter((x) => x.teamId && !formDone.has(x.code)).slice(0, 40)
      const from = new Date(Date.now() - 360 * 86400e3).toISOString().slice(0, 10) + 'T00:00:00Z'
      const to = new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10) + 'T23:59:59Z'
      await Promise.all(need.map(async (it) => {
        formDone.add(it.code)
        try {
          const d = await fetchJsonWithTimeout(
            `https://api.fifa.com/api/v3/calendar/matches?language=en&count=60&from=${from}&to=${to}&idTeam=${it.teamId}`,
            { headers: ua }, 10000)
          const played = (d?.Results || []).filter((m) =>
            m.HomeTeamScore != null && m.AwayTeamScore != null &&
            (m.Home?.IdTeam === it.teamId || m.Away?.IdTeam === it.teamId))
          played.sort((a, b) => String(a.Date).localeCompare(String(b.Date)))
          const last5 = played.slice(-5)
          it.form = last5.map((m) => {
            const home = m.Home?.IdTeam === it.teamId
            const gf = home ? m.HomeTeamScore : m.AwayTeamScore
            const ga = home ? m.AwayTeamScore : m.HomeTeamScore
            return gf > ga ? 'W' : gf < ga ? 'L' : 'D'
          })
          const lm = played[played.length - 1]
          if (lm) {
            const home = lm.Home?.IdTeam === it.teamId
            it.lastMatch = {
              date: String(lm.Date || '').slice(0, 10),
              opp: (home ? lm.Away?.Abbreviation : lm.Home?.Abbreviation) || '',
              gf: home ? lm.HomeTeamScore : lm.AwayTeamScore,
              ga: home ? lm.AwayTeamScore : lm.HomeTeamScore,
            }
          }
        } catch { /* 单队失败留空，不阻塞 */ }
      }))
    }
    const complete = done.size >= FIFA_CODES.length &&
      items.every((x) => !x.teamId || formDone.has(x.code))
    const payload = {
      ok: true, source: 'FIFA', complete, updatedAt,
      doneCodes: [...done], formDoneCodes: [...formDone], items,
      fetchedAt: new Date().toISOString(), fetchedAtMs: Date.now(),
    }
    if (env.USERS_KV) {
      await env.USERS_KV.put(kvKey, JSON.stringify(payload), { expirationTtl: 14 * 86400 }).catch(() => {})
    }
    return json(payload, 200, { 'Cache-Control': 'no-store' })
  } catch (err) {
    console.error('[fifa-ranking] failed:', err?.message)
    if (cached?.items?.length) return json({ ...cached, stale: true }, 200, { 'Cache-Control': 'public, max-age=300' })
    return json({ ok: false, error: 'FIFA 排名源暂时不可用，请稍后重试', items: [] }, 502)
  }
}

/* ---------- NBA 篮球频道 API（ESPN 赛程比分 + 东西部战绩榜） ---------- */
const NBA_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'application/json',
}

function normalizeNbaScoreboard(data) {
  const games = []
  for (const ev of data?.events || []) {
    const c = ev?.competitions?.[0]
    if (!c) continue
    const st = c.status?.type || {}
    const parseSide = (side) => {
      if (!side) return null
      const t = side.team || {}
      const totalRec = side.records?.find((r) => r.type === 'total') || side.records?.[0]
      return {
        id: String(t.id || side.id || ''),
        abbr: String(t.abbreviation || ''),
        name: String(t.displayName || ''),
        short: String(t.shortDisplayName || t.name || ''),
        logo: t.logo || t.logos?.[0]?.href || '',
        score: parseScore(side.score),
        win: Boolean(side.winner),
        record: String(totalRec?.summary || ''),
        linescores: (side.linescores || []).map((x) => Number(x.value ?? x.displayValue ?? 0)),
      }
    }
    const home = parseSide(c.competitors?.find((x) => x.homeAway === 'home'))
    const away = parseSide(c.competitors?.find((x) => x.homeAway === 'away'))
    if (!home || !away) continue
    const broadcasts = [...new Set((c.broadcasts || []).flatMap((b) => Array.isArray(b?.names) ? b.names : []).filter(Boolean))]
    games.push({
      id: String(ev.id || ''),
      ko: String(ev.date || ''),
      name: String(ev.shortName || ev.name || ''),
      status: String(st.state || 'pre'),
      clock: String(c.status?.displayClock || ''),
      period: Number(c.status?.period || 0),
      statusText: String(st.shortDetail || st.description || ''),
      venue: String(c.venue?.fullName || ''),
      broadcasts,
      home,
      away,
    })
  }
  return games
}

async function handleNbaScoreboard(request, env, url, ctx) {
  const rawDates = (url.searchParams.get('dates') || '').trim()
  const dates = /^\d{8}$/.test(rawDates) ? rawDates : ''
  const cache = caches?.default || null
  const cacheKey = new Request(url.toString(), { method: 'GET' })
  if (cache) {
    try {
      const hit = await cache.match(cacheKey)
      if (hit) return hit
    } catch { /* ignore */ }
  }

  const kvKey = `nba:sb:${dates || 'current'}`
  try {
    const upstreamUrl = `${ESPN_NBA_SITE}/scoreboard${dates ? `?dates=${dates}` : ''}`
    const data = await fetchJsonWithTimeout(upstreamUrl, { headers: NBA_HEADERS }, 8000)
    const games = normalizeNbaScoreboard(data)
    const payload = {
      ok: true,
      source: 'espn',
      dates: dates || null,
      day: data?.day?.date || null,
      games,
      fetchedAt: new Date().toISOString(),
    }
    if (env.USERS_KV) {
      const w = env.USERS_KV.put(kvKey, JSON.stringify(payload), { expirationTtl: 90 }).catch(() => {})
      if (ctx?.waitUntil) ctx.waitUntil(w)
    }
    const res = json(payload, 200, { 'Cache-Control': 'public, max-age=45' })
    if (cache) {
      const p = cache.put(cacheKey, res.clone()).catch(() => {})
      if (ctx?.waitUntil) ctx.waitUntil(p)
    }
    return res
  } catch (err) {
    console.error('[nba-scoreboard] failed:', err?.message)
    const fb = await kvGetJson(env, kvKey)
    if (fb?.ok) {
      return json({ ...fb, stale: true }, 200, { 'Cache-Control': 'public, max-age=20' })
    }
    return json({ ok: false, degraded: true, error: 'ESPN NBA 赛程暂不可用', games: [] }, 502)
  }
}

function normalizeNbaStandings(data) {
  const east = []
  const west = []
  let season = ''
  for (const child of data?.children || []) {
    const label = `${child?.name || ''} ${child?.abbreviation || ''}`.toLowerCase()
    const target = /west/.test(label) ? west : (/east/.test(label) ? east : null)
    if (!target) continue
    if (!season && child?.standings?.seasonDisplayName) {
      season = String(child.standings.seasonDisplayName)
    }
    for (const entry of child?.standings?.entries || []) {
      const t = entry?.team || {}
      const stats = Array.isArray(entry?.stats) ? entry.stats : []
      const statObj = (name) => stats.find((s) => s.name === name || s.type === name || s.displayName === name)
      const statVal = (name) => statObj(name)?.value
      const statDisp = (name) => statObj(name)?.displayValue
      const w = Number(statVal('wins') ?? 0)
      const l = Number(statVal('losses') ?? 0)
      const pctRaw = statVal('winPercent')
      const pct = Number.isFinite(Number(pctRaw))
        ? Number(pctRaw).toFixed(3).replace(/^0/, '')
        : String(statDisp('winPercent') || '.000')
      target.push({
        seed: Number(statVal('playoffSeed') ?? target.length + 1),
        id: String(t.id || ''),
        abbr: String(t.abbreviation || ''),
        name: String(t.displayName || ''),
        logo: t.logos?.[0]?.href || t.logo || '',
        w,
        l,
        pct,
        gb: String(statDisp('gamesBehind') ?? '-'),
        streak: String(statDisp('streak') ?? '-'),
        l10: String(statDisp('Last Ten Games') ?? statDisp('lastTen') ?? '-'),
        diff: String(statDisp('pointDifferential') ?? '0'),
      })
    }
  }
  east.sort((a, b) => a.seed - b.seed)
  west.sort((a, b) => a.seed - b.seed)
  return { season, east, west }
}

async function handleNbaStandings(request, env, url, ctx) {
  const cache = caches?.default || null
  const cacheKey = new Request(url.toString(), { method: 'GET' })
  if (cache) {
    try {
      const hit = await cache.match(cacheKey)
      if (hit) return hit
    } catch { /* ignore */ }
  }

  const kvKey = 'nba:standings:v1'
  try {
    const data = await fetchJsonWithTimeout(`${ESPN_NBA_V2}/standings`, { headers: NBA_HEADERS }, 9000)
    const { season, east, west } = normalizeNbaStandings(data)
    const payload = {
      ok: true,
      source: 'espn',
      season,
      east,
      west,
      fetchedAt: new Date().toISOString(),
    }
    if (env.USERS_KV && (east.length || west.length)) {
      const w = env.USERS_KV.put(kvKey, JSON.stringify(payload), { expirationTtl: 600 }).catch(() => {})
      if (ctx?.waitUntil) ctx.waitUntil(w)
    }
    const res = json(payload, 200, { 'Cache-Control': 'public, max-age=300' })
    if (cache && (east.length || west.length)) {
      const p = cache.put(cacheKey, res.clone()).catch(() => {})
      if (ctx?.waitUntil) ctx.waitUntil(p)
    }
    return res
  } catch (err) {
    console.error('[nba-standings] failed:', err?.message)
    const fb = await kvGetJson(env, kvKey)
    if (fb?.ok && (fb.east?.length || fb.west?.length)) {
      return json({ ...fb, stale: true }, 200, { 'Cache-Control': 'public, max-age=60' })
    }
    return json({ ok: false, degraded: true, error: 'ESPN NBA 战绩榜暂不可用', east: [], west: [] }, 502)
  }
}

async function handleNewsList(request, env, url, ctx) {
  const cat = url.searchParams.get('cat') || ''
  if (cat === 'transfer') return handleTransferNews(env, ctx)
  const isNba = cat === 'nba'
  const lid = isNba ? '2505' : '2504'
  const sourceLabel = isNba ? '新浪体育 · NBA' : '新浪体育'
  const page = Math.max(1, Math.min(20, parseInt(url.searchParams.get('page') || '1', 10) || 1))
  const limit = Math.max(5, Math.min(30, parseInt(url.searchParams.get('limit') || '20', 10) || 20))
  const cache = caches?.default || null
  const cacheKey = new Request(url.toString(), { method: 'GET' })
  if (cache) {
    try {
      const hit = await cache.match(cacheKey)
      if (hit) return hit
    } catch { /* ignore */ }
  }

  const kvKey = isNba ? `news:sina:nba:p${page}:l${limit}` : `news:sina:p${page}:l${limit}`
  try {
    const items = await fetchSinaNewsList(limit, page, lid)

    const payload = {
      ok: true,
      source: sourceLabel,
      cat: isNba ? 'nba' : 'football',
      page,
      limit,
      hasMore: items.length >= Math.min(limit, 10) && page < 20,
      items,
      fetchedAt: new Date().toISOString(),
    }

    if (env.USERS_KV && items.length) {
      const kvWrite = env.USERS_KV.put(kvKey, JSON.stringify(payload), { expirationTtl: 900 }).catch(() => {})
      if (ctx?.waitUntil) ctx.waitUntil(kvWrite)
    }

    const res = json(payload, 200, { 'Cache-Control': 'public, max-age=300' })
    if (cache && items.length) {
      const putTask = cache.put(cacheKey, res.clone()).catch(() => {})
      if (ctx?.waitUntil) ctx.waitUntil(putTask)
    }
    return res
  } catch (err) {
    console.error('[news] upstream failed:', err?.message)
    if (env.USERS_KV) {
      try {
        const fallback = await env.USERS_KV.get(kvKey, 'json')
        if (fallback?.items?.length) {
          return json({ ...fallback, stale: true }, 200, { 'Cache-Control': 'public, max-age=60' })
        }
      } catch { /* ignore */ }
    }
    return json({ ok: false, error: '资讯源暂时不可用，请稍后重试', items: [] }, 502)
  }
}

async function handleNewsImage(request, url, ctx) {
  const raw = url.searchParams.get('u') || ''
  let target
  try {
    target = new URL(raw)
  } catch {
    return new Response('Invalid URL', { status: 400 })
  }
  if (target.protocol !== 'https:' || !SINA_IMG_HOST_OK(target.hostname)) {
    return new Response('Forbidden host', { status: 403 })
  }

  const cache = caches?.default || null
  const cacheKey = new Request(url.toString(), { method: 'GET' })
  if (cache) {
    try {
      const hit = await cache.match(cacheKey)
      if (hit) return hit
    } catch { /* ignore */ }
  }

  try {
    const upstream = await fetch(target.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Referer: 'https://sports.sina.com.cn/',
      },
      signal: AbortSignal.timeout(8000),
    })
    if (!upstream.ok) return new Response('Upstream error', { status: 502 })
    const ct = upstream.headers.get('content-type') || ''
    if (!ct.toLowerCase().startsWith('image/')) {
      upstream.body?.cancel?.().catch(() => {})
      return new Response('Not an image', { status: 502 })
    }
    const res = new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': ct,
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    })
    if (cache) {
      const putTask = cache.put(cacheKey, res.clone()).catch(() => {})
      if (ctx?.waitUntil) ctx.waitUntil(putTask)
    }
    return res
  } catch (err) {
    console.error('[news] image proxy failed:', err?.message)
    return new Response('Image fetch failed', { status: 502 })
  }
}

async function handleNewsArticle(request, url, ctx) {
  const raw = url.searchParams.get('u') || ''
  let target
  try {
    target = new URL(raw)
  } catch {
    return json({ ok: false, error: '无效的文章链接' }, 400)
  }
  if (target.protocol !== 'https:' || !SINA_ARTICLE_HOSTS.has(target.hostname)) {
    return json({ ok: false, error: '不支持的文章域名' }, 403)
  }

  const cache = caches?.default || null
  const cacheKey = new Request(url.toString(), { method: 'GET' })
  if (cache) {
    try {
      const hit = await cache.match(cacheKey)
      if (hit) return hit
    } catch { /* ignore */ }
  }

  try {
    const upstream = await fetch(target.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Referer: 'https://sports.sina.com.cn/',
      },
      signal: AbortSignal.timeout(8000),
    })
    if (!upstream.ok) return json({ ok: false, error: `原文获取失败（${upstream.status}）` }, 502)
    const html = await upstream.text()

    let title = ''
    const h1m = html.match(/<h1[^>]*class=["'][^"']*main-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i)
      || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    if (h1m) {
      title = decodeHtmlEntities(h1m[1].replace(/<[^>]+>/g, '')).replace(/_新浪.*$/, '').trim()
    }

    let start = html.indexOf('id="artibody"')
    if (start < 0) start = html.indexOf("id='artibody'")
    if (start < 0) start = html.search(/class=["'][^"']*\barticle\b[^"']*["']/i)
    const blocks = []
    if (start >= 0) {
      let body = html.slice(start, start + 60000)
      const cutMarkers = ['publish_helper_end', 'article-bottom', 'appendQr_wrap', 'class="article-notice"', 'class="show_author"']
      let cutAt = body.length
      for (const mk of cutMarkers) {
        const idx = body.indexOf(mk)
        if (idx > 0 && idx < cutAt) cutAt = idx
      }
      body = body.slice(0, cutAt)
      // 去除 script/style 标签避免脏文本
      body = body.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')

      const tokenRe = /<p\b[^>]*>([\s\S]*?)<\/p>|<img\b[^>]*?(?:data-src|src)=["']([^"']+)["'][^>]*>/gi
      let m
      while ((m = tokenRe.exec(body)) && blocks.length < 80) {
        if (m[1] != null) {
          const text = decodeHtmlEntities(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
          if (text && !/^(原标题|责任编辑|海量资讯|新浪声明|点击进入专题|声明：)/.test(text)) {
            blocks.push({ type: 'text', text })
          }
          // 提取段内配图
          const innerImg = m[1].match(/<img\b[^>]*?(?:data-src|src)=["']([^"']+)["'][^>]*>/i)
          if (innerImg && innerImg[1]) {
            const rawImg = innerImg[1]
            if (!/(qr|icon|logo|avatar|emoji|1x1|spacer|blank)/i.test(rawImg)) {
              const proxied = proxySinaImageUrl(rawImg)
              if (proxied) blocks.push({ type: 'img', src: proxied })
            }
          }
        } else if (m[2]) {
          const rawImg = m[2]
          if (!/(qr|icon|logo|avatar|emoji|1x1|spacer|blank)/i.test(rawImg)) {
            const proxied = proxySinaImageUrl(rawImg)
            if (proxied) blocks.push({ type: 'img', src: proxied })
          }
        }
      }
    }

    const res = json({ ok: true, title, url: target.toString(), blocks }, 200, { 'Cache-Control': 'public, max-age=1800' })
    if (cache && blocks.length) {
      const putTask = cache.put(cacheKey, res.clone()).catch(() => {})
      if (ctx?.waitUntil) ctx.waitUntil(putTask)
    }
    return res
  } catch (err) {
    console.error('[news] article extract failed:', err?.message)
    return json({ ok: false, error: '正文解析失败，请点击查看原文' }, 502)
  }
}

async function handleApi(request, env, url, ctx) {
  try {
    return await routeApi(request, env, url, ctx)
  } catch (err) {
    // 兜底：任何未捕获异常都返回结构化 JSON，避免把原始 500 暴露给前端
    console.error('[api] unhandled error on', url.pathname, err?.stack || err)
    return json({ error: '服务暂时不可用，请稍后重试' }, 500)
  }
}

async function routeApi(request, env, url, ctx) {
  const method = request.method.toUpperCase()
  const isHttps = url.protocol === 'https:'

  if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
    const origin = request.headers.get('Origin')
    if (origin && origin !== url.origin) {
      return json({ error: '非法跨站请求' }, 403)
    }
  }

  if (url.pathname === '/api/live/scoreboard' && method === 'GET') {
    return handleLiveScoreboard(env, url)
  }
  if (url.pathname === '/api/live/standings' && method === 'GET') {
    return handleLiveStandings(env, url)
  }
  if (url.pathname === '/api/live/summary' && method === 'GET') {
    return handleLiveSummary(env, url)
  }
  if (url.pathname === '/api/live/enrich' && method === 'GET') {
    return handleLiveEnrich(env, url)
  }
  if (url.pathname === '/api/fallback/openfootball' && method === 'GET') {
    return handleOpenFootballFallback(env, url)
  }
  if (url.pathname === '/api/sources/status' && method === 'GET') {
    return handleSourcesStatus(env)
  }
  if (url.pathname === '/api/news' && method === 'GET') {
    return handleNewsList(request, env, url, ctx)
  }
  if (url.pathname === '/api/news/img' && method === 'GET') {
    return handleNewsImage(request, url, ctx)
  }
  if (url.pathname === '/api/news/article' && method === 'GET') {
    return handleNewsArticle(request, url, ctx)
  }
  if (url.pathname === '/api/fifa-ranking' && method === 'GET') {
    return handleFifaRanking(env, ctx)
  }
  if (url.pathname === '/api/nba/scoreboard' && method === 'GET') {
    return handleNbaScoreboard(request, env, url, ctx)
  }
  if (url.pathname === '/api/nba/standings' && method === 'GET') {
    return handleNbaStandings(request, env, url, ctx)
  }

  if (url.pathname === '/api/me' && method === 'GET') {
    const auth = await getAuthedUser(request, env)
    if (!auth) return json({ authenticated: false, user: null })
    return json({
      authenticated: true,
      user: { username: auth.user.username, favorites: auth.user.favorites || [] },
    })
  }

  if (url.pathname === '/api/register' && method === 'POST') {
    const rl = await checkAuthRateLimit(request, env, 'register')
    if (!rl.allowed) {
      return json({ error: '操作过于频繁，请 2 分钟后再试' }, 429, { 'Retry-After': '120' })
    }
    const body = await readJsonBody(request)
    if (!body) return json({ error: '请求格式错误' }, 400)
    const uCheck = validateUsername(body.username)
    if (!uCheck.ok) return json({ error: uCheck.error }, 400)
    const pCheck = validatePassword(body.password)
    if (!pCheck.ok) return json({ error: pCheck.error }, 400)

    const userKvKey = `user:${uCheck.key}`
    const existing = await env.USERS_KV.get(userKvKey)
    if (existing) {
      return json({ error: '该用户名已被注册，请换一个或直接登录' }, 409)
    }

    const saltHex = randomHex(16)
    const hashHex = await derivePasswordHash(pCheck.password, saltHex)
    const user = {
      username: uCheck.username,
      saltHex,
      hashHex,
      createdAt: new Date().toISOString(),
      favorites: [],
    }
    await env.USERS_KV.put(userKvKey, JSON.stringify(user))
    const cookie = await createSession(env, user, isHttps)
    return json(
      { user: { username: user.username, favorites: [] } },
      201,
      { 'Set-Cookie': cookie },
    )
  }

  if (url.pathname === '/api/login' && method === 'POST') {
    const rl = await checkAuthRateLimit(request, env, 'login')
    if (!rl.allowed) {
      return json({ error: '操作过于频繁，请 2 分钟后再试' }, 429, { 'Retry-After': '120' })
    }
    const body = await readJsonBody(request)
    if (!body) return json({ error: '请求格式错误' }, 400)
    const uCheck = validateUsername(body.username)
    const pCheck = validatePassword(body.password)
    if (!uCheck.ok || !pCheck.ok) {
      return json({ error: '用户名或密码错误' }, 401)
    }

    const user = await env.USERS_KV.get(`user:${uCheck.key}`, 'json')
    if (!user || !user.saltHex || !user.hashHex) {
      return json({ error: '用户名或密码错误' }, 401)
    }
    const ok = await verifyPassword(pCheck.password, user.saltHex, user.hashHex)
    if (!ok) return json({ error: '用户名或密码错误' }, 401)

    const cookie = await createSession(env, user, isHttps)
    return json(
      { user: { username: user.username, favorites: user.favorites || [] } },
      200,
      { 'Set-Cookie': cookie },
    )
  }

  if (url.pathname === '/api/logout' && method === 'POST') {
    const cookies = parseCookies(request)
    const bearer = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
    const token = cookies[SESSION_COOKIE] || bearer
    if (token) {
      const tokenHash = await sha256Hex(token)
      await env.USERS_KV.delete(`session:${tokenHash}`)
    }
    return json({ ok: true }, 200, { 'Set-Cookie': makeSessionCookie('', isHttps, 0) })
  }

  if (url.pathname === '/api/favorites' && method === 'GET') {
    const auth = await getAuthedUser(request, env)
    if (!auth) return json({ error: '请先登录' }, 401)
    return json({ favorites: auth.user.favorites || [] })
  }

  if (url.pathname === '/api/favorites' && method === 'PUT') {
    const auth = await getAuthedUser(request, env)
    if (!auth) return json({ error: '请先登录' }, 401)
    const body = await readJsonBody(request)
    if (!body || !Array.isArray(body.favorites)) {
      return json({ error: '参数无效' }, 400)
    }
    const clean = sanitizeFavorites(body.favorites)
    if (!clean) {
      return json({ error: `球队格式无效或数量超过上限（最多 ${MAX_FAVORITES} 支）` }, 400)
    }
    auth.user.favorites = clean
    await env.USERS_KV.put(`user:${auth.usernameLower}`, JSON.stringify(auth.user))
    return json({ favorites: clean })
  }

  // 手动触发数据同步（需登录，避免被匿名滥用打爆上游）
  // Cron 未按时触发时可从管理界面点「立即同步」
  if (url.pathname === '/api/sync/run' && method === 'POST') {
    const auth = await getAuthedUser(request, env)
    if (!auth) return json({ error: '请先登录' }, 401)
    const rl = await checkAuthRateLimit(request, env, 'sync')
    if (!rl.allowed) return json({ error: '操作过于频繁，请 2 分钟后再试' }, 429, { 'Retry-After': '120' })
    const summary = await runScheduledSync(env)
    return json({ ok: true, summary })
  }

  /* ---- Telegram Mini App ---- */
  if (url.pathname === '/api/tg/init' && method === 'POST') {
    const body = await readJsonBody(request)
    if (!body?.initData) return json({ error: '缺少 initData' }, 400)
    const v = await verifyTgInitData(body.initData, env.TG_BOT_TOKEN, 86400)
    if (!v.ok) {
      console.error('[tma] initData 校验失败:', v.error)
      return json({ ok: false, error: 'Telegram 身份校验失败，请重新打开' }, 401)
    }
    const tgUser = v.user
    const uid = String(tgUser.id)

    // 身份映射：优先看这个 Telegram 用户之前是否已绑定过网站账号
    let userKey = null
    let displayName = ''
    let isNew = false
    try {
      const link = JSON.parse((await env.USERS_KV.get(`tg:uid:${uid}`)) || 'null')
      if (link?.userKey) userKey = link.userKey
      const chat = JSON.parse((await env.USERS_KV.get(`tg:chat:${uid}`)) || 'null')
      if (!userKey && chat?.userKey) userKey = chat.userKey
    } catch { /* 脏数据忽略 */ }

    if (userKey) {
      // 已有账号：沿用它的显示名
      try {
        const u = JSON.parse((await env.USERS_KV.get(`user:${userKey}`)) || 'null')
        displayName = u?.username || ''
      } catch { /* ignore */ }
    } else {
      // 首次进入 Mini App：直接建一个以 Telegram 身份为锚的账号
      isNew = true
      userKey = `tg${uid}`
      displayName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ') || tgUser.username || `用户${uid.slice(-4)}`
      const exists = await env.USERS_KV.get(`user:${userKey}`)
      if (!exists) {
        await env.USERS_KV.put(`user:${userKey}`, JSON.stringify({
          username: displayName,
          via: 'telegram',
          tgId: uid,
          createdAt: new Date().toISOString(),
          favorites: [],
        }))
      }
      // 双向对齐：让机器人推送也能直接找到这个账号
      await env.USERS_KV.put(`tg:uid:${uid}`, JSON.stringify({ userKey }))
      await env.USERS_KV.put(`tg:chat:${uid}`, JSON.stringify({ userKey, boundAt: Date.now() }))
    }

    const { cookie, token: sessionToken } = await createSessionForKey(env, userKey, displayName || userKey, isHttps)
    let favorites = []
    try {
      const u = JSON.parse((await env.USERS_KV.get(`user:${userKey}`)) || 'null')
      favorites = Array.isArray(u?.favorites) ? u.favorites : []
      if (!displayName) displayName = u?.username || userKey
    } catch { /* ignore */ }

    return json(
      {
        ok: true,
        isNew,
        sessionToken,
        user: {
          username: displayName || userKey,
          favorites,
          telegram: {
            id: uid,
            username: tgUser.username || '',
            firstName: tgUser.first_name || '',
            photoUrl: tgUser.photo_url || '',
          },
        },
      },
      200,
      { 'Set-Cookie': cookie },
    )
  }
  /* ---- Telegram 推送 ---- */
  if (url.pathname === '/api/tg/webhook' && method === 'POST') {
    return tgHandleWebhook(request, env, url)
  }
  if (url.pathname === '/api/tg/tick' && method === 'GET') {
    if (!(await isTgSecretValid(url.searchParams.get('s'), env))) return json({ ok: false }, 404)
    return json({ ok: true, ...(await tgRunTick(env)) })
  }
  if (url.pathname === '/api/tg/news-tick' && method === 'GET') {
    if (!(await isTgSecretValid(url.searchParams.get('s'), env))) return json({ ok: false }, 404)
    const force = url.searchParams.get('force') === '1'
    const dry = url.searchParams.get('dry') === '1'
    return json({ ok: true, ...(await tgPushNewsTick(env, { force, dry })) })
  }
  if (url.pathname === '/api/tg/bind-link' && method === 'POST') {
    const auth = await getAuthedUser(request, env)
    if (!auth) return json({ error: '请先登录' }, 401)
    const token = tgRandomToken()
    await env.USERS_KV.put(`tg:bind:${token}`, JSON.stringify({ userKey: auth.usernameLower }), { expirationTtl: 900 })
    return json({ token })
  }
  if (url.pathname === '/api/tg/status' && method === 'GET') {
    const auth = await getAuthedUser(request, env)
    if (!auth) return json({ error: '请先登录' }, 401)
    let bound = null
    try {
      const listed = (await env.USERS_KV.list({ prefix: 'tg:chat:' })).keys || []
      for (const k of listed) {
        const c = await kvGetJson(env, k.name)
        if (c?.userKey === auth.usernameLower) { bound = Number(k.name.slice('tg:chat:'.length)); break }
      }
    } catch { /* ignore */ }
    return json({ bound: Boolean(bound), chatId: bound || null, botUsername: String(env.TG_BOT_USERNAME || '').replace(/^@/, '') })
  }
  /* NAS 上报实时比分 → 立即比对并推送（抓取在 NAS，推送在 Worker） */
  if (url.pathname === '/api/tg/commentary' && method === 'POST') {
    const sParam = url.searchParams.get('s')
    if (!(await isCommentarySecretValid(sParam, env))) return json({ ok: false }, 404)
    const body = await readJsonBody(request)
    const matches = Array.isArray(body?.matches) ? body.matches : null
    if (!matches) return json({ ok: false, error: 'matches 必须是数组' }, 400)
    const r = await tgPushCommentary(env, matches)
    return json({ ok: true, ...r })
  }
  /* 中文赛况分推诊断（不回 chat/group id 原值，只回状态） */
  if (url.pathname === '/api/admin/commentary-status' && method === 'GET') {
    const sParam = url.searchParams.get('s')
    if (!(await timingSafeSecretEqual(sParam, env.TG_COMMENTARY_SECRET))) return json({ ok: false }, 404)
    const out = []
    try {
      const listed = (await env.USERS_KV.list({ prefix: 'tg:chat:' })).keys || []
      for (const k of listed) {
        const chatId = k.name.slice('tg:chat:'.length)
        const c = await kvGetJson(env, k.name)
        const user = c?.userKey ? await kvGetJson(env, `user:${c.userKey}`) : null
        const groupId = c?.userKey ? await env.USERS_KV.get(`tg:commgroup:${c.userKey}`) : null
        const topics = []
        if (groupId) {
          const tl = (await env.USERS_KV.list({ prefix: `tg:topic:${groupId}:` })).keys || []
          for (const t of tl) topics.push(t.name.split(':').pop())
        }
        out.push({
          commentaryOn: Boolean(await env.USERS_KV.get(`tg:commentary:${chatId}`)),
          muted: Boolean(await env.USERS_KV.get(`tg:mute:${chatId}`)),
          favorites: user?.favorites || [],
          groupBound: Boolean(groupId),
          topicTeamIds: topics,
        })
      }
    } catch (err) { return json({ ok: false, error: err?.message }) }
    return json({ ok: true, chats: out })
  }
  if (url.pathname === '/api/tg/live' && method === 'POST') {
    if (!(await isTgSecretValid(url.searchParams.get('s'), env))) return json({ ok: false }, 404)
    const body = await readJsonBody(request)
    const matches = Array.isArray(body?.matches) ? body.matches : null
    if (!matches) return json({ ok: false, error: 'matches 必须是数组' }, 400)
    const r = await tgPushLiveBatch(env, matches)
    return json({ ok: true, ...r })
  }
  /* 一次性配置：设置 bot 左下角「菜单键」+ 命令列表（不暴露 bot token，用 Worker 自己的 secret 调）
     GET /api/admin/setup-tma?s=<TG_SECRET>                  → 普通菜单键（点开展开命令列表）
     GET /api/admin/setup-tma?s=<TG_SECRET>&mode=webapp&url= → 菜单键直接打开 Mini App
     GET /api/admin/setup-tma?s=<TG_SECRET>&chat=<chatId>     → 只改某个 chat */
  if (url.pathname === '/api/admin/setup-tma' && method === 'GET') {
    if (!(await isTgSecretValid(url.searchParams.get('s'), env))) return json({ ok: false }, 404)
    if (!env.TG_BOT_TOKEN) return json({ ok: false, error: 'bot token 未配置' }, 400)

    /* audit=1：只读，不改任何设置。看「默认」和「某 chat」各是什么，排查为什么没生效 */
    if (url.searchParams.get('audit') === '1') {
      const chatQ = url.searchParams.get('chat')
      const getBtn = async (cid) => {
        const u = new URL(`${TG_API}/bot${env.TG_BOT_TOKEN}/getChatMenuButton`)
        if (cid) u.searchParams.set('chat_id', cid)
        try {
          const r = await fetch(u.toString())
          const j = await r.json()
          return { status: r.status, result: j?.result ?? null, raw: j?.description || null }
        } catch (err) { return { error: err?.message } }
      }
      const getCmds = async (cid) => {
        const u = new URL(`${TG_API}/bot${env.TG_BOT_TOKEN}/getMyCommands`)
        if (cid) u.searchParams.set('chat_id', cid)
        try {
          const r = await fetch(u.toString())
          const j = await r.json()
          return (j?.result || []).map((c) => `/${c.command}`)
        } catch { return null }
      }
      const out = {
        defaultMenuButton: await getBtn(null),
        defaultCommands: await getCmds(null),
      }
      if (chatQ) {
        out.chat = chatQ
        out.chatMenuButton = await getBtn(chatQ)
        out.chatCommands = await getCmds(chatQ)
      }
      // 列一下已绑定的 chat，方便逐个修
      try {
        const listed = (await env.USERS_KV.list({ prefix: 'tg:chat:' })).keys || []
        out.boundChats = listed.map((k) => Number(k.name.slice('tg:chat:'.length)))
      } catch { out.boundChats = null }
      return json({ ok: true, audit: out })
    }

    const target = url.searchParams.get('url') || 'https://sport.1007.us.ci/'
    const mode = url.searchParams.get('mode') || 'commands'
    if (mode === 'webapp' && !/^https:\/\//.test(target)) return json({ ok: false, error: 'url 必须是 https' }, 400)
    const chat = url.searchParams.get('chat')

    const payload = mode === 'webapp'
      ? { menu_button: { type: 'web_app', text: '⚽ 打开球赛一站通', web_app: { url: target } } }
      : { menu_button: { type: 'commands' } }
    if (chat) payload.chat_id = Number(chat)

    let res
    try {
      res = await fetch(`${TG_API}/bot${env.TG_BOT_TOKEN}/setChatMenuButton`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    } catch (err) {
      return json({ ok: false, error: `请求 Telegram 失败: ${err?.message}` }, 502)
    }
    const body = await res.text()
    if (!res.ok) return json({ ok: false, status: res.status, telegram: body.slice(0, 400) }, 400)

    // 菜单键点开展示的是命令列表，必须一起注册，否则点开是空的
    let cmdRes = null
    try {
      const cres = await fetch(`${TG_API}/bot${env.TG_BOT_TOKEN}/setMyCommands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commands: TG_COMMANDS }),
      })
      cmdRes = { ok: cres.ok, body: (await cres.text()).slice(0, 300) }
    } catch (err) {
      cmdRes = { ok: false, error: err?.message }
    }

    // 顺便回读确认
    const verifyUrl = new URL(`${TG_API}/bot${env.TG_BOT_TOKEN}/getChatMenuButton`)
    if (chat) verifyUrl.searchParams.set('chat_id', chat)
    let current = null
    try {
      const vres = await fetch(verifyUrl.toString())
      current = await vres.json()
    } catch { /* ignore */ }

    // 回读已注册的命令，确认菜单键点开有内容
    let commands = null
    try {
      const cver = await fetch(`${TG_API}/bot${env.TG_BOT_TOKEN}/getMyCommands`)
      const cjson = await cver.json()
      commands = (cjson?.result || []).map((c) => `/${c.command}`)
    } catch { /* ignore */ }

    return json({
      ok: true, mode, target: mode === 'webapp' ? target : null,
      chat: chat || 'default', telegram: body,
      current: current?.result || null, setMyCommands: cmdRes, commands,
    })
  }
  /* 用独立 webhook secret 注册 webhook + 命令列表（不依赖 TG_SECRET，
     避免轮换 TG_SECRET 影响 NAS 上报与 GitHub tick 的既有链路）
     GET /api/admin/setup-webhook?s=<TG_WEBHOOK_SECRET> */
  if (url.pathname === '/api/admin/setup-webhook' && method === 'GET') {
    if (!(await timingSafeSecretEqual(url.searchParams.get('s'), env.TG_WEBHOOK_SECRET))) return json({ ok: false }, 404)
    if (!env.TG_BOT_TOKEN) return json({ ok: false, error: 'bot token 未配置' }, 400)
    const hookRes = await fetch(`${TG_API}/bot${env.TG_BOT_TOKEN}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: `${url.origin}/api/tg/webhook`,
        secret_token: env.TG_WEBHOOK_SECRET,
        allowed_updates: ['message', 'callback_query'],
        drop_pending_updates: true,
      }),
    })
    const hookBody = await hookRes.json().catch(() => null)
    const cmdRes = await fetch(`${TG_API}/bot${env.TG_BOT_TOKEN}/setMyCommands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commands: TG_COMMANDS }),
    })
    const cmdBody = await cmdRes.json().catch(() => null)
    const infoRes = await fetch(`${TG_API}/bot${env.TG_BOT_TOKEN}/getWebhookInfo`)
    const infoBody = await infoRes.json().catch(() => null)
    return json({ ok: Boolean(hookBody?.ok), setWebhook: hookBody, setMyCommands: cmdBody?.ok ?? null, webhookInfo: infoBody?.result || null })
  }
  /* 诊断 + 自愈：查 webhook 注册情况；带 fix=1 时把 webhook 重置为当前 secret
     GET /api/tg/diag?s=<TG_SECRET>&chat=<chatId>&fix=1
     常见故障：TG_SECRET 轮换后忘了重设 webhook，Telegram 仍用旧 s 打过来 → Worker 返回 404
     → 用户点按钮「没反应」（pending_update_count 会一直涨，last_error 显示 404）*/
  if (url.pathname === '/api/tg/diag' && method === 'GET') {
    if (!(await isTgSecretValid(url.searchParams.get('s'), env))) return json({ ok: false }, 404)
    if (!env.TG_BOT_TOKEN) return json({ ok: false, error: 'bot token 未配置' }, 400)
    const chatId = Number(url.searchParams.get('chat') || 0)
    const fix = url.searchParams.get('fix') === '1'
    const out = { steps: [] }

    const call = async (method, payload, isGet) => {
      const u = `${TG_API}/bot${env.TG_BOT_TOKEN}/${method}`
      const res = await fetch(u, isGet ? undefined : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {}),
      })
      const text = await res.text()
      let body = null
      try { body = JSON.parse(text) } catch { body = text.slice(0, 300) }
      return { status: res.status, body }
    }

    out.steps.push({ name: 'getMe', ...(await call('getMe', null, true)) })
    out.steps.push({ name: 'getWebhookInfo', ...(await call('getWebhookInfo', null, true)) })

    if (fix) {
      const hookUrl = `${url.origin}/api/tg/webhook?s=${env.TG_SECRET}`
      out.steps.push({
        name: 'setWebhook',
        target: hookUrl.replace(env.TG_SECRET, '<secret>'),
        ...(await call('setWebhook', {
          url: hookUrl,
          allowed_updates: ['message', 'callback_query'],
          drop_pending_updates: true,
        })),
      })
      out.steps.push({ name: 'getWebhookInfoAfter', ...(await call('getWebhookInfo', null, true)) })
    }

    if (chatId) {
      out.steps.push({
        name: 'sendMessage',
        ...(await call('sendMessage', {
          chat_id: chatId,
          text: '🩺 *诊断消息*\n如果你能看到这条，说明消息通道正常。',
          parse_mode: 'Markdown',
          reply_markup: await tgMenuKeyboard(env, chatId),
        })),
      })
      out.steps.push({ name: 'getChat', ...(await call('getChat', { chat_id: chatId })) })
    }
    return json({ ok: true, ...out })
  }
  /* 增量更新快照比分（NAS 每分钟调用，和实时推送共用同一份抓取结果）
     POST /api/admin/patch-snapshot?s=<TG_SECRET>
     body: { matches:[{ id, home:{score}, away:{score}, status, statusText, clock }] }
     只改已存在场次的比分/状态，不动其他字段；找不到的 id 忽略。
     这样网页端的进行中比分也能跟着每分钟更新，不依赖 GitHub Actions 的 cron。 */
  if (url.pathname === '/api/admin/patch-snapshot' && method === 'POST') {
    if (!(await isTgSecretValid(url.searchParams.get('s'), env))) return json({ ok: false }, 404)
    if (!env.DATA_R2) return json({ ok: false, error: 'R2 未绑定' }, 400)
    const body = await readJsonBody(request)
    const matches = Array.isArray(body?.matches) ? body.matches : null
    if (!matches?.length) return json({ ok: false, error: 'matches 必须是数组' }, 400)

    let snap = null
    try {
      const obj = await env.DATA_R2.get('snapshot.json')
      if (obj?.body) snap = await obj.json()
    } catch (err) { console.error('[patch] read snapshot failed:', err?.message) }
    if (!snap?.leagues?.length) return json({ ok: false, error: '快照不存在' }, 400)

    const byId = new Map()
    for (const m of matches) {
      if (m?.id) byId.set(String(m.id), m)
    }
    const applyPatch = (root) => {
      let n = 0
      let live = false
      let eventsPatched = 0
      for (const lg of root.leagues || []) {
        for (const f of lg.fixtures || []) {
          const m = byId.get(String(f.id))
          if (!m) continue
          const hs = m.home?.score
          const as = m.away?.score
          if (typeof hs === 'number') f.home.score = hs
          if (typeof as === 'number') f.away.score = as
          if (m.finished) f.status = 'post'
          else if (m.status === 'in' || hs != null) f.status = 'in'
          if (m.statusText) f.statusText = m.statusText
          if (m.clock) f.clock = m.clock
          // 事件（进球球员/红黄牌）：NAS 已从 scoreboard 归一化，直接写进快照，
          // 让进行中比赛的「关键事件」也能实时更新（原来只有全量刷新才补）
          if (Array.isArray(m.events) && m.events.length) {
            f.events = m.events
              .filter((e) => e?.kind)
              .map((e) => ({
                clock: e.clock || '',
                sec: Number(e.sec || 0),
                teamId: String(e.teamId || ''),
                kind: e.kind,
                playerId: String(e.playerId || ''),
                player: e.player || '',
              }))
              .sort((a, b) => a.sec - b.sec)
            eventsPatched++
          }
          if (hs != null || as != null) {
            if (f.status === 'post') {
              if (hs > as) { f.home.win = true; f.away.win = false }
              else if (as > hs) { f.home.win = false; f.away.win = true }
              else { f.home.win = false; f.away.win = false }
            } else {
              live = true
            }
          }
          n++
        }
      }
      return { n, live, eventsPatched }
    }

    const r = applyPatch(snap)
    if (!r.n) return json({ ok: true, patched: 0 })
    snap.generatedAt = new Date().toISOString()

    // 页面实际读的是 lite 版，必须一起改，否则刷新了也看不到
    let lite = null
    try {
      const obj = await env.DATA_R2.get('snapshot-lite.json')
      if (obj?.body) lite = await obj.json()
    } catch { /* 没有 lite 就跳过 */ }
    const litePatched = lite ? applyPatch(lite) : { n: 0 }
    if (lite) lite.generatedAt = snap.generatedAt

    try {
      await env.DATA_R2.put('snapshot.json', JSON.stringify(snap), { httpMetadata: { contentType: 'application/json' } })
      if (lite) await env.DATA_R2.put('snapshot-lite.json', JSON.stringify(lite), { httpMetadata: { contentType: 'application/json' } })
    } catch (err) {
      return json({ ok: false, error: `写 R2 失败: ${err?.message}` }, 500)
    }
    return json({
      ok: true, patched: r.n, litePatched: litePatched.n, touchedLive: r.live,
      eventsPatched: r.eventsPatched,
      generatedAt: snap.generatedAt,
    })
  }
  if (url.pathname === '/api/admin/push-snapshot' && method === 'POST') {
    if (!(await isTgSecretValid(url.searchParams.get('s'), env))) return json({ ok: false }, 404)
    if (!env.DATA_R2) return json({ ok: false, error: 'R2 未绑定' }, 400)
    const body = await readJsonBody(request)
    if (!body?.snapshot?.leagues?.length) return json({ ok: false, error: '快照格式无效' }, 400)
    const payload = JSON.stringify(body.snapshot)
    await env.DATA_R2.put('snapshot.json', payload, { httpMetadata: { contentType: 'application/json' } })
    if (body.lite) {
      await env.DATA_R2.put('snapshot-lite.json', JSON.stringify(body.lite), { httpMetadata: { contentType: 'application/json' } })
    }
    // playerZh 是可选的：不传就保留 R2 里现有的，避免被空对象覆盖清空
    if (body.playerZh && Object.keys(body.playerZh).length) {
      await env.DATA_R2.put('player-zh.json', JSON.stringify(body.playerZh), { httpMetadata: { contentType: 'application/json' } })
    }
    return json({ ok: true, bytes: payload.length, generatedAt: body.snapshot.generatedAt })
  }
  if (url.pathname === '/api/admin/migrate-kv' && method === 'POST') {
    if (!(await isTgSecretValid(url.searchParams.get('s'), env))) return json({ ok: false }, 404)
    if (!env.DB || !env.LEGACY_KV) return json({ ok: false, error: 'DB 或 LEGACY_KV 未绑定' }, 400)
    const r = await migrateKvToD1(env.DB, env.LEGACY_KV)
    return json({ ok: true, ...r })
  }
  if (url.pathname === '/api/tg/debug-results' && method === 'GET') {
    if (!(await isTgSecretValid(url.searchParams.get('s'), env))) return json({ ok: false }, 404)
    const chatId = url.searchParams.get('chat')
    const diag = []
    const r = await tgResultsText(env, chatId, diag)
    return json({ ok: true, text: r.text, diag })
  }
  /* 调试用：只渲染文本不发送，便于核对菜单输出
     ?s=&chat=&menu=today|favs|results|team&league=<code>&team=<id> */
  if (url.pathname === '/api/tg/debug-text' && method === 'GET') {
    if (!(await isTgSecretValid(url.searchParams.get('s'), env))) return json({ ok: false }, 404)
    const chatId = url.searchParams.get('chat')
    const which = url.searchParams.get('menu') || 'today'
    if (which === 'team') {
      const r = await tgTeamScheduleText(env, chatId, url.searchParams.get('league'), url.searchParams.get('team'))
      return json({ ok: true, text: r.text })
    }
    if (which === 'stand') {
      const r = await tgStandingsText(env, chatId, url.searchParams.get('league') || 'eng.1', url.searchParams.get('page') || 'top')
      return json({ ok: true, text: r.text })
    }
    const r = which === 'favs'
      ? await tgFavsText(env, chatId)
      : which === 'results'
        ? await tgResultsText(env, chatId)
        : await tgTodayText(env, chatId)
    return json({ ok: true, text: r.text, teams: r.teams || undefined })
  }
  if (url.pathname === '/api/tg/unbind' && method === 'POST') {
    const auth = await getAuthedUser(request, env)
    if (!auth) return json({ error: '请先登录' }, 401)
    let removed = 0
    try {
      const listed = (await env.USERS_KV.list({ prefix: 'tg:chat:' })).keys || []
      for (const k of listed) {
        try {
          if (JSON.parse(await env.USERS_KV.get(k.name) || 'null')?.userKey === auth.usernameLower) {
            await env.USERS_KV.delete(k.name)
            removed++
          }
        } catch { /* 脏数据跳过 */ }
      }
    } catch { /* ignore */ }
    return json({ ok: true, removed })
  }

  if (url.pathname === '/api/favorites/toggle' && method === 'POST') {
    const auth = await getAuthedUser(request, env)
    if (!auth) return json({ error: '请先登录' }, 401)
    const body = await readJsonBody(request)
    const teamKey = body?.teamKey
    if (typeof teamKey !== 'string' || !TEAM_KEY_RE.test(teamKey)) {
      return json({ error: '球队标识无效' }, 400)
    }

    const current = Array.isArray(auth.user.favorites) ? [...auth.user.favorites] : []
    const idx = current.indexOf(teamKey)
    let favorited = false
    if (idx >= 0) {
      current.splice(idx, 1)
      favorited = false
    } else {
      if (current.length >= MAX_FAVORITES) {
        return json({ error: `最多只能关注 ${MAX_FAVORITES} 支球队` }, 400)
      }
      current.push(teamKey)
      favorited = true
    }

    auth.user.favorites = current
    await env.USERS_KV.put(`user:${auth.usernameLower}`, JSON.stringify(auth.user))
    return json({ favorited, favorites: current })
  }

  return json({ error: 'Not found' }, 404)
}

/* ---------- Cloudflare Cron 定时自动同步 ---------- */
async function syncOpenFootballToR2(env) {
  if (!env.DATA_R2) return { ok: false, reason: 'no_r2' }
  const out = {
    source: 'openfootball/football.json',
    season: '2026-27',
    syncedAt: new Date().toISOString(),
    leagues: {},
  }
  let totalMatches = 0
  let totalPlayed = 0
  for (const { code, file } of OPENFOOTBALL_FILES) {
    const raw = await fetchJsonWithTimeout(
      `https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/${file}`,
      {},
      12000,
    )
    const matches = (raw.matches || []).map((m) => {
      const ft = Array.isArray(m.score?.ft) && m.score.ft.length === 2
        ? [Number(m.score.ft[0]), Number(m.score.ft[1])]
        : null
      return {
        round: m.round || null,
        date: m.date || null,
        time: m.time || null,
        team1: m.team1 || '',
        team2: m.team2 || '',
        ft,
      }
    })
    const played = matches.filter((m) => m.ft !== null).length
    out.leagues[code] = {
      name: raw.name || code,
      total: matches.length,
      played,
      matches,
    }
    totalMatches += matches.length
    totalPlayed += played
  }
  await env.DATA_R2.put('openfootball-fallback.json', JSON.stringify(out), {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  })
  return { ok: true, leagues: Object.keys(out.leagues).length, totalMatches, totalPlayed }
}

async function syncUefaStandingsCron(env) {
  const updated = []
  for (const code of ['uefa.champions', 'uefa.europa']) {
    const cfg = LEAGUE_CFG[code]
    try {
      const uefaData = await fetchJsonWithTimeout(
        `${UEFA_STANDINGS}?competitionId=${cfg.uefa}&seasonYear=${SEASON + 1}`,
        { headers: { 'User-Agent': 'Mozilla/5.0' } },
        10000,
      )
      const items = uefaData?.[0]?.items || []
      if (!items.length) continue
      const standings = items.map((it) => ({
        rank: Number(it.rank),
        team: { en: it.team?.internationalName || '' },
        played: Number(it.played || 0),
        w: Number(it.won || 0),
        d: Number(it.drawn || 0),
        l: Number(it.lost || 0),
        gf: Number(it.goalsFor || 0),
        ga: Number(it.goalsAgainst || 0),
        gd: it.goalDifference > 0 ? `+${it.goalDifference}` : String(it.goalDifference ?? 0),
        pts: Number(it.points || 0),
      })).sort((a, b) => a.rank - b.rank)
      if (env.USERS_KV) {
        const payload = { ok: true, source: 'uefa', cached: false, updatedAt: new Date().toISOString(), standings }
        await env.USERS_KV.put(`live:st:${code}`, JSON.stringify(payload), { expirationTtl: 60 * 60 * 6 })
        await recordEdgeSync(env, 'uefa', code, 'standings')
      }
      updated.push({ code, rows: standings.length })
    } catch (_) { /* 单项失败不中断 */ }
  }
  return updated
}

async function runScheduledSync(env) {
  const started = Date.now()
  let openfootball = { ok: false }
  let uefaStandings = []
  try {
    openfootball = await syncOpenFootballToR2(env)
  } catch (err) {
    openfootball = { ok: false, error: String(err?.message || err).slice(0, 120) }
  }
  try {
    uefaStandings = await syncUefaStandingsCron(env)
  } catch (err) {
    console.error('[cron] uefa standings sync failed:', err?.message)
  }
  let d1Purged = null
  if (env.DB) {
    d1Purged = await purgeExpiredKv(env.DB)
  }

  const summary = {
    at: new Date().toISOString(),
    ok: Boolean(openfootball.ok || uefaStandings.length > 0),
    durationMs: Date.now() - started,
    openfootball,
    uefaStandings,
    ...(d1Purged ? { d1Purged } : {}),
  }
  console.log('[cron] sync summary:', JSON.stringify(summary))
  if (env.USERS_KV) {
    try {
      await env.USERS_KV.put('cron:meta:lastRun', JSON.stringify(summary), { expirationTtl: 60 * 60 * 24 * 30 })
    } catch (err) {
      console.error('[cron] KV write failed:', err?.message)
    }
  } else {
    console.error('[cron] USERS_KV binding missing!')
  }
  return summary
}

/* ---------- Telegram 推送：赛前提醒 / 赛后战报 ---------- */
const TG_API = 'https://api.telegram.org'
const TG_PRE_LEAD_MS = 60 * 60 * 1000   // 开赛前 60 分钟提醒
const TG_POST_WINDOW_MS = 3 * 60 * 60 * 1000 // 完场 3 小时内补推（tick 粒度兜底）
// tick 冷却：外部定时器每 1 分钟打一次，留 10s 余量防重复
const TG_TICK_COOLDOWN_MS = 50 * 1000

function tgRandomToken() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789'
  const buf = new Uint8Array(8)
  crypto.getRandomValues(buf)
  let s = ''
  for (let i = 0; i < 8; i++) s += chars[buf[i] % chars.length]
  return s
}

async function tgSend(token, chatId, text, extra = {}) {
  try {
    const res = await fetch(`${TG_API}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'Markdown', ...extra }),
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) console.error('[tg] send failed', res.status, (await res.text().catch(() => '')).slice(0, 160))
    return res.ok
  } catch (err) {
    console.error('[tg] send error:', err?.message)
    return false
  }
}

async function tgApi(token, method, payload) {
  try {
    const res = await fetch(`${TG_API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.ok) {
      console.error('[tg]', method, 'failed', res.status, data?.description || '')
      return null
    }
    return data.result
  } catch (err) {
    console.error('[tg]', method, 'error:', err?.message)
    return null
  }
}

/* 按关注球队分话题推送：话题群里一支队一个 topic，thread id 缓存在 KV。
   建话题要求机器人是群管理员且有「管理话题」权限；失败返回 null，调用方回退私聊。 */
async function tgEnsureTopic(env, groupId, teamId, teamName) {
  const key = `tg:topic:${groupId}:${teamId}`
  try {
    const cached = await env.USERS_KV.get(key)
    if (cached) return Number(cached)
  } catch { /* ignore */ }
  const topic = await tgApi(env.TG_BOT_TOKEN, 'createForumTopic', {
    chat_id: groupId,
    name: String(teamName || teamId).slice(0, 128),
  })
  const threadId = topic?.message_thread_id
  if (!threadId) return null
  try { await env.USERS_KV.put(key, String(threadId)) } catch { /* ignore */ }
  return threadId
}

async function tgAnswer(token, cbId) {
  try {
    const res = await fetch(`${TG_API}/bot${token}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query_id: cbId }),
      signal: AbortSignal.timeout(8000),
    })
    // 之前这里静默吞掉失败：cbId 非法时 Telegram 返回 400，按钮会一直转圈
    if (!res.ok) console.error('[tg] answerCallbackQuery failed', res.status, (await res.text().catch(() => '')).slice(0, 160))
    return res.ok
  } catch (err) {
    console.error('[tg] answerCallbackQuery error:', err?.message)
    return false
  }
}

/* 旧版底部常驻键盘（ReplyKeyboard）已废弃，改用消息内联键盘 tgMenuKeyboard()。
   注意：is_persistent 的回复键盘只「停止发送」是不会消失的，用户客户端会一直留着，
   必须显式发一条 remove_keyboard 才能真正收起来。每个 chat 只需清理一次。 */
async function tgDropLegacyKeyboard(env, chatId) {
  const flag = `tg:kbd:dropped:${chatId}`
  try {
    if (await env.USERS_KV.get(flag)) return false
    await env.USERS_KV.put(flag, '1')
  } catch { return false }
  await tgSend(env.TG_BOT_TOKEN, chatId, '📋 底部固定菜单已收起，功能按钮改挂在每条消息下方 👇', {
    reply_markup: { remove_keyboard: true },
  })
  return true
}

function tgBeijingFmt(ms) {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(new Date(ms)).replace(/\//g, '-')
  } catch { return '' }
}

/* ESPN summary → 事件时间线（服务端最小复刻前端 parseEspnSummary） */
async function tgFetchEvents(leagueCode, matchId, diag) {
  try {
    const raw = await fetchJsonWithTimeout(`${ESPN_SITE}/${leagueCode}/summary?event=${matchId}`, {}, 8000)
    const out = []
    for (const k of raw?.keyEvents || []) {
      const combined = `${k.type?.type || ''} ${k.type?.text || ''}`
      if (!k.scoringPlay && !/card/i.test(combined)) continue
      const clk = k.clock?.displayValue || ''
      const player = k.athlete?.displayName || k.athlete?.shortName || ''
      if (/own.?goal/i.test(combined)) out.push({ clk, player, tag: '乌龙' })
      else if (/penal/i.test(combined) && k.scoringPlay) out.push({ clk, player, tag: '点球' })
      else if (k.scoringPlay) out.push({ clk, player, tag: '' })
      else if (/yellow.*red|second.*yellow/i.test(combined)) out.push({ clk, player, tag: '两黄变红' })
      else if (/red/i.test(combined)) out.push({ clk, player, tag: '红牌' })
      else if (/yellow/i.test(combined)) out.push({ clk, player, tag: '黄牌' })
    }
    if (diag) diag.push({ ok: true, keys: (raw?.keyEvents || []).length, out: out.length })
    return out
  } catch (err) {
    if (diag) diag.push({ ok: false, err: `${err?.name}: ${err?.message}`.slice(0, 200) })
    console.error('[tg] events failed', leagueCode, matchId, err?.message)
    return []
  }
}

/* ---- 菜单键盘 ----
   开关类按钮（实时比分/提醒）必须把「当前状态」写进文字里，
   否则用户点完就忘了现在是开还是关。 */
async function tgSwitchState(env, chatId) {
  const st = { liveOff: false, muted: false, commOn: false, newsOff: false }
  if (chatId) {
    try {
      st.liveOff = Boolean(await env.USERS_KV.get(`tg:liveoff:${chatId}`))
      st.muted = Boolean(await env.USERS_KV.get(`tg:mute:${chatId}`))
      st.commOn = Boolean(await env.USERS_KV.get(`tg:commentary:${chatId}`))
      st.newsOff = Boolean(await env.USERS_KV.get(`tg:newsoff:${chatId}`))
    } catch { /* 读不到就按默认（开）显示 */ }
  }
  return st
}

/* 「推送开关」子菜单：四个开关 2×2 集中一处，切换后停留在此页 */
async function tgSwitchesKeyboard(env, chatId) {
  const { liveOff, muted, commOn, newsOff } = await tgSwitchState(env, chatId)
  return {
    inline_keyboard: [
      [
        { text: newsOff ? '🗞 资讯推送 · 关' : '📰 资讯推送 · 开', callback_data: 'menu:newspush' },
        { text: liveOff ? '📴 实时比分 · 关' : '📡 实时比分 · 开', callback_data: 'menu:live' },
      ],
      [
        { text: muted ? '🔇 赛前赛后提醒 · 关' : '🔔 赛前赛后提醒 · 开', callback_data: 'menu:notify' },
        { text: commOn ? '📝 中文赛况 · 开' : '📝 中文赛况 · 关', callback_data: 'menu:commentary' },
      ],
      /* 低频操作收进子菜单：调完开关顺手测试；解绑远离主菜单防误触 */
      [
        { text: '🧪 测试推送', callback_data: 'menu:test' },
        { text: '❌ 解绑', callback_data: 'menu:unbind' },
      ],
      [{ text: '◀ 返回菜单', callback_data: 'menu:home' }],
    ],
  }
}

async function tgMenuKeyboard(env, chatId) {
  const { liveOff, muted, commOn, newsOff } = await tgSwitchState(env, chatId)
  const onCount = [!newsOff, !liveOff, !muted, commOn].filter(Boolean).length
  return {
    inline_keyboard: [
      [
        { text: '⚽ 我的关注', callback_data: 'menu:favs' },
        { text: '📅 今日赛程', callback_data: 'menu:today' },
      ],
      [
        { text: '🏅 积分榜', callback_data: 'stand:menu' },
        { text: '🏆 关注赛果', callback_data: 'menu:results' },
      ],
      [
        { text: '⏭ 下一场', callback_data: 'menu:next' },
        { text: '📰 足球资讯', callback_data: 'menu:news' },
      ],
      [
        { text: `🔔 推送开关 · ${onCount}/4 开`, callback_data: 'menu:switches' },
      ],
      [
        { text: '🌐 打开完整站点', web_app: { url: 'https://sport.1007.us.ci/' } },
      ],
    ],
  }
}

/* 查询类结果的收尾按钮：返回菜单 + 打开站点 */
function tgResultKeyboard() {
  return {
    inline_keyboard: [
      [{ text: '🌐 打开完整站点', web_app: { url: 'https://sport.1007.us.ci/' } }],
      [{ text: '◀ 返回菜单', callback_data: 'menu:home' }],
    ],
  }
}

/* 「我的关注」把每支球队做成按钮 → 点进去看该队过去 + 未来的赛程。
   两列排布，callback_data 固定 `team:<联赛code>:<球队id>`，远小于 64 字节上限。
   按钮文字带联赛前缀（`英超 · 曼城`），避免不同联赛同名队分不清。 */
function tgFavsKeyboard(teams) {
  const btns = (teams || []).map((t) => ({
    text: `${t.leagueName || ''} · ${t.name || ''}`.replace(/^ · /, '').slice(0, 30),
    callback_data: `team:${t.league}:${t.id}`,
  }))
  const rows = []
  for (let i = 0; i < btns.length; i += 2) rows.push(btns.slice(i, i + 2))
  return { inline_keyboard: [...rows, ...tgResultKeyboard().inline_keyboard] }
}

/* 单队赛程页的收尾按钮：回关注列表 / 回主菜单 / 打开站点
   cross 非空时插入「欧战赛程」行——关注的是球队，它在欧冠/欧联的比赛也算「最近的赛程」 */
function tgTeamKeyboard(cross) {
  const rows = []
  if (cross?.length) {
    rows.push(cross.slice(0, 2).map((c) => ({
      text: `🏆 ${c.name}赛程`,
      callback_data: `team:${c.code}:${c.teamId}`,
    })))
  }
  rows.push([
    { text: '◀ 我的关注', callback_data: 'menu:favs' },
    { text: '🏠 主菜单', callback_data: 'menu:home' },
  ])
  rows.push([{ text: '🌐 打开完整站点', web_app: { url: 'https://sport.1007.us.ci/' } }])
  return { inline_keyboard: rows }
}

const TG_HOME_TEXT = '⚽ *球赛一站通 · Telegram 推送*\n\n• 赛前 60 分钟：关注球队开赛提醒\n• 实时比分：进球/红黄牌即时推送\n• 赛后战报：比分 + 进球/红黄牌时间线\n• 足球资讯：最新国际足坛快讯自动推送\n\n点下面按钮查看，或直接打开完整站点。'

/* 左下角「菜单键」点开后展示的命令列表。
   必须是真正实现了的指令，点一下就有反馈，否则菜单键等于摆设。 */
const TG_COMMANDS = [
  { command: 'start', description: '打开主菜单' },
  { command: 'today', description: '今日关注赛程（含比分）' },
  { command: 'next', description: '关注球队下一场' },
  { command: 'news', description: '最新足球资讯（新浪体育）' },
  { command: 'newspush', description: '足球资讯推送开关（开/关）' },
  { command: 'standings', description: '积分榜（五大联赛 / 欧冠 / 欧联）' },
  { command: 'results', description: '关注球队最近赛果' },
  { command: 'favs', description: '我的关注球队' },
  { command: 'live', description: '实时比分开关（开/关）' },
  { command: 'commentary', description: '中文逐条赛况开关（开/关，默认关）' },
  { command: 'notify', description: '赛前赛后提醒开关（开/关）' },
  { command: 'site', description: '打开球赛一站通' },
  { command: 'test', description: '测试推送是否正常' },
  { command: 'unbind', description: '解绑，停止所有推送' },
  { command: 'help', description: '使用说明' },
]

/* 原地编辑消息：点一次菜单就发一条新消息会把聊天刷满，且旧菜单始终可点。
   优先 editMessageText 把当前这条改掉；失败（超 48h / 内容未变）再退回发新消息。
   parse_mode 必须和 tgSend 一致（Markdown），否则 `*加粗*` / ``` 代码块会原样露出反引号和星号。 */
async function tgEditOrSend(env, chatId, messageId, text, replyMarkup) {
  const token = env.TG_BOT_TOKEN
  if (messageId) {
    try {
      const res = await fetch(`${TG_API}/bot${token}/editMessageText`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          message_id: messageId,
          text,
          parse_mode: 'Markdown',
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
        signal: AbortSignal.timeout(8000),
      })
      if (res.ok) return true
      const body = (await res.text().catch(() => '')).slice(0, 200)
      if (/message is not modified/i.test(body)) return true
      // Markdown 实体解析失败（正文里有未转义字符）：去掉排版重发一次纯文本，保证内容一定送到
      if (/can't parse entities|can't find end of/i.test(body)) {
        const plain = text.replace(/[`*_[\]\\]/g, '')
        const res2 = await fetch(`${TG_API}/bot${token}/editMessageText`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            message_id: messageId,
            text: plain,
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          }),
          signal: AbortSignal.timeout(8000),
        })
        if (res2.ok) return true
        console.error('[tg] editMessageText plain retry failed', res2.status, (await res2.text().catch(() => '')).slice(0, 200))
        return false
      }
      console.error('[tg] editMessageText failed', res.status, body)
    } catch (err) {
      console.error('[tg] editMessageText threw:', err?.message)
    }
  }
  // 回落：发一条新消息（不带 parse_mode，避免实体解析再失败一次）
  return tgSend(token, chatId, text.replace(/[*_`]/g, ''), { reply_markup: replyMarkup })
}

async function tgGetUserKey(env, chatId) {
  const c = await kvGetJson(env, `tg:chat:${chatId}`)
  return c?.userKey || null
}

async function tgLoadSnapshot(env) {
  try {
    const obj = await env.DATA_R2.get('snapshot.json')
    if (!obj?.body) return null
    return await obj.json()
  } catch { return null }
}

/* ESPN 的英文状态 → 中文（statusText 形如 "First Half"、"Halftime"、"Extra Time"） */
function liveStatusZh(statusText) {
  const s = String(statusText || '').toLowerCase()
  if (!s) return '进行中'
  if (/penalt/.test(s)) return '点球大战'
  if (/extra|overtime|et\b/.test(s)) return '加时赛'
  if (/half.?time|halftime|^ht$|中场/.test(s)) return '中场休息'
  if (/first.?half|1st/.test(s)) return '上半场'
  if (/second.?half|2nd/.test(s)) return '下半场'
  if (/suspend|delay|interrupt/.test(s)) return '比赛中断'
  if (/full.?time|^ft$/.test(s)) return '完场'
  return '进行中'
}

/* ---------- 实时推送的中文化 ----------
   NAS 抓的是 ESPN 原始数据，队名/联赛名都是英文（"Arsenal"、"Premier League"），
   而快照里同时存了中文名（name=阿森纳, en=Arsenal）和联赛中文名。
   这里用 leagueCode + teamId 建索引，把上报数据翻译成中文。
   快照拿不到就原样返回，保证推送不因翻译失败而中断。 */
function buildZhIndex(snap) {
  const leagueZh = new Map()   // code -> 中文联赛名
  const teamZh = new Map()     // `<code>:<teamId>` -> 中文队名
  const teamZhById = new Map() // teamId -> 中文队名（跨联赛兜底，同一队 id 在 ESPN 是全局的）
  for (const lg of snap?.leagues || []) {
    if (lg?.code && lg?.name) leagueZh.set(lg.code, lg.name)
    for (const t of lg?.teams || []) {
      if (!t?.id) continue
      const zh = t.name
      if (!zh) continue
      teamZh.set(`${lg.code}:${t.id}`, zh)
      if (!teamZhById.has(String(t.id))) teamZhById.set(String(t.id), zh)
    }
  }
  return { leagueZh, teamZh, teamZhById }
}

/* 把一条上报比赛翻成中文；缺失时回退英文原名 */
function zhMatch(m, idx) {
  if (!idx) return m
  const lgZh = idx.leagueZh.get(m.leagueCode) || null
  const pickTeam = (side) => {
    const id = String(side?.id ?? '')
    return (
      idx.teamZh.get(`${m.leagueCode}:${id}`) ||
      idx.teamZhById.get(id) ||
      side?.name || ''
    )
  }
  return {
    ...m,
    league: lgZh || m.league || m.leagueCode,
    home: { ...m.home, name: pickTeam(m.home) },
    away: { ...m.away, name: pickTeam(m.away) },
  }
}

/* ---------- 事件（进球球员 / 红黄牌）----------
   快照的 roster 里有每名球员的 id/name/dob，player-zh 以「英文名|生日」为键，
   两边一拼就能得到 playerId -> 中文名，比只用英文名匹配可靠得多。 */
const EV_ICON = { goal: '⚽', pen: '⚽', og: '⚽', red: '🟥', 'yellow-red': '🟥', yellow: '🟨', 'pen-miss': '❌' }
const EV_TAG = { pen: '点球', og: '乌龙', red: '红牌', 'yellow-red': '两黄变红', yellow: '黄牌', goal: '' }
const EV_SCORING = new Set(['goal', 'pen', 'og'])

// ESPN scoreboard 偶发不一致：details 已有进球事件、competitor.score 还没更新
// （2026-12-27 考文垂 76' 进球推送比分仍 0:3）。用进球事件数校正比分，只升不降；
// 乌龙 teamId 归属不确定，不计入校正。VAR 取消进球后事件消失，比分自然回落并补推。
function reconcileScore(home, away, events) {
  let hg = 0, ag = 0
  for (const e of Array.isArray(events) ? events : []) {
    if (e?.kind !== 'goal' && e?.kind !== 'pen') continue
    if (String(e.teamId) === String(home?.id)) hg++
    else if (String(e.teamId) === String(away?.id)) ag++
  }
  return {
    hs: Math.max(home?.score ?? 0, hg),
    as: Math.max(away?.score ?? 0, ag),
  }
}

function buildPlayerZhIndex(snap, zhJson) {
  const raw = zhJson?.names || {}
  const zhOf = (name, dob) => {
    const hit = raw[`${name}|${dob || ''}`]
    const z = hit?.zh ? String(hit.zh).replace(/\s*\([^)]*\)$/, '').trim() : ''
    return z || ''
  }
  const byId = new Map()
  const byName = new Map()
  for (const lg of snap?.leagues || []) {
    for (const t of lg.teams || []) {
      for (const p of t.roster || []) {
        const name = p?.name || p?.fullName
        if (!name) continue
        const z = zhOf(name, p.dob)
        if (!z) continue
        if (p.id && !byId.has(String(p.id))) byId.set(String(p.id), z)
        const k = String(name).trim().toLowerCase()
        if (!byName.has(k)) byName.set(k, z)
      }
    }
  }
  // 兜底：没进 roster 的球员，按英文名匹配
  for (const [k, v] of Object.entries(raw)) {
    const en = k.split('|')[0]?.trim().toLowerCase()
    const z = String(v?.zh || '').replace(/\s*\([^)]*\)$/, '').trim()
    if (en && z && !byName.has(en)) byName.set(en, z)
  }
  return { byId, byName }
}

function evPlayerZh(ev, pIdx) {
  const fromId = ev?.playerId ? pIdx?.byId?.get(String(ev.playerId)) : ''
  const fromName = pIdx?.byName?.get(String(ev?.player || '').trim().toLowerCase())
  return fromId || fromName || ev?.player || '未知球员'
}

/* 一条事件渲染成一行：⚽ 45'+4' 拉菲尼亚（点球） */
function evLine(ev, pIdx) {
  if (!ev) return ''
  const tag = EV_TAG[ev.kind] || ''
  const icon = EV_ICON[ev.kind] || '⚽'
  return `${icon} ${ev.clock || '—'} ${evPlayerZh(ev, pIdx)}${tag ? `（${tag}）` : ''}`
}

const evKeyOf = (ev) => `${ev?.kind || ''}|${ev?.sec || ev?.clock || ''}|${ev?.playerId || ev?.player || ''}`


/* 关注球队清单文本 */
async function tgFavsText(env, chatId) {
  const userKey = await tgGetUserKey(env, chatId)
  if (!userKey) return { text: '你还未绑定。\n请回到球赛一站通 → 点头像 → *Telegram 推送* 生成绑定链接。', menu: false }
  let user = null
  try { user = JSON.parse((await env.USERS_KV.get(`user:${userKey}`)) || 'null') } catch { /* ignore */ }
  if (!user) return { text: '账号不存在（可能已注销），请重新绑定。', menu: false }
  const snap = await tgLoadSnapshot(env)
  if (!snap?.leagues?.length) return { text: '赛程数据正在同步，请稍后再试。', menu: false }
  const favs = []
  const teams = []
  for (const k of user.favorites || []) {
    const seg = String(k).split(':')
    const lg = snap.leagues.find((x) => x.code === seg[0])
    const tm = lg?.teams.find((x) => String(x.id) === seg[1])
    if (tm) {
      favs.push(`${lg.name} · ${tm.name}`)
      // 同时给出结构化数据，供上层生成「点球队看赛程」的按钮
      teams.push({ league: lg.code, leagueName: lg.name, id: String(tm.id), name: tm.name })
    }
  }
  if (!favs.length) return { text: '你还没有关注任何球队。\n打开球赛一站通 → 管理关注球队 添加主队后，这里会展示。', menu: false }
  return {
    text: `📌 *我的关注（${favs.length} 支）*\n${favs.map((s) => `• ${s}`).join('\n')}\n\n👇 点球队查看最近赛程（过去 + 未来）`,
    menu: true,
    teams,
  }
}

/* 单支球队的赛程：最近完赛 5 场 + 未来 5 场 */
async function tgTeamScheduleText(env, chatId, leagueCode, teamId) {
  const snap = await tgLoadSnapshot(env)
  if (!snap?.leagues?.length) return { text: '赛程数据正在同步，请稍后再试。', menu: false }
  const lg = snap.leagues.find((x) => x.code === leagueCode)
  const tm = lg?.teams.find((x) => String(x.id) === String(teamId))
  if (!lg || !tm) return { text: '找不到这支球队，可能数据已更新，请重新打开「我的关注」。', menu: false }

  const tid = String(teamId)
  const mine = []
  for (const f of lg.fixtures || []) {
    const isHome = String(f.home?.id) === tid
    const isAway = String(f.away?.id) === tid
    if (!isHome && !isAway) continue
    mine.push({ f, isHome })
  }
  mine.sort((a, b) => new Date(a.f.ko) - new Date(b.f.ko))

  const nowMs = Date.now()
  const isDone = (f) => f.status === 'post' && f.home?.score != null && f.away?.score != null
  const isLive = (f) => f.status === 'in'

  const fmtDay = (iso) => new Date(iso).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' })
  const fmtTime = (iso) => new Date(iso).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false })

  // 过去：已完赛的最近 5 场（从近到远）
  const past = mine.filter(({ f }) => isDone(f)).slice(-5).reverse()
  // 进行中：单独标出
  const live = mine.filter(({ f }) => isLive(f))
  // 未来：未完赛且开赛时间在未来的 5 场
  const future = mine
    .filter(({ f }) => !isDone(f) && !isLive(f) && new Date(f.ko).getTime() > nowMs - 2 * 3600 * 1000)
    .slice(0, 5)

  // Telegram 的 Markdown 是不认 `**加粗**` 的，统一用单星号
  const me = `*${tm.name}*`
  const lines = []
  if (live.length) {
    lines.push('🔴 *进行中*')
    for (const { f, isHome } of live) {
      const opp = isHome ? f.away.name : f.home.name
      const score = `${f.home.score ?? 0} : ${f.away.score ?? 0}`
      const home = isHome ? `${me} ${score} ${opp}` : `${opp} ${score} ${me}`
      lines.push(`${home}${f.clock ? `　${f.clock}` : ''}`)
    }
    lines.push('')
  }

  if (past.length) {
    lines.push('📋 *最近赛果*')
    for (const { f, isHome } of past) {
      const opp = isHome ? f.away.name : f.home.name
      const hs = f.home.score
      const as = f.away.score
      const myScore = isHome ? hs : as
      const oppScore = isHome ? as : hs
      const mark = myScore > oppScore ? '✅' : myScore === oppScore ? '➖' : '❌'
      const home = isHome ? `${me} ${hs} : ${as} ${opp}` : `${opp} ${hs} : ${as} ${me}`
      lines.push(`${mark} ${fmtDay(f.ko)} ${home}`)
    }
    lines.push('')
  }

  if (future.length) {
    lines.push('📅 *接下来*')
    for (const { f, isHome } of future) {
      const opp = isHome ? f.away.name : f.home.name
      lines.push(`⚪ ${fmtDay(f.ko)} ${fmtTime(f.ko)} ${isHome ? '主' : '客'} vs ${opp}`)
    }
  }

  if (!live.length && !past.length && !future.length) {
    lines.push('这支球队暂无赛程数据。')
  }

  // 头部补一行近期战绩（最近 5 场胜平负），比逐场看更快抓到状态
  let form = ''
  if (past.length >= 3) {
    let w = 0; let d = 0; let l = 0
    for (const { f, isHome } of past) {
      const my = isHome ? f.home.score : f.away.score
      const op = isHome ? f.away.score : f.home.score
      if (my > op) w++; else if (my === op) d++; else l++
    }
    form = `近${past.length}场 ${w}胜${d}平${l}负\n`
  }

  // 该队若还在踢欧战（欧冠/欧联），给一个切换按钮——否则用户只能看到国内联赛，漏掉欧战
  const cross = []
  if (!/^uefa\./.test(leagueCode)) {
    for (const other of snap.leagues || []) {
      if (!/^uefa\./.test(other.code)) continue
      const hit = (other.teams || []).find((x) => x.name === tm.name)
      if (!hit) continue
      const hid = String(hit.id)
      const hasFix = (other.fixtures || []).some((f) => String(f.home?.id) === hid || String(f.away?.id) === hid)
      if (hasFix) cross.push({ code: other.code, name: other.name, teamId: hid })
    }
  }

  return {
    text: `⚽ *${lg.name} · ${tm.name}*\n${form}\n${lines.join('\n').trim()}`,
    menu: true,
    teamId: tid,
    leagueCode,
    cross,
  }
}

/* ---- 积分榜 ----
   数据来自快照的 league.standings（ESPN 已算好排名/场次/胜平负/进失球/积分）。
   TG 消息宽度有限，一页放不下 20 队 × 完整列，所以拆两种视图：
   1) 「简表」：前 N 名 + 关注的队，只放 排名/队名/场次/净胜球/积分
   2) 「全表」：整联赛 20 行，列进一步压缩成 排名 队名 场次 积分
*/
const STAND_LEAGUES = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'uefa.champions', 'uefa.europa']
const STAND_SHORT = { 'eng.1': '英超', 'esp.1': '西甲', 'ita.1': '意甲', 'ger.1': '德甲', 'fra.1': '法甲', 'uefa.champions': '欧冠', 'uefa.europa': '欧联' }
/* 满页显示条数：国内联赛 20 队一屏塞得下 10 行 + 分隔，欧战 36 队只放前 12 */
const STAND_PAGE = { 'uefa.champions': 12, 'uefa.europa': 12 }
const STAND_DEFAULT_PAGE = 10

/* 联赛选择页：7 个赛事按钮 + 返回 */
function tgStandMenuKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: '🏴 英超', callback_data: 'stand:eng.1' },
        { text: '🇪🇸 西甲', callback_data: 'stand:esp.1' },
      ],
      [
        { text: '🇮🇹 意甲', callback_data: 'stand:ita.1' },
        { text: '🇩🇪 德甲', callback_data: 'stand:ger.1' },
      ],
      [
        { text: '🇫🇷 法甲', callback_data: 'stand:fra.1' },
        { text: '⭐ 欧冠', callback_data: 'stand:uefa.champions' },
      ],
      [
        { text: '🥈 欧联', callback_data: 'stand:uefa.europa' },
        { text: '◀ 返回菜单', callback_data: 'menu:home' },
      ],
    ],
  }
}

/* 单联赛的收尾按钮：切换联赛（横向）+ 看我关注的队 + 返回 */
function tgStandKeyboard(code, page) {
  const idx = STAND_LEAGUES.indexOf(code)
  const prev = STAND_LEAGUES[(idx + STAND_LEAGUES.length - 1) % STAND_LEAGUES.length]
  const next = STAND_LEAGUES[(idx + 1) % STAND_LEAGUES.length]
  const rows = [
    [
      { text: `◀ ${STAND_SHORT[prev] || prev}`, callback_data: `stand:${prev}` },
      { text: '🏅 全部赛事', callback_data: 'stand:menu' },
      { text: `${STAND_SHORT[next] || next} ▶`, callback_data: `stand:${next}` },
    ],
  ]
  // 欧战 36 队分两页，国内联赛一页放得下就不显示翻页
  if (page === 'top') rows.push([{ text: '📜 查看全部', callback_data: `stand:${code}:all` }])
  if (page === 'all') rows.push([{ text: '🔟 只看前十', callback_data: `stand:${code}` }])
  rows.push([{ text: '🌐 打开完整站点', web_app: { url: 'https://sport.1007.us.ci/' } }])
  return { inline_keyboard: rows }
}

/* 生成某个联赛的积分榜文本
   page: undefined/'top' → 前十（+ 关注球队若不在前十则补在末尾）；'all' → 全表 */
async function tgStandingsText(env, chatId, code, page) {
  const snap = await tgLoadSnapshot(env)
  if (!snap?.leagues?.length) return { text: '积分榜数据正在同步，请稍后再试。', menu: false }
  const lg = snap.leagues.find((x) => x.code === code)
  if (!lg) return { text: '找不到这个赛事，请重新选择。', menu: false }
  const st = Array.isArray(lg.standings) ? lg.standings : []
  if (!st.length) return { text: `${lg.name} 的积分榜暂未提供（赛季可能刚开始）。`, menu: false }

  const rows = st.filter((r) => r && r.team).slice().sort((a, b) => (a.rank || 0) - (b.rank || 0))

  // 我关注的球队 id（只在关注该联赛的队时才补显）
  const userKey = await tgGetUserKey(env, chatId)
  let user = null
  if (userKey) { try { user = JSON.parse((await env.USERS_KV.get(`user:${userKey}`)) || 'null') } catch { /* ignore */ } }
  const favIds = new Set()
  for (const k of user?.favorites || []) {
    const seg = String(k).split(':')
    if (seg[0] === code) favIds.add(String(seg[1]))
  }

  const full = page === 'all'
  const limit = full ? rows.length : (STAND_PAGE[code] || STAND_DEFAULT_PAGE)
  // 欧战 36 队：前列外若有关注球队，单独补在「你关注的」小节，避免要翻两页才找到
  const shown = rows.slice(0, limit)
  const extraFav = full ? [] : rows.slice(limit).filter((r) => favIds.has(String(r.team.id)))

  /* 表格化对齐：TG 的消息用等宽字体渲染 ``` 代码块，但中文队名的显示宽度是英文字符的 2 倍，
     所以必须按「显示宽度」补空格，而不是按字符个数。
     列宽不能写死：表头是汉字（「场」占 2 格），数据是数字（占 1 格），
     写死 3/4 会让表头和数据行的列起点错开半格。正确做法是「表头 + 全部数据行」取最大宽度，
     表头和数据行共用同一套 padding，右边界才真正对齐。 */
  const width = (s) => {
    let w = 0
    for (const ch of String(s)) w += /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ? 2 : 1
    return w
  }
  const pad = (s, n, right = false) => {
    const cur = width(s)
    const fill = ' '.repeat(Math.max(0, n - cur))
    return right ? fill + s : s + fill
  }

  const NAME_W = 16 // 队名可用宽度（中文按 2 算 → 最多 8 个汉字，容得下「门兴格拉德巴赫」）
  const clip = (name) => {
    let out = ''
    let w = 0
    for (const ch of String(name)) {
      const cw = width(ch)
      if (w + cw > NAME_W) break
      out += ch
      w += cw
    }
    return pad(out, NAME_W)
  }

  // 表头统一用双字：单字在等宽字体下占 2 格，去右对齐配 3~4 格的数字列必然错半格。
  // 双字（如「场次」= 4 格）正好填满 4 格宽的列，右边界与数字完全重合。
  const HEAD = { rank: '排名', team: '球队', played: '场次', gd: '净胜', pts: '积分' }
  const body = [...shown, ...extraFav]
  const num = (r, k) => String(r[k] ?? '-')
  const gdOf = (r) => {
    const gd = String(r.gd ?? (Number(r.gf || 0) - Number(r.ga || 0)))
    return /^[+-]/.test(gd) ? gd : (Number(gd) > 0 ? `+${gd}` : gd)
  }
  // 列宽 = max(表头宽度, 所有数据行宽度)，并向上补齐到偶数：
  // 奇数宽度会让 2 格宽的汉字表头固定错半格，补成偶数后表头才正好压满整列。
  const evenUp = (n) => (n % 2 === 0 ? n : n + 1)
  const colW = {
    rank: evenUp(Math.max(width(HEAD.rank), ...body.map((r) => width(num(r, 'rank'))))),
    played: evenUp(Math.max(width(HEAD.played), ...body.map((r) => width(num(r, 'played'))))),
    gd: evenUp(Math.max(width(HEAD.gd), ...body.map((r) => width(gdOf(r))))),
    pts: evenUp(Math.max(width(HEAD.pts), ...body.map((r) => width(num(r, 'pts'))))),
  }

  const fmtRow = (r) => [
    pad(num(r, 'rank'), colW.rank, true),
    clip(r.team.name || r.team.en || '?'),
    pad(num(r, 'played'), colW.played, true),
    pad(gdOf(r), colW.gd, true),
    pad(num(r, 'pts'), colW.pts, true),
  ].join(' ')
  const headLine = [
    pad(HEAD.rank, colW.rank, true),
    clip(HEAD.team),
    pad(HEAD.played, colW.played, true),
    pad(HEAD.gd, colW.gd, true),
    pad(HEAD.pts, colW.pts, true),
  ].join(' ')

  const lines = [headLine]
  for (const r of shown) lines.push(fmtRow(r))

  if (extraFav.length) {
    lines.push('')
    lines.push('*你关注的*')
    for (const r of extraFav) lines.push(fmtRow(r))
  }

  if (rows.length > shown.length && !full) {
    lines.push('')
    lines.push(`…其余 ${rows.length - shown.length} 支见「📜 查看全部」`)
  }

  // 头部补一句赛事阶段信息，欧战尤其需要（36 队是瑞士轮，前 8 直通淘汰赛）
  let hint = ''
  if (code === 'uefa.champions' || code === 'uefa.europa') {
    hint = `${rows.length} 队瑞士轮 · 前 8 直接进 16 强，9-24 名打附加赛\n`
  } else {
    // 各队已赛场次不一定相同（有延期），用范围表述更准确
    const played = rows.map((r) => Number(r.played || 0))
    const mn = Math.min(...played)
    const mx = Math.max(...played)
    hint = `共 ${rows.length} 队 · 已赛 ${mn === mx ? mn : `${mn}-${mx}`} 轮\n`
  }

  return {
    text: `🏅 *${lg.name} 积分榜*\n${hint}\n\`\`\`\n${lines.join('\n')}\n\`\`\``,
    menu: true,
    code,
    page: full ? 'all' : 'top',
    total: rows.length,
  }
}

/* 今日关注赛程（北京时间） */
async function tgTodayText(env, chatId) {
  const userKey = await tgGetUserKey(env, chatId)
  if (!userKey) return { text: '你还未绑定，无法查询赛程。', menu: false }
  let user = null
  try { user = JSON.parse((await env.USERS_KV.get(`user:${userKey}`)) || 'null') } catch { /* ignore */ }
  const snap = await tgLoadSnapshot(env)
  if (!snap?.leagues?.length) return { text: '赛程数据正在同步，请稍后再试。', menu: false }
  const favIds = new Set()
  for (const k of user?.favorites || []) favIds.add(String(k.split(':')[1]))
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
  const picked = []
  for (const lg of snap.leagues) {
    for (const f of lg.fixtures || []) {
      if (!favIds.has(String(f.home.id)) && !favIds.has(String(f.away.id))) continue
      const d = new Date(f.ko).toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
      if (d !== today) continue
      picked.push({ f, lg })
    }
  }
  // 按开赛时间排序，同一天的场次从早到晚看才顺
  picked.sort((a, b) => new Date(a.f.ko) - new Date(b.f.ko))

  const rows = picked.map(({ f }) => {
    const t = new Date(f.ko).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false })
    const hs = f.home?.score
    const as = f.away?.score
    const hasScore = f.status !== 'pre' && hs != null && as != null
    if (hasScore) {
      // 完场/进行中：带比分，足球习惯主队在前
      const mark = f.status === 'in' ? `🔴 ${f.clock ? `${f.clock} ` : ''}` : '✅ '
      return `${mark}${t} ${f.home.name} ${hs} : ${as} ${f.away.name}`
    }
    const mark = f.status === 'in' ? '🔴 ' : '⚪ '
    return `${mark}${t} ${f.home.name} vs ${f.away.name}`
  })
  // 有比分的场次额外返回结构化数据，供上层挂「打开详情」按钮
  const matches = picked
    .filter(({ f }) => f.status !== 'pre' && f.home?.score != null && f.away?.score != null)
    .map(({ f }) => ({ id: f.id, home: f.home.name, away: f.away.name, hs: f.home.score, as: f.away.score, status: f.status }))
  if (!rows.length) return { text: `📅 *今日（${today}）暂无关注球队的比赛*\n下一场提醒会在开赛前 60 分钟自动推送。`, menu: true, matches: [] }
  return { text: `📅 *关注球队 · 今日赛程（${today}）*\n${rows.join('\n')}`, menu: true, matches }
}

/* 关注球队接下来的比赛（进行中 + 未开赛，按开赛时间取最近 10 场，跨联赛含欧战） */
async function tgNextText(env, chatId) {
  const userKey = await tgGetUserKey(env, chatId)
  if (!userKey) return { text: '你还未绑定，无法查询赛程。', menu: false }
  let user = null
  try { user = JSON.parse((await env.USERS_KV.get(`user:${userKey}`)) || 'null') } catch { /* ignore */ }
  const snap = await tgLoadSnapshot(env)
  if (!snap?.leagues?.length) return { text: '赛程数据正在同步，请稍后再试。', menu: false }
  const favIds = new Set()
  for (const k of user?.favorites || []) favIds.add(String(k.split(':')[1]))
  if (!favIds.size) return { text: '你还没有关注任何球队。\n打开球赛一站通 → 管理关注球队 添加主队后，这里会展示。', menu: false }
  const nowMs = Date.now()
  const seen = new Set()
  const picked = []
  for (const lg of snap.leagues) {
    for (const f of lg.fixtures || []) {
      if (!favIds.has(String(f.home.id)) && !favIds.has(String(f.away.id))) continue
      if (f.status === 'post') continue
      // 进行中保留；未开赛只取未来（容忍快照延迟 2 小时内刚开赛仍标 pre 的）
      if (f.status !== 'in' && new Date(f.ko).getTime() < nowMs - 2 * 3600 * 1000) continue
      if (seen.has(f.id)) continue
      seen.add(f.id)
      picked.push({ f, lg })
    }
  }
  picked.sort((a, b) => new Date(a.f.ko) - new Date(b.f.ko))
  const top = picked.slice(0, 10)
  if (!top.length) return { text: '⏭ *关注球队下一场*\n暂无已排期的比赛（可能处于休赛期）。', menu: true, matches: [] }
  const fmtDay = (iso) => new Date(iso).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', weekday: 'short' })
  const fmtTime = (iso) => new Date(iso).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false })
  const rows = top.map(({ f, lg }) => {
    if (f.status === 'in') {
      const score = `${f.home.score ?? 0} : ${f.away.score ?? 0}`
      return `🔴 ${f.clock ? `${f.clock} ` : ''}${lg.name} ${f.home.name} ${score} ${f.away.name}`
    }
    return `⚪ ${fmtDay(f.ko)} ${fmtTime(f.ko)} ${lg.name} ${f.home.name} vs ${f.away.name}`
  })
  const matches = top.map(({ f }) => ({ id: f.id, home: f.home.name, away: f.away.name, hs: f.home.score, as: f.away.score, status: f.status }))
  return { text: `⏭ *关注球队下一场（最近 ${top.length} 场）*\n${rows.join('\n')}`, menu: true, matches }
}

/* 关注球队最近完场赛果（比分 + 关键片段时间线）
   perTeam=true：每支关注球队各取最近 1 场（避免同一天多场比赛把某队挤掉） */
async function tgFavMatchList(env, chatId, limit = 3, perTeam = false) {
  const userKey = await tgGetUserKey(env, chatId)
  if (!userKey) return null
  let user = null
  try { user = JSON.parse((await env.USERS_KV.get(`user:${userKey}`)) || 'null') } catch { /* ignore */ }
  if (!user) return null
  const snap = await tgLoadSnapshot(env)
  if (!snap?.leagues?.length) return { error: 'no snapshot' }
  const favIds = new Set()
  for (const k of user.favorites || []) favIds.add(String(k.split(':')[1]))
  const all = []
  const nowMs = Date.now()
  for (const lg of snap.leagues) {
    for (const f of lg.fixtures || []) {
      if (!favIds.has(String(f.home.id)) && !favIds.has(String(f.away.id))) continue
      const koMs = new Date(f.ko).getTime()
      // 只取真正完场的：status=post 且有比分
      // 快照短暂过期时，已过开赛 3 小时且仍标 pre 的场次，用 null 比分占位提示「待更新」
      let kind = null
      if (f.status === 'post' && f.home.score != null && f.away.score != null) kind = 'done'
      else if (f.status === 'pre' && koMs < nowMs - 3 * 3600 * 1000) kind = 'stale'
      if (!kind) continue
      const homeFav = favIds.has(String(f.home.id))
      all.push({ league: lg.name, leagueCode: f.league, id: f.id, homeFav, f, kind })
    }
  }
  all.sort((a, b) => new Date(b.f.ko).getTime() - new Date(a.f.ko).getTime())

  if (!perTeam) return { userKey, done: all.slice(0, limit) }

  // 每支关注球队各取最近 1 场，再整体按时间排序
  const seen = new Set()
  const picked = []
  for (const m of all) {
    const favId = favIds.has(String(m.f.home.id)) ? String(m.f.home.id) : String(m.f.away.id)
    if (seen.has(favId)) continue
    seen.add(favId)
    picked.push(m)
  }
  return { userKey, done: picked.slice(0, limit), totalTeams: seen.size }
}

async function tgResultsText(env, chatId, diag) {
  const r = await tgFavMatchList(env, chatId, 10, true)
  if (!r) return { text: '你还未绑定，无法查询赛果。', menu: false }
  if (r.error) return { text: '赛程数据正在同步，请稍后再试。', menu: false }
  if (!r.done.length) return { text: '关注球队最近暂无完场比赛。\n下一场完场后，这里会显示比分与关键片段。', menu: true }
  const zhMap = new Map()
  try {
    const zhObj = await env.DATA_R2.get('player-zh.json')
    if (zhObj?.body) {
      const json = await zhObj.json()
      // 结构：{ names: { "英文名|生日": { zh: "中文名" }, ... } }
      for (const [k, v] of Object.entries(json?.names || {})) {
        const en = k.split('|')[0]?.trim().toLowerCase()
        const cleanZh = String(v?.zh || '').replace(/\s*\([^)]*\)$/, '').trim()
        if (en && cleanZh && !zhMap.has(en)) zhMap.set(en, cleanZh)
      }
    }
  } catch (err) { console.error('[tg] zh map failed:', err?.message) }
  const zh = (p) => zhMap.get(String(p || '').toLowerCase()) || p || '未知球员'
  const lines = []
  for (const m of r.done) {
    const f = m.f
    // 快照过期：已过开赛时间但比分未更新
    if (m.kind === 'stale') {
      const date = new Date(f.ko).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' })
      lines.push(`*${date} · ${m.league}*\n${f.home.name} vs ${f.away.name}\n⏳ 比分更新中，稍后刷新即可`)
      lines.push('')
      continue
    }
    const score = `${f.home.score} : ${f.away.score}`
    const date = new Date(f.ko).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' })
    lines.push(`*${date} · ${m.league}*\n${f.home.name} ${score} ${f.away.name}`)
    try {
      // 优先用快照内置 events（同步时已从 ESPN 抓取并归一化），无需再请求上游
      let events = Array.isArray(f.events) && f.events.length ? f.events : null
      if (!events) {
        const fetched = await tgFetchEvents(f.league, f.id, diag)
        events = fetched.map((e) => ({ clock: e.clk, kind: /红/.test(e.tag) ? 'red' : 'goal', player: e.player }))
      }
      const key = events.filter((e) => ['goal', 'pen', 'og', 'red', 'yellow-red'].includes(e.kind))
      // 同名球员多球合并，保留各自分钟
      const goalMap = new Map()
      const reds = []
      for (const ev of key) {
        const name = zh(ev.player)
        if (ev.kind === 'red' || ev.kind === 'yellow-red') {
          reds.push(`  🟥 ${ev.clock || '—'} ${ev.kind === 'yellow-red' ? '两黄变红 ' : ''}${name}`)
        } else {
          const k = `${name}__${ev.kind}`
          const suffix = ev.kind === 'pen' ? '(点)' : ev.kind === 'og' ? '(乌)' : ''
          if (!goalMap.has(k)) goalMap.set(k, { name, suffix, clocks: [] })
          if (ev.clock) goalMap.get(k).clocks.push(ev.clock)
        }
      }
      const goalLines = [...goalMap.values()].map((g) => `  ⚽ ${g.clocks.join(', ') || '—'} ${g.name}${g.suffix}`)
      const all = [...goalLines, ...reds]
      if (all.length) {
        lines.push('关键片段：')
        lines.push(...all)
      } else {
        lines.push('关键片段：本场无进球/红牌记录')
      }
    } catch (err) { console.error('[tg] events failed:', f.league, f.id, err?.message); lines.push('关键片段：本场无进球/红牌记录') }
    lines.push('')
  }
  return { text: `🏆 *关注赛果（各队最近 1 场）*\n${lines.join('\n')}`, menu: true }
}

/* 菜单按钮回调处理 */
async function tgHandleCallback(env, cb) {
  const chatId = cb?.message?.chat?.id
  if (!chatId) return false
  await tgAnswer(env.TG_BOT_TOKEN, cb.id)
  const data = String(cb?.data || '')
  // 顺手收掉老客户端的常驻键盘（只发 remove_keyboard，不打扰用户）
  try {
    const flag = `tg:kbd:dropped:${chatId}`
    if (!(await env.USERS_KV.get(flag))) {
      await env.USERS_KV.put(flag, '1')
      await tgSend(env.TG_BOT_TOKEN, chatId, '📋 底部固定菜单已收起，功能按钮挂在下方消息里 👇', {
        reply_markup: { remove_keyboard: true },
      })
    }
  } catch { /* 忽略 */ }
  const mid = cb?.message?.message_id
  const homeKb = await tgMenuKeyboard(env, chatId)

  if (data === 'menu:home') {
    return tgEditOrSend(env, chatId, mid, TG_HOME_TEXT, homeKb)
  }
  if (data === 'menu:favs') {
    const r = await tgFavsText(env, chatId)
    // 有关注球队时，每支队挂一个按钮，点进去看该队过去 + 未来的赛程
    const kb = r.teams?.length ? tgFavsKeyboard(r.teams) : (r.menu ? tgResultKeyboard() : homeKb)
    return tgEditOrSend(env, chatId, mid, r.text, kb)
  }
  if (data.startsWith('team:')) {
    // team:<leagueCode>:<teamId>
    const [, leagueCode, teamId] = data.split(':')
    if (!leagueCode || !teamId) return false
    const r = await tgTeamScheduleText(env, chatId, leagueCode, teamId)
    return tgEditOrSend(env, chatId, mid, r.text, r.menu ? tgTeamKeyboard(r.cross) : tgResultKeyboard())
  }
  if (data === 'menu:today') {
    const r = await tgTodayText(env, chatId)
    // 今天有比赛时，给「已完赛」和「进行中」的场次各挂一个打开详情的按钮
    const rows = r.matches || []
    const btns = rows.slice(0, 6).map((m) => [{
      text: `${m.status === 'in' ? '🔴' : '✅'} ${m.home} ${m.hs}:${m.as} ${m.away}`.slice(0, 60),
      url: `https://sport.1007.us.ci/?m=${encodeURIComponent(m.id)}`,
    }])
    const kb = btns.length
      ? { inline_keyboard: [...btns, [{ text: '◀ 返回菜单', callback_data: 'menu:home' }]] }
      : tgResultKeyboard()
    return tgEditOrSend(env, chatId, mid, r.text, r.menu ? kb : homeKb)
  }
  if (data === 'menu:next') {
    const r = await tgNextText(env, chatId)
    const rows = r.matches || []
    const btns = rows.slice(0, 6).map((m) => [{
      text: `${m.status === 'in' ? '🔴' : '⚪'} ${m.home} vs ${m.away}`.slice(0, 60),
      url: `https://sport.1007.us.ci/?m=${encodeURIComponent(m.id)}`,
    }])
    const kb = btns.length
      ? { inline_keyboard: [...btns, [{ text: '◀ 返回菜单', callback_data: 'menu:home' }]] }
      : tgResultKeyboard()
    return tgEditOrSend(env, chatId, mid, r.text, r.menu ? kb : homeKb)
  }
  if (data === 'stand:menu') {
    const text = '🏅 *积分榜*\n\n选择赛事查看排名，五大联赛 + 欧冠、欧联。\n\n欧冠 / 欧联为 36 队瑞士轮，前 8 直通 16 强。'
    return tgEditOrSend(env, chatId, mid, text, tgStandMenuKeyboard())
  }
  if (data.startsWith('stand:')) {
    // stand:<leagueCode>[:all]
    const seg = data.split(':')
    const code = seg[1]
    const page = seg[2] === 'all' ? 'all' : 'top'
    if (!code || !STAND_SHORT[code]) return false
    const r = await tgStandingsText(env, chatId, code, page)
    return tgEditOrSend(env, chatId, mid, r.text, r.menu ? tgStandKeyboard(code, r.page) : tgStandMenuKeyboard())
  }
  if (data === 'menu:results') {
    const r = await tgResultsText(env, chatId)
    return tgEditOrSend(env, chatId, mid, r.text, r.menu ? tgResultKeyboard() : homeKb)
  }
  if (data === 'menu:news') {
    const r = await tgNewsText(env)
    return tgEditOrSend(env, chatId, mid, r.text, r.menu ? tgNewsKeyboard() : homeKb)
  }
  if (data === 'menu:switches') {
    const kb = await tgSwitchesKeyboard(env, chatId)
    const text = '🔔 *推送开关*\n\n• 资讯推送：足球资讯自动汇总\n• 实时比分：进球/红黄牌即时推送\n• 赛前赛后提醒：开赛前 60 分钟提醒 + 完场战报（关掉则全部推送暂停）\n• 中文赛况：逐条中文赛况（量大）\n\n点按钮切换开/关。'
    return tgEditOrSend(env, chatId, mid, text, kb)
  }
  if (data === 'menu:newspush') {
    const key = `tg:newsoff:${chatId}`
    const wasOff = Boolean(await env.USERS_KV.get(key))
    if (wasOff) await env.USERS_KV.delete(key)
    else await env.USERS_KV.put(key, '1')
    const kb = await tgSwitchesKeyboard(env, chatId)
    const text = wasOff
      ? '📰 *足球资讯推送已开启*\n有新的国际足坛资讯时将自动汇总推送（含关注球队 ⭐ 高亮）。'
      : '🗞 *足球资讯推送已关闭*\n不再自动推送新闻资讯；你仍可随时点击「足球资讯」或发送 /news 查看。'
    return tgEditOrSend(env, chatId, mid, text, kb)
  }
  if (data === 'menu:live') {
    const key = `tg:liveoff:${chatId}`
    const wasOff = Boolean(await env.USERS_KV.get(key))
    if (wasOff) await env.USERS_KV.delete(key)
    else await env.USERS_KV.put(key, '1')
    const kb = await tgSwitchesKeyboard(env, chatId)
    const text = wasOff
      ? '📡 *实时比分已开启*\n关注球队比赛进行中，进球、红黄牌即时推送（含当前分钟与领先情况）。'
      : '📴 *实时比分已关闭*\n比赛进行中不再推送比分变化。\n赛前提醒与赛后战报不受影响。'
    return tgEditOrSend(env, chatId, mid, text, kb)
  }
  if (data === 'menu:commentary') {
    const key = `tg:commentary:${chatId}`
    const wasOn = Boolean(await env.USERS_KV.get(key))
    if (wasOn) await env.USERS_KV.delete(key)
    else await env.USERS_KV.put(key, '1')
    const kb = await tgSwitchesKeyboard(env, chatId)
    const text = wasOn
      ? '📝 *中文逐条赛况已关闭*\n关注球队比赛进行中不再逐条推送赛况。\n进球/红黄牌实时比分不受影响。'
      : '📝 *中文逐条赛况已开启*\n关注球队比赛进行中，每分钟推送最新赛况（射门、犯规、换人等，中文翻译）。\n量比较大，不想看随时再点一次关闭。'
    return tgEditOrSend(env, chatId, mid, text, kb)
  }
  if (data === 'menu:notify') {
    const muteKey = `tg:mute:${chatId}`
    const wasMuted = Boolean(await env.USERS_KV.get(muteKey))
    if (wasMuted) await env.USERS_KV.delete(muteKey)
    else await env.USERS_KV.put(muteKey, '1')
    const kb = await tgSwitchesKeyboard(env, chatId)
    const text = wasMuted
      ? '✅ *赛前赛后提醒已开启*\n关注球队的赛前提醒与赛后战报会正常推送。'
      : '🔇 *赛前赛后提醒已关闭*\n关注球队的所有推送已暂停（含赛前提醒、实时比分、赛后战报）。\n需要时再点一次开启。'
    return tgEditOrSend(env, chatId, mid, text, kb)
  }
  if (data === 'menu:test') {
    // 测试推送要真的走一遍推送函数，并把结果原样告诉用户，而不是固定文案
    const ok = await tgSend(env.TG_BOT_TOKEN, chatId, '🧪 *测试推送*\n\n收到这条消息，说明推送链路正常。\n\n接下来会收到：\n• 赛前 60 分钟开赛提醒\n• 进行中进球/红黄牌实时推送\n• 完场战报（比分 + 事件时间线）')
    return tgEditOrSend(
      env, chatId, mid,
      ok ? '✅ 测试消息已发出。若没收到，请检查是否屏蔽了本机器人。' : '❌ 测试消息发送失败，请稍后再试。',
      ok ? tgResultKeyboard() : homeKb,
    )
  }
  if (data === 'menu:unbind') {
    // 解绑是不可逆操作，二次确认，避免误触
    return tgEditOrSend(env, chatId, mid,
      '❓ *确认解绑？*\n解绑后将不再收到任何推送，关注球队数据仍保留在网站上。',
      {
        inline_keyboard: [
          [{ text: '✅ 确认解绑', callback_data: 'menu:unbind_yes' }],
          [{ text: '↩️ 取消', callback_data: 'menu:home' }],
        ],
      })
  }
  if (data === 'menu:unbind_yes') {
    await env.USERS_KV.delete(`tg:chat:${chatId}`)
    return tgEditOrSend(env, chatId, mid,
      '✅ 已解绑，不再推送。\n如需重新绑定，打开球赛一站通 → 点头像 → Telegram 推送。',
      { inline_keyboard: [[{ text: '🌐 打开球赛一站通', web_app: { url: 'https://sport.1007.us.ci/' } }]] })
  }
  return false
}

async function tgHandleWebhook(request, env, url) {
  if (!env.TG_BOT_TOKEN) return json({ ok: false, error: 'bot not configured' }, 404)
  const secret = url.searchParams.get('s') || request.headers.get('X-TG-Secret') || ''
  const tgSecretToken = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || ''
  const authed = (await isTgSecretValid(secret, env))
    || (await timingSafeSecretEqual(tgSecretToken, env.TG_WEBHOOK_SECRET))
  if (!authed) return json({ ok: false }, 404)
  let update
  try { update = await request.clone().json() } catch { return json({ ok: false }, 400) }

  // 菜单按钮点击（callback_query）
  if (update?.callback_query) {
    return json({ ok: true, replied: await tgHandleCallback(env, update.callback_query) })
  }

  const msg = update?.message
  if (!msg?.text) return json({ ok: true, ignored: true })
  const chatId = msg.chat?.id
  const text = String(msg.text).trim()

  // 群聊只处理话题绑定命令，其余忽略（菜单/绑定码都是私聊流程）
  if (msg.chat?.type && msg.chat.type !== 'private') {
    const gcmd = (text.split(/\s+/)[0] || '').toLowerCase().split('@')[0]
    if (gcmd !== '/topics' && gcmd !== '/topics_off') return json({ ok: true, ignored: true })
    // 发送者的 user id 即其私聊 chat id，用它查网站账号绑定
    let bind = null
    try { bind = JSON.parse((await env.USERS_KV.get(`tg:chat:${msg.from?.id}`)) || 'null') } catch { /* ignore */ }
    if (!bind?.userKey) {
      return json({ ok: true, replied: await tgSend(env.TG_BOT_TOKEN, chatId, '❌ 你还没绑定球赛一站通账号。先私聊我完成绑定，再回群里发 /topics。') })
    }
    if (gcmd === '/topics_off') {
      await env.USERS_KV.delete(`tg:commgroup:${bind.userKey}`)
      return json({ ok: true, replied: await tgSend(env.TG_BOT_TOKEN, chatId, '✅ 已解绑话题群，中文赛况恢复推到私聊。') })
    }
    if (!msg.chat.is_forum) {
      return json({ ok: true, replied: await tgSend(env.TG_BOT_TOKEN, chatId, '❌ 这个群还没开启「话题」。群设置里打开话题（Topics），并把我设为管理员、勾上「管理话题」，再发 /topics。') })
    }
    await env.USERS_KV.put(`tg:commgroup:${bind.userKey}`, String(chatId))
    // 绑话题群即视为要收赛况，顺手打开私聊侧的中文赛况开关，免得绑了却收不到
    await env.USERS_KV.put(`tg:commentary:${msg.from?.id}`, '1')
    // 立刻按关注球队建好话题，建不成的等比赛时再重试（期间回退私聊）
    let user = null
    try { user = JSON.parse((await env.USERS_KV.get(`user:${bind.userKey}`)) || 'null') } catch { /* ignore */ }
    let zhIdx = null
    try {
      const snap = await tgLoadSnapshot(env)
      if (snap?.leagues?.length) zhIdx = buildZhIndex(snap)
    } catch { /* ignore */ }
    const okNames = []
    const failNames = []
    for (const k of user?.favorites || []) {
      const [code, teamId] = String(k).split(':')
      if (!teamId) continue
      const name = zhIdx?.teamZh.get(`${code}:${teamId}`) || zhIdx?.teamZhById.get(String(teamId)) || teamId
      const threadId = await tgEnsureTopic(env, chatId, String(teamId), name)
      ;(threadId ? okNames : failNames).push(name)
    }
    const lines = ['✅ 话题群绑定成功，中文赛况将按关注球队分别推到各自话题，私聊不再重复推。']
    if (okNames.length) lines.push(`已建话题：${okNames.join('、')}`)
    if (failNames.length) lines.push(`⚠️ 这些话题没建成：${failNames.join('、')}。请确认我是群管理员且有「管理话题」权限，然后再发一次 /topics。`)
    if (!okNames.length && !failNames.length) lines.push('你还没有关注球队，先去球赛一站通加关注，比赛时会自动建话题。')
    lines.push('想恢复私聊推送，在群里发 /topics_off。')
    return json({ ok: true, replied: await tgSend(env.TG_BOT_TOKEN, chatId, lines.join('\n')) })
  }

  const kb = await tgMenuKeyboard(env, chatId)
  // 老用户客户端上可能还留着常驻键盘，首次进来时收起来
  await tgDropLegacyKeyboard(env, chatId)

  // 兼容老用户已留在屏幕上的底部键盘按钮（键盘已废弃，但旧按钮文字仍可点）
  const replyMap = {
    '⚽ 我的关注': 'menu:favs',
    '📅 今日赛程': 'menu:today',
    '🏅 积分榜': 'stand:menu',
    '🏆 关注赛果': 'menu:results',
    '📡 实时比分': 'menu:live',
    '🔔 提醒': 'menu:notify',
    '🧪 测试推送': 'menu:test',
    '❌ 解绑': 'menu:unbind',
  }
  if (replyMap[text]) {
    return json({ ok: true, replied: await tgHandleCallback(env, { id: 'reply', message: { chat: { id: chatId } }, data: replyMap[text], _reply: kb }) })
  }

  const parts = text.split(/\s+/)
  const cmd = (parts[0] || '').toLowerCase()

  if (cmd === '/start' && parts[1]) {
    let bind = null
    try { bind = JSON.parse((await env.USERS_KV.get(`tg:bind:${parts[1]}`)) || 'null') } catch { /* 脏数据忽略 */ }
    if (!bind?.userKey) {
      return json({ ok: true, replied: await tgSend(env.TG_BOT_TOKEN, chatId, '❌ 绑定码无效或已过期。\n请回到球赛一站通 → 点头像 → *Telegram 推送* 重新获取。', { reply_markup: kb }) })
    }
    await env.USERS_KV.put(`tg:chat:${chatId}`, JSON.stringify({ userKey: bind.userKey, boundAt: Date.now() }))
    await env.USERS_KV.delete(`tg:bind:${parts[1]}`)
    return json({ ok: true, replied: await tgSend(env.TG_BOT_TOKEN, chatId, '✅ 绑定成功！\n你的关注球队将收到：\n• 赛前 60 分钟观赛提醒\n• 完场后的比分与关键片段战报', { reply_markup: kb }) })
  }
  if (cmd === '/unbind') {
    await env.USERS_KV.delete(`tg:chat:${chatId}`)
    return json({ ok: true, replied: await tgSend(env.TG_BOT_TOKEN, chatId, '✅ 已解绑，不再推送。', { reply_markup: { remove_keyboard: true } }) })
  }
  // 菜单键里列出的命令，逐个映射到对应的内联按钮逻辑，复用同一套渲染
  const cmdAlias = {
    '/today': 'menu:today',
    '/next': 'menu:next',
    '/news': 'menu:news',
    '/newspush': 'menu:newspush',
    '/standings': 'stand:menu',
    '/table': 'stand:menu',
    '/results': 'menu:results',
    '/favs': 'menu:favs',
    '/live': 'menu:live',
    '/commentary': 'menu:commentary',
    '/notify': 'menu:notify',
    '/test': 'menu:test',
  }
  if (cmdAlias[cmd]) {
    // 文字指令没有 message_id，走发新消息分支
    return json({ ok: true, replied: await tgHandleCallback(env, { id: 'cmd', message: { chat: { id: chatId } }, data: cmdAlias[cmd] }) })
  }
  if (cmd === '/site') {
    return json({
      ok: true,
      replied: await tgSend(env.TG_BOT_TOKEN, chatId, '🌐 *球赛一站通*\n赛程 / 积分 / 直播 / 球队，点下面按钮直接打开。', {
        reply_markup: { inline_keyboard: [[{ text: '⚽ 打开球赛一站通', web_app: { url: 'https://sport.1007.us.ci/' } }]] },
      }),
    })
  }
  if (cmd === '/help') {
    const lines = TG_COMMANDS.map((c) => `/${c.command} — ${c.description}`)
    return json({
      ok: true,
      replied: await tgSend(env.TG_BOT_TOKEN, chatId, `📖 *使用说明*\n\n${lines.join('\n')}\n\n也可以点下方按钮操作。`, { reply_markup: kb }),
    })
  }
  if (cmd === '/start' || cmd === '/menu') {
    // 菜单里已包含「打开完整站点」按钮，不再重复叠加
    return json({ ok: true, replied: await tgSend(env.TG_BOT_TOKEN, chatId, TG_HOME_TEXT, { reply_markup: kb }) })
  }
  // 未知指令 → 回菜单，避免无反馈
  return json({ ok: true, replied: await tgSend(env.TG_BOT_TOKEN, chatId, '收到～ 下方是功能菜单 👇', { reply_markup: kb }) })
}



/* 球员英文名 -> 百科中文译名替换表（保留原文大小写，长名优先，避免短名先替换破坏长名）。
   来源与实时比分一致：快照 roster 对齐 player-zh（英文名+生日校验），
   roster 外球员按英文名兜底；无译名者保留英文原名，不做音译。 */
function buildPlayerNameList(snap, zhJson) {
  const raw = zhJson?.names || {}
  const zhOf = (name, dob) => {
    const hit = raw[`${name}|${dob || ''}`]
    return hit?.zh ? String(hit.zh).replace(/\s*\([^)]*\)$/, '').trim() : ''
  }
  const map = new Map()
  for (const lg of snap?.leagues || []) {
    for (const t of lg.teams || []) {
      for (const pl of t.roster || []) {
        const name = pl?.name || pl?.fullName
        if (!name) continue
        const z = zhOf(name, pl.dob)
        if (z && !map.has(name)) map.set(name, z)
      }
    }
  }
  for (const [k, v] of Object.entries(raw)) {
    const en = k.split('|')[0]?.trim()
    const z = String(v?.zh || '').replace(/\s*\([^)]*\)$/, '').trim()
    if (en && z && !map.has(en)) map.set(en, z)
  }
  return [...map.entries()].sort((a, b) => b[0].length - a[0].length)
}

function localizePlayersInText(text, playerNames) {
  if (!playerNames?.length) return text
  let out = text
  for (const [en, zh] of playerNames) {
    if (out.includes(en)) out = out.split(en).join(zh)
  }
  return out
}

/* NAS 上报的中文逐条赛况推送
   matches: [{ id, league, leagueCode, home:{id,name}, away:{id,name}, lines:[{seq,text}] }]
   lines 已在 NAS 侧翻译为中文；seq 为 commentary 条目序号，Worker 侧按场去重，
   只推给开启了中文赛况且关注了参赛球队的 chat。首次见到某场只推最后 3 条。 */
async function tgPushCommentary(env, matches) {
  if (!env.TG_BOT_TOKEN) return { skipped: 'no bot token' }

  // 1) 先计算本批新增行并推进去重水位（无论有没有人开开关都推进，避免开开关时补推一堆旧的）
  //    若无新增行，直接返回，避免无意义拉取聊天列表和 3.5MB 快照
  const freshByMatch = []
  for (const m of Array.isArray(matches) ? matches : []) {
    const lines = (Array.isArray(m?.lines) ? m.lines : []).filter((l) => l && Number.isFinite(l.seq) && l.text)
    if (!m?.id || !lines.length) continue
    lines.sort((a, b) => a.seq - b.seq)
    const key = `tg:comm:${m.id}`
    let prev = null
    try { prev = await env.USERS_KV.get(key) } catch { /* ignore */ }
    const prevSeq = prev == null ? null : Number(prev)
    const maxSeq = lines[lines.length - 1].seq
    await env.USERS_KV.put(key, String(maxSeq), { expirationTtl: 12 * 3600 })
    const fresh = prevSeq == null ? lines.slice(-3) : lines.filter((l) => l.seq > prevSeq)
    if (fresh.length) freshByMatch.push({ m, fresh })
  }
  if (!freshByMatch.length) return { pushed: 0, chats: 0, changed: 0 }

  // 2) 列出并过滤已开启中文赛况且未静音的 chat；无人订阅时不加载快照
  const chats = []
  let totalChats = 0
  try {
    const listed = (await env.USERS_KV.list({ prefix: 'tg:chat:' })).keys || []
    for (const k of listed) {
      try {
        const c = JSON.parse((await env.USERS_KV.get(k.name)) || 'null')
        if (!c?.userKey) continue
        totalChats++
        const chatId = Number(k.name.slice('tg:chat:'.length))
        if (!(await env.USERS_KV.get(`tg:commentary:${chatId}`))) continue
        if (await env.USERS_KV.get(`tg:mute:${chatId}`)) continue
        chats.push({ chatId, userKey: c.userKey })
      } catch { /* 脏数据跳过 */ }
    }
  } catch (err) { console.error('[commentary] list chats failed:', err?.message) }
  if (!chats.length) return { pushed: 0, chats: totalChats, changed: freshByMatch.length }

  // 3) 仅在既有新行又有订阅者时才加载快照与球员译名表
  let playerNames = null
  try {
    const snap = await tgLoadSnapshot(env)
    if (snap?.leagues?.length) {
      const zhIdx = buildZhIndex(snap)
      for (const item of freshByMatch) item.m = zhMatch(item.m, zhIdx)
      try {
        const zhObj = await env.DATA_R2.get('player-zh.json')
        const zhJson = zhObj?.body ? await zhObj.json() : null
        playerNames = buildPlayerNameList(snap, zhJson)
      } catch (err) { console.error('[commentary] player zh failed:', err?.message) }
    }
  } catch (err) { console.error('[commentary] zh index failed:', err?.message) }

  let pushed = 0
  for (const { chatId, userKey } of chats) {
    let user = null
    try { user = JSON.parse((await env.USERS_KV.get(`user:${userKey}`)) || 'null') } catch { /* ignore */ }
    const favIds = new Set()
    for (const k of user?.favorites || []) favIds.add(String(k).split(':')[1])
    if (!favIds.size) continue
    // 绑定了话题群就按关注球队分 topic 推（两队都关注则两边各一份）；没绑/失败回退私聊
    let groupId = null
    try { groupId = await env.USERS_KV.get(`tg:commgroup:${userKey}`) } catch { /* ignore */ }
    for (const { m, fresh } of freshByMatch) {
      const favTeams = [m.home, m.away].filter((t) => t && favIds.has(String(t.id ?? '')))
      if (!favTeams.length) continue
      const head = `📝 *${m.home?.name || ''} vs ${m.away?.name || ''}*`
      const body = fresh.slice(-12).map((l) => localizePlayersInText(String(l.text), playerNames).replace(/[_*`\[\]\\]/g, '')).join('\n')
      let sentToGroup = false
      if (groupId) {
        for (const t of favTeams) {
          const threadId = await tgEnsureTopic(env, Number(groupId), String(t.id), t.name)
          if (threadId && await tgSend(env.TG_BOT_TOKEN, Number(groupId), `${head}\n${body}`, { message_thread_id: threadId })) {
            pushed++
            sentToGroup = true
          }
        }
      }
      if (!sentToGroup && await tgSend(env.TG_BOT_TOKEN, chatId, `${head}\n${body}`)) pushed++
    }
  }
  return { pushed, chats: totalChats, changed: freshByMatch.length }
}

/* NAS 上报的实时比分批量推送
   matches: [{ id, league, leagueCode, home:{id,name,score}, away:{id,name,score}, clock, statusText }]
   只有比分变化才推；每个 chat 只看自己关注的球队 */
async function tgPushLiveBatch(env, matches) {
  if (!env.TG_BOT_TOKEN) return { skipped: 'no bot token' }

  // 0) 先建立中文名索引（队名/联赛名），失败就保持英文，不影响推送
  // 0) 中文名索引：联赛/队名 + 球员（roster 的 id+dob 对齐 player-zh，比只靠英文名可靠）
  let zhIdx = null
  let pIdx = null
  try {
    const snap = await tgLoadSnapshot(env)
    if (snap?.leagues?.length) {
      zhIdx = buildZhIndex(snap)
      try {
        const zhObj = await env.DATA_R2.get('player-zh.json')
        const zhJson = zhObj?.body ? await zhObj.json() : null
        pIdx = buildPlayerZhIndex(snap, zhJson)
      } catch (err) { console.error('[live] player zh index failed:', err?.message) }
    }
  } catch (err) { console.error('[live] zh index failed:', err?.message) }
  const localized = (Array.isArray(matches) ? matches : []).map((m) => zhMatch(m, zhIdx))

  // 1) 绑定的 chat
  const chats = []
  try {
    const listed = (await env.USERS_KV.list({ prefix: 'tg:chat:' })).keys || []
    for (const k of listed) {
      try {
        const c = JSON.parse((await env.USERS_KV.get(k.name)) || 'null')
        if (c?.userKey) chats.push({ chatId: Number(k.name.slice('tg:chat:'.length)), userKey: c.userKey })
      } catch { /* 脏数据跳过 */ }
    }
  } catch (err) { console.error('[live] list chats failed:', err?.message) }
  if (!chats.length) return { pushed: 0, chats: 0 }

  // 2) 找出需要推送的比赛：比分变化 或 出现新事件（红黄牌不改比分，必须单独判断）
  const changed = []
  for (const m of localized) {
    if (!m?.id || m.home?.score == null || m.away?.score == null) continue
    const evAll = Array.isArray(m.events) ? m.events.filter((e) => e?.kind) : []
    const fixed = reconcileScore(m.home, m.away, evAll)
    m.home.score = fixed.hs
    m.away.score = fixed.as
    const sig = `${m.home.score}-${m.away.score}`
    const evKeys = evAll.map(evKeyOf)
    const key = `tg:live:${m.id}`
    let prev = null
    try { prev = JSON.parse((await env.USERS_KV.get(key)) || 'null') } catch { /* ignore */ }

    const prevEv = new Set(Array.isArray(prev?.ev) ? prev.ev : [])
    const fresh = evAll.filter((_, i) => !prevEv.has(evKeys[i]))
    const firstTime = !prev
    const scoreChanged = prev?.sig !== sig
    // 事件为空时不覆盖已记录的事件，避免上游抖动导致同一张牌重复推
    const storeEv = evKeys.length ? evKeys : (Array.isArray(prev?.ev) ? prev.ev : [])
    const stamp = { sig, ev: storeEv, at: Date.now() }

    // 完场：单独用一个键去重，保证即便最终比分和最后一次实时比分相同，
    // 也一定补一条「🏁 完场」收尾消息（否则用户永远停留在最后一个进球的通知）
    if (m.finished) {
      const ftKey = `tg:live:${m.id}:ft`
      if (await env.USERS_KV.get(ftKey)) continue
      await env.USERS_KV.put(ftKey, '1', { expirationTtl: 7 * 86400 })
      await env.USERS_KV.put(key, JSON.stringify(stamp), { expirationTtl: 6 * 3600 })
      // 完场战报：带上最近关键事件（积分/牌面），让收尾消息也有信息量
      changed.push({ ...m, sig, evAll, fresh: evAll.slice(-10), finished: true })
      continue
    }

    const hasNews = scoreChanged || fresh.length > 0
    if (!hasNews) continue
    await env.USERS_KV.put(key, JSON.stringify(stamp), { expirationTtl: 6 * 3600 })
    // 首次见到 0:0 且无事件 → 不打扰
    if (firstTime && !fresh.length && m.home.score === 0 && m.away.score === 0) continue
    changed.push({
      ...m, sig, evAll,
      // 首次见到某场（例如中途关注的比赛）回顾全部关键事件（最多 8 条）；
      // 之后只列这次新增的事件，避免重复刷屏
      fresh: firstTime ? evAll.slice(-8) : fresh,
      firstTime,
    })
  }
  if (!changed.length) return { pushed: 0, chats: chats.length, changed: 0 }

  // 3) 推给关注的 chat
  let pushed = 0
  for (const { chatId, userKey } of chats) {
    if (await env.USERS_KV.get(`tg:mute:${chatId}`)) continue
    if (await env.USERS_KV.get(`tg:liveoff:${chatId}`)) continue
    let user = null
    try { user = JSON.parse((await env.USERS_KV.get(`user:${userKey}`)) || 'null') } catch { /* ignore */ }
    const favIds = new Set()
    for (const k of user?.favorites || []) favIds.add(String(k).split(':')[1])
    if (!favIds.size) continue

    for (const m of changed) {
      const homeId = String(m.home?.id ?? '')
      const awayId = String(m.away?.id ?? '')
      const isHome = favIds.has(homeId)
      const isAway = favIds.has(awayId)
      if (!isHome && !isAway) continue
      const favName = isHome ? m.home.name : m.away.name

      const clock = m.clock ? `${m.clock} ` : ''
      const hs = m.home.score
      const as = m.away.score
      const lead = hs === as ? '比分持平' : (hs > as ? `${m.home.name} 领先` : `${m.away.name} 领先`)

      // 事件行：⚽ 45'+4' 拉菲尼亚（巴塞罗那，点球） / 🟨 45' 拉法·罗德里格斯（马拉加）
      const teamName = (tid) => {
        const t = String(tid || '')
        if (t && t === homeId) return m.home.name
        if (t && t === awayId) return m.away.name
        return ''
      }
      const showEv = (m.fresh || []).slice(0, 8)
      const evLines = showEv.map((ev) => {
        const icon = EV_ICON[ev.kind] || '⚽'
        const tag = EV_TAG[ev.kind] || ''
        const who = String(evPlayerZh(ev, pIdx)).replace(/[_*`\[\]\\]/g, '')
        const tn = teamName(ev.teamId).replace(/[_*`\[\]\\]/g, '')
        const paren = [tn, tag].filter(Boolean).join('，')
        return `${icon} ${ev.clock || '—'} ${who}${paren ? `（${paren}）` : ''}`
      })
      if ((m.fresh || []).length > showEv.length) evLines.push(`…共 ${m.fresh.length} 条事件`)

      let head, tail
      if (m.finished) {
        head = `🏁 *${m.league || m.leagueCode}* · 完场`
        tail = `赛果：${hs === as ? '平局' : (hs > as ? `${m.home.name} 胜` : `${m.away.name} 胜`)}｜关注：${favName}`
      } else {
        head = `🔴 *${m.league || m.leagueCode}* · ${liveStatusZh(m.statusText)} ${clock}`.trim()
        tail = `${lead}｜关注：${favName}`
      }
      const text = [
        head,
        `*${m.home.name} ${hs} : ${as} ${m.away.name}*`,
        ...(evLines.length ? [(m.firstTime && !m.finished ? '本场已发生：' : (m.finished ? '关键事件：' : '')), ...evLines].filter(Boolean) : []),
        tail,
      ].join('\n')
      if (await tgSend(env.TG_BOT_TOKEN, chatId, text)) pushed++
    }
  }
  return { pushed, chats: chats.length, changed: changed.length }
}

const TG_NEWS_CHECK_COOLDOWN_MS = 20 * 60 * 1000

function tgEscMd(str) {
  return String(str || '').replace(/[_*`\[\]\\]/g, '')
}

function tgNewsDateFmt(item) {
  const ms = item?.ctime ? item.ctime * 1000 : (item?.publishedAt ? new Date(item.publishedAt).getTime() : 0)
  if (!ms || !Number.isFinite(ms)) return ''
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric',
    }).format(new Date(ms))
  } catch { return '' }
}

function tgNewsKeyboard() {
  return {
    inline_keyboard: [
      [{ text: '📰 打开资讯频道', web_app: { url: 'https://sport.1007.us.ci/?tab=news' } }],
      [
        { text: '🔄 刷新资讯', callback_data: 'menu:news' },
        { text: '◀ 返回菜单', callback_data: 'menu:home' },
      ],
    ],
  }
}

async function tgNewsText(env) {
  let items = []
  try {
    items = await fetchSinaNewsList(8, 1)
  } catch (err) {
    console.error('[tg-news] fetch failed:', err?.message)
    if (env.USERS_KV) {
      try {
        const cached = await env.USERS_KV.get('news:sina:p1:l20', 'json')
        if (Array.isArray(cached?.items)) items = cached.items.slice(0, 8)
      } catch { /* ignore */ }
    }
  }
  if (!items.length) {
    return { text: '📰 *最新足球资讯*\n\n暂无可用资讯，请稍后再试或直接打开资讯频道查看。', menu: true }
  }
  const lines = items.slice(0, 8).map((it, idx) => {
    const dt = tgNewsDateFmt(it)
    const title = tgEscMd(it.title)
    const meta = [dt, it.url ? `[阅读原文](${it.url})` : ''].filter(Boolean).join(' · ')
    return `${idx + 1}. *${title}*\n   ${meta}`
  })
  return {
    text: `📰 *最新足球资讯（新浪体育）*\n\n${lines.join('\n\n')}`,
    menu: true,
  }
}

async function tgPushNewsTick(env, { chats = null, force = false, dry = false } = {}) {
  if (!env.TG_BOT_TOKEN) return { skipped: 'no bot token' }
  if (!force) {
    try {
      const lastRaw = await env.USERS_KV.get('tg:news:lastCheck')
      if (lastRaw && Date.now() - Number(lastRaw) < TG_NEWS_CHECK_COOLDOWN_MS) {
        return { skipped: 'cooldown' }
      }
    } catch { /* ignore */ }
  }
  if (!dry) {
    try {
      await env.USERS_KV.put('tg:news:lastCheck', String(Date.now()), { expirationTtl: 3600 })
    } catch { /* ignore */ }
  }

  let allChats = Array.isArray(chats) ? chats : null
  if (!allChats) {
    allChats = []
    try {
      const listed = (await env.USERS_KV.list({ prefix: 'tg:chat:' })).keys || []
      for (const k of listed) {
        try {
          const c = JSON.parse((await env.USERS_KV.get(k.name)) || 'null')
          if (c?.userKey) allChats.push({ chatId: Number(k.name.slice('tg:chat:'.length)), userKey: c.userKey })
        } catch { /* ignore */ }
      }
    } catch (err) { console.error('[tg-news] list chats failed:', err?.message) }
  }
  if (!allChats.length) return { pushed: 0, chats: 0, eligible: 0, fresh: 0 }

  const eligibleChats = []
  for (const ch of allChats) {
    try {
      if (await env.USERS_KV.get(`tg:mute:${ch.chatId}`)) continue
      if (await env.USERS_KV.get(`tg:newsoff:${ch.chatId}`)) continue
      eligibleChats.push(ch)
    } catch { /* ignore */ }
  }
  if (!eligibleChats.length && !dry) return { pushed: 0, chats: allChats.length, eligible: 0, fresh: 0 }

  let items = []
  try {
    items = await fetchSinaNewsList(20, 1)
  } catch (err) {
    console.error('[tg-news] tick fetch failed:', err?.message)
    return { pushed: 0, chats: allChats.length, eligible: eligibleChats.length, fresh: 0, error: err?.message }
  }
  if (!items.length) return { pushed: 0, chats: allChats.length, eligible: eligibleChats.length, fresh: 0, error: 'empty_feed' }

  let seen = []
  try {
    const raw = await env.USERS_KV.get('tg:news:seen', 'json')
    if (Array.isArray(raw)) seen = raw
  } catch { /* ignore */ }

  let fresh
  if (!seen.length) {
    fresh = items.slice(0, 3)
  } else {
    const seenSet = new Set(seen)
    fresh = items.filter((it) => !seenSet.has(it.id)).slice(0, 5)
  }

  if (!dry) {
    try {
      const merged = [...new Set([...items.map((it) => it.id), ...seen])].slice(0, 80)
      await env.USERS_KV.put('tg:news:seen', JSON.stringify(merged), { expirationTtl: 14 * 24 * 3600 })
    } catch { /* ignore */ }
  }
  if (!fresh.length) return { pushed: 0, chats: allChats.length, eligible: eligibleChats.length, fresh: 0 }

  if (dry) {
    return {
      dry: true,
      chats: allChats.length,
      eligible: eligibleChats.length,
      fresh: fresh.length,
      titles: fresh.map((x) => x.title),
    }
  }

  let zhIdx = null
  try {
    const snap = await tgLoadSnapshot(env)
    if (snap?.leagues?.length) zhIdx = buildZhIndex(snap)
  } catch { /* ignore */ }

  let pushed = 0
  const replyMarkup = {
    inline_keyboard: [[{ text: '📰 打开资讯频道', web_app: { url: 'https://sport.1007.us.ci/?tab=news' } }]],
  }
  for (const { chatId, userKey } of eligibleChats) {
    const favNames = []
    if (zhIdx) {
      try {
        const u = await env.USERS_KV.get(`user:${userKey}`, 'json')
        for (const k of u?.favorites || []) {
          const [code, teamId] = String(k).split(':')
          const name = zhIdx.teamZh.get(`${code}:${teamId}`) || zhIdx.teamZhById.get(String(teamId))
          if (name && name.length >= 2) favNames.push(name)
        }
      } catch { /* ignore */ }
    }

    const lines = fresh.map((it, idx) => {
      const hitFav = favNames.some((n) => it.title.includes(n) || (it.keywords || '').includes(n))
      const star = hitFav ? '⭐ ' : ''
      const title = tgEscMd(it.title)
      const introClean = tgEscMd(it.intro || '')
      const intro = introClean ? `\n   ${introClean.slice(0, 60)}${introClean.length > 60 ? '…' : ''}` : ''
      const dt = tgNewsDateFmt(it)
      const meta = [dt, it.url ? `[查看原文](${it.url})` : ''].filter(Boolean).join(' · ')
      return `${idx + 1}. ${star}*${title}*${intro}\n   ${meta}`
    })
    const text = `📰 *足球资讯速递（新浪体育）*\n\n${lines.join('\n\n')}`
    if (await tgSend(env.TG_BOT_TOKEN, chatId, text, { reply_markup: replyMarkup, disable_web_page_preview: true })) {
      pushed++
    }
  }
  return { pushed, chats: allChats.length, eligible: eligibleChats.length, fresh: fresh.length }
}

async function tgRunTick(env) {
  if (!env.TG_BOT_TOKEN || !env.TG_SECRET) return { skipped: 'not configured' }
  const lastRaw = await env.USERS_KV.get('tg:tick:last')
  if (lastRaw && Date.now() - Number(lastRaw) < TG_TICK_COOLDOWN_MS) return { skipped: 'cooldown' }
  await env.USERS_KV.put('tg:tick:last', String(Date.now()), { expirationTtl: 3600 })

  // 1) 已绑定的 chat（注意：KV list() 返回 { keys, list_complete }，需逐个 get 取 value）
  const chats = []
  try {
    const listed = (await env.USERS_KV.list({ prefix: 'tg:chat:' })).keys || []
    for (const k of listed) {
      try {
        const c = JSON.parse(await env.USERS_KV.get(k.name) || 'null')
        if (c?.userKey) chats.push({ chatId: Number(k.name.slice('tg:chat:'.length)), userKey: c.userKey })
      } catch { /* 脏数据跳过 */ }
    }
  } catch (err) { console.error('[tg] list failed:', err?.message) }
  if (!chats.length) return { pushed: 0, chats: 0 }

  // 2) 快照 + 球员中文名表
  let snap = null
  try {
    const obj = await env.DATA_R2.get('snapshot.json')
    if (obj?.body) snap = await obj.json()
  } catch (err) { console.error('[tg] snapshot read failed:', err?.message) }
  if (!snap?.leagues?.length) return { skipped: 'no snapshot' }
  const zhMap = new Map()
  try {
    const zhObj = await env.DATA_R2.get('player-zh.json')
    if (zhObj?.body) {
      const json = await zhObj.json()
      // 结构：{ names: { "英文名|生日": { zh: "中文名" }, ... } }
      for (const [k, v] of Object.entries(json?.names || {})) {
        const en = k.split('|')[0]?.trim().toLowerCase()
        const cleanZh = String(v?.zh || '').replace(/\s*\([^)]*\)$/, '').trim()
        if (en && cleanZh && !zhMap.has(en)) zhMap.set(en, cleanZh)
      }
    }
  } catch (err) { console.error('[tg] zh map failed:', err?.message) }

  const now = Date.now()
  const pushedSet = new Set()
  let pushedCount = 0

  const pushPre = async (chatId, lg, f, favTeam) => {
    const key = `tg:pushed:${f.id}:pre`
    if (await env.USERS_KV.get(key)) return false
    await env.USERS_KV.put(key, '1', { expirationTtl: 3 * 3600 })
    const mins = Math.max(1, Math.round((new Date(f.ko).getTime() - now) / 60000))
    const tv = (f.tv || []).slice(0, 3).join(' / ') || '暂无'
    const text = [
      `⚽ *${lg.name}* · 赛前提醒`,
      `*${favTeam.name}* vs ${sideName(f, favTeam)}`,
      `🕐 ${tgBeijingFmt(new Date(f.ko).getTime())} 开赛（约 ${mins} 分钟后）`,
      `📺 直播：${tv}`,
    ].join('\n')
    return tgSend(env.TG_BOT_TOKEN, chatId, text) ? (pushedCount++, true) : false
  }

  const sideName = (f, fav) => String(f.home.id) === String(fav.id) ? f.away.name : f.home.name

  const pushPost = async (chatId, lg, f, favTeam) => {
    const key = `tg:pushed:${f.id}:post`
    if (await env.USERS_KV.get(key)) return false
    await env.USERS_KV.put(key, '1', { expirationTtl: 24 * 3600 })
    const events = await tgFetchEvents(f.league, f.id)
    const zh = (p) => zhMap.get(String(p || '').toLowerCase()) || p || '未知球员'
    const evLines = events.slice(0, 12).map((e) => {
      const who = zh(e.player)
      return `  ${e.clock || '—'}' ${e.tag ? `*${e.tag}* ` : '⚽ '}${who}`
    })
    const evText = evLines.length ? `\n${evLines.join('\n')}` : ''
    const text = [
      `🏁 *${lg.name}* · 赛后战报`,
      `*${f.home.name} ${f.home.score ?? '-'} : ${f.away.score ?? '-'} ${f.away.name}*`,
      evText,
    ].join('\n')
    return tgSend(env.TG_BOT_TOKEN, chatId, text) ? (pushedCount++, true) : false
  }

  /* 实时比分：比赛进行中，比分变化才推（进球/即时比分） */
  const pushLive = async (chatId, lg, f, favTeam) => {
    if (f.home.score == null || f.away.score == null) return false
    const { hs, as } = reconcileScore(f.home, f.away, f.events)
    const sig = `${hs}-${as}`
    const key = `tg:live:${f.id}`
    let prev = null
    try { prev = JSON.parse((await env.USERS_KV.get(key)) || 'null') } catch { /* ignore */ }
    // 比分没变 → 不推（避免刷屏）
    if (prev?.sig === sig) return false
    await env.USERS_KV.put(key, JSON.stringify({ sig, at: Date.now() }), { expirationTtl: 6 * 3600 })
    // 首次进入且 0:0 不推，避免开场即打扰
    if (!prev && hs === 0 && as === 0) return false

    const clock = f.clock ? `${f.clock} ` : ''
    const statusTxt = /half|HT/i.test(f.statusText || '') ? '中场休息' : '进行中'
    const opponent = sideName(f, favTeam)
    const lead = hs === as ? '比分持平' : (hs > as ? `${f.home.name} 领先` : `${f.away.name} 领先`)
    // 快照里已归一化的事件（含球员/红黄牌），取最近的几条做补充
    const tid = new Map([[String(f.home.id), f.home.name], [String(f.away.id), f.away.name]])
    const evLines = (Array.isArray(f.events) ? f.events : [])
      .filter((e) => e?.kind && e.kind !== 'pen-miss')
      .slice(-5)
      .map((ev) => {
        const icon = EV_ICON[ev.kind] || '⚽'
        const tag = EV_TAG[ev.kind] || ''
        const who = String(evPlayerZh(ev, null)).replace(/[_*`\[\]\\]/g, '')
        const tn = String(tid.get(String(ev.teamId)) || '').replace(/[_*`\[\]\\]/g, '')
        const paren = [tn, tag].filter(Boolean).join('，')
        return `${icon} ${ev.clock || '—'} ${who}${paren ? `（${paren}）` : ''}`
      })
    const text = [
      `🔴 *${lg.name}* · ${statusTxt} ${clock}`.trim(),
      `*${f.home.name} ${hs} : ${as} ${f.away.name}*`,
      ...evLines,
      `${lead}｜关注：${favTeam.name}（对手 ${opponent}）`,
    ].join('\n')
    return tgSend(env.TG_BOT_TOKEN, chatId, text) ? (pushedCount++, true) : false
  }

  for (const { chatId, userKey } of chats) {
    // 用户在菜单里关闭了提醒 → 跳过推送
    if (await env.USERS_KV.get(`tg:mute:${chatId}`)) continue
    let user = null
    try { user = JSON.parse((await env.USERS_KV.get(`user:${userKey}`)) || 'null') } catch { /* ignore */ }
    const fav = new Map()
    for (const k of user?.favorites || []) {
      const seg = String(k).split(':')
      const lg = snap.leagues.find((x) => x.code === seg[0])
      const tm = lg?.teams.find((x) => String(x.id) === seg[1])
      if (tm) fav.set(String(tm.id), { leagueCode: seg[0], name: tm.name, id: tm.id })
    }
    if (!fav.size) continue
    for (const lg of snap.leagues) {
      for (const f of lg.fixtures || []) {
        const side = fav.get(String(f.home.id)) || fav.get(String(f.away.id))
        if (!side) continue
        if (f.status === 'pre') {
          const ko = new Date(f.ko).getTime()
          if (ko - now > 0 && ko - now <= TG_PRE_LEAD_MS) await pushPre(chatId, lg, f, side)
        } else if (f.status === 'in') {
          // 进行中：比分变化即推（受 tg:live 开关控制）
          const liveOff = await env.USERS_KV.get(`tg:liveoff:${chatId}`)
          if (!liveOff) await pushLive(chatId, lg, f, side)
        } else if (f.status === 'post') {
          if (now - new Date(f.ko).getTime() <= TG_POST_WINDOW_MS) await pushPost(chatId, lg, f, side)
        }
      }
    }
  }
  const news = await tgPushNewsTick(env, { chats }).catch((err) => ({ error: err?.message }))
  return { pushed: pushedCount + (news?.pushed || 0), matchPushed: pushedCount, news, chats: chats.length }
}

export default {
  async fetch(request, env, ctx) {
    // D1 优先：有 D1 绑定时用适配层替换 USERS_KV，业务代码零改动
    if (env.DB) {
      env.USERS_KV = createD1KV(env.DB, env.LEGACY_KV || env.USERS_KV)
    }
    const url = new URL(request.url)
    try {
      if (url.pathname.startsWith('/api/')) {
        return await handleApi(request, env, url, ctx)
      }
      if (request.method === 'GET') {
        if (R2_DATA_PATHS[url.pathname]) {
          return await serveDataFromR2(request, env, R2_DATA_PATHS[url.pathname], ctx)
        }
        const rosterMatch = url.pathname.match(/^\/data\/rosters\/([a-z0-9.]+)\.json$/)
        if (rosterMatch && LEAGUE_CFG[rosterMatch[1]]) {
          return await serveDataFromR2(request, env, `rosters/${rosterMatch[1]}.json`, ctx)
        }
      }
      return await env.ASSETS.fetch(request)
    } catch (err) {
      // 静态资源始终可兜底：Worker 自身逻辑出错时也不能让整站白屏
      console.error('[fetch] unhandled error on', url.pathname, err?.stack || err)
      try {
        if (!env.ASSETS) throw new Error('ASSETS binding missing')
        // Static Assets 只支持 GET/HEAD；重建一个干净的 Request，
        // 避免原请求 body 已被消费（或携带不可重放的流）导致二次调用必然失败。
        const safeReq = (request.method === 'GET' || request.method === 'HEAD')
          ? request.clone()
          : new Request(url, { method: request.method })
        return await env.ASSETS.fetch(safeReq)
      } catch (err2) {
        console.error('[fetch] assets fallback failed on', url.pathname, err2?.stack || err2)
        return new Response('服务暂时不可用', {
          status: 503,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            // 便于事后定位：正常请求不会带这个头，出现即说明 Assets 兜底失败
            'X-FMH-Debug': 'assets-fetch-failed',
          },
        })
      }
    }
  },

  async scheduled(event, env, ctx) {
    if (env.DB) env.USERS_KV = createD1KV(env.DB, env.LEGACY_KV || env.USERS_KV)
    ctx.waitUntil(runScheduledSync(env))
  },
}
