# 球赛一站通 · 五大联赛聚合观赛导航

一个**正版导流**的静态站：查赛程、看每场该去哪个平台、积分榜、球队阵容。不提供任何视频流。

## 功能
- 五大联赛切换（英超 / 西甲 / 意甲 / 德甲 / 法甲）
- 按日期查赛程（北京时间默认，可切 7 个时区）
- 每场比赛标注中国大陆转播平台，可一键跳官网
- 积分榜（含欧冠/欧联/降级区配色）
- 点球队看阵容：**中文译名**（附英文原名核对）、位置中文、年龄与出生日期、公制身高体重、中文国籍、
  球衣号，以及 ESPN 球员卡外链；未被中文维基收录的球员明确标注「暂无中文译名」并保留英文原名

## 数据来源
- **赛程 / 积分 / 阵容**：ESPN 公开接口 `site.web.api.espn.com`（免 key、CORS 开放）
- **球员中文译名**：Wikidata + 中文维基百科，按「英文全名 + 出生日期」校验后收录，繁体转简体；
  **不做机器音译**，未收录者保留英文原名
- **转播平台**：公开报道，来源链接在页面右栏「在哪看」中逐条给出
- 全季数据打包在 `data/snapshot.json`，中文译名在 `data/player-zh.json`；国内打开不依赖外网，
  页面加载后会尝试在线刷新当日赛程，失败则静默用快照
- 📄 **接口详情、字段说明、实测记录见 [DATA-SOURCES.md](DATA-SOURCES.md)**

## 本地运行
不能直接双击 `index.html`（浏览器会拦截本地 JSON 读取）。起一个静态服务器：

```bash
# 任选其一
npx serve .
# 或
python -m http.server 8080
```

然后打开 `http://localhost:3000`（serve）或 `http://localhost:8080`（python）。

## 更新数据

新赛季或需要刷新阵容时，**按顺序跑两个脚本**（后者依赖前者的 `dob` 字段）：

```bash
node scripts/build-snapshot.mjs     # 约 200 次 ESPN 请求 / 25 秒 → data/snapshot.json
node scripts/build-player-zh.mjs    # Wikidata 批量查询 + 出生日期校验 + 繁转简 → data/player-zh.json
```

- 中文队名在 `scripts/zh-names.mjs` 维护。
- `build-player-zh.mjs` 依赖 `opencc-js` 做本地繁转简：首次使用先跑 `npm install opencc-js`（或 `npm install`）。
  全程约 2 分钟（7 批年份分段 SPARQL + 28 批精确匹配），只在球员名单变化后重跑。
- 实测中文译名覆盖 **1920 / 3015 人（64%）**，其余多为无中文维基条目的青训小将，明确标注「暂无中文译名」。
- 译名表是**可选资源**：删掉 `data/player-zh.json` 页面仍可用，只是全部显示英文原名。

## 部署

纯静态文件，可直接部署到 GitHub Pages / Vercel / Netlify / 任意静态托管，或上传到 NAS。
无需后端、无需数据库。

### 已上线地址（Cloudflare Workers Static Assets）

**https://sport.1007.us.ci**

另有 Cloudflare 分配的 `workers.dev` 默认地址，格式为 `https://football-match-hub.<账号子域>.workers.dev`，可在 Cloudflare 控制台查看。此处的自定义域名不依赖账号数字，便于分享。

另有 WorkBuddy 应用分享链接（独立部署，互不影响）。

### 重新部署到 Cloudflare

项目根目录的 `wrangler.toml` 已配好（纯 assets，无 `_worker.js`）：

```bash
# 1) 生成静态产物到 dist/
#    （复制 index/css/js/data 两个 JSON，并去掉 WorkBuddy 平台埋点）
node scripts/prepare-dist.mjs

# 2) 部署（wrangler 已登录，别跑 wrangler login）
MSYS_NO_PATHCONV=1 node <wrangler.js 路径> deploy --config ./wrangler.toml
```

`wrangler.toml` 里 `account_id` 已显式写死为当前账号，避免多账号时交互式选择。
换账号或换 Worker 名改这里即可，无需改前端代码。

改了 `index.html` / CSS / JS / 任一份 JSON 后，**两步都要重跑**（dist 是产物，不会自动同步）。

### 验证要点（部署后必测，带对照组）

- 主页 `/` 返回 200，且内容与 `dist/index.html` 逐字节一致
- 不存在的路径（如 `/__nope__`）必须 **404** —— 证明静态路由真在工作，而不是全返回 200
- `/css/style.css`、`/js/app.js`、`/data/snapshot.json`、`/data/player-zh.json` 均 200，大小与本地一致
- 本机测试若走代理，先确认出口 IP 在外部（如 `https://www.cloudflare.com/cdn-cgi/trace` 的 `ip=`）；
  不要只看 TCP 连通性，本机 TUN/代理可能让任意目标假报"连上"

## 说明
- 转播权按赛季变动，页面底部的来源链接和「以平台当季公告为准」提示请保留。
- 球员中文译名来自公开百科，属通用译名；完整资料以 ESPN 球员卡为准。
- 本站为非商业球迷工具，与 ESPN / 各联赛 / 各平台无隶属关系。
