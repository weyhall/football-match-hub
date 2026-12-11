/**
 * D1 KV 兼容适配层
 * 目的：把现有 env.USERS_KV.{get,put,delete,list} 调用无缝迁到 D1，
 *       业务代码零改动。key 保持原样（user:xxx / tg:chat:xxx / ...），
 *       统一存 kv_store 表，避免为每个前缀写一套 SQL。
 */

const SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS kv_store (
  k          TEXT PRIMARY KEY,
  v          TEXT NOT NULL,
  expires_at INTEGER
)`

let schemaReady = false
async function ensureSchema(db) {
  if (schemaReady) return
  try {
    await db.prepare(SCHEMA_SQL).run()
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_kv_expires ON kv_store(expires_at)').run()
    schemaReady = true
  } catch (err) {
    console.error('[d1] schema init failed:', err?.message)
  }
}

function nowSec() {
  return Math.floor(Date.now() / 1000)
}

/**
 * 返回一个形如 Cloudflare KV 的对象：
 *   get(key, type?)  type 可为 'json' | 'text'（默认 text）
 *   put(key, value, opts?)  opts.expirationTtl / expiration
 *   delete(key)
 *   list({ prefix, limit, cursor })  → { keys:[{name,expiration?}], list_complete, cursor }
 */
export function createD1KV(db, legacyKV) {
  return {
    async get(key, type) {
      try {
        await ensureSchema(db)
        const row = await db
          .prepare('SELECT v, expires_at FROM kv_store WHERE k = ?')
          .bind(String(key))
          .first()
        if (!row) return null
        if (row.expires_at && row.expires_at <= nowSec()) {
          // 惰性过期
          await db.prepare('DELETE FROM kv_store WHERE k = ?').bind(String(key)).run()
          return null
        }
        if (type === 'json') {
          try { return JSON.parse(row.v) } catch { return null }
        }
        return row.v
      } catch (err) {
        console.error('[d1kv] get failed:', key, err?.message)
        // 兜底读旧 KV，避免迁移期数据丢失
        if (legacyKV) { try { return await legacyKV.get(key, type) } catch { /* ignore */ } }
        return null
      }
    },

    async put(key, value, opts = {}) {
      try {
        await ensureSchema(db)
        const k = String(key)
        const v = typeof value === 'string' ? value : JSON.stringify(value)
        let expiresAt = null
        if (opts.expirationTtl) expiresAt = nowSec() + Number(opts.expirationTtl)
        else if (opts.expiration) expiresAt = Number(opts.expiration)
        await db
          .prepare('INSERT INTO kv_store (k, v, expires_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, expires_at = excluded.expires_at')
          .bind(k, v, expiresAt)
          .run()
        return undefined
      } catch (err) {
        console.error('[d1kv] put failed:', key, err?.message)
        if (legacyKV) { try { await legacyKV.put(key, value, opts) } catch { /* ignore */ } }
      }
    },

    async delete(key) {
      try {
        await ensureSchema(db)
        await db.prepare('DELETE FROM kv_store WHERE k = ?').bind(String(key)).run()
      } catch (err) {
        console.error('[d1kv] delete failed:', key, err?.message)
        if (legacyKV) { try { await legacyKV.delete(key) } catch { /* ignore */ } }
      }
    },

    async list({ prefix = '', limit = 1000, cursor } = {}) {
      try {
        await ensureSchema(db)
        const offset = cursor ? Number(cursor) : 0
        const rows = await db
          .prepare('SELECT k, expires_at FROM kv_store WHERE k LIKE ? ORDER BY k LIMIT ? OFFSET ?')
          .bind(`${prefix}%`, limit, offset)
          .all()
        const now = nowSec()
        const keys = (rows.results || [])
          .filter((r) => !r.expires_at || r.expires_at > now)
          .map((r) => (r.expires_at ? { name: r.k, expiration: r.expires_at } : { name: r.k }))
        const total = (rows.results || []).length
        const listComplete = total < limit
        return {
          keys,
          list_complete: listComplete,
          ...(listComplete ? {} : { cursor: String(offset + limit) }),
        }
      } catch (err) {
        console.error('[d1kv] list failed:', prefix, err?.message)
        if (legacyKV) { try { return await legacyKV.list({ prefix, limit }) } catch { /* ignore */ } }
        return { keys: [], list_complete: true }
      }
    },
  }
}

/**
 * 从旧 KV 一次性迁移到 D1（幂等，可重复跑）
 */
export async function migrateKvToD1(db, legacyKV, prefixes = ['user:', 'tg:', 'session:', 'cron:', 'live:', 'apifb:', 'upstream:']) {
  await ensureSchema(db)
  let copied = 0
  for (const prefix of prefixes) {
    let cursor
    do {
      const page = await legacyKV.list({ prefix, cursor, limit: 1000 })
      for (const k of page.keys || []) {
        const v = await legacyKV.get(k.name)
        if (v == null) continue
        const expiresAt = k.expiration ? Number(k.expiration) : null
        await db
          .prepare('INSERT INTO kv_store (k, v, expires_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, expires_at = excluded.expires_at')
          .bind(k.name, v, expiresAt)
          .run()
        copied++
      }
      cursor = page.list_complete ? undefined : page.cursor
    } while (cursor)
  }
  return { copied }
}
