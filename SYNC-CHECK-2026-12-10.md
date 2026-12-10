# 同步与代码检查报告

**检查时间**：2026-12-10 12:10
**线上版本**：`196d1988-fdf5-4610-8d54-f6bafd638b71`（2026-12-10 03:49 UTC）
**线上域名**：football-match-hub.654655849.workers.dev / sport.1007.us.ci

---

## 一、同步结果：本地与线上一致

| 项目 | 结果 |
|---|---|
| Worker 源码 | 线上 13 个 API 路由与 `src/worker.js` 完全对应；顶层符号线上是本地子集（esbuild 内联常量所致），无线上独有逻辑 |
| 静态资源 | `index.html` / `css/style.css` / `js/app.js` / `sw.js` / `manifest.webmanifest` 逐字节一致 |
| 数据文件 | `snapshot.json`（3.43MB, 7 联赛 / 2040 场）与 `player-zh.json` 一致，`generatedAt` 同为 `2026-12-10T02:23:05Z` |
| `_headers` | 线上返回 404 属正常——Cloudflare 已消费该文件，实测 `Cache-Control`、`X-Content-Type-Options`、`Referrer-Policy` 均生效 |
| Cron | `0 20 * * *`（每天 20:00 UTC 同步 OpenFootball + UEFA 积分） |
| 构建 | `prepare-dist.mjs` 幂等，重复执行输出无差异 |

## 二、发现并修复的问题

### 【已修复】Worker 缺少顶层异常兜底

**位置**：`src/worker.js` `export default { async fetch }` 与 `handleApi`

**问题**：`fetch` 与 `handleApi` 均无外层 `try/catch`。后果：
- `/api/*` 路径任一处未捕获异常（如 KV 超时、JSON 解析失败）→ 直接返回裸 500，前端拿到非 JSON 响应，登录/关注等功能表现为「莫名失败」
- R2 绑定缺失或桶被删除 → 整站白屏，即使静态资源完好

**修复**：`handleApi` 拆出 `routeApi` 并包 try/catch，异常时返回结构化 `{ error }` + 500；`fetch` 加外层兜底，出错时回退 `env.ASSETS.fetch()`，兜底也失败才返回 503 纯文本。

```js
async function handleApi(request, env, url) {
  try { return await routeApi(request, env, url) }
  catch (err) {
    console.error('[api] unhandled error on', url.pathname, err?.stack || err)
    return json({ error: '服务暂时不可用，请稍后重试' }, 500)
  }
}
```

## 三、其余检查项（未发现缺陷）

| 检查项 | 结论 |
|---|---|
| 语法 | `worker.js` / `app.js` / `sw.js` 全部 `node --check` 通过 |
| SQL 注入 | 无 D1 拼接 SQL，用户数据走 KV 键值（`user:{name}`、`session:{tokenHash}`） |
| 密码存储 | PBKDF2-SHA256，10 万次迭代，16 字节随机盐 |
| Cookie 安全 | `HttpOnly` + `SameSite=Lax` + HTTPS 下 `Secure` |
| 登录限流 | 注册/登录/关注/sync 均有 429 限流 + `Retry-After` |
| CSRF | 写操作校验 `Origin` 与 `url.origin` 一致，不一致返回 403 |
| XSS | 前端 105 处 `esc()` 转义，32 处 `innerHTML` 均为模板拼接且已转义 |
| API 配额 | API-Football 日限 90 次（免费额度 100），`consumeApiFootballQuota` 前置判断 |
| KV TTL | session 30 天、上游缓存 5 分钟、限流计数 36 小时、封禁 1 小时，均显式设置 |
| 上游超时 | `fetchJsonWithTimeout` 统一 8 秒 `AbortSignal.timeout` |
| 降级链 | 数据读取：Edge Cache → R2 → ASSETS → 404；`serveDataFromR2` 全程 try/catch |
| 调试残留 | 无 TODO/FIXME；4 处 `console` 均为有意义的服务端日志 |
| PWA | Service Worker 有版本号 + 旧缓存清理 + `skipWaiting`/`clients.claim` |
| 前端降级 | localStorage 隐私模式、JSON 解析失败、译名表缺失均有 catch 兜底 |

## 四、遗留建议（未改动）

1. **手动同步无角色区分**：`/api/sync/run` 只要求登录，任意注册用户都能触发全量同步。当前该任务只拉 OpenFootball + UEFA 积分（不耗 API-Football 配额），风险低；若将来接入付费数据源，建议增加管理员白名单。

2. **本地 dev 无法运行**：本机 workerd 二进制最高支持 `compatibility_date = 2026-09-28`，而项目是 `2026-12-08`。升级 wrangler 后可恢复本地调试能力（当前只能靠线上验证）。

3. **未提交的重设计**：本地 `style.css` / `index.html` / `app.js` 有大量未提交改动（Broadcast Control Room 新 UI），`git status` 显示 6 个文件 modified。这些改动**已包含在 dist 且已上线**，但尚未提交到 git。

---

## 五、本次变更

- `src/worker.js`：+30 / -10 行（新增 `routeApi` 拆分 + 两处异常兜底）
- 未执行部署，如需上线请先 `git commit` 再 `wrangler deploy`
