# 未提交改动清单

生成时间：2026-12-10 14:12
仓库：`football-hub/`，HEAD = `93d5983`

---

## 概览

`git status` 显示 7 个 modified 文件 + 1 个未跟踪文件，但**实际只有 3 个源文件是真改动**：

| 文件 | 行数变化 | 性质 |
|---|---|---|
| `css/style.css` | 1553 → 1456（整体重写） | 真改动：UI 视觉重设计 |
| `index.html` | +195 / -199 | 真改动：三栏控制室布局 |
| `js/app.js` | +214 / -214 | 真改动：「全部赛事 / 我的关注」聚合视图 |
| `src/worker.js` | +30 / -10 | 真改动：本次检查修复的异常兜底 |
| `dist/css/style.css` | 同上 | **构建副本**，自动生成 |
| `dist/index.html` | 同上 | **构建副本**，差异仅 `?v=` 哈希 + 埋点脚本被移除 |
| `dist/js/app.js` | 同上 | **构建副本**，自动生成 |
| `SYNC-CHECK-2026-12-10.md` | — | 未跟踪：本次检查报告 |

> `dist/` 三个文件已逐项验证：除 `?v=xxxxxxxx` 版本哈希与 WorkBuddy 埋点外，与源文件完全一致。**不需要单独 review**。

---

## 一、`css/style.css` — UI 视觉重设计

整体重写，配色与排版风格全换（注释写明参考 Broadcast Control Room 风格）：

**主题变量变化**

| 变量 | 旧值 | 新值 |
|---|---|---|
| `--bg` | `#f1f5f9`（浅蓝灰） | `#e6ebec`（中性灰绿） |
| `--card` | `#ffffff` | `#f7f9f9` |
| `--accent` | `#059669`（绿） | `#006e77`（青） |
| `--live` | `#ef4444`（亮红） | `#ae1240`（酒红） |
| `--win` | `#16a34a`（绿） | `#4b7000`（橄榄绿） |
| `--radius` | `14px` | `2px`（近乎直角，仪表盘风） |
| `--shadow-sm` | 有阴影 | `none`（扁平化） |

**新增模块**：`brand-tag`（CONTROL 标）、`top-channels` / `top-chn` / `chn-idx`（顶部 01-05 频道导航）、`mod-tag`（SRC/KEY/SEL 模块标记）、`left-col`（左栏）、`key-chip` / `key-row`（状态图例）、`sel-panel` / `sel-arrows` / `sel-subbar` / `sel-live-badge`（比赛日选择器）、`drawer-handle`（移动端下拉条）、`back-top-btn`、以及 auth 相关 `.auth-*` 一整组。

**删除**：旧版 `--glow` 柔和发光、大圆角卡片、渐变阴影体系。

---

## 二、`index.html` — 三栏控制室布局

**布局结构重构**

- 旧：顶栏 + 联赛 tabs + 双栏（主内容 / 右侧栏）
- 新：顶栏（含频道导航）+ **三栏**（左：输入源 & 状态图例 / 中：比赛日 + 赛程 + 积分 / 右：直播 + 球队）

**新增元素**

```html
<nav class="top-channels" id="topChannels">
  <button data-jump="fixtures"><span class="chn-idx">01</span>赛程</button>
  <button data-jump="standings"><span class="chn-idx">02</span>积分</button>
  <button data-jump="watch"><span class="chn-idx">03</span>直播</button>
  <button data-jump="teams"><span class="chn-idx">04</span>球队</button>
  <button data-jump="fav"><span class="chn-idx">05</span>关注</button>
</nav>
```
- 左侧新增两个 panel：`SRC 输入源`（联赛切换 + 状态筛选）、`KEY 状态图例`（LIVE / FT / PRE / TBD 说明）
- 比赛日选择器独立成 `SEL 比赛日` panel，含 `matchdayStrip` 快捷日期条 + `selLiveBadge` 直播场次徽标

**其他细节**
- 主题色 `theme-color` `#0b1220` → `#f7f9f9`（深色改浅色）
- 默认主题逻辑简化：去掉 `prefers-color-scheme` 跟随系统，**默认强制浅色**
- favicon 换色（绿色渐变 → 酒红实底）
- 文案精简：`登录 / 注册` → `登录`、`时区` → `TZ`、`搜索球队或球员… (按 / 聚焦)` → `… (/)`
- 所有 SVG 图标尺寸 16px → 15px（更紧凑）

---

## 三、`js/app.js` — 聚合视图 + 时区修正

**新增虚拟联赛：`all` / `fav`**

```js
all: { code: 'all', name: '全部赛事', en: 'Top 5 + UEFA' },
fav: { code: 'fav', name: '我的关注', en: 'My Teams' },
```
- `all`：把 7 个联赛的赛程合并展示
- `fav`：只显示已关注球队的比赛（未登录/无关注时引导）
- 默认 `state.league` 从 `'eng.1'` 改为 `'all'`
- 深链参数 `?league=` 同步支持这两个值

**新增时区安全函数（修 bug）**
- `todayInTz(tz)`：按指定时区算「今天」，不再用 `toISOString()` 的 UTC 日期
- `dateInTz(utcIso, tz)`：把 UTC 开球时间按显示时区归到正确日期
- `fmtDateHeading(iso)`：日期分组标题

> 这修掉了原来自摘要提到的「跨时区昨日比分未更新」问题——旧代码用 UTC 日期比较，北京时间凌晨会错位。

**其他**
- `matchdayStrip` 从固定中心 ±6 天改为以 `today` 或选中日锚定
- 顶部频道导航点击 → 滚动定位到对应 panel（`panelMap`）
- 欧美转播文案精简：`🌍 欧美：xxx` → `欧美: xxx`

---

## 四、`src/worker.js` — 本次检查的修复

仅此一处，已在检查报告中说明：

- `handleApi` 拆出 `routeApi`，外层包 `try/catch`，异常返回结构化 `{ error }` + 500
- `export default { fetch }` 外层加 `try/catch`，出错回退 `env.ASSETS.fetch()`，兜底失败返回 503

---

## 建议

1. **`dist/` 三个文件不用看**，它们是 `prepare-dist.mjs` 生成的，源文件通过即可。
2. 重设计**已经上线**（线上 `top-channels`、`mod-tag`、`left-col` 均存在），只是没进 git——属于「线上跑得比 git 新」的状态，建议尽快提交，否则下次 `git checkout` 会丢代码。
3. 若要提交，建议分成两个 commit：
   - `feat: UI 重设计为控制室风格 + 新增全部赛事/我的关注聚合视图`
   - `fix: Worker 增加顶层异常兜底，避免裸 500 与整站白屏`
