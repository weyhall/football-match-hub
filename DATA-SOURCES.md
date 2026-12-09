# 数据源与接口整理

> 全部接口于 **2026-12-08 实测**（本机 curl 直连，`--noproxy '*'`）。
> 本站只做**正版导流**：赛程/积分/阵容取公开数据，转播平台取公开报道，不抓任何视频流。

---

## 一、主数据源：ESPN 公开接口

### 1.1 Host 选择（关键坑）

| Host | 状态 | 说明 |
|---|---|---|
| `site.web.api.espn.com` | ✅ **可用** | 本站采用。免 key、CORS `access-control-allow-origin: *`、五个联赛全部 200 |
| `site.api.espn.com` | ❌ 403 | Akamai 对数据中心出口封锁，返回 `Access Denied (Reference #18...)`。浏览器 UA + Origin 头也绕不过 |
| `sports.core.api.espn.com` | ✅ 可用 | 另一套接口，但字段全是 `$ref` 嵌套（每个字段要再请求一次），不适合做聚合站 |
| `www.thesportsdb.com/api/v1/json/123/...` | ⚠️ 限流 | 免费测试 key `123` 可用但很快 429；旧 key `3` 已永久停用 |

> 结论：统一用 `site.web.api.espn.com`。路径是 `/apis/site/v2/...` 和 `/apis/v2/...` 两套并存，别写错。

### 1.2 联赛代码与赛季

| 联赛 | code | 中文 |
|---|---|---|
| Premier League | `eng.1` | 英超 |
| La Liga | `esp.1` | 西甲 |
| Serie A | `ita.1` | 意甲 |
| Bundesliga | `ger.1` | 德甲 |
| Ligue 1 | `fra.1` | 法甲 |

赛季参数：`season=2026` = 2026-27 赛季。

### 1.3 接口清单

#### A. 赛程 / 比分（scoreboard）

```
GET https://site.web.api.espn.com/apis/site/v2/sports/soccer/{code}/scoreboard?dates=YYYYMMDD
```
- `dates` 用**单日** `20261212`。日期区间 `A-B` 已被 ESPN 停用（返回 400），必须逐日抓。
- 响应顶层：`leagues[0]`、`events[]`、`provider`
- `leagues[0].calendar[]`：赛季全部比赛日（ISO 时间数组），用来确定抓取范围。英超 83 天，2026-08-21 ~ 2027-05-30
- 单日最多 50 场，实际每联赛一天 3–5 场，无分页问题

`events[]` 元素关键字段：
| 路径 | 含义 |
|---|---|
| `id` | 比赛 ID |
| `date` | 开球时间（UTC ISO） |
| `shortName` | 如 `BRE @ FUL` |
| `competitions[0].competitors[]` | 主客队，`homeAway: home/away` |
| `competitors[].team.id / displayName / abbreviation / logo` | 球队信息 |
| `competitors[].score` | 比分（仅已完赛有意义） |
| `competitors[].winner` | 布尔 |
| `competitions[0].status.type.state` | `pre` / `in` / `post` |
| `competitions[0].status.type.completed` | 是否完赛 |
| `competitions[0].status.type.description` | `Scheduled` / `In Progress` / `Final` 等 |
| `competitions[0].timeValid` | `false` = 只定了日期没定时间（英超 TV 转播未定很常见） |
| `competitions[0].venue.fullName` | 球场 |
| `competitions[0].broadcasts[].names[]` | 转播商名称（**美区**，如 NBC/Peacock；对中国大陆无用，本站仅作补充显示） |
| `competitions[0].geoBroadcasts[]` | 按地区转播，实测多数为空 |

#### B. 积分榜（standings）

```
GET https://site.web.api.espn.com/apis/v2/sports/soccer/{code}/standings?season=2026
```
> 注意路径是 `/apis/v2/`，**没有** `site/` 这一段。

- 数据结构：`children[0].standings.entries[]`，英超/西甲/意甲 20 队，德甲/法甲 18 队
- `entries[].team`：`id / displayName / abbreviation / logos[0].href`
- `entries[].stats[]` 是 `{name, displayValue, abbreviation}` 数组，实测字段：

| name | abbr | 含义 |
|---|---|---|
| `rank` | R | 排名 |
| `gamesPlayed` | GP | 场次 |
| `wins` | W | 胜 |
| `ties` | D | 平 |
| `losses` | L | 负 |
| `pointsFor` | F | 进球 |
| `pointsAgainst` | A | 失球 |
| `pointDifferential` | GD | 净胜球 |
| `points` | P | 积分 |
| `overall` | Total | 如 `9-4-1` |
| `advanced` / `deductions` / `ppg` / `rankChange` | — | 附加字段 |

#### C. 球队阵容（roster）

```
GET https://site.web.api.espn.com/apis/site/v2/sports/soccer/{code}/teams/{teamId}/roster
```
- `teamId` 来自 A 或 B 的 `team.id`
- 单次调用返回全队约 33 人（含教练）
- `athletes[]` 关键字段：

| 路径 | 含义 |
|---|---|
| `displayName / fullName / shortName / firstName / lastName` | 姓名（本站以 `displayName` 作主键） |
| `jersey` | 球衣号 |
| `age` / `dateOfBirth` | 年龄 / 出生日期（如 `1994-10-03T07:00Z`），**中文译名校验靠它** |
| `height` / `displayHeight` | 英寸数（74）/ 英制显示（`6' 2"`），前端 ×2.54 转 cm |
| `weight` / `displayWeight` | 磅数（183）/ `183 lbs`，前端 ×0.4536 转 kg |
| `position.abbreviation / name` | 位置缩写（实测仅 G/D/M/F）与全称（Goalkeeper/Defender/Midfielder/Forward） |
| `citizenship` / `citizenshipCountry.abbreviation` | 国籍英文国名（`Spain`）/ 3 字母 IOC 码（`ESP`）；`nationality` 字段为 null |
| `birthPlace` | 出生地，实测多为空对象 `{}` |
| `status.name` | `Active` 等 |
| `links[]` | ESPN 球员卡 URL（`rel` 含 `playercard`），本站用作资料外链 |
| `id / slug` | 球员 ID 与英文名 slug |
| `statistics` / `injuries` | 统计数据 / 伤停，本站未使用 |

- ⚠️ **`headshot` 不在此接口**（实测为 null）。`athletes[].links[]` 只有 ESPN 球员页链接；
  尝试 `a.espncdn.com/i/headshots/soccer/players/full/{id}.png` 与 combiner 变体均返回 **404**，
  因此本站不显示球员头像，改以完整文字资料 + 球员卡外链替代。
- ⚠️ **`coach` 是数组**：`[{"id":"5","firstName":"Arsene","lastName":"Wenger"}]`，不是对象。本站已按数组解析。
- `team` 字段：`id / displayName / logo / logoDark / color / recordSummary / standingSummary`

#### D. 备选：core API（了解即可，本站未用）

```
GET https://sports.core.api.espn.com/v2/sports/soccer/leagues/{code}/events?limit=3
GET https://sports.core.api.espn.com/v2/sports/soccer/leagues/{code}/events/{id}?lang=en&region=us
GET https://sports.core.api.espn.com/v2/sports/soccer/leagues/{code}/seasons/2026/types/1/standings
GET https://sports.core.api.espn.com/v2/sports/soccer/leagues/{code}/seasons/2026/teams?limit=30
GET https://sports.core.api.espn.com/v2/sports/soccer/leagues/{code}/seasons/2026/teams/{id}/athletes?limit=60
```
- 全部 200，但每个字段是 `$ref`（如 `broadcasts: {"$ref": "..."}`），组装一场比赛要 6–8 次请求，故未采用。

---

## 二、转播平台信息（人工整理，非接口）

ESPN 的 `broadcasts` 是**美区**数据，国内平台版权没有公开 API，只能查公开报道后人工维护在 `js/app.js` 的 `WATCH` 常量里。

| 联赛 | 中国大陆平台 | 版权周期 | 来源 |
|---|---|---|---|
| 英超 | 咪咕视频（独家） | 2025/26–2027/28 | [新浪科技/网易汇总](https://fytpress.com/guides/football-streaming-hub) |
| 西甲 | 咪咕视频（独家，免费+付费） | 2026/27–2029/30 | [新华网](https://www.news.cn/ci/20260811/1549347ca29f4ddf86bb5e6e90b882fb/c.html) · [北青网](https://sports.ynet.com/2026/08/03/4031249t1062.html) |
| 意甲 | 咪咕视频（足球通会员） | 未查到公开合约年限 | [网易汇总](https://fytpress.com/guides/football-streaming-hub) |
| 德甲 | 抖音生态账号（球竞/新球体育） | 2025/26；新季未官宣 | [中国日报网/FYT 汇总](https://fytpress.com/guides/football-streaming-hub) |
| 法甲 | 咪咕视频（足球通会员） | 未查到公开合约年限 | [网易汇总](https://fytpress.com/guides/football-streaming-hub) |

平台官网（实测可访问）：咪咕视频 `https://www.miguvideo.com/` （200）、CCTV5 `https://sports.cctv.com/` （200）、爱奇艺体育 `https://sports.iqiyi.com/` （200）、抖音 `https://www.douyin.com/` （200）。`sports.migu.cn` 握手失败，未采用。

> ⚠️ 版权按赛季变动。页面已保留来源链接和「以平台当季公告为准」提示，请勿删除。

---

## 三、球员中文译名（Wikidata / 中文维基百科）

ESPN 不提供中文名：实测 roster 接口加 `?lang=zh&region=cn` / `?lang=zh` / `?region=cn` 均返回英文
（`Kepa Arrizabalaga`），没有中文本地化。中文译名因此单独走 Wikidata，且**不做机器音译**。

| 接口 | 用途 |
|---|---|
| `GET https://query.wikidata.org/sparql?query=...&format=json` | ① 精确路径：按 `rdfs:label` / `skos:altLabel` 匹配英文全名，取中文 label + `wdt:P569`；② 索引路径：按出生年份分段拉「中文维基 sitelink + `P106=Q937857` + `P569`」全量球员，本地规范化匹配 |
| `GET https://www.wikidata.org/w/api.php?action=wbsearchentities` | ⚠️ 曾用于逐个模糊搜索，并发即触发 **HTTP 429**，已弃用（1353 次请求只回 165 个 QID） |
| `POST https://zh.wikipedia.org/w/api.php` `action=parse&variant=zh-cn` | ⚠️ 曾用于繁转简：GET 返回 **414**（URI 过长），改 POST 后仍频繁 **429**，已弃用 |
| `opencc-js`（本地 npm 包） | 繁→简最终方案：`Converter({ from: 't', to: 'cn' })`，离线、可重复、简体输入幂等 |
| `GET https://www.wikidata.org/w/api.php?action=wbgetentities&ids=Q...&props=labels` | 单实体中文 label 核对（开发时用） |

**确切性保证**（`scripts/build-player-zh.mjs`，实测覆盖 **1920 / 3015 人，64%**）：
1. 映射 key 是「英文名 + 出生日期」，同名不同人不会串名。
2. 只采纳 **ESPN `dateOfBirth` 与 Wikidata `P569` 年份一致**的候选，日期完全相同优先。
   实测因此剔除 6 个出生日期不符的候选；无出生日期的 181 人一律不采纳中文名。
3. 两条互补路径：精确 label 命中 1481 人；全量中文维基球员索引（名字规范化 + 「完整生日 + 姓氏唯一候选」）
   再补 439 人，可覆盖 en label 为昵称（`Oli McBurnie`）或缺失（`Jaka Bijol`）的情况。
4. 未被中文维基收录的球员（多为青训小将）保留 ESPN 英文原名，并在抽屉里明确标注
   「暂无中文译名，显示英文原名」——宁可不给，也不编。
5. 繁体用本地 OpenCC 统一转简体（产物零繁体残留）；输出 `data/player-zh.json`，
   前端可选加载，缺失 / 损坏时静默回退英文。

> 中文维基的 `converttitles=1&variant=zh-cn` 实测只转换部分标题；`action=parse` 用 GET 返回 414、
> 改 POST 后仍频繁 429，最终改用本地 `opencc-js`。
> 国籍中文用 `Intl.DisplayNames(['en'|'zh-CN'], {type:'region'})` 自动生成 ISO 映射（零维护），
> 另补 11 条 ESPN 特有写法（`England` / `USA` / `Ivory Coast` / `Congo DR` 等）；
> `Intl.DisplayNames` 不接受 3 字母 IOC 码，所以不能直接拿 `citizenshipCountry.abbreviation` 查。
> ESPN 头像 CDN `a.espncdn.com/i/headshots/soccer/players/full/{id}.png` 实测 **404**，故不放图片。

---

## 四、本站的数据流

```
scripts/build-snapshot.mjs  （需要时才跑，约 200 次请求 / 25 秒）
   ├─ scoreboard?dates=日历每天  →  1752 场比赛
   ├─ standings?season=2026      →  96 支球队 + 排名
   └─ teams/{id}/roster          →  3015 名球员（含生日 / 身高体重 / 国籍 / 球员卡链接）
            ↓
      data/snapshot.json (2.1MB，补全球员字段后)
            ↓
scripts/build-player-zh.mjs （读快照 → Wikidata SPARQL + 模糊搜索 + 出生日期校验 + 繁转简）
            ↓
      data/player-zh.json （「英文全名|生日」→ 中文译名）
            ↓
  浏览器并行加载两份 JSON → 球队抽屉显示中文名 + 完整资料
  → 后台尝试在线刷新当日赛程（失败静默降级）
```

- 在线刷新用的是接口 A，只拉**当前日期**一天，失败不影响快照内容。
- 中文队名映射在 `scripts/zh-names.mjs`；球员中文译名在 `data/player-zh.json`，两者未命中都回退英文。
- **重建顺序不能反**：先 `node scripts/build-snapshot.mjs`，再 `node scripts/build-player-zh.mjs`
  （后者依赖快照里的 `dob` 字段做校验）。
- 部署前跑 `node scripts/prepare-dist.mjs`，会把两份 JSON 一起复制进 `dist/`。

## 五、改动记录
- 2026-12-08：初版。实测确认 `site.api` 403 / `site.web.api` 200；确认 `coach` 为数组、roster 无 headshot 并修正解析。
- 2026-12-08 补：球员信息从「号码 / 英文名 / 位置 / 年龄」扩展为完整资料（生日、公制身高体重、中文国籍、
  位置中文、ESPN 球员卡外链），并新增中文译名层（Wikidata + 中文维基，出生日期校验 + 繁转简）。
  实测 ESPN 中文 locale 无效、头像 CDN 404、MediaWiki `converttitles` 不可靠、`action=parse` 用 GET 会 414。
- 2026-12-08 补（译名层定稿）：`wbsearchentities` 并发 429、`action=parse` 繁转简 414/429 均告失败，
  最终改为「年份分段 SPARQL 全量索引 + 精确 label 路径」双路合并 + 本地 OpenCC 繁转简，覆盖 1920/3015（64%）。
  SPARQL 响应偶含裸控制字符，需先清洗再 `JSON.parse`。
