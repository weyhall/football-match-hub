/*!
 * 球赛一站通 · Telegram Mini App 适配层
 * 职责：加载 TG SDK → 校验身份(initData) → 会话登录 → 贴合 Telegram 视口
 * 加载失败一律静默降级为普通网页，不影响原有使用。
 */
(function () {
  'use strict'

  var TG_SDK = 'https://telegram.org/js/telegram-web-app.js'
  var FLAG_KEY = 'fmh_tma'
  var session = null
  var tg = null

  function isTelegram() {
    var wa = window.Telegram && window.Telegram.WebApp
    if (wa && wa.initData) return true
    try { return /tgWebAppData|tgWebAppVersion/.test(location.hash + location.search) } catch (e) { return false }
  }

  /* 动态加载 SDK：普通浏览器里没必要加载 */
  function loadSdk() {
    return new Promise(function (resolve, reject) {
      if (window.Telegram && window.Telegram.WebApp) return resolve(window.Telegram.WebApp)
      if (!isTelegram()) return reject(new Error('not in telegram'))
      var s = document.createElement('script')
      s.src = TG_SDK
      s.async = true
      s.onload = function () {
        window.Telegram && window.Telegram.WebApp ? resolve(window.Telegram.WebApp) : reject(new Error('sdk missing'))
      }
      s.onerror = function () { reject(new Error('sdk load failed')) }
      document.head.appendChild(s)
    })
  }

  /* 把 Telegram 的视口/主题参数映射到 CSS 变量与安全区 */
  function applyViewport(wa) {
    var root = document.documentElement
    root.classList.add('tma')

    var vh = (wa.viewportStableHeight || wa.viewportHeight || window.innerHeight) + 'px'
    root.style.setProperty('--tma-vh', vh)

    // 顶部/底部安全区（Telegram 会在 header 下留空间，用 padding 补）
    var top = (wa.contentSafeAreaInset && wa.contentSafeAreaInset.top) || 0
    var bottom = (wa.contentSafeAreaInset && wa.contentSafeAreaInset.bottom) || 0
    root.style.setProperty('--tma-safe-top', top + 'px')
    root.style.setProperty('--tma-safe-bottom', bottom + 'px')

    // 主题色：跟随 Telegram 明暗
    try {
      if (wa.colorScheme === 'dark') {
        root.dataset.theme = 'dark'
        try { localStorage.setItem('fmh_theme', 'dark') } catch (e) {}
      } else if (wa.colorScheme === 'light') {
        root.dataset.theme = 'light'
        try { localStorage.setItem('fmh_theme', 'light') } catch (e) {}
      }
    } catch (e) {}

    // 头部颜色对齐，避免顶部出现一条突兀色带
    try {
      var bg = getComputedStyle(root).getPropertyValue('--bg') || ''
      wa.setHeaderColor(bg.trim() || (wa.colorScheme === 'dark' ? '#12161f' : '#f5f7fa'))
    } catch (e) {}

    var onResize = function () {
      var h = (wa.viewportStableHeight || window.innerHeight) + 'px'
      root.style.setProperty('--tma-vh', h)
    }
    try { wa.onEvent('viewportChanged', onResize) } catch (e) {}
    window.addEventListener('resize', onResize)
  }

  /* 用 initData 换一个 HttpOnly 会话（和网站在浏览器里的登录态是同一套） */
  function login(initData) {
    return fetch('/api/tg/init', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: initData }),
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '登录失败')
        return data
      })
    })
  }

  /* Haptic：只在内联键盘/关注等明确动作时用，避免烦人 */
  function haptic(type) {
    try {
      var h = tg && tg.HapticFeedback
      if (!h) return
      if (type === 'success') h.notificationOccurred('success')
      else if (type === 'error') h.notificationOccurred('error')
      else h.impactOccurred('light')
    } catch (e) {}
  }

  function expand() {
    try { tg && tg.expand && tg.expand() } catch (e) {}
  }

  /* 通知主应用「Mini App 已登录」，让它刷新关注等依赖登录态的内容 */
  function emit() {
    try {
      window.dispatchEvent(new CustomEvent('fmh:tma-ready', { detail: { session: session, tg: tg } }))
    } catch (e) {}
  }

  function boot() {
    if (!isTelegram()) return Promise.resolve(null)
    return loadSdk()
      .then(function (wa) {
        tg = wa
        try { wa.ready() } catch (e) {}
        try { wa.disableVerticalSwipes && wa.disableVerticalSwipes() } catch (e) {}
        expand()
        applyViewport(wa)
        try { localStorage.setItem(FLAG_KEY, '1') } catch (e) {}
        if (!wa.initData) throw new Error('initData 为空')
        return login(wa.initData)
      })
      .then(function (data) {
        session = data
        // WebView 可能不保存 cookie，把会话令牌存 sessionStorage 供 API 用 Bearer 兜底
        try {
          if (data && data.sessionToken) sessionStorage.setItem('fmh_session_token', data.sessionToken)
        } catch (e) {}
        emit()
        return data
      })
      .catch(function (err) {
        // 静默降级：Mini App 里登录失败也不该把站点搞白屏
        console.warn('[tma]', err && err.message)
        try { window.dispatchEvent(new CustomEvent('fmh:tma-failed', { detail: { error: err && err.message } })) } catch (e) {}
        return null
      })
  }

  window.FMH_TMA = {
    isTelegram: isTelegram,
    boot: boot,
    haptic: haptic,
    getSession: function () { return session },
    getWebApp: function () { return tg },
    // 供主应用在首个数据渲染完成后延迟关闭 loading
    ready: function () { try { tg && tg.ready && tg.ready() } catch (e) {} },
  }

  boot()
})()
