/* 球赛一站通 — 五大联赛聚合观赛导航 */
(function () {
  'use strict'

  const ESPN_SITE = 'https://site.web.api.espn.com/apis/site/v2/sports/soccer'
  const ESPN_V2 = 'https://site.web.api.espn.com/apis/v2/sports/soccer'
  const STORAGE_THEME = 'fmh_theme'
  const STORAGE_TZ = 'fmh_tz'
  const STORAGE_REGION = 'fmh_watch_region'

  const LEAGUE_META = {
    // 联赛识别色：鲜明清晰的现代体育转播配色，兼顾浅色与深色可读性。
    all: { code: 'all', name: '全部赛事', en: 'Top 5 + UEFA', color: '#2563eb' },
    fav: { code: 'fav', name: '我的关注', en: 'My Teams', color: '#d97706' },
    'eng.1': { code: 'eng.1', name: '英超', en: 'Premier League', color: '#7c3aed' },
    'esp.1': { code: 'esp.1', name: '西甲', en: 'La Liga', color: '#e11d48' },
    'ita.1': { code: 'ita.1', name: '意甲', en: 'Serie A', color: '#0284c7' },
    'ger.1': { code: 'ger.1', name: '德甲', en: 'Bundesliga', color: '#dc2626' },
    'fra.1': { code: 'fra.1', name: '法甲', en: 'Ligue 1', color: '#0d9488' },
    'uefa.champions': { code: 'uefa.champions', name: '欧冠', en: 'Champions League', color: '#4f46e5' },
    'uefa.europa': { code: 'uefa.europa', name: '欧联', en: 'Europa League', color: '#ea580c' },
  }
  const LEAGUE_CODES = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'uefa.champions', 'uefa.europa']
  const ESPN_NBA_SITE = 'https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba'
  const ESPN_NBA_V2 = 'https://site.web.api.espn.com/apis/v2/sports/basketball/nba'
  const NBA_TEAM_ZH = {
    ATL: '老鹰', BOS: '凯尔特人', BKN: '篮网', BRK: '篮网', CHA: '黄蜂', CHO: '黄蜂',
    CHI: '公牛', CLE: '骑士', DAL: '独行侠', DEN: '掘金', DET: '活塞',
    GS: '勇士', GSW: '勇士', HOU: '火箭', IND: '步行者', LAC: '快船', LAL: '湖人',
    MEM: '灰熊', MIA: '热火', MIL: '雄鹿', MIN: '森林狼', NO: '鹈鹕', NOP: '鹈鹕',
    NY: '尼克斯', NYK: '尼克斯', OKC: '雷霆', ORL: '魔术', PHI: '76人',
    PHX: '太阳', PHO: '太阳', POR: '开拓者', SAC: '国王', SA: '马刺', SAS: '马刺',
    TOR: '猛龙', UTA: '爵士', UTAH: '爵士', WAS: '奇才', WSH: '奇才',
  }
  const SUBPAGES = ['news', 'transfer', 'fifa', 'nba']
  const MAX_FAVORITES = 30

  // 各联赛及欧战欧冠/欧联名额/升降级席位规则
  const ZONE_RULES = {
    'eng.1': {
      zones: [
        { cls: 'zone-ucl', label: '欧冠正赛', test: (r) => r <= 4 },
        { cls: 'zone-uel', label: '欧联杯', test: (r) => r === 5 },
        { cls: 'zone-drop', label: '降级区', test: (r, n) => r >= n - 2 },
      ],
    },
    'esp.1': {
      zones: [
        { cls: 'zone-ucl', label: '欧冠正赛', test: (r) => r <= 4 },
        { cls: 'zone-uel', label: '欧联杯', test: (r) => r === 5 },
        { cls: 'zone-uecl', label: '欧协联', test: (r) => r === 6 },
        { cls: 'zone-drop', label: '降级区', test: (r, n) => r >= n - 2 },
      ],
    },
    'ita.1': {
      zones: [
        { cls: 'zone-ucl', label: '欧冠正赛', test: (r) => r <= 4 },
        { cls: 'zone-uel', label: '欧联杯', test: (r) => r === 5 },
        { cls: 'zone-uecl', label: '欧协联', test: (r) => r === 6 },
        { cls: 'zone-drop', label: '降级区', test: (r, n) => r >= n - 2 },
      ],
    },
    'ger.1': {
      zones: [
        { cls: 'zone-ucl', label: '欧冠正赛', test: (r) => r <= 4 },
        { cls: 'zone-uel', label: '欧联杯', test: (r) => r === 5 },
        { cls: 'zone-uecl', label: '欧协联', test: (r) => r === 6 },
        { cls: 'zone-playoff', label: '保级附加赛', test: (r) => r === 16 },
        { cls: 'zone-drop', label: '降级区', test: (r, n) => r >= n - 1 },
      ],
    },
    'fra.1': {
      zones: [
        { cls: 'zone-ucl', label: '欧冠正赛', test: (r) => r <= 3 },
        { cls: 'zone-uclq', label: '欧冠资格赛', test: (r) => r === 4 },
        { cls: 'zone-uel', label: '欧联杯', test: (r) => r === 5 },
        { cls: 'zone-uecl', label: '欧协联', test: (r) => r === 6 },
        { cls: 'zone-playoff', label: '保级附加赛', test: (r) => r === 16 },
        { cls: 'zone-drop', label: '降级区', test: (r, n) => r >= n - 1 },
      ],
    },
    'uefa.champions': {
      zones: [
        { cls: 'zone-ucl', label: '直通 16 强', test: (r) => r <= 8 },
        { cls: 'zone-uel', label: '淘汰赛附加赛', test: (r) => r >= 9 && r <= 24 },
        { cls: 'zone-drop', label: '淘汰出局', test: (r) => r >= 25 },
      ],
    },
    'uefa.europa': {
      zones: [
        { cls: 'zone-ucl', label: '直通 16 强', test: (r) => r <= 8 },
        { cls: 'zone-uel', label: '淘汰赛附加赛', test: (r) => r >= 9 && r <= 24 },
        { cls: 'zone-drop', label: '淘汰出局', test: (r) => r >= 25 },
      ],
    },
  }

  // 中国大陆转播平台信息（2026-27 赛季，来源见 watch.sources）
  const WATCH = {
    'eng.1': {
      platforms: [{
        key: 'migu', icon: '📺', name: '咪咕视频', paid: true,
        desc: '英超中国大陆及澳门新媒体独家（2025/26–2027/28）。需咪咕视频会员或单场/包月观赛权益。',
        url: 'https://www.miguvideo.com/',
      }],
      sources: [{ label: '新浪科技 / 网易报道', url: 'https://fytpress.com/guides/football-streaming-hub' }],
      note: '免费场与赛后集锦以平台当季安排为准。',
    },
    'esp.1': {
      platforms: [{
        key: 'migu', icon: '📺', name: '咪咕视频', paid: true,
        desc: '西甲中国大陆独家新媒体（2026/27–2029/30），全 380 场「免费+付费」模式。爱奇艺体育分销已结束。',
        url: 'https://www.miguvideo.com/',
      }],
      sources: [
        { label: '新华网', url: 'https://www.news.cn/ci/20260811/1549347ca29f4ddf86bb5e6e90b882fb/c.html' },
        { label: '北青网体育', url: 'https://sports.ynet.com/2026/08/03/4031249t1062.html' },
      ],
      note: '自 2026/27 起西甲仅在咪咕播出。',
    },
    'ita.1': {
      platforms: [{
        key: 'migu', icon: '📺', name: '咪咕视频 · 足球通会员', paid: true,
        desc: '意甲主要在咪咕播出，通常需要「咪咕足球通」会员。',
        url: 'https://www.miguvideo.com/',
      }],
      sources: [{ label: '网易体育（汇总）', url: 'https://fytpress.com/guides/football-streaming-hub' }],
      note: '未查到可引用的公开合约年限，以平台当季公告为准。',
    },
    'ger.1': {
      platforms: [{
        key: 'douyin', icon: '🎵', name: '抖音生态（球竞 / 新球体育等）', paid: false,
        desc: '2025/26 由抖音生态内体育账号承载；2026/27 新赛季暂无公开官宣。',
        url: 'https://www.douyin.com/',
      }],
      sources: [{ label: '中国日报网 / FYT 汇总', url: 'https://fytpress.com/guides/football-streaming-hub' }],
      note: '德甲是五大联赛中新赛季平台尚未官宣的联赛，请留意开赛前公告。',
    },
    'fra.1': {
      platforms: [{
        key: 'migu', icon: '📺', name: '咪咕视频 · 足球通会员', paid: true,
        desc: '法甲主要在咪咕播出，通常需要「咪咕足球通」会员。',
        url: 'https://www.miguvideo.com/',
      }],
      sources: [{ label: '网易体育（汇总）', url: 'https://fytpress.com/guides/football-streaming-hub' }],
      note: '未查到可引用的公开合约年限，以平台当季公告为准。',
    },
    'uefa.champions': {
      platforms: [{
        key: 'iqiyi', icon: '🎬', name: '爱奇艺体育', paid: true,
        desc: '新爱体育（爱奇艺体育）拥有欧足联俱乐部赛事（欧冠、欧联杯等）2024/25–2026/27 赛季中国大陆独家全媒体版权，采用「免费+付费」模式。',
        url: 'https://sports.iqiyi.com/',
      }],
      sources: [{ label: '爱奇艺体育官方', url: 'https://sports.iqiyi.com/' }],
      note: '焦点场次通常需爱奇艺体育会员或赛事通，咪咕无欧冠版权。',
    },
    'uefa.europa': {
      platforms: [{
        key: 'iqiyi', icon: '🎬', name: '爱奇艺体育', paid: true,
        desc: '新爱体育（爱奇艺体育）拥有欧联杯 2024/25–2026/27 赛季中国大陆独家全媒体版权，可在 App / 网页端观看全场次直播。',
        url: 'https://sports.iqiyi.com/',
      }],
      sources: [{ label: '爱奇艺体育官方', url: 'https://sports.iqiyi.com/' }],
      note: '部分焦点战需体育会员权益，以爱奇艺体育当季赛程页为准。',
    },
  }

  // 台湾地区与欧美地区电视台 / 官方串流转播参考（2025/26–2026/27）
  const OVERSEAS_TV = {
    'eng.1': {
      tw: {
        short: '爱尔达体育',
        name: '爱尔达体育台（ELTA / MOD / Hami）',
        paid: true,
        desc: '英超台湾地区主要转播平台，经由中华电信 MOD、ELTA.tv 与 Hami Video 提供精选直播与中文解说。',
        url: 'https://eltaott.tv/',
        sourceLabel: 'ELTA.tv 爱尔达',
      },
      eu: {
        short: 'Sky Sports / TNT（英）',
        name: '欧洲：Sky Sports / TNT Sports（英国）',
        desc: '2025/26–2028/29 周期英国本土由 Sky Sports 与 TNT Sports 联合直播，BBC 保留 Match of the Day 集锦。',
        url: 'https://www.skysports.com/football',
      },
      us: {
        short: 'NBC / Peacock',
        name: '美国：NBC / USA Network / Peacock',
        desc: 'NBC Sports 持有至 2028 年美国独家版权，电视端 NBC / USA Network 与流媒体 Peacock 全程播出。',
        url: 'https://www.peacocktv.com/sports/premier-league',
      },
    },
    'esp.1': {
      tw: {
        short: 'DAZN 台湾',
        name: 'DAZN 台湾（原 Eleven Sports）',
        paid: true,
        desc: 'DAZN 台湾提供西甲联赛直播与中文转播服务。',
        url: 'https://www.dazn.com/zh-TW/home',
        sourceLabel: 'DAZN Taiwan',
      },
      eu: {
        short: 'Movistar+ / DAZN（西）· Premier（英）',
        name: '欧洲：Movistar+ / DAZN（西班牙）· Premier Sports（英国）',
        desc: '西班牙本土由 Movistar+ 与 DAZN 分播至 2027；英国地区由 Premier Sports / LaLigaTV 播出。',
        url: 'https://www.dazn.com/',
      },
      us: {
        short: 'ESPN+ / ESPN Deportes',
        name: '美国：ESPN+ / ESPN Deportes',
        desc: 'ESPN 持有西甲美国英文及西班牙语全媒体版权，主要在 ESPN+ 与 ESPN Deportes 播出。',
        url: 'https://www.espn.com/watch/',
      },
    },
    'ita.1': {
      tw: {
        short: '爱尔达体育',
        name: '爱尔达体育台（ELTA / MOD / Hami）',
        paid: true,
        desc: '每轮提供意甲焦点赛事直播，视当季转播表安排中文讲评。',
        url: 'https://eltaott.tv/',
        sourceLabel: 'ELTA.tv 爱尔达',
      },
      eu: {
        short: 'DAZN / Sky Italia（意）· TNT（英）',
        name: '欧洲：DAZN / Sky Sport Italia（意大利）· TNT Sports（英国）',
        desc: '意大利本土由 DAZN 与 Sky Sport Italia 共享至 2029；英国由 TNT Sports / OneFootball 播出。',
        url: 'https://www.dazn.com/',
      },
      us: {
        short: 'CBS / Paramount+',
        name: '美国：CBS Sports / Paramount+',
        desc: 'CBS Sports 续约持有意甲美国英文版权至 2026–27 赛季，由 Paramount+ 与 CBS 频道播出。',
        url: 'https://www.paramountplus.com/',
      },
    },
    'ger.1': {
      tw: {
        short: '爱尔达体育',
        name: '爱尔达体育台（ELTA / MOD / Hami）',
        paid: true,
        desc: '持续转播德甲每轮多场精选赛事，可经 ELTA.tv 或 MOD 收看。',
        url: 'https://eltaott.tv/',
        sourceLabel: 'ELTA.tv 爱尔达',
      },
      eu: {
        short: 'Sky DE / DAZN（德）· Sky（英）',
        name: '欧洲：Sky Sport DE / DAZN（德国）· Sky Sports（英国）',
        desc: '德国本土 2025–2029 周期由 Sky Deutschland 与 DAZN 联合转播；英国由 Sky Sports 播出。',
        url: 'https://www.skysports.com/football',
      },
      us: {
        short: 'ESPN+ / ESPN（美）',
        name: '美国：ESPN+ / ESPN（美区待新周期官宣）',
        desc: '过往赛季由 ESPN+ 主播，2026–27 新版权周期以德甲北美官方公告为准。',
        url: 'https://www.espn.com/watch/',
      },
    },
    'fra.1': {
      tw: {
        short: '爱尔达体育',
        name: '爱尔达体育台（ELTA / MOD / Hami）',
        paid: true,
        desc: 'ELTA 足球频道精选转播法甲焦点场次。',
        url: 'https://eltaott.tv/',
        sourceLabel: 'ELTA.tv 爱尔达',
      },
      eu: {
        short: 'Ligue 1+ / beIN（法）',
        name: '欧洲：Ligue 1+ / beIN SPORTS（法国）',
        desc: '法国国内由法甲官方平台 Ligue 1+ 与 beIN SPORTS 承载，英国可通过 Ligue 1+ 收看。',
        url: 'https://www.beinsports.com/',
      },
      us: {
        short: 'beIN SPORTS',
        name: '美国：beIN SPORTS / Fanatiz',
        desc: 'beIN SPORTS 持有法甲美国地区版权至 2028–29 赛季。',
        url: 'https://www.beinsports.com/en-us',
      },
    },
    'uefa.champions': {
      tw: {
        short: '爱尔达体育',
        name: '爱尔达体育台（ELTA / MOD / Hami）',
        paid: true,
        desc: '台湾地区欧冠主力转播台，覆盖联赛阶段至决赛并在淘汰赛提供中文解说。',
        url: 'https://eltaott.tv/',
        sourceLabel: 'ELTA.tv 爱尔达',
      },
      eu: {
        short: 'TNT（英）· Movistar（西）· DAZN（德）· Canal+（法）',
        name: '欧洲：TNT Sports（英）· Movistar+（西）· Sky Italia（意）· DAZN（德）· Canal+（法）',
        desc: '2024–2027 欧足联周期各欧洲主要市场主流电视台及 Prime Video（英/德/意精选周中场）联合转播。',
        url: 'https://www.uefa.com/uefachampionsleague/',
      },
      us: {
        short: 'CBS / Paramount+ · TUDN',
        name: '美国：CBS Sports / Paramount+（英）· Univision / TUDN（西语）',
        desc: 'Paramount Global 持有 2024–2027 美国英文独家版权，西语转播由 Univision / TUDN 负责。',
        url: 'https://www.paramountplus.com/',
      },
    },
    'uefa.europa': {
      tw: {
        short: '爱尔达体育',
        name: '爱尔达体育台（ELTA / MOD / Hami）',
        paid: true,
        desc: '同步转播欧联杯精选场次，八强起重点场次配备中文讲评。',
        url: 'https://eltaott.tv/',
        sourceLabel: 'ELTA.tv 爱尔达',
      },
      eu: {
        short: 'TNT（英）· Movistar（西）· Sky Italia（意）· RTL（德）· Canal+（法）',
        name: '欧洲：TNT Sports（英）· Movistar+（西）· Sky Italia（意）· RTL（德）· Canal+（法）',
        desc: '2024–2027 周期各欧洲主流体育频道与免费台（如德国 RTL）转播。',
        url: 'https://www.uefa.com/uefaeuropaleague/',
      },
      us: {
        short: 'CBS / Paramount+ · TUDN',
        name: '美国：CBS Sports / Paramount+（英）· TUDN（西语）',
        desc: '由 Paramount+ 全程流媒体播出，焦点场次同步 CBS Sports Network / TUDN。',
        url: 'https://www.paramountplus.com/',
      },
    },
  }

  const POS_ZH = { G: '门将', D: '后卫', M: '中场', F: '前锋' }
  const GROUP_ORDER = ['G', 'D', 'M', 'F']
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

  const state = {
    snapshot: null,
    playerZh: null,
    league: 'all',
    view: 'recent', // 'recent' | 'day'
    statusFilter: 'ALL', // 'ALL' | 'pre' | 'post' | 'in'
    date: '',
    tz: 'Asia/Shanghai',
    live: false,
    liveAt: null,
    liveSource: null,
    liveDegraded: false,
    sourcesStatus: null,
    sourcesStatusLoading: false,
    page: 'home', // 'home' | 'news' | 'transfer' | 'fifa' | 'nba'
    mobileTab: 'fixtures', // 'fixtures' | 'news' | 'standings' | 'watch' | 'teams' | 'fav'
    watchRegion: 'cn', // 'cn' | 'tw' | 'euus'
    news: {
      items: [],
      page: 0,
      loading: false,
      hasMore: true,
      error: null,
      filter: 'ALL',
      loadedOnce: false,
      mode: 'news', // 'news' | 'transfer'
      transferItems: [],
      transferLoaded: false,
      transferLoading: false,
      transferError: null,
    },
    fifa: { items: [], loadedOnce: false, loading: false, error: null, updatedAt: null, complete: false },
    nba: {
      date: '',
      games: [],
      standings: { east: [], west: [], season: '' },
      news: [],
      conf: 'west',
      loadingGames: false,
      loadingStandings: false,
      loadingNews: false,
      loadedOnce: false,
      updatedAt: null,
      gamesError: null,
      standingsError: null,
      newsError: null,
    },
    expandedMatches: new Set(),
    silentRender: false, // 轮询/后台刷新时为 true：不播入场动画、不打断用户视觉焦点
    pendingMatchId: null, // 深链 /?m=<id> 待定位的比赛
    hero: {
      slides: [],
      index: 0,
      timer: null,
      paused: false,
    },
    teamFilter: '',
    drawer: {
      open: false,
      leagueCode: null,
      teamId: null,
      tab: 'roster', // 'roster' | 'schedule'
      pos: 'ALL',
      query: '',
      highlightPlayerId: null,
    },
    searchResults: [],
    searchActiveIdx: -1,
    auth: {
      loaded: false,
      user: null,
      favorites: new Set(),
      pendingFollowKey: null,
      modalMode: 'login', // 'login' | 'register'
      pickerLeague: 'eng.1',
      pickerDraft: new Set(),
      pickerQuery: '',
    },
  }

  // 运行时派生索引
  const idx = {
    standings: new Map(), // `${leagueCode}:${teamId}` -> row
    forms: new Map(),     // `${leagueCode}:${teamId}` -> [{ res, score, opp, date }]
    matchdays: new Map(), // leagueCode | 'all' -> [{ date, count }]
    searchItems: [],      // 团队 + 球员扁平索引
  }

  let refreshController = null
  let refreshSeq = 0
  let toastTimer = null
  let searchTimer = null
  let livePollTimer = null
  const LIVE_POLL_MS = 60 * 1000
  let nbaPollTimer = null
  const NBA_POLL_MS = 30 * 1000
  const rosterLoaded = new Set()
  const rosterPending = new Map()
  let playerZhPromise = null
  let allRostersTriggered = false

  const $ = (id) => document.getElementById(id)
  const els = {
    tabs: $('leagueTabs'),
    viewMode: $('viewMode'),
    statusFilter: $('statusFilter'),
    fixturesSummary: $('fixturesSummary'),
    dateControls: $('dateControls'),
    datePicker: $('datePicker'),
    prev: $('prevDay'),
    next: $('nextDay'),
    today: $('todayBtn'),
    dateSummary: $('dateSummary'),
    matchdayStrip: $('matchdayStrip'),
    fixtures: $('fixtures'),
    standingsTitle: $('standingsTitle'),
    standingsSeason: $('standingsSeason'),
    favTeamsBoard: $('favTeamsBoard'),
    standingsOverview: $('standingsOverview'),
    standingsTableWrap: $('standingsTableWrap'),
    standingsBody: $('standings').querySelector('tbody'),
    standingsLegend: $('standingsLegend'),
    watchLeagueTag: $('watchLeagueTag'),
    watchRegionTabs: $('watchRegionTabs'),
    watchInfo: $('watchInfo'),
    teamCount: $('teamCount'),
    teamFilter: $('teamFilter'),
    teamList: $('teamList'),
    statusWrap: $('statusWrap'),
    dataBadge: $('dataBadge'),
    statusPopover: $('statusPopover'),
    tzSelect: $('tzSelect'),
    refreshBtn: $('refreshBtn'),
    shareBtn: $('shareBtn'),
    themeToggle: $('themeToggle'),
    loginBtn: $('loginBtn'),
    userMenuWrap: $('userMenuWrap'),
    userMenuBtn: $('userMenuBtn'),
    userAvatar: $('userAvatar'),
    userMenuName: $('userMenuName'),
    userFavCount: $('userFavCount'),
    userMenu: $('userMenu'),
    globalSearch: $('globalSearch'),
    searchClear: $('searchClear'),
    searchResults: $('searchResults'),
    overlay: $('drawerOverlay'),
    drawer: $('teamDrawer'),
    drawerLogo: $('drawerLogo'),
    drawerName: $('drawerName'),
    drawerLeagueTag: $('drawerLeagueTag'),
    drawerEn: $('drawerEn'),
    drawerFavBtn: $('drawerFavBtn'),
    drawerStats: $('drawerStats'),
    drawerTabs: $('drawerTabs'),
    drawerToolbar: $('drawerToolbar'),
    playerSearch: $('playerSearch'),
    posFilters: $('posFilters'),
    drawerContent: $('drawerContent'),
    drawerClose: $('drawerClose'),
    drawerHandle: $('drawerHandle'),
    authOverlay: $('authOverlay'),
    authModal: $('authModal'),
    authModalTitle: $('authModalTitle'),
    authClose: $('authClose'),
    authTabs: $('authTabs'),
    authHint: $('authHint'),
    authForm: $('authForm'),
    authUsername: $('authUsername'),
    authPassword: $('authPassword'),
    authPwToggle: $('authPwToggle'),
    authConfirmWrap: $('authConfirmWrap'),
    authConfirm: $('authConfirm'),
    authError: $('authError'),
    authSubmit: $('authSubmit'),
    favPickerOverlay: $('favPickerOverlay'),
    favPickerModal: $('favPickerModal'),
    favPickerClose: $('favPickerClose'),
    favPickerLeagues: $('favPickerLeagues'),
    favPickerSearch: $('favPickerSearch'),
    favPickerGrid: $('favPickerGrid'),
    favPickerSelected: $('favPickerSelected'),
    favPickerCancel: $('favPickerCancel'),
    favPickerSave: $('favPickerSave'),
    tgOverlay: $('tgOverlay'),
    tgModal: $('tgModal'),
    tgClose: $('tgClose'),
    tgStatus: $('tgStatus'),
    tgBoundBox: $('tgBoundBox'),
    tgBindBox: $('tgBindBox'),
    tgLink: $('tgLink'),
    tgGenLink: $('tgGenLink'),
    tgUnbindBtn: $('tgUnbindBtn'),
    newsView: $('newsView'),
    newsViewTitle: $('newsViewTitle'),
    fifaView: $('fifaView'),
    fifaList: $('fifaList'),
    fifaMeta: $('fifaMeta'),
    nbaView: $('nbaView'),
    nbaHeroStats: $('nbaHeroStats'),
    nbaPrevDay: $('nbaPrevDay'),
    nbaTodayBtn: $('nbaTodayBtn'),
    nbaNextDay: $('nbaNextDay'),
    nbaDatePicker: $('nbaDatePicker'),
    nbaRefreshBtn: $('nbaRefreshBtn'),
    nbaGamesMeta: $('nbaGamesMeta'),
    nbaGamesList: $('nbaGamesList'),
    nbaStandingsSeason: $('nbaStandingsSeason'),
    nbaConfTabs: $('nbaConfTabs'),
    nbaStandingsBody: $('nbaStandingsBody'),
    nbaNewsRefresh: $('nbaNewsRefresh'),
    nbaNewsList: $('nbaNewsList'),
    mobileSportBar: $('mobileSportBar'),
    sideNbaPromo: $('sideNbaPromo'),
    newsFilters: $('newsFilters'),
    newsFeed: $('newsFeed'),
    newsCountMeta: $('newsCountMeta'),
    newsLoadMore: $('newsLoadMore'),
    newsLoadMoreWrap: $('newsLoadMoreWrap'),
    newsRefreshBtn: $('newsRefreshBtn'),
    sideNewsList: $('sideNewsList'),
    sideNewsMore: $('sideNewsMore'),
    newsOverlay: $('newsOverlay'),
    newsModal: $('newsModal'),
    newsModalClose: $('newsModalClose'),
    newsModalSource: $('newsModalSource'),
    newsModalDate: $('newsModalDate'),
    newsModalOrigin: $('newsModalOrigin'),
    newsModalTitle: $('newsModalTitle'),
    newsModalBody: $('newsModalBody'),
    mobileDock: $('mobileDock'),
    dockTrack: $('dockTrack'),
    dockPill: $('dockPill'),
    dockFavDot: $('dockFavDot'),
    backTopBtn: $('backTopBtn'),
    topChannels: $('topChannels'),
    srcLiveCount: $('srcLiveCount'),
    selLiveBadge: $('selLiveBadge'),
    runMeta: $('runMeta'),
    heroCard: $('heroCard'),
    heroEyebrow: $('heroEyebrow'),
    heroTitle: $('heroTitle'),
    heroStage: $('heroStage'),
    heroDots: $('heroDots'),
    heroNavBtns: $('heroNavBtns'),
    heroPrev: $('heroPrev'),
    heroNext: $('heroNext'),
    heroLive: $('heroLive'),
    heroToday: $('heroToday'),
    heroLeagues: $('heroLeagues'),
    kpiLive: $('kpiLive'),
    kpiLeagues: $('kpiLeagues'),
    kpiMatches: $('kpiMatches'),
    toast: $('toast'),
  }

  /* ---------- 基础工具 ---------- */
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]))
  }

  /* 模态框焦点陷阱：弹窗用 hidden 控制显隐，背景对 Tab 仍然可达，
     键盘用户会「跳出去」在背景按钮上乱跑。这里把 Tab 循环限制在弹窗内，
     并在打开时记住来源元素、关闭时归还焦点。 */
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  const modalStack = []
  // 每层弹窗配一个关闭函数，Escape 只关最上层，不会连带关掉被遮住的背景弹窗
  const modalClosers = new Map()

  function focusablesIn(root) {
    if (!root) return []
    return [...root.querySelectorAll(FOCUSABLE)].filter((el) => {
      if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false
      return true
    })
  }

  function pushModal(root, initialFocus, onClose) {
    if (!root || modalStack.some((m) => m.root === root)) return
    modalStack.push({ root, prev: document.activeElement })
    if (typeof onClose === 'function') modalClosers.set(root, onClose)
    // 打开后必须把焦点移进弹窗，否则 Tab 从背景继续走
    const target = initialFocus || focusablesIn(root)[0] || root
    if (target && typeof target.focus === 'function') {
      // 等 hidden 属性生效、布局完成后再聚焦
      requestAnimationFrame(() => {
        try { target.focus({ preventScroll: true }) } catch { /* 忽略 */ }
      })
    }
  }

  function popModal(root) {
    const i = modalStack.findIndex((m) => m.root === root)
    if (i < 0) return
    const { prev } = modalStack[i]
    modalStack.splice(i, 1)
    modalClosers.delete(root)
    // 关闭后把焦点还给触发元素：键盘用户不该被扔回页面顶部
    if (prev && document.contains(prev) && typeof prev.focus === 'function') {
      try { prev.focus({ preventScroll: true }) } catch { /* 忽略 */ }
    }
  }

  /* 关闭最上层弹窗，返回是否关掉了什么（供 Escape 判断要不要吞掉事件） */
  function closeTopModal() {
    const top = modalStack[modalStack.length - 1]
    if (!top) return false
    const fn = modalClosers.get(top.root)
    if (fn) { fn(); return true }
    return false
  }

  // 顶层弹窗的 Tab 循环
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !modalStack.length) return
    const top = modalStack[modalStack.length - 1].root
    const list = focusablesIn(top)
    if (!list.length) return
    const first = list[0]
    const last = list[list.length - 1]
    const active = document.activeElement
    // 焦点已跑出弹窗：拉回来
    if (!top.contains(active)) {
      e.preventDefault()
      ;(e.shiftKey ? last : first).focus()
      return
    }
    if (e.shiftKey && active === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  })

  function todayInTz(tz = state.tz) {
    return dateInTz(new Date().toISOString(), tz)
  }

  const dateFmtCache = new Map()
  const timeFmtCache = new Map()

  function dateInTz(utcIso, tz = state.tz) {
    if (!utcIso) return ''
    let fmt = dateFmtCache.get(tz)
    if (!fmt) {
      fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      })
      dateFmtCache.set(tz, fmt)
    }
    const dt = new Date(utcIso)
    const str = fmt.format(dt)
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str
    const parts = fmt.formatToParts(dt)
    const g = (t) => parts.find((p) => p.type === t)?.value || '00'
    return `${g('year')}-${g('month')}-${g('day')}`
  }

  function shiftDate(iso, days) {
    const d = new Date(`${iso}T12:00:00Z`)
    d.setUTCDate(d.getUTCDate() + days)
    return d.toISOString().slice(0, 10)
  }

  function fmtTime(utc, tz = state.tz) {
    if (!utc) return ''
    let fmt = timeFmtCache.get(tz)
    if (!fmt) {
      fmt = new Intl.DateTimeFormat('zh-CN', {
        timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      })
      timeFmtCache.set(tz, fmt)
    }
    return fmt.format(new Date(utc))
  }

  function fmtDateShort(iso) {
    const [, m, d] = iso.split('-')
    const dt = new Date(`${iso}T12:00:00Z`)
    return `${Number(m)}/${Number(d)} ${WEEKDAYS[dt.getUTCDay()]}`
  }

  function fmtDateHeading(iso) {
    const [y, m, d] = iso.split('-')
    const dt = new Date(`${iso}T12:00:00Z`)
    const today = todayInTz(state.tz)
    let rel = ''
    if (iso === today) rel = '今天'
    else if (iso === shiftDate(today, 1)) rel = '明天'
    else if (iso === shiftDate(today, -1)) rel = '昨天'
    const yrPrefix = y !== today.slice(0, 4) ? `${y}年` : ''
    return { text: `${yrPrefix}${Number(m)}月${Number(d)}日 ${WEEKDAYS[dt.getUTCDay()]}`, rel }
  }

  function fmtRelativeAge(iso) {
    if (!iso) return '未知'
    const diffMs = Date.now() - new Date(iso).getTime()
    if (!Number.isFinite(diffMs) || diffMs < 0) return '刚刚'
    const mins = Math.floor(diffMs / 60000)
    if (mins < 1) return '刚刚'
    if (mins < 60) return `${mins} 分钟前`
    const hrs = Math.floor(mins / 60)
    if (hrs < 24) return `${hrs} 小时前`
    const days = Math.floor(hrs / 24)
    return `${days} 天前`
  }

  function fmtBytes(n) {
    if (n == null || !Number.isFinite(Number(n))) return ''
    const v = Number(n)
    if (v < 1024) return `${v} B`
    if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
    return `${(v / (1024 * 1024)).toFixed(2)} MB`
  }

  const toCm = (v) => (v ? Math.round(v * 2.54) : null)
  const toKg = (v) => (v ? Math.round(v * 0.45359237) : null)

  let playerZhByName = null
  const matchSummaryCache = new Map()
  const matchSummaryPending = new Set()

  function zhName(p) {
    if (!state.playerZh) return null
    return state.playerZh[`${p.name}|${p.dob || ''}`]?.zh || null
  }

  function zhByEnName(enName) {
    if (!enName) return ''
    if (state.playerZh && !playerZhByName) {
      playerZhByName = new Map()
      for (const [k, v] of Object.entries(state.playerZh)) {
        const en = k.split('|')[0]?.trim().toLowerCase()
        if (!en || !v?.zh || playerZhByName.has(en)) continue
        const cleanZh = String(v.zh).replace(/\s*\([^)]*\)$/, '').trim()
        if (cleanZh) playerZhByName.set(en, cleanZh)
      }
    }
    return playerZhByName?.get(String(enName).trim().toLowerCase()) || enName
  }

  function ensurePlayerZh() {
    if (state.playerZh) return Promise.resolve(state.playerZh)
    if (!playerZhPromise) {
      playerZhPromise = fetch('data/player-zh.json')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          state.playerZh = d?.names || {}
          playerZhByName = null
          return state.playerZh
        })
        .catch(() => {
          state.playerZh = {}
          playerZhByName = null
          return state.playerZh
        })
    }
    return playerZhPromise
  }

  function ensureLeagueRoster(leagueCode) {
    const l = getLeague(leagueCode)
    if (!l) return Promise.resolve(false)
    if (rosterLoaded.has(leagueCode) || l.teams.every((t) => Array.isArray(t.roster))) {
      rosterLoaded.add(leagueCode)
      return Promise.resolve(true)
    }
    if (rosterPending.has(leagueCode)) return rosterPending.get(leagueCode)
    const p = Promise.all([
      fetch(`data/rosters/${encodeURIComponent(leagueCode)}.json`).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      }),
      ensurePlayerZh(),
    ]).then(([data]) => {
      const map = data?.teams || {}
      for (const t of l.teams) {
        const entry = map[t.id]
        if (entry) {
          t.roster = Array.isArray(entry.roster) ? entry.roster : []
          if (entry.coach && !t.coach) t.coach = entry.coach
        } else if (!Array.isArray(t.roster)) {
          t.roster = []
        }
      }
      rosterLoaded.add(leagueCode)
      buildSearchIndex()
      return true
    }).catch(() => false).finally(() => {
      rosterPending.delete(leagueCode)
    })
    rosterPending.set(leagueCode, p)
    return p
  }

  function ensureAllRosters() {
    if (allRostersTriggered || !state.snapshot) return
    allRostersTriggered = true
    Promise.allSettled(state.snapshot.leagues.map((l) => ensureLeagueRoster(l.code))).then(() => {
      if (els.globalSearch.value.trim() && document.activeElement === els.globalSearch) {
        runGlobalSearch(els.globalSearch.value)
      }
    })
  }

  function hasActiveLiveMatch() {
    if (!state.snapshot) return false
    const now = Date.now()
    const leagues = (state.league === 'all' || state.league === 'fav')
      ? state.snapshot.leagues
      : [getLeague()].filter(Boolean)
    for (const l of leagues) {
      for (const f of l.fixtures) {
        if (f.status === 'in') return true
        if (f.status === 'pre' && f.ko) {
          const koMs = new Date(f.ko).getTime()
          if (now >= koMs - 10 * 60 * 1000 && now <= koMs + 125 * 60 * 1000) return true
        }
      }
    }
    return false
  }

  function scheduleLivePoll() {
    clearTimeout(livePollTimer)
    livePollTimer = null
    if (document.visibilityState !== 'visible') return
    if (!hasActiveLiveMatch()) return
    livePollTimer = setTimeout(() => {
      if (document.visibilityState === 'visible' && hasActiveLiveMatch()) {
        tryLiveRefresh(false)
      }
    }, LIVE_POLL_MS)
  }

  function getLeague(code = state.league) {
    return state.snapshot?.leagues.find((l) => l.code === code) || null
  }

  function getZoneClass(leagueCode, rank, total) {
    const rule = ZONE_RULES[leagueCode]
    if (!rule) return ''
    const hit = rule.zones.find((z) => z.test(rank, total))
    return hit ? hit.cls : ''
  }

  function showToast(msg) {
    els.toast.textContent = msg
    els.toast.hidden = false
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { els.toast.hidden = true }, 2400)
  }

  function getStored(key) {
    try { return localStorage.getItem(key) } catch (_) { return null }
  }
  function setStored(key, val) {
    try { localStorage.setItem(key, val) } catch (_) { /* 忽略隐私模式限制 */ }
  }

  const teamKey = (leagueCode, teamId) => `${leagueCode}:${teamId}`
  function getFollowedTeamIds() {
    const ids = new Set()
    if (!state.auth.user) return ids
    for (const k of state.auth.favorites) {
      const tid = String(k).split(':')[1]
      if (tid) ids.add(tid)
    }
    return ids
  }
  const isFav = (leagueCode, teamId) => Boolean(state.auth.user && (state.auth.favorites.has(teamKey(leagueCode, teamId)) || getFollowedTeamIds().has(String(teamId))))

  function findTeamInfo(key) {
    const [lc, tid] = String(key).split(':')
    const l = getLeague(lc)
    const t = l?.teams.find((x) => x.id === tid)
    if (!l || !t) return null
    return { key, leagueCode: lc, leagueName: l.name, team: t }
  }

  function findFixtureById(matchId) {
    if (!state.snapshot) return null
    for (const l of state.snapshot.leagues) {
      const f = l.fixtures.find((x) => x.id === matchId)
      if (f) return f
    }
    return null
  }

  /* ---------- 账号与关注 API ---------- */
  function createFetchSignal(parentSignal, timeoutMs = 10000) {
    if (typeof AbortSignal !== 'undefined' && AbortSignal.any && AbortSignal.timeout) {
      return { signal: AbortSignal.any([parentSignal, AbortSignal.timeout(timeoutMs)]), cleanup: () => {} }
    }
    const ctrl = new AbortController()
    const onAbort = () => ctrl.abort()
    if (parentSignal?.aborted) ctrl.abort()
    else parentSignal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    return {
      signal: ctrl.signal,
      cleanup: () => { clearTimeout(timer); parentSignal?.removeEventListener('abort', onAbort) },
    }
  }

  async function apiFetch(path, options = {}) {
    const { _retried, headers: extraHeaders, signal: userSignal, ...rest } = options
    const signal = userSignal || (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined)
    try {
      let bearer = ''
      try { bearer = sessionStorage.getItem('fmh_session_token') || '' } catch (_) { /* ignore */ }
      const res = await fetch(path, {
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
          ...(extraHeaders || {}),
        },
        ...(signal ? { signal } : {}),
        ...rest,
      })
      let data = null
      try { data = await res.json() } catch (_) { /* 忽略非 JSON 响应 */ }
      return { ok: res.ok, status: res.status, data }
    } catch (err) {
      const isAbort = err?.name === 'AbortError' || err?.name === 'TimeoutError'
      if (!_retried && !isAbort && !userSignal) {
        await new Promise((r) => setTimeout(r, 400))
        return apiFetch(path, { ...options, _retried: true })
      }
      throw err
    }
  }

  async function loadAuthSession() {
    try {
      const { ok, data } = await apiFetch('/api/me')
      if (ok && data?.authenticated && data.user) {
        state.auth.user = { username: data.user.username }
        state.auth.favorites = new Set(data.user.favorites || [])
      } else {
        state.auth.user = null
        state.auth.favorites = new Set()
      }
    } catch (_) {
      state.auth.user = null
      state.auth.favorites = new Set()
    } finally {
      state.auth.loaded = true
    }
  }

  function renderAuthUI() {
    const user = state.auth.user
    els.loginBtn.hidden = Boolean(user)
    els.userMenuWrap.hidden = !user
    if (user) {
      els.userAvatar.textContent = user.username.slice(0, 1).toUpperCase()
      els.userMenuName.textContent = user.username
      els.userFavCount.textContent = `★ ${state.auth.favorites.size}`
    } else {
      els.userMenu.hidden = true
      els.userMenuBtn.setAttribute('aria-expanded', 'false')
    }
    if (els.dockFavDot) {
      const favCount = user ? state.auth.favorites.size : 0
      els.dockFavDot.hidden = favCount === 0
      if (favCount > 0) els.dockFavDot.textContent = favCount > 99 ? '99+' : String(favCount)
    }
    updateDrawerFavBtn()
  }

  function updateDrawerFavBtn() {
    if (!state.drawer.open || !state.drawer.leagueCode || !state.drawer.teamId) return
    const followed = isFav(state.drawer.leagueCode, state.drawer.teamId)
    els.drawerFavBtn.classList.toggle('is-fav', followed)
    els.drawerFavBtn.textContent = followed ? '★ 已关注' : '☆ 关注球队'
  }

  function openAuthModal(mode = 'login', hint = '') {
    state.auth.modalMode = mode
    els.authForm.reset()
    els.authError.hidden = true
    els.authPassword.type = 'password'
    els.authPwToggle.textContent = '显示'
    if (hint) {
      els.authHint.textContent = hint
      els.authHint.hidden = false
    } else {
      els.authHint.hidden = true
    }
    syncAuthModalMode()
    els.authOverlay.hidden = false
    els.authModal.hidden = false
    pushModal(els.authModal, els.authUsername, closeAuthModal)
  }

  function syncAuthModalMode() {
    const isReg = state.auth.modalMode === 'register'
    els.authModalTitle.textContent = isReg ? '注册球迷账号' : '球迷账号登录'
    els.authConfirmWrap.hidden = !isReg
    els.authConfirm.required = isReg
    els.authPassword.autocomplete = isReg ? 'new-password' : 'current-password'
    els.authSubmit.textContent = isReg ? '注册并登录' : '登录'
    els.authTabs.querySelectorAll('.auth-tab').forEach((b) => {
      const active = b.dataset.authMode === state.auth.modalMode
      b.classList.toggle('active', active)
      b.setAttribute('aria-selected', String(active))
    })
  }

  function closeAuthModal() {
    els.authOverlay.hidden = true
    els.authModal.hidden = true
    state.auth.pendingFollowKey = null
    popModal(els.authModal)
  }

  async function handleAuthSubmit(e) {
    e.preventDefault()
    els.authError.hidden = true
    const username = els.authUsername.value.trim()
    const password = els.authPassword.value
    const isReg = state.auth.modalMode === 'register'

    if (username.length < 2 || username.length > 24) {
      els.authError.textContent = '用户名长度需为 2–24 个字符'
      els.authError.hidden = false
      return
    }
    if (password.length < 6 || password.length > 64) {
      els.authError.textContent = '密码长度需为 6–64 个字符'
      els.authError.hidden = false
      return
    }
    if (isReg && password !== els.authConfirm.value) {
      els.authError.textContent = '两次输入的密码不一致'
      els.authError.hidden = false
      return
    }

    els.authSubmit.disabled = true
    els.authSubmit.textContent = isReg ? '注册中…' : '登录中…'
    try {
      const endpoint = isReg ? '/api/register' : '/api/login'
      const { ok, status, data } = await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      })
      if (!ok || !data?.user) {
        els.authError.textContent = data?.error || `请求失败（HTTP ${status}），请稍后重试`
        els.authError.hidden = false
        return
      }

      state.auth.user = { username: data.user.username }
      state.auth.favorites = new Set(data.user.favorites || [])
      const pendingKey = state.auth.pendingFollowKey
      state.auth.pendingFollowKey = null
      els.authOverlay.hidden = true
      els.authModal.hidden = true

      if (pendingKey && !state.auth.favorites.has(pendingKey)) {
        const res = await apiFetch('/api/favorites/toggle', {
          method: 'POST',
          body: JSON.stringify({ teamKey: pendingKey }),
        })
        if (res.ok && Array.isArray(res.data?.favorites)) {
          state.auth.favorites = new Set(res.data.favorites)
          const info = findTeamInfo(pendingKey)
          showToast(info ? `已登录并关注 ${info.team.name}` : '已登录并关注球队')
        }
      } else if (isReg && state.auth.favorites.size === 0) {
        showToast(`欢迎 ${data.user.username}！挑几支喜欢的球队吧`)
        openFavPicker()
      } else {
        showToast(`欢迎回来，${data.user.username}`)
      }

      rebuildDateIndexes()
      renderAuthUI()
      renderTabs()
      renderAll()
    } catch (err) {
      console.error('[auth]', err)
      let msg = `网络异常（${err?.message || '连接中断'}），请确认访问 sport.1007.us.ci 后重试`
      if (location.protocol === 'file:') {
        msg = '当前为本地文件打开，请访问 https://sport.1007.us.ci 登录'
      } else if (!navigator.onLine) {
        msg = '当前处于离线状态（正在查看缓存页面），联网后再试'
      } else if (location.hostname.endsWith('.workers.dev')) {
        msg = 'workers.dev 在当前网络下连接失败，请改用 https://sport.1007.us.ci 登录'
      } else if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        msg = '登录请求超时，请检查网络或代理后重试'
      }
      els.authError.textContent = msg
      els.authError.hidden = false
    } finally {
      els.authSubmit.disabled = false
      syncAuthModalMode()
    }
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/logout', { method: 'POST' })
    } catch (_) { /* 忽略 */ }
    try { sessionStorage.removeItem('fmh_session_token') } catch (_) { /* 忽略 */ }
    state.auth.user = null
    state.auth.favorites = new Set()
    rebuildDateIndexes()
    renderAuthUI()
    renderTabs()
    renderAll()
    showToast('已退出登录')
  }

  async function toggleFollow(leagueCode, teamId) {
    const key = teamKey(leagueCode, teamId)
    if (!state.auth.user) {
      state.auth.pendingFollowKey = key
      const info = findTeamInfo(key)
      openAuthModal('login', info ? `登录后即可关注「${info.team.name}」，在专属频道追踪赛程` : '登录后即可关注球队')
      return
    }

    const wasFav = state.auth.favorites.has(key)
    if (!wasFav && state.auth.favorites.size >= MAX_FAVORITES) {
      showToast(`最多只能关注 ${MAX_FAVORITES} 支球队`)
      return
    }

    // 乐观更新
    if (wasFav) state.auth.favorites.delete(key)
    else state.auth.favorites.add(key)
    rebuildDateIndexes()
    renderAuthUI()
    renderTabs()
    renderAll()

    try {
      const { ok, data } = await apiFetch('/api/favorites/toggle', {
        method: 'POST',
        body: JSON.stringify({ teamKey: key }),
      })
      if (!ok || !Array.isArray(data?.favorites)) throw new Error(data?.error || '请求失败')
      state.auth.favorites = new Set(data.favorites)
      const info = findTeamInfo(key)
      showToast(data.favorited ? `已关注 ${info?.team.name || '球队'}` : `已取消关注 ${info?.team.name || '球队'}`)
    } catch (err) {
      // 回滚
      if (wasFav) state.auth.favorites.add(key)
      else state.auth.favorites.delete(key)
      showToast(err?.message || '同步关注失败，请重试')
    } finally {
      rebuildDateIndexes()
      renderAuthUI()
      renderTabs()
      renderAll()
    }
  }

  /* ---------- 选队弹窗 ---------- */
  function openFavPicker() {
    if (!state.auth.user) {
      openAuthModal('login', '登录后即可挑选并保存喜欢的球队')
      return
    }
    state.auth.pickerDraft = new Set(state.auth.favorites)
    state.auth.pickerQuery = ''
    if (!LEAGUE_CODES.includes(state.auth.pickerLeague)) state.auth.pickerLeague = 'eng.1'
    els.favPickerSearch.value = ''
    els.favPickerOverlay.hidden = false
    els.favPickerModal.hidden = false
    renderFavPicker()
    pushModal(els.favPickerModal, els.favPickerSearch, closeFavPicker)
  }

  function closeFavPicker() {
    els.favPickerOverlay.hidden = true
    els.favPickerModal.hidden = true
    popModal(els.favPickerModal)
  }

  /* ---------- Telegram 推送弹窗 ---------- */
  async function openTgModal() {
    if (!state.auth.user) {
      openAuthModal('login', '登录后即可绑定 Telegram 观赛提醒')
      return
    }
    els.tgOverlay.hidden = false
    els.tgModal.hidden = false
    pushModal(els.tgModal, els.tgModal.querySelector('.modal-close'), closeTgModal)
    els.tgStatus.textContent = '检测绑定状态…'
    els.tgBoundBox.hidden = true
    els.tgBindBox.hidden = false
    els.tgLink.textContent = '点击下方按钮生成'
    try {
      const { ok, data } = await apiFetch('/api/tg/status')
      if (!ok || !data) throw new Error('status failed')
      if (data.botUsername) {
        state.tgBotUsername = data.botUsername
      }
      if (data.bound) {
        els.tgStatus.textContent = ''
        els.tgBindBox.hidden = true
        els.tgBoundBox.hidden = false
      } else {
        els.tgStatus.textContent = '尚未绑定'
      }
    } catch (err) {
      els.tgStatus.textContent = '状态获取失败，可先生成绑定链接重试'
    }
  }

  function closeTgModal() {
    els.tgOverlay.hidden = true
    els.tgModal.hidden = true
    popModal(els.tgModal)
  }

  async function genTgBindLink() {
    els.tgGenLink.disabled = true
    els.tgGenLink.textContent = '生成中…'
    try {
      const { ok, data } = await apiFetch('/api/tg/bind-link', {
        method: 'POST',
        body: '{}',
      })
      if (!ok || !data?.token) throw new Error(data?.error || '生成失败')
      const username = state.tgBotUsername || data.botUsername || ''
      const link = username
        ? `https://t.me/${username}?start=${data.token}`
        : `https://t.me/${data.token}` // 兜底：无用户名时直接以 start 参数打开
      els.tgLink.textContent = link
      els.tgLink.dataset.link = link
      try {
        await navigator.clipboard.writeText(link)
        els.tgGenLink.textContent = '已生成并复制 ✓'
        showToast('绑定链接已复制，去 Telegram 打开即可')
      } catch {
        els.tgGenLink.textContent = '已生成（请手动复制上方链接）'
      }
      setTimeout(() => { els.tgGenLink.disabled = false; els.tgGenLink.textContent = '重新生成' }, 4000)
    } catch (err) {
      els.tgGenLink.disabled = false
      els.tgGenLink.textContent = '生成失败，重试'
      showToast(err.message || '生成绑定链接失败')
    }
  }

  function renderFavPicker() {
    els.favPickerLeagues.innerHTML = LEAGUE_CODES.map((code) => {
      const m = LEAGUE_META[code]
      const active = state.auth.pickerLeague === code
      return `<button type="button" class="picker-league-btn ${active ? 'active' : ''}" data-picker-league="${code}" style="--pl-color:${m.color}">${esc(m.name)}</button>`
    }).join('')

    const q = state.auth.pickerQuery.trim().toLowerCase()
    const leagues = q ? state.snapshot.leagues : [getLeague(state.auth.pickerLeague)].filter(Boolean)
    const cards = []
    for (const l of leagues) {
      for (const t of l.teams) {
        if (q && !`${t.name} ${t.en || ''} ${t.abbr || ''}`.toLowerCase().includes(q)) continue
        const key = teamKey(l.code, t.id)
        const selected = state.auth.pickerDraft.has(key)
        const st = idx.standings.get(key)
        cards.push(`<button type="button" class="picker-card ${selected ? 'selected' : ''}" data-pick-key="${esc(key)}">
          ${t.logo ? `<img src="${esc(t.logo)}" alt="" loading="lazy">` : ''}
          <div class="picker-card-info">
            <div class="picker-card-name">${esc(t.name)}</div>
            <div class="picker-card-sub">${q ? `${esc(l.name)} · ` : ''}${st ? `第 ${st.rank} 名` : esc(t.abbr || '')}</div>
          </div>
          <span class="picker-card-check">${selected ? '★' : '☆'}</span>
        </button>`)
      }
    }
    els.favPickerGrid.innerHTML = cards.length
      ? cards.join('')
      : '<div class="search-empty" style="grid-column:1/-1">没有匹配的球队</div>'

    const selectedList = [...state.auth.pickerDraft].map(findTeamInfo).filter(Boolean)
    els.favPickerSelected.innerHTML =
      `<span>已选 <strong>${selectedList.length}</strong>/${MAX_FAVORITES}：</span>` +
      (selectedList.length
        ? selectedList.map((it) => `<span class="picker-chip">${esc(it.team.name)}<button type="button" data-unpick-key="${esc(it.key)}" aria-label="移除 ${esc(it.team.name)}">×</button></span>`).join('')
        : '<span style="color:var(--ink-3)">点击上方球队卡片添加</span>')
  }

  async function saveFavPicker() {
    els.favPickerSave.disabled = true
    els.favPickerSave.textContent = '保存中…'
    try {
      const favorites = [...state.auth.pickerDraft]
      const { ok, data } = await apiFetch('/api/favorites', {
        method: 'PUT',
        body: JSON.stringify({ favorites }),
      })
      if (!ok || !Array.isArray(data?.favorites)) throw new Error(data?.error || '保存失败')
      state.auth.favorites = new Set(data.favorites)
      closeFavPicker()
      rebuildDateIndexes()
      renderAuthUI()
      renderTabs()
      renderAll()
      showToast(`已保存关注 ${state.auth.favorites.size} 支球队`)
    } catch (err) {
      showToast(err?.message || '保存失败，请稍后重试')
    } finally {
      els.favPickerSave.disabled = false
      els.favPickerSave.textContent = '保存关注'
    }
  }

  /* ---------- 初始化参数与主题 ---------- */
  function initPrefsAndParams() {
    const savedTz = getStored(STORAGE_TZ)
    if (savedTz && [...els.tzSelect.options].some((o) => o.value === savedTz)) {
      state.tz = savedTz
      els.tzSelect.value = savedTz
    }
    const savedRegion = getStored(STORAGE_REGION)
    if (savedRegion === 'cn' || savedRegion === 'tw' || savedRegion === 'euus') {
      state.watchRegion = savedRegion
    }
    state.date = todayInTz(state.tz)

    const p = new URLSearchParams(location.search)
    if (SUBPAGES.includes(p.get('tab'))) state.page = p.get('tab')
    state.nba.date = state.date
    const lc = p.get('league')
    if (lc && (lc === 'all' || lc === 'fav' || LEAGUE_CODES.includes(lc))) state.league = lc
    const dt = p.get('date')
    if (dt && /^\d{4}-\d{2}-\d{2}$/.test(dt)) {
      state.date = dt
      state.view = 'day'
    }
    const vw = p.get('view')
    if (vw === 'recent' || vw === 'day') state.view = vw

    // 深链：来自 Telegram 推送的「看直播/详情」→ /?m=<matchId>
    // 记录目标比赛，等快照加载完再定位（此时还没有数据，不能直接查）
    const mid = p.get('m')
    if (mid && /^\d{3,20}$/.test(mid)) state.pendingMatchId = mid
  }

  /* 深链定位：按 matchId 找到联赛/日期，展开该场赛况并滚动高亮。
     推送的链接在赛后才点也不该白屏，所以跨批次全快照搜索。 */
  function focusMatchById(matchId) {
    const id = String(matchId)
    let hit = null
    for (const l of state.snapshot?.leagues || []) {
      for (const f of l.fixtures || []) {
        if (String(f.id) === id) { hit = { league: l.code, fixture: f }; break }
      }
      if (hit) break
    }
    if (!hit) return false

    state.league = hit.league
    state.view = 'day'
    state.date = dateInTz(hit.fixture.ko, state.tz)
    state.expandedMatches.add(hit.fixture.id)

    renderTabs()
    renderAll()
    syncUrl()

    // 等 DOM 落定再滚动，否则新渲染的卡片还没进文档流
    requestAnimationFrame(() => {
      const card = els.fixtures?.querySelector(`.match[data-match-id="${CSS.escape(String(hit.fixture.id))}"]`)
      if (!card) return
      try { card.scrollIntoView({ block: 'center', behavior: 'smooth' }) } catch (_) { card.scrollIntoView() }
      card.classList.add('match-flash')
      setTimeout(() => card.classList.remove('match-flash'), 2600)
    })
    return true
  }

  function syncUrl() {
    const p = new URLSearchParams()
    if (SUBPAGES.includes(state.page)) {
      p.set('tab', state.page)
    } else {
      if (state.league !== 'all') p.set('league', state.league)
      if (state.view === 'day') {
        p.set('view', 'day')
        p.set('date', state.date)
      }
    }
    const qs = p.toString()
    const target = qs ? `${location.pathname}?${qs}` : location.pathname
    history.replaceState(null, '', target)
  }

  function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next === 'dark' ? '#0d111a' : '#eef2f7')
    setStored(STORAGE_THEME, next)
    showToast(next === 'dark' ? '已切换至夜间模式' : '已切换至日间模式')
  }

  /* ---------- 派生索引构建 ---------- */
  function rebuildDateIndexes() {
    if (!state.snapshot) return
    idx.matchdays.clear()
    const allCounts = new Map()
    for (const l of state.snapshot.leagues) {
      const counts = new Map()
      for (const f of l.fixtures) {
        const d = dateInTz(f.ko, state.tz)
        counts.set(d, (counts.get(d) || 0) + 1)
        allCounts.set(d, (allCounts.get(d) || 0) + 1)
      }
      idx.matchdays.set(
        l.code,
        [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, count]) => ({ date, count })),
      )
    }
    idx.matchdays.set(
      'all',
      [...allCounts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, count]) => ({ date, count })),
    )
    const favCounts = new Map()
    const followedIds = getFollowedTeamIds()
    if (followedIds.size) {
      for (const l of state.snapshot.leagues) {
        for (const f of l.fixtures) {
          if (followedIds.has(String(f.home.id)) || followedIds.has(String(f.away.id))) {
            const d = dateInTz(f.ko, state.tz)
            favCounts.set(d, (favCounts.get(d) || 0) + 1)
          }
        }
      }
    }
    idx.matchdays.set(
      'fav',
      [...favCounts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, count]) => ({ date, count })),
    )
  }

  function rebuildDataIndexes() {
    if (!state.snapshot) return
    idx.standings.clear()
    idx.forms.clear()

    for (const l of state.snapshot.leagues) {
      for (const r of l.standings) {
        idx.standings.set(`${l.code}:${r.team.id}`, r)
      }
      // 从已完赛场次计算每队近5场战绩（按开球时间升序取最后5场）
      const perTeam = new Map()
      for (const f of l.fixtures) {
        if (f.status !== 'post' || f.home.score == null || f.away.score == null) continue
        const pushRec = (teamId, gf, ga, oppName, ko) => {
          const res = gf > ga ? 'W' : gf < ga ? 'L' : 'D'
          const arr = perTeam.get(teamId) || []
          arr.push({ res, score: `${gf}:${ga}`, opp: oppName, ko })
          perTeam.set(teamId, arr)
        }
        pushRec(f.home.id, f.home.score, f.away.score, f.away.name, f.ko)
        pushRec(f.away.id, f.away.score, f.home.score, f.home.name, f.ko)
      }
      for (const [teamId, arr] of perTeam.entries()) {
        arr.sort((a, b) => String(a.ko || '').localeCompare(String(b.ko || '')))
        idx.forms.set(`${l.code}:${teamId}`, arr.slice(-5))
      }
    }
    rebuildDateIndexes()
  }

  function buildSearchIndex() {
    if (!state.snapshot) return
    const items = []
    const seenTeams = new Set()
    const seenPlayers = new Set()
    for (const l of state.snapshot.leagues) {
      for (const t of l.teams) {
        if (seenTeams.has(t.id)) continue
        seenTeams.add(t.id)
        const st = idx.standings.get(`${l.code}:${t.id}`)
        items.push({
          kind: 'team',
          leagueCode: l.code,
          leagueName: l.name,
          teamId: t.id,
          name: t.name,
          en: t.en || '',
          abbr: t.abbr || '',
          logo: t.logo || '',
          rank: st?.rank || null,
          keyText: `${t.name} ${t.en || ''} ${t.abbr || ''}`.toLowerCase(),
        })
        for (const p of (t.roster || [])) {
          if (seenPlayers.has(p.id)) continue
          seenPlayers.add(p.id)
          const zh = zhName(p)
          items.push({
            kind: 'player',
            leagueCode: l.code,
            leagueName: l.name,
            teamId: t.id,
            teamName: t.name,
            playerId: p.id,
            zh: zh || '',
            name: p.name,
            fullName: p.fullName || p.name,
            pos: p.pos || '',
            jersey: p.jersey || '',
            keyText: `${zh || ''} ${p.name} ${p.fullName || ''} ${t.name}`.toLowerCase(),
          })
        }
      }
    }
    idx.searchItems = items
  }

  /* ---------- 赛程查询与渲染 ---------- */
  function getActiveFixtures() {
    if (!state.snapshot) return []
    if (state.league === 'fav') {
      const followedIds = getFollowedTeamIds()
      if (!followedIds.size) return []
      return state.snapshot.leagues
        .flatMap((l) => l.fixtures)
        .filter((f) => followedIds.has(String(f.home.id)) || followedIds.has(String(f.away.id)))
        .sort((a, b) => a.ko.localeCompare(b.ko))
    }
    const leagues = state.league === 'all' ? state.snapshot.leagues : [getLeague()].filter(Boolean)
    return leagues.flatMap((l) => l.fixtures).sort((a, b) => a.ko.localeCompare(b.ko))
  }

  function getRecentWindowFixtures(all) {
    const today = todayInTz(state.tz)
    const minPreDate = shiftDate(today, -1)
    const maxPreDate = shiftDate(today, 10)
    const minPostDate = shiftDate(today, -4)

    const live = []
    const upcoming = []
    const recentDone = []

    for (const f of all) {
      const d = dateInTz(f.ko, state.tz)
      if (f.status === 'in') {
        live.push(f)
      } else if (f.status === 'pre') {
        if (d >= minPreDate && d <= maxPreDate) upcoming.push(f)
      } else if (f.status === 'post') {
        if (d >= minPostDate && d <= today) recentDone.push(f)
      }
    }

    // 若未来10天无比赛（如国际比赛日/休赛期），顺延取最近一批未开赛场次
    let pickedUp = upcoming
    if (!pickedUp.length) {
      pickedUp = all.filter((f) => f.status === 'pre' && dateInTz(f.ko, state.tz) >= today).slice(0, 15)
    }
    // 若近4天无已完赛（如刚开赛前），回溯取最近10场已完赛
    let pickedPost = recentDone
    if (!pickedPost.length) {
      pickedPost = all.filter((f) => f.status === 'post').slice(-10)
    }

    if (state.statusFilter === 'in') return live
    if (state.statusFilter === 'pre') return pickedUp.slice(0, 28)
    if (state.statusFilter === 'post') return pickedPost.slice(-20).reverse()

    // 'ALL'：合并去重并按日期排序（优先展示近期赛程，最多约 32 场防止过长）
    const merged = [...live, ...pickedUp.slice(0, 20), ...pickedPost.slice(-12)]
    const seen = new Set()
    const unique = merged.filter((f) => (seen.has(f.id) ? false : (seen.add(f.id), true)))
    unique.sort((a, b) => {
      if (a.status === 'in' && b.status !== 'in') return -1
      if (b.status === 'in' && a.status !== 'in') return 1
      return a.ko.localeCompare(b.ko)
    })
    return unique
  }

  function renderTabs() {
    document.body.dataset.league = state.league
    const today = todayInTz(state.tz)
    const weekEnd = shiftDate(today, 7)

    const countUpcoming = (l) => l.fixtures.filter((f) => {
      if (f.status === 'in') return true
      if (f.status !== 'pre') return false
      const d = dateInTz(f.ko, state.tz)
      return d >= today && d <= weekEnd
    }).length

    const countLive = (l) => l.fixtures.filter((f) => f.status === 'in').length

    const totalWeek = state.snapshot.leagues.reduce((s, l) => s + countUpcoming(l), 0)
    const totalLive = state.snapshot.leagues.reduce((s, l) => s + countLive(l), 0)
    const followedIds = getFollowedTeamIds()
    const favWeek = followedIds.size
      ? state.snapshot.leagues.reduce((s, l) => s + l.fixtures.filter((f) => {
          if (f.status !== 'in' && f.status !== 'pre') return false
          if (f.status === 'pre') {
            const d = dateInTz(f.ko, state.tz)
            if (d < today || d > weekEnd) return false
          }
          return followedIds.has(String(f.home.id)) || followedIds.has(String(f.away.id))
        }).length, 0)
      : 0

    if (els.srcLiveCount) {
      els.srcLiveCount.textContent = totalLive > 0 ? `LIVE ${totalLive}` : `${state.snapshot.leagues.length} 项赛事`
      els.srcLiveCount.classList.toggle('is-live', totalLive > 0)
    }

    const tabsData = [
      { ...LEAGUE_META.all, idx: '', count: totalWeek, live: totalLive },
      { ...LEAGUE_META.fav, idx: '', count: state.auth.user ? favWeek : '登录', isFavTab: true, live: 0 },
      ...state.snapshot.leagues.map((l, i) => ({
        ...LEAGUE_META[l.code],
        idx: String(i + 1).padStart(2, '0'),
        count: countUpcoming(l),
        live: countLive(l),
      })),
    ]

    els.tabs.innerHTML = tabsData.map((t) => `
      <button type="button" class="league-tab ${t.code === state.league ? 'active' : ''}" data-code="${t.code}" style="--tab-color:${t.color}">
        <span class="tab-main-left">
          ${t.idx ? `<span class="tab-idx">${t.idx}</span>` : `<span class="tab-dot"></span>`}
          <span class="tab-text">
            <span>${t.isFavTab ? '★ ' : ''}${esc(t.name)}</span>
          </span>
        </span>
        <span class="tab-right-meta">
          ${t.live > 0 ? `<span class="tab-live-dot" title="进行中 ${t.live} 场"><span class="status-dot"></span>${t.live}</span>` : ''}
          <span class="tab-count" title="${t.isFavTab ? '关注球队近7天待赛场次' : '近7天待赛场次'}">${esc(t.count)}</span>
        </span>
      </button>
    `).join('')
  }

  function renderViewAndFilterControls(sourceFixtures) {
    els.viewMode.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === state.view)
    })
    els.dateControls.hidden = false

    let liveCount = 0
    let preCount = 0
    let postCount = 0
    for (const f of sourceFixtures) {
      if (f.status === 'in') liveCount++
      else if (f.status === 'pre') preCount++
      else if (f.status === 'post') postCount++
    }
    if (state.statusFilter === 'in' && liveCount === 0) state.statusFilter = 'ALL'

    const pills = [
      { key: 'ALL', label: '全部', count: sourceFixtures.length },
      { key: 'in', label: '直播', count: liveCount, cls: 'live-pill' },
      { key: 'pre', label: '未赛', count: preCount },
      { key: 'post', label: '完场', count: postCount },
    ]
    els.statusFilter.innerHTML = pills.map((p) => `
      <button type="button" class="filter-pill ${p.cls || ''} ${state.statusFilter === p.key ? 'active' : ''}" data-status="${p.key}">
        <span>${esc(p.label)}</span><span class="pill-cnt">${p.count}</span>
      </button>
    `).join('')

    if (els.kpiLive) els.kpiLive.textContent = String(liveCount).padStart(2, '0')
    if (els.kpiLeagues) {
      const nLeagues = (state.league === 'all' || state.league === 'fav') ? state.snapshot.leagues.length : 1
      els.kpiLeagues.textContent = String(nLeagues).padStart(2, '0')
    }
    if (els.selLiveBadge) {
      els.selLiveBadge.hidden = liveCount === 0
      if (liveCount > 0) els.selLiveBadge.innerHTML = `<span class="status-dot"></span>LIVE ${liveCount}`
    }
  }

  /* ---------- Hero 横幅（看台风格：焦点赛事轮播） ---------- */
  const HERO_MAX_SLIDES = 5
  const HERO_AUTO_MS = 6500
  const HERO_MARQUEE_LEAGUES = new Set(['uefa.champions', 'eng.1', 'esp.1'])

  function heroLogoHtml(src, name) {
    const fallback = esc((name || '').slice(0, 1) || '⚽')
    return src
      ? `<img class="hero-crest" src="${esc(src)}" alt="" loading="eager" data-fallback="${fallback}">`
      : `<span class="hero-crest hero-crest-fallback">${fallback}</span>`
  }

  function pickHeroMatches() {
    let pool = getActiveFixtures()
    if (!pool.length) {
      pool = []
      for (const l of state.snapshot?.leagues || []) {
        for (const f of l.fixtures || []) pool.push(f)
      }
    }
    if (!pool.length) return []

    const nowMs = Date.now()
    const seen = new Set()
    const unique = []
    for (const f of pool) {
      if (!f || seen.has(f.id)) continue
      seen.add(f.id)
      unique.push(f)
    }

    const boost = (f) => {
      let s = 0
      if (isFav(f.league, f.home?.id) || isFav(f.league, f.away?.id)) s += 100
      if (HERO_MARQUEE_LEAGUES.has(f.league)) s += 20
      else if (f.league === 'ita.1' || f.league === 'ger.1' || f.league === 'fra.1') s += 10
      else if (f.league === 'uefa.europa') s += 14
      if (!f.timeTbd) s += 3
      return s
    }

    const live = []
    const soon = []
    const later = []
    const done = []
    for (const f of unique) {
      const koMs = f.ko ? new Date(f.ko).getTime() : 0
      if (f.status === 'in') live.push(f)
      else if (f.status === 'pre') {
        if (koMs && koMs - nowMs <= 72 * 3600 * 1000 && koMs >= nowMs - 6 * 3600 * 1000) soon.push(f)
        else later.push(f)
      } else if (f.status === 'post') {
        done.push(f)
      }
    }

    live.sort((a, b) => boost(b) - boost(a))
    soon.sort((a, b) => {
      const diff = boost(b) - boost(a)
      if (diff !== 0) return diff
      return (new Date(a.ko).getTime() || 0) - (new Date(b.ko).getTime() || 0)
    })
    done.sort((a, b) => {
      const tDiff = (new Date(b.ko).getTime() || 0) - (new Date(a.ko).getTime() || 0)
      if (Math.abs(tDiff) > 24 * 3600 * 1000) return tDiff
      const goalScore = (x) => ((x.home?.score || 0) + (x.away?.score || 0))
      return (boost(b) + goalScore(b)) - (boost(a) + goalScore(a))
    })
    later.sort((a, b) => {
      const tA = new Date(a.ko).getTime() || Number.MAX_SAFE_INTEGER
      const tB = new Date(b.ko).getTime() || Number.MAX_SAFE_INTEGER
      return tA - tB
    })

    return [...live, ...soon, ...done, ...later].slice(0, HERO_MAX_SLIDES)
  }

  function renderHeroSlide() {
    if (!els.heroStage) return
    const slides = state.hero.slides
    if (!slides.length) {
      if (els.heroCard) els.heroCard.dataset.heroLeague = 'all'
      els.heroStage.innerHTML = `<div class="hero-fallback">
        <h1 id="heroTitle">球赛一站通</h1>
        <p class="hero-fallback-sub">五大联赛 &amp; 欧冠欧联 · 实时比分与正版观赛导航</p>
      </div>`
      if (els.heroNavBtns) els.heroNavBtns.hidden = true
      if (els.heroDots) els.heroDots.hidden = true
      return
    }

    if (state.hero.index >= slides.length || state.hero.index < 0) state.hero.index = 0
    const f = slides[state.hero.index]
    if (els.heroCard) els.heroCard.dataset.heroLeague = f.league || 'all'
    const meta = LEAGUE_META[f.league] || LEAGUE_META.all
    const isLive = f.status === 'in'
    const isDone = f.status === 'post'
    const showScore = (isLive || isDone) && f.home?.score != null && f.away?.score != null
    const homeFav = isFav(f.league, f.home?.id)
    const awayFav = isFav(f.league, f.away?.id)

    let centerMain = ''
    let pillHtml = ''
    if (showScore) {
      centerMain = `<div class="hero-score">${f.home.score}<span class="hero-score-dash">-</span>${f.away.score}</div>`
    } else {
      centerMain = `<div class="hero-score hero-score--time">${f.timeTbd ? 'VS' : esc(fmtTime(f.ko, state.tz))}</div>`
    }

    if (isLive) {
      pillHtml = `<span class="hero-pill is-live"><span class="hero-pill-dot"></span>${esc(f.clock || 'LIVE')}</span>`
    } else if (isDone) {
      pillHtml = '<span class="hero-pill is-done">完场</span>'
    } else if (f.timeTbd) {
      pillHtml = '<span class="hero-pill is-pre">时间待定</span>'
    } else {
      const md = dateInTz(f.ko, state.tz).slice(5).replace('-', '/')
      pillHtml = `<span class="hero-pill is-pre">${esc(md)} 开赛</span>`
    }

    els.heroStage.innerHTML = `<div class="hero-matchup${state.silentRender ? '' : ' is-fade'}" data-hero-match="${esc(f.id)}">
      <div class="hero-league">${esc(meta.name)}</div>
      <div class="hero-grid">
        <div class="hero-team home">
          ${heroLogoHtml(f.home?.logo, f.home?.name)}
          <button type="button" class="hero-team-name" data-team="${esc(f.home?.id)}" data-league="${esc(f.league)}" title="${esc(f.home?.en || '')}">${homeFav ? '<span class="hero-fav-star">★</span>' : ''}${esc(f.home?.name)}</button>
        </div>
        <div class="hero-center">
          ${centerMain}
          ${pillHtml}
        </div>
        <div class="hero-team away">
          ${heroLogoHtml(f.away?.logo, f.away?.name)}
          <button type="button" class="hero-team-name" data-team="${esc(f.away?.id)}" data-league="${esc(f.league)}" title="${esc(f.away?.en || '')}">${awayFav ? '<span class="hero-fav-star">★</span>' : ''}${esc(f.away?.name)}</button>
        </div>
      </div>
    </div>`

    const multi = slides.length > 1
    if (els.heroNavBtns) els.heroNavBtns.hidden = !multi
    if (els.heroDots) {
      els.heroDots.hidden = !multi
      if (multi) {
        els.heroDots.innerHTML = slides.map((s, i) =>
          `<button type="button" class="hero-dot${i === state.hero.index ? ' active' : ''}" role="tab" aria-selected="${i === state.hero.index}" aria-label="第 ${i + 1} 场：${esc(s.home?.name || '')} vs ${esc(s.away?.name || '')}" data-hero-idx="${i}"></button>`
        ).join('')
      }
    }
  }

  function stopHeroAutoplay() {
    if (state.hero.timer) {
      clearInterval(state.hero.timer)
      state.hero.timer = null
    }
  }

  function startHeroAutoplay() {
    stopHeroAutoplay()
    if (state.hero.slides.length <= 1 || state.hero.paused || document.hidden) return
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    state.hero.timer = setInterval(() => {
      if (!state.hero.paused && !document.hidden && state.hero.slides.length > 1) {
        state.hero.index = (state.hero.index + 1) % state.hero.slides.length
        renderHeroSlide()
      }
    }, HERO_AUTO_MS)
  }

  function stepHero(delta) {
    const n = state.hero.slides.length
    if (n <= 1) return
    state.hero.index = (state.hero.index + delta + n) % n
    renderHeroSlide()
    startHeroAutoplay()
  }

  function renderHero() {
    const meta = LEAGUE_META[state.league] || LEAGUE_META.all
    if (els.heroEyebrow) {
      els.heroEyebrow.textContent = state.league === 'all' ? '焦点赛事' : `${meta.name} · 焦点`
    }
    const all = getActiveFixtures()
    let live = 0
    let today = 0
    const todayStr = todayInTz(state.tz)
    for (const f of all) {
      if (f.status === 'in') live++
      if (dateInTz(f.ko, state.tz) === todayStr) today++
    }
    if (els.heroLive) els.heroLive.textContent = String(live)
    const liveWrap = els.heroLive && els.heroLive.parentElement
    if (liveWrap) {
      liveWrap.classList.toggle('hero-stat-num--idle', live === 0)
      const dot = liveWrap.querySelector('.hero-pulse-dot')
      if (dot) dot.hidden = live === 0
    }
    if (els.heroToday) els.heroToday.textContent = String(today)
    if (els.heroLeagues) {
      const n = (state.league === 'all' || state.league === 'fav')
        ? state.snapshot.leagues.length
        : 1
      els.heroLeagues.textContent = String(n)
    }

    const prevId = state.hero.slides[state.hero.index]?.id
    state.hero.slides = pickHeroMatches()
    const keepIdx = prevId ? state.hero.slides.findIndex((x) => x.id === prevId) : -1
    state.hero.index = keepIdx >= 0 ? keepIdx : 0
    renderHeroSlide()
    startHeroAutoplay()
  }

  function renderMatchdayStrip() {
    const days = idx.matchdays.get(state.league) || []
    const countMap = new Map(days.map((d) => [d.date, d.count]))
    const prevDay = [...days].reverse().find((d) => d.date < state.date)
    const nextDay = days.find((d) => d.date > state.date)
    els.prev.disabled = !prevDay
    els.next.disabled = !nextDay
    els.prev.dataset.target = prevDay ? prevDay.date : ''
    els.next.dataset.target = nextDay ? nextDay.date : ''
    els.prev.title = prevDay ? `上一比赛日：${prevDay.date}（${prevDay.count} 场）` : '没有更早的比赛日'
    els.next.title = nextDay ? `下一比赛日：${nextDay.date}（${nextDay.count} 场）` : '没有更晚的比赛日'

    const today = todayInTz(state.tz)
    const anchor = state.view === 'day' ? state.date : today
    const stripDates = []
    for (let offset = -3; offset <= 6; offset++) {
      stripDates.push(shiftDate(anchor, offset))
    }

    const activeDate = state.view === 'day' ? state.date : today
    els.matchdayStrip.innerHTML = stripDates.map((iso) => {
      const [, m, d] = iso.split('-')
      const dt = new Date(`${iso}T12:00:00Z`)
      let topLbl = WEEKDAYS[dt.getUTCDay()]
      if (iso === today) topLbl = '今天'
      else if (iso === shiftDate(today, -1)) topLbl = '昨天'
      else if (iso === shiftDate(today, 1)) topLbl = '明天'
      const cnt = countMap.get(iso) || 0
      const isActive = iso === activeDate
      return `<button type="button" class="md-chip ${isActive ? 'active' : ''} ${cnt > 0 ? 'has-match' : 'no-match'}" data-md="${iso}" title="${iso}${cnt ? ` · ${cnt} 场` : ' · 暂无比赛'}">
        <span class="md-top">${topLbl}</span>
        <span class="md-day">${Number(d)}</span>
        <span class="md-mon">${Number(m)}月${cnt > 0 ? `<em class="md-cnt">${cnt}</em>` : ''}</span>
      </button>`
    }).join('')
  }

  function renderFormDots(records) {
    if (!records || !records.length) return '<span class="tv-extra">暂无记录</span>'
    const mapText = { W: '胜', D: '平', L: '负' }
    return `<span class="form-dots">${records.map((r) =>
      `<span class="form-dot ${r.res}" title="对 ${esc(r.opp)} (${esc(r.score)})">${mapText[r.res]}</span>`
    ).join('')}</span>`
  }

  const SUMMARY_DETAIL_TAG = {
    goal: '进球',
    pen: '点球',
    og: '乌龙',
    red: '红牌',
    yellow: '黄牌',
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

  function parseEspnSummary(raw) {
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
        events.push({ ...d, tag: SUMMARY_DETAIL_TAG[d.kind] || '', assist: '' })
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

    return { ok: true, source: 'espn', completed, homeTeamId, awayTeamId, events, stats }
  }

  function patchMatchCardDom(f) {
    const card = els.fixtures?.querySelector(`.match[data-match-id="${CSS.escape(String(f.id))}"]`)
    if (!card) return
    const oldScorers = card.querySelector('.match-scorers')
    const scorersHtml = renderMatchScorers(f)
    if (oldScorers) {
      if (scorersHtml) oldScorers.outerHTML = scorersHtml
      else oldScorers.remove()
    } else if (scorersHtml) {
      const mainEl = card.querySelector('.match-main')
      if (mainEl) mainEl.insertAdjacentHTML('afterend', scorersHtml)
    }
    if (state.expandedMatches.has(f.id)) {
      const oldExtra = card.querySelector('.match-extra')
      const newExtraHtml = renderMatchExtra(f)
      if (oldExtra) oldExtra.outerHTML = newExtraHtml
      else card.insertAdjacentHTML('beforeend', newExtraHtml)
    }
  }

  async function loadMatchSummary(f) {
    if (!f || !/^\d{4,12}$/.test(String(f.id))) return null
    const cached = matchSummaryCache.get(f.id)
    if (cached && (f.status === 'post' || cached.completed)) return cached
    if (matchSummaryPending.has(f.id)) return null

    matchSummaryPending.add(f.id)
    try {
      const zhTask = ensurePlayerZh()
      let summary = null
      try {
        const res = await fetch(
          `/api/live/summary?league=${encodeURIComponent(f.league)}&event=${encodeURIComponent(f.id)}`,
          { signal: AbortSignal.timeout(8000) },
        )
        if (res.ok) {
          const data = await res.json()
          if (data?.ok) summary = data
        }
      } catch (_) { /* 继续浏览器直连兜底 */ }

      if (!summary) {
        const res2 = await fetch(
          `${ESPN_SITE}/${encodeURIComponent(f.league)}/summary?event=${encodeURIComponent(f.id)}`,
          { signal: AbortSignal.timeout(9000) },
        )
        if (res2.ok) {
          summary = parseEspnSummary(await res2.json())
        }
      }

      await zhTask
      if (summary) {
        matchSummaryCache.set(f.id, summary)
        if (Array.isArray(summary.events) && summary.events.length) {
          f.events = summary.events
        }
      } else if (!matchSummaryCache.has(f.id)) {
        matchSummaryCache.set(f.id, { ok: false, events: f.events || [], stats: null })
      }
      return summary
    } catch (_) {
      return null
    } finally {
      matchSummaryPending.delete(f.id)
      patchMatchCardDom(f)
    }
  }

  function renderMatchScorers(f) {
    if (f.status !== 'post' && f.status !== 'in') return ''
    const rawList = matchSummaryCache.get(f.id)?.events || f.events || []
    const keyItems = rawList.filter((ev) => ['goal', 'pen', 'og', 'red', 'yellow-red'].includes(ev.kind))
    if (!keyItems.length) return ''

    const hId = String(f.home?.id || '')
    const aId = String(f.away?.id || '')
    const formatSide = (items) => {
      if (!items.length) return ''
      const goalMap = new Map()
      const reds = []
      for (const ev of items) {
        const name = zhByEnName(ev.player) || '未知球员'
        if (ev.kind === 'red' || ev.kind === 'yellow-red') {
          reds.push(`<span class="scorer-item is-red" title="${esc(ev.player || '')} (${ev.kind === 'yellow-red' ? '两黄变红' : '红牌'})"><span class="card-icon ${ev.kind}"></span>${esc(name)} ${esc(ev.clock)}</span>`)
        } else {
          const k = `${name}__${ev.kind}`
          const clk = ev.clock || ''
          const suffix = ev.kind === 'pen' ? '(点)' : ev.kind === 'og' ? '(乌)' : ''
          if (!goalMap.has(k)) goalMap.set(k, { name, raw: ev.player || '', suffix, clocks: [] })
          if (clk) goalMap.get(k).clocks.push(clk)
        }
      }
      const goals = [...goalMap.values()].map((g) => {
        const times = g.clocks.length ? ` ${g.clocks.join(', ')}` : ''
        return `<span class="scorer-item" title="${esc(g.raw)}">⚽ ${esc(g.name)}${g.suffix ? `<em class="scorer-tag">${g.suffix}</em>` : ''}${esc(times)}</span>`
      })
      return [...goals, ...reds].join('')
    }

    const homeHtml = formatSide(keyItems.filter((ev) => ev.teamId === hId))
    const awayHtml = formatSide(keyItems.filter((ev) => ev.teamId === aId))
    if (!homeHtml && !awayHtml) return ''

    return `<div class="match-scorers">
      <div class="scorers-side home">${homeHtml}</div>
      <div class="scorers-mid" aria-hidden="true"></div>
      <div class="scorers-side away">${awayHtml}</div>
    </div>`
  }

  function renderEventTimeline(f, sumData) {
    const events = sumData?.events || f.events || []
    const isPending = matchSummaryPending.has(f.id)
    if (!events.length && isPending) {
      return '<div class="events-loading">⏳ 正在加载进球、红黄牌与技术统计…</div>'
    }

    const hId = String(sumData?.homeTeamId || f.home?.id || '')
    const aId = String(sumData?.awayTeamId || f.away?.id || '')
    let goals = 0
    let yellows = 0
    let reds = 0
    for (const ev of events) {
      if (ev.kind === 'goal' || ev.kind === 'pen' || ev.kind === 'og') goals++
      else if (ev.kind === 'yellow') yellows++
      else if (ev.kind === 'red' || ev.kind === 'yellow-red') reds++
    }

    const renderIcon = (kind) => {
      if (kind === 'yellow') return '<span class="card-icon yellow" title="黄牌"></span>'
      if (kind === 'red') return '<span class="card-icon red" title="红牌"></span>'
      if (kind === 'yellow-red') return '<span class="card-icon yellow-red" title="两黄变红"></span>'
      if (kind === 'pen-miss') return '<span class="ev-ico miss" title="失点">❌</span>'
      return '<span class="ev-ico goal" title="进球">⚽</span>'
    }

    const renderEventChip = (ev) => {
      const playerName = zhByEnName(ev.player) || '未知球员'
      const assistName = ev.assist ? zhByEnName(ev.assist) : ''
      const showTag = ev.tag && ev.tag !== '黄牌' && ev.tag !== '红牌' && ev.tag !== '进球'
      return `<div class="ev-chip is-${esc(ev.kind)}">
        ${renderIcon(ev.kind)}
        <div class="ev-text">
          <div class="ev-main-line">
            <span class="ev-player" title="${esc(ev.player || '')}">${esc(playerName)}</span>
            ${showTag ? `<span class="ev-tag">${esc(ev.tag)}</span>` : ''}
          </div>
          ${assistName ? `<div class="ev-assist" title="${esc(ev.assist || '')}">助攻：${esc(assistName)}</div>` : ''}
        </div>
      </div>`
    }

    const rowsHtml = events.length
      ? `<div class="event-timeline">${events.map((ev) => {
          const isHome = ev.teamId === hId || (ev.teamId !== aId && !aId)
          const chip = renderEventChip(ev)
          return `<div class="ev-row">
            <div class="ev-side home">${isHome ? chip : ''}</div>
            <div class="ev-min">${esc(ev.clock || '·')}</div>
            <div class="ev-side away">${!isHome ? chip : ''}</div>
          </div>`
        }).join('')}</div>`
      : '<div class="events-empty">本场暂无进球或红黄牌记录</div>'

    return `<div class="events-block">
      <div class="events-head">
        <span class="events-title">关键事件</span>
        <div class="events-counters">
          ${goals ? `<span class="ev-cnt">⚽ ${goals}</span>` : ''}
          ${yellows ? `<span class="ev-cnt">🟨 ${yellows}</span>` : ''}
          ${reds ? `<span class="ev-cnt">🟥 ${reds}</span>` : ''}
        </div>
      </div>
      ${rowsHtml}
    </div>`
  }

  function renderMatchStats(stats) {
    if (!stats) return ''
    const defs = [
      { key: 'possession', label: '控球率', pct: true },
      { key: 'shots', label: '射门' },
      { key: 'shotsOnTarget', label: '射正' },
      { key: 'corners', label: '角球' },
      { key: 'fouls', label: '犯规' },
    ]
    const rows = defs.map((d) => {
      const pair = stats[d.key]
      if (!pair) return ''
      const hRaw = pair[0]
      const aRaw = pair[1]
      const hNum = parseFloat(hRaw) || 0
      const aNum = parseFloat(aRaw) || 0
      const sum = hNum + aNum
      const hPct = sum > 0 ? Math.round((hNum / sum) * 100) : 50
      const aPct = 100 - hPct
      return `<div class="mstat-row">
        <div class="mstat-nums">
          <span class="mstat-val ${hNum > aNum ? 'lead' : ''}">${esc(hRaw)}${d.pct && !String(hRaw).includes('%') ? '%' : ''}</span>
          <span class="mstat-label">${esc(d.label)}</span>
          <span class="mstat-val ${aNum > hNum ? 'lead' : ''}">${esc(aRaw)}${d.pct && !String(aRaw).includes('%') ? '%' : ''}</span>
        </div>
        <div class="mstat-bar">
          <div class="mstat-bar-home" style="width:${hPct}%"></div>
          <div class="mstat-bar-away" style="width:${aPct}%"></div>
        </div>
      </div>`
    }).filter(Boolean)

    if (!rows.length) return ''
    return `<div class="match-stats-box">
      <div class="events-title" style="margin-bottom:8px">关键技术统计</div>
      ${rows.join('')}
    </div>`
  }

  function renderMatchExtra(f) {
    const hSt = idx.standings.get(`${f.league}:${f.home.id}`)
    const aSt = idx.standings.get(`${f.league}:${f.away.id}`)
    const hForm = idx.forms.get(`${f.league}:${f.home.id}`) || []
    const aForm = idx.forms.get(`${f.league}:${f.away.id}`) || []

    // 从本赛季已完赛场次查同组交锋记录
    const lg = getLeague(f.league)
    const h2h = lg
      ? lg.fixtures.filter((x) =>
          x.id !== f.id && x.status === 'post' && x.home.score != null &&
          ((x.home.id === f.home.id && x.away.id === f.away.id) || (x.home.id === f.away.id && x.away.id === f.home.id))
        )
      : []

    const teamCard = (team, st, form) => `
      <div class="extra-team-card">
        <div class="extra-team-head">
          <span class="extra-team-name">${esc(team.name)}</span>
          <span class="extra-team-rank">${st ? `第 ${st.rank} 名 · ${st.pts} 分` : '暂无排名'}</span>
        </div>
        <div class="extra-team-stat">${st ? `${st.played}赛 ${st.w}胜${st.d}平${st.l}负 · 净胜球 ${st.gd}` : '暂无统计'}</div>
        <div>${renderFormDots(form)}</div>
      </div>`

    const h2hHtml = h2h.length
      ? h2h.map((x) => `<span>${dateInTz(x.ko, state.tz)} ${esc(x.home.name)} <strong>${x.home.score}:${x.away.score}</strong> ${esc(x.away.name)}</span>`).join(' · ')
      : '本赛季暂无已完赛交锋'

    const isPostOrLive = f.status === 'post' || f.status === 'in'
    const sumData = isPostOrLive ? (matchSummaryCache.get(f.id) || null) : null
    const eventsSection = isPostOrLive ? renderEventTimeline(f, sumData) : ''
    const statsSection = isPostOrLive ? renderMatchStats(sumData?.stats) : ''

    return `<div class="match-extra">
      ${eventsSection}
      ${statsSection}
      <div class="match-extra-grid">
        ${teamCard(f.home, hSt, hForm)}
        ${teamCard(f.away, aSt, aForm)}
      </div>
      <div class="extra-h2h"><span class="extra-h2h-label">本季交锋：</span>${h2hHtml}</div>
    </div>`
  }

  function renderMatchCard(f, rowIdx = 0) {
    const meta = LEAGUE_META[f.league] || LEAGUE_META.all
    const isLive = f.status === 'in'
    const isDone = f.status === 'post'
    const stateName = isLive ? 'in' : isDone ? 'post' : 'pre'

    let statusCol = ''
    if (isLive) {
      statusCol = `<span class="badge live">${esc(f.clock || 'LIVE')}</span>`
    } else if (isDone) {
      statusCol = '<span class="badge done">完场</span>'
    } else if (f.timeTbd) {
      statusCol = '<span class="badge tbd">待定</span>'
    } else {
      const koDate = dateInTz(f.ko, state.tz).slice(5).replace('-', '/')
      const koTime = fmtTime(f.ko, state.tz)
      statusCol = `<span class="ko-stack"><span class="ko-date">${koDate}</span><span class="ko-time">${koTime}</span></span>`
    }

    const showScore = (isDone || isLive) && f.home.score != null && f.away.score != null
    const scoreBox = showScore
      ? `<div class="score-box">${f.home.score} - ${f.away.score}</div>`
      : `<div class="score-box pending" title="开球时间（${esc(state.tz)}）">VS</div>`

    const w = WATCH[f.league]
    const ov = OVERSEAS_TV[f.league]
    const chips = w ? w.platforms.map((p) =>
      `<a class="platform-chip ${p.key}" href="${p.url}" target="_blank" rel="noopener">${p.icon} ${esc(p.name)}</a>`
    ).join('') : ''
    const twChip = ov?.tw
      ? `<a class="platform-chip tw" href="${ov.tw.url}" target="_blank" rel="noopener" title="${esc(ov.tw.name)}">台: ${esc(ov.tw.short)}</a>`
      : ''
    const usLine = f.tv?.length ? `美 ${esc(f.tv.slice(0, 2).join('/'))}` : (ov?.us ? esc(ov.us.short) : '')
    const euLine = ov?.eu ? esc(ov.eu.short) : ''
    const overseasText = [euLine, usLine].filter(Boolean).join(' · ')
    const tvExtra = overseasText ? `<span class="tv-overseas-badge" title="欧美地区电视与流媒体转播参考">欧美: ${overseasText}</span>` : ''
    // 队徽失败时用队名首字做圆牌，比通用足球图标更好认（见 init 里的 error 捕获）
    const logo = (src, name) => src
      ? `<img class="team-logo" src="${esc(src)}" alt="" loading="lazy" data-fallback="${esc((name || '').slice(0, 1) || '⚽')}">`
      : `<span class="team-logo team-logo-fallback">${esc((name || '').slice(0, 1) || '⚽')}</span>`

    const expanded = state.expandedMatches.has(f.id)
    const homeFav = isFav(f.league, f.home.id)
    const awayFav = isFav(f.league, f.away.id)
    const scorersStrip = renderMatchScorers(f)
    const expandText = (isDone || isLive)
      ? (expanded ? '收起赛况' : '赛况与事件')
      : (expanded ? '收起战绩' : '对比与交锋')
    const expandLabel = `${expandText}`
    const homeScoreHtml = `<span class="team-score${isLive ? ' is-live' : ''}${f.home.win ? ' is-win' : ''}">${showScore ? f.home.score : ''}</span>`
    const awayScoreHtml = `<span class="team-score${isLive ? ' is-live' : ''}${f.away.win ? ' is-win' : ''}">${showScore ? f.away.score : ''}</span>`

    return `<article class="match${state.silentRender ? '' : ' row-in'}" data-state="${stateName}" data-match-id="${esc(f.id)}" style="--i:${rowIdx}; --match-accent:${meta.color}">
      <div class="match-main">
        <div class="match-status-col">${statusCol}</div>
        <div class="team home ${f.home.win ? 'win' : ''}">
          ${homeFav ? '<span class="team-fav-mark" title="已关注球队">★</span>' : ''}
          <button type="button" class="team-name-btn" data-team="${esc(f.home.id)}" data-league="${esc(f.league)}" title="${esc(f.home.en || '')}">${esc(f.home.name)}</button>
          ${homeScoreHtml}
          ${logo(f.home.logo, f.home.name)}
        </div>
        ${scoreBox}
        <div class="team away ${f.away.win ? 'win' : ''}">
          ${logo(f.away.logo, f.away.name)}
          <button type="button" class="team-name-btn" data-team="${esc(f.away.id)}" data-league="${esc(f.league)}" title="${esc(f.away.en || '')}">${esc(f.away.name)}</button>
          ${awayScoreHtml}
          ${awayFav ? '<span class="team-fav-mark" title="已关注球队">★</span>' : ''}
        </div>
        <button type="button" class="match-expand-btn" data-expand="${esc(f.id)}" aria-expanded="${expanded}" aria-label="${expandLabel}" title="${expandLabel}">
          <span class="expand-text">${expandText}</span>
          <svg class="expand-chevron" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>
        </button>
      </div>
      ${scorersStrip}
      <div class="match-foot">
        <div class="match-foot-left">
          ${(state.league === 'all' || state.league === 'fav') ? `<span class="league-pill">${esc(meta.name)}</span>` : ''}
          ${f.venue ? `<span class="venue" title="${esc(f.venue)}">${esc(f.venue)}</span>` : ''}
          ${chips}${twChip}${tvExtra}
        </div>
      </div>
      ${expanded ? renderMatchExtra(f) : ''}
    </article>`
  }

  function renderFixtures() {
    if (state.league === 'fav' && !state.auth.user) {
      renderViewAndFilterControls([])
      renderMatchdayStrip()
      els.datePicker.value = state.date
      els.dateSummary.textContent = '未登录 · 请先登录账号'
      els.fixturesSummary.textContent = '登录后查看专属赛程'
      if (els.runMeta) els.runMeta.textContent = '0 场'
      if (els.kpiMatches) els.kpiMatches.textContent = '00'
      renderHero()
      els.fixtures.innerHTML = `
        <div class="empty">
          <div class="empty-icon">⭐</div>
          <div class="empty-text">登录账号后，可挑选并关注喜欢的五大联赛球队，在这里一站追踪它们的赛程与赛果。</div>
          <div class="empty-actions">
            <button type="button" class="empty-cta" data-action="open-auth">立即登录 / 注册</button>
          </div>
        </div>`
      return
    }
    if (state.league === 'fav' && state.auth.favorites.size === 0) {
      renderViewAndFilterControls([])
      renderMatchdayStrip()
      els.datePicker.value = state.date
      els.dateSummary.textContent = '尚未关注球队'
      els.fixturesSummary.textContent = '尚未关注任何球队'
      if (els.runMeta) els.runMeta.textContent = '0 场'
      if (els.kpiMatches) els.kpiMatches.textContent = '00'
      renderHero()
      els.fixtures.innerHTML = `
        <div class="empty">
          <div class="empty-icon">⚽</div>
          <div class="empty-text">你还没有关注任何球队，点击下方按钮从五大联赛中挑选心仪主队吧！</div>
          <div class="empty-actions">
            <button type="button" class="empty-cta" data-action="open-picker">+ 选择喜欢的球队</button>
          </div>
        </div>`
      return
    }

    const all = getActiveFixtures()
    renderViewAndFilterControls(all)
    els.datePicker.value = state.date
    renderMatchdayStrip()

    let list = []
    if (state.view === 'day') {
      list = all.filter((f) => dateInTz(f.ko, state.tz) === state.date)
      if (state.statusFilter !== 'ALL') {
        list = list.filter((f) => f.status === state.statusFilter)
      }
      const meta = LEAGUE_META[state.league]
      const hd = fmtDateHeading(state.date)
      els.dateSummary.textContent = `${hd.text} · ${meta.name} · 共 ${list.length} 场`
      els.fixturesSummary.textContent = `${state.date} · ${list.length} 场`
    } else {
      list = getRecentWindowFixtures(all)
      const meta = LEAGUE_META[state.league]
      const hd = fmtDateHeading(todayInTz(state.tz))
      els.dateSummary.textContent = `${hd.text} · 近期窗口 · 共 ${list.length} 场`
      els.fixturesSummary.textContent = `${meta.name} · 近期待赛与赛果`
    }
    if (els.runMeta) els.runMeta.textContent = `${list.length} 场`
    if (els.kpiMatches) els.kpiMatches.textContent = String(list.length).padStart(2, '0')
    renderHero()

    if (!list.length) {
      const days = idx.matchdays.get(state.league) || []
      const today = todayInTz(state.tz)
      const nearest = days.find((d) => d.date >= today) || days[days.length - 1]
      els.fixtures.innerHTML = `
        <div class="empty">
          <div class="empty-icon">📅</div>
          <div class="empty-text">${state.view === 'day' ? `${esc(state.date)} 暂无符合条件的比赛` : '当前筛选下暂无比赛'}</div>
          <div class="empty-actions">
            ${state.statusFilter !== 'ALL' ? '<button type="button" class="empty-cta" data-action="reset-filter">显示全部状态</button>' : ''}
            ${state.view === 'day' && nearest ? `<button type="button" class="empty-cta" data-action="jump-date" data-date="${nearest.date}">跳到最近比赛日 (${fmtDateShort(nearest.date)})</button>` : ''}
            ${state.view === 'day' ? '<button type="button" class="empty-cta" data-action="to-recent">查看近期赛程</button>' : ''}
          </div>
        </div>`
      return
    }

    // 按状态视图下的日期分组展示
    const groups = new Map()
    for (const f of list) {
      const d = dateInTz(f.ko, state.tz)
      const arr = groups.get(d) || []
      arr.push(f)
      groups.set(d, arr)
    }

    const html = []
    let groupIdx = 0
    for (const [d, matches] of groups.entries()) {
      groupIdx++
      const hd = fmtDateHeading(d)
      html.push(`
        <div class="date-divider">
          <div class="date-divider-left">
            <span class="group-idx">${String(groupIdx).padStart(2, '0')}</span>
            <span>${esc(hd.text)}</span>
            ${hd.rel ? `<span class="date-rel">${hd.rel}</span>` : ''}
          </div>
          <span class="date-divider-count">${matches.length} 场</span>
        </div>`)
      /* 交错入场序号：同一分组内从 0 起算，且封顶 12。
         之前用 groupIdx*100 当基数，第二组之后 --i 就是 200+，
         乘 14ms 是 2.8 秒——等于这一屏根本没有入场动画。
         轮询静默刷新时不加 row-in，否则每 30 秒整块赛程重播一次淡入。 */
      matches.forEach((f, i) => html.push(renderMatchCard(f, state.silentRender ? 0 : Math.min(i, 12))))
    }
    els.fixtures.innerHTML = html.join('')
  }

  /* ---------- 积分榜渲染 ---------- */
  function renderStandings() {
    els.standingsSeason.textContent = `${state.snapshot.season} 赛季`

    if (state.league === 'fav') {
      els.standingsOverview.hidden = true
      els.standingsTableWrap.hidden = true
      els.standingsLegend.hidden = true
      if (!state.auth.user || !state.auth.favorites.size) {
        els.standingsTitle.textContent = '我关注的球队 · 实时战绩'
        els.favTeamsBoard.hidden = false
        els.favTeamsBoard.innerHTML = `<div class="empty" style="grid-column:1/-1;padding:24px 12px">
          <div class="empty-text">${state.auth.user ? '关注球队后，这里会展示每支球队的联赛排名、积分、近5场走势与下轮预告。' : '登录后即可在此查看关注球队的实时积分与下轮预告。'}</div>
          <div class="empty-actions">
            <button type="button" class="empty-cta" data-action="${state.auth.user ? 'open-picker' : 'open-auth'}">${state.auth.user ? '+ 选择喜欢的球队' : '立即登录 / 注册'}</button>
          </div>
        </div>`
        return
      }

      const items = [...state.auth.favorites].map(findTeamInfo).filter(Boolean)
      const allUpcoming = state.snapshot.leagues
        .flatMap((lg) => lg.fixtures)
        .filter((f) => f.status !== 'post')
        .sort((a, b) => a.ko.localeCompare(b.ko))
      els.standingsTitle.textContent = `我关注的球队（${items.length} 支）`
      els.favTeamsBoard.hidden = false
      els.favTeamsBoard.innerHTML = items.map(({ key, leagueCode, leagueName, team }) => {
        const meta = LEAGUE_META[leagueCode]
        const st = idx.standings.get(key)
        const form = idx.forms.get(key) || []
        const nextMatch = allUpcoming.find((f) => f.home.id === team.id || f.away.id === team.id) || null
        let nextHtml = '本赛季暂无待赛'
        if (nextMatch) {
          const isHome = nextMatch.home.id === team.id
          const opp = isHome ? nextMatch.away : nextMatch.home
          const d = dateInTz(nextMatch.ko, state.tz).slice(5)
          const t = nextMatch.timeTbd ? '待定' : fmtTime(nextMatch.ko, state.tz)
          const compTag = LEAGUE_META[nextMatch.league]?.name || ''
          nextHtml = `<span>下轮 ${compTag ? `[${esc(compTag)}] ` : ''}${d} ${t} · ${isHome ? '主' : '客'} vs <strong>${esc(opp.name)}</strong></span>`
        }
        return `<div class="fav-team-card" style="--fav-color:${meta.color}">
          <div class="fav-card-head">
            <div class="fav-card-team">
              ${team.logo ? `<img src="${esc(team.logo)}" alt="" loading="lazy">` : ''}
              <button type="button" class="fav-card-name-btn" data-team="${esc(team.id)}" data-league="${esc(leagueCode)}">${esc(team.name)}</button>
            </div>
            <span class="fav-card-league">${esc(leagueName)}</span>
          </div>
          <div class="fav-card-stats">
            <div><div class="fav-card-stat-v">${st ? `#${st.rank}` : '-'}</div><div class="fav-card-stat-l">排名</div></div>
            <div><div class="fav-card-stat-v">${st ? st.pts : '-'}</div><div class="fav-card-stat-l">积分</div></div>
            <div><div class="fav-card-stat-v">${st ? `${st.w}-${st.d}-${st.l}` : '-'}</div><div class="fav-card-stat-l">胜平负</div></div>
            <div><div class="fav-card-stat-v">${st ? esc(st.gd) : '-'}</div><div class="fav-card-stat-l">净胜球</div></div>
          </div>
          <div class="fav-card-next">${nextHtml}</div>
          <div class="fav-card-foot">
            ${renderFormDots(form)}
            <div class="fav-card-actions">
              <button type="button" class="fav-card-btn" data-team="${esc(team.id)}" data-league="${esc(leagueCode)}">阵容</button>
              <button type="button" class="fav-card-btn unfollow" data-fav-toggle="${esc(key)}">取消关注</button>
            </div>
          </div>
        </div>`
      }).join('')
      return
    }

    els.favTeamsBoard.hidden = true

    if (state.league === 'all') {
      els.standingsTitle.textContent = '各大赛事积分概览（前 4 名）'
      els.standingsOverview.hidden = false
      els.standingsTableWrap.hidden = true
      els.standingsLegend.hidden = true

      els.standingsOverview.innerHTML = state.snapshot.leagues.map((l) => {
        const meta = LEAGUE_META[l.code]
        return `<div class="ov-card" style="--ov-color:${meta.color}">
          <div class="ov-head">
            <span class="ov-title">${esc(l.name)}</span>
            <button type="button" class="ov-more" data-goto-league="${l.code}">完整积分榜 ›</button>
          </div>
          <div class="ov-rows">
            ${l.standings.slice(0, 4).map((r) => `
              <div class="ov-row">
                <span class="ov-rank">${r.rank}</span>
                ${r.team.logo ? `<img src="${esc(r.team.logo)}" alt="" loading="lazy">` : ''}
                <button type="button" class="ov-team-btn" data-team="${esc(r.team.id)}" data-league="${l.code}">${esc(r.team.name)}</button>
                <span class="ov-pts">${r.pts}</span>
              </div>
            `).join('')}
          </div>
        </div>`
      }).join('')
      return
    }

    const l = getLeague()
    els.standingsTitle.textContent = `${l.name}积分榜`
    els.standingsOverview.hidden = true
    els.standingsTableWrap.hidden = false
    els.standingsLegend.hidden = false

    const total = l.standings.length
    els.standingsBody.innerHTML = l.standings.map((r) => {
      const zoneCls = getZoneClass(l.code, r.rank, total)
      const gdNum = Number(String(r.gd).replace('+', ''))
      const gdCls = gdNum > 0 ? 'gd-pos' : gdNum < 0 ? 'gd-neg' : ''
      const form = idx.forms.get(`${l.code}:${r.team.id}`) || []
      return `<tr>
        <td><span class="rank-badge ${zoneCls}">${r.rank}</span></td>
        <td class="team-cell">
          <div class="stand-team">
            ${r.team.logo ? `<img src="${esc(r.team.logo)}" alt="" loading="lazy">` : ''}
            <button type="button" class="stand-team-btn" data-team="${esc(r.team.id)}" data-league="${l.code}" title="${esc(r.team.en)}">${esc(r.team.name)}</button>
            <button type="button" class="fav-star-btn ${isFav(l.code, r.team.id) ? 'is-fav' : ''}" data-fav-toggle="${esc(teamKey(l.code, r.team.id))}" title="${isFav(l.code, r.team.id) ? '取消关注' : '关注球队'}" aria-label="关注 ${esc(r.team.name)}">${isFav(l.code, r.team.id) ? '★' : '☆'}</button>
          </div>
        </td>
        <td>${r.played}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td>
        <td>${r.gf}</td><td>${r.ga}</td>
        <td class="${gdCls}">${esc(r.gd)}</td>
        <td class="col-form">${renderFormDots(form)}</td>
        <td class="pts-cell">${r.pts}</td>
      </tr>`
    }).join('')

    const rule = ZONE_RULES[l.code]
    els.standingsLegend.innerHTML = rule
      ? rule.zones.map((z) => `<span class="legend-item"><span class="legend-swatch ${z.cls}"></span>${esc(z.label)}</span>`).join('')
      : ''
  }

  /* ---------- 右栏：在哪看 & 球队速查 ---------- */
  function renderWatch() {
    if (!els.watchInfo || !els.watchLeagueTag) return
    if (els.watchRegionTabs) {
      els.watchRegionTabs.querySelectorAll('[data-region]').forEach((b) => {
        const active = b.dataset.region === state.watchRegion
        b.classList.toggle('active', active)
        b.setAttribute('aria-selected', String(active))
      })
    }

    const region = state.watchRegion
    const isOverview = state.league === 'all' || state.league === 'fav'

    if (isOverview) {
      const followedIds = getFollowedTeamIds()
      const favLeagues = state.league === 'fav' && followedIds.size
        ? state.snapshot.leagues
            .filter((lg) => lg.teams.some((t) => followedIds.has(String(t.id))))
            .map((lg) => lg.code)
        : LEAGUE_CODES
      const showCodes = favLeagues.length ? favLeagues : LEAGUE_CODES
      els.watchLeagueTag.textContent = state.league === 'fav' ? '关注赛事转播' : '全部赛事总览'

      if (region === 'tw') {
        els.watchInfo.innerHTML = showCodes.map((code) => {
          const meta = LEAGUE_META[code]
          const tw = OVERSEAS_TV[code]?.tw
          if (!tw) return ''
          return `<div class="watch-row">
            <div class="watch-logo">📡</div>
            <div class="watch-body">
              <div class="watch-name">
                <span>${esc(meta.name)} · ${esc(tw.short)}</span>
                <span class="paid-tag">付费/订阅</span>
              </div>
              <div class="watch-desc">${esc(tw.desc)}</div>
              <div class="watch-meta"><a href="${tw.url}" target="_blank" rel="noopener">前往官网 ↗</a></div>
            </div>
          </div>`
        }).join('') +
          '<div class="watch-note">台湾地区转播以 ELTA 爱尔达（MOD / ELTA.tv / Hami Video）与 DAZN 台湾当季公告为准。</div>'
        return
      }

      if (region === 'euus') {
        els.watchInfo.innerHTML = showCodes.map((code) => {
          const meta = LEAGUE_META[code]
          const ov = OVERSEAS_TV[code]
          if (!ov) return ''
          return `<div class="watch-row">
            <div class="watch-logo">🌍</div>
            <div class="watch-body">
              <div class="watch-name"><span>${esc(meta.name)}</span></div>
              <div class="watch-desc">
                <div><strong>欧洲：</strong>${esc(ov.eu.short)}</div>
                <div><strong>美国：</strong>${esc(ov.us.short)}</div>
              </div>
              <div class="watch-meta">
                <a href="${ov.eu.url}" target="_blank" rel="noopener">欧洲官网 ↗</a>
                <a href="${ov.us.url}" target="_blank" rel="noopener">美国官网 ↗</a>
              </div>
            </div>
          </div>`
        }).join('') +
          '<div class="watch-note">各赛事在欧洲各国及美国由不同持权机构分地区转播，具体单场频道已在赛程卡「欧美：…」中结合 ESPN 美区转播标注。</div>'
        return
      }

      els.watchInfo.innerHTML = showCodes.map((code) => {
        const meta = LEAGUE_META[code]
        const w = WATCH[code]
        const p = w.platforms[0]
        return `<div class="watch-row">
          <div class="watch-logo">${p.icon}</div>
          <div class="watch-body">
            <div class="watch-name">
              <span>${esc(meta.name)} · ${esc(p.name)}</span>
              <span class="${p.paid ? 'paid-tag' : 'free-tag'}">${p.paid ? '付费/会员' : '免费为主'}</span>
            </div>
            <div class="watch-desc">${esc(w.note)}</div>
            <div class="watch-meta"><a href="${p.url}" target="_blank" rel="noopener">前往平台官网 ↗</a></div>
          </div>
        </div>`
      }).join('') +
        '<div class="watch-note">平台版权按赛季变动，观看前请以平台当季公告为准。切换上方单一联赛标签可查看完整报道来源。</div>'
      return
    }

    const meta = LEAGUE_META[state.league]
    els.watchLeagueTag.textContent = meta.name

    if (region === 'tw') {
      const tw = OVERSEAS_TV[state.league]?.tw
      els.watchInfo.innerHTML = tw ? `
        <div class="watch-row">
          <div class="watch-logo">📡</div>
          <div class="watch-body">
            <div class="watch-name">
              <span>${esc(tw.name)}</span>
              <span class="${tw.paid ? 'paid-tag' : 'free-tag'}">${tw.paid ? '付费/订阅' : '免费为主'}</span>
            </div>
            <div class="watch-desc">${esc(tw.desc)}</div>
            <div class="watch-meta"><a href="${tw.url}" target="_blank" rel="noopener">前往官网 ↗</a></div>
          </div>
        </div>
        <div class="watch-note">台湾地区体育台转播表随每轮赛程微调，请以 ELTA.tv / MOD / DAZN 当周节目表为准。</div>
        <div class="watch-sources"><span>参考：</span><a href="${tw.url}" target="_blank" rel="noopener">${esc(tw.sourceLabel)} ↗</a></div>`
        : '<div class="watch-note">暂无台湾地区公开转播资料。</div>'
      return
    }

    if (region === 'euus') {
      const ov = OVERSEAS_TV[state.league]
      els.watchInfo.innerHTML = ov ? `
        <div class="watch-row">
          <div class="watch-logo">🇪🇺</div>
          <div class="watch-body">
            <div class="watch-name">
              <span>${esc(ov.eu.name)}</span>
              <span class="paid-tag">付费电视/OTT</span>
            </div>
            <div class="watch-desc">${esc(ov.eu.desc)}</div>
            <div class="watch-meta"><a href="${ov.eu.url}" target="_blank" rel="noopener">前往欧洲持权平台 ↗</a></div>
          </div>
        </div>
        <div class="watch-row">
          <div class="watch-logo">🇺🇸</div>
          <div class="watch-body">
            <div class="watch-name">
              <span>${esc(ov.us.name)}</span>
              <span class="paid-tag">付费电视/流媒体</span>
            </div>
            <div class="watch-desc">${esc(ov.us.desc)}</div>
            <div class="watch-meta"><a href="${ov.us.url}" target="_blank" rel="noopener">前往美国持权平台 ↗</a></div>
          </div>
        </div>
        <div class="watch-note">美国单场实时频道（NBC / USA Net / ESPN+ / Paramount+ 等）已同步在左侧赛程卡中显示；欧洲各地区受属地版权限制。</div>`
        : '<div class="watch-note">暂无欧美地区转播资料。</div>'
      return
    }

    const w = WATCH[state.league]
    els.watchInfo.innerHTML = w.platforms.map((p) => `
      <div class="watch-row">
        <div class="watch-logo">${p.icon}</div>
        <div class="watch-body">
          <div class="watch-name">
            <span>${esc(p.name)}</span>
            <span class="${p.paid ? 'paid-tag' : 'free-tag'}">${p.paid ? '付费/会员' : '免费为主'}</span>
          </div>
          <div class="watch-desc">${esc(p.desc)}</div>
          <div class="watch-meta"><a href="${p.url}" target="_blank" rel="noopener">前往官网 ↗</a></div>
        </div>
      </div>`).join('') +
      `<div class="watch-note">${esc(w.note)} 平台版权按赛季变动，购买/观看前请以平台当季公告为准。</div>` +
      `<div class="watch-sources"><span>来源：</span>${w.sources.map((s) => `<a href="${s.url}" target="_blank" rel="noopener">${esc(s.label)} ↗</a>`).join('')}</div>`
  }

  function renderTeamList() {
    const q = state.teamFilter.trim().toLowerCase()
    const items = []

    if (state.league === 'fav') {
      if (state.auth.user) {
        for (const key of state.auth.favorites) {
          const info = findTeamInfo(key)
          if (!info) continue
          const { leagueCode, leagueName, team } = info
          if (q && !`${team.name} ${team.en || ''} ${team.abbr || ''}`.toLowerCase().includes(q)) continue
          const st = idx.standings.get(key)
          items.push({ leagueCode, leagueName, team, rank: st?.rank ?? 99 })
        }
      }
    } else {
      const leagues = state.league === 'all' ? state.snapshot.leagues : [getLeague()].filter(Boolean)
      const seen = new Set()
      for (const l of leagues) {
        for (const t of l.teams) {
          if (state.league === 'all' && seen.has(t.id)) continue
          seen.add(t.id)
          if (q && !`${t.name} ${t.en || ''} ${t.abbr || ''}`.toLowerCase().includes(q)) continue
          const st = idx.standings.get(`${l.code}:${t.id}`)
          items.push({ leagueCode: l.code, leagueName: l.name, team: t, rank: st?.rank ?? 99 })
        }
      }
    }
    items.sort((a, b) => a.rank - b.rank || a.team.name.localeCompare(b.team.name, 'zh-CN'))
    els.teamCount.textContent = `${items.length} 支球队`

    const manageBtn = state.league === 'fav'
      ? `<button type="button" class="team-manage-btn" data-action="${state.auth.user ? 'open-picker' : 'open-auth'}">${state.auth.user ? '+ 管理关注球队' : '登录后选择关注球队'}</button>`
      : ''

    if (!items.length) {
      els.teamList.innerHTML = manageBtn + `<div class="search-empty">${state.league === 'fav' ? '暂无已关注球队' : '未找到匹配球队'}</div>`
      return
    }

    els.teamList.innerHTML = manageBtn + items.map(({ leagueCode, leagueName, team, rank }) => {
      const key = teamKey(leagueCode, team.id)
      const fav = isFav(leagueCode, team.id)
      return `<div class="team-item" data-team="${esc(team.id)}" data-league="${esc(leagueCode)}" role="button" tabindex="0">
        <span class="team-item-left">
          ${team.logo ? `<img src="${esc(team.logo)}" alt="" loading="lazy">` : ''}
          <span class="team-item-name">${esc(team.name)}</span>
        </span>
        <span class="team-item-right">
          <span class="team-item-rank">${(state.league === 'all' || state.league === 'fav') ? `${esc(leagueName)} · ` : ''}#${rank < 99 ? rank : '-'}</span>
          <button type="button" class="fav-star-btn ${fav ? 'is-fav' : ''}" data-fav-toggle="${esc(key)}" title="${fav ? '取消关注' : '关注球队'}" aria-label="关注 ${esc(team.name)}">${fav ? '★' : '☆'}</button>
        </span>
      </div>`
    }).join('')
  }

  function renderAll() {
    renderFixtures()
    renderStandings()
    renderWatch()
    renderTeamList()
  }

  /* ---------- 球队抽屉 ---------- */
  function openTeam(teamId, leagueCode = state.league, highlightPlayerId = null) {
    const targetLeague = (leagueCode === 'all' || leagueCode === 'fav') ? findTeamLeague(teamId) : leagueCode
    const l = getLeague(targetLeague)
    const t = l?.teams.find((x) => x.id === teamId)
    if (!l || !t) return

    const meta = LEAGUE_META[l.code]
    state.drawer.open = true
    state.drawer.leagueCode = l.code
    state.drawer.teamId = t.id
    state.drawer.tab = 'roster'
    state.drawer.pos = 'ALL'
    state.drawer.query = ''
    state.drawer.highlightPlayerId = highlightPlayerId
    els.playerSearch.value = ''

    els.drawer.style.setProperty('--drawer-accent', meta.color)
    els.drawerLogo.src = t.logo || ''
    els.drawerLogo.style.display = t.logo ? '' : 'none'
    els.drawerName.textContent = t.name
    els.drawerLeagueTag.textContent = meta.name
    els.drawerEn.textContent = `${t.en || ''}${t.coach ? ' · 主帅 ' + t.coach : ''}`
    els.drawerEn.title = t.coachEn ? `主帅英文名：${t.coachEn}` : ''

    const st = idx.standings.get(`${l.code}:${t.id}`)
    const form = idx.forms.get(`${l.code}:${t.id}`) || []
    els.drawerStats.innerHTML = `
      <div class="stat-box"><div class="stat-val">${st ? `#${st.rank}` : '-'}</div><div class="stat-lbl">联赛排名</div></div>
      <div class="stat-box"><div class="stat-val">${st ? st.pts : '-'}</div><div class="stat-lbl">积分</div></div>
      <div class="stat-box"><div class="stat-val">${st ? `${st.w}-${st.d}-${st.l}` : '-'}</div><div class="stat-lbl">胜-平-负</div></div>
      <div class="stat-box"><div class="stat-val">${st ? esc(st.gd) : '-'}</div><div class="stat-lbl">净胜球</div></div>
      <div class="drawer-form-row">
        <span>近5场状态</span>
        ${renderFormDots(form)}
      </div>`

    els.overlay.hidden = false
    els.drawer.hidden = false
    pushModal(els.drawer, els.drawerClose, closeTeam)
    updateDrawerFavBtn()
    renderDrawerContent()

    const scrollToHighlight = () => {
      if (!highlightPlayerId) return
      requestAnimationFrame(() => {
        const el = els.drawerContent.querySelector(`[data-player-id="${CSS.escape(String(highlightPlayerId))}"]`)
        if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      })
    }

    if (!Array.isArray(t.roster)) {
      ensureLeagueRoster(l.code).then(() => {
        if (state.drawer.open && state.drawer.leagueCode === l.code && state.drawer.teamId === t.id) {
          renderDrawerContent()
          scrollToHighlight()
        }
      })
    } else {
      ensurePlayerZh().then(() => {
        if (state.drawer.open && state.drawer.leagueCode === l.code && state.drawer.teamId === t.id) {
          renderDrawerContent()
        }
      })
      scrollToHighlight()
    }
  }

  function findTeamLeague(teamId) {
    for (const l of state.snapshot.leagues) {
      if (l.teams.some((t) => t.id === teamId)) return l.code
    }
    return LEAGUE_CODES[0]
  }

  function renderDrawerContent() {
    const l = getLeague(state.drawer.leagueCode)
    const t = l?.teams.find((x) => x.id === state.drawer.teamId)
    if (!l || !t) return

    els.drawerTabs.querySelectorAll('.drawer-tab').forEach((b) => {
      const active = b.dataset.tab === state.drawer.tab
      b.classList.toggle('active', active)
      b.setAttribute('aria-selected', String(active))
    })
    els.drawerToolbar.hidden = state.drawer.tab !== 'roster'

    if (state.drawer.tab === 'schedule') {
      const teamFixtures = state.snapshot.leagues
        .flatMap((lg) => lg.fixtures)
        .filter((f) => f.home.id === t.id || f.away.id === t.id)
        .sort((a, b) => a.ko.localeCompare(b.ko))
      const done = teamFixtures.filter((f) => f.status === 'post').slice(-12).reverse()
      const upcoming = teamFixtures.filter((f) => f.status !== 'post').slice(0, 16)

      const renderRow = (f) => {
        const isHome = f.home.id === t.id
        const opp = isHome ? f.away : f.home
        const d = dateInTz(f.ko, state.tz)
        const compName = LEAGUE_META[f.league]?.name || ''
        let resHtml = `<span class="team-sched-res pre">${f.timeTbd ? '待定' : fmtTime(f.ko, state.tz)}</span>`
        if (f.status === 'post' && f.home.score != null && f.away.score != null) {
          const gf = isHome ? f.home.score : f.away.score
          const ga = isHome ? f.away.score : f.home.score
          const res = gf > ga ? 'W' : gf < ga ? 'L' : 'D'
          resHtml = `<span class="team-sched-res ${res}">${gf} : ${ga}</span>`
        } else if (f.status === 'in') {
          resHtml = `<span class="team-sched-res pre">${f.home.score ?? '-'}:${f.away.score ?? '-'}</span>`
        }
        return `<div class="team-sched-row">
          <span class="team-sched-date">${d.slice(5)}</span>
          ${compName ? `<span class="team-sched-ha">${esc(compName)}</span>` : ''}
          <span class="team-sched-ha">${isHome ? '主' : '客'}</span>
          <div class="team-sched-opp">
            ${opp.logo ? `<img src="${esc(opp.logo)}" alt="" loading="lazy">` : ''}
            <span>${esc(opp.name)}</span>
          </div>
          ${resHtml}
        </div>`
      }

      els.drawerContent.innerHTML =
        (upcoming.length ? `<div class="team-sched-section">即将开赛（${upcoming.length} 场）</div>${upcoming.map(renderRow).join('')}` : '') +
        (done.length ? `<div class="team-sched-section">近期已完赛（${done.length} 场）</div>${done.map(renderRow).join('')}` : '') +
        (!upcoming.length && !done.length ? '<div class="empty"><div class="empty-text">暂无赛程数据</div></div>' : '')
      return
    }

    // 阵容视图
    els.posFilters.querySelectorAll('.pos-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.pos === state.drawer.pos)
    })

    if (!Array.isArray(t.roster)) {
      const cnt = t.rosterCount ? `（共 ${t.rosterCount} 人）` : ''
      els.drawerContent.innerHTML = `<div class="empty"><div class="empty-icon">⏳</div><div class="empty-text">正在按需加载阵容数据${cnt}…</div></div>`
      return
    }

    const q = state.drawer.query.trim().toLowerCase()
    const filtered = t.roster.filter((p) => {
      if (state.drawer.pos !== 'ALL' && p.pos !== state.drawer.pos) return false
      if (!q) return true
      const zh = zhName(p) || ''
      return `${zh} ${p.name} ${p.fullName || ''} ${p.jersey || ''}`.toLowerCase().includes(q)
    })

    const groups = {}
    for (const p of filtered) {
      const g = p.pos || '其他'
      ;(groups[g] = groups[g] || []).push(p)
    }
    const posRank = (g) => {
      const i = GROUP_ORDER.indexOf(g)
      return i === -1 ? 99 : i
    }
    const keys = Object.keys(groups).sort((a, b) => posRank(a) - posRank(b) || a.localeCompare(b))

    const body = keys.map((g) => {
      const title = `${POS_ZH[g] || g}${POS_ZH[g] ? ' · ' + g : ''} · ${groups[g].length} 人`
      return `<div class="roster-group-title">${esc(title)}</div>` +
        groups[g].map((p) => {
          const zh = zhName(p)
          const h = toCm(p.heightIn)
          const w = toKg(p.weightLb)
          const detail = [
            p.age ? `${p.age}岁` : null,
            p.dob || null,
            h && w ? `${h}cm / ${w}kg` : null,
            p.countryZh || p.citizenship || null,
          ].filter(Boolean).join(' · ')
          const isHl = state.drawer.highlightPlayerId && String(p.id) === String(state.drawer.highlightPlayerId)
          return `<div class="player ${isHl ? 'highlight' : ''}" data-player-id="${esc(p.id)}">
            <span class="player-jersey">${esc(p.jersey || '-')}</span>
            <div class="player-body">
              <div class="player-name-row">
                <span class="player-name-zh ${zh ? '' : 'en-fallback'}">${esc(zh || p.name)}</span>
                ${zh ? `<span class="player-name-en">${esc(p.fullName || p.name)}</span>`
                     : '<span class="player-name-en">暂无中文译名，显示英文原名</span>'}
                <span class="player-pos" data-pos="${esc(p.pos || '')}">${esc(POS_ZH[p.pos] || p.posName || p.pos || '-')}</span>
              </div>
              ${detail ? `<div class="player-detail">${esc(detail)}</div>` : ''}
              ${p.espnUrl ? `<a class="player-link" href="${esc(p.espnUrl)}" target="_blank" rel="noopener">ESPN 球员资料 ↗</a>` : ''}
            </div>
          </div>`
        }).join('')
    }).join('')

    const zhCount = state.playerZh ? t.roster.filter((p) => zhName(p)).length : 0
    els.drawerContent.innerHTML =
      (body || '<div class="empty"><div class="empty-text">没有匹配的球员</div></div>') +
      `<div class="roster-note">
        共 ${t.roster.length} 名球员（中文译名 ${zhCount} 人）。中文译名来自 Wikidata / 中文维基百科，按<strong>英文全名 + 出生日期</strong>校验后收录，繁体已转简体；
        未被收录的球员保留 ESPN 英文原名，不做机器音译。完整资料以 <a href="https://www.espn.com/soccer/" target="_blank" rel="noopener">ESPN 球员卡 ↗</a> 为准。
      </div>`
  }

  function closeTeam() {
    state.drawer.open = false
    els.overlay.hidden = true
    els.drawer.hidden = true
    // 清理拖拽残留，避免下次打开位置错乱
    els.drawer.classList.remove('dragging', 'closing')
    els.drawer.style.transform = ''
    popModal(els.drawer)
  }

  /* 手机端：底部弹层下拉手势关闭（跟手移动，过阈值/够快即关） */
  function setupDrawerDrag() {
    const isMobile = () => window.matchMedia('(max-width: 760px)').matches
    let drag = null

    const onStart = (e) => {
      if (!state.drawer.open || !isMobile()) return
      // 只响应单指，且从手柄/头部区域起手，避免干扰内容区滚动
      if (e.touches && e.touches.length !== 1) return
      const target = e.target
      if (!target.closest('.drawer-handle') && !target.closest('.drawer-head')) return
      if (target.closest('button, a, input, select, textarea')) return // 按钮点击不启动拖拽，避免吞掉 click
      const y = e.touches ? e.touches[0].clientY : e.clientY
      drag = { startY: y, lastY: y, lastT: Date.now(), dy: 0, velocity: 0 }
      els.drawer.classList.add('dragging')
      els.drawer.classList.remove('closing')
    }

    const onMove = (e) => {
      if (!drag) return
      const y = e.touches ? e.touches[0].clientY : e.clientY
      const now = Date.now()
      drag.dy = Math.max(0, y - drag.startY) // 只允许下拉
      const dt = now - drag.lastT
      if (dt > 0) drag.velocity = (y - drag.lastY) / dt // px/ms
      drag.lastY = y
      drag.lastT = now
      els.drawer.style.transform = `translateY(${drag.dy}px)`
      // 跟手时同步降低遮罩透明度，视觉反馈更自然
      const h = els.drawer.offsetHeight || 1
      els.overlay.style.opacity = String(Math.max(0, 1 - drag.dy / h))
    }

    const onEnd = () => {
      if (!drag) return
      const h = els.drawer.offsetHeight || 1
      const shouldClose = drag.dy > h * 0.32 || (drag.velocity > 0.5 && drag.dy > 50)
      els.drawer.classList.remove('dragging')
      els.overlay.style.opacity = ''
      if (shouldClose) {
        els.drawer.classList.add('closing')
        els.drawer.style.transform = ''
        closeTeam()
      } else {
        // 回弹
        els.drawer.style.transform = ''
      }
      drag = null
    }

    // 手柄与头部用 touch 事件（跟手）；鼠标事件便于桌面调试但不影响桌面抽屉
    const zone = els.drawer
    zone.addEventListener('touchstart', onStart, { passive: true })
    zone.addEventListener('touchmove', onMove, { passive: true })
    zone.addEventListener('touchend', onEnd)
    zone.addEventListener('touchcancel', onEnd)
  }

  /* ---------- 全局搜索 ---------- */
  function runGlobalSearch(raw) {
    const q = raw.trim().toLowerCase()
    els.searchClear.hidden = !raw.length
    if (!q) {
      state.searchResults = []
      state.searchActiveIdx = -1
      els.searchResults.hidden = true
      return
    }

    const teams = []
    const players = []
    for (const item of idx.searchItems) {
      if (!item.keyText.includes(q)) continue
      if (item.kind === 'team' && teams.length < 6) teams.push(item)
      else if (item.kind === 'player' && players.length < 10) players.push(item)
      if (teams.length >= 6 && players.length >= 10) break
    }

    state.searchResults = [...teams, ...players]
    state.searchActiveIdx = state.searchResults.length ? 0 : -1

    if (!state.searchResults.length) {
      els.searchResults.innerHTML = '<div class="search-empty">未找到匹配的球队或球员</div>'
      els.searchResults.hidden = false
      return
    }

    let flatIdx = 0
    const renderTeamItem = (it) => {
      const i = flatIdx++
      return `<div class="search-item ${i === state.searchActiveIdx ? 'active' : ''}" role="option" data-search-idx="${i}">
        ${it.logo ? `<img src="${esc(it.logo)}" alt="">` : '<span class="search-item-avatar">队</span>'}
        <div class="search-item-main">
          <div class="search-item-title">${esc(it.name)}</div>
          <div class="search-item-sub">${esc(it.en)}${it.rank ? ` · 第 ${it.rank} 名` : ''}</div>
        </div>
        <span class="search-item-tag">${esc(it.leagueName)}</span>
      </div>`
    }
    const renderPlayerItem = (it) => {
      const i = flatIdx++
      return `<div class="search-item ${i === state.searchActiveIdx ? 'active' : ''}" role="option" data-search-idx="${i}">
        <span class="search-item-avatar">${esc(it.jersey || POS_ZH[it.pos]?.[0] || '球')}</span>
        <div class="search-item-main">
          <div class="search-item-title">${esc(it.zh || it.name)}${it.zh ? ` <small style="font-weight:400;color:var(--ink-3)">${esc(it.name)}</small>` : ''}</div>
          <div class="search-item-sub">${esc(it.teamName)}${it.pos ? ` · ${POS_ZH[it.pos] || it.pos}` : ''}</div>
        </div>
        <span class="search-item-tag">${esc(it.leagueName)}</span>
      </div>`
    }

    els.searchResults.innerHTML =
      (teams.length ? `<div class="search-group-label">球队 (${teams.length})</div>${teams.map(renderTeamItem).join('')}` : '') +
      (players.length ? `<div class="search-group-label">球员 (${players.length})</div>${players.map(renderPlayerItem).join('')}` : '')
    els.searchResults.hidden = false
  }

  function pickSearchItem(item) {
    if (!item) return
    els.searchResults.hidden = true
    if (item.kind === 'team') {
      openTeam(item.teamId, item.leagueCode, null)
    } else {
      openTeam(item.teamId, item.leagueCode, item.playerId)
    }
  }

  /* ---------- 在线刷新（经 Worker 多源代理 + KV 缓存 + 防竞态） ---------- */
  const SOURCE_LABEL = {
    espn: 'ESPN',
    uefa: 'UEFA 官方',
    'api-football': 'API-Football',
    openfootball: 'OpenFootball 兜底',
    snapshot: 'R2 快照',
  }

  function normalizeClubKey(name) {
    return String(name || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\b(fc|afc|cf|sc|sv|ac|as|ss|us|rc|cd|ud|sd|rcd|real club|olympique de|olympique)\b/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
  }

  function mergeLiveEvents(leagueObj, rawEvents) {
    const teamByEn = new Map()
    const teamByNorm = new Map()
    const teamById = new Map()
    for (const t of leagueObj.teams) {
      if (t.en) {
        teamByEn.set(t.en.toLowerCase(), t)
        const nk = normalizeClubKey(t.en)
        if (nk) teamByNorm.set(nk, t)
      }
      if (t.id) teamById.set(String(t.id), t)
    }
    const normalizeTeam = (side) => {
      const low = String(side.en || '').toLowerCase()
      const alias = FALLBACK_NAME_ALIAS[low] || low
      const matched =
        teamById.get(String(side.id || '')) ||
        teamByEn.get(low) ||
        teamByEn.get(alias) ||
        teamByNorm.get(normalizeClubKey(side.en))
      return {
        id: matched?.id || side.id,
        name: matched?.name || side.en || '',
        en: side.en || matched?.en || '',
        abbr: side.abbr || matched?.abbr || '',
        logo: side.logo || matched?.logo || null,
        score: side.score ?? null,
        win: side.win ?? null,
      }
    }
    return rawEvents.map((ev) => ({
      ...ev,
      home: normalizeTeam(ev.home || {}),
      away: normalizeTeam(ev.away || {}),
    }))
  }

  function parseDirectEspnEvents(data, leagueCode) {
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
          score: hasScore && h.score != null && h.score !== '' ? Number(h.score) : null,
          win: played ? h.winner === true : null,
        },
        away: {
          id: a.team?.id,
          en: a.team?.displayName,
          abbr: a.team?.abbreviation,
          logo: a.team?.logo || a.team?.logos?.[0]?.href || null,
          score: hasScore && a.score != null && a.score !== '' ? Number(a.score) : null,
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

  function parseDirectEspnStandings(data) {
    const entries = data?.children?.[0]?.standings?.entries || []
    return entries.map((e, i) => {
      const stats = Array.isArray(e?.stats) ? e.stats : []
      const stat = (n) => stats.find((s) => s.name === n)?.value
      const statDisp = (n) => stats.find((s) => s.name === n)?.displayValue
      const t = e?.team || {}
      return {
        rank: Number(stat('rank') || i + 1),
        team: {
          id: String(t.id || ''),
          en: String(t.displayName || ''),
          abbr: String(t.abbreviation || ''),
          logo: t.logos?.[0]?.href || t.logo || null,
        },
        played: Number(stat('gamesPlayed') || 0),
        w: Number(stat('wins') || 0),
        d: Number(stat('ties') || 0),
        l: Number(stat('losses') || 0),
        gf: Number(stat('pointsFor') || 0),
        ga: Number(stat('pointsAgainst') || 0),
        gd: String(statDisp('pointDifferential') ?? '0'),
        pts: Number(stat('points') || 0),
      }
    }).sort((a, b) => a.rank - b.rank)
  }

  const FALLBACK_NAME_ALIAS = {
    // 欧冠 UEFA 官方缩写 -> ESPN 英文全名
    paris: 'paris saint-germain',
    'man city': 'manchester city',
    'b. dortmund': 'borussia dortmund',
    inter: 'internazionale',
    'bayern münchen': 'bayern munich',
    'fenerbahçe': 'fenerbahce',
    stuttgart: 'vfb stuttgart',
    atleti: 'atlético madrid',
    'atletico madrid': 'atlético madrid',
    'man utd': 'manchester united',
    'bodø/glimt': 'bodo/glimt',
    lask: 'lask linz',
    porto: 'fc porto',
    leipzig: 'rb leipzig',
    roma: 'as roma',
    shakhtar: 'shakhtar donetsk',
    viking: 'viking fk',
    psv: 'psv eindhoven',
    feyenoord: 'feyenoord rotterdam',
    sabah: 'sabah fk',
    'slavia praha': 'slavia prague',
    's. bratislava': 'slovan bratislava',
    // 欧联 UEFA 官方缩写 -> ESPN 英文全名
    bournemouth: 'afc bournemouth',
    'ferencváros': 'ferencvaros',
    leverkusen: 'bayer leverkusen',
    'union sg': 'union st.-gilloise',
    'beşiktaş': 'besiktas',
    'n.e.c.': 'nec nijmegen',
    hoffenheim: 'tsg hoffenheim',
    'gnk dinamo': 'dinamo zagreb',
    salzburg: 'rb salzburg',
    'viktoria plzeň': 'viktoria plzen',
    milan: 'ac milan',
    rennes: 'stade rennais',
    omonia: 'omonia nicosia',
    celje: 'nk celje',
    'sparta praha': 'sparta prague',
    jagiellonia: 'jagiellonia bialystok',
    'sturm graz': 'sk sturm graz',
    celta: 'celta vigo',
    'lillestrøm': 'lillestrom',
    'lech poznań': 'lech poznan',
    'h. beer-sheva': "hapoel be'er",
    spurs: 'tottenham hotspur',
  }

  function mergeLiveStandings(leagueObj, rawRows) {
    const teamByEn = new Map()
    const teamById = new Map()
    for (const t of leagueObj.teams) {
      if (t.en) teamByEn.set(t.en.toLowerCase(), t)
      if (t.id) teamById.set(String(t.id), t)
    }
    return rawRows.map((r) => {
      const en = r.team?.en || ''
      const low = en.toLowerCase()
      const alias = FALLBACK_NAME_ALIAS[low] || low
      const matched = teamById.get(String(r.team?.id || '')) || teamByEn.get(low) || teamByEn.get(alias)
      return {
        ...r,
        team: {
          id: matched?.id || r.team?.id || '',
          name: matched?.name || en,
          en: en || matched?.en || '',
          abbr: r.team?.abbr || matched?.abbr || '',
          logo: r.team?.logo || matched?.logo || null,
        },
      }
    })
  }

  function collectLeagueDateTokens(leagueObj, baseTokens) {
    const set = new Set(baseTokens)
    const now = Date.now()
    const minMs = now - 14 * 86400 * 1000
    const overdueCutoff = now - 90 * 60 * 1000
    const overdueDates = new Set()
    for (const f of leagueObj?.fixtures || []) {
      if (f.status === 'post' || !f.ko) continue
      const koMs = new Date(f.ko).getTime()
      if (koMs >= minMs && koMs <= overdueCutoff) {
        overdueDates.add(f.ko.slice(0, 10).replace(/-/g, ''))
      }
    }
    for (const d of [...overdueDates].sort().reverse()) {
      set.add(d)
    }
    return [...set].slice(0, 5)
  }

  async function tryLiveRefresh(manual = false) {
    if (!state.snapshot) return
    if (refreshController) refreshController.abort()
    refreshController = new AbortController()
    const seq = ++refreshSeq

    if (manual) els.refreshBtn.classList.add('spinning')

    const baseDate = state.view === 'day' ? state.date : todayInTz(state.tz)
    const prevYmd = shiftDate(baseDate, -1).replace(/-/g, '')
    const ymd = baseDate.replace(/-/g, '')
    const nextYmd = shiftDate(baseDate, 1).replace(/-/g, '')
    const dateTokens = state.view === 'day'
      ? (state.tz.startsWith('America/') ? `${ymd},${nextYmd}` : `${prevYmd},${ymd}`)
      : `current,${ymd},${prevYmd}`

    const targetLeagues = (state.league === 'all' || state.league === 'fav')
      ? state.snapshot.leagues
      : [getLeague()].filter(Boolean)

    try {
      const fetchJson = async (url) => {
        const { signal, cleanup } = createFetchSignal(refreshController.signal, 10000)
        try {
          const res = await fetch(url, { signal })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return await res.json()
        } finally {
          cleanup()
        }
      }

      const singleLeague = state.league !== 'all' && state.league !== 'fav' ? getLeague() : null
      const fetchLiveStandings = async (code) => {
        const workerSt = await fetchJson(`/api/live/standings?league=${encodeURIComponent(code)}`).catch(() => null)
        if (workerSt?.ok && !workerSt.degraded && Array.isArray(workerSt.standings) && workerSt.standings.length) {
          return { code, ok: true, source: workerSt.source || 'espn', standings: workerSt.standings }
        }
        const directRaw = await fetchJson(`${ESPN_V2}/${encodeURIComponent(code)}/standings`)
        const standings = parseDirectEspnStandings(directRaw)
        if (!standings.length) throw new Error('empty standings')
        return { code, ok: true, source: 'espn', standings }
      }
      const needAllStandings = !singleLeague && (!state.liveAt || manual)
      const baseTokenList = dateTokens.split(',').filter(Boolean)
      const [sbResults, stResults] = await Promise.all([
        Promise.allSettled(
          targetLeagues.map(async (l) => {
            const leagueTokens = collectLeagueDateTokens(l, baseTokenList)
            const leagueDatesParam = leagueTokens.join(',')
            const workerData = await fetchJson(`/api/live/scoreboard?league=${encodeURIComponent(l.code)}&dates=${encodeURIComponent(leagueDatesParam)}`).catch(() => null)
            // 若 Worker 命中实时上游（非降级），直接使用
            if (workerData?.ok && !workerData.degraded) {
              return { league: l, data: workerData }
            }
            // 若边缘节点被 ESPN 限制或已降级到 OpenFootball，优先在浏览器端尝试直连 ESPN CORS
            try {
              const payloads = await Promise.all(
                leagueTokens.map((tok) => fetchJson(tok === 'current' ? `${ESPN_SITE}/${l.code}/scoreboard` : `${ESPN_SITE}/${l.code}/scoreboard?dates=${tok}`)),
              )
              const evMap = new Map()
              for (const p of payloads) {
                for (const ev of parseDirectEspnEvents(p, l.code)) evMap.set(ev.id, ev)
              }
              return { league: l, data: { ok: true, source: 'espn', degraded: false, events: [...evMap.values()] } }
            } catch (_) {
              // 浏览器直连 ESPN 也失败时，才回退到 Worker 返回的 OpenFootball 降级兜底
              if (workerData?.ok && workerData.degraded) {
                return { league: l, data: workerData }
              }
              throw new Error('all scoreboard sources failed')
            }
          }),
        ),
        singleLeague
          ? Promise.allSettled([fetchLiveStandings(singleLeague.code)])
          : (needAllStandings
              ? Promise.allSettled(targetLeagues.map((l) => fetchLiveStandings(l.code)))
              : Promise.resolve([])),
      ])
      if (seq !== refreshSeq) return

      let updatedCount = 0
      let succeeded = false
      let anyFreshLive = false
      let anyDegraded = false
      let liveSource = null

      for (const r of sbResults) {
        if (r.status !== 'fulfilled') continue
        const { league: l, data } = r.value
        if (!data?.ok) continue
        succeeded = true
        if (data.degraded) anyDegraded = true
        else anyFreshLive = true
        if (!liveSource && data.source) liveSource = data.source
        if (!data.events?.length) continue
        const normalized = mergeLiveEvents(l, data.events)
        const byId = new Map(l.fixtures.map((f) => [f.id, f]))
        const byMatchKey = new Map()
        for (const f of l.fixtures) {
          const dKey = String(f.ko || '').slice(0, 10)
          if (dKey && f.home?.id && f.away?.id) {
            byMatchKey.set(`${dKey}:${f.home.id}:${f.away.id}`, f)
          }
        }
        for (const ev of normalized) {
          const dKey = String(ev.ko || '').slice(0, 10)
          const existing = byId.get(ev.id) || (dKey && ev.home?.id && ev.away?.id ? byMatchKey.get(`${dKey}:${ev.home.id}:${ev.away.id}`) : null)
          // 降级兜底绝不把已完场赛事覆盖回未开赛
          if (data.degraded && existing?.status === 'post' && ev.status !== 'post') continue
          if (existing && existing.id !== ev.id) {
            byId.set(existing.id, {
              ...existing,
              home: { ...existing.home, score: ev.home.score ?? existing.home.score, win: ev.home.win ?? existing.home.win },
              away: { ...existing.away, score: ev.away.score ?? existing.away.score, win: ev.away.win ?? existing.away.win },
              status: ev.status || existing.status,
              statusText: ev.statusText || existing.statusText,
              events: ev.events?.length ? ev.events : existing.events,
            })
          } else {
            byId.set(ev.id, {
              ...ev,
              events: ev.events?.length ? ev.events : existing?.events,
            })
          }
          updatedCount++
        }
        l.fixtures = [...byId.values()].sort((a, b) => a.ko.localeCompare(b.ko))
      }

      let standingsUpdated = false
      for (const sr of stResults) {
        if (sr.status !== 'fulfilled') continue
        const stData = sr.value
        if (!stData?.ok || !Array.isArray(stData.standings) || !stData.standings.length) continue
        const targetLg = getLeague(stData.code)
        if (!targetLg) continue
        succeeded = true
        anyFreshLive = true
        standingsUpdated = true
        if (!liveSource && stData.source) liveSource = stData.source
        targetLg.standings = mergeLiveStandings(targetLg, stData.standings)
      }

      if (succeeded) {
        // 首刷（此前从未取到实时数据）要保留入场动画，否则首屏静悄悄替换
        const firstLiveFetch = !state.liveAt
        state.live = anyFreshLive
        state.liveDegraded = !anyFreshLive && anyDegraded
        state.liveAt = new Date()
        state.liveSource = liveSource || 'espn'
        rebuildDataIndexes()
        renderTabs()
        // 后台轮询（非手动刷新、非首刷）不重播入场动画，避免整屏每 30 秒淡入一次
        state.silentRender = !manual && !firstLiveFetch
        try {
          renderFixtures()
          if (state.league !== 'all' || standingsUpdated) renderStandings()
        } finally {
          state.silentRender = false
        }
        updateBadge()
        if (!els.statusPopover.hidden) renderStatusPopover()
        if (manual) {
          const srcName = SOURCE_LABEL[state.liveSource] || state.liveSource
          showToast(
            state.liveDegraded
              ? `实时源暂不可用，已切换 ${srcName}（同步 ${updatedCount} 场）`
              : (updatedCount ? `已通过 ${srcName} 同步最新赛程（更新 ${updatedCount} 场）` : `已连接 ${srcName}，数据已是最新`),
          )
        }
      } else if (manual) {
        showToast('在线接口暂不可用，继续显示本地快照')
      }
    } catch (err) {
      if (err?.name === 'AbortError') return
      if (manual) showToast('在线接口暂不可用，继续显示本地快照')
    } finally {
      if (seq === refreshSeq) els.refreshBtn.classList.remove('spinning')
      scheduleLivePoll()
    }
  }

  function updateBadge() {
    const d = new Date(state.snapshot.generatedAt)
    const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    els.dataBadge.classList.toggle('is-live', state.live)
    els.dataBadge.classList.toggle('is-degraded', state.liveDegraded)
    const srcName = SOURCE_LABEL[state.liveSource] || 'ESPN'
    if (state.live && state.liveAt) {
      const ts = fmtTime(state.liveAt.toISOString(), state.tz)
      els.dataBadge.innerHTML = `在线同步 ${esc(ts)}<span class="badge-src"> · ${esc(srcName)}</span>`
      els.dataBadge.title = `点击查看数据新鲜度详情（当前已同步 ${srcName}，基础快照 ${ds}）`
    } else if (state.liveDegraded && state.liveAt) {
      const ts = fmtTime(state.liveAt.toISOString(), state.tz)
      els.dataBadge.innerHTML = `兜底模式 ${esc(ts)}<span class="badge-src"> · ${esc(srcName)}</span>`
      els.dataBadge.title = `实时源暂不可用，已切换 ${srcName}；点击查看详情`
    } else {
      els.dataBadge.innerHTML = `快照 ${esc(ds)}<span class="badge-src"> · ESPN</span>`
      els.dataBadge.title = `当前使用 ${ds} 生成的数据快照；点击查看新鲜度与多源状态`
    }
  }

  function renderStatusPopover() {
    const snapIso = state.snapshot?.generatedAt || null
    const st = state.sourcesStatus
    const modeLabel = state.live ? '实时同步' : (state.liveDegraded ? '降级兜底' : '静态快照')
    const modeCls = state.live ? 'ok' : (state.liveDegraded ? 'warn' : '')
    const activeSrc = SOURCE_LABEL[state.liveSource] || (state.live ? 'ESPN' : 'R2 快照')

    const snapSize = st?.snapshotLite?.sizeBytes
      ? fmtBytes(st.snapshotLite.sizeBytes)
      : (st?.snapshot?.sizeBytes ? fmtBytes(st.snapshot.sizeBytes) : '')
    const snapStorage = (st?.snapshotLite?.storage || st?.snapshot?.storage) === 'r2' ? 'R2 轻量' : 'Assets'
    const snapMeta = [snapStorage, snapSize].filter(Boolean).join(' · ')

    const cronLast = st?.cron?.lastRun
    const cronText = cronLast?.at
      ? `${cronLast.ok ? '成功' : '部分失败'} · ${esc(fmtRelativeAge(cronLast.at))}`
      : '每日 04:00 自动运行'
    const pollActive = hasActiveLiveMatch()
    const pollText = pollActive ? '进行中 · 每 60s 自动刷新' : '空闲待机（有进行中比赛自动开启）'

    const browserSyncText = state.liveAt
      ? `${fmtTime(state.liveAt.toISOString(), state.tz)} <span class="sp-v-sub">(${esc(fmtRelativeAge(state.liveAt.toISOString()))})</span>`
      : '<span class="sp-v-sub">尚未完成</span>'

    const edgeSync = st?.lastEdgeLiveSync
    const edgeSyncText = edgeSync?.at
      ? `${esc(SOURCE_LABEL[edgeSync.source] || edgeSync.source)} · ${esc(fmtRelativeAge(edgeSync.at))}`
      : (state.sourcesStatusLoading ? '<span class="sp-v-sub">检测中…</span>' : '<span class="sp-v-sub">暂无记录</span>')

    const ofAvail = Boolean(st?.openfootball?.available)
    const ofMeta = ofAvail
      ? `就绪 · ${fmtBytes(st.openfootball.sizeBytes)} · 五大联赛`
      : (state.sourcesStatusLoading ? '检测中…' : '未就绪')

    const apifbOn = Boolean(st?.fallbacks?.apiFootball)
    const apifbMeta = apifbOn
      ? `已启用 (${st.apifb?.usedToday ?? 0}/${st.apifb?.dailyCap ?? 90})`
      : '未配置 Key（可选）'

    els.statusPopover.innerHTML = `
      <div class="sp-head">
        <span class="sp-title">数据新鲜度与多源状态</span>
        <span class="sp-pill ${modeCls}">${esc(modeLabel)}</span>
      </div>
      <div class="sp-section">
        <div class="sp-section-title">当前状态</div>
        <div class="sp-kv-list">
          <div class="sp-kv"><span class="sp-k">生效数据源</span><span class="sp-v">${esc(activeSrc)}</span></div>
          <div class="sp-kv"><span class="sp-k">基础快照</span><span class="sp-v">${esc(fmtRelativeAge(snapIso))}${snapMeta ? ` <span class="sp-v-sub">(${esc(snapMeta)})</span>` : ''}</span></div>
          <div class="sp-kv"><span class="sp-k">浏览器同步</span><span class="sp-v">${browserSyncText}</span></div>
          <div class="sp-kv"><span class="sp-k">边缘节点同步</span><span class="sp-v">${edgeSyncText}</span></div>
          <div class="sp-kv"><span class="sp-k">定时任务 (Cron)</span><span class="sp-v">${cronText}</span></div>
          <div class="sp-kv"><span class="sp-k">实时轮询</span><span class="sp-v"><span class="sp-v-sub">${esc(pollText)}</span></span></div>
        </div>
      </div>
      <div class="sp-section">
        <div class="sp-section-title">多源降级链路</div>
        <div class="sp-chain">
          <div class="sp-src-row">
            <span class="sp-src-left"><span class="sp-dot ok"></span><span class="sp-src-name">ESPN 主源</span></span>
            <span class="sp-src-meta">边缘代理 + 浏览器直连</span>
          </div>
          <div class="sp-src-row">
            <span class="sp-src-left"><span class="sp-dot ok"></span><span class="sp-src-name">UEFA 官方积分</span></span>
            <span class="sp-src-meta">欧冠 / 欧联就绪</span>
          </div>
          <div class="sp-src-row">
            <span class="sp-src-left"><span class="sp-dot ${ofAvail ? 'ok' : 'warn'}"></span><span class="sp-src-name">OpenFootball R2 兜底</span></span>
            <span class="sp-src-meta">${esc(ofMeta)}</span>
          </div>
          <div class="sp-src-row">
            <span class="sp-src-left"><span class="sp-dot ok"></span><span class="sp-src-name">Wikidata 主帅校准</span></span>
            <span class="sp-src-meta">155 支球队已校准</span>
          </div>
          <div class="sp-src-row">
            <span class="sp-src-left"><span class="sp-dot ${apifbOn ? 'ok' : 'off'}"></span><span class="sp-src-name">API-Football 扩展</span></span>
            <span class="sp-src-meta">${esc(apifbMeta)}</span>
          </div>
        </div>
      </div>
      <div class="sp-section">
        <div class="sp-section-title">Cloudflare 存储绑定</div>
        <div class="sp-storage-tags">
          <span class="sp-tag ${st?.storage?.r2 ? 'on' : ''}">R2 对象存储 ${st?.storage?.r2 ? '✓' : '—'}</span>
          <span class="sp-tag ${st?.storage?.kv ? 'on' : ''}">KV 边缘缓存 ${st?.storage?.kv ? '✓' : '—'}</span>
          <span class="sp-tag ${st?.storage?.d1 ? 'on' : ''}">D1 数据库 ${st?.storage?.d1 ? '✓' : '按需'}</span>
        </div>
      </div>
      <div class="sp-foot">
        <button type="button" class="sp-btn primary" data-sp-action="refresh">立即刷新赛程</button>
        <button type="button" class="sp-btn" data-sp-action="recheck">重检状态</button>
        <button type="button" class="sp-btn" data-sp-action="sync">立即同步数据</button>
      </div>
    `
  }

  async function runManualSync(btn) {
    if (!state.auth?.user) {
      showToast('请先登录后再同步数据')
      openAuthModal('login')
      return
    }
    const oldText = btn.textContent
    btn.disabled = true
    btn.textContent = '同步中…'
    try {
      const { ok, status, data } = await apiFetch('/api/sync/run', {
        method: 'POST',
        body: '{}',
      })
      if (!ok || !data?.ok) throw new Error(data?.error || `HTTP ${status}`)
      const s = data.summary || {}
      const parts = []
      if (s.openfootball?.ok) parts.push(`赛程 ${s.openfootball.totalMatches} 场`)
      if (s.uefaStandings?.length) parts.push(`欧战积分 ${s.uefaStandings.length} 项`)
      showToast(parts.length ? `同步完成：${parts.join(' / ')}` : '同步完成（上游暂无更新）')
      await fetchSourcesStatus()
    } catch (err) {
      showToast(`同步失败：${err?.message || '未知错误'}`)
    } finally {
      btn.disabled = false
      btn.textContent = oldText
    }
  }

  async function fetchSourcesStatus() {
    state.sourcesStatusLoading = true
    if (!els.statusPopover.hidden) renderStatusPopover()
    try {
      const res = await fetch('/api/sources/status', { cache: 'no-store' })
      if (res.ok) state.sourcesStatus = await res.json()
    } catch (_) { /* 保持旧状态 */ }
    finally {
      state.sourcesStatusLoading = false
      if (!els.statusPopover.hidden) renderStatusPopover()
    }
  }

  function closeStatusPopover() {
    if (!els.statusPopover.hidden) {
      els.statusPopover.hidden = true
      els.dataBadge.setAttribute('aria-expanded', 'false')
    }
  }

  function toggleStatusPopover() {
    const willOpen = els.statusPopover.hidden
    if (!willOpen) {
      closeStatusPopover()
      return
    }
    els.statusPopover.hidden = false
    els.dataBadge.setAttribute('aria-expanded', 'true')
    renderStatusPopover()
    fetchSourcesStatus()
  }

  /* ---------- 移动端底部毛玻璃滑动 Dock ---------- */
  /* ---------- 资讯频道（新浪体育国际足球） ---------- */
  const NEWS_FILTER_RE = {
    'eng.1': /英超|阿森纳|曼城|曼联|利物浦|切尔西|热刺|纽卡|维拉|布莱顿|富勒姆|埃弗顿|水晶宫|伯恩茅斯|诺丁汉|西汉姆|狼队|桑德兰|利兹|伊镇|伊普斯维奇/,
    'esp.1': /西甲|皇马|皇家马德里|巴萨|巴塞罗那|马竞|马德里竞技|塞维利亚|毕尔巴鄂|皇家社会|贝蒂斯|黄潜|比利亚雷亚尔/,
    'ita.1': /意甲|国米|国际米兰|米兰|AC米兰|尤文|那不勒斯|罗马|拉齐奥|亚特兰大|佛罗伦萨|博洛尼亚|意超杯/,
    'ger.1': /德甲|拜仁|多特|勒沃库森|莱比锡|法兰克福|斯图加特|弗赖堡/,
    'fra.1': /法甲|巴黎|大巴黎|马赛|摩纳哥|里昂|里尔/,
    uefa: /欧冠|欧联|欧协|欧战/,
  }

  function formatNewsDate(item, relative = false) {
    const ms = item?.ctime ? item.ctime * 1000 : (item?.publishedAt ? new Date(item.publishedAt).getTime() : 0)
    if (!ms || !Number.isFinite(ms)) return ''
    if (relative) {
      const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
      if (diffSec < 3600) return `${Math.max(1, Math.floor(diffSec / 60))} 分钟前`
      if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`
      const days = Math.floor(diffSec / 86400)
      if (days <= 7) return `${days} 天前`
    }
    const d = new Date(ms)
    return `${d.getMonth() + 1}月${d.getDate()}日`
  }

  function getFilteredNews() {
    if (state.news.mode === 'transfer') return state.news.transferItems || []
    if (state.news.filter === 'ALL') return state.news.items
    const re = NEWS_FILTER_RE[state.news.filter]
    if (!re) return state.news.items
    return state.news.items.filter((it) => re.test(`${it.title} ${it.keywords || ''} ${it.intro || ''}`))
  }

  function setActivePage(page, { scrollTop = true } = {}) {
    const safePage = SUBPAGES.includes(page) ? page : 'home'
    state.page = safePage
    document.body.dataset.page = safePage === 'home' ? 'home' : 'news'
    if (els.newsView) els.newsView.hidden = !(safePage === 'news' || safePage === 'transfer')
    if (els.fifaView) els.fifaView.hidden = safePage !== 'fifa'
    if (els.nbaView) els.nbaView.hidden = safePage !== 'nba'
    if (els.topChannels) {
      els.topChannels.querySelectorAll('.top-chn').forEach((b) => {
        if (safePage === 'news') b.classList.toggle('active', b.dataset.jump === 'news')
        else if (safePage === 'transfer') b.classList.toggle('active', b.dataset.jump === 'transfer')
        else if (safePage === 'nba') b.classList.toggle('active', b.dataset.jump === 'nba')
        else if (safePage === 'fifa') b.classList.toggle('active', b.classList.contains('top-more-btn'))
        else if (state.league === 'fav') b.classList.toggle('active', b.dataset.jump === 'fav')
        else b.classList.toggle('active', b.dataset.jump === 'fixtures')
      })
    }
    if (els.mobileSportBar) {
      els.mobileSportBar.querySelectorAll('[data-sport-nav]').forEach((b) => {
        b.classList.toggle('active', b.dataset.sportNav === safePage)
      })
    }
    syncUrl()
    document.querySelectorAll('.subpage-tabs [data-subpage]').forEach((b) => {
      const active = b.dataset.subpage === safePage
      b.classList.toggle('active', active)
      b.setAttribute('aria-selected', String(active))
    })
    if (safePage === 'news' || safePage === 'transfer') {
      syncDockUI('news')
      state.news.mode = safePage
      if (els.newsView) els.newsView.dataset.newsMode = safePage
      if (els.newsViewTitle) els.newsViewTitle.textContent = safePage === 'transfer' ? '转会资讯' : '新闻资讯'
      if (els.newsFilters) els.newsFilters.hidden = safePage === 'transfer'
      if (safePage === 'transfer') {
        if (!state.news.transferLoaded) loadTransferNews()
        else renderNewsChannel()
      } else {
        if (!state.news.loadedOnce) loadNews(1)
        else renderNewsChannel()
      }
    }
    if (safePage === 'fifa') {
      syncDockUI('news')
      if (!state.fifa.loadedOnce) loadFifa()
      else renderFifa()
    }
    if (safePage === 'nba') {
      syncDockUI('nba')
      if (els.nbaDatePicker && state.nba.date) els.nbaDatePicker.value = state.nba.date
      if (!state.nba.loadedOnce) {
        state.nba.loadedOnce = true
        loadNbaScoreboard(state.nba.date)
        loadNbaStandings()
        loadNbaNews()
      } else {
        renderNbaView()
        loadNbaScoreboard(state.nba.date, { silent: true })
      }
    } else {
      stopNbaPoll()
    }
    if (scrollTop) window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  /* ---------- NBA 篮球频道 ---------- */
  function nbaTeamZh(team) {
    if (!team) return ''
    const abbr = String(team.abbr || '').toUpperCase()
    if (NBA_TEAM_ZH[abbr]) return NBA_TEAM_ZH[abbr]
    return team.short || team.name || abbr
  }

  function shiftIsoDate(iso, deltaDays) {
    const base = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : todayInTz(state.tz)
    const [y, m, d] = base.split('-').map(Number)
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
    return dt.toISOString().slice(0, 10)
  }

  function parseClientNbaScore(s) {
    if (s == null || s === '') return null
    const v = typeof s === 'object' ? (s.value ?? s.displayValue) : s
    if (v == null || v === '') return null
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }

  function normalizeClientNbaGames(data) {
    const games = []
    for (const ev of data?.events || []) {
      const c = ev?.competitions?.[0]
      if (!c) continue
      const st = c.status?.type || {}
      const parseSide = (side) => {
        if (!side) return null
        const t = side.team || {}
        const rec = side.records?.find((r) => r.type === 'total') || side.records?.[0]
        return {
          id: String(t.id || side.id || ''),
          abbr: String(t.abbreviation || ''),
          name: String(t.displayName || ''),
          short: String(t.shortDisplayName || t.name || ''),
          logo: t.logo || t.logos?.[0]?.href || '',
          score: parseClientNbaScore(side.score),
          win: Boolean(side.winner),
          record: String(rec?.summary || ''),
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

  function normalizeClientNbaStandings(data) {
    const east = []
    const west = []
    let season = ''
    for (const child of data?.children || []) {
      const label = `${child?.name || ''} ${child?.abbreviation || ''}`.toLowerCase()
      const target = /west/.test(label) ? west : (/east/.test(label) ? east : null)
      if (!target) continue
      if (!season && child?.standings?.seasonDisplayName) season = String(child.standings.seasonDisplayName)
      for (const entry of child?.standings?.entries || []) {
        const t = entry?.team || {}
        const stats = Array.isArray(entry?.stats) ? entry.stats : []
        const find = (name) => stats.find((s) => s.name === name || s.type === name || s.displayName === name)
        const pctRaw = find('winPercent')?.value
        const pct = Number.isFinite(Number(pctRaw))
          ? Number(pctRaw).toFixed(3).replace(/^0/, '')
          : String(find('winPercent')?.displayValue || '.000')
        target.push({
          seed: Number(find('playoffSeed')?.value ?? target.length + 1),
          id: String(t.id || ''),
          abbr: String(t.abbreviation || ''),
          name: String(t.displayName || ''),
          logo: t.logos?.[0]?.href || t.logo || '',
          w: Number(find('wins')?.value ?? 0),
          l: Number(find('losses')?.value ?? 0),
          pct,
          gb: String(find('gamesBehind')?.displayValue ?? '-'),
          streak: String(find('streak')?.displayValue ?? '-'),
          l10: String(find('Last Ten Games')?.displayValue ?? find('lastTen')?.displayValue ?? '-'),
          diff: String(find('pointDifferential')?.displayValue ?? '0'),
        })
      }
    }
    east.sort((a, b) => a.seed - b.seed)
    west.sort((a, b) => a.seed - b.seed)
    return { season, east, west }
  }

  function stopNbaPoll() {
    if (nbaPollTimer) {
      clearTimeout(nbaPollTimer)
      nbaPollTimer = null
    }
  }

  function scheduleNbaPoll() {
    stopNbaPoll()
    if (state.page !== 'nba' || document.hidden) return
    const now = Date.now()
    const isToday = state.nba.date === todayInTz(state.tz)
    const hasActive = (state.nba.games || []).some((g) => {
      if (g.status === 'in') return true
      if (g.status === 'pre' && g.ko) {
        const diff = new Date(g.ko).getTime() - now
        return diff <= 15 * 60 * 1000 && diff >= -3 * 3600 * 1000
      }
      return false
    })
    if (!isToday && !hasActive) return
    nbaPollTimer = setTimeout(() => {
      if (state.page === 'nba' && !document.hidden) {
        loadNbaScoreboard(state.nba.date, { silent: true })
      }
    }, NBA_POLL_MS)
  }

  function getEspnNbaDateCandidates(targetIso) {
    // ESPN NBA ?dates=YYYYMMDD 按美东时间（ET）分日；
    // 北京时间当天上午的比赛在美东通常属于前一日（dates=前一天）。
    if (String(state.tz || '').startsWith('America/')) return [targetIso]
    return [shiftIsoDate(targetIso, -1), targetIso]
  }

  async function fetchNbaScoreboardForEtDate(isoDate) {
    const ymd = isoDate.replace(/-/g, '')
    try {
      const res = await fetch(`${ESPN_NBA_SITE}/scoreboard?dates=${ymd}`, { cache: 'no-cache' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const raw = await res.json()
      return normalizeClientNbaGames(raw)
    } catch {
      const res2 = await fetch(`/api/nba/scoreboard?dates=${ymd}`, { cache: 'no-cache' })
      const data = await res2.json().catch(() => null)
      if (res2.ok && data?.ok && Array.isArray(data.games)) return data.games
      throw new Error(data?.error || `HTTP ${res2.status}`)
    }
  }

  async function loadNbaScoreboard(isoDate, { silent = false } = {}) {
    const targetIso = /^\d{4}-\d{2}-\d{2}$/.test(isoDate || '') ? isoDate : todayInTz(state.tz)
    state.nba.date = targetIso
    if (els.nbaDatePicker) els.nbaDatePicker.value = targetIso
    if (!silent) {
      state.nba.loadingGames = true
      state.nba.gamesError = null
      renderNbaGames()
    }
    try {
      const candidates = getEspnNbaDateCandidates(targetIso)
      const results = await Promise.allSettled(candidates.map((d) => fetchNbaScoreboardForEtDate(d)))
      const fulfilled = results.filter((r) => r.status === 'fulfilled')
      if (!fulfilled.length) {
        const firstErr = results.find((r) => r.status === 'rejected')?.reason
        throw firstErr || new Error('NBA 赛程加载失败')
      }
      const byId = new Map()
      for (const r of fulfilled) {
        for (const g of r.value || []) {
          if (g?.id) byId.set(g.id, g)
        }
      }
      // 严格按用户当前所选时区的自然日过滤，避免跨时区错位一天
      const games = [...byId.values()].filter((g) => !g.ko || dateInTz(g.ko, state.tz) === targetIso)
      state.nba.games = games
      state.nba.gamesError = null
      state.nba.updatedAt = new Date()
    } catch (err) {
      if (!silent || !state.nba.games.length) {
        state.nba.games = []
        state.nba.gamesError = err?.message || 'NBA 赛程加载失败'
      }
    } finally {
      state.nba.loadingGames = false
      renderNbaGames()
      scheduleNbaPoll()
    }
  }

  async function loadNbaStandings() {
    state.nba.loadingStandings = true
    state.nba.standingsError = null
    renderNbaStandings()
    try {
      let result = null
      try {
        const res = await fetch(`${ESPN_NBA_V2}/standings`, { cache: 'no-cache' })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const raw = await res.json()
        const parsed = normalizeClientNbaStandings(raw)
        if (parsed.east?.length || parsed.west?.length) result = parsed
      } catch { /* 直连失败时回退 Worker 缓存 */ }
      if (!result) {
        const res2 = await fetch('/api/nba/standings', { cache: 'no-cache' })
        const data = await res2.json().catch(() => null)
        if (res2.ok && data?.ok && (data.east?.length || data.west?.length)) {
          result = { season: data.season || '', east: data.east || [], west: data.west || [] }
        }
      }
      if (!result) throw new Error('NBA 战绩榜暂不可用')
      state.nba.standings = result
    } catch (err) {
      state.nba.standingsError = err?.message || 'NBA 战绩榜加载失败'
    } finally {
      state.nba.loadingStandings = false
      renderNbaStandings()
    }
  }

  async function loadNbaNews() {
    state.nba.loadingNews = true
    state.nba.newsError = null
    renderNbaNews()
    try {
      const res = await fetch('/api/news?cat=nba&page=1&limit=15', { cache: 'no-cache' })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      state.nba.news = Array.isArray(data.items) ? data.items : []
    } catch (err) {
      state.nba.newsError = err?.message || 'NBA 要闻加载失败'
    } finally {
      state.nba.loadingNews = false
      renderNbaNews()
    }
  }

  function renderNbaGames() {
    if (!els.nbaGamesList) return
    const games = state.nba.games || []
    const liveCount = games.filter((g) => g.status === 'in').length
    if (els.nbaHeroStats) {
      if (state.nba.loadingGames && !games.length) {
        els.nbaHeroStats.textContent = '加载赛程中…'
      } else {
        els.nbaHeroStats.innerHTML = `<span class="nba-stat-chip${liveCount ? ' is-live' : ''}">${liveCount ? '<span class="hero-pulse-dot"></span>' : ''}直播 <strong>${liveCount}</strong></span><span class="nba-stat-sep">·</span><span class="nba-stat-chip">当日 <strong>${games.length}</strong> 场</span>`
      }
    }
    if (els.nbaGamesMeta) {
      if (state.nba.loadingGames) {
        els.nbaGamesMeta.textContent = '同步中…'
      } else {
        const parts = [state.nba.date || '', `${games.length} 场比赛`]
        if (liveCount > 0) parts.push(`直播中 ${liveCount} 场`)
        if (state.nba.updatedAt) parts.push(`${fmtTime(state.nba.updatedAt.toISOString(), state.tz)} 同步`)
        els.nbaGamesMeta.textContent = parts.filter(Boolean).join(' · ')
      }
    }

    if (state.nba.loadingGames && !games.length) {
      els.nbaGamesList.innerHTML = '<div class="nba-skel-card"></div><div class="nba-skel-card"></div><div class="nba-skel-card"></div><div class="nba-skel-card"></div>'
      return
    }
    if (!games.length) {
      if (state.nba.gamesError) {
        els.nbaGamesList.innerHTML = `<div class="empty nba-empty-full"><div class="empty-icon">🏀</div><div class="empty-text">${esc(state.nba.gamesError)}</div><div class="empty-actions"><button type="button" class="empty-cta" id="nbaGamesRetry">重试加载</button></div></div>`
        $('nbaGamesRetry')?.addEventListener('click', () => loadNbaScoreboard(state.nba.date))
      } else {
        els.nbaGamesList.innerHTML = '<div class="empty nba-empty-full"><div class="empty-icon">📅</div><div class="empty-text">这一天暂无 NBA 赛程，试试切换前一天或后一天。</div></div>'
      }
      return
    }

    const sorted = [...games].sort((a, b) => {
      const ord = { in: 0, pre: 1, post: 2 }
      const d = (ord[a.status] ?? 9) - (ord[b.status] ?? 9)
      if (d !== 0) return d
      return String(a.ko).localeCompare(String(b.ko))
    })

    els.nbaGamesList.innerHTML = sorted.map((g) => {
      const isLive = g.status === 'in'
      const isPost = g.status === 'post'
      const showScore = (isLive || isPost) && g.home.score != null && g.away.score != null
      const timeStr = g.ko ? fmtTime(g.ko, state.tz) : ''
      let badgeHtml = ''
      if (isLive) {
        let liveLabel
        if (/halftime/i.test(g.statusText)) {
          liveLabel = '中场休息'
        } else if (/end of/i.test(g.statusText)) {
          liveLabel = g.period > 4 ? `加时${g.period - 4}完` : `第${g.period}节完`
        } else {
          const pTxt = g.period > 4 ? `加时${g.period - 4}` : (g.period ? `第${g.period}节` : '直播中')
          liveLabel = `${pTxt}${g.clock ? ` ${g.clock}` : ''}`
        }
        badgeHtml = `<span class="nba-badge is-live"><span class="status-dot"></span>${esc(liveLabel)}</span>`
      } else if (isPost) {
        badgeHtml = `<span class="nba-badge is-post">${esc(/ot/i.test(g.statusText) ? '完场(加时)' : '已完场')}</span>`
      } else {
        badgeHtml = `<span class="nba-badge is-pre">${esc(timeStr || '未开赛')}</span>`
      }

      const teamRow = (side, isHome) => {
        const zh = nbaTeamZh(side)
        const cls = isPost && side.win ? ' is-win' : (isPost && !side.win ? ' is-lose' : '')
        const logoHtml = side.logo
          ? `<img class="nba-team-logo" src="${esc(side.logo)}" alt="" loading="lazy" data-fallback="${esc(zh)}">`
          : `<span class="nba-team-logo team-logo-fallback">${esc(zh.slice(0, 1))}</span>`
        return `<div class="nba-team-row${cls}">
          <div class="nba-team-info">
            ${logoHtml}
            <div class="nba-team-names">
              <span class="nba-team-zh">${esc(zh)}${isHome ? '<span class="nba-home-tag">主</span>' : ''}</span>
              <span class="nba-team-sub">${esc(side.abbr)}${side.record ? ` · ${esc(side.record)}` : ''}</span>
            </div>
          </div>
          <span class="nba-score${isLive ? ' is-live' : ''}">${showScore ? esc(side.score) : '–'}</span>
        </div>`
      }

      const maxQ = Math.max(g.away.linescores?.length || 0, g.home.linescores?.length || 0)
      let linesHtml = ''
      if (showScore && maxQ > 0) {
        const headers = Array.from({ length: maxQ }, (_, i) => (i < 4 ? `Q${i + 1}` : `OT${i - 3}`))
        linesHtml = `<div class="nba-linescores">
          <div class="nba-ls-row is-head"><span></span>${headers.map((h) => `<span>${h}</span>`).join('')}</div>
          <div class="nba-ls-row"><span>${esc(g.away.abbr)}</span>${headers.map((_, i) => `<span>${g.away.linescores?.[i] ?? '-'}</span>`).join('')}</div>
          <div class="nba-ls-row"><span>${esc(g.home.abbr)}</span>${headers.map((_, i) => `<span>${g.home.linescores?.[i] ?? '-'}</span>`).join('')}</div>
        </div>`
      }

      const usTv = (g.broadcasts || []).slice(0, 2).map((b) => `<span class="nba-tv-chip is-us">${esc(b)}</span>`).join('')
      return `<article class="nba-game-card${isLive ? ' is-live' : ''}">
        <div class="nba-game-head">
          ${badgeHtml}
          <span class="nba-game-venue">${esc(g.venue || '')}</span>
        </div>
        <div class="nba-game-body">
          ${teamRow(g.away, false)}
          ${teamRow(g.home, true)}
        </div>
        ${linesHtml}
        <div class="nba-game-foot">
          <div class="nba-tv-list">
            <a class="nba-tv-chip is-tencent" href="https://sports.qq.com/nba/" target="_blank" rel="noopener noreferrer">腾讯体育</a>
            ${usTv}
          </div>
        </div>
      </article>`
    }).join('')
  }

  function renderNbaStandings() {
    if (!els.nbaStandingsBody) return
    const conf = state.nba.conf === 'east' ? 'east' : 'west'
    if (els.nbaConfTabs) {
      els.nbaConfTabs.querySelectorAll('[data-nba-conf]').forEach((b) => {
        const active = b.dataset.nbaConf === conf
        b.classList.toggle('active', active)
        b.setAttribute('aria-selected', String(active))
      })
    }
    if (els.nbaStandingsSeason) {
      els.nbaStandingsSeason.textContent = state.nba.standings.season || '常规赛'
    }
    const rows = state.nba.standings[conf] || []
    if (!rows.length) {
      const msg = state.nba.loadingStandings
        ? '战绩榜加载中…'
        : (state.nba.standingsError || '暂无战绩数据')
      els.nbaStandingsBody.innerHTML = `<tr><td colspan="8" class="nba-empty-cell">${esc(msg)}</td></tr>`
      return
    }
    els.nbaStandingsBody.innerHTML = rows.map((r) => {
      const zoneCls = r.seed <= 6 ? 'zone-playoff-in' : (r.seed <= 10 ? 'zone-playin' : '')
      const streakCls = /^W/i.test(r.streak) ? 'is-win' : (/^L/i.test(r.streak) ? 'is-loss' : '')
      const diffVal = String(r.diff || '0')
      const diffCls = diffVal.startsWith('+') ? 'is-pos' : (diffVal.startsWith('-') ? 'is-neg' : '')
      const zh = nbaTeamZh(r)
      const logoHtml = r.logo
        ? `<img class="nba-st-logo" src="${esc(r.logo)}" alt="" loading="lazy" data-fallback="${esc(zh)}">`
        : `<span class="nba-st-logo team-logo-fallback">${esc(zh.slice(0, 1))}</span>`
      return `<tr class="${zoneCls}">
        <td class="nba-st-seed">${r.seed}</td>
        <td class="nba-st-team">${logoHtml}<span class="nba-st-name">${esc(zh)}</span><span class="nba-st-abbr">${esc(r.abbr)}</span></td>
        <td class="nba-st-num">${r.w}-${r.l}</td>
        <td class="nba-st-num">${esc(r.pct)}</td>
        <td class="nba-st-num">${esc(r.gb)}</td>
        <td class="nba-st-num nba-col-hide-sm">${esc(r.l10)}</td>
        <td><span class="nba-streak ${streakCls}">${esc(r.streak)}</span></td>
        <td class="nba-st-num nba-col-hide-sm ${diffCls}">${esc(diffVal)}</td>
      </tr>`
    }).join('')
  }

  function renderNbaNews() {
    if (!els.nbaNewsList) return
    const items = state.nba.news || []
    if (!items.length) {
      if (state.nba.loadingNews) {
        els.nbaNewsList.innerHTML = '<div class="news-skel-mini"></div><div class="news-skel-mini"></div><div class="news-skel-mini"></div><div class="news-skel-mini"></div>'
      } else {
        els.nbaNewsList.innerHTML = `<div class="side-news-empty">${esc(state.nba.newsError || '暂无 NBA 要闻')}</div>`
      }
      return
    }
    const imgFreq = new Map()
    for (const it of items.slice(0, 10)) {
      if (it.image) imgFreq.set(it.image, (imgFreq.get(it.image) || 0) + 1)
    }
    const usableImg = (it) => {
      if (!it?.image) return ''
      if (/0bd3-48dbe38065ebb28fb781fd947196feeb/.test(it.image)) return ''
      if ((imgFreq.get(it.image) || 0) >= 3) return ''
      return it.image
    }
    const visible = items.slice(0, 10)
    const [lead, ...rest] = visible
    const leadDate = formatNewsDate(lead, true)
    const leadImg = usableImg(lead)
    const leadHtml = leadImg
      ? `<button type="button" class="side-news-lead" data-news-id="${esc(lead.id)}">
          <img src="${esc(leadImg)}" alt="" loading="lazy" data-news-img="1">
          <div class="side-news-scrim">
            <div class="side-news-lead-title">${esc(lead.title)}</div>
            <div class="side-news-lead-meta">NBA · ${esc(leadDate || '新浪体育')}</div>
          </div>
        </button>`
      : `<button type="button" class="nba-news-lead-card" data-news-id="${esc(lead.id)}">
          <span class="nba-news-kicker">🔥 热点头条</span>
          <div class="nba-news-lead-title">${esc(lead.title)}</div>
          <div class="nba-news-lead-meta">${esc(lead.source || '新浪体育 · NBA')}${leadDate ? ` · ${esc(leadDate)}` : ''}</div>
        </button>`
    const restHtml = rest.map((it, i) => {
      const dt = formatNewsDate(it, true)
      const img = usableImg(it)
      return `<button type="button" class="side-news-row nba-news-row" data-news-id="${esc(it.id)}">
        ${!img ? `<span class="nba-news-idx${i < 2 ? ' is-hot' : ''}">${String(i + 2).padStart(2, '0')}</span>` : ''}
        <div class="side-news-row-body">
          <div class="side-news-row-title">${esc(it.title)}</div>
          <div class="side-news-row-meta">${esc(dt || '新浪体育')}</div>
        </div>
        ${img ? `<img class="side-news-row-thumb" src="${esc(img)}" alt="" loading="lazy" data-news-img="1">` : ''}
      </button>`
    }).join('')
    els.nbaNewsList.innerHTML = leadHtml + restHtml
  }

  function renderNbaView() {
    renderNbaGames()
    renderNbaStandings()
    renderNbaNews()
  }

  const FIFA_ZH_SPECIAL = { ESP: '西班牙', ARG: '阿根廷', FRA: '法国', ENG: '英格兰', POR: '葡萄牙', BRA: '巴西', MAR: '摩洛哥', BEL: '比利时', NED: '荷兰', COL: '哥伦比亚', GER: '德国', SUI: '瑞士', MEX: '墨西哥', ITA: '意大利', CRO: '克罗地亚', USA: '美国', JPN: '日本', SEN: '塞内加尔', NOR: '挪威', URU: '乌拉圭', DEN: '丹麦', AUT: '奥地利', IRN: '伊朗', ECU: '厄瓜多尔', CAN: '加拿大', EGY: '埃及', AUS: '澳大利亚', CIV: '科特迪瓦', NGA: '尼日利亚', KOR: '韩国', PAR: '巴拉圭', ALG: '阿尔及利亚', TUR: '土耳其', SWE: '瑞典', RUS: '俄罗斯', UKR: '乌克兰', HUN: '匈牙利', POL: '波兰', COD: '刚果民主共和国', GRE: '希腊', WAL: '威尔士', CMR: '喀麦隆', MLI: '马里', SCO: '苏格兰', PAN: '巴拿马', SRB: '塞尔维亚', SVK: '斯洛伐克', RSA: '南非', SVN: '斯洛文尼亚', VEN: '委内瑞拉', CHI: '智利', PER: '秘鲁', CZE: '捷克', KSA: '沙特阿拉伯', CRC: '哥斯达黎加', IRL: '爱尔兰', BIH: '波斯尼亚和黑塞哥维那', ROU: '罗马尼亚', BFA: '布基纳法索', UZB: '乌兹别克斯坦', QAT: '卡塔尔', IRQ: '伊拉克', NIR: '北爱尔兰', TUN: '突尼斯', ALB: '阿尔巴尼亚', UAE: '阿联酋', JAM: '牙买加', HON: '洪都拉斯', GHA: '加纳', ISL: '冰岛', CPV: '佛得角', JOR: '约旦', MKD: '北马其顿', GEO: '格鲁吉亚', FIN: '芬兰', ISR: '以色列', MNE: '黑山', KOS: '科索沃', BOL: '玻利维亚', GUI: '几内亚', CUW: '库拉索', OMA: '阿曼', ANG: '安哥拉', NZL: '新西兰', BEN: '贝宁', HAI: '海地', GAB: '加蓬', SYR: '叙利亚', UGA: '乌干达', THA: '泰国', ZAM: '赞比亚', PLE: '巴勒斯坦', BUL: '保加利亚', BLR: '白俄罗斯', CHN: '中国', BHR: '巴林', GUA: '危地马拉', MOZ: '莫桑比克', VIE: '越南', TJK: '塔吉克斯坦', SLV: '萨尔瓦多', KGZ: '吉尔吉斯斯坦', LUX: '卢森堡', TRI: '特立尼达和多巴哥', COM: '科摩罗', LBY: '利比亚', GAM: '冈比亚', EQG: '赤道几内亚', MAD: '马达加斯加', ARM: '亚美尼亚', LBN: '黎巴嫩', TAN: '坦桑尼亚', TOG: '多哥', NIG: '尼日尔', KEN: '肯尼亚', IDN: '印度尼西亚', EST: '爱沙尼亚', MTN: '毛里塔尼亚', KAZ: '哈萨克斯坦', GNB: '几内亚比绍', PRK: '朝鲜', SDN: '苏丹', FRO: '法罗群岛', AZE: '阿塞拜疆', RWA: '卢旺达', ZIM: '津巴布韦', CYP: '塞浦路斯', SUR: '苏里南', NAM: '纳米比亚', MWI: '马拉维', SLE: '塞拉利昂', NCA: '尼加拉瓜', MAS: '马来西亚', KUW: '科威特', PHI: '菲律宾', DOM: '多米尼加', CGO: '刚果共和国', BDI: '布隆迪', BOT: '博茨瓦纳', GUY: '圭亚那', IND: '印度', TKM: '土库曼斯坦', LBR: '利比里亚', ETH: '埃塞俄比亚', LVA: '拉脱维亚', LTU: '立陶宛', LES: '莱索托', YEM: '也门', SGP: '新加坡', CTA: '中非共和国', SOL: '所罗门群岛', HKG: '中国香港', FIJ: '斐济', SKN: '圣基茨和尼维斯', PUR: '波多黎各', NCL: '新喀里多尼亚', MDA: '摩尔多瓦', TAH: '塔希提', MYA: '缅甸', VAN: '瓦努阿图', MLT: '马耳他', CUB: '古巴', LCA: '圣卢西亚', ATG: '安提瓜和巴布达', VIN: '圣文森特和格林纳丁斯', SWZ: '埃斯瓦蒂尼', PNG: '巴布亚新几内亚', GRN: '格林纳达', AFG: '阿富汗', SSD: '南苏丹', BER: '百慕大', MDV: '马尔代夫', AND: '安道尔', BRB: '巴巴多斯', MSR: '蒙特塞拉特', CAM: '柬埔寨', TPE: '中华台北', NEP: '尼泊尔', MRI: '毛里求斯', CHA: '乍得', BLZ: '伯利兹', BAN: '孟加拉国', ARU: '阿鲁巴', DMA: '多米尼克', SRI: '斯里兰卡', LAO: '老挝', COK: '库克群岛', SAM: '萨摩亚', MNG: '蒙古', ASA: '美属萨摩亚', BHU: '不丹', MAC: '中国澳门', STP: '圣多美和普林西比', DJI: '吉布提', BRU: '文莱', PAK: '巴基斯坦', TGA: '汤加', SOM: '索马里', GIB: '直布罗陀', CAY: '开曼群岛', TLS: '东帝汶', GUM: '关岛', TCA: '特克斯和凯科斯群岛', SEY: '塞舌尔', VIR: '美属维尔京群岛', LIE: '列支敦士登', BAH: '巴哈马', VGB: '英属维尔京群岛', AIA: '安圭拉', SMR: '圣马力诺' }
  const fifaRegionNames = (() => { try { return new Intl.DisplayNames(['zh-CN'], { type: 'region' }) } catch { return null } })()
  function fifaTeamZh(it) {
    if (FIFA_ZH_SPECIAL[it.code]) return FIFA_ZH_SPECIAL[it.code]
    try { return fifaRegionNames?.of(it.code) || it.name } catch { return it.name }
  }

  async function loadFifa() {
    if (state.fifa.loading) return
    state.fifa.loading = true
    state.fifa.error = null
    renderFifa()
    try {
      for (let i = 0; i < 16; i++) {
        const res = await fetch('/api/fifa-ranking', { cache: 'no-cache' })
        const data = await res.json().catch(() => null)
        if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`)
        state.fifa.items = Array.isArray(data.items) ? data.items : []
        state.fifa.updatedAt = data.updatedAt || null
        state.fifa.complete = Boolean(data.complete)
        state.fifa.loadedOnce = true
        renderFifa()
        if (state.fifa.complete) break
        await new Promise((r) => setTimeout(r, 1500))
      }
    } catch (err) {
      state.fifa.error = err?.message || 'FIFA 排名加载失败'
    } finally {
      state.fifa.loading = false
      renderFifa()
    }
  }

  function renderFifa() {
    if (!els.fifaList) return
    if (els.fifaMeta) {
      const d = state.fifa.updatedAt ? String(state.fifa.updatedAt).slice(0, 10) : ''
      els.fifaMeta.textContent = `男子国家队 · FIFA 官方${d ? ` · ${d} 发布` : ''}${state.fifa.complete ? '' : ' · 汇总中…'}`
    }
    if (!state.fifa.items.length) {
      els.fifaList.innerHTML = state.fifa.error
        ? `<div class="empty"><div class="empty-icon">🏆</div><div class="empty-text">${esc(state.fifa.error)}</div><div class="empty-actions"><button type="button" class="empty-cta" id="fifaRetryBtn">重试加载</button></div></div>`
        : '<div class="news-skel-row"></div><div class="news-skel-row"></div><div class="news-skel-row"></div>'
      $('fifaRetryBtn')?.addEventListener('click', () => loadFifa())
      return
    }
    els.fifaList.innerHTML = state.fifa.items.map((it) => {
      const move = (it.prevRank != null) ? it.prevRank - it.rank : 0
      const moveHtml = move > 0 ? `<span class="fifa-move up">▲ ${move}</span>`
        : move < 0 ? `<span class="fifa-move down">▼ ${-move}</span>`
        : '<span class="fifa-move flat">—</span>'
      const formHtml = (it.form && it.form.length)
        ? it.form.map((f) => `<span class="fifa-form-dot ${f === 'W' ? 'w' : f === 'L' ? 'l' : 'd'}" title="${f === 'W' ? '胜' : f === 'L' ? '负' : '平'}">${f === 'W' ? '胜' : f === 'L' ? '负' : '平'}</span>`).join('')
        : '<span class="fifa-form-none">—</span>'
      const lastHtml = it.lastMatch
        ? `<span class="fifa-last">${it.lastMatch.gf} - ${it.lastMatch.ga} vs ${esc(FIFA_ZH_SPECIAL[it.lastMatch.opp] || it.lastMatch.opp)}</span>`
        : ''
      return `<div class="fifa-row${it.code === 'CHN' ? ' is-chn' : ''}">
        <span class="fifa-rank${it.rank <= 3 ? ' is-top' : ''}">${it.rank}</span>
        <span class="fifa-team"><img class="fifa-flag" src="https://api.fifa.com/api/v3/picture/flags-sq-3/${esc(it.code)}" alt="" loading="lazy" data-news-img="1">${esc(fifaTeamZh(it))}<span class="fifa-code">${esc(it.code)}</span></span>
        <span class="fifa-form">${formHtml}${lastHtml}</span>
        <span class="fifa-points fifa-col-r">${it.points != null ? it.points : '-'}</span>
        ${moveHtml}
      </div>`
    }).join('')
  }

  async function loadTransferNews({ force = false } = {}) {
    if (state.news.transferLoading) return
    if (!force && state.news.transferLoaded) {
      renderNewsChannel()
      return
    }
    state.news.transferLoading = true
    state.news.transferError = null
    if (force) state.news.transferItems = []
    if (state.page === 'transfer' && els.newsFeed && !state.news.transferItems.length) {
      els.newsFeed.innerHTML = '<div class="news-skel-hero"></div><div class="news-skel-row"></div><div class="news-skel-row"></div><div class="news-skel-row"></div>'
    }
    try {
      const { signal, cleanup } = createFetchSignal(new AbortController().signal, 12000)
      let res
      try {
        res = await fetch('/api/news?cat=transfer', { signal })
      } finally {
        cleanup()
      }
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      state.news.transferItems = Array.isArray(data.items) ? data.items : []
      state.news.transferLoaded = true
    } catch (err) {
      state.news.transferError = err?.message || '转会资讯加载失败'
    } finally {
      state.news.transferLoading = false
      if (state.page === 'transfer') renderNewsChannel()
    }
  }

  async function loadNews(page = 1, { reset = false } = {}) {
    if (state.news.loading) return
    state.news.loading = true
    state.news.error = null
    if (reset) {
      state.news.items = []
      state.news.page = 0
      state.news.hasMore = true
    }
    if (state.news.mode === 'news' && els.newsLoadMore) {
      els.newsLoadMore.disabled = true
      els.newsLoadMore.textContent = '加载中…'
    }
    if (state.page === 'news' && !state.news.items.length && els.newsFeed) {
      els.newsFeed.innerHTML = '<div class="news-skel-hero"></div><div class="news-skel-row"></div><div class="news-skel-row"></div><div class="news-skel-row"></div>'
    }
    try {
      const { signal, cleanup } = createFetchSignal(new AbortController().signal, 10000)
      let res
      try {
        res = await fetch(`/api/news?page=${page}&limit=20`, { signal })
      } finally {
        cleanup()
      }
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      const incoming = Array.isArray(data.items) ? data.items : []
      const seen = new Set(state.news.items.map((x) => x.id))
      for (const it of incoming) {
        if (!seen.has(it.id)) {
          seen.add(it.id)
          state.news.items.push(it)
        }
      }
      state.news.page = page
      state.news.hasMore = Boolean(data.hasMore)
      state.news.loadedOnce = true
    } catch (err) {
      state.news.error = err?.message || '资讯加载失败'
    } finally {
      state.news.loading = false
      if (state.page === 'news') renderNewsChannel()
      renderSideNews()
    }
  }

  function renderNewsChannel() {
    if (!els.newsFeed) return
    const isTransfer = state.news.mode === 'transfer'
    const isLoading = isTransfer ? state.news.transferLoading : state.news.loading
    const errMsg = isTransfer ? state.news.transferError : state.news.error
    if (els.newsFilters) {
      els.newsFilters.querySelectorAll('[data-news-filter]').forEach((b) => {
        b.classList.toggle('active', b.dataset.newsFilter === state.news.filter)
      })
    }
    const list = getFilteredNews()
    if (els.newsCountMeta) {
      if (isTransfer) {
        els.newsCountMeta.textContent = isLoading ? '筛选中…' : `共 ${list.length} 条 · 转会相关`
      } else if (state.news.items.length) {
        els.newsCountMeta.textContent = state.news.filter === 'ALL'
          ? `共 ${state.news.items.length} 条 · 可续载`
          : `筛选 ${list.length} / ${state.news.items.length} 条`
      } else {
        els.newsCountMeta.textContent = '可续载'
      }
    }

    if (!list.length) {
      if (isLoading) {
        els.newsFeed.innerHTML = '<div class="news-skel-hero"></div><div class="news-skel-row"></div><div class="news-skel-row"></div><div class="news-skel-row"></div>'
      } else if (errMsg) {
        els.newsFeed.innerHTML = `<div class="empty"><div class="empty-icon">📰</div><div class="empty-text">${esc(errMsg)}</div><div class="empty-actions"><button type="button" class="empty-cta" id="newsRetryBtn">重试加载</button></div></div>`
        $('newsRetryBtn')?.addEventListener('click', () => (isTransfer ? loadTransferNews({ force: true }) : loadNews(1, { reset: true })))
      } else {
        els.newsFeed.innerHTML = `<div class="empty"><div class="empty-icon">🔍</div><div class="empty-text">${isTransfer ? '近期资讯中暂无转会相关条目，稍后再来看看。' : '当前已加载的资讯中暂无该联赛条目，可点击下方「展开更多」继续拉取。'}</div></div>`
      }
    } else {
      const [lead, ...rest] = list
      const leadDate = formatNewsDate(lead, false)
      const leadImg = lead.image
        ? `<div class="news-hero-thumb"><img src="${esc(lead.image)}" alt="" loading="lazy" data-news-img="1"></div>`
        : ''
      const heroHtml = `<button type="button" class="news-hero-card" data-news-id="${esc(lead.id)}">
        ${leadImg}
        <div class="news-hero-meta-row">
          <div class="news-hero-text">
            <h3 class="news-hero-title">${esc(lead.title)}</h3>
            ${lead.intro ? `<p class="news-hero-intro">${esc(lead.intro)}</p>` : ''}
            <div class="news-item-meta">${esc(lead.source || '新浪体育')}${leadDate ? ` · ${esc(leadDate)}` : ''}</div>
          </div>
          <span class="news-arrow" aria-hidden="true">→</span>
        </div>
      </button>`

      const rowsHtml = rest.map((it) => {
        const dt = formatNewsDate(it, false)
        const thumb = it.image
          ? `<img class="news-row-thumb" src="${esc(it.image)}" alt="" loading="lazy" data-news-img="1">`
          : `<span class="news-row-thumb news-row-thumb--empty" aria-hidden="true">📰</span>`
        return `<button type="button" class="news-row" data-news-id="${esc(it.id)}">
          <div class="news-row-thumb-wrap">${thumb}</div>
          <div class="news-row-body">
            <div class="news-row-title">${esc(it.title)}</div>
            <div class="news-item-meta">${esc(it.source || '新浪体育')}${dt ? ` · ${esc(dt)}` : ''}</div>
          </div>
          <span class="news-arrow" aria-hidden="true">→</span>
        </button>`
      }).join('')

      els.newsFeed.innerHTML = heroHtml + `<div class="news-list">${rowsHtml}</div>`
    }

    if (els.newsLoadMore && els.newsLoadMoreWrap) {
      els.newsLoadMoreWrap.hidden = state.news.mode === 'transfer' || (!state.news.loadedOnce && !state.news.loading)
      els.newsLoadMore.disabled = state.news.loading || !state.news.hasMore
      els.newsLoadMore.textContent = state.news.loading
        ? '加载中…'
        : (state.news.hasMore ? '展开更多' : '已加载全部')
    }
  }

  function renderSideNews() {
    if (!els.sideNewsList) return
    const list = state.news.items.slice(0, 4)
    if (!list.length) {
      if (state.news.loading) {
        els.sideNewsList.innerHTML = '<div class="news-skel-mini"></div><div class="news-skel-mini"></div><div class="news-skel-mini"></div>'
      } else {
        els.sideNewsList.innerHTML = '<div class="side-news-empty">暂无资讯，点击右上角进入频道重试</div>'
      }
      return
    }
    const [lead, ...rest] = list
    const leadDate = formatNewsDate(lead, true)
    const leadHtml = lead.image
      ? `<button type="button" class="side-news-lead" data-news-id="${esc(lead.id)}">
          <img src="${esc(lead.image)}" alt="" loading="lazy" data-news-img="1">
          <div class="side-news-scrim">
            <div class="side-news-lead-title">${esc(lead.title)}</div>
            <div class="side-news-lead-meta">${esc(lead.source || '新浪体育')}${leadDate ? ` · ${esc(leadDate)}` : ''}</div>
          </div>
        </button>`
      : `<button type="button" class="side-news-row" data-news-id="${esc(lead.id)}">
          <div class="side-news-row-body">
            <div class="side-news-row-title">${esc(lead.title)}</div>
            <div class="side-news-row-meta">${esc(lead.source || '新浪体育')}${leadDate ? ` · ${esc(leadDate)}` : ''}</div>
          </div>
        </button>`

    const restHtml = rest.map((it) => {
      const dt = formatNewsDate(it, true)
      return `<button type="button" class="side-news-row" data-news-id="${esc(it.id)}">
        <div class="side-news-row-body">
          <div class="side-news-row-title">${esc(it.title)}</div>
          <div class="side-news-row-meta">${esc(it.source || '新浪体育')}${dt ? ` · ${esc(dt)}` : ''}</div>
        </div>
        ${it.image ? `<img class="side-news-row-thumb" src="${esc(it.image)}" alt="" loading="lazy" data-news-img="1">` : ''}
      </button>`
    }).join('')

    els.sideNewsList.innerHTML = leadHtml + restHtml
  }

  function closeNewsModal() {
    if (!els.newsModal || !els.newsOverlay) return
    els.newsOverlay.hidden = true
    els.newsModal.hidden = true
    popModal(els.newsModal)
  }

  async function openNewsArticleById(id) {
    const item = state.news.items.find((x) => x.id === id)
      || (state.news.transferItems || []).find((x) => x.id === id)
      || (state.nba.news || []).find((x) => x.id === id)
    if (!item || !els.newsModal || !els.newsOverlay) return
    els.newsModalSource.textContent = item.source || '新浪体育'
    els.newsModalDate.textContent = formatNewsDate(item, false)
    els.newsModalTitle.textContent = item.title
    els.newsModalOrigin.href = item.url || '#'
    els.newsModalBody.innerHTML = '<p class="news-article-loading">正在加载新闻正文…</p>'
    els.newsOverlay.hidden = false
    els.newsModal.hidden = false
    pushModal(els.newsModal, els.newsModalClose, closeNewsModal)

    const fallbackHtml = (msg) => {
      const intro = item.intro ? `<p>${esc(item.intro)}</p>` : ''
      const note = msg ? `<p class="news-article-note">${esc(msg)}</p>` : ''
      return `${intro}${note}<p><a class="news-fallback-btn" href="${esc(item.url || '#')}" target="_blank" rel="noopener noreferrer">前往${esc(item.source || '新浪体育')}查看完整原文 ↗</a></p>`
    }

    try {
      const res = await fetch(`/api/news/article?u=${encodeURIComponent(item.url)}`)
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok || !Array.isArray(data.blocks) || !data.blocks.length) {
        els.newsModalBody.innerHTML = fallbackHtml('未能自动提取完整正文，点击下方按钮阅读原文。')
        return
      }
      const html = data.blocks.map((b) => {
        if (b.type === 'img' && b.src) {
          return `<figure class="news-article-fig"><img src="${esc(b.src)}" alt="" loading="lazy" data-news-img="1"></figure>`
        }
        return `<p>${esc(b.text)}</p>`
      }).join('')
      els.newsModalBody.innerHTML = html
    } catch {
      els.newsModalBody.innerHTML = fallbackHtml('网络请求超时，请点击下方按钮阅读原文。')
    }
  }

  const DOCK_TABS = ['fixtures', 'nba', 'news', 'standings', 'teams', 'fav']

  function setDockPillByIndex(idx, instant = false) {
    if (!els.dockPill) return
    if (instant) {
      els.dockPill.style.transition = 'none'
      els.dockPill.style.transform = `translate3d(${idx * 100}%, 0, 0)`
      void els.dockPill.offsetWidth
      els.dockPill.style.transition = ''
    } else {
      els.dockPill.style.transform = `translate3d(${idx * 100}%, 0, 0)`
    }
  }

  function syncDockUI(tab = state.mobileTab, instant = false) {
    const safeTab = DOCK_TABS.includes(tab) ? tab : 'fixtures'
    state.mobileTab = safeTab
    document.body.dataset.mobileTab = safeTab
    if (!els.dockTrack) return
    const items = els.dockTrack.querySelectorAll('.dock-item')
    const activeIdx = Math.max(0, DOCK_TABS.indexOf(safeTab))
    items.forEach((btn, i) => {
      const active = i === activeIdx
      btn.classList.toggle('active', active)
      btn.classList.remove('is-hovering')
      btn.setAttribute('aria-selected', String(active))
    })
    setDockPillByIndex(activeIdx, instant)
  }

  function activateMobileTab(tab, { scrollTop = true } = {}) {
    if (!DOCK_TABS.includes(tab)) return
    if (tab === 'nba') {
      setActivePage('nba', { scrollTop })
      return
    }
    if (tab === 'news') {
      setActivePage('news', { scrollTop })
      return
    }
    const changed = state.mobileTab !== tab || state.page !== 'home'
    if (state.page !== 'home') setActivePage('home', { scrollTop: false })
    if (tab === 'fav') {
      if (state.league !== 'fav') selectLeague('fav')
      syncDockUI('fav')
    } else {
      if (state.league === 'fav') selectLeague('all')
      syncDockUI(tab)
    }
    if (scrollTop && changed && window.matchMedia('(max-width: 760px)').matches) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  function bindMobileDock() {
    if (!els.mobileDock || !els.dockTrack || !els.dockPill) return
    const items = [...els.dockTrack.querySelectorAll('.dock-item')]
    if (!items.length) return

    let dragging = false
    let moved = false
    let startX = 0
    let pointerId = null
    let hoverIdx = -1

    const calcIndexFromClientX = (clientX) => {
      const rect = els.dockTrack.getBoundingClientRect()
      const rel = Math.max(0, Math.min(rect.width - 1, clientX - rect.left))
      return Math.max(0, Math.min(items.length - 1, Math.floor((rel / rect.width) * items.length)))
    }

    const movePillToClientX = (clientX) => {
      const rect = els.dockTrack.getBoundingClientRect()
      const itemW = rect.width / items.length
      const rawLeft = clientX - rect.left - itemW / 2
      const clamped = Math.max(0, Math.min(rect.width - itemW, rawLeft))
      els.dockPill.style.transform = `translate3d(${clamped}px, 0, 0)`
      const idx = calcIndexFromClientX(clientX)
      if (idx !== hoverIdx) {
        hoverIdx = idx
        items.forEach((b, i) => b.classList.toggle('is-hovering', i === idx))
        if (moved && navigator.vibrate) {
          try { navigator.vibrate(8) } catch (_) { /* 忽略不支持震动 */ }
        }
      }
    }

    els.dockTrack.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return
      dragging = true
      moved = false
      startX = e.clientX
      pointerId = e.pointerId
      hoverIdx = calcIndexFromClientX(e.clientX)
      try { els.dockTrack.setPointerCapture(pointerId) } catch (_) { /* 忽略 */ }
    })

    els.dockTrack.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== pointerId) return
      if (!moved && Math.abs(e.clientX - startX) > 6) {
        moved = true
        els.mobileDock.classList.add('is-dragging')
      }
      if (moved) {
        e.preventDefault()
        movePillToClientX(e.clientX)
      }
    })

    const finishDrag = (e) => {
      if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return
      const targetIdx = moved ? calcIndexFromClientX(e.clientX) : calcIndexFromClientX(e.clientX)
      dragging = false
      els.mobileDock.classList.remove('is-dragging')
      items.forEach((b) => b.classList.remove('is-hovering'))
      if (pointerId !== null) {
        try { els.dockTrack.releasePointerCapture(pointerId) } catch (_) { /* 忽略 */ }
      }
      pointerId = null
      hoverIdx = -1
      const targetTab = items[targetIdx]?.dataset.dock
      if (targetTab) activateMobileTab(targetTab)
      else syncDockUI(state.mobileTab)
    }

    els.dockTrack.addEventListener('pointerup', finishDrag)
    els.dockTrack.addEventListener('pointercancel', () => {
      if (!dragging) return
      dragging = false
      moved = false
      pointerId = null
      hoverIdx = -1
      els.mobileDock.classList.remove('is-dragging')
      syncDockUI(state.mobileTab)
    })

    // 键盘可访问性回退
    els.dockTrack.addEventListener('keydown', (e) => {
      const curIdx = DOCK_TABS.indexOf(state.mobileTab)
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        activateMobileTab(DOCK_TABS[(curIdx + 1) % DOCK_TABS.length])
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        activateMobileTab(DOCK_TABS[(curIdx - 1 + DOCK_TABS.length) % DOCK_TABS.length])
      }
    })
  }

  /* ---------- 导航与事件绑定 ---------- */
  function selectLeague(code) {
    if (!code || code === state.league) return
    state.league = code
    state.live = false
    if (code === 'fav') {
      syncDockUI('fav')
    } else if (state.mobileTab === 'fav') {
      syncDockUI('fixtures')
    }
    syncUrl()
    renderTabs()
    renderAll()
    updateBadge()
    tryLiveRefresh(false)
  }

  function gotoDate(iso, switchToDay = true) {
    if (!iso) return
    state.date = iso
    if (switchToDay) state.view = 'day'
    syncUrl()
    renderFixtures()
    tryLiveRefresh(false)
  }

  function bind() {
    // 联赛切换（事件委托）
    els.tabs.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-code]')
      if (btn) selectLeague(btn.dataset.code)
    })

    // 顶栏频道快捷跳转（比赛/NBA/资讯/转会/联赛/关注 + 更多下拉：FIFA排名/球队）
    const topMore = $('topMore')
    const topMoreBtn = topMore?.querySelector('.top-more-btn')
    const topMoreMenu = topMore?.querySelector('.top-more-menu')
    const closeTopMore = () => {
      if (topMoreMenu) topMoreMenu.hidden = true
      topMoreBtn?.setAttribute('aria-expanded', 'false')
    }
    topMoreBtn?.addEventListener('click', (e) => {
      e.stopPropagation()
      const open = topMoreMenu.hidden
      topMoreMenu.hidden = !open
      topMoreBtn.setAttribute('aria-expanded', String(open))
    })
    document.addEventListener('click', (e) => {
      if (topMore && !topMore.contains(e.target)) closeTopMore()
    })
    els.topChannels?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-jump]')
      if (!btn) return
      closeTopMore()
      const target = btn.dataset.jump
      if (target === 'news' || target === 'transfer' || target === 'fifa' || target === 'nba') {
        setActivePage(target)
        return
      }
      if (state.page !== 'home') setActivePage('home', { scrollTop: false })
      els.topChannels.querySelectorAll('.top-chn').forEach((b) => b.classList.toggle('active',
        b === btn || (btn.classList.contains('top-more-item') && b.classList.contains('top-more-btn'))))
      if (target === 'fav') {
        selectLeague('fav')
        return
      }
      if (state.league === 'fav') selectLeague('all')
      const panelMap = {
        fixtures: $('fixturesPanel'),
        standings: $('standingsPanel'),
        teams: $('teamsPanel'),
      }
      panelMap[target]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })

    // 资讯频道 & 首页右侧要闻 & 阅读器弹窗交互
    if (els.sideNewsMore) els.sideNewsMore.addEventListener('click', () => setActivePage('news'))
    if (els.newsFilters) {
      els.newsFilters.addEventListener('click', (e) => {
        const pill = e.target.closest('[data-news-filter]')
        if (!pill) return
        state.news.filter = pill.dataset.newsFilter || 'ALL'
        renderNewsChannel()
      })
    }
    if (els.newsLoadMore) {
      els.newsLoadMore.addEventListener('click', () => {
        if (!state.news.loading && state.news.hasMore) loadNews(state.news.page + 1)
      })
    }
    if (els.newsRefreshBtn) {
      els.newsRefreshBtn.addEventListener('click', () => {
        if (state.news.mode === 'transfer') loadTransferNews({ force: true })
        else loadNews(1, { reset: true })
      })
    }
    document.querySelectorAll('.subpage-tabs [data-subpage]').forEach((btn) => {
      btn.addEventListener('click', () => setActivePage(btn.dataset.subpage))
    })
    els.newsView?.addEventListener('click', (e) => {
      const navBtn = e.target.closest('[data-news-nav]')
      if (navBtn) {
        const target = navBtn.dataset.newsNav
        if (target === 'nba') {
          setActivePage('nba')
          return
        }
        setActivePage('home', { scrollTop: false })
        if (target === 'fav') selectLeague('fav')
        else {
          if (state.league === 'fav') selectLeague('all')
          syncDockUI(target)
          const panelMap = { fixtures: $('fixturesPanel'), standings: $('standingsPanel') }
          panelMap[target]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
        return
      }
      const card = e.target.closest('[data-news-id]')
      if (card) openNewsArticleById(card.dataset.newsId)
    })
    els.sideNewsList?.addEventListener('click', (e) => {
      const card = e.target.closest('[data-news-id]')
      if (card) openNewsArticleById(card.dataset.newsId)
    })
    els.newsModalClose?.addEventListener('click', closeNewsModal)
    els.newsOverlay?.addEventListener('click', closeNewsModal)

    // 移动端首页快捷频道条
    els.mobileSportBar?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sport-nav]')
      if (!btn) return
      const target = btn.dataset.sportNav
      setActivePage(target === 'home' ? 'home' : target)
    })
    els.sideNbaPromo?.addEventListener('click', () => setActivePage('nba'))

    // NBA 频道交互
    els.nbaPrevDay?.addEventListener('click', () => loadNbaScoreboard(shiftIsoDate(state.nba.date, -1)))
    els.nbaNextDay?.addEventListener('click', () => loadNbaScoreboard(shiftIsoDate(state.nba.date, 1)))
    els.nbaTodayBtn?.addEventListener('click', () => loadNbaScoreboard(todayInTz(state.tz)))
    els.nbaDatePicker?.addEventListener('change', (e) => {
      if (e.target.value) loadNbaScoreboard(e.target.value)
    })
    els.nbaRefreshBtn?.addEventListener('click', () => {
      loadNbaScoreboard(state.nba.date)
      loadNbaStandings()
      loadNbaNews()
    })
    els.nbaConfTabs?.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-nba-conf]')
      if (!tab || tab.dataset.nbaConf === state.nba.conf) return
      state.nba.conf = tab.dataset.nbaConf
      renderNbaStandings()
    })
    els.nbaNewsRefresh?.addEventListener('click', () => loadNbaNews())
    els.nbaNewsList?.addEventListener('click', (e) => {
      const card = e.target.closest('[data-news-id]')
      if (card) openNewsArticleById(card.dataset.newsId)
    })

    // 视图切换 & 状态筛选
    els.viewMode.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-view]')
      if (!btn || btn.dataset.view === state.view) return
      state.view = btn.dataset.view
      syncUrl()
      renderFixtures()
    })
    els.statusFilter.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-status]')
      if (!btn) return
      state.statusFilter = btn.dataset.status
      renderFixtures()
    })

    // 日期控制与比赛日条
    els.datePicker.addEventListener('change', (e) => { if (e.target.value) gotoDate(e.target.value) })
    els.prev.addEventListener('click', () => { if (els.prev.dataset.target) gotoDate(els.prev.dataset.target) })
    els.next.addEventListener('click', () => { if (els.next.dataset.target) gotoDate(els.next.dataset.target) })
    els.today.addEventListener('click', () => gotoDate(todayInTz(state.tz)))
    els.matchdayStrip.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-md]')
      if (btn) gotoDate(btn.dataset.md)
    })

    // 焦点赛事 Hero 轮播交互
    if (els.heroPrev) els.heroPrev.addEventListener('click', () => stepHero(-1))
    if (els.heroNext) els.heroNext.addEventListener('click', () => stepHero(1))
    if (els.heroDots) {
      els.heroDots.addEventListener('click', (e) => {
        const dot = e.target.closest('[data-hero-idx]')
        if (!dot) return
        const nextIdx = Number(dot.dataset.heroIdx)
        if (!Number.isFinite(nextIdx) || nextIdx === state.hero.index) return
        state.hero.index = nextIdx
        renderHeroSlide()
        startHeroAutoplay()
      })
    }
    if (els.heroStage) {
      els.heroStage.addEventListener('click', (e) => {
        const teamBtn = e.target.closest('[data-team]')
        if (teamBtn) {
          openTeam(teamBtn.dataset.team, teamBtn.dataset.league)
          return
        }
        const matchEl = e.target.closest('[data-hero-match]')
        if (matchEl?.dataset.heroMatch) {
          focusMatchById(matchEl.dataset.heroMatch)
        }
      })
    }
    if (els.heroCard) {
      els.heroCard.addEventListener('mouseenter', () => { state.hero.paused = true; stopHeroAutoplay() })
      els.heroCard.addEventListener('mouseleave', () => { state.hero.paused = false; startHeroAutoplay() })
      let touchStartX = null
      els.heroCard.addEventListener('touchstart', (e) => {
        touchStartX = e.touches?.[0]?.clientX ?? null
      }, { passive: true })
      els.heroCard.addEventListener('touchend', (e) => {
        if (touchStartX == null) return
        const endX = e.changedTouches?.[0]?.clientX ?? touchStartX
        const dx = endX - touchStartX
        touchStartX = null
        if (Math.abs(dx) > 40) stepHero(dx < 0 ? 1 : -1)
      }, { passive: true })
    }

    // 赛程卡委托（打开球队 / 展开详情 / 空态快捷操作）
    els.fixtures.addEventListener('click', (e) => {
      const teamBtn = e.target.closest('[data-team]')
      if (teamBtn) {
        openTeam(teamBtn.dataset.team, teamBtn.dataset.league)
        return
      }
      const expBtn = e.target.closest('[data-expand]')
      if (expBtn) {
        const id = expBtn.dataset.expand
        const willExpand = !state.expandedMatches.has(id)
        if (willExpand) state.expandedMatches.add(id)
        else state.expandedMatches.delete(id)
        const card = expBtn.closest('.match')
        const fixture = card ? findFixtureById(id) : null
        if (card && fixture) {
          const isPostOrLive = fixture.status === 'post' || fixture.status === 'in'
          const nextLabel = isPostOrLive
            ? (willExpand ? '收起赛况' : '赛况与事件')
            : (willExpand ? '收起战绩' : '对比与交锋')
          expBtn.setAttribute('aria-expanded', String(willExpand))
          expBtn.setAttribute('aria-label', nextLabel)
          expBtn.title = nextLabel
          const txtEl = expBtn.querySelector('.expand-text')
          if (txtEl) txtEl.textContent = nextLabel
          else expBtn.textContent = nextLabel
          const oldExtra = card.querySelector('.match-extra')
          if (oldExtra) oldExtra.remove()
          if (willExpand) {
            if (isPostOrLive && /^\d{4,12}$/.test(String(fixture.id))) {
              loadMatchSummary(fixture)
            }
            card.insertAdjacentHTML('beforeend', renderMatchExtra(fixture))
          }
        } else {
          renderFixtures()
        }
        return
      }
      const actBtn = e.target.closest('[data-action]')
      if (actBtn) {
        const act = actBtn.dataset.action
        if (act === 'reset-filter') { state.statusFilter = 'ALL'; renderFixtures() }
        else if (act === 'jump-date') gotoDate(actBtn.dataset.date, true)
        else if (act === 'to-recent') { state.view = 'recent'; syncUrl(); renderFixtures() }
        else if (act === 'open-auth') openAuthModal('login')
        else if (act === 'open-picker') openFavPicker()
      }
    })

    // 我的关注战绩看板委托
    els.favTeamsBoard.addEventListener('click', (e) => {
      const actBtn = e.target.closest('[data-action]')
      if (actBtn) {
        if (actBtn.dataset.action === 'open-auth') openAuthModal('login')
        else if (actBtn.dataset.action === 'open-picker') openFavPicker()
        return
      }
      const favBtn = e.target.closest('[data-fav-toggle]')
      if (favBtn) {
        const [lc, tid] = favBtn.dataset.favToggle.split(':')
        toggleFollow(lc, tid)
        return
      }
      const tb = e.target.closest('[data-team]')
      if (tb) openTeam(tb.dataset.team, tb.dataset.league)
    })

    // 积分榜委托
    els.standingsOverview.addEventListener('click', (e) => {
      const more = e.target.closest('[data-goto-league]')
      if (more) { selectLeague(more.dataset.gotoLeague); return }
      const tb = e.target.closest('[data-team]')
      if (tb) openTeam(tb.dataset.team, tb.dataset.league)
    })
    els.standingsBody.addEventListener('click', (e) => {
      const favBtn = e.target.closest('[data-fav-toggle]')
      if (favBtn) {
        const [lc, tid] = favBtn.dataset.favToggle.split(':')
        toggleFollow(lc, tid)
        return
      }
      const tb = e.target.closest('[data-team]')
      if (tb) openTeam(tb.dataset.team, tb.dataset.league)
    })

    // 右栏转播地区切换、球队筛选 & 点击
    els.watchRegionTabs?.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-region]')
      if (!tab || tab.dataset.region === state.watchRegion) return
      state.watchRegion = tab.dataset.region
      setStored(STORAGE_REGION, state.watchRegion)
      renderWatch()
    })
    els.teamFilter.addEventListener('input', (e) => {
      state.teamFilter = e.target.value
      renderTeamList()
    })
    els.teamList.addEventListener('click', (e) => {
      const actBtn = e.target.closest('[data-action]')
      if (actBtn) {
        if (actBtn.dataset.action === 'open-auth') openAuthModal('login')
        else if (actBtn.dataset.action === 'open-picker') openFavPicker()
        return
      }
      const favBtn = e.target.closest('[data-fav-toggle]')
      if (favBtn) {
        const [lc, tid] = favBtn.dataset.favToggle.split(':')
        toggleFollow(lc, tid)
        return
      }
      const tb = e.target.closest('[data-team]')
      if (tb) openTeam(tb.dataset.team, tb.dataset.league)
    })
    els.teamList.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('team-item')) {
        e.preventDefault()
        openTeam(e.target.dataset.team, e.target.dataset.league)
      }
    })

    // 抽屉交互
    els.drawerFavBtn.addEventListener('click', () => {
      if (state.drawer.leagueCode && state.drawer.teamId) {
        toggleFollow(state.drawer.leagueCode, state.drawer.teamId)
      }
    })
    els.drawerClose.addEventListener('click', closeTeam)
    els.overlay.addEventListener('click', closeTeam)
    els.drawerTabs.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-tab]')
      if (!tab || tab.dataset.tab === state.drawer.tab) return
      state.drawer.tab = tab.dataset.tab
      renderDrawerContent()
    })
    els.posFilters.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pos]')
      if (!btn) return
      state.drawer.pos = btn.dataset.pos
      renderDrawerContent()
    })
    els.playerSearch.addEventListener('input', (e) => {
      state.drawer.query = e.target.value
      renderDrawerContent()
    })

    // 顶栏工具
    els.tzSelect.addEventListener('change', (e) => {
      state.tz = e.target.value
      setStored(STORAGE_TZ, state.tz)
      rebuildDateIndexes()
      renderTabs()
      renderFixtures()
      if (state.drawer.open && state.drawer.tab === 'schedule') renderDrawerContent()
      if (state.page === 'nba') {
        state.nba.date = todayInTz(state.tz)
        loadNbaScoreboard(state.nba.date)
      }
      updateBadge()
    })
    els.refreshBtn.addEventListener('click', () => tryLiveRefresh(true))
    els.dataBadge.addEventListener('click', toggleStatusPopover)
    els.statusPopover.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sp-action]')
      if (!btn) return
      if (btn.dataset.spAction === 'refresh') {
        tryLiveRefresh(true)
        fetchSourcesStatus()
      } else if (btn.dataset.spAction === 'recheck') {
        fetchSourcesStatus()
        showToast('正在重新检测多源状态…')
      } else if (btn.dataset.spAction === 'sync') {
        runManualSync(btn)
      }
    })
    els.shareBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(location.href)
        showToast('分享链接已复制到剪贴板')
      } catch (_) {
        showToast('请直接复制浏览器地址栏链接')
      }
    })
    els.themeToggle.addEventListener('click', toggleTheme)

    // 账号 & 弹窗交互
    els.loginBtn.addEventListener('click', () => openAuthModal('login'))
    els.userMenuBtn.addEventListener('click', () => {
      const open = els.userMenu.hidden
      els.userMenu.hidden = !open
      els.userMenuBtn.setAttribute('aria-expanded', String(open))
    })
    els.userMenu.addEventListener('click', (e) => {
      const item = e.target.closest('[data-user-action]')
      if (!item) return
      els.userMenu.hidden = true
      els.userMenuBtn.setAttribute('aria-expanded', 'false')
      const act = item.dataset.userAction
      if (act === 'view-favs') selectLeague('fav')
      else if (act === 'manage-favs') openFavPicker()
      else if (act === 'tg-push') openTgModal()
      else if (act === 'logout') handleLogout()
    })
    els.authClose.addEventListener('click', closeAuthModal)
    els.authOverlay.addEventListener('click', closeAuthModal)
    els.authTabs.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-auth-mode]')
      if (!tab || tab.dataset.authMode === state.auth.modalMode) return
      state.auth.modalMode = tab.dataset.authMode
      els.authError.hidden = true
      syncAuthModalMode()
    })
    els.authPwToggle.addEventListener('click', () => {
      const show = els.authPassword.type === 'password'
      els.authPassword.type = show ? 'text' : 'password'
      els.authPwToggle.textContent = show ? '隐藏' : '显示'
    })
    els.authForm.addEventListener('submit', handleAuthSubmit)

    // 选队弹窗交互
    els.favPickerClose.addEventListener('click', closeFavPicker)
    els.favPickerCancel.addEventListener('click', closeFavPicker)
    els.favPickerOverlay.addEventListener('click', closeFavPicker)
    els.favPickerLeagues.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-picker-league]')
      if (!btn) return
      state.auth.pickerLeague = btn.dataset.pickerLeague
      renderFavPicker()
    })
    els.favPickerSearch.addEventListener('input', (e) => {
      state.auth.pickerQuery = e.target.value
      renderFavPicker()
    })
    els.favPickerGrid.addEventListener('click', (e) => {
      const card = e.target.closest('[data-pick-key]')
      if (!card) return
      const k = card.dataset.pickKey
      if (state.auth.pickerDraft.has(k)) {
        state.auth.pickerDraft.delete(k)
      } else {
        if (state.auth.pickerDraft.size >= MAX_FAVORITES) {
          showToast(`最多只能关注 ${MAX_FAVORITES} 支球队`)
          return
        }
        state.auth.pickerDraft.add(k)
      }
      renderFavPicker()
    })
    els.favPickerSelected.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-unpick-key]')
      if (!btn) return
      state.auth.pickerDraft.delete(btn.dataset.unpickKey)
      renderFavPicker()
    })
    els.favPickerSave.addEventListener('click', saveFavPicker)

    // Telegram 推送弹窗交互
    els.tgClose.addEventListener('click', closeTgModal)
    els.tgOverlay.addEventListener('click', closeTgModal)
    els.tgGenLink.addEventListener('click', genTgBindLink)
    els.tgUnbindBtn.addEventListener('click', async () => {
      try {
        const { ok, data } = await apiFetch('/api/tg/unbind', { method: 'POST' })
        if (ok) {
          showToast('已解绑')
          closeTgModal()
        } else {
          showToast(data?.error || '解绑失败')
        }
      } catch {
        showToast('解绑请求失败')
      }
    })

    // 全局搜索
    bindMobileDock()
    els.globalSearch.addEventListener('input', (e) => {
      ensureAllRosters()
      clearTimeout(searchTimer)
      const val = e.target.value
      searchTimer = setTimeout(() => runGlobalSearch(val), 100)
    })
    els.globalSearch.addEventListener('focus', () => {
      ensureAllRosters()
      if (els.globalSearch.value.trim()) runGlobalSearch(els.globalSearch.value)
    })
    els.globalSearch.addEventListener('keydown', (e) => {
      if (els.searchResults.hidden || !state.searchResults.length) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        state.searchActiveIdx = (state.searchActiveIdx + 1) % state.searchResults.length
        updateSearchHighlight()
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        state.searchActiveIdx = (state.searchActiveIdx - 1 + state.searchResults.length) % state.searchResults.length
        updateSearchHighlight()
      } else if (e.key === 'Enter' && state.searchActiveIdx >= 0) {
        e.preventDefault()
        pickSearchItem(state.searchResults[state.searchActiveIdx])
      } else if (e.key === 'Escape') {
        els.searchResults.hidden = true
        els.globalSearch.blur()
      }
    })
    els.searchClear.addEventListener('click', () => {
      els.globalSearch.value = ''
      runGlobalSearch('')
      els.globalSearch.focus()
    })
    els.searchResults.addEventListener('click', (e) => {
      const row = e.target.closest('[data-search-idx]')
      if (!row) return
      pickSearchItem(state.searchResults[Number(row.dataset.searchIdx)])
    })
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#globalSearchWrap')) els.searchResults.hidden = true
      if (!e.target.closest('#statusWrap') && !els.statusPopover.hidden) {
        closeStatusPopover()
      }
      if (!e.target.closest('#userMenuWrap') && !els.userMenu.hidden) {
        els.userMenu.hidden = true
        els.userMenuBtn.setAttribute('aria-expanded', 'false')
      }
    })

    // 全局快捷键
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!els.searchResults.hidden) els.searchResults.hidden = true
        if (!els.statusPopover.hidden) closeStatusPopover()
        if (!els.userMenu.hidden) {
          els.userMenu.hidden = true
          els.userMenuBtn.setAttribute('aria-expanded', 'false')
        }
        // 弹层只关最上层：一次 Escape 关掉全部会把用户的操作上下文一起销毁
        if (closeTopModal()) return
        if (state.drawer.open) closeTeam()
      } else if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) {
        e.preventDefault()
        els.globalSearch.focus()
        els.globalSearch.select()
      }
    })

    // 前后台切换时暂停/恢复自动轮询与 Hero 轮播
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        clearTimeout(livePollTimer)
        livePollTimer = null
        stopNbaPoll()
        stopHeroAutoplay()
      } else {
        startHeroAutoplay()
        if (hasActiveLiveMatch()) {
          const stale = !state.liveAt || (Date.now() - state.liveAt.getTime() >= LIVE_POLL_MS)
          if (stale) tryLiveRefresh(false)
          else scheduleLivePoll()
        }
        if (state.page === 'nba') {
          const nbaStale = !state.nba.updatedAt || (Date.now() - state.nba.updatedAt.getTime() >= NBA_POLL_MS)
          if (nbaStale) loadNbaScoreboard(state.nba.date, { silent: true })
          else scheduleNbaPoll()
        }
      }
    })

    // 回到顶部悬浮按钮（rAF 节流）
    if (els.backTopBtn) {
      let scrollRaf = 0
      const syncBackTop = () => {
        scrollRaf = 0
        els.backTopBtn.classList.toggle('is-visible', window.scrollY > 420)
      }
      window.addEventListener('scroll', () => {
        if (!scrollRaf) scrollRaf = requestAnimationFrame(syncBackTop)
      }, { passive: true })
      els.backTopBtn.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' })
      })
      syncBackTop()
    }

    /* 吸顶面板的「已贴住顶栏」标记：CSS 里 .sel-panel[data-stuck="true"] 早就写好阴影了，
       但从来没有 JS 写过这个属性，等于吸顶后和底下内容糊成一片、没有分层。
       用 rAF 节流的 scroll 回调按几何位置判断，不做 IntersectionObserver（sticky 元素的
       intersection 不随「贴顶」变化，测不准）。 */
    if (els.dateControls) {
      let stickRaf = 0
      const syncStuck = () => {
        stickRaf = 0
        const panel = els.dateControls
        if (panel.hidden) {
          panel.removeAttribute('data-stuck')
          return
        }
        const stickTop = parseFloat(getComputedStyle(panel).top) || 0
        const stuck = panel.getBoundingClientRect().top <= stickTop + 0.5
        const next = stuck ? 'true' : 'false'
        // 只在变化时写 DOM，避免每帧触发样式重算
        if (panel.dataset.stuck !== next) panel.dataset.stuck = next
      }
      window.addEventListener('scroll', () => {
        if (!stickRaf) stickRaf = requestAnimationFrame(syncStuck)
      }, { passive: true })
      window.addEventListener('resize', syncStuck, { passive: true })
      syncStuck()
    }
  }

  function updateSearchHighlight() {
    els.searchResults.querySelectorAll('.search-item').forEach((el) => {
      const active = Number(el.dataset.searchIdx) === state.searchActiveIdx
      el.classList.toggle('active', active)
      if (active) el.scrollIntoView({ block: 'nearest' })
    })
  }

  /* ---------- 启动 ---------- */
  /* 顶栏在窄屏会折成两行（品牌行 + 频道行），固定 --topbar-h 会算错吸顶偏移，
     导致比赛日条被顶栏压住。用 ResizeObserver 把真实高度写回 CSS 变量。 */
  function syncTopbarHeight() {
    const bar = document.querySelector('.topbar')
    if (!bar) return
    const apply = () => {
      const h = Math.round(bar.getBoundingClientRect().height)
      if (h > 0) document.documentElement.style.setProperty('--topbar-real-h', `${h}px`)
    }
    apply()
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(apply).observe(bar)
    } else {
      window.addEventListener('resize', apply)
    }
  }

  async function init() {
    initPrefsAndParams()
    syncTopbarHeight()

    /* 队徽 404 兜底：ESPN / UEFA 的 logo 地址会随赛季失效，破了比没图更难看。
       用捕获阶段统一接住 error（图片的 error 不冒泡），把 <img> 换成字母圆牌。
       只处理站内的队伍 logo 类，避免误伤其他图片。 */
    document.addEventListener('error', (e) => {
      const el = e.target
      if (!(el instanceof HTMLImageElement) || el.dataset.logoFailed) return
      // 新闻配图失败时直接隐藏避免显示字母圆牌
      if (el.dataset.newsImg) { el.style.display = 'none'; el.dataset.logoFailed = '1'; return }
      // 带 id 的图（如抽屉队徽）是 JS 缓存引用，替换掉会断链，交给原逻辑隐藏
      if (el.id) { el.style.display = 'none'; el.dataset.logoFailed = '1'; return }
      el.dataset.logoFailed = '1'
      const plate = document.createElement('span')
      plate.className = 'team-logo team-logo-fallback'
      plate.textContent = (el.dataset.fallback || '⚽').slice(0, 1)
      plate.setAttribute('aria-hidden', 'true')
      if (el.parentNode) el.parentNode.replaceChild(plate, el)
    }, true)

    try {
      const [liteRes] = await Promise.all([
        fetch('data/snapshot-lite.json', { cache: 'no-cache' }).catch(() => null),
        loadAuthSession(),
      ])
      let res = liteRes
      if (!res || !res.ok) {
        res = await fetch('data/snapshot.json', { cache: 'no-cache' })
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      state.snapshot = await res.json()
    } catch (_) {
      els.fixtures.innerHTML = '<div class="empty"><div class="empty-icon">⚠️</div><div class="empty-text">数据快照加载失败，请通过本地服务器或线上域名访问（例如 <code>npx serve .</code>）。</div></div>'
      return
    }

    rebuildDataIndexes()
    buildSearchIndex()
    els.datePicker.value = state.date
    renderAuthUI()
    renderTabs()
    renderAll()
    syncDockUI(state.page === 'nba' ? 'nba' : (['news', 'transfer', 'fifa'].includes(state.page) ? 'news' : (state.league === 'fav' ? 'fav' : 'fixtures')), true)
    if (SUBPAGES.includes(state.page)) {
      setActivePage(state.page, { scrollTop: false })
    } else {
      document.body.dataset.page = 'home'
    }

    // 深链：/?m=<id> 来自 Telegram 推送，定位到那场比赛并展开赛况
    if (state.pendingMatchId) {
      const mid = state.pendingMatchId
      state.pendingMatchId = null
      if (!focusMatchById(mid)) {
        showToast('这场比赛不在当前数据范围内')
      }
    }

    bind()
    setupDrawerDrag()
    updateBadge()
    scheduleLivePoll()
    tryLiveRefresh(false)
    // 后台预取第一页资讯，填满首页右侧「足球要闻」与资讯频道首屏
    if (!state.news.loadedOnce && !state.news.loading) loadNews(1)

    // Telegram Mini App：initData 换会话后可能比 loadAuthSession 更晚完成，
    // 收到就重新拉一次登录态并刷新头像/关注，避免显示成未登录。
    window.addEventListener('fmh:tma-ready', async (ev) => {
      try {
        await loadAuthSession()
        // cookie 没存住时 /api/me 会报未登录，用 initData 换回的会话兜底，
        // 否则点「关注球队」会误判未登录
        const tmaUser = ev?.detail?.session?.user
        if (!state.auth.user && tmaUser) {
          state.auth.user = { username: tmaUser.username }
          state.auth.favorites = new Set(tmaUser.favorites || [])
        }
        renderAuthUI()
        renderAll()
        updateBadge()
      } catch (_) { /* 静默 */ }
      if (window.FMH_TMA) window.FMH_TMA.haptic('light')
    })

    // 注册 PWA Service Worker
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    }
  }

  init()
})()
