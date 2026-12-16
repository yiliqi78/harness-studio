/**
 * agy-harness-os — 浏览器端主界面皮肤（零依赖、0 innerHTML、兼容 Trusted Types）
 * ----------------------------------------------------------------------------
 * 纯粹黑白技术档案风（Pure Monochrome Technical Spec）：
 *   - 浅色：纯白画布 (#ffffff) + 极浅冷灰层级 (#fafafa / #f4f4f5) + 纯正碳黑墨色 (#09090b)
 *   - 暗色：纯黑曜底 (#09090b) + 深碳灰层级 (#111113 / #161618) + 纯白字墨 (#fafafa)
 *   - 彻底剥离 Antigravity 原生 Onyx 双层内嵌框（.agy-sheet[data-sheet-inset] 的 --card-gap
 *     与 ::after 伪元素、pre 套 div.border、changed-files-card 双层框、voice-live-pill 套娃框），
 *     全界面严格遵守「单一 1px 锐利细线 + 0 圆角 + 切角主卡 + 墨底反白选中态」。
 */
(function (root, factory) {
  'use strict'
  var mod = factory()
  if (typeof module === 'object' && module.exports) {
    module.exports = mod
  }
  if (root && root.document) {
    root.__agyHarnessOsFactory = mod
    if (root.__AGY_HARNESS_OS_BOOT_CFG__ !== false) {
      var prev = root.__agyHarnessOs
      var initCfg = root.__AGY_HARNESS_OS_CONFIG__ || {}
      if (prev && typeof prev.stop === 'function') {
        if (initCfg.codeHash && prev.codeHash === initCfg.codeHash && typeof prev.refreshConfig === 'function') {
          prev.refreshConfig(initCfg)
          return
        }
        try { prev.stop() } catch (e) { /* noop */ }
      }
      var inst = mod.createHarnessOs(root, initCfg)
      root.__agyHarnessOs = inst
      inst.boot()
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict'

  var NS = 'agy-harness-os'
  var PEER_NS = 'tiny-mochi'
  var ACTIVE_SKIN_KEY = 'agy-active-skin'
  var VERSION = '0.6.1'
  var STORAGE_KEY = NS + ':settings.v3'
  var CSS_ID = NS + '/main.css'
  var TOKENS_CSS_ID = NS + '/tokens.css'
  var PULSE_STYLE_ID = 'hos-pulse-skin'
  var SETTINGS_SEC_ID = 'hos-agy-settings-sec'
  var PEER_SETTINGS_SEC_ID = 'mochi-agy-settings-sec'
  var SVGNS = 'http://www.w3.org/2000/svg'
  var DEFAULT_ACCENT = '#ff6b00'
  var DEFAULT_SEASONAL = 'color'
  var VALID_SEASONAL = { color: 1, mono: 1, off: 1 }

  var DEFAULTS = {
    enabled: true,
    appearance: 'auto',
    accent: DEFAULT_ACCENT,
    seasonal: DEFAULT_SEASONAL,
    chassis: true,
    reduceMotion: false
  }

  /* 兼容旧版预设名称自动迁移为标准 #rrggbb */
  var LEGACY_ACCENTS = {
    orange: '#ff6b00',
    red: '#e52521',
    blue: '#1d63b8',
    mono: '#09090b'
  }

  var EASE = 'cubic-bezier(0.16, 0.84, 0.24, 1)'

  function normalizeAccentHex(val) {
    if (typeof val !== 'string') return null
    var s = val.trim().toLowerCase()
    if (LEGACY_ACCENTS[s]) return LEGACY_ACCENTS[s]
    var m6 = /^#?([0-9a-f]{6})$/.exec(s)
    if (m6) return '#' + m6[1]
    var m3 = /^#?([0-9a-f]{3})$/.exec(s)
    if (m3) {
      var c = m3[1]
      return '#' + c[0] + c[0] + c[1] + c[1] + c[2] + c[2]
    }
    return null
  }

  function hexToRgb(hex) {
    var h = (normalizeAccentHex(hex) || DEFAULT_ACCENT).slice(1)
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16)
    ]
  }

  function rgbToHex(r, g, b) {
    var clamp = function (v) { return Math.max(0, Math.min(255, Math.round(v))) }
    var hex2 = function (v) { var s = clamp(v).toString(16); return s.length < 2 ? '0' + s : s }
    return '#' + hex2(r) + hex2(g) + hex2(b)
  }

  function mixRgb(a, b, t) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t
    ]
  }

  function relLuminance(rgb) {
    var lin = function (u) {
      var x = u / 255
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2])
  }

  /* 根据任意自定义 #rrggbb 自动推导浅/暗双态对比色，确保亮黄/浅青/深黑下按钮图标与微标都清晰可读 */
  function deriveAccentPalette(hex) {
    var clean = normalizeAccentHex(hex) || DEFAULT_ACCENT
    var rgb = hexToRgb(clean)
    var lum = relLuminance(rgb)

    var lightRgb = lum > 0.88 ? mixRgb(rgb, [9, 9, 11], 0.28) : rgb
    var lightLum = relLuminance(lightRgb)
    var lightAccent = rgbToHex(lightRgb[0], lightRgb[1], lightRgb[2])
    var lightSendInk = lightLum > 0.40 ? '#09090b' : '#ffffff'
    var lightInkRgb = lightLum > 0.30 ? mixRgb(lightRgb, [9, 9, 11], 0.34) : lightRgb
    var lightAccentInk = rgbToHex(lightInkRgb[0], lightInkRgb[1], lightInkRgb[2])

    var darkRgb = lum < 0.035 ? [250, 250, 250] : rgb
    var darkLum = relLuminance(darkRgb)
    var darkAccent = rgbToHex(darkRgb[0], darkRgb[1], darkRgb[2])
    var darkSendInk = darkLum > 0.40 ? '#09090b' : '#ffffff'
    var darkInkRgb = darkLum < 0.18 ? mixRgb(darkRgb, [250, 250, 250], 0.42) : darkRgb
    var darkAccentInk = rgbToHex(darkInkRgb[0], darkInkRgb[1], darkInkRgb[2])

    return {
      hex: clean,
      lightAccent: lightAccent,
      lightAccentInk: lightAccentInk,
      lightSendInk: lightSendInk,
      darkAccent: darkAccent,
      darkAccentInk: darkAccentInk,
      darkSendInk: darkSendInk
    }
  }

  function normalizeSeasonalMode(val) {
    if (val === false) return 'off'
    if (val === true) return 'color'
    if (typeof val === 'string') {
      var k = val.trim().toLowerCase()
      if (VALID_SEASONAL[k]) return k
    }
    return null
  }

  function sanitizeSettings(raw, fallback) {
    var base = fallback || DEFAULTS
    var baseAccent = normalizeAccentHex(base.accent) || DEFAULT_ACCENT
    var baseSeasonal = normalizeSeasonalMode(base.seasonal) || DEFAULT_SEASONAL
    var baseApp = (base.appearance === 'light' || base.appearance === 'dark' || base.appearance === 'auto') ? base.appearance : 'auto'
    var out = {
      enabled: base.enabled !== false,
      appearance: baseApp,
      accent: baseAccent,
      seasonal: baseSeasonal,
      chassis: base.chassis !== false,
      reduceMotion: Boolean(base.reduceMotion)
    }
    if (!raw || typeof raw !== 'object') return out
    if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled
    if (raw.appearance === 'light' || raw.appearance === 'dark' || raw.appearance === 'auto') out.appearance = raw.appearance
    var parsedAccent = normalizeAccentHex(raw.accent)
    if (parsedAccent) out.accent = parsedAccent
    var parsedSeasonal = normalizeSeasonalMode(raw.seasonal)
    if (parsedSeasonal) out.seasonal = parsedSeasonal
    if (typeof raw.chassis === 'boolean') out.chassis = raw.chassis
    if (typeof raw.reduceMotion === 'boolean') out.reduceMotion = raw.reduceMotion
    return out
  }

  /* 切角发丝斜线：带 0.6px 亚像素抗锯齿过渡，兼顾 1x 外接屏与 2x Retina 锐度 */
  function cutTR(px) {
    return 'linear-gradient(to top right,transparent calc(50% - 1.3px),var(--hos-cl) calc(50% - 0.7px),var(--hos-cl) calc(50% + 0.1px),transparent calc(50% + 0.7px)) top right/' + px + 'px ' + px + 'px no-repeat border-box'
  }
  function cutBL(px) {
    return 'linear-gradient(to top right,transparent calc(50% - 0.7px),var(--hos-cl) calc(50% - 0.1px),var(--hos-cl) calc(50% + 0.7px),transparent calc(50% + 1.3px)) bottom left/' + px + 'px ' + px + 'px no-repeat border-box'
  }

  var cachedStaticCss = null

  function buildTokensCss(settings) {
    var S = sanitizeSettings(settings)
    var pal = deriveAccentPalette(S.accent)
    var lightAccent = pal.lightAccent
    var darkAccent = pal.darkAccent
    var lightSendInk = pal.lightSendInk
    var darkSendInk = pal.darkSendInk

    var H = 'html[data-hos-root]'
    var HD = 'html[data-hos-root][data-hos-theme=dark]'
    var B = 'body[data-hos]'
    var D = 'body[data-hos][data-hos-theme=dark]'

    /* ── 1. 黑白灰分层体系 + 克制信号点缀色 Token ────────────────────── */
    var TOKENS = [
      H + ',' + B + '{',
      'color-scheme:light;',
      '--hos-bg:#ffffff;--hos-sidebar:#f2f3f5;--hos-bg-2:#f6f7f9;--hos-card:#f8f9fa;--hos-bg-3:#eceef1;',
      '--hos-ink:#09090b;--hos-ink-soft:#3f3f46;--hos-muted:#71717a;',
      '--hos-hair:rgba(9,9,11,.13);--hos-hair-soft:rgba(9,9,11,.06);--hos-hair-strong:rgba(9,9,11,.28);',
      '--hos-accent:' + lightAccent + ';--hos-accent-ink:' + pal.lightAccentInk + ';--hos-inv-accent:' + darkAccent + ';--hos-accent-2:#27272a;--hos-red:#dc2626;',
      '--hos-warn:#b45309;--hos-warn-bg:rgba(217,119,6,.10);--hos-warn-bd:rgba(217,119,6,.44);',
      '--hos-danger:#dc2626;--hos-danger-bg:rgba(220,38,38,.10);--hos-danger-bd:rgba(220,38,38,.52);',
      '--hos-send-bg:' + lightAccent + ';--hos-send-ink:' + lightSendInk + ';',
      '--hos-box-bg:#09090b;--hos-box-ink:#ffffff;--hos-tip:#09090b;--hos-tip-ink:#ffffff;',
      '--hos-glass:rgba(255,255,255,.95);--hos-shadow:0 24px 64px rgba(0,0,0,.14);--hos-halo:#ffffff;',
      '--hos-din:"Bahnschrift","DIN Alternate","DIN Condensed","Archivo","Oswald","Arial Narrow","Roboto Condensed","PingFang SC","Microsoft YaHei",sans-serif;',
      '--hos-mono:"SFMono-Regular","JetBrains Mono","Cascadia Mono","Menlo","Consolas",ui-monospace,monospace;',
      '--hos-zh:"Noto Sans SC","Source Han Sans SC","PingFang SC","HarmonyOS Sans SC","Microsoft YaHei UI",sans-serif;',
      /* 主画布纯白、左侧栏淡冷灰分层、选中态碳黑 */
      '--background:var(--hos-bg)!important;--content:var(--hos-bg)!important;--shell:var(--hos-bg)!important;--body-background:var(--hos-bg)!important;',
      '--foreground:var(--hos-ink)!important;--code-foreground:var(--hos-ink)!important;',
      '--sidebar:var(--hos-sidebar)!important;--sidebar-secondary:var(--hos-bg-3)!important;--sidebar-muted:var(--hos-bg-3)!important;',
      '--card:var(--hos-card)!important;--card-border:var(--hos-hair)!important;--border:var(--hos-hair)!important;',
      '--glass:var(--hos-glass)!important;--glass-border:var(--hos-hair)!important;--glass-highlight:transparent!important;',
      '--secondary:var(--hos-bg-3)!important;--secondary-foreground:var(--hos-ink-soft)!important;',
      '--muted:var(--hos-bg-3)!important;--muted-foreground:var(--hos-muted)!important;--placeholder:var(--hos-muted)!important;',
      '--primary:var(--hos-accent)!important;--primary-foreground:var(--hos-send-ink)!important;--link:var(--hos-ink)!important;',
      '--sash-line:var(--hos-hair)!important;--sash-glow:var(--hos-accent)!important;',
      '--error:#dc2626!important;--warning:#d97706!important;--success:#16a34a!important;',
      '--home-glow:transparent!important;--scrim:rgba(9,9,11,.34)!important;',
      '--onyx-frame:transparent!important;--onyx-well:var(--hos-card)!important;--onyx-raised:var(--hos-bg)!important;',
      '--onyx-selected:var(--hos-box-bg)!important;--onyx-key:var(--hos-bg-2)!important;--shell-canvas:var(--hos-bg)!important;--card-edge:var(--hos-hair)!important;',
      '--fg-cursor:var(--hos-ink)!important;--focus-ring-color:rgba(9,9,11,.35)!important;',
      '--bg-selection:rgba(9,9,11,.12)!important;',
      '--vscode-editor-background:var(--hos-bg)!important;--vscode-editorGutter-background:var(--hos-bg)!important;',
      '--vscode-sideBar-background:var(--hos-sidebar)!important;--vscode-panel-background:var(--hos-bg-2)!important;',
      '--vscode-titleBar-activeBackground:var(--hos-bg)!important;--vscode-button-background:var(--hos-ink)!important;',
      '--vscode-textLink-foreground:var(--hos-ink)!important;',
      '--vscode-terminal-foreground:#09090b!important;--vscode-terminal-ansiYellow:#854d0e!important;--vscode-terminal-ansiBrightYellow:#713f12!important;',
      '--vscode-terminal-ansiCyan:#0f5257!important;--vscode-terminal-ansiBrightCyan:#134e4a!important;--vscode-terminal-ansiGreen:#166534!important;',
      '}',
      HD + ',' + D + '{',
      'color-scheme:dark;',
      '--hos-bg:#0b0b0d;--hos-sidebar:#131316;--hos-bg-2:#121215;--hos-card:#141418;--hos-bg-3:#1c1c21;',
      '--hos-ink:#fafafa;--hos-ink-soft:#a1a1aa;--hos-muted:#71717a;',
      '--hos-hair:rgba(250,250,252,.13);--hos-hair-soft:rgba(250,250,252,.06);--hos-hair-strong:rgba(250,250,252,.28);',
      '--hos-accent:' + darkAccent + ';--hos-accent-ink:' + pal.darkAccentInk + ';--hos-inv-accent:' + pal.lightAccentInk + ';--hos-accent-2:#d4d4d8;--hos-red:#f87171;',
      '--hos-warn:#fbbf24;--hos-warn-bg:rgba(245,158,11,.14);--hos-warn-bd:rgba(251,191,36,.46);',
      '--hos-danger:#f87171;--hos-danger-bg:rgba(248,113,113,.15);--hos-danger-bd:rgba(248,113,113,.54);',
      '--hos-send-bg:' + darkAccent + ';--hos-send-ink:' + darkSendInk + ';',
      '--hos-box-bg:#fafafa;--hos-box-ink:#09090b;--hos-tip:#18181b;--hos-tip-ink:#fafafa;',
      '--hos-glass:rgba(17,17,20,.95);--hos-shadow:0 30px 80px rgba(0,0,0,.64);--hos-halo:#0b0b0d;',
      '--scrim:rgba(0,0,0,.68)!important;--focus-ring-color:rgba(250,250,250,.35)!important;--bg-selection:rgba(250,250,250,.18)!important;',
      '--vscode-terminal-foreground:#fafafa!important;--vscode-terminal-ansiYellow:#facc15!important;--vscode-terminal-ansiBrightYellow:#fde047!important;',
      '--vscode-terminal-ansiCyan:#38bdf8!important;--vscode-terminal-ansiBrightCyan:#7dd3fc!important;--vscode-terminal-ansiGreen:#4ade80!important;',
      '}'
    ]
    return TOKENS.join('\n')
  }

  function getStaticCss() {
    if (cachedStaticCss) return cachedStaticCss
    var H = 'html[data-hos-root]'
    var B = 'body[data-hos]'
    var D = 'body[data-hos][data-hos-theme=dark]'
    var SB_COL = B + ' :is([data-testid="sidebar-split"] > div:first-child,[data-hos-slot="sidebar"])'
    var CV = B + ' :is([data-testid="conversation-view"],[data-hos-slot="conversation"])'
    var HOME = B + ' :is(.agy-home,[data-hos-slot="home"])'
    var AUX = B + ' :is([data-testid="overview-panel-host"],[data-testid="overview-panel"],[data-side-panel-body],[data-hos-slot="aux"])'
    var NOT_ROUND = ':not(svg *,[role=progressbar],.hos-round,[class*="avatar"],[class*="Avatar"],#' + PEER_SETTINGS_SEC_ID + ',#' + PEER_SETTINGS_SEC_ID + ' *)'

    /* ── 2. 纯净底板、剥离宿主内嵌卡片缝隙（消除双线分割宽度） ──────── */
    var BASE = [
      H + ',' + B + '{background:var(--hos-bg)!important;background-image:none!important;color:var(--hos-ink);font-family:var(--hos-zh);-webkit-font-smoothing:antialiased}',
      B + ' *' + NOT_ROUND + '{border-radius:0!important}',
      B + ' ::selection{background:var(--bg-selection)}',
      B + ' ::-webkit-scrollbar{width:6px;height:6px}',
      B + ' ::-webkit-scrollbar-track{background:transparent}',
      B + ' ::-webkit-scrollbar-thumb{background:var(--hos-hair)}',
      B + ' ::-webkit-scrollbar-thumb:hover{background:var(--hos-hair-strong)}',
      /* 关键修复：只归零 .agy-sheet / [data-main-content-body] / [data-side-panel-body] 的 4px 浮卡槽与伪元素内框，保留右侧分屏壳体 (.agy-inset-shell) 的单根分割线 */
      B + ' :is(.agy-shell,.agy-sheet,.agy-sheet[data-sheet-inset],[data-testid="chat-backdrop-root"],[data-testid="main-content-body"],[data-main-content-body],[data-side-panel-body],[data-pane-id],[data-split-panes],[data-split-root],[data-testid="sidebar-split"],[data-testid="aux-pane-split"],[data-hos-slot="shell"]){background:var(--hos-bg)!important;background-image:none!important;--card-gap:0px!important;--card-gap-right:0px!important;padding:0!important;margin:0!important;gap:0!important;border:0!important;box-shadow:none!important}',
      B + ' .agy-inset-shell{--card-gap:0px!important;--card-gap-right:0px!important;padding:0!important;margin:0!important;box-shadow:none!important}',
      B + ' :is([data-testid="conversation-view"],[data-testid="autoscroll-viewport"]){background:var(--hos-bg)!important;background-image:none!important;margin:0!important;border:0!important;box-shadow:none!important}',
      B + ' [data-tiling-pane] > div:not(.agy-inset-shell):not([data-testid="overview-panel-host"]):not([data-testid="overview-panel"]):not([data-side-panel-body]){margin:0!important;border:0!important;box-shadow:none!important}',
      B + ' :is(.agy-sheet,.agy-inset-shell,[data-main-content-body],[data-side-panel-body],[data-testid="main-content-body"],[data-tiling-pane],[data-pane-id],[data-hos-seam-pane="1"])::after,' +
      B + ' :is(.agy-sheet,.agy-inset-shell,[data-main-content-body],[data-side-panel-body],[data-testid="main-content-body"],[data-tiling-pane],[data-pane-id],[data-hos-seam-pane="1"])::before{display:none!important;content:none!important;box-shadow:none!important;border:0!important}',
      B + ' [data-testid="conversation-view"]::before{display:none!important;background:none!important}',
      B + ' [data-testid="conversation-view"] [data-testid="autoscroll-viewport"]{-webkit-mask-image:none!important;mask-image:none!important}',
      CV + ' div.pointer-events-none[class*="bottom-0"]{display:none!important;background:none!important;opacity:0!important}',
      CV + ' > div:last-child:not(.surface-composer-card):not([data-testid*="holiday-"]):not([data-testid*="seasonal-"]):not([data-testid*="festive-"]),' +
      CV + ' > div:last-child > div:not(.surface-composer-card):not([data-testid*="holiday-"]):not([data-testid*="seasonal-"]):not([data-testid*="festive-"]){background:var(--hos-bg)!important;background-image:none!important;box-shadow:none!important}',
      /* 舞台四角定位标：仅在空会话主页显示 */
      '#hos-chrome{position:fixed;left:var(--hos-stage-l,268px);top:var(--hos-stage-t,52px);right:var(--hos-stage-r,20px);bottom:18px;z-index:25;pointer-events:none;color:var(--hos-ink);font-family:var(--hos-din);opacity:0;transition:opacity 180ms ease}',
      'body[data-hos-home="1"] #hos-chrome{opacity:1}',
      '#hos-chrome[hidden]{display:none}',
      'body:not([data-hos-chassis]) #hos-chrome .hos-c{display:none}',
      '#hos-chrome .hos-c{position:absolute;width:18px;height:18px}',
      '#hos-chrome .hos-c::before,#hos-chrome .hos-c::after{content:"";position:absolute;background:var(--hos-ink);opacity:.55}',
      '#hos-chrome .hos-c::before{width:100%;height:1px}#hos-chrome .hos-c::after{width:1px;height:100%}',
      '#hos-chrome .tl{left:0;top:0}#hos-chrome .tl::before,#hos-chrome .tl::after{left:0;top:0}',
      '#hos-chrome .tr{right:0;top:0}#hos-chrome .tr::before,#hos-chrome .tr::after{right:0;top:0}',
      '#hos-chrome .bl{left:0;bottom:0}#hos-chrome .bl::before,#hos-chrome .bl::after{left:0;bottom:0}',
      '#hos-chrome .br{right:0;bottom:0}#hos-chrome .br::before,#hos-chrome .br::after{right:0;bottom:0}',
      '#hos-chrome .hos-foot{position:absolute;right:14px;bottom:8px;display:flex;align-items:center;gap:9px;font-family:var(--hos-mono);font-size:10px;letter-spacing:.2em;opacity:.85}',
      '#hos-chrome .hos-foot i{width:20px;height:5px;background:var(--hos-accent)}',
      'body[data-hos-aux="1"] #hos-chrome .hos-foot{display:none}'
    ]

    /* ── 3. 左侧人物栏与全站分栏分割线（左右各严守唯一 1px 线 + 保留拖拽） */
    var SIDEBAR = [
      /* 左侧栏底色统一为淡冷灰 --hos-sidebar；自身不画 border-right，交由宿主第 2 列分栏缝（--sash-line / div:nth-child(2)）画唯一 1px 竖线，彻底消除双竖线 */
      B + ' .agy-shell :is(div,aside).bg-sidebar,' + SB_COL + '{--background:var(--hos-sidebar)!important;--content:var(--hos-sidebar)!important;--card:var(--hos-sidebar)!important;--shell:var(--hos-sidebar)!important;--onyx-raised:var(--hos-sidebar)!important;--onyx-well:var(--hos-sidebar)!important;--shell-canvas:var(--hos-sidebar)!important;background:var(--hos-sidebar)!important;border-right:0!important;box-shadow:none!important}',
      B + ' [data-testid="sidebar-split"]:has(> div:nth-child(2)[data-sash-handle]) > div:first-child{border-right:1px solid var(--hos-hair)!important}',
      'body[data-hos][data-hos-demo="1"] [data-testid="conversation-list-sidebar"]{background:var(--hos-sidebar)!important;border-right:1px solid var(--hos-hair)!important}',
      SB_COL + ' > *,' + SB_COL + ' :is([data-hos-sb-wrap="1"],[data-hos-sb-stack="1"],aside,nav,header,footer,[data-testid="conversation-list-sidebar"]){background:transparent!important;border-right:0!important}',
      /* 静态分栏缝与拖拽手柄：左右分屏各出唯一 1px 线，完整保留拖拽热区；隐藏 [data-sash-handle] 内部所有默认竖线子节点（避免在顶栏下方叠出第 2px 灰边） */
      B + ' :is([data-testid="sidebar-split"],[data-testid="aux-pane-split"]) > div:nth-child(2):not([data-sash-handle]){width:1px!important;min-width:1px!important;background:var(--hos-hair)!important;border:0!important;box-shadow:none!important}',
      B + ' :is(.agy-inset-shell,[data-tiling-pane],[data-side-panel-strip]){border-color:var(--hos-hair)!important;--sash-line:var(--hos-hair)!important}',
      B + ' :is(.agy-shell .agy-inset-shell,.agy-inset-shell){border-left:1px solid var(--hos-hair)!important;background:var(--hos-bg-2)!important}',
      B + ' [data-testid="aux-pane-split"] > div:nth-child(2):not([data-sash-handle]) ~ div :is(.agy-inset-shell,[data-testid="overview-panel-host"],[data-testid="overview-panel"]){border-left:0!important}',
      B + ' [data-sash-handle]{background:transparent!important;background-image:none!important;--sash-line:transparent!important;box-shadow:none!important;border:0!important;z-index:26!important}',
      B + ' [data-sash-handle]::before,' + B + ' [data-sash-handle]::after{display:none!important;content:none!important;border:0!important;box-shadow:none!important}',
      B + ' [data-sash-handle] > *,' + B + ' [data-sash-handle] .bg-border{width:1px!important;opacity:0!important;background:var(--hos-accent)!important;border:0!important;box-shadow:none!important;transition:opacity 140ms ease,width 140ms ease!important}',
      B + ' [data-sash-handle]:is(:hover,:active,[data-dragging]:not([data-dragging="false"])) > *,' + B + ' [data-sash-handle]:is(:hover,:active,[data-dragging]:not([data-dragging="false"])) .bg-border{width:2px!important;opacity:1!important;background:var(--hos-accent)!important}',
      /* 右侧终端/编辑器分栏器 tiling-splitter：保留原生拖拽热区，居中绘制单根 1px 细线，悬停拖拽变 2px 信号橙 */
      B + ' :is([data-testid="tiling-splitter"],[data-panel-resize-handle-id],[data-testid="bottom-terminal-panel-resize-handle"]){position:relative!important;background:transparent!important;background-image:none!important;border:0!important;box-shadow:none!important;z-index:26!important}',
      B + ' [data-testid="tiling-splitter"]::before{content:""!important;display:block!important;position:absolute!important;top:0;bottom:0;left:50%;width:1px;transform:translateX(-50%);pointer-events:none;background:var(--hos-hair)!important;opacity:1!important;transition:background-color 140ms ease,width 140ms ease,height 140ms ease}',
      B + ' [data-testid="tiling-splitter"]:is([data-orientation="horizontal"],[aria-orientation="horizontal"],.cursor-row-resize)::before{top:50%;bottom:auto;left:0;right:0;width:auto;height:1px;transform:translateY(-50%)}',
      B + ' [data-testid="tiling-splitter"]:is(:hover,:active,[data-dragging]:not([data-dragging="false"]))::before{width:2px;background:var(--hos-accent)!important}',
      B + ' [data-testid="tiling-splitter"]:is([data-orientation="horizontal"],[aria-orientation="horizontal"],.cursor-row-resize):is(:hover,:active,[data-dragging]:not([data-dragging="false"]))::before{width:auto;height:2px;background:var(--hos-accent)!important}',
      B + ' [data-testid="tiling-splitter"] + [data-tiling-pane],' + B + ' [data-split-panes] > [data-tiling-pane]:first-child,' + B + ' [data-testid="sidebar-split"] > div:nth-child(3) [data-tiling-pane]:first-child{border-left:0!important}',
      B + ' [data-split-panes] > [data-sash-handle] + [data-tiling-pane]{border-left:1px solid var(--hos-hair)!important}',
      B + ' :is([data-testid="sidebar-split"] > div:nth-child(3),.agy-sheet,[data-testid="main-content-body"],[data-main-content-body],[data-pane-id],[data-hos-seam-pane="1"],[data-testid="pane-titlebar-toolbar"]){border-left:0!important;box-shadow:none!important}',
      B + ' [data-hos-seam-dup="1"]{opacity:0!important;background:transparent!important;border:0!important;box-shadow:none!important}',
      /* 侧栏流式品牌头 */
      '.hos-brand-flow{display:flex;flex-direction:column;padding:6px 12px 10px;margin:2px 0 4px;border-bottom:1px solid var(--hos-hair);font-family:var(--hos-din);line-height:1;user-select:none;pointer-events:none;flex-shrink:0}',
      '.hos-brand-flow .b-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px}',
      '.hos-brand-flow .b1{font-size:14.5px;font-weight:700;letter-spacing:.09em;color:var(--hos-ink)}',
      '.hos-brand-flow .b2{font-family:var(--hos-mono);font-size:8.5px;font-weight:600;letter-spacing:.18em;color:var(--hos-muted);margin-top:4px}',
      '.hos-brand-flow .b3{font-size:14.5px;font-weight:400;letter-spacing:.04em;color:var(--hos-ink)}',
      '.hos-brand-flow .b3 b{font-weight:700;margin-right:3px}',
      /* 新建对话按钮：纯白浮于淡灰侧栏之上，悬停擦入纯黑反白 */
      B + ' [data-testid="new-conversation-button"]{position:relative;overflow:hidden;border:1px solid rgba(9,9,11,.52)!important;background:var(--hos-bg)!important;box-shadow:none!important;color:var(--hos-ink)!important;letter-spacing:.03em;font-weight:500;transition:color 180ms ease}',
      D + ' [data-testid="new-conversation-button"]{border-color:rgba(250,250,252,.42)!important}',
      B + ' [data-testid="new-conversation-button"]::before{content:"";position:absolute;inset:0;background:var(--hos-box-bg);transform:translateX(-101%);transition:transform 240ms cubic-bezier(.2,.9,.2,1);z-index:0}',
      B + ' [data-testid="new-conversation-button"]:is(:hover,:focus-visible){color:var(--hos-box-ink)!important;border-color:var(--hos-box-bg)!important}',
      B + ' [data-testid="new-conversation-button"]:is(:hover,:focus-visible)::before{transform:none}',
      B + ' [data-testid="new-conversation-button"] > *{position:relative;z-index:1}',
      B + ' [data-testid="new-conversation-button"] kbd{font-family:var(--hos-mono)!important;background:none!important;border:0!important;color:inherit!important;opacity:.6}',
      /* 导航项与分组头 */
      B + ' :is([data-testid="automations-button"],[data-testid="sidebar-navigation-items"] a,[data-testid="sidebar-navigation-items"] button){border:1px solid transparent;transition:background-color 120ms ease}',
      B + ' :is([data-testid="automations-button"],[data-testid="sidebar-navigation-items"] a,[data-testid="sidebar-navigation-items"] button):hover{background:var(--hos-hair-soft)!important}',
      B + ' :is([data-testid="section-header"],[data-testid="pinned-section-header"],[data-testid="coordinator-section-header"]){background:transparent!important;border-top:0!important}',
      B + ' button[data-testid="project-header"]{border-top:0!important;letter-spacing:.02em;color:var(--hos-ink)!important;font-weight:600!important;background:transparent!important}',
      B + ' button[data-testid="project-header"],' + B + ' button[data-testid="project-header"] :is(span,.truncate){font-size:14px!important;line-height:21px!important;min-width:0!important;max-width:100%!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important;}',
      B + ' button[data-testid="project-header"]:hover{background:var(--hos-hair-soft)!important}',
      /* 会话列表完成任务 / 未读状态指示符：外圈淡强调色光晕 + 内核实心信号强调色 */
      B + ' :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row):not([data-selected="true"]) :is(span,div):not([data-testid="status-loading-spinner"]):has(> :is(span,div):empty:only-child){background:color-mix(in srgb,var(--hos-accent) 16%,transparent)!important}',
      B + ' :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row):not([data-selected="true"]) :is(span,div):not([data-testid="status-loading-spinner"]) > :is(span,div):empty:only-child,' +
      B + ' :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row) [data-agent-state-dot]{background:var(--hos-accent)!important}',
      /* 会话列表选中行：保持纯黑底白字（暗色下白底黑字） */
      H + ' ' + B + ' :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row):not([data-selected="true"]):hover{background:var(--hos-hair-soft)!important;box-shadow:none!important}',
      H + ' ' + B + ' :is([data-testid="conversation-row-sidebar"][data-selected="true"],.agy-sidebar-row[data-selected="true"],[data-testid="sidebar-navigation-items"] [aria-current="page"],[data-testid="sidebar-navigation-items"] [data-selected="true"]){background-color:var(--hos-box-bg)!important;background-image:none!important;color:var(--hos-box-ink)!important;box-shadow:none!important;border-color:var(--hos-box-bg)!important;--row-bg:var(--hos-box-bg)!important;--sidebar-muted:var(--hos-box-bg)!important}',
      H + ' ' + B + ' :is([data-testid="conversation-row-sidebar"][data-selected="true"],.agy-sidebar-row[data-selected="true"],[data-testid="sidebar-navigation-items"] [aria-current="page"],[data-testid="sidebar-navigation-items"] [data-selected="true"]) *{color:var(--hos-box-ink)!important;background-color:transparent!important}',
      B + ' :is(.agy-sidebar-row .agy-row-actions,[data-testid="conversation-row-sidebar"] .agy-row-actions){background:none!important;background-image:none!important}',
      /* 侧栏底部状态栏（方案 C）：超薄两行对仗版（首行左命令右单色微图标排，次行左全局会话雷达右实时时钟）+ 分级超限预警色 */
      '.hos-sys{width:100%;box-sizing:border-box;margin:0;padding:7px 12px;border-top:1px solid var(--hos-hair);display:flex;flex-direction:column;gap:4px;font-family:var(--hos-mono);font-size:10px;line-height:1.48;letter-spacing:.04em;color:var(--hos-muted);white-space:nowrap;overflow:hidden;user-select:none;flex-shrink:0}',
      '.hos-sys [hidden]{display:none!important}',
      '.hos-sys .r{display:flex;gap:6px;align-items:center;min-width:0}',
      '.hos-sys .k{color:var(--hos-accent);font-weight:700}',
      '.hos-sys .hos-sys-act{appearance:none;display:inline-flex;align-items:center;gap:5px;margin:0;padding:0 3px;border:0;background:transparent;color:inherit;font:inherit;letter-spacing:inherit;line-height:1.42;cursor:pointer;transition:background-color 120ms ease,color 120ms ease,border-color 120ms ease}',
      '.hos-sys .hos-cmd{margin-left:-3px;color:var(--hos-muted);flex-shrink:0}',
      '.hos-sys .hos-cmd:hover,.hos-sys .hos-pill:hover,.hos-sys .hos-turns:hover{background:var(--hos-box-bg)!important;color:var(--hos-box-ink)!important}',
      '.hos-sys .hos-cmd:hover .k{color:var(--hos-box-ink)!important}',
      '.hos-sys .clk{margin-left:auto;color:var(--hos-ink);font-variant-numeric:tabular-nums;pointer-events:none;flex-shrink:0}',
      '.hos-sys .hos-pulse-peek{margin-left:auto;font-size:9.5px;color:var(--hos-ink-soft);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;pointer-events:none}',
      '.hos-sys .hos-pulse-peek[data-tone="live"]{color:var(--hos-accent-ink);font-weight:600}',
      '.hos-sys .hos-pulse-peek[data-tone="warn"]{color:var(--hos-warn);font-weight:600}',
      '.hos-sys .hos-pulse-peek[data-tone="danger"]{color:var(--hos-danger);font-weight:700}',
      '.hos-sys .hos-pulse{display:inline-flex;align-items:center;gap:2px;margin-left:auto;margin-right:-3px;flex-shrink:0}',
      '.hos-sys .hos-pulse-peek:not([hidden]) + .hos-pulse{margin-left:4px}',
      '.hos-sys .hos-pulse-chip{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:3px;min-width:20px;height:18px;margin:0;padding:0 3px;border:1px solid transparent;background:transparent;color:var(--hos-ink-soft);font-family:var(--hos-mono);font-size:9px;line-height:1;letter-spacing:.02em;font-variant-numeric:tabular-nums;cursor:pointer;transition:background-color 120ms ease,color 120ms ease,border-color 120ms ease}',
      '.hos-sys .hos-pulse-chip svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:1.35;flex-shrink:0;overflow:visible}',
      '.hos-sys .hos-pulse-chip svg .p-fill{fill:currentColor;stroke:none;opacity:.26;transition:opacity 120ms ease}',
      '.hos-sys .hos-pulse-chip .pv{display:none;font-weight:700}',
      /* 四级状态与超限预警色：live(强调色) / warn(琥珀黄微框) / danger(警示红框 + 自动展开紧急百分比) */
      '.hos-sys .hos-pulse-chip[data-tone="live"]{color:var(--hos-accent-ink)}',
      '.hos-sys .hos-pulse-chip[data-tone="live"] svg .p-fill{opacity:.42}',
      '.hos-sys .hos-pulse-chip[data-tone="warn"]{color:var(--hos-warn);background:var(--hos-warn-bg);border-color:var(--hos-warn-bd)}',
      '.hos-sys .hos-pulse-chip[data-tone="warn"] svg .p-fill{opacity:.52}',
      '.hos-sys .hos-pulse-chip[data-tone="danger"]{color:var(--hos-danger);background:var(--hos-danger-bg);border-color:var(--hos-danger-bd);padding:0 4px}',
      '.hos-sys .hos-pulse-chip[data-tone="danger"] svg .p-fill{opacity:.62}',
      '.hos-sys .hos-pulse-chip[data-tone="danger"] .pv{display:inline}',
      '.hos-sys .hos-pulse-chip:hover,.hos-sys .hos-pulse-chip[data-active="1"]{background:var(--hos-box-bg)!important;color:var(--hos-box-ink)!important;border-color:var(--hos-box-bg)!important}',
      '.hos-sys .hos-pulse-chip:hover .pv,.hos-sys .hos-pulse-chip[data-active="1"] .pv{color:var(--hos-box-ink)!important}',
      '.hos-sys .hos-pulse-chip:hover svg .p-fill,.hos-sys .hos-pulse-chip[data-active="1"] svg .p-fill{opacity:.48}',
      '.hos-sys .v{color:var(--hos-ink-soft);overflow:hidden;text-overflow:ellipsis;pointer-events:none}',
      '.hos-sys .st{display:inline-flex;align-items:center;gap:5px;flex-shrink:0}',
      '.hos-sys .dot{display:inline-block;width:5px;height:5px;background:var(--hos-ink);flex-shrink:0}',
      '.hos-sys.busy .dot{background:var(--hos-accent);animation:hos-blink 1s steps(2) infinite}',
      '.hos-sys .hos-tele{display:inline-flex;align-items:center;gap:3px;min-width:0;overflow:hidden}',
      '.hos-sys .hos-sep{color:var(--hos-muted);opacity:.55;pointer-events:none}',
      '.hos-sys .hos-pill{color:var(--hos-accent-ink);font-weight:600;padding:0 2px}',
      '.hos-sys .hos-bgrun{margin-left:-2px}',
      '.hos-sys .hos-turns{color:var(--hos-muted);padding:0 2px;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}',
      B + ' [data-ag-pulse-bar="true"][data-hos-pulse-docked="1"]{flex:0 0 1px!important;width:1px!important;min-width:1px!important;max-width:1px!important;height:1px!important;min-height:1px!important;margin:0!important;padding:0!important;border:0!important;overflow:visible!important;pointer-events:none!important}',
      B + ' .ag-pulse-turn-footer{font-family:var(--hos-mono)!important;font-size:10.5px!important;letter-spacing:.02em!important;color:var(--hos-muted)!important}',
      '@keyframes hos-blink{50%{opacity:.2}}'
    ]

    /* ── 4. 空会话页与纯粹黑白双切角输入卡 ────────────────────────────── */
    var HERO_COMPOSER = [
      HOME + '{position:relative!important;isolation:isolate!important;background:var(--hos-bg)!important}',
      HOME + '::before,' + HOME + '::after{background:none!important;display:none!important}',
      HOME + ' [data-testid="home-greeting"]{position:relative!important;display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:center!important;gap:8px!important;padding:54px 0 44px!important;margin-bottom:12px!important;text-align:center!important}',
      HOME + ' [data-testid="home-greeting"] .home-greeting-mark{position:relative;z-index:1;width:26px!important;height:26px!important;color:var(--hos-ink)!important;opacity:1!important;-webkit-mask-image:none!important;mask-image:none!important}',
      HOME + ' [data-testid="home-greeting"] :is(h1,.home-greeting-title){position:relative;z-index:1;margin:4px 0 0!important;font-family:var(--hos-zh)!important;font-size:clamp(24px,3.6vh,38px)!important;font-weight:500!important;letter-spacing:.14em!important;color:var(--hos-ink)!important;text-shadow:0 0 14px var(--hos-halo),0 0 5px var(--hos-halo)}',
      '.hos-hero-en{position:relative;z-index:1;margin-top:4px;font-family:var(--hos-mono);font-size:9.5px;letter-spacing:.3em;text-indent:.3em;color:var(--hos-muted);white-space:nowrap}',
      '.hos-hero-rule{position:relative;z-index:1;width:min(440px,74%);height:1px;margin-top:8px;background:linear-gradient(90deg,transparent,var(--hos-hair-strong) 18%,var(--hos-hair-strong) 82%,transparent)}',
      '.hos-reticle{position:absolute;left:50%;top:50%;width:clamp(280px,36vh,340px);aspect-ratio:1;transform:translate(-50%,-50%);color:var(--hos-ink);pointer-events:none;z-index:0}',
      '.hos-reticle svg{width:100%;height:100%;overflow:visible}',
      '.hos-r-a{fill:none;stroke:currentColor;stroke-width:1.5;opacity:.7}.hos-r-b{fill:none;stroke:currentColor;stroke-width:1;opacity:.32}',
      '.hos-r-k{fill:none;stroke:currentColor;stroke-width:1.2;opacity:.55}.hos-r-t{stroke:currentColor;stroke-width:1;opacity:.22}.hos-r-t.m{opacity:.45;stroke-width:1.4}',
      '.hos-r-d{stroke:currentColor;stroke-width:1.3;opacity:.2}.hos-r-d.lit{opacity:.75}.hos-r-dot{fill:currentColor}.hos-r-o{fill:var(--hos-accent)}',
      '.hos-r-c{fill:none;stroke:var(--hos-accent);stroke-width:2;stroke-linecap:round;opacity:.8;transform-origin:200px 200px;animation:hos-spin 7.5s linear infinite}',
      '.hos-r-ra{transform-origin:200px 200px;animation:hos-spin 90s linear infinite}.hos-r-rb{transform-origin:200px 200px;animation:hos-spin 60s linear infinite reverse}',
      '@keyframes hos-spin{to{transform:rotate(360deg)}}',
      '.hos-trace{width:min(520px,72%);height:38px;margin:18px auto 0;opacity:.8;pointer-events:none}',
      '.hos-trace svg{width:100%;height:100%;overflow:visible}',
      '.hos-t-b,.hos-t-k{stroke:var(--hos-hair-strong);stroke-width:1}.hos-t-k{opacity:.6}',
      '.hos-t-l{fill:none;stroke:var(--hos-ink);stroke-width:1.2;stroke-linejoin:round}',
      '.hos-t-c{stroke:var(--hos-accent);stroke-width:1;animation:hos-tscan 4.6s linear infinite}',
      '@keyframes hos-tscan{from{transform:translateX(0)}to{transform:translateX(520px)}}',
      /* 输入卡：纯白底 + 锐利单层黑线双切角（聚焦变 100% 纯黑实线） */
      B + ' :is(#antigravity\\.agentSidePanelInputBox,[data-testid="agent-input-box"]){background:transparent!important;border:0!important;box-shadow:none!important}',
      B + ' :is(#antigravity\\.agentSidePanelInputBox,[data-testid="agent-input-box"])[data-hos-seasonal-host="1"]{position:relative!important;overflow:visible!important}',
      B + ' .surface-composer-card > div:not([data-testid="holiday-frost-overlay"]):not([data-testid*="seasonal-"]):not([data-testid*="festive-"]),' + B + ' .surface-composer-card :is(.agy-composer-footer,[data-testid="composer-footer"]){background:transparent!important;border:0!important;box-shadow:none!important;position:relative;z-index:1}',
      B + ' .surface-composer-card :is(.agy-composer-footer,[data-testid="composer-footer"]){padding-left:8px!important}',
      B + ' :is(.surface-composer-card,[data-hos-composer="1"]){--hos-cl:var(--hos-hair-strong);position:relative;padding:10px 12px 8px!important;border:1px solid var(--hos-cl)!important;background:' + cutTR(14) + ',' + cutBL(14) + ',var(--hos-bg)!important;box-shadow:none!important}',
      B + ' :is(.surface-composer-card,[data-hos-composer="1"]):not(:has([role="listbox"],[data-testid="slash-command-menu"])){clip-path:polygon(0 0,calc(100% - 14px) 0,100% 14px,100% 100%,14px 100%,0 calc(100% - 14px))}',
      B + ' :is(.surface-composer-card,[data-hos-composer="1"]):focus-within{--hos-cl:var(--hos-ink)}',
      /* 宿主节日/季节输入框特效适配（冬日飘雪积雪帽 holiday-snow-overlay + 框内霜花 holiday-frost-overlay + 未来同类季节层）：校准 6px 悬空高度，22px 左右对称裁除原生 20px 圆角下垂弯钩，动态齐平顶边，并永久隐藏挡手的 Hide snow 悬浮按钮 */
      B + ' :is([data-testid="holiday-snow-overlay"],[data-testid*="seasonal-"][data-testid*="overlay"],[data-testid*="festive-"][data-testid*="overlay"]):not(.surface-composer-card > *){top:var(--hos-seasonal-top,0px)!important;background:transparent!important;background-image:none!important;pointer-events:none!important;z-index:22!important}',
      B + ' :is([data-testid="holiday-snow-overlay"],[data-testid*="seasonal-"][data-testid*="overlay"],[data-testid*="festive-"][data-testid*="overlay"]):not(.surface-composer-card > *) > canvas{transform:translateY(6px) translateZ(0)!important;clip-path:inset(-160px 22px var(--hos-seasonal-clip-b,0px) 22px)!important}',
      B + ' [data-testid="holiday-snow-overlay"] [data-testid="holiday-snow-ridge-hit"]{transform:translateY(6px)!important;left:22px!important;right:22px!important;width:auto!important;pointer-events:auto!important}',
      B + ' [data-testid="holiday-frost-dismiss-button"]{display:none!important;opacity:0!important;visibility:hidden!important;pointer-events:none!important}',
      B + ' .surface-composer-card > :is([data-testid="holiday-frost-overlay"],[data-testid*="seasonal-"],[data-testid*="festive-"]){z-index:0!important;pointer-events:none!important;overflow:hidden!important}',
      B + '[data-hos-seasonal="mono"] :is([data-testid="holiday-snow-overlay"],[data-testid="holiday-frost-overlay"],[data-testid*="seasonal-"][data-testid*="overlay"],[data-testid*="festive-"][data-testid*="overlay"]){filter:grayscale(1) contrast(1.06)!important;opacity:.76!important}',
      B + '[data-hos-seasonal="off"] :is([data-testid="holiday-snow-overlay"],[data-testid="holiday-frost-overlay"],[data-testid="holiday-snow-ridge-hit"],[data-testid="holiday-frost-dismiss-button"],[data-testid*="seasonal-"],[data-testid*="festive-"]){display:none!important;opacity:0!important;pointer-events:none!important}',
      /* 发送与暂停/中断按钮：信号强调色底 + 纯白内部箭头/暂停方块（[data-testid="input-cancel-button"] 内核是 div/span 背景块） */
      B + ' :is([data-testid="send-button"],[data-testid="input-cancel-button"]){background:linear-gradient(225deg,transparent 4.5px,var(--hos-send-bg) 5.3px)!important;color:var(--hos-send-ink)!important;border:0!important;outline:0!important;box-shadow:none!important;clip-path:none!important;transition:filter 150ms ease,opacity 150ms ease}',
      B + ' :is([data-testid="send-button"],[data-testid="input-cancel-button"]) *{color:var(--hos-send-ink)!important}',
      B + ' [data-testid="input-cancel-button"] > :is(div,span){background:var(--hos-send-ink)!important;border:0!important;box-shadow:none!important}',
      B + ' [data-testid="input-cancel-button"] svg,' + B + ' [data-testid="input-cancel-button"] svg *{color:var(--hos-send-ink)!important;fill:var(--hos-send-ink)!important}',
      B + ' :is([data-testid="send-button"],[data-testid="input-cancel-button"]):not(:disabled):hover{filter:brightness(.92)!important}',
      B + ' [data-testid="send-button"]:disabled{background:linear-gradient(225deg,transparent 4.5px,var(--hos-bg-3) 5.3px)!important;color:var(--hos-muted)!important;opacity:.85!important}',
      B + ' [data-testid="send-button"]:disabled *{color:var(--hos-muted)!important}',
      B + ' .surface-composer-card :not(.agy-composer-footer):not([data-testid="composer-footer"]):not([data-testid="input-box-bottom-toolbar"]):has(> [data-testid="voice-live-pill"],> [data-testid="voice-start-button"]){background:transparent!important;border:0!important;padding:0!important;box-shadow:none!important}',
      B + ' :is([data-testid="voice-live-pill"],[data-testid="voice-live-pill"] *,[data-testid="voice-start-button"],[data-testid="voice-start-button"] *,[data-tooltip-id="input-send-button-record-tooltip"]){background:transparent!important;background-image:none!important;color:var(--hos-ink-soft)!important;border:0!important;outline:0!important;box-shadow:none!important}',
      B + ' :is([data-testid="voice-live-pill"],[data-testid="voice-live-pill"] *,[data-testid="voice-start-button"])::before,' +
      B + ' :is([data-testid="voice-live-pill"],[data-testid="voice-live-pill"] *,[data-testid="voice-start-button"])::after{display:none!important;content:none!important;border:0!important;box-shadow:none!important}',
      B + ' :is([data-testid="voice-live-pill"]:hover,[data-testid="voice-start-button"]:hover,[data-tooltip-id="input-send-button-record-tooltip"]:hover){background:var(--hos-bg-3)!important;color:var(--hos-ink)!important}',
      B + ' :is([data-testid="composer-footer"],.agy-composer-footer,[data-testid="input-box-bottom-toolbar"]) button:not([data-testid="send-button"]):not([data-testid="input-cancel-button"]){background:transparent!important;border:0!important;outline:0!important;box-shadow:none!important;color:var(--hos-ink-soft)!important;font-family:var(--hos-mono);font-size:11.5px;letter-spacing:.02em}',
      B + ' :is([data-testid="composer-footer"],.agy-composer-footer,[data-testid="input-box-bottom-toolbar"]) button:not([data-testid="send-button"]):not([data-testid="input-cancel-button"]):hover{background:var(--hos-bg-3)!important;color:var(--hos-ink)!important}',
      B + ' [data-testid="model-selector-trigger"]{font-family:var(--hos-din)!important;letter-spacing:.04em!important;color:var(--hos-ink)!important}',
      /* 输入卡上方步骤计划 / 审批接管 / 排队消息卡：剥掉内层套娃框，统一单层 1px 切角线框 */
      B + ' :is([data-testid="step-plan"],[data-testid="queued-messages-card"],[data-testid="interaction-takeover-card"],.agy-takeover-frame,[data-testid="side-question-panel"]){--hos-cl:var(--hos-hair-strong);border:1px solid var(--hos-cl)!important;background:' + cutTR(10) + ',var(--hos-card)!important;box-shadow:none!important;clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,0 100%)}',
      B + ' .agy-takeover-card{border:0!important;background:transparent!important;box-shadow:none!important}'
    ]

    /* ── 5. 对话流全组件规范化（剥除代码块与文件修改总结块的双层套娃框） */
    var FLOW = [
      /* 用户消息：右上 12px 切角单线框 */
      CV + ' .agy-user-bubble-frame{background:transparent!important;border:0!important;padding:0!important;box-shadow:none!important}',
      CV + ' :is([data-testid="user-message-bubble"],.agy-user-bubble){--hos-cl:var(--hos-hair-strong);border:1px solid var(--hos-cl)!important;background:' + cutTR(12) + ',var(--hos-card)!important;box-shadow:none!important;color:var(--hos-ink)!important;clip-path:polygon(0 0,calc(100% - 12px) 0,100% 12px,100% 100%,0 100%)}',
      /* 代码块规范化 */
      CV + ' :is(pre,code,.code-block,.code-line){font-family:var(--hos-mono)!important}',
      CV + ' pre{margin:10px 0!important;padding:12px 14px!important;border:1px solid var(--hos-hair)!important;background:var(--hos-card)!important;box-shadow:none!important;overflow-x:auto}',
      CV + ' pre:has(> div){margin:10px 0!important;padding:0!important;border:0!important;background:transparent!important;box-shadow:none!important;overflow:visible!important}',
      CV + ' pre > div{border:1px solid var(--hos-hair)!important;background:var(--hos-card)!important;box-shadow:none!important;margin:0!important;padding:0!important}',
      CV + ' pre > div > div:first-child{border-bottom:1px solid var(--hos-hair)!important;background:var(--hos-bg-3)!important;padding:5px 12px!important;font-family:var(--hos-mono)!important;font-size:10.5px!important;letter-spacing:.1em!important;text-transform:uppercase;color:var(--hos-ink-soft)!important}',
      CV + ' pre > div > div:first-child button{border:1px solid transparent!important;background:transparent!important;color:var(--hos-muted)!important;box-shadow:none!important}',
      CV + ' pre > div > div:first-child button:hover{color:var(--hos-ink)!important;border-color:var(--hos-hair)!important;background:var(--hos-bg)!important}',
      /* 行内代码字面量（退为无框淡底纹，不与可点击产物胶囊抢边框） */
      CV + ' code:not(pre code):not([data-hos-pill-wrap="1"]):not([data-hos-pill="1"] code){border:0!important;background:var(--hos-bg-3)!important;color:var(--hos-ink-soft)!important;padding:1.5px 5px!important;font-size:.87em!important}',
      CV + ' code[data-hos-pill-wrap="1"],' + CV + ' [data-hos-pill="1"] code,' + CV + ' pre code{border:0!important;background:transparent!important;padding:0!important;font-size:inherit!important;color:inherit!important}',
      /* 多介质行内产物胶囊（统一家族微切角骨架 + 按 视听成片 / 图像资产 / 代码源码 / 文稿档案 四阶墨重与边框形态区分） */
      CV + ' :is([data-hos-pill="1"],[data-testid="entity-pill"],[data-testid="resource-link"],.inline-pill):not([data-hos-artifact-title="1"]){--hos-cl:var(--hos-hair-strong);display:inline-flex!important;align-items:center!important;gap:4.5px!important;height:21px!important;line-height:19px!important;padding:0 7px 0 6px!important;margin:1px 1.5px!important;vertical-align:-2px;font-family:var(--hos-mono)!important;font-size:11.5px!important;font-weight:500!important;letter-spacing:.01em;text-decoration:none!important;box-shadow:none!important;border:1px solid var(--hos-cl)!important;background:' + cutTR(5) + ',var(--hos-card)!important;color:var(--hos-ink)!important;clip-path:polygon(0 0,calc(100% - 5px) 0,100% 5px,100% 100%,0 100%);transition:background-color 120ms ease,color 120ms ease,border-color 120ms ease,filter 120ms ease}',
      CV + ' :is([data-hos-pill="1"],[data-testid="entity-pill"],[data-testid="resource-link"],.inline-pill):not([data-hos-artifact-title="1"]) > *{background:transparent!important;border:0!important;box-shadow:none!important}',
      /* 1) 视频与音频成片（media / audio）：深墨实心重签 + 反白字 + 信号强调色图标，一眼锁定最终成片 */
      CV + ' [data-hos-pill="1"][data-hos-kind="media"]{--hos-cl:var(--hos-box-bg);background:var(--hos-box-bg)!important;border-color:var(--hos-box-bg)!important;color:var(--hos-box-ink)!important;font-weight:600!important}',
      CV + ' [data-hos-pill="1"][data-hos-kind="audio"]{--hos-cl:var(--hos-accent-2);background:var(--hos-accent-2)!important;border-color:var(--hos-accent-2)!important;color:var(--hos-box-ink)!important;font-weight:600!important}',
      CV + ' [data-hos-pill="1"]:is([data-hos-kind="media"],[data-hos-kind="audio"]) *{color:var(--hos-box-ink)!important}',
      CV + ' [data-hos-pill="1"]:is([data-hos-kind="media"],[data-hos-kind="audio"]) :is(svg,svg *){color:var(--hos-inv-accent)!important}',
      CV + ' [data-hos-pill="1"]:is([data-hos-kind="media"],[data-hos-kind="audio"]):hover{background:var(--hos-send-bg)!important;border-color:var(--hos-send-bg)!important;color:var(--hos-send-ink)!important}',
      CV + ' [data-hos-pill="1"]:is([data-hos-kind="media"],[data-hos-kind="audio"]):hover *,' + CV + ' [data-hos-pill="1"]:is([data-hos-kind="media"],[data-hos-kind="audio"]):hover :is(svg,svg *){color:var(--hos-send-ink)!important}',
      /* 2) 视觉图像、画板与三维/PDF 资产（image）：纯白底 + 1px 碳黑高对比实框 + 右上 4.5px 信号色实心角标 */
      CV + ' [data-hos-pill="1"][data-hos-kind="image"]{border:1px solid var(--hos-ink)!important;background:linear-gradient(225deg,var(--hos-accent) 4.5px,transparent 5.1px),var(--hos-bg)!important;color:var(--hos-ink)!important;clip-path:none!important;font-weight:600!important}',
      CV + ' [data-hos-pill="1"][data-hos-kind="image"] :is(svg,svg *){color:var(--hos-accent-ink)!important}',
      /* 3) 文稿、剧本、字幕与演示稿（doc）：纯白纸底 + 1px 精密短虚线档案框，保留文书轻盈感 */
      CV + ' [data-hos-pill="1"][data-hos-kind="doc"]{border:1px dashed var(--hos-ink-soft)!important;background:var(--hos-bg)!important;color:var(--hos-ink)!important;clip-path:none!important;font-family:var(--hos-zh)!important;font-size:12px!important}',
      CV + ' [data-hos-pill="1"][data-hos-kind="doc"] :is(svg,svg *){color:var(--hos-ink-soft)!important}',
      /* 非实心胶囊（image / doc / code）统一悬停反白为纯黑墨块 */
      CV + ' :is([data-hos-pill="1"]:not([data-hos-kind="media"]):not([data-hos-kind="audio"]),[data-testid="entity-pill"]:not([data-hos-pill="1"]),[data-testid="resource-link"]:not([data-hos-pill="1"]),.inline-pill:not([data-hos-pill="1"])):not([data-hos-artifact-title="1"]):hover{background:var(--hos-box-bg)!important;color:var(--hos-box-ink)!important;border:1px solid var(--hos-box-bg)!important}',
      CV + ' :is([data-hos-pill="1"]:not([data-hos-kind="media"]):not([data-hos-kind="audio"]),[data-testid="entity-pill"]:not([data-hos-pill="1"]),[data-testid="resource-link"]:not([data-hos-pill="1"]),.inline-pill:not([data-hos-pill="1"])):not([data-hos-artifact-title="1"]):hover *,' +
      CV + ' :is([data-hos-pill="1"]:not([data-hos-kind="media"]):not([data-hos-kind="audio"]),[data-testid="entity-pill"]:not([data-hos-pill="1"]),[data-testid="resource-link"]:not([data-hos-pill="1"]),.inline-pill:not([data-hos-pill="1"])):not([data-hos-artifact-title="1"]):hover :is(svg,svg *){color:var(--hos-box-ink)!important}',
      /* 修改文件总结块（changed-files-card） */
      CV + ' [data-testid="changed-files-card"]{padding:0!important;margin:10px 0!important;border:1px solid var(--hos-hair)!important;background:var(--hos-card)!important;box-shadow:none!important}',
      CV + ' [data-testid="changed-files-card"] > div,' + CV + ' [data-testid="changed-files-card"] > div > div,' + CV + ' [data-testid="changed-files-card-header"],' + CV + ' [data-testid="changed-files-card-header"] + div > div{border:0!important;background:transparent!important;box-shadow:none!important;margin:0!important}',
      CV + ' [data-testid="changed-files-card-header"]{padding:7px 12px!important;font-family:var(--hos-mono)!important;font-size:12px!important;letter-spacing:.02em;color:var(--hos-ink)!important}',
      CV + ' [data-testid="changed-files-card-header"] + div:not(:empty){border-top:1px solid var(--hos-hair)!important}',
      CV + ' :is([data-testid="changed-files-card-review"],[data-testid="changed-files-card"] button){height:24px!important;min-height:24px!important;padding:0 10px!important;border:1px solid var(--hos-ink)!important;background:var(--hos-bg)!important;color:var(--hos-ink)!important;font-family:var(--hos-mono)!important;font-size:11px!important;letter-spacing:.06em;box-shadow:none!important}',
      CV + ' :is([data-testid="changed-files-card-review"],[data-testid="changed-files-card"] button):hover{background:var(--hos-box-bg)!important;color:var(--hos-box-ink)!important;border-color:var(--hos-box-bg)!important}',
      /* Artifact 产物交付卡（方案 B · 取景框装裱扉页 Viewfinder Folio：流式准星眉栏 order:-10 物理防重叠 + 四角 1.5px L 型定位角标 + 内嵌纯白画芯） */
      CV + ' :is([data-hos-artifact-box="1"],[data-testid="artifact-card"],[data-testid="bubble-artifact-card"],.artifact-card){position:relative!important;isolation:isolate!important;display:flex!important;flex-direction:column!important;align-items:stretch!important;justify-content:flex-start!important;gap:0!important;margin:14px 0!important;padding:17px 22px 19px 22px!important;border:0!important;background:var(--hos-bg-2)!important;background-image:none!important;box-shadow:none!important;clip-path:none!important;text-align:left!important;cursor:pointer!important}',
      CV + ' [data-hos-artifact-box="1"] > :not(.hos-art-frame){position:relative!important;z-index:1!important}',
      CV + ' .hos-art-frame{position:absolute!important;inset:0!important;pointer-events:none!important;user-select:none!important;z-index:0!important}',
      CV + ' .hos-art-c{position:absolute;width:9px;height:9px;border-color:var(--hos-ink);border-style:solid;border-width:0;transition:width 150ms ease,height 150ms ease}',
      CV + ' .hos-art-c.tl{top:0;left:0;border-top-width:1.5px;border-left-width:1.5px}',
      CV + ' .hos-art-c.tr{top:0;right:0;border-top-width:1.5px;border-right-width:1.5px}',
      CV + ' .hos-art-c.bl{bottom:0;left:0;border-bottom-width:1.5px;border-left-width:1.5px}',
      CV + ' .hos-art-c.br{bottom:0;right:0;border-bottom-width:1.5px;border-right-width:1.5px}',
      CV + ' .hos-art-sheet-bg{position:absolute;inset:7px;background:var(--hos-bg);border:1px solid var(--hos-hair);transition:border-color 150ms ease}',
      CV + ' .hos-art-eyebrow{order:-10!important;display:flex!important;flex-direction:row!important;align-items:center!important;gap:8px!important;width:100%!important;margin:0 0 9px 0!important;padding:0!important;pointer-events:none!important;user-select:none!important;font-family:var(--hos-mono)!important;font-size:9.5px!important;line-height:1.2!important;letter-spacing:.18em!important;color:var(--hos-muted)!important;flex-shrink:0!important}',
      CV + ' .hos-art-eyebrow svg{width:12px!important;height:12px!important;color:var(--hos-accent)!important;flex-shrink:0!important;overflow:visible!important}',
      CV + ' .hos-art-kicker{white-space:nowrap}',
      CV + ' .hos-art-rule{flex:1;height:1px;background:var(--hos-hair);min-width:12px}',
      CV + ' .hos-art-open{padding:1.5px 5px;margin-right:-4px;color:var(--hos-ink);font-family:var(--hos-mono);font-size:10px;font-weight:600;letter-spacing:.08em;white-space:nowrap;transition:background-color 140ms ease,color 140ms ease}',
      CV + ' [data-hos-artifact-box="1"]:hover .hos-art-c{width:12px;height:12px}',
      CV + ' [data-hos-artifact-box="1"]:hover .hos-art-sheet-bg{border-color:var(--hos-hair-strong)}',
      CV + ' [data-hos-artifact-box="1"]:not(:has(.proceed-button)):hover .hos-art-open{background:var(--hos-box-bg);color:var(--hos-box-ink)}',
      CV + ' [data-hos-artifact-box="1"]:has(.proceed-button):hover .hos-art-open{text-decoration:underline;text-underline-offset:3px}',
      B + '[data-hos-motion="low"] .hos-art-c,' + B + '[data-hos-motion="low"] .hos-art-sheet-bg,' + B + '[data-hos-motion="low"] .hos-art-open{transition:none!important}',
      CV + ' :is([data-hos-artifact-sheet="1"],[data-hos-artifact-inner="1"]):not([data-hos-artifact-head="1"]){appearance:none!important;display:flex!important;flex-direction:column!important;align-items:stretch!important;justify-content:flex-start!important;text-align:left!important;width:100%!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;background-image:none!important;box-shadow:none!important;outline:0!important;gap:0!important;cursor:pointer!important}',
      CV + ' [data-hos-artifact-box="1"] [data-hos-artifact-head="1"]:not([data-hos-artifact-sheet="1"]):not([data-hos-artifact-inner="1"]){display:flex!important;flex-direction:row!important;align-items:center!important;justify-content:flex-start!important;gap:7px!important;width:100%!important;padding:0!important;margin:0!important;border:0!important;background:transparent!important;background-image:none!important;box-shadow:none!important;text-align:left!important;font-family:var(--hos-zh)!important;font-size:15.5px!important;font-weight:600!important;letter-spacing:.015em!important;line-height:1.38!important;color:var(--hos-ink)!important}',
      CV + ' :is([data-hos-artifact-title="1"],[data-hos-artifact-box="1"] :is(.inline-pill,[data-testid="entity-pill"],[data-testid="resource-link"]),[data-testid="bubble-artifact-card"] :is(.inline-pill,[data-testid="entity-pill"],[data-testid="resource-link"])){display:inline-flex!important;align-items:center!important;justify-content:flex-start!important;gap:7px!important;border:0!important;background:transparent!important;box-shadow:none!important;clip-path:none!important;padding:0!important;margin:0!important;height:auto!important;line-height:1.38!important;font-family:var(--hos-zh)!important;font-size:15.5px!important;font-weight:600!important;letter-spacing:.015em!important;color:var(--hos-ink)!important;text-decoration:none!important;text-align:left!important}',
      CV + ' :is([data-hos-artifact-title="1"],[data-hos-artifact-box="1"] :is(.inline-pill,[data-testid="entity-pill"],[data-testid="resource-link"]),[data-testid="bubble-artifact-card"] :is(.inline-pill,[data-testid="entity-pill"],[data-testid="resource-link"])) :is(svg,img){width:15px!important;height:15px!important;flex-shrink:0!important;color:var(--hos-ink)!important;filter:saturate(0)!important;opacity:.92}',
      CV + ' :is([data-hos-artifact-title="1"],[data-hos-artifact-box="1"] :is(.inline-pill,[data-testid="entity-pill"],[data-testid="resource-link"]),[data-testid="bubble-artifact-card"] :is(.inline-pill,[data-testid="entity-pill"],[data-testid="resource-link"])) :is(svg[stroke]:not([stroke="none"]),svg *[stroke]:not([stroke="none"])){stroke:var(--hos-ink)!important}',
      CV + ' :is([data-hos-artifact-title="1"],[data-hos-artifact-box="1"] :is(.inline-pill,[data-testid="entity-pill"],[data-testid="resource-link"]),[data-testid="bubble-artifact-card"] :is(.inline-pill,[data-testid="entity-pill"],[data-testid="resource-link"])) svg *[fill]:not([fill="none"]){fill:var(--hos-ink)!important}',
      CV + ' [data-hos-artifact-box="1"][data-hos-has-summary="1"] [data-hos-artifact-head="1"]{margin-bottom:6px!important}',
      CV + ' [data-hos-artifact-body="1"]{display:block!important;width:100%!important;padding:0!important;margin:6px 0 0 0!important;background:transparent!important;border:0!important;text-align:left!important;font-family:var(--hos-zh)!important;font-size:12.5px!important;font-weight:400!important;line-height:1.66!important;color:var(--hos-ink-soft)!important}',
      CV + ' [data-hos-artifact-body="1"] p{margin:0!important}',
      CV + ' :is([data-hos-artifact-box="1"],[data-testid="artifact-card"],[data-testid="bubble-artifact-card"],.artifact-card) .proceed-button{margin-left:auto!important;height:24px!important;padding:0 10px!important;border:1px solid var(--hos-box-bg)!important;background:var(--hos-box-bg)!important;color:var(--hos-box-ink)!important;font-family:var(--hos-mono)!important;font-size:11px!important;letter-spacing:.06em;box-shadow:none!important}',
      CV + ' :is([data-hos-artifact-box="1"],[data-testid="artifact-card"],[data-testid="bubble-artifact-card"],.artifact-card) .proceed-button:hover{background:var(--hos-send-bg)!important;border-color:var(--hos-send-bg)!important;color:var(--hos-send-ink)!important}',
      /* 思考行、工具组折叠行与回合底部统计栏 */
      CV + ' :is([data-testid="thinking-collapsible-trigger"],[data-testid="worked-for-collapsible"],[data-testid="tool-group-collapsible"]){font-family:var(--hos-mono)!important;font-size:11px!important;letter-spacing:.08em!important;color:var(--hos-muted)!important;border:0!important;border-bottom:1px solid var(--hos-hair-soft)!important;padding:4px 2px!important;background:transparent!important;box-shadow:none!important}',
      CV + ' :is([data-testid="thinking-collapsible-trigger"],[data-testid="worked-for-collapsible"],[data-testid="tool-group-collapsible"]):hover{color:var(--hos-ink)!important;background:var(--hos-card)!important}',
      CV + ' [data-testid="thinking-collapsible-trigger"]::after{content:"REASONING";margin-left:8px;font-family:var(--hos-mono);font-size:9px;letter-spacing:.22em;color:var(--hos-accent-ink);opacity:.9}',
      CV + ' [data-testid="thinking-collapsible-trigger"][aria-expanded="true"] + div{margin:6px 0 8px 6px!important;padding:2px 0 2px 12px!important;border:0!important;border-left:1px dashed var(--hos-hair-strong)!important;background:transparent!important;box-shadow:none!important;color:var(--hos-muted)!important}',
      CV + ' [data-testid="cascade-system-message-toolbar"] button{border:1px solid transparent!important;background:transparent!important;color:var(--hos-muted)!important;box-shadow:none!important}',
      CV + ' [data-testid="cascade-system-message-toolbar"] button:hover{border-color:var(--hos-hair)!important;background:var(--hos-bg-2)!important;color:var(--hos-ink)!important}',
      /* Markdown 表格与链接 */
      CV + ' :is([data-testid="planner-response-text"],.hos-prose) table{border-collapse:collapse!important;border:1px solid var(--hos-hair)!important;background:var(--hos-bg)!important;box-shadow:none!important}',
      CV + ' :is([data-testid="planner-response-text"],.hos-prose) th{background:var(--hos-bg-3)!important;font-family:var(--hos-mono)!important;font-size:10.5px!important;letter-spacing:.14em!important;font-weight:600!important;color:var(--hos-ink)!important;border-bottom:1px solid var(--hos-hair)!important}',
      CV + ' :is([data-testid="planner-response-text"],.hos-prose) td{border-bottom:1px solid var(--hos-hair-soft)!important}',
      CV + ' :is([data-testid="planner-response-text"],.hos-prose) a:not([data-hos-pill="1"]):not(.inline-pill):not([data-testid="entity-pill"]):not([data-testid="resource-link"]){color:var(--hos-ink)!important;text-decoration:underline;text-decoration-color:var(--hos-hair-strong);text-underline-offset:3px}',
      CV + ' :is([data-testid="planner-response-text"],.hos-prose) a:not([data-hos-pill="1"]):not(.inline-pill):not([data-testid="entity-pill"]):not([data-testid="resource-link"]):hover{text-decoration-color:var(--hos-ink)}',
      /* pane-titlebar-toolbar 在真机只是右上角局部按钮组（⋮ ▤），不能画 border-bottom 否则会悬空一小截横线 */
      B + ' [data-testid="pane-titlebar-toolbar"]:not(.demo-topbar){border:0!important;background:transparent!important;box-shadow:none!important}'
    ]

    /* ── 6. 右侧辅助栏与终端面板（单一 1px 左分割线） ────────────────── */
    var RIGHT_AUX = [
      AUX + '{border-left:1px solid var(--hos-hair)!important;background:var(--hos-bg-2)!important;box-shadow:none!important}',
      B + ' .agy-inset-shell :is([data-testid="overview-panel-host"],[data-testid="overview-panel"],[data-side-panel-body]){border-left:0!important}',
      AUX + ' > div{background:transparent!important;border-left:0!important}',
      B + ' :is(.xterm,.xterm-viewport,.xterm-scrollable-element){background:transparent!important}',
      AUX + ' [role="tablist"]{border-bottom:1px solid var(--hos-hair)!important}',
      AUX + ' :is([role="tab"],.agy-aux-tab){font-family:var(--hos-mono);font-size:11px;letter-spacing:.08em;border:1px solid transparent}',
      AUX + ' :is([role="tab"],.agy-aux-tab):is([aria-selected="true"],[data-active="true"],[data-state="active"]){background:var(--hos-box-bg)!important;color:var(--hos-box-ink)!important;border-color:var(--hos-box-bg)!important}',
      AUX + ' :is([role="tab"],.agy-aux-tab):is([aria-selected="true"],[data-active="true"],[data-state="active"])::after{display:none!important}',
      AUX + ' :is([role="tab"],.agy-aux-tab):is([aria-selected="true"],[data-active="true"],[data-state="active"]) *{color:var(--hos-box-ink)!important}'
    ]

    /* ── 7. 浮层菜单与设置弹窗（淡灰左栏分层 + 单框搜索 + 独立布局卡） ── */
    var DLG = B + ' :is([role="dialog"],.agy-dialog,.settings-modal-container)'
    var POP_SETTINGS = [
      B + ' [data-radix-popper-content-wrapper]{filter:drop-shadow(0 16px 36px rgba(0,0,0,.14))}',
      D + ' [data-radix-popper-content-wrapper]{filter:drop-shadow(0 20px 44px rgba(0,0,0,.55))}',
      B + ' [data-radix-popper-content-wrapper] :is([role="menu"],[role="listbox"],[data-testid="model-selector-panel"]){--hos-cl:var(--hos-hair-strong);position:relative;border:1px solid var(--hos-cl)!important;background:var(--hos-glass)!important;-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);box-shadow:none!important;clip-path:polygon(0 0,calc(100% - 11px) 0,100% 11px,100% 100%,0 100%)}',
      B + ' [data-radix-popper-content-wrapper] :is([role="menu"],[role="listbox"],[data-testid="model-selector-panel"])::after{content:"";position:absolute;inset:-1px;pointer-events:none;z-index:2;background:' + cutTR(11) + '}',
      B + ' [data-radix-popper-content-wrapper] kbd{font-family:var(--hos-mono)!important;font-size:10px;background:none!important;border:0!important;color:var(--hos-muted)!important}',
      B + ' [role="tooltip"]{--hos-cl:rgba(255,255,255,.22);border:1px solid var(--hos-cl)!important;background:' + cutTR(8) + ',var(--hos-tip)!important;color:var(--hos-tip-ink)!important;font-family:var(--hos-mono);font-size:11px;clip-path:polygon(0 0,calc(100% - 8px) 0,100% 8px,100% 100%,0 100%)}',
      /* 设置弹窗外框与左侧导航栏（淡灰底 + 1px 右分割线 + 纯黑选中项） */
      DLG + '{border:1px solid var(--hos-hair-strong)!important;background:var(--hos-bg)!important;box-shadow:0 0 0 1px var(--hos-hair),var(--hos-shadow)!important}',
      DLG + ' [data-hos-dlg-sidebar="1"],' + DLG + ' > div > aside:first-child{background:var(--hos-sidebar)!important;border-right:1px solid var(--hos-hair)!important}',
      DLG + ' :is(.agy-card,.rounded-xl.bg-card){border:1px solid var(--hos-hair)!important;background:var(--hos-card)!important;box-shadow:none!important}',
      DLG + ' :is([data-hos-nav-active="1"],nav [aria-current="page"],nav [aria-selected="true"],aside [aria-selected="true"],[data-hos-dlg-sidebar="1"] [aria-selected="true"],[data-hos-dlg-sidebar="1"] [data-active="true"]){background:var(--hos-box-bg)!important;color:var(--hos-box-ink)!important;box-shadow:none!important}',
      DLG + ' :is([data-hos-nav-active="1"],nav [aria-current="page"],nav [aria-selected="true"],aside [aria-selected="true"],[data-hos-dlg-sidebar="1"] [aria-selected="true"],[data-hos-dlg-sidebar="1"] [data-active="true"]) *{color:var(--hos-box-ink)!important}',
      /* 搜索框去双层边：仅给真正内缩的搜索框挂载单层 1px 细线，完整保留外层侧栏头部的原生内边距 */
      DLG + ' [data-hos-search-box="1"]{border:1px solid var(--hos-hair-strong)!important;background:var(--hos-bg)!important;box-shadow:none!important;outline:0!important}',
      DLG + ' [data-hos-search-flush="1"]{margin:10px 8px 6px!important;width:auto!important;border:1px solid var(--hos-hair-strong)!important;background:var(--hos-bg)!important;box-shadow:none!important;outline:0!important}',
      DLG + ' :is([data-hos-search-box="1"],[data-hos-search-flush="1"]):focus-within{border-color:var(--hos-ink)!important}',
      DLG + ' [data-hos-search-mid="1"]{border:0!important;background:transparent!important;box-shadow:none!important}',
      DLG + ' :is([data-hos-search-inner="1"],[data-hos-search-box="1"] input,[data-hos-search-flush="1"] input,div:has(> svg) > input,label:has(> svg) > input){border:0!important;background:transparent!important;box-shadow:none!important;outline:0!important}',
      DLG + ' input:not([data-hos-search-inner="1"]):not([data-hos-search-box="1"] input):not(div:has(> svg) > input):not(label:has(> svg) > input):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not(.hos-cp-hex){background:var(--hos-bg)!important;border:1px solid var(--hos-hair)!important;box-shadow:none!important;outline:0!important}',
      /* 下拉框与紧凑分段胶囊（仅匹配 toggle-group 或紧凑分段组，绝不误伤双列大卡片网格！） */
      DLG + ' :is([role="combobox"],.agy-select-trigger,button[aria-haspopup="listbox"],select){border:1px solid var(--hos-hair)!important;background:var(--hos-bg)!important;box-shadow:none!important;color:var(--hos-ink)!important}',
      DLG + ' :is([role="combobox"],.agy-select-trigger,button[aria-haspopup="listbox"]):hover{border-color:var(--hos-ink)!important;background:var(--hos-bg-3)!important}',
      DLG + ' :is([data-slot="toggle-group"],[data-hos-seg-group="1"]){border:1px solid var(--hos-hair)!important;background:var(--hos-bg)!important;padding:1px!important;gap:0!important;box-shadow:none!important}',
      DLG + ' :is([data-slot="toggle-group"],[data-hos-seg-group="1"]) button,' + DLG + ' button[data-hos-seg]{border:0!important;box-shadow:none!important;background:transparent!important;color:var(--hos-ink-soft)!important}',
      DLG + ' :is([data-slot="toggle-group"],[data-hos-seg-group="1"]) button:is([data-pressed],[aria-checked="true"],[aria-selected="true"],[aria-pressed="true"],[data-state="active"],[data-state="on"]),' + DLG + ' button[data-hos-seg="active"]{background:var(--hos-box-bg)!important;color:var(--hos-box-ink)!important;box-shadow:none!important}',
      /* 大尺寸单选布局卡片（如「知识工作 / 软件工程」）：未选中为纯白细灰框；选中态为 1px 碳黑实框 + 浅冷灰底 + 右上 5px 信号色微角标（告别大面积铺橙） */
      DLG + ' [role="radiogroup"]:not(.sws):not(.hos-seg):not([data-slot="toggle-group"]):not([data-hos-seg-group="1"]){border:0!important;background:transparent!important;box-shadow:none!important}',
      DLG + ' :is([data-hos-choice-card="1"],[role="radiogroup"]:not(.sws):not(.hos-seg):not([data-slot="toggle-group"]):not([data-hos-seg-group="1"]) > :is([role="radio"],button,label)){border:1px solid var(--hos-hair)!important;background:var(--hos-bg)!important;box-shadow:none!important;transition:border-color 140ms ease,background-color 140ms ease}',
      DLG + ' :is([data-hos-choice-card="1"],[role="radiogroup"]:not(.sws):not(.hos-seg):not([data-slot="toggle-group"]):not([data-hos-seg-group="1"]) > :is([role="radio"],button,label)):hover{border-color:var(--hos-hair-strong)!important;background:var(--hos-card)!important}',
      DLG + ' :is([data-hos-card-active="1"],[role="radiogroup"]:not(.sws):not(.hos-seg):not([data-slot="toggle-group"]):not([data-hos-seg-group="1"]) > :is([role="radio"],button,label):is([aria-checked="true"],[data-state="checked"],[aria-pressed="true"],[data-selected="true"])){border:1px solid var(--hos-ink)!important;background:linear-gradient(225deg,var(--hos-accent) 5px,transparent 5.6px),var(--hos-card)!important;box-shadow:none!important}',
      DLG + ' :is([data-hos-choice-card="1"],[role="radiogroup"]:not(.sws):not(.hos-seg):not([data-slot="toggle-group"]):not([data-hos-seg-group="1"]) > :is([role="radio"],button,label)) svg{color:var(--hos-ink)!important}',
      DLG + ' button[data-hos-inline-btn="1"]{border:1px solid var(--hos-hair)!important;background:var(--hos-bg)!important;box-shadow:none!important}',
      DLG + ' button[data-hos-inline-btn="1"]:hover{background:var(--hos-box-bg)!important;color:var(--hos-box-ink)!important;border-color:var(--hos-box-bg)!important}',
      B + ' [role="switch"]:not(.sw){border:1px solid var(--hos-ink)!important;background:transparent!important}',
      B + ' [role="switch"]:not(.sw)[aria-checked="true"]{background:var(--hos-box-bg)!important;border-color:var(--hos-box-bg)!important}',
      B + ' [role="switch"]:not(.sw) > span{background:var(--hos-ink)!important;box-shadow:none!important}',
      B + ' [role="switch"]:not(.sw)[aria-checked="true"] > span{background:var(--hos-box-ink)!important}',
      /* Harness OS 设置分节（未启用时自动收起下方细项，保留开关以便与其它主题同屏实时互切） */
      '#' + SETTINGS_SEC_ID + '{display:flex;flex-direction:column;gap:2px;margin-top:20px;padding-top:14px;border-top:1px solid rgba(125,125,135,.28);font-size:13px;transition:background-color 260ms ease}',
      '#' + SETTINGS_SEC_ID + '[data-skin-off="1"] .hos-sec-more{display:none!important}',
      '#' + SETTINGS_SEC_ID + '[data-skin-off="1"] .row{border-bottom:0}',
      '#' + SETTINGS_SEC_ID + '[data-hos-flash="1"]{background:color-mix(in srgb,var(--hos-accent) 8%,transparent)}',
      '#' + SETTINGS_SEC_ID + ' .hos-seg{display:inline-flex;border:1px solid rgba(125,125,135,.38);background:var(--hos-bg,transparent);padding:1px;gap:0}',
      '#' + SETTINGS_SEC_ID + ' .hos-seg button{height:24px;padding:0 9px;border:0;background:transparent;color:inherit;font-family:var(--hos-mono,ui-monospace,monospace);font-size:11px;letter-spacing:.04em;cursor:pointer;opacity:.75;transition:background-color 120ms ease,color 120ms ease,opacity 120ms ease}',
      '#' + SETTINGS_SEC_ID + ' .hos-seg button:hover:not([aria-checked="true"]){opacity:1;background:rgba(125,125,135,.12)}',
      '#' + SETTINGS_SEC_ID + ' .hos-seg button[aria-checked="true"]{opacity:1;background:var(--hos-box-bg,#09090b);color:var(--hos-box-ink,#ffffff)}',
      '#' + SETTINGS_SEC_ID + ' .hos-sec-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px}',
      '#' + SETTINGS_SEC_ID + ' .hos-sec-title{font-weight:600;font-size:14px;letter-spacing:.06em}',
      '#' + SETTINGS_SEC_ID + ' .hos-sec-ver{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;letter-spacing:.18em;opacity:.62}',
      '#' + SETTINGS_SEC_ID + ' .k{padding:12px 0 6px;border-bottom:1px solid rgba(125,125,135,.22);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:9.5px;letter-spacing:.24em;opacity:.68}',
      '#' + SETTINGS_SEC_ID + ' .row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px;align-items:center;padding:11px 0;border-bottom:1px solid rgba(125,125,135,.12)}',
      '#' + SETTINGS_SEC_ID + ' .row b{display:block;font-weight:500;font-size:13px}',
      '#' + SETTINGS_SEC_ID + ' .row small{display:block;margin-top:3px;font-size:11.5px;line-height:1.6;opacity:.7}',
      '#' + SETTINGS_SEC_ID + ' .sw{position:relative;width:34px;height:18px;padding:0;border:1px solid currentColor;background:transparent;cursor:pointer;opacity:.88}',
      '#' + SETTINGS_SEC_ID + ' .sw::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;background:currentColor;opacity:.65;transition:transform 200ms ' + EASE + '}',
      '#' + SETTINGS_SEC_ID + ' .sw[aria-checked="true"]{background:var(--hos-box-bg,#09090b);border-color:var(--hos-box-bg,#09090b);opacity:1}',
      '#' + SETTINGS_SEC_ID + ' .sw[aria-checked="true"]::after{transform:translateX(16px);background:var(--hos-box-ink,#ffffff);opacity:1}',
      '#' + SETTINGS_SEC_ID + ' .hos-cp{display:flex;align-items:center;gap:6px}',
      '#' + SETTINGS_SEC_ID + ' .hos-cp-swatch{position:relative;width:26px;height:26px;border:1px solid rgba(125,125,135,.45);background:transparent;display:block;cursor:pointer;flex-shrink:0}',
      '#' + SETTINGS_SEC_ID + ' .hos-cp-swatch:hover{border-color:currentColor}',
      '#' + SETTINGS_SEC_ID + ' .hos-cp-fill{position:absolute;inset:3px;display:block;pointer-events:none}',
      '#' + SETTINGS_SEC_ID + ' .hos-cp-color{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;margin:0!important;padding:0!important;border:0!important;opacity:0!important;cursor:pointer!important}',
      '#' + SETTINGS_SEC_ID + ' .hos-cp-hex{width:84px;height:26px;padding:0 7px!important;border:1px solid rgba(125,125,135,.42)!important;background:var(--hos-bg,transparent)!important;color:inherit!important;font-family:var(--hos-mono,ui-monospace,monospace)!important;font-size:11.5px!important;letter-spacing:.05em;text-transform:uppercase;outline:0!important;box-shadow:none!important}',
      '#' + SETTINGS_SEC_ID + ' .hos-cp-hex:focus{border-color:currentColor!important}',
      '#' + SETTINGS_SEC_ID + ' .hos-cp-reset{height:26px;padding:0 8px;border:1px solid rgba(125,125,135,.38);background:transparent;color:inherit;font-family:var(--hos-mono,ui-monospace,monospace);font-size:11px;letter-spacing:.04em;cursor:pointer;transition:opacity 140ms ease,background-color 140ms ease,color 140ms ease}',
      '#' + SETTINGS_SEC_ID + ' .hos-cp-reset:hover:not(:disabled){background:var(--hos-box-bg,#09090b);color:var(--hos-box-ink,#ffffff);border-color:var(--hos-box-bg,#09090b)}',
      '#' + SETTINGS_SEC_ID + ' .hos-cp-reset:disabled{opacity:.36;cursor:default}',
      '#' + SETTINGS_SEC_ID + ' .note{margin-top:10px;font-size:11.5px;line-height:1.65;opacity:.68}'
    ]

    /* ── 8. 减弱动效与窄窗收敛 ────────────────────────────────────────── */
    var MOTION = [
      'body[data-hos-motion=low] *,body[data-hos-motion=low] *::before,body[data-hos-motion=low] *::after{animation-duration:1ms!important;animation-iteration-count:1!important;transition-duration:1ms!important;transition-delay:0ms!important}',
      '@media (prefers-reduced-motion: reduce){' + B + ' *,' + B + ' *::before,' + B + ' *::after{animation-duration:1ms!important;animation-iteration-count:1!important;transition-duration:1ms!important;transition-delay:0ms!important}}',
      '@media (max-width: 760px){#hos-chrome .hos-foot{display:none}}'
    ]

    cachedStaticCss = [].concat(BASE, SIDEBAR, HERO_COMPOSER, FLOW, RIGHT_AUX, POP_SETTINGS, MOTION).join('\n')
    return cachedStaticCss
  }

  function buildCssText(settings) {
    return buildTokensCss(settings) + '\n' + getStaticCss()
  }

  /* ── 为 antigravity-pulse 开放 ShadowRoot 生成 Harness OS 切角单色皮肤与左下角停靠定位 ── */
  function buildPulseShadowCss(settings, isDark) {
    var S = sanitizeSettings(settings)
    var pal = deriveAccentPalette(S.accent)
    var acc = isDark ? pal.darkAccent : pal.lightAccent
    var accInk = isDark ? pal.darkAccentInk : pal.lightAccentInk
    var vars = isDark
      ? [
          '--pulse-scheme:dark!important;',
          '--pulse-card:#111114!important;--pulse-background:#16161a!important;',
          '--pulse-foreground:#fafafa!important;--pulse-label:#d4d4d8!important;',
          '--pulse-muted:#8b8b95!important;--pulse-subtle:#71717a!important;',
          '--pulse-border:rgba(250,250,252,.32)!important;--pulse-separator:rgba(250,250,252,.12)!important;',
          '--pulse-control:#1c1c21!important;--pulse-hover:#27272a!important;--pulse-hover-text:#fafafa!important;',
          '--pulse-track:rgba(250,250,252,.12)!important;--pulse-ring-track:rgba(250,250,252,.14)!important;',
          '--pulse-accent:' + acc + '!important;--pulse-emphasis:#fafafa!important;',
          '--pulse-quota-accent:' + acc + '!important;--pulse-context-accent:' + acc + '!important;--pulse-ring:#fafafa!important;',
          '--pulse-warning:#f59e0b!important;--pulse-danger:#f87171!important;--pulse-success:#4ade80!important;',
          '--hos-p-box:#fafafa;--hos-p-box-ink:#09090b;--hos-p-accent-ink:' + accInk + ';',
          '--hos-p-shadow:0 28px 72px rgba(0,0,0,.66);'
        ].join('')
      : [
          '--pulse-scheme:light!important;',
          '--pulse-card:#ffffff!important;--pulse-background:#f6f7f9!important;',
          '--pulse-foreground:#09090b!important;--pulse-label:#27272a!important;',
          '--pulse-muted:#71717a!important;--pulse-subtle:#71717a!important;',
          '--pulse-border:rgba(9,9,11,.34)!important;--pulse-separator:rgba(9,9,11,.12)!important;',
          '--pulse-control:#eceef1!important;--pulse-hover:#e4e4e7!important;--pulse-hover-text:#09090b!important;',
          '--pulse-track:rgba(9,9,11,.10)!important;--pulse-ring-track:rgba(9,9,11,.12)!important;',
          '--pulse-accent:' + acc + '!important;--pulse-emphasis:#09090b!important;',
          '--pulse-quota-accent:' + acc + '!important;--pulse-context-accent:' + acc + '!important;--pulse-ring:#09090b!important;',
          '--pulse-warning:#d97706!important;--pulse-danger:#dc2626!important;--pulse-success:#16a34a!important;',
          '--hos-p-box:#09090b;--hos-p-box-ink:#ffffff;--hos-p-accent-ink:' + accInk + ';',
          '--hos-p-shadow:0 22px 56px rgba(0,0,0,.15);'
        ].join('')

    return [
      ':host{' + vars + '--hos-cl:var(--pulse-border);--hos-p-mono:"SFMono-Regular","JetBrains Mono","Cascadia Mono","Menlo","Consolas",ui-monospace,monospace;--hos-p-zh:"Noto Sans SC","Source Han Sans SC","PingFang SC","HarmonyOS Sans SC","Microsoft YaHei UI",sans-serif;font-family:var(--hos-p-zh)!important}',
      /* 原位隐藏输入框状态条且保留 fits() 所需的 1px 合法盒模型，释放全部输入框底栏空间 */
      ':host([data-hos-pulse-docked="1"]) .bar{width:1px!important;min-width:1px!important;max-width:1px!important;height:1px!important;min-height:1px!important;padding:0!important;margin:0!important;gap:0!important;border:0!important;opacity:0!important;overflow:hidden!important;pointer-events:none!important}',
      ':host([data-hos-pulse-docked="1"]) .bar > *,:host([data-hos-pulse-docked="1"]) .density-stage,:host([data-hos-pulse-docked="1"]) #language-guide{display:none!important}',
      /* 所有弹出详情卡与 Pulse 设置面板统一停靠在左下角 .hos-sys 正上方 */
      ':host([data-hos-pulse-docked="1"]) :is(.card,.settings-dialog):not([hidden]){left:var(--hos-pulse-x,10px)!important;right:auto!important;top:auto!important;bottom:var(--hos-pulse-b,64px)!important;max-height:calc(100vh - var(--hos-pulse-b,64px) - 16px)!important;max-width:calc(100vw - 20px)!important;pointer-events:auto!important}',
      ':host([data-hos-pulse-docked="1"]) .card:not([hidden]){width:min(280px,calc(100vw - 20px))!important}',
      ':host([data-hos-pulse-docked="1"]) .settings-dialog:not([hidden]){width:min(480px,calc(100vw - 20px))!important}',
      ':host([data-hos-pulse-docked="1"]) .settings-dialog:not([hidden]) > .settings-shell{max-height:calc(100vh - var(--hos-pulse-b,64px) - 18px)!important}',
      /* 10px 右上切角单线框 + 全域零圆角 + 等宽数值排版 */
      '.card,.settings-dialog{--hos-cl:var(--pulse-border);border:1px solid var(--hos-cl)!important;border-radius:0!important;background:' + cutTR(10) + ',var(--pulse-card)!important;clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,0 100%)!important;box-shadow:var(--hos-p-shadow)!important;font-family:var(--hos-p-zh)!important}',
      '.settings-head{background:transparent!important}',
      '.card *:not(.context-ring):not(.color-dot),.settings-dialog *:not(.context-ring):not(.color-dot){border-radius:0!important}',
      ':is(#latest-rate,#context-summary,#cache-coverage,.stats-grid dd,.quota-row-top strong,.quota-meta,.speed-meta,.speed-foot,.pace-badge,.rate-pill,.composition-row-pct,#context-tokens,.context-remaining,.usage-val,#context-cache-rate,.sibling-metrics,.roster-tok,.breakdown-meta,.breakdown-row-val){font-family:var(--hos-p-mono)!important;font-variant-numeric:tabular-nums!important}',
      '.heading,.settings-sec-head{letter-spacing:.03em}',
      ':is(.segmented-options,.language-options,.composition-toggle,.style-toggle,.strip-mode-options){border:1px solid var(--pulse-separator)!important;background:var(--pulse-background)!important;padding:1px!important;gap:0!important}',
      ':is(.segmented-button,.language-options .language-button,.composition-toggle-btn,.style-toggle-button,.strip-mode-button)[aria-pressed="true"]{background:var(--hos-p-box)!important;color:var(--hos-p-box-ink)!important;opacity:1!important;box-shadow:none!important}',
      ':is(.bar-customize-btn,.settings-back,.context-rounds-pill,.context-compact-btn,.mini-pill-btn){border:1px solid var(--pulse-separator)!important;background:var(--pulse-background)!important;box-shadow:none!important}',
      ':is(.bar-customize-btn,.settings-back,.context-rounds-pill,.context-compact-btn:not(:disabled),.mini-pill-btn,#open-usage):hover{background:var(--hos-p-box)!important;color:var(--hos-p-box-ink)!important;border-color:var(--hos-p-box)!important}',
      '.context-rounds-pill:hover svg,.context-compact-btn:hover:not(:disabled) svg,#open-usage:hover svg{color:var(--hos-p-box-ink)!important;stroke:var(--hos-p-box-ink)!important}',
      '.bar-switch{border:1px solid var(--pulse-border)!important;background:transparent!important}',
      '.bar-switch[aria-checked="true"]{background:var(--hos-p-box)!important;border-color:var(--hos-p-box)!important}',
      '.bar-switch::after{background:var(--pulse-foreground)!important;box-shadow:none!important}',
      '.bar-switch[aria-checked="true"]::after{background:var(--hos-p-box-ink)!important}'
    ].join('\n')
  }

  function createHarnessOs(win, initialConfig) {
    var doc = win.document
    var initCfg = initialConfig || {}
    var codeHash = String(initCfg.codeHash || '')
    var bindingName = String(initCfg.binding || '__agyHarnessOsSetting')

    function readActiveSkinOwner() {
      try {
        return String(win.localStorage.getItem(ACTIVE_SKIN_KEY) || '')
      } catch (e) {
        return ''
      }
    }

    function writeActiveSkinOwner(owner) {
      if (initCfg.managedByUnified) return
      try {
        win.localStorage.setItem(ACTIVE_SKIN_KEY, String(owner || ''))
      } catch (e) { /* ignore storage error */ }
    }

    function readLocalSettings() {
      var merged = sanitizeSettings(initCfg, DEFAULTS)
      if (initCfg.managedByUnified) return merged
      try {
        var raw = JSON.parse(win.localStorage.getItem(STORAGE_KEY) || '{}')
        if (initCfg.forceEnable || initCfg.forceStandby) {
          delete raw.enabled
        }
        merged = sanitizeSettings(raw, merged)
      } catch (e) { /* ignore storage error */ }
      if (initCfg.forceStandby) {
        merged.enabled = false
        writeLocalSettings(merged)
      } else if (initCfg.forceEnable) {
        merged.enabled = true
        writeActiveSkinOwner(NS)
        writeLocalSettings(merged)
      } else {
        var owner = readActiveSkinOwner()
        if (owner && owner !== NS) {
          merged.enabled = false
        } else if (merged.enabled && !owner) {
          writeActiveSkinOwner(NS)
        }
      }
      return merged
    }

    function pausePeerSkin() {
      if (initCfg.managedByUnified) return
      var peer = win.__tinyMochi
      if (peer && typeof peer.updateSettings === 'function') {
        try {
          var ps = typeof peer.getSettings === 'function' ? peer.getSettings() : null
          if (!ps || ps.enabled !== false) {
            peer.updateSettings({ enabled: false })
          }
        } catch (e) { /* noop */ }
      }
    }

    function writeLocalSettings(next) {
      if (initCfg.managedByUnified) return
      try {
        win.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch (e) { /* ignore storage error */ }
    }

    var S = readLocalSettings()
    var styleTag = null
    var tokensStyleTag = null
    var chrome = null
    var tracePaths = []
    var bodyMO = null
    var themeMO = null
    var bootMO = null
    var mediaQuery = null
    var timer = 0
    var raf = 0
    var throttleTimer = 0
    var lastEnsureAt = 0
    var seamScannedOnce = false
    var lastSeamRight = -1
    var lastSplitChildCount = -1
    var runningSince = 0
    var radarRunIdx = 0
    var radarUnreadIdx = 0
    var openSettingsTimer = 0
    var pulseSyncTimer = 0
    var flashTimer = 0
    var started = false
    var destroyed = false

    function setTextFast(node, text) {
      if (!node) return
      var str = String(text)
      var fc = node.firstChild
      if (fc && fc.nodeType === 3 && !fc.nextSibling) {
        if (fc.nodeValue !== str) fc.nodeValue = str
        return
      }
      if (node.textContent !== str) node.textContent = str
    }

    function el(tag, attrs, children) {
      var n = doc.createElement(tag)
      if (attrs) {
        for (var k in attrs) {
          if (k === 'className') n.className = attrs[k]
          else if (k === 'textContent') n.textContent = attrs[k]
          else if (k === 'value') {
            n.value = String(attrs[k])
            n.setAttribute('value', String(attrs[k]))
          } else if (k.indexOf('on') === 0 && typeof attrs[k] === 'function') {
            n.addEventListener(k.slice(2), attrs[k])
          } else if (attrs[k] !== undefined && attrs[k] !== null) {
            n.setAttribute(k, String(attrs[k]))
          }
        }
      }
      if (children) {
        for (var i = 0; i < children.length; i++) {
          var c = children[i]
          if (c === null || c === undefined) continue
          n.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c)
        }
      }
      return n
    }

    function svgEl(tag, attrs) {
      var n = doc.createElementNS(SVGNS, tag)
      if (attrs) {
        for (var k in attrs) n.setAttribute(k, String(attrs[k]))
      }
      return n
    }

    function q(sel, root) {
      return (root || doc).querySelector(sel)
    }

    function isAntigravityHost() {
      return Boolean(
        q('.agy-shell, .agy-home, [data-testid="sidebar-split"], [data-testid="conversation-view"], [data-testid="agent-input-box"], [data-hos-demo]')
      )
    }

    function detectPlatform() {
      var htmlPlat = doc.documentElement.getAttribute('data-platform')
      if (htmlPlat) return htmlPlat
      var ua = (win.navigator && win.navigator.userAgent) || ''
      var plat = (win.navigator && win.navigator.platform) || ''
      if (/Electron/i.test(ua) && /Mac|Darwin/i.test(plat || ua)) return 'darwin'
      if (/Win/i.test(plat || ua)) return 'win32'
      return 'web'
    }

    function isHostDark() {
      if (S.appearance === 'dark') return true
      if (S.appearance === 'light') return false
      var h = doc.documentElement
      var b = doc.body
      if (b && b.getAttribute('data-hos-demo-theme')) {
        return b.getAttribute('data-hos-demo-theme') === 'dark'
      }
      var bTheme = b && b.getAttribute('data-agy-theme')
      if (bTheme === 'light') return false
      if (bTheme === 'dark') return true
      var bCls = b && b.classList
      var hCls = h && h.classList
      if (bCls && (bCls.contains('theme-light') || bCls.contains('light-theme') || bCls.contains('light'))) return false
      if (bCls && (bCls.contains('theme-dark') || bCls.contains('dark-theme') || bCls.contains('dark'))) return true
      if (hCls && (hCls.contains('theme-light') || hCls.contains('light-theme') || hCls.contains('light'))) return false
      if (hCls && (hCls.contains('theme-dark') || hCls.contains('dark-theme') || hCls.contains('dark'))) return true
      if (win.matchMedia && win.matchMedia('(prefers-color-scheme: light)').matches) return false
      return true
    }

    function syncThemeAttr() {
      var mode = isHostDark() ? 'dark' : 'light'
      if (S.enabled && started) {
        doc.documentElement.setAttribute('data-hos-theme', mode)
        doc.body.setAttribute('data-hos-theme', mode)
      }
    }

    function injectCss(tokensOnly) {
      var head = doc.head || doc.documentElement
      if (!head) return
      tokensStyleTag = q('style[data-plugin-css="' + TOKENS_CSS_ID + '"]')
      if (!tokensStyleTag) {
        tokensStyleTag = el('style')
        tokensStyleTag.setAttribute('data-plugin', NS)
        tokensStyleTag.setAttribute('data-plugin-css', TOKENS_CSS_ID)
        head.appendChild(tokensStyleTag)
      }
      var nextTokens = buildTokensCss(S)
      if (tokensStyleTag.textContent !== nextTokens) tokensStyleTag.textContent = nextTokens

      styleTag = q('style[data-plugin-css="' + CSS_ID + '"]')
      if (!styleTag) {
        styleTag = el('style')
        styleTag.setAttribute('data-plugin', NS)
        styleTag.setAttribute('data-plugin-css', CSS_ID)
        head.appendChild(styleTag)
        styleTag.textContent = getStaticCss()
      } else if (!tokensOnly && !styleTag.textContent) {
        styleTag.textContent = getStaticCss()
      }
    }

    function makeReticle() {
      var svg = svgEl('svg', { viewBox: '0 0 400 400', 'aria-hidden': 'true' })
      function arc(r, a0, a1, cls) {
        var rad = function (d) { return (d - 90) * Math.PI / 180 }
        var x0 = 200 + r * Math.cos(rad(a0)), y0 = 200 + r * Math.sin(rad(a0))
        var x1 = 200 + r * Math.cos(rad(a1)), y1 = 200 + r * Math.sin(rad(a1))
        var p = svgEl('path', {
          d: 'M' + x0.toFixed(2) + ' ' + y0.toFixed(2) + ' A' + r + ' ' + r + ' 0 ' + ((a1 - a0) > 180 ? 1 : 0) + ' 1 ' + x1.toFixed(2) + ' ' + y1.toFixed(2),
          'class': cls,
          'stroke-linecap': 'round'
        })
        return { node: p, x: x1, y: y1, x0: x0, y0: y0 }
      }
      var gA = svgEl('g', { 'class': 'hos-r-ra' }), a = arc(150, 215, 505, 'hos-r-a')
      gA.appendChild(a.node)
      gA.appendChild(svgEl('circle', { 'class': 'hos-r-dot', cx: a.x.toFixed(2), cy: a.y.toFixed(2), r: 6 }))
      svg.appendChild(gA)

      var gB = svgEl('g', { 'class': 'hos-r-rb' }), b = arc(104, 200, 490, 'hos-r-b')
      gB.appendChild(b.node)
      gB.appendChild(svgEl('circle', { 'class': 'hos-r-dot', cx: b.x0.toFixed(2), cy: b.y0.toFixed(2), r: 3.5, opacity: 0.6 }))
      svg.appendChild(gB)

      svg.appendChild(arc(62, 118, 242, 'hos-r-k').node)
      svg.appendChild(arc(62, 298, 422, 'hos-r-k').node)
      ;[[152, 132], [252, 268], [278, 150]].forEach(function (p) {
        svg.appendChild(svgEl('circle', { 'class': 'hos-r-o', cx: p[0], cy: p[1], r: 2.8 }))
      })
      for (var t = 0; t < 48; t++) {
        var rd = ((t / 48) * 360 - 90) * Math.PI / 180, lg = t % 4 === 0, r1 = lg ? 143 : 138
        svg.appendChild(svgEl('line', {
          'class': 'hos-r-t' + (lg ? ' m' : ''),
          x1: (200 + 133 * Math.cos(rd)).toFixed(2),
          y1: (200 + 133 * Math.sin(rd)).toFixed(2),
          x2: (200 + r1 * Math.cos(rd)).toFixed(2),
          y2: (200 + r1 * Math.sin(rd)).toFixed(2)
        }))
      }
      for (var d = 0; d < 40; d++) {
        var rr = ((d / 40) * 360 - 90) * Math.PI / 180, lit = d < 12
        svg.appendChild(svgEl('line', {
          'class': 'hos-r-d' + (lit ? ' lit' : ''),
          x1: (200 + 112 * Math.cos(rr)).toFixed(2),
          y1: (200 + 112 * Math.sin(rr)).toFixed(2),
          x2: (200 + (lit ? 120 : 116) * Math.cos(rr)).toFixed(2),
          y2: (200 + (lit ? 120 : 116) * Math.sin(rr)).toFixed(2)
        }))
      }
      svg.appendChild(svgEl('circle', {
        'class': 'hos-r-c', cx: 200, cy: 200, r: 150, pathLength: 100, 'stroke-dasharray': '8 92'
      }))
      return svg
    }

    function makeTrace() {
      var svg = svgEl('svg', { viewBox: '0 0 520 46', preserveAspectRatio: 'none', 'aria-hidden': 'true' })
      svg.appendChild(svgEl('line', { x1: 0, y1: 23, x2: 520, y2: 23, 'class': 'hos-t-b' }))
      for (var i = 0; i <= 20; i++) {
        svg.appendChild(svgEl('line', { x1: i * 26, y1: 19, x2: i * 26, y2: 27, 'class': 'hos-t-k' }))
      }
      var path = svgEl('path', { 'class': 'hos-t-l' })
      svg.appendChild(path)
      svg.appendChild(svgEl('line', { x1: 0, y1: 2, x2: 0, y2: 44, 'class': 'hos-t-c' }))
      tracePaths.push(path)
      drawTrace()
      return svg
    }

    function drawTrace() {
      if (!tracePaths.length) return
      var drift = Date.now() * 0.00034, ph = 2.31, dd = 'M0 23'
      for (var x = 0; x <= 520; x += 8) {
        var env = Math.sin((x / 520) * Math.PI)
        var amp = (Math.sin(x * 0.035 + ph + drift) * 5 + Math.sin(x * 0.011 + ph * 1.7 - drift * 0.62) * 3) * env
        dd += ' L' + x + ' ' + (23 + amp).toFixed(1)
      }
      tracePaths = tracePaths.filter(function (p) { return p.isConnected })
      for (var i = 0; i < tracePaths.length; i++) tracePaths[i].setAttribute('d', dd)
    }

    function buildChrome() {
      chrome = doc.getElementById('hos-chrome')
      if (chrome) return
      chrome = el('div', { id: 'hos-chrome', 'aria-hidden': 'true' }, [
        el('i', { className: 'hos-c tl' }),
        el('i', { className: 'hos-c tr' }),
        el('i', { className: 'hos-c bl' }),
        el('i', { className: 'hos-c br' }),
        el('div', { className: 'hos-foot' }, [
          el('span', { textContent: 'POWERED BY ANTIGRAVITY' }),
          el('i')
        ])
      ])
      if (doc.body.firstChild) doc.body.insertBefore(chrome, doc.body.firstChild)
      else doc.body.appendChild(chrome)
    }

    function findSidebarColumn() {
      var splitFirst = q('[data-testid="sidebar-split"] > div:first-child')
      if (splitFirst) return splitFirst
      var newBtn = q('[data-testid="new-conversation-button"]')
      if (newBtn && newBtn.closest) {
        var aside = newBtn.closest('aside')
        if (aside) return aside
      }
      return q('[data-hos-slot="sidebar"]') || q('[data-testid="conversation-list-sidebar"]')
    }

    /* 定位侧栏内部真正的纵向 flex-col 容器，避免误将 .hos-sys 插进外层横向 flex-row 壳体导致横向并排在中间 */
    function findSidebarStack(sb) {
      var cached = q('[data-hos-sb-stack="1"]', sb)
      if (cached) return cached
      var seed = q('[data-testid="conversation-list-sidebar"]', sb) || q('[data-testid="new-conversation-button"]', sb)
      if (!seed) return sb
      var best = null
      var cur = seed
      while (cur && sb.contains(cur)) {
        if (win.getComputedStyle) {
          var cs = win.getComputedStyle(cur)
          if (cs.display === 'flex' && cs.flexDirection === 'column') {
            best = cur
          }
        } else if (cur.tagName === 'ASIDE') {
          best = cur
        }
        if (cur === sb) break
        cur = cur.parentElement
      }
      return best || (seed.closest && seed.closest('aside')) || seed.parentElement || sb
    }

    function ensureSidebarParts() {
      var sb = findSidebarColumn()
      if (!sb) return
      var sbStack = findSidebarStack(sb)
      if (sbStack) {
        sbStack.setAttribute('data-hos-sb-stack', '1')
        var wp = sbStack.parentElement
        while (wp && wp !== sb && sb.contains(wp)) {
          wp.setAttribute('data-hos-sb-wrap', '1')
          wp = wp.parentElement
        }
      }

      var newBtn = q('[data-testid="new-conversation-button"]')
      if (newBtn && newBtn.parentNode && !q('.hos-brand-flow')) {
        var anchor = newBtn
        while (
          anchor.parentElement &&
          anchor.parentElement !== sb &&
          anchor.parentElement !== sbStack &&
          win.getComputedStyle &&
          win.getComputedStyle(anchor.parentElement).flexDirection === 'row'
        ) {
          anchor = anchor.parentElement
        }
        if (anchor.parentNode) {
          var brand = el('div', { className: 'hos-brand-flow', 'aria-hidden': 'true' }, [
            el('div', { className: 'b-row' }, [
              el('span', { className: 'b1', textContent: 'ANTIGRAVITY' }),
              el('span', { className: 'b3' }, [
                el('b', { textContent: 'HARNESS' }),
                el('span', { textContent: 'OS' })
              ])
            ]),
            el('div', { className: 'b2', textContent: 'AGENTIC WORKBENCH' })
          ])
          anchor.parentNode.insertBefore(brand, anchor)
        }
      }

      /* 若旧节点挂在错误的横向父级上，立即摘除重挂 */
      var existingSys = doc.querySelectorAll('.hos-sys')
      for (var si = 0; si < existingSys.length; si++) {
        if (existingSys[si].parentElement !== sbStack) {
          existingSys[si].remove()
        }
      }

      if (!q(':scope > .hos-sys', sbStack)) {
        var clkSpan = el('span', { className: 'clk', textContent: '--:--:--' })

        var cmdBtn = el('button', {
          type: 'button',
          className: 'hos-sys-act hos-cmd',
          title: '打开设置 → 外观 → Harness OS',
          'aria-label': '打开 Harness OS 外观设置',
          onclick: function (e) {
            if (e && e.stopPropagation) e.stopPropagation()
            openHarnessSettings()
          }
        }, [
          el('span', { className: 'k', textContent: '$' }),
          el('span', { textContent: 'agy status' })
        ])

        var pulsePeek = el('span', { className: 'hos-pulse-peek', hidden: '' })
        var pulseRow = el('div', {
          className: 'hos-pulse',
          role: 'toolbar',
          'aria-label': 'Pulse telemetry',
          hidden: ''
        })

        var sepWait = el('span', { className: 'hos-sep sep-wait', textContent: '·', hidden: '' })
        var btnWait = el('button', {
          type: 'button',
          className: 'hos-sys-act hos-pill hos-wait',
          title: '定位到当前等待确认或提问的卡片',
          hidden: '',
          onclick: function (e) {
            if (e && e.stopPropagation) e.stopPropagation()
            var radar = collectSidebarRadar()
            if (radar.waitingNode && typeof radar.waitingNode.scrollIntoView === 'function') {
              radar.waitingNode.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }
          }
        }, ['▲ waiting'])

        var sepBgRun = el('span', { className: 'hos-sep sep-bgrun', textContent: '·', hidden: '' })
        var btnBgRun = el('button', {
          type: 'button',
          className: 'hos-sys-act hos-pill hos-bgrun',
          title: '跳转到后台运行中的会话',
          hidden: '',
          onclick: function (e) {
            if (e && e.stopPropagation) e.stopPropagation()
            var rows = collectSidebarRadar().bgRunningRows
            if (!rows.length) return
            var target = rows[radarRunIdx % rows.length]
            radarRunIdx = (radarRunIdx + 1) % rows.length
            if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' })
            if (typeof target.click === 'function') target.click()
          }
        })

        var sepUnread = el('span', { className: 'hos-sep sep-unread', textContent: '·', hidden: '' })
        var btnUnread = el('button', {
          type: 'button',
          className: 'hos-sys-act hos-pill hos-unread',
          title: '跳转到后台已完成未读会话',
          hidden: '',
          onclick: function (e) {
            if (e && e.stopPropagation) e.stopPropagation()
            var rows = collectSidebarRadar().unreadRows
            if (!rows.length) return
            var target = rows[radarUnreadIdx % rows.length]
            radarUnreadIdx = (radarUnreadIdx + 1) % rows.length
            if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' })
            if (typeof target.click === 'function') target.click()
          }
        })

        var sepTurns = el('span', { className: 'hos-sep sep-turns', textContent: '·', hidden: '' })
        var btnTurns = el('button', {
          type: 'button',
          className: 'hos-sys-act hos-turns',
          title: '点击跳到对话底部（已在底部时回到首轮）',
          hidden: '',
          onclick: function (e) {
            if (e && e.stopPropagation) e.stopPropagation()
            jumpConversationEdge()
          }
        })

        var sys = el('div', { className: 'hos-sys', 'data-ag-no-i18n': '' }, [
          el('div', { className: 'r hos-head' }, [cmdBtn, pulsePeek, pulseRow, clkSpan]),
          el('div', { className: 'r hos-radar' }, [
            el('span', { className: 'v st' }, [
              el('i', { className: 'dot' }),
              el('span', { className: 'st-txt', textContent: 'ready' })
            ]),
            el('span', { className: 'hos-tele' }, [
              sepWait, btnWait,
              sepBgRun, btnBgRun,
              sepUnread, btnUnread,
              sepTurns, btnTurns
            ])
          ])
        ])
        var kids = sbStack.children
        var lastChild = kids && kids.length > 1 ? kids[kids.length - 1] : null
        var lastRect = lastChild && lastChild.getBoundingClientRect ? lastChild.getBoundingClientRect() : null
        if (lastChild && lastRect && lastRect.height > 0 && lastRect.height <= 80) {
          sbStack.insertBefore(sys, lastChild)
        } else {
          sbStack.appendChild(sys)
        }
      }

      /* 仅对分栏浅层外框壳体（depth <= 4）做交界重影竖线检测，严禁深入对话正文/主页子树扫描数千个 div 触发 O(N) 同步重排 */
      var splitRoot = q('[data-testid="sidebar-split"]')
      var sbRect = sb.getBoundingClientRect ? sb.getBoundingClientRect() : null
      if (splitRoot && sbRect && sbRect.width > 36) {
        var splitKidCount = splitRoot.children ? splitRoot.children.length : 0
        if (!seamScannedOnce || Math.abs(sbRect.right - lastSeamRight) >= 1 || splitKidCount !== lastSplitChildCount) {
          seamScannedOnce = true
          lastSeamRight = sbRect.right
          lastSplitChildCount = splitKidCount
          var singleDiv = splitRoot.children && splitRoot.children.length > 1 ? splitRoot.children[1] : null
          var checkSeamTree = function (parent, depth) {
            if (!parent || !parent.children || depth > 4) return
            for (var mi = 0; mi < parent.children.length; mi++) {
              var sn = parent.children[mi]
              var tag = sn.tagName
              if (tag !== 'DIV' && tag !== 'MAIN' && tag !== 'SECTION' && tag !== 'ASIDE') continue
              if (sn === sb || sb.contains(sn)) continue
              if (sn === singleDiv && !sn.hasAttribute('data-sash-handle')) continue
              if (sn.hasAttribute('data-sash-handle')) continue
              var sr = sn.getBoundingClientRect ? sn.getBoundingClientRect() : null
              if (sr && sr.height >= 120 && Math.abs(sr.left - sbRect.right) <= 4) {
                if (sr.width > 0 && sr.width <= 2) sn.setAttribute('data-hos-seam-dup', '1')
                else if (sr.width > 40) sn.setAttribute('data-hos-seam-pane', '1')
              } else {
                if (sn.hasAttribute('data-hos-seam-dup')) sn.removeAttribute('data-hos-seam-dup')
                if (sn.hasAttribute('data-hos-seam-pane')) sn.removeAttribute('data-hos-seam-pane')
              }
              var tid = sn.getAttribute ? (sn.getAttribute('data-testid') || '') : ''
              if (
                tid === 'conversation-view' ||
                tid === 'autoscroll-viewport' ||
                sn.hasAttribute('data-hos-slot') ||
                sn.hasAttribute('data-side-panel-body') ||
                sn.getAttribute('role') === 'dialog' ||
                (sn.classList && sn.classList.contains('agy-home'))
              ) {
                continue
              }
              checkSeamTree(sn, depth + 1)
            }
          }
          checkSeamTree(splitRoot, 1)
        }
      }
    }

    function isElementVisible(node) {
      if (!node || node.hidden || node.hasAttribute('hidden')) return false
      if (win.getComputedStyle && win.getComputedStyle(node).display === 'none') return false
      if (node.offsetParent !== null) return true
      var r = node.getBoundingClientRect()
      return r.width > 0 && r.height > 0
    }

    function ensureHero() {
      var home = q('.agy-home, [data-hos-slot="home"]')
      var inHome = isElementVisible(home)
      if (inHome) doc.body.setAttribute('data-hos-home', '1')
      else doc.body.removeAttribute('data-hos-home')

      var aux = q('[data-testid="overview-panel-host"], [data-testid="overview-panel"], [data-side-panel-body], [data-hos-slot="aux"]')
      var auxOpen = Boolean(isElementVisible(aux) && aux.getBoundingClientRect().width > 80)
      if (auxOpen) doc.body.setAttribute('data-hos-aux', '1')
      else doc.body.removeAttribute('data-hos-aux')

      if (!home) return
      var greeting = q('[data-testid="home-greeting"]', home)
      if (greeting) {
        if (!q(':scope > .hos-reticle', greeting)) {
          var ret = el('div', { className: 'hos-reticle', 'aria-hidden': 'true' }, [makeReticle()])
          greeting.insertBefore(ret, greeting.firstChild)
        }
        if (!q('.hos-hero-en', greeting)) {
          greeting.appendChild(el('span', { className: 'hos-hero-en', 'aria-hidden': 'true', textContent: 'AUTONOMOUS ENGINEERING · READY' }))
          greeting.appendChild(el('span', { className: 'hos-hero-rule', 'aria-hidden': 'true' }))
        }
      }
      if (!q('.hos-trace', home)) {
        var composerHost = q('[data-testid="agent-input-box"], #antigravity\\.agentSidePanelInputBox, [data-hos-composer="1"]', home)
        var traceNode = el('div', { className: 'hos-trace', 'aria-hidden': 'true' }, [makeTrace()])
        if (composerHost && composerHost.parentElement) {
          if (composerHost.nextSibling) composerHost.parentElement.insertBefore(traceNode, composerHost.nextSibling)
          else composerHost.parentElement.appendChild(traceNode)
        } else {
          home.appendChild(traceNode)
        }
      }
    }

    function syncStageBounds() {
      if (!chrome) return
      var bs = doc.body.style
      var sb = findSidebarColumn()
      var sbRect = sb && isElementVisible(sb) ? sb.getBoundingClientRect() : null
      var leftPx = sbRect && sbRect.width > 40 ? Math.round(sbRect.right + 20) : 20

      var topbar = q('[data-testid="pane-titlebar-toolbar"]')
      var tbRect = topbar && isElementVisible(topbar) ? topbar.getBoundingClientRect() : null
      var topPx = tbRect && tbRect.bottom > 0 && tbRect.bottom < 120 ? Math.round(tbRect.bottom + 16) : 52

      var home = q('.agy-home, [data-hos-slot="home"]')
      var homeRect = home && isElementVisible(home) ? home.getBoundingClientRect() : null
      var winW = win.innerWidth || 1440
      var rightPx = homeRect && homeRect.right > 0 ? Math.max(20, Math.round(winW - homeRect.right + 20)) : 20

      bs.setProperty('--hos-stage-l', leftPx + 'px')
      bs.setProperty('--hos-stage-t', topPx + 'px')
      bs.setProperty('--hos-stage-r', rightPx + 'px')
    }

    /* 仅匹配不带 hover:/focus:/dark: 等状态前缀的裸 Tailwind 类名，严防 hover:bg-muted / focus-visible:ring-2 误判成激活态 */
    function hasBareClass(cls, re) {
      var parts = String(cls || '').trim().split(/\s+/)
      for (var i = 0; i < parts.length; i++) {
        var t = parts[i]
        if (!t || t.indexOf(':') !== -1) continue
        if (re.test(t)) return true
      }
      return false
    }

    function findVisibleSettingsDialog() {
      var dlgs = doc.querySelectorAll('[role="dialog"], .agy-dialog, .settings-modal-container')
      var fallback = null
      for (var i = 0; i < dlgs.length; i++) {
        var d = dlgs[i]
        if (!isElementVisible(d)) continue
        if (d.closest && d.closest('[data-ag-pulse-bar], .hos-sys')) continue
        if (
          q('input[type="search"], input[placeholder*="Search" i], input[placeholder*="搜索"], [data-testid*="settings-nav-item" i], [data-hos-settings-body]', d)
        ) {
          return d
        }
        if (!fallback) fallback = d
      }
      return fallback
    }

    function polishSettingsDialog() {
      var dlg = findVisibleSettingsDialog()
      if (!dlg) return

      /* 先清理旧版可能残留的中间层标记，保证后续盒模型测量不受干扰 */
      dlg.querySelectorAll('[data-hos-search-mid]').forEach(function (n) {
        n.removeAttribute('data-hos-search-mid')
      })

      /* 1. 定位设置弹窗的左侧导航栏（宽 140~320px、高 >= 180px 的侧栏容器，兼容无布局测试环境） */
      var dlgSidebar = null
      var sInp = q('input[type="search"], input[placeholder*="Search" i], input[placeholder*="搜索"]', dlg)
      if (sInp) {
        var sw = sInp.parentElement
        while (sw && sw !== dlg) {
          var swr = sw.getBoundingClientRect()
          if (swr.height >= 180 && swr.width >= 140 && swr.width <= 320) {
            dlgSidebar = sw
          }
          sw = sw.parentElement
        }
      }
      if (!dlgSidebar) {
        var asides = dlg.querySelectorAll('aside, nav')
        for (var ai = 0; ai < asides.length; ai++) {
          var ar = asides[ai].getBoundingClientRect()
          if ((ar.width === 0 && ar.height === 0) || (ar.height >= 140 && ar.width >= 120 && ar.width <= 320)) {
            dlgSidebar = asides[ai]
            break
          }
        }
      }
      if (dlgSidebar && dlgSidebar !== dlg) {
        dlgSidebar.setAttribute('data-hos-dlg-sidebar', '1')
      }

      /* 2. 搜索框去双层边：仅给真正内缩于侧栏内部的搜索框挂单层细线，严禁误抓外层 p-2/p-3 贴边头部容器 */
      if (sInp) {
        sInp.setAttribute('data-hos-search-inner', '1')
        var sbRect = dlgSidebar ? dlgSidebar.getBoundingClientRect() : null
        var sParent = sInp.parentElement
        if (sParent && sParent !== dlg && sParent !== dlgSidebar) {
          if (!sParent.hasAttribute('data-hos-search-flush')) {
            var spRect = sParent.getBoundingClientRect()
            var noLayout = spRect.width === 0 && spRect.height === 0
            var isInsetFromSidebar =
              noLayout ||
              !sbRect ||
              sbRect.width === 0 ||
              (spRect.width > 0 && spRect.width <= sbRect.width - 6 && spRect.left >= sbRect.left + 3)

            if (isInsetFromSidebar) {
              var targetBox = sParent
              var sGrand = sParent.parentElement
              if (!noLayout && sGrand && sGrand !== dlg && sGrand !== dlgSidebar) {
                var sgRect = sGrand.getBoundingClientRect()
                var grandInset = sbRect && sbRect.width > 0
                  ? (sgRect.height > 0 && sgRect.height <= 42 && sgRect.width <= sbRect.width - 6 && sgRect.left >= sbRect.left + 3 && sgRect.top >= sbRect.top + 3)
                  : (sgRect.height > 0 && sgRect.height <= 40 && sgRect.width <= spRect.width + 4)
                if (grandInset) {
                  targetBox = sGrand
                  sParent.setAttribute('data-hos-search-mid', '1')
                }
              }
              dlg.querySelectorAll('[data-hos-search-box]').forEach(function (n) {
                if (n !== targetBox) n.removeAttribute('data-hos-search-box')
              })
              targetBox.setAttribute('data-hos-search-box', '1')
            } else if (spRect.height > 0 && spRect.height <= 46) {
              dlg.querySelectorAll('[data-hos-search-box]').forEach(function (n) { n.removeAttribute('data-hos-search-box') })
              sParent.setAttribute('data-hos-search-flush', '1')
            }
          }
        }
      }

      /* 3. 定位右侧主面板当前可见标题（跳过 Radix sr-only 隐藏标题），同步左侧导航纯黑选中态 */
      var headings = dlg.querySelectorAll('div.p-6 h2, div.p-6 h1, h2, h1')
      var activeTitle = ''
      for (var hi = 0; hi < headings.length; hi++) {
        var hNode = headings[hi]
        if (dlgSidebar && dlgSidebar.contains(hNode)) continue
        if (hNode.closest && hNode.closest('#' + SETTINGS_SEC_ID)) continue
        if (hasBareClass(hNode.className, /^sr-only$/)) continue
        var hRect = hNode.getBoundingClientRect()
        if ((hRect.width > 0 && hRect.width <= 2) || (hRect.height > 0 && hRect.height <= 2)) continue
        var hTxt = (hNode.textContent || '').trim()
        if (hTxt) {
          activeTitle = hTxt
          break
        }
      }

      if (dlgSidebar) {
        var navItems = dlgSidebar.querySelectorAll('button, a, [role="tab"], [role="button"], [role="menuitem"]')
        for (var ni = 0; ni < navItems.length; ni++) {
          var nb = navItems[ni]
          if (nb.querySelector && nb.querySelector('input')) continue
          var nTxt = (nb.textContent || '').trim()
          var nCls = String(nb.className || '')
          var isNavOn =
            nb.getAttribute('aria-current') === 'page' ||
            nb.getAttribute('aria-selected') === 'true' ||
            nb.getAttribute('aria-pressed') === 'true' ||
            nb.getAttribute('data-active') === 'true' ||
            nb.getAttribute('data-selected') === 'true' ||
            nb.getAttribute('data-state') === 'active' ||
            nb.getAttribute('data-state') === 'selected' ||
            Boolean(activeTitle && nTxt === activeTitle) ||
            hasBareClass(nCls, /^(bg-secondary|bg-sidebar-secondary|bg-sidebar-accent|bg-sidebar-muted|bg-accent|bg-muted)(?:\/\d+)?$/)
          if (isNavOn) nb.setAttribute('data-hos-nav-active', '1')
          else nb.removeAttribute('data-hos-nav-active')
        }
      }

      /* 3. 右侧控件精细归类：区分紧凑分段胶囊 vs 大尺寸布局卡片（如「知识工作 / 软件工程」） */
      var candidates = dlg.querySelectorAll('button, [role="radio"]')
      for (var i = 0; i < candidates.length; i++) {
        var b = candidates[i]
        if (b.closest('#' + SETTINGS_SEC_ID)) continue
        if (dlgSidebar && dlgSidebar.contains(b)) continue
        var br = b.getBoundingClientRect()

        var p = b.parentElement
        if (p && p.children && p.children.length >= 2 && p.children.length <= 4) {
          var pr = p.getBoundingClientRect()
          var pDisp = win.getComputedStyle ? win.getComputedStyle(p).display : ''
          var allBtnSiblings = true
          for (var s = 0; s < p.children.length; s++) {
            if (p.children[s].tagName !== 'BUTTON') { allBtnSiblings = false; break }
          }
          if (allBtnSiblings && pr.height > 18 && pr.height <= 42 && br.height <= 40 && br.width < 180 && pDisp !== 'grid') {
            p.setAttribute('data-hos-seg-group', '1')
            var cls = String(b.className || '')
            var segChk = b.getAttribute('aria-checked')
            var segPrs = b.getAttribute('aria-pressed')
            var segSt = b.getAttribute('data-state')
            var isSegActive = false
            if (segChk === 'true' || segPrs === 'true' || segSt === 'active' || segSt === 'on' || b.hasAttribute('data-pressed')) {
              isSegActive = true
            } else if (segChk === 'false' || segPrs === 'false' || segSt === 'inactive' || segSt === 'off') {
              isSegActive = false
            } else {
              isSegActive = hasBareClass(cls, /^(bg-background|bg-card|bg-white|shadow|shadow-sm|shadow-xs|font-medium)$/) && !hasBareClass(cls, /^text-muted/)
            }
            b.setAttribute('data-hos-seg', isSegActive ? 'active' : 'idle')
            continue
          }
        }

        var bCls = String(b.className || '')
        if (br.height >= 58 && br.width >= 140) {
          b.setAttribute('data-hos-choice-card', '1')
          var ariaChk = b.getAttribute('aria-checked')
          var ariaPrs = b.getAttribute('aria-pressed')
          var dState = b.getAttribute('data-state')
          var cardOn = false
          if (ariaChk === 'true' || ariaPrs === 'true' || dState === 'checked' || dState === 'active' || b.getAttribute('data-selected') === 'true' || b.hasAttribute('data-pressed')) {
            cardOn = true
          } else if (ariaChk === 'false' || ariaPrs === 'false' || dState === 'unchecked' || dState === 'inactive') {
            cardOn = false
          } else {
            cardOn = hasBareClass(bCls, /^(border-primary|border-brand|border-foreground|border-orange|border-accent|bg-primary|bg-secondary|bg-muted|bg-accent|ring-1|ring-2)/)
          }
          if (cardOn) b.setAttribute('data-hos-card-active', '1')
          else b.removeAttribute('data-hos-card-active')
        } else if (b.tagName === 'BUTTON') {
          if (br.height >= 22 && br.height <= 36 && br.width >= 36 && br.width <= 120 && !b.getAttribute('role') && !b.getAttribute('aria-haspopup')) {
            b.setAttribute('data-hos-inline-btn', '1')
          }
        }
      }
    }

    function pad(n) { return (n < 10 ? '0' : '') + n }

    function setHidden(node, hide) {
      if (!node) return
      if (hide) {
        node.hidden = true
        node.setAttribute('hidden', '')
      } else {
        node.hidden = false
        node.removeAttribute('hidden')
      }
    }

    function jumpConversationEdge() {
      var cvs = doc.querySelectorAll('[data-testid="conversation-view"], [data-hos-slot="conversation"]')
      var activeCv = null
      for (var i = 0; i < cvs.length; i++) {
        if (!isElementVisible(cvs[i])) continue
        if (cvs[i].closest && cvs[i].closest('[data-testid="subagent-tab-conversation"]')) continue
        activeCv = cvs[i]
        break
      }
      if (!activeCv) return
      var scroller = q('[data-testid="autoscroll-viewport"]', activeCv)
      if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 4) {
        var kids = activeCv.querySelectorAll('div')
        for (var ki = 0; ki < kids.length; ki++) {
          if (kids[ki].scrollHeight > kids[ki].clientHeight + 16) {
            scroller = kids[ki]
            break
          }
        }
      }
      if (scroller && scroller.scrollHeight > scroller.clientHeight + 4 && typeof scroller.scrollTo === 'function') {
        var nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 48
        scroller.scrollTo({ top: nearBottom ? 0 : scroller.scrollHeight, behavior: 'smooth' })
        return
      }
      var bubbles = activeCv.querySelectorAll('[data-testid="user-message-bubble"], .agy-user-bubble')
      if (bubbles.length) {
        var last = bubbles[bubbles.length - 1]
        if (typeof last.scrollIntoView === 'function') last.scrollIntoView({ behavior: 'smooth', block: 'end' })
      }
    }

    /* 扫描侧栏所有会话的后台运行态、未读完成态，以及当前主对话轮数与待确认卡片 */
    function collectSidebarRadar() {
      var bgRunningRows = []
      var unreadRows = []
      var rows = doc.querySelectorAll('[data-testid="conversation-row-sidebar"], .agy-sidebar-row')
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i]
        if (r.getAttribute('data-selected') === 'true') continue
        var isRowRun = Boolean(
          r.getAttribute('data-hos-row-running') === 'true' ||
          q('[data-testid="status-loading-spinner"]', r)
        )
        if (isRowRun) {
          bgRunningRows.push(r)
          continue
        }
        var hasUnreadDot = Boolean(
          r.getAttribute('data-hos-row-unread') === 'true' ||
          q('[data-agent-state-dot]', r)
        )
        if (!hasUnreadDot) {
          var badges = r.querySelectorAll('span, div')
          for (var bi = 0; bi < badges.length; bi++) {
            var bd = badges[bi]
            if (bd.getAttribute('data-testid') === 'status-loading-spinner') continue
            if (bd.children && bd.children.length === 1) {
              var inner = bd.children[0]
              if (
                (inner.tagName === 'SPAN' || inner.tagName === 'DIV') &&
                inner.children.length === 0 &&
                !(inner.textContent || '').trim()
              ) {
                hasUnreadDot = true
                break
              }
            }
          }
        }
        if (hasUnreadDot) unreadRows.push(r)
      }

      var waitingNode = null
      var takeovers = doc.querySelectorAll('[data-testid="interaction-takeover-card"], .agy-takeover-frame, [data-testid="side-question-panel"]')
      for (var ti = 0; ti < takeovers.length; ti++) {
        if (isElementVisible(takeovers[ti])) {
          waitingNode = takeovers[ti]
          break
        }
      }

      var turnCount = 0
      var cvs = doc.querySelectorAll('[data-testid="conversation-view"], [data-hos-slot="conversation"]')
      for (var ci = 0; ci < cvs.length; ci++) {
        var cv = cvs[ci]
        if (!isElementVisible(cv)) continue
        if (cv.closest && cv.closest('[data-testid="subagent-tab-conversation"]')) continue
        turnCount = cv.querySelectorAll('[data-testid="user-message-bubble"], .agy-user-bubble').length
        break
      }

      return {
        bgRunningRows: bgRunningRows,
        unreadRows: unreadRows,
        waitingNode: waitingNode,
        turnCount: turnCount
      }
    }

    function triggerHostActivate(node) {
      if (!node) return
      try {
        if (typeof win.PointerEvent === 'function') {
          node.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
        }
        if (typeof win.MouseEvent === 'function') {
          node.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
        }
        if (typeof win.PointerEvent === 'function') {
          node.dispatchEvent(new win.PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0 }))
        }
        if (typeof win.MouseEvent === 'function') {
          node.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }))
        }
      } catch (e) { /* ignore synthetic event error */ }
      if (typeof node.click === 'function') node.click()
    }

    function findAppearanceNavButton(dlg) {
      if (!dlg) return null
      var byTestId = q('[data-testid="settings-nav-item-appearance"], [data-testid*="nav-item-appearance" i]', dlg)
      if (byTestId) return byTestId
      var navBtns = dlg.querySelectorAll('button, a, [role="tab"], [role="menuitem"], [role="button"]')
      var loose = null
      for (var ni = 0; ni < navBtns.length; ni++) {
        var nb = navBtns[ni]
        if (nb.closest && nb.closest('#' + SETTINGS_SEC_ID)) continue
        var nTxt = (nb.textContent || '').replace(/\s+/g, ' ').trim()
        if (/^(Appearance|外观|外觀|外観)$/i.test(nTxt)) return nb
        if (!loose && nTxt.length <= 16 && /(?:Appearance|外观|外觀|外観)/i.test(nTxt)) loose = nb
      }
      return loose
    }

    function openHarnessSettings() {
      if (initCfg.managedByUnified && win.__harnessStudio && typeof win.__harnessStudio.open === 'function') {
        try { win.__harnessStudio.open('appearance'); return } catch (e) {}
      }
      function focusSec() {
        mountSettingsSection()
        var sec = doc.getElementById(SETTINGS_SEC_ID)
        if (!sec || !isElementVisible(sec)) return false
        var sc = sec.parentElement
        while (sc && sc !== doc.body) {
          if (win.getComputedStyle) {
            var oy = win.getComputedStyle(sc).overflowY
            if ((oy === 'auto' || oy === 'scroll') && sc.scrollHeight > sc.clientHeight) {
              var sr = sc.getBoundingClientRect()
              var tr = sec.getBoundingClientRect()
              if (typeof sc.scrollTo === 'function') {
                sc.scrollTo({ top: Math.max(0, sc.scrollTop + (tr.top - sr.top) - 16), behavior: 'smooth' })
              } else {
                sc.scrollTop = Math.max(0, sc.scrollTop + (tr.top - sr.top) - 16)
              }
              break
            }
          }
          sc = sc.parentElement
        }
        if (typeof sec.scrollIntoView === 'function') {
          sec.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
        polishSettingsDialog()
        sec.setAttribute('data-hos-flash', '1')
        if (flashTimer && win.clearTimeout) win.clearTimeout(flashTimer)
        if (win.setTimeout) {
          flashTimer = win.setTimeout(function () {
            flashTimer = 0
            sec.removeAttribute('data-hos-flash')
          }, 900)
        }
        return true
      }

      if (focusSec()) return

      var dlg = findVisibleSettingsDialog()
      if (!dlg) {
        var sb = findSidebarColumn()
        var scope = sb || doc
        var settingsBtn = q('[data-testid*="settings" i]', scope)
        if (!settingsBtn) {
          var btns = scope.querySelectorAll('button, a, [role="button"]')
          var looseSetBtn = null
          for (var i = 0; i < btns.length; i++) {
            var b = btns[i]
            if (b.closest && b.closest('.hos-sys')) continue
            var txt = (b.textContent || '').replace(/\s+/g, ' ').trim()
            var aria = (b.getAttribute('aria-label') || '').trim()
            if (/^(Settings|设置|設定|外観|Einstellungen|Paramètres)$/i.test(txt) || /\bsettings\b|设置|設定/i.test(aria)) {
              settingsBtn = b
              break
            }
            if (!looseSetBtn && txt.length <= 24 && /\bsettings\b|设置|設定/i.test(txt)) {
              looseSetBtn = b
            }
          }
          if (!settingsBtn) settingsBtn = looseSetBtn
        }
        if (settingsBtn) triggerHostActivate(settingsBtn)
      }

      var attempts = 0
      var lastNavClickAt = 0
      function stepToAppearance() {
        attempts++
        if (focusSec()) return
        var openDlg = findVisibleSettingsDialog()
        if (openDlg) {
          var appBtn = findAppearanceNavButton(openDlg)
          var nowMs = Date.now()
          if (appBtn && (!lastNavClickAt || nowMs - lastNavClickAt >= 240)) {
            lastNavClickAt = nowMs
            triggerHostActivate(appBtn)
          }
          if (focusSec()) return
        }
        if (attempts < 24 && win.setTimeout) {
          openSettingsTimer = win.setTimeout(stepToAppearance, 50)
        }
      }

      if (openSettingsTimer && win.clearTimeout) win.clearTimeout(openSettingsTimer)
      stepToAppearance()
    }

    /* 动态同步输入框与宿主外层季节覆盖层的高度差及底部齐平裁剪量，确保积雪脊线零下垂弯钩贴死切角框顶边 */
    function syncSeasonalComposer() {
      var hosts = doc.querySelectorAll('#antigravity\\.agentSidePanelInputBox, [data-testid="agent-input-box"]')
      for (var i = 0; i < hosts.length; i++) {
        var host = hosts[i]
        if (S.seasonal === 'off') {
          host.removeAttribute('data-hos-seasonal-host')
          host.style.removeProperty('--hos-seasonal-top')
          host.style.removeProperty('--hos-seasonal-clip-b')
          continue
        }
        var ov = q('[data-testid="holiday-snow-overlay"], [data-testid*="seasonal-"][data-testid*="overlay"], [data-testid*="festive-"][data-testid*="overlay"]', host)
        var card = q('.surface-composer-card, [data-hos-composer="1"]', host)
        if (ov && card) {
          host.setAttribute('data-hos-seasonal-host', '1')
          var hr = host.getBoundingClientRect()
          var cr = card.getBoundingClientRect()
          var topPx = (hr.height > 0 && cr.height > 0) ? Math.max(0, Math.round(cr.top - hr.top)) : 0
          host.style.setProperty('--hos-seasonal-top', topPx + 'px')
          var cv = q('canvas', ov)
          if (cv && cr.height > 0) {
            var cvr = cv.getBoundingClientRect()
            var clipB = cvr.height > 0 ? Math.max(0, Math.ceil(cvr.bottom - cr.top)) : 0
            host.style.setProperty('--hos-seasonal-clip-b', clipB + 'px')
          }
        } else {
          host.removeAttribute('data-hos-seasonal-host')
          host.style.removeProperty('--hos-seasonal-top')
          host.style.removeProperty('--hos-seasonal-clip-b')
        }
      }
    }

    /* 为方案 C 四枚遥测微标构建 16x16 单色几何 SVG（配额与上下文内嵌动态液位填充块 .p-fill） */
    function makePulseGlyphSvg(cardId) {
      var svg = svgEl('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' })
      if (cardId === 'speed') {
        svg.appendChild(svgEl('path', { d: 'M1.5 8.5h2.8l1.9-5 2.8 9 2-4h3.5' }))
      } else if (cardId === 'cache') {
        svg.appendChild(svgEl('path', { d: 'M2.5 3.5h11v3.2h-11zM2.5 9.3h11v3.2h-11z' }))
      } else if (cardId === 'quota') {
        svg.appendChild(svgEl('path', { d: 'M2.5 2.5h11v11h-11z' }))
        svg.appendChild(svgEl('rect', { 'class': 'p-fill', x: '4.2', y: '4.2', width: '7.6', height: '7.6' }))
        svg.appendChild(svgEl('path', { 'class': 'p-hand', d: 'M5.5 10.5l4.5-4.5' }))
      } else {
        svg.appendChild(svgEl('path', { d: 'M2.5 2.5h11v11h-11z' }))
        svg.appendChild(svgEl('rect', { 'class': 'p-fill', x: '4.5', y: '8.5', width: '7', height: '3' }))
      }
      return svg
    }

    function updatePulseGlyphFill(svg, cardId, pctNum) {
      if (!svg || (cardId !== 'quota' && cardId !== 'context')) return
      var rect = q('.p-fill', svg)
      var hand = q('.p-hand', svg)
      if (!rect) return
      if (typeof pctNum !== 'number' || isNaN(pctNum)) {
        rect.setAttribute('height', '0')
        if (hand) hand.removeAttribute('display')
        return
      }
      if (hand) hand.setAttribute('display', 'none')
      var clamped = Math.max(0, Math.min(100, pctNum))
      var maxH = cardId === 'quota' ? 7.6 : 7.0
      var baseBot = cardId === 'quota' ? 11.8 : 11.5
      var h = Math.max(clamped > 0 ? 1.1 : 0, +(maxH * (clamped / 100)).toFixed(2))
      var y = +(baseBot - h).toFixed(2)
      rect.setAttribute('y', String(y))
      rect.setAttribute('height', String(h))
    }

    function extractPulseChipMeta(pulseNode, chip) {
      var sr = pulseNode.shadowRoot
      var id = chip.getAttribute('data-card') || ''
      var expanded = chip.getAttribute('aria-expanded') === 'true'
      var tip = (chip.getAttribute('title') || chip.getAttribute('aria-label') || id).trim()
      var key = id.slice(0, 3).toUpperCase()
      var val = '—'
      var peek = ''
      var tone = ''
      var pctNum = null

      if (id === 'speed') {
        key = 'SPD'
        var tpsEl = q('#tps', chip)
        var rawTps = tpsEl ? (tpsEl.textContent || '').trim() : ''
        if (/^\d+(?:\.\d+)?$/.test(rawTps)) {
          var num = parseFloat(rawTps)
          val = (num > 0 && num < 10 && rawTps.indexOf('.') !== -1) ? num.toFixed(1) : String(Math.round(num))
          peek = val + ' t/s'
        } else {
          peek = 'SPD —'
        }
        var rateEl = sr ? q('#latest-rate', sr) : null
        var isBuffered = Boolean(rateEl && rateEl.getAttribute('data-rate-state') === 'buffered')
        if (chip.getAttribute('data-running') === 'true') {
          tone = isBuffered ? 'warn' : 'live'
        }
      } else if (id === 'cache') {
        var cMode = pulseNode.getAttribute('data-cache-chip-mode') || 'both'
        var hitEl = q('#cache-hit', chip)
        var numEl = q('#cache-total-num', chip)
        var hitTxt = hitEl ? (hitEl.textContent || '').trim() : ''
        var numTxt = numEl ? (numEl.textContent || '').trim() : ''
        if (cMode === 'hit') {
          key = 'HIT'
          val = hitTxt || '—'
        } else {
          key = 'TOK'
          val = numTxt || '—'
        }
        peek = key + ' ' + val
        if (pulseNode.getAttribute('data-collection') === 'limited' || chip.getAttribute('data-task-current-only') === 'true') {
          tone = 'warn'
        }
      } else if (id === 'quota') {
        key = 'QTA'
        var qEl = q('#quota-text', chip)
        var qStrong = qEl ? q('strong', qEl) : null
        var qSource = (qStrong ? qStrong.textContent : (qEl ? qEl.textContent : '')) || ''
        var qMatch = /(\d+)%/.exec(qSource)
        if (!qMatch && qEl) qMatch = /(\d+)%/.exec(qEl.textContent || '')
        if (qMatch) {
          pctNum = parseInt(qMatch[1], 10)
          val = pctNum + '%'
        }
        peek = 'QTA ' + val

        /* 融合剩余百分比阈值（≤25% 警告 / ≤10% 危险）与消耗速率预测（预计提前耗尽紧迫度） */
        var qLvl = chip.getAttribute('data-quota-level') || chip.getAttribute('data-quota-dot') || ''
        var paceEl = sr ? q('#quota-pace', sr) : null
        var paceVis = Boolean(paceEl && !paceEl.hidden && !paceEl.hasAttribute('hidden'))
        var paceCrit = Boolean(paceVis && paceEl.getAttribute('data-critical') === 'true')
        var paceKind = paceVis ? (paceEl.getAttribute('data-pace') || '') : ''

        if (qLvl === 'danger' || paceCrit || (pctNum !== null && pctNum <= 10)) {
          tone = 'danger'
        } else if (qLvl === 'warn' || paceKind === 'exhaust' || paceKind === 'tight' || (pctNum !== null && pctNum <= 25)) {
          tone = 'warn'
        }
      } else if (id === 'context') {
        key = 'CTX'
        var ctxEl = q('#context-percent', chip)
        var ctxTxt = ctxEl ? (ctxEl.textContent || '').trim() : ''
        var cMatch = /(\d+)%/.exec(ctxTxt)
        if (cMatch) {
          pctNum = parseInt(cMatch[1], 10)
          val = pctNum + '%'
        } else if (ctxTxt) {
          val = ctxTxt
        }
        peek = 'CTX ' + val

        /* 融合上下文容量告警（≥75% 警告 / ≥90% 快爆窗危险）与单轮膨胀告警 */
        var cAlert = chip.getAttribute('data-alert') || ''
        var bloatEl = sr ? q('#context-bloat-pill', sr) : null
        var bloatVis = Boolean(bloatEl && !bloatEl.hidden && !bloatEl.hasAttribute('hidden'))
        var bloatCrit = Boolean(bloatVis && bloatEl.getAttribute('data-critical') === 'true')

        if (cAlert === 'danger' || bloatCrit || (pctNum !== null && pctNum >= 90)) {
          tone = 'danger'
        } else if (cAlert === 'warning' || bloatVis || (pctNum !== null && pctNum >= 75)) {
          tone = 'warn'
        } else if (chip.getAttribute('data-update-available') === 'true') {
          tone = 'live'
        }
      }
      return { id: id, key: key, val: val, peek: peek || (key + ' ' + val), pctNum: pctNum, tone: tone, expanded: expanded, tip: tip, sourceChip: chip }
    }

    function teardownPulseBridge() {
      var bars = doc.querySelectorAll('[data-ag-pulse-bar],[data-hos-pulse-docked]')
      for (var i = 0; i < bars.length; i++) {
        var n = bars[i]
        n.removeAttribute('data-hos-pulse-docked')
        if (n.style && typeof n.style.removeProperty === 'function') {
          n.style.removeProperty('--hos-pulse-x')
          n.style.removeProperty('--hos-pulse-b')
        }
        if (n.shadowRoot) {
          var st = q('#' + PULSE_STYLE_ID, n.shadowRoot)
          if (st) st.remove()
        }
      }
    }

    function schedulePulseSync() {
      if (pulseSyncTimer && win.clearTimeout) win.clearTimeout(pulseSyncTimer)
      if (win.setTimeout) {
        pulseSyncTimer = win.setTimeout(function () {
          pulseSyncTimer = 0
          if (started && S.enabled) syncPulseBridge()
        }, 16)
      }
    }

    /* 自动探测 antigravity-pulse，折叠原位条、注入 Shadow 切角皮肤，并以方案 C 两行几何微标停靠左下角 */
    function syncPulseBridge() {
      var sys = q('.hos-sys')
      var pulseRow = sys ? q('.hos-pulse', sys) : null
      var peekEl = sys ? q('.hos-pulse-peek', sys) : null
      var headRow = sys ? q('.hos-head', sys) : null
      var radarRow = sys ? q('.hos-radar', sys) : null
      var clkEl = sys ? q('.clk', sys) : null
      var allBars = doc.querySelectorAll('[data-ag-pulse-bar="true"]')

      function placeClock(withPulse) {
        if (!clkEl || !headRow || !radarRow) return
        var target = withPulse ? radarRow : headRow
        if (clkEl.parentElement !== target) target.appendChild(clkEl)
      }

      if (!sys || !pulseRow || !allBars.length) {
        if (pulseRow) setHidden(pulseRow, true)
        if (peekEl) setHidden(peekEl, true)
        placeClock(false)
        return
      }

      var isDark = isHostDark()
      var sig = VERSION + '|' + S.accent + '|' + (isDark ? 'dark' : 'light')
      var sysRect = sys.getBoundingClientRect ? sys.getBoundingClientRect() : null
      var winH = win.innerHeight || 900
      var anchorX = (sysRect && sysRect.width > 0) ? Math.max(8, Math.round(sysRect.left + 10)) : 10
      var anchorB = (sysRect && sysRect.height > 0 && sysRect.top > 0) ? Math.max(12, Math.round(winH - sysRect.top + 6)) : 64

      var primaryBar = doc.getElementById('ag-pulse-status-bar')
      if (!primaryBar || !primaryBar.shadowRoot) {
        primaryBar = null
        for (var bi = 0; bi < allBars.length; bi++) {
          if (allBars[bi].shadowRoot) {
            primaryBar = allBars[bi]
            if (allBars[bi].getAttribute('data-scope') === 'main') break
          }
        }
      }

      var shadowCss = null
      for (var i = 0; i < allBars.length; i++) {
        var barNode = allBars[i]
        if (!barNode.shadowRoot) continue
        barNode.setAttribute('data-hos-pulse-docked', '1')
        barNode.style.setProperty('--hos-pulse-x', anchorX + 'px')
        barNode.style.setProperty('--hos-pulse-b', anchorB + 'px')
        var st = q('#' + PULSE_STYLE_ID, barNode.shadowRoot)
        if (!st) {
          st = el('style', { id: PULSE_STYLE_ID })
          barNode.shadowRoot.appendChild(st)
        }
        if (st.getAttribute('data-hos-sig') !== sig) {
          if (shadowCss === null) shadowCss = buildPulseShadowCss(S, isDark)
          st.textContent = shadowCss
          st.setAttribute('data-hos-sig', sig)
        }
      }

      if (!primaryBar || !primaryBar.shadowRoot || primaryBar.style.visibility === 'hidden') {
        setHidden(pulseRow, true)
        if (peekEl) setHidden(peekEl, true)
        placeClock(false)
        return
      }

      var settingsDlg = q('#pulse-settings-dialog', primaryBar.shadowRoot)
      var isPulseSettingsOpen = Boolean(settingsDlg && !settingsDlg.hidden)
      var rawChips = primaryBar.shadowRoot.querySelectorAll('[data-card]')
      var metas = []
      for (var ci = 0; ci < rawChips.length; ci++) {
        if (rawChips[ci].hidden) continue
        metas.push(extractPulseChipMeta(primaryBar, rawChips[ci]))
      }

      if (!metas.length) {
        setHidden(pulseRow, true)
        if (peekEl) setHidden(peekEl, true)
        placeClock(false)
        return
      }

      setHidden(pulseRow, false)
      placeClock(true)

      var existingBtns = pulseRow.querySelectorAll('.hos-pulse-chip')
      var needRebuild = existingBtns.length !== metas.length
      if (!needRebuild) {
        for (var mi = 0; mi < metas.length; mi++) {
          if (existingBtns[mi].getAttribute('data-pulse-id') !== metas[mi].id) {
            needRebuild = true
            break
          }
        }
      }

      if (needRebuild) {
        while (pulseRow.firstChild) pulseRow.removeChild(pulseRow.firstChild)
        for (var nb = 0; nb < metas.length; nb++) {
          ;(function (cardId) {
            var ico = makePulseGlyphSvg(cardId)
            var pv = el('span', { className: 'pv' })
            var btn = el('button', {
              type: 'button',
              className: 'hos-pulse-chip',
              'data-pulse-id': cardId,
              onpointerenter: function () {
                btn._hovered = true
                syncPulseBridge()
              },
              onpointerleave: function () {
                btn._hovered = false
                syncPulseBridge()
              },
              onpointerdown: function (e) {
                /* 阻止冒泡到 document pointerdown，避免 antigravity-pulse 提前关闭已展开卡片导致 toggle 反转 */
                if (e && e.stopPropagation) e.stopPropagation()
                var liveChip = primaryBar && primaryBar.shadowRoot
                  ? primaryBar.shadowRoot.querySelector('[data-card="' + cardId + '"]')
                  : null
                btn._wasOpen = Boolean(liveChip && liveChip.getAttribute('aria-expanded') === 'true')
              },
              onclick: function (e) {
                if (e && e.stopPropagation) e.stopPropagation()
                var hostNode = doc.getElementById('ag-pulse-status-bar') || q('[data-ag-pulse-bar="true"]')
                if (!hostNode || !hostNode.shadowRoot) return
                var liveChip = hostNode.shadowRoot.querySelector('[data-card="' + cardId + '"]')
                if (!liveChip) return
                var currentlyOpen = liveChip.getAttribute('aria-expanded') === 'true' || Boolean(btn._wasOpen)
                btn._wasOpen = false
                if (currentlyOpen) {
                  try {
                    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
                  } catch (err) { /* ignore */ }
                } else {
                  if (hostNode.getAttribute('data-layout') === 'blocked') {
                    hostNode.setAttribute('data-layout', 'ready')
                  }
                  liveChip.click()
                }
                syncPulseBridge()
                schedulePulseSync()
              }
            }, [ico, pv])
            pulseRow.appendChild(btn)
          })(metas[nb].id)
        }
        existingBtns = pulseRow.querySelectorAll('.hos-pulse-chip')
      }

      var hoveredMeta = null
      var activeMeta = null
      for (var ui = 0; ui < metas.length; ui++) {
        var meta = metas[ui]
        var bEl = existingBtns[ui]
        var svgNode = q('svg', bEl)
        var pvEl = q('.pv', bEl)
        updatePulseGlyphFill(svgNode, meta.id, meta.pctNum)
        setTextFast(pvEl, meta.val)

        var active = meta.expanded || (isPulseSettingsOpen && meta.id === 'context')
        if (active) {
          bEl.setAttribute('data-active', '1')
          activeMeta = meta
        } else {
          bEl.removeAttribute('data-active')
        }
        if (bEl._hovered) hoveredMeta = meta

        if (meta.tone) bEl.setAttribute('data-tone', meta.tone)
        else bEl.removeAttribute('data-tone')
        if (bEl.getAttribute('title') !== meta.tip) {
          bEl.setAttribute('title', meta.tip)
          bEl.setAttribute('aria-label', meta.tip)
        }
        bEl.setAttribute('aria-expanded', String(Boolean(active)))
      }

      if (peekEl) {
        var showMeta = (!activeMeta && hoveredMeta && hoveredMeta.tone !== 'danger') ? hoveredMeta : null
        if (showMeta) {
          setTextFast(peekEl, showMeta.peek)
          if (showMeta.tone) peekEl.setAttribute('data-tone', showMeta.tone)
          else peekEl.removeAttribute('data-tone')
          setHidden(peekEl, false)
        } else {
          setHidden(peekEl, true)
        }
      }
    }

    function tick() {
      if (doc.hidden) return
      var now = Date.now()
      var d = new Date(now)
      var clk = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
      var sys = q('.hos-sys')
      if (sys) {
        var clkEl = q('.clk', sys)
        setTextFast(clkEl, clk)

        var localBusy = Boolean(q('[data-testid="input-cancel-button"]:not([disabled]), [data-hos-running="true"]'))
        if (localBusy && !runningSince) runningSince = now
        if (!localBusy) runningSince = 0

        var radar = collectSidebarRadar()
        var bgRunCount = radar.bgRunningRows.length
        var unreadCount = radar.unreadRows.length
        var anyBusy = localBusy || bgRunCount > 0
        sys.classList.toggle('busy', anyBusy)

        var stTxt = q('.st-txt', sys)
        var sepWait = q('.sep-wait', sys)
        var btnWait = q('.hos-wait', sys)
        var sepBgRun = q('.sep-bgrun', sys)
        var btnBgRun = q('.hos-bgrun', sys)
        var sepUnread = q('.sep-unread', sys)
        var btnUnread = q('.hos-unread', sys)
        var sepTurns = q('.sep-turns', sys)
        var btnTurns = q('.hos-turns', sys)

        if (localBusy) {
          if (stTxt) {
            setTextFast(stTxt, 'running · ' + Math.round((now - runningSince) / 1000) + 's')
            setHidden(stTxt, false)
          }
          setHidden(sepBgRun, bgRunCount === 0)
          setHidden(btnBgRun, bgRunCount === 0)
          if (btnBgRun && bgRunCount > 0) setTextFast(btnBgRun, '+' + bgRunCount + ' run')
        } else if (bgRunCount > 0) {
          if (stTxt) setHidden(stTxt, true)
          setHidden(sepBgRun, true)
          setHidden(btnBgRun, false)
          if (btnBgRun) setTextFast(btnBgRun, bgRunCount + ' running')
        } else {
          if (stTxt) {
            setTextFast(stTxt, 'ready')
            setHidden(stTxt, false)
          }
          setHidden(sepBgRun, true)
          setHidden(btnBgRun, true)
        }

        var hasWait = Boolean(radar.waitingNode)
        setHidden(sepWait, !hasWait)
        setHidden(btnWait, !hasWait)

        setHidden(sepUnread, unreadCount === 0)
        setHidden(btnUnread, unreadCount === 0)
        if (btnUnread && unreadCount > 0) setTextFast(btnUnread, unreadCount + ' unread')

        var inHome = doc.body.getAttribute('data-hos-home') === '1'
        var showTurns = !inHome && radar.turnCount > 0
        setHidden(sepTurns, !showTurns)
        setHidden(btnTurns, !showTurns)
        if (btnTurns && showTurns) {
          var pulseOn = Boolean(q('.hos-pulse:not([hidden])', sys))
          var compactTurns = pulseOn || (bgRunCount > 0 && localBusy) || (unreadCount > 0 && hasWait)
          setTextFast(
            btnTurns,
            compactTurns
              ? (radar.turnCount + 't')
              : (radar.turnCount + (radar.turnCount === 1 ? ' turn' : ' turns'))
          )
        }
      }
      if (!S.reduceMotion && doc.body.getAttribute('data-hos-home') === '1') drawTrace()
      syncPulseBridge()
    }

    function findAppearancePanel() {
      var targets = { Appearance: 1, '外观': 1, '外觀': 1, '外観': 1 }
      var dlg = findVisibleSettingsDialog()
      var rootScope = dlg || doc
      var headings = rootScope.querySelectorAll('div.p-6 h1, div.p-6 h2, div.p-6 h3, [role="dialog"] h1, [role="dialog"] h2, [role="dialog"] h3, [data-hos-settings-body] h2')
      for (var i = 0; i < headings.length; i++) {
        var h = headings[i]
        if (h.closest && (h.closest('[data-hos-dlg-sidebar="1"]') || h.closest('aside') || h.closest('nav'))) continue
        if (hasBareClass(h.className, /^sr-only$/)) continue
        var t = (h.textContent || '').trim()
        if (targets[t]) {
          return h.closest('div.p-6') || h.parentElement
        }
      }
      return q('[data-hos-settings-body]')
    }

    function syncSettingsSectionUi(sec) {
      if (!sec) return
      if (S.enabled) sec.removeAttribute('data-skin-off')
      else sec.setAttribute('data-skin-off', '1')
      var swBtns = sec.querySelectorAll('button[data-hos-key]')
      for (var i = 0; i < swBtns.length; i++) {
        var k = swBtns[i].getAttribute('data-hos-key')
        swBtns[i].setAttribute('aria-checked', String(Boolean(S[k])))
      }
      var seaBtns = sec.querySelectorAll('button[data-hos-seasonal-opt]')
      for (var si = 0; si < seaBtns.length; si++) {
        var opt = seaBtns[si].getAttribute('data-hos-seasonal-opt')
        seaBtns[si].setAttribute('aria-checked', String(S.seasonal === opt))
      }
      var fillEl = q('.hos-cp-fill', sec)
      if (fillEl) fillEl.style.setProperty('background', S.accent)
      var colorInp = q('.hos-cp-color', sec)
      if (colorInp && colorInp.value !== S.accent) {
        colorInp.value = S.accent
        colorInp.setAttribute('value', S.accent)
      }
      var hexInp = q('.hos-cp-hex', sec)
      if (hexInp && doc.activeElement !== hexInp) {
        var up = S.accent.toUpperCase()
        hexInp.value = up
        hexInp.setAttribute('value', up)
      }
      var resetBtn = q('.hos-cp-reset', sec)
      if (resetBtn) {
        if (S.accent === DEFAULT_ACCENT) resetBtn.setAttribute('disabled', '')
        else resetBtn.removeAttribute('disabled')
      }
    }

    function mountSettingsSection() {
      if (initCfg.managedByUnified) {
        var stale = doc.getElementById(SETTINGS_SEC_ID)
        if (stale) stale.remove()
        return
      }
      var panel = findAppearancePanel()
      if (!panel) return
      var existing = doc.getElementById(SETTINGS_SEC_ID)
      if (existing && panel.contains(existing)) {
        syncSettingsSectionUi(existing)
        return
      }
      if (existing) existing.remove()

      function makeSwitch(key, label) {
        return el('button', {
          type: 'button',
          className: 'sw',
          role: 'switch',
          'data-hos-key': key,
          'aria-checked': String(Boolean(S[key])),
          'aria-label': label,
          onclick: function () {
            var patch = {}
            patch[key] = !S[key]
            updateSettings(patch)
          }
        })
      }

      function makeRow(title, desc, ctrl) {
        return el('div', { className: 'row' }, [
          el('div', null, [
            el('b', { textContent: title }),
            desc ? el('small', { textContent: desc }) : null
          ]),
          ctrl
        ])
      }

      var swatchFill = el('i', { className: 'hos-cp-fill' })
      swatchFill.style.setProperty('background', S.accent)

      var colorInput = el('input', {
        type: 'color',
        className: 'hos-cp-color',
        value: S.accent,
        'aria-label': '选择自定义强调色',
        oninput: function (e) {
          var v = e && e.target ? e.target.value : colorInput.value
          var norm = normalizeAccentHex(v)
          if (norm) updateSettings({ accent: norm }, true)
        },
        onchange: function (e) {
          var v = e && e.target ? e.target.value : colorInput.value
          var norm = normalizeAccentHex(v)
          if (norm) updateSettings({ accent: norm }, false)
        }
      })

      var hexInput = el('input', {
        type: 'text',
        className: 'hos-cp-hex',
        maxlength: '7',
        spellcheck: 'false',
        autocomplete: 'off',
        value: S.accent.toUpperCase(),
        'aria-label': '强调色十六进制色值',
        oninput: function (e) {
          var raw = String((e && e.target ? e.target.value : hexInput.value) || '').trim()
          if (/^#?[0-9a-f]{6}$/i.test(raw)) {
            var norm = normalizeAccentHex(raw)
            if (norm) updateSettings({ accent: norm })
          }
        },
        onchange: function (e) {
          var raw = String((e && e.target ? e.target.value : hexInput.value) || '').trim()
          var norm = normalizeAccentHex(raw)
          if (norm) {
            updateSettings({ accent: norm })
            hexInput.value = norm.toUpperCase()
          } else {
            hexInput.value = S.accent.toUpperCase()
          }
        },
        onblur: function () {
          var norm = normalizeAccentHex(hexInput.value)
          if (norm) updateSettings({ accent: norm })
          hexInput.value = S.accent.toUpperCase()
        },
        onkeydown: function (e) {
          if (e && e.key === 'Enter' && typeof hexInput.blur === 'function') {
            hexInput.blur()
          }
        }
      })

      var resetBtn = el('button', {
        type: 'button',
        className: 'hos-cp-reset',
        title: '恢复默认信号橙 ' + DEFAULT_ACCENT.toUpperCase(),
        textContent: '重置',
        onclick: function () { updateSettings({ accent: DEFAULT_ACCENT }) }
      })
      if (S.accent === DEFAULT_ACCENT) resetBtn.setAttribute('disabled', '')

      var colorPickerCtrl = el('div', { className: 'hos-cp' }, [
        el('label', { className: 'hos-cp-swatch', title: '点击打开系统取色器' }, [swatchFill, colorInput]),
        hexInput,
        resetBtn
      ])

      var seasonalCtrl = el('div', { className: 'hos-seg', role: 'radiogroup', 'aria-label': '季节特效适配模式' }, [
        ['color', '原色'],
        ['mono', '单色'],
        ['off', '屏蔽']
      ].map(function (pair) {
        return el('button', {
          type: 'button',
          role: 'radio',
          'data-hos-seasonal-opt': pair[0],
          'aria-checked': String(S.seasonal === pair[0]),
          textContent: pair[1],
          onclick: function () { updateSettings({ seasonal: pair[0] }) }
        })
      }))

      var sec = el('section', { id: SETTINGS_SEC_ID, 'data-ag-no-i18n': '' }, [
        el('div', { className: 'hos-sec-head' }, [
          el('span', { className: 'hos-sec-title', textContent: 'Harness OS' }),
          el('span', { className: 'hos-sec-ver', textContent: 'REV ' + VERSION })
        ]),
        makeRow('启用 Harness OS', '开启时自动关闭另一套主题；关掉后恢复 Antigravity 原生界面。', makeSwitch('enabled', '启用 Harness OS')),
        el('div', { className: 'hos-sec-more' }, [
          el('div', { className: 'k', textContent: '皮肤 / SKIN' }),
          makeRow('强调色', '点击色块呼出取色器，或直接输入任意 #RRGGBB 色值。', colorPickerCtrl),
          makeRow('季节特效', '适配官方节日输入框彩蛋（校准 14px 切角边缘与积雪高度）。', seasonalCtrl),
          el('div', { className: 'k', textContent: '取景框 / VIEWFINDER' }),
          makeRow('显示主页定位角', '在空会话主页四角绘制 18px 取景定位标。', makeSwitch('chassis', '显示主页定位角')),
          makeRow('减弱动效', '关掉准星旋转与信号轨迹动画；系统开启「减少动态效果」时自动生效。', makeSwitch('reduceMotion', '减弱动效')),
          el('div', { className: 'note', textContent: '纯白与纯黑暗色自动跟随 Antigravity 的「外观（Appearance）」主题切换。' })
        ])
      ])
      if (!S.enabled) sec.setAttribute('data-skin-off', '1')

      var peerSec = doc.getElementById(PEER_SETTINGS_SEC_ID)
      if (peerSec && panel.contains(peerSec)) panel.insertBefore(sec, peerSec)
      else panel.appendChild(sec)
    }

    function applyAttrs() {
      var h = doc.documentElement
      var b = doc.body
      h.setAttribute('data-hos-root', '')
      h.setAttribute('data-hos-platform', detectPlatform())
      b.setAttribute('data-hos', '')
      b.setAttribute('data-hos-seasonal', S.seasonal || DEFAULT_SEASONAL)
      if (S.chassis) b.setAttribute('data-hos-chassis', '')
      else b.removeAttribute('data-hos-chassis')
      if (S.reduceMotion) b.setAttribute('data-hos-motion', 'low')
      else b.removeAttribute('data-hos-motion')
      syncThemeAttr()
    }

    function classifyArtifactKind(rawStr) {
      var clean = String(rawStr || '')
        .split(/[?#]/)[0]
        .replace(/:\d+(?::\d+)?$/, '')
        .replace(/[#)\]\s]+$/, '')
        .trim()
      var m = /\.([a-z0-9]{1,8})$/i.exec(clean)
      if (!m) return 'code'
      var ext = m[1].toLowerCase()
      if (/^(mp4|mov|webm|mkv|avi|m4v)$/.test(ext)) return 'media'
      if (/^(wav|mp3|flac|m4a|aac|ogg|opus)$/.test(ext)) return 'audio'
      if (/^(png|jpg|jpeg|webp|avif|gif|svg|ico|psd|fig|sketch|pdf|stl|3mf|obj|glb|gltf)$/.test(ext)) return 'image'
      if (/^(md|mdx|txt|srt|vtt|ass|doc|docx|ppt|pptx|epub|tex|rtf)$/.test(ext)) return 'doc'
      return 'code'
    }

    function buildArtifactFolioBackdrop() {
      return el('div', { className: 'hos-art-frame', 'aria-hidden': 'true' }, [
        el('span', { className: 'hos-art-c tl' }),
        el('span', { className: 'hos-art-c tr' }),
        el('span', { className: 'hos-art-c bl' }),
        el('span', { className: 'hos-art-c br' }),
        el('div', { className: 'hos-art-sheet-bg' })
      ])
    }

    function buildArtifactFolioEyebrow() {
      var ico = svgEl('svg', { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'aria-hidden': 'true' })
      ico.appendChild(svgEl('circle', { cx: '8', cy: '8', r: '4.5' }))
      ico.appendChild(svgEl('path', { d: 'M8 1v2.5M8 12.5V15M1 8h2.5M12.5 8H15' }))
      ico.appendChild(svgEl('circle', { cx: '8', cy: '8', r: '1.1', fill: 'currentColor', stroke: 'none' }))

      return el('div', { className: 'hos-art-eyebrow', 'aria-hidden': 'true' }, [
        ico,
        el('span', { className: 'hos-art-kicker', textContent: 'ARTIFACT FOLIO' }),
        el('span', { className: 'hos-art-rule' }),
        el('span', { className: 'hos-art-open', textContent: '查阅文稿 \u2197' })
      ])
    }

    /* 扫描对话流中的 Artifact 交付大卡片与行内文件胶囊：挂载取景框装裱扉页（方案 B），并为不同介质文件打上语义分类属性 */
    function polishConversationArtifacts() {
      var cvs = doc.querySelectorAll('[data-testid="conversation-view"], [data-hos-slot="conversation"]')
      for (var ci = 0; ci < cvs.length; ci++) {
        var cv = cvs[ci]
        /* 1. 显式与结构兜底定位 Artifact 交付大卡片 */
        var explicitBoxes = cv.querySelectorAll('[data-testid="bubble-artifact-card"], [data-testid="artifact-card"], .artifact-card')
        var boxList = []
        for (var ei = 0; ei < explicitBoxes.length; ei++) boxList.push(explicitBoxes[ei])

        /* 兜底识别未挂 testid 但实为「左上角单枚胶囊标题 + 下方摘要说明」的独立 Artifact 卡片块（严格跳过已处于显式 Artifact 卡内部的胶囊，防止内层 .bg-card 套娃双挂载） */
        var candPills = cv.querySelectorAll('.inline-pill, [data-testid="entity-pill"], [data-testid="resource-link"]')
        for (var pi = 0; pi < candPills.length; pi++) {
          var cp = candPills[pi]
          if (cp.closest && (
            cp.closest('[data-testid="bubble-artifact-card"]') ||
            cp.closest('[data-testid="artifact-card"]') ||
            cp.closest('.artifact-card') ||
            cp.closest('p, li, ol, ul, table, pre, blockquote, h1, h2, h3, h4, [data-testid="changed-files-card"], [data-testid="step-plan"], [data-testid="user-message-bubble"], .agy-user-bubble')
          )) {
            continue
          }
          var anc = cp.parentElement
          var hops = 0
          var hostCard = null
          var hostCardTxtLen = 0
          var cpTxt = (cp.textContent || '').trim()
          while (anc && anc !== cv && hops < 4) {
            var aTestId = anc.getAttribute('data-testid') || ''
            if (
              aTestId === 'planner-response-text' ||
              aTestId === 'autoscroll-viewport' ||
              anc.hasAttribute('data-markdown-root') ||
              hasBareClass(anc.className, /^(prose|markdown|markdown-body|hos-prose)$/)
            ) {
              break
            }
            var aCls = String(anc.className || '')
            var aTxt = (anc.textContent || '').trim()
            if (
              anc.tagName === 'DIV' &&
              anc.children &&
              anc.children.length >= 1 &&
              anc.children.length <= 4 &&
              !q('pre, ol, ul, table', anc) &&
              aTxt.length > cpTxt.length + 4 &&
              aTxt.length < 800 &&
              /\b(border|bg-muted|bg-card|bg-secondary|artifact)\b/i.test(aCls)
            ) {
              if (!hostCard || aTxt.length <= hostCardTxtLen + 2) {
                hostCard = anc
                hostCardTxtLen = aTxt.length
              } else {
                break
              }
            }
            anc = anc.parentElement
            hops++
          }
          if (hostCard && boxList.indexOf(hostCard) === -1) {
            boxList.push(hostCard)
          }
        }

        /* 过滤掉被外层 Artifact 卡包裹的内层重复候选，严禁父子双层挂载 */
        var cleanBoxes = []
        for (var cbi = 0; cbi < boxList.length; cbi++) {
          var candBox = boxList[cbi]
          var nestedInOther = false
          for (var cbj = 0; cbj < boxList.length; cbj++) {
            if (cbi !== cbj && boxList[cbj].contains && boxList[cbj].contains(candBox)) {
              nestedInOther = true
              break
            }
          }
          if (!nestedInOther) cleanBoxes.push(candBox)
        }
        boxList = cleanBoxes

        for (var bi = 0; bi < boxList.length; bi++) {
          var box = boxList[bi]
          box.setAttribute('data-hos-artifact-box', '1')

          var hostKids = []
          if (box.children) {
            for (var hi = 0; hi < box.children.length; hi++) {
              var hk = box.children[hi]
              if (hk.classList && (hk.classList.contains('hos-art-frame') || hk.classList.contains('hos-art-eyebrow'))) continue
              hostKids.push(hk)
            }
          }

          /* 以内部标题胶囊为锚点向父级精确溯源：区分「仅含标题+按钮的横排头」与「包含标题+摘要的纵向栈」，杜绝将父容器误掰为横排 */
          var titlePill = q('.inline-pill, [data-testid="entity-pill"], [data-testid="resource-link"]', box)
          var headNode = null
          var stackContainer = box
          var hasChildSummary = false

          if (titlePill) {
            titlePill.setAttribute('data-hos-artifact-title', '1')
            var pNode = titlePill.parentElement
            if (pNode && pNode !== box) {
              var pHasSummarySibling = false
              if (pNode.children) {
                for (var pi2 = 0; pi2 < pNode.children.length; pi2++) {
                  var sib = pNode.children[pi2]
                  if (sib === titlePill) continue
                  if (sib.tagName === 'BUTTON') continue
                  if (sib.classList && (sib.classList.contains('hos-art-frame') || sib.classList.contains('hos-art-eyebrow'))) continue
                  if ((sib.textContent || '').trim() || (sib.children && sib.children.length > 0)) {
                    pHasSummarySibling = true
                    break
                  }
                }
              }
              if (pHasSummarySibling) {
                headNode = titlePill
                stackContainer = pNode
              } else {
                headNode = pNode
                stackContainer = pNode.parentElement || box
              }
            } else {
              headNode = titlePill
              stackContainer = box
            }

            /* 从 stackContainer 一路向上到 box 之间的所有包裹层全部强制为纵向栈（padding:0, flex-direction:column） */
            var ancWrap = stackContainer
            while (ancWrap && ancWrap !== box) {
              ancWrap.removeAttribute('data-hos-artifact-head')
              if (ancWrap.parentElement === box) ancWrap.setAttribute('data-hos-artifact-sheet', '1')
              else ancWrap.setAttribute('data-hos-artifact-inner', '1')
              ancWrap = ancWrap.parentElement
            }
          } else {
            /* 无 .inline-pill 的纯文本卡片兜底 */
            var curStack = box
            if (hostKids.length === 1 && hostKids[0].children && hostKids[0].children.length >= 1) {
              hostKids[0].setAttribute('data-hos-artifact-sheet', '1')
              curStack = hostKids[0]
            }
            stackContainer = curStack
            if (curStack.children && curStack.children.length) {
              for (var fk = 0; fk < curStack.children.length; fk++) {
                var candH = curStack.children[fk]
                if (candH.classList && (candH.classList.contains('hos-art-frame') || candH.classList.contains('hos-art-eyebrow'))) continue
                headNode = candH
                break
              }
            }
          }

          if (headNode) {
            headNode.removeAttribute('data-hos-artifact-sheet')
            headNode.removeAttribute('data-hos-artifact-inner')
            headNode.setAttribute('data-hos-artifact-head', '1')
          }

          if (stackContainer && stackContainer.children) {
            for (var si = 0; si < stackContainer.children.length; si++) {
              var bodyEl = stackContainer.children[si]
              if (bodyEl === headNode || bodyEl.tagName === 'BUTTON') continue
              if (bodyEl.classList && (bodyEl.classList.contains('hos-art-frame') || bodyEl.classList.contains('hos-art-eyebrow'))) continue
              bodyEl.setAttribute('data-hos-artifact-body', '1')
              if ((bodyEl.textContent || '').trim()) hasChildSummary = true
            }
          }

          var headTxtLen = headNode ? (headNode.textContent || '').trim().length : 0
          var totalTxtLen = (stackContainer.textContent || '').trim().length
          if (hasChildSummary || (headTxtLen > 0 && totalTxtLen > headTxtLen + 2)) {
            box.setAttribute('data-hos-has-summary', '1')
          } else {
            box.removeAttribute('data-hos-has-summary')
          }

          if (!q(':scope > .hos-art-frame', box)) {
            box.appendChild(buildArtifactFolioBackdrop())
          }
          if (!q(':scope > .hos-art-eyebrow', box)) {
            box.appendChild(buildArtifactFolioEyebrow())
          }
        }

        /* 2. 为正文中的所有未分类行内文件/产物胶囊增量标记介质分类（media / audio / image / doc / code） */
        var pills = cv.querySelectorAll('[data-testid="entity-pill"]:not([data-hos-pill="1"]), [data-testid="resource-link"]:not([data-hos-pill="1"]), .inline-pill:not([data-hos-pill="1"]), a[href^="file:"]:not([data-hos-pill="1"]), a[href^="vscode-"]:not([data-hos-pill="1"]), [data-uri^="file:"]:not([data-hos-pill="1"]), [data-uri^="vscode-"]:not([data-hos-pill="1"])')
        for (var ki = 0; ki < pills.length; ki++) {
          var pill = pills[ki]
          if (pill.getAttribute('data-hos-pill') === '1') continue
          if (pill.hasAttribute('data-hos-artifact-title')) continue
          if (pill.closest && pill.closest('[data-hos-artifact-box="1"], [data-testid="bubble-artifact-card"], [data-testid="artifact-card"], .artifact-card')) {
            continue
          }
          var href = pill.getAttribute('href') || ''
          if (/^https?:/i.test(href) && !pill.classList.contains('inline-pill') && !pill.hasAttribute('data-testid')) {
            continue
          }
          var targetStr = pill.getAttribute('data-uri') || href || pill.getAttribute('title') || ''
          var kind = classifyArtifactKind(targetStr)
          if (kind === 'code') {
            var txtKind = classifyArtifactKind(pill.textContent || '')
            if (txtKind !== 'code') kind = txtKind
          }
          pill.setAttribute('data-hos-pill', '1')
          pill.setAttribute('data-hos-kind', kind)
          var pWrap = pill.parentElement
          if (pWrap && pWrap.tagName === 'CODE' && pWrap.children && pWrap.children.length === 1) {
            pWrap.setAttribute('data-hos-pill-wrap', '1')
          }
        }
      }
    }

    function hasAnyDialogCandidate() {
      return Boolean(q('[role="dialog"], .agy-dialog, .settings-modal-container, [data-hos-settings-body], [data-mochi-settings-body]'))
    }

    function ensureAll() {
      raf = 0
      lastEnsureAt = Date.now()
      var dlgCand = hasAnyDialogCandidate()
      if (dlgCand) mountSettingsSection()
      if (!started || !S.enabled) return
      syncThemeAttr()
      ensureSidebarParts()
      ensureHero()
      syncSeasonalComposer()
      syncPulseBridge()
      polishConversationArtifacts()
      if (dlgCand) polishSettingsDialog()
      syncStageBounds()
    }

    function schedule() {
      if (raf || throttleTimer) return
      var elapsed = Date.now() - lastEnsureAt
      if (elapsed >= 96 || !win.setTimeout) {
        raf = win.requestAnimationFrame(ensureAll)
      } else {
        throttleTimer = win.setTimeout(function () {
          throttleTimer = 0
          if (!raf) raf = win.requestAnimationFrame(ensureAll)
        }, 96 - elapsed)
      }
    }

    function onDocClick(e) {
      if (started && S.enabled && e && e.target && typeof e.target.closest === 'function') {
        var artBox = e.target.closest('[data-hos-artifact-box="1"]')
        if (
          artBox &&
          !e.target.closest('button') &&
          !e.target.closest('a') &&
          !e.target.closest('.inline-pill') &&
          !e.target.closest('[data-testid="entity-pill"]') &&
          !e.target.closest('[data-testid="resource-link"]')
        ) {
          var trig = q('[data-hos-artifact-title="1"], .inline-pill, [data-testid="entity-pill"], [data-testid="resource-link"], button', artBox)
          if (trig && !(trig.classList && trig.classList.contains('proceed-button')) && typeof trig.click === 'function') {
            trig.click()
          }
        }
      }
      schedulePulseSync()
    }

    function onDocKeyDown(e) {
      if (e && e.key === 'Escape') schedulePulseSync()
    }

    function removeSkinNodesAndAttrs() {
      if (chrome) { chrome.remove(); chrome = null }
      teardownPulseBridge()
      doc.querySelectorAll('.hos-brand-flow,.hos-sys,.hos-hero-en,.hos-hero-rule,.hos-reticle,.hos-trace,.hos-art-frame,.hos-art-eyebrow').forEach(function (n) { n.remove() })
      var customAttrs = [
        'data-hos-nav-active',
        'data-hos-seg',
        'data-hos-seg-group',
        'data-hos-choice-card',
        'data-hos-card-active',
        'data-hos-inline-btn',
        'data-hos-dlg-sidebar',
        'data-hos-search-box',
        'data-hos-search-flush',
        'data-hos-search-mid',
        'data-hos-search-inner',
        'data-hos-sb-stack',
        'data-hos-sb-wrap',
        'data-hos-seam-pane',
        'data-hos-seam-dup',
        'data-hos-seasonal-host',
        'data-hos-pill',
        'data-hos-kind',
        'data-hos-pill-wrap',
        'data-hos-artifact-box',
        'data-hos-artifact-direct',
        'data-hos-artifact-sheet',
        'data-hos-has-summary',
        'data-hos-artifact-inner',
        'data-hos-artifact-head',
        'data-hos-artifact-title',
        'data-hos-artifact-body'
      ]
      doc.querySelectorAll('[' + customAttrs.join('],[') + ']').forEach(function (n) {
        if (n.style && typeof n.style.removeProperty === 'function') {
          n.style.removeProperty('--hos-seasonal-top')
          n.style.removeProperty('--hos-seasonal-clip-b')
        }
        for (var i = 0; i < customAttrs.length; i++) n.removeAttribute(customAttrs[i])
      })
      tracePaths = []
      seamScannedOnce = false
      lastSeamRight = -1
      lastSplitChildCount = -1
      ;['data-hos-root', 'data-hos-theme', 'data-hos-platform'].forEach(function (a) { doc.documentElement.removeAttribute(a) })
      ;['data-hos', 'data-hos-theme', 'data-hos-seasonal', 'data-hos-chassis', 'data-hos-motion', 'data-hos-home', 'data-hos-aux'].forEach(function (a) { doc.body.removeAttribute(a) })
      ;['--hos-stage-l', '--hos-stage-t', '--hos-stage-r'].forEach(function (v) { doc.body.style.removeProperty(v) })
    }

    function onWinResize() {
      seamScannedOnce = false
      ensureSidebarParts()
      syncSeasonalComposer()
      syncPulseBridge()
      syncStageBounds()
    }

    function startSkin() {
      if (started || destroyed || !S.enabled) return
      if (!isAntigravityHost()) return
      writeActiveSkinOwner(NS)
      pausePeerSkin()
      started = true
      injectCss(false)
      applyAttrs()
      buildChrome()
      ensureAll()
      win.addEventListener('resize', onWinResize)
      doc.addEventListener('click', onDocClick, true)
      doc.addEventListener('pointerdown', schedulePulseSync, true)
      doc.addEventListener('keydown', onDocKeyDown, true)
      if (!timer) timer = win.setInterval(tick, 1000)
      tick()
    }

    function pauseSkinKeepSettings() {
      if (!started) return
      started = false
      if (timer) { win.clearInterval(timer); timer = 0 }
      if (throttleTimer && win.clearTimeout) { win.clearTimeout(throttleTimer); throttleTimer = 0 }
      if (openSettingsTimer && win.clearTimeout) { win.clearTimeout(openSettingsTimer); openSettingsTimer = 0 }
      if (pulseSyncTimer && win.clearTimeout) { win.clearTimeout(pulseSyncTimer); pulseSyncTimer = 0 }
      if (flashTimer && win.clearTimeout) { win.clearTimeout(flashTimer); flashTimer = 0 }
      win.removeEventListener('resize', onWinResize)
      if (doc.removeEventListener) {
        doc.removeEventListener('click', onDocClick, true)
        doc.removeEventListener('pointerdown', schedulePulseSync, true)
        doc.removeEventListener('keydown', onDocKeyDown, true)
      }
      removeSkinNodesAndAttrs()
    }

    function isOwnSkinNode(node) {
      if (!node || node.nodeType !== 1) return false
      var id = node.id || ''
      if (id === 'hos-chrome' || id === SETTINGS_SEC_ID) return true
      var cls = String(node.className || '')
      if (cls.indexOf('hos-') !== -1) return true
      if (node.closest && node.closest('#hos-chrome,.hos-sys,.hos-brand-flow,.hos-reticle,.hos-trace,#' + SETTINGS_SEC_ID)) return true
      return false
    }

    function isPureSelfMutation(records) {
      if (!records || !records.length) return false
      for (var i = 0; i < records.length; i++) {
        if (!isOwnSkinNode(records[i].target)) return false
      }
      return true
    }

    function observeHost() {
      if (!bodyMO && doc.body) {
        bodyMO = new win.MutationObserver(function (records) {
          if (isPureSelfMutation(records)) return
          if (!S.enabled) {
            if (hasAnyDialogCandidate()) schedule()
            return
          }
          if (!started && isAntigravityHost()) startSkin()
          schedule()
        })
        bodyMO.observe(doc.body, { childList: true, subtree: true })
      }
      if (!themeMO && doc.documentElement && doc.body) {
        themeMO = new win.MutationObserver(function () {
          syncThemeAttr()
          if (started && S.enabled) syncPulseBridge()
        })
        themeMO.observe(doc.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-agy-theme'] })
        themeMO.observe(doc.body, { attributes: true, attributeFilter: ['class', 'data-agy-theme', 'data-hos-demo-theme'] })
      }
      if (!mediaQuery && win.matchMedia) {
        mediaQuery = win.matchMedia('(prefers-color-scheme: dark)')
        if (typeof mediaQuery.addEventListener === 'function') mediaQuery.addEventListener('change', syncThemeAttr)
      }
    }

    function isSameSettings(a, b) {
      return (
        a.enabled === b.enabled &&
        a.appearance === b.appearance &&
        a.accent === b.accent &&
        a.seasonal === b.seasonal &&
        a.chassis === b.chassis &&
        a.reduceMotion === b.reduceMotion
      )
    }

    function updateSettings(patch, skipBridge) {
      var merged = {}
      for (var k in S) merged[k] = S[k]
      for (var pk in patch) merged[pk] = patch[pk]
      var nextS = sanitizeSettings(merged, S)
      if (isSameSettings(S, nextS)) {
        if (started && S.enabled) syncPulseBridge()
        return
      }
      S = nextS
      writeLocalSettings(S)

      if (!skipBridge) {
        try {
          var send = win[bindingName]
          if (typeof send === 'function') send(JSON.stringify(S))
        } catch (e) { /* ignore CDP binding errors */ }
      }

      if (!S.enabled) {
        if (readActiveSkinOwner() === NS) writeActiveSkinOwner('none')
        pauseSkinKeepSettings()
      } else {
        writeActiveSkinOwner(NS)
        pausePeerSkin()
        if (!started) {
          startSkin()
        } else {
          injectCss(true)
          applyAttrs()
          ensureAll()
        }
      }
      var sec = doc.getElementById(SETTINGS_SEC_ID)
      if (sec) syncSettingsSectionUi(sec)
    }

    function refreshConfig(nextCfg) {
      if (!nextCfg || typeof nextCfg !== 'object') return
      updateSettings(nextCfg, true)
    }

    function boot() {
      if (destroyed) return
      var run = function () {
        if (destroyed) return
        observeHost()
        if (isAntigravityHost()) {
          injectCss()
          if (S.enabled) startSkin()
          else mountSettingsSection()
        } else if (!bootMO && doc.documentElement) {
          bootMO = new win.MutationObserver(function () {
            if (isAntigravityHost()) {
              bootMO.disconnect()
              bootMO = null
              injectCss()
              if (S.enabled) startSkin()
            }
          })
          bootMO.observe(doc.documentElement, { childList: true, subtree: true })
        }
      }
      if (doc.body) run()
      else doc.addEventListener('DOMContentLoaded', run, { once: true })
    }

    function stop() {
      destroyed = true
      started = false
      if (timer) { win.clearInterval(timer); timer = 0 }
      if (throttleTimer && win.clearTimeout) { win.clearTimeout(throttleTimer); throttleTimer = 0 }
      if (openSettingsTimer && win.clearTimeout) { win.clearTimeout(openSettingsTimer); openSettingsTimer = 0 }
      if (pulseSyncTimer && win.clearTimeout) { win.clearTimeout(pulseSyncTimer); pulseSyncTimer = 0 }
      if (flashTimer && win.clearTimeout) { win.clearTimeout(flashTimer); flashTimer = 0 }
      if (raf) { win.cancelAnimationFrame(raf); raf = 0 }
      if (bodyMO) { bodyMO.disconnect(); bodyMO = null }
      if (themeMO) { themeMO.disconnect(); themeMO = null }
      if (bootMO) { bootMO.disconnect(); bootMO = null }
      if (mediaQuery && typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', syncThemeAttr)
      }
      mediaQuery = null
      win.removeEventListener('resize', onWinResize)
      if (doc.removeEventListener) {
        doc.removeEventListener('click', onDocClick, true)
        doc.removeEventListener('pointerdown', schedulePulseSync, true)
        doc.removeEventListener('keydown', onDocKeyDown, true)
      }
      removeSkinNodesAndAttrs()
      var sec = doc.getElementById(SETTINGS_SEC_ID)
      if (sec) sec.remove()
      if (styleTag) { styleTag.remove(); styleTag = null }
      if (tokensStyleTag) { tokensStyleTag.remove(); tokensStyleTag = null }
      var orphanStyle = q('style[data-plugin-css="' + CSS_ID + '"]')
      if (orphanStyle) orphanStyle.remove()
      var orphanTokens = q('style[data-plugin-css="' + TOKENS_CSS_ID + '"]')
      if (orphanTokens) orphanTokens.remove()
    }

    return {
      version: VERSION,
      codeHash: codeHash,
      boot: boot,
      start: startSkin,
      stop: stop,
      refreshConfig: refreshConfig,
      getSettings: function () { return sanitizeSettings(S) },
      updateSettings: updateSettings,
      mountSettingsSection: mountSettingsSection
    }
  }

  return {
    NS: NS,
    VERSION: VERSION,
    DEFAULT_ACCENT: DEFAULT_ACCENT,
    DEFAULTS: DEFAULTS,
    normalizeAccentHex: normalizeAccentHex,
    deriveAccentPalette: deriveAccentPalette,
    sanitizeSettings: sanitizeSettings,
    buildCssText: buildCssText,
    buildPulseShadowCss: buildPulseShadowCss,
    createHarnessOs: createHarnessOs
  }
})
