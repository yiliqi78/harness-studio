/**
 * tiny-mochi — 浏览器端主界面皮肤（白桃奶冻 / 晴空云朵 / 黑白芝麻 / 液态玻璃糖四配色 · macOS 原生毛玻璃）
 * ----------------------------------------------------------------------------
 * 核心特性：
 *   - 四配色精修：
 *     1) 白桃奶冻（peach）：暖调奶冻毛玻璃 + 奶油高光描边 + 白桃珊瑚点缀 + 软弹果冻物理弹簧
 *     2) 晴空云朵（cloud）：Apple 原生通透毛玻璃 + 发丝高光描边 + 晴空天青点缀 + 轻快气垫物理弹簧
 *     3) 黑白芝麻（sesame）：极简中性黑白灰毛玻璃 + 银白高光描边 + 炭墨/亮银双态点缀 + 利落软弹弹簧
 *     4) 液态玻璃糖（candy）：高透折射水晶玻璃 + 1.5px 棱镜折射亮边 + 鼠标跟随透镜流光 + 高弹水晶糖弹簧
 *     四组均内置三团柔焦壁纸背光与染色空气柔影，自动跟随 Antigravity 浅色 / 深色外观切换。
 *   - 物理手感：内置零依赖二阶阻尼弹簧委托引擎，全面剥离宿主 transition-all 拖拽干扰；
 *     按钮、会话行、胶囊、交付卡与主页伴侣均具悬停轻弹浮起、按压微扁蓄力与松手过冲回弹手感。
 *   - 宿主红线：零外部依赖、严守 0 innerHTML（兼容 Trusted Types）、仅注入 Antigravity 主工作台、
 *     与 agy-harness-os 外观页同屏共存实时互切、stop() 100% 无损卸载。
 */
(function (root, factory) {
  'use strict'
  var mod = factory()
  if (typeof module === 'object' && module.exports) {
    module.exports = mod
  }
  if (root && root.document) {
    root.__tinyMochiFactory = mod
    if (root.__TINY_MOCHI_BOOT_CFG__ !== false) {
      var prev = root.__tinyMochi
      var initCfg = root.__TINY_MOCHI_CONFIG__ || {}
      if (prev && typeof prev.stop === 'function') {
        if (initCfg.codeHash && prev.codeHash === initCfg.codeHash && typeof prev.refreshConfig === 'function') {
          prev.refreshConfig(initCfg)
          return
        }
        try { prev.stop() } catch (e) { /* noop */ }
      }
      var inst = mod.createTinyMochi(root, initCfg)
      root.__tinyMochi = inst
      inst.boot()
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict'

  var NS = 'tiny-mochi'
  var PEER_NS = 'agy-harness-os'
  var ACTIVE_SKIN_KEY = 'agy-active-skin'
  var VERSION = '0.4.4'
  var STORAGE_KEY = NS + ':settings.v1'
  var CSS_ID = NS + '/main.css'
  var TOKENS_CSS_ID = NS + '/tokens.css'
  var PULSE_STYLE_ID = 'mochi-pulse-skin'
  var SETTINGS_SEC_ID = 'mochi-agy-settings-sec'
  var SVGNS = 'http://www.w3.org/2000/svg'

  var DEFAULT_VARIANT = 'peach'
  var DEFAULT_ACCENT = '#ff7e6b'
  var DEFAULT_FROST = 'medium'
  var DEFAULT_SEASONAL = 'color'

  var VALID_VARIANT = { peach: 1, cloud: 1, sesame: 1, candy: 1 }
  var VALID_FROST = { soft: 1, medium: 1, deep: 1 }
  var VALID_SEASONAL = { color: 1, mono: 1, off: 1 }

  var DEFAULTS = {
    enabled: true,
    appearance: 'auto',
    variant: DEFAULT_VARIANT,
    accent: DEFAULT_ACCENT,
    frost: DEFAULT_FROST,
    seasonal: DEFAULT_SEASONAL,
    companion: true,
    reduceMotion: false
  }

  var VARIANT_ACCENTS = {
    peach: '#ff7e6b',
    cloud: '#318eff',
    sesame: '#222226',
    candy: '#7364ff'
  }

  var VARIANT_SPRING = {
    peach: { stiffness: 300, damping: 14, mass: 1.05 },
    cloud: { stiffness: 460, damping: 24, mass: 0.90 },
    sesame: { stiffness: 380, damping: 19, mass: 0.96 },
    candy: { stiffness: 390, damping: 13, mass: 0.95 }
  }

  var VARIANT_META = {
    peach: {
      subtitle: '白桃奶冻氛围 · 软弹柔和的暖调陪伴感',
      artKicker: 'MOCHI FOLIO',
      quips: ['噗叽~ 好软！', '今天也很棒哦', '暖呼呼的~', '再捏一下试试！']
    },
    cloud: {
      subtitle: '晴空云朵氛围 · macOS 原生 Sequoia 通透磨砂',
      artKicker: 'QUICK LOOK',
      quips: ['咻~ 轻飘飘', '准备就绪！', '空气感满满', '干脆利落！']
    },
    sesame: {
      subtitle: '黑白芝麻氛围 · 极简中性黑白灰毛玻璃',
      artKicker: 'MONO FOLIO',
      quips: ['嗒哒~ 很利落', '黑白配刚刚好', '安静专注中…', '软弹又不花哨']
    },
    candy: {
      subtitle: '液态玻璃糖氛围 · 高折射棱镜边框与指针流光',
      artKicker: 'LIQUID PRISM',
      quips: ['bling~ 好闪！', '高光流转！', 'Q 弹水晶糖！', '划过输入框看反光~']
    }
  }

  function normalizeAccentHex(val) {
    if (typeof val !== 'string') return null
    var s = val.trim().toLowerCase()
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

  function deriveAccentPalette(hex) {
    var clean = normalizeAccentHex(hex) || DEFAULT_ACCENT
    var rgb = hexToRgb(clean)
    var lum = relLuminance(rgb)
    var chroma = Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2])

    /* 中性黑白灰强调色走纯净灰度派生：不混入暖桃底色，深色态自动反转为高对比银白 */
    if (chroma <= 16) {
      var lightGrayRgb = lum > 0.72 ? [56, 56, 62] : rgb
      var lightGrayLum = relLuminance(lightGrayRgb)
      var lightGrayAccent = rgbToHex(lightGrayRgb[0], lightGrayRgb[1], lightGrayRgb[2])
      var lightGrayAccent2Rgb = mixRgb(lightGrayRgb, [132, 132, 140], 0.28)
      var lightGrayAccent2 = rgbToHex(lightGrayAccent2Rgb[0], lightGrayAccent2Rgb[1], lightGrayAccent2Rgb[2])
      var lightGraySendInk = lightGrayLum > 0.50 ? '#171719' : '#ffffff'
      var lightGrayInkRgb = lightGrayLum > 0.24 ? mixRgb(lightGrayRgb, [24, 24, 28], 0.50) : lightGrayRgb
      var lightGrayInk = rgbToHex(lightGrayInkRgb[0], lightGrayInkRgb[1], lightGrayInkRgb[2])

      var darkGrayRgb = lum < 0.16 ? [234, 234, 238] : (lum < 0.52 ? mixRgb(rgb, [242, 242, 246], 0.62) : rgb)
      var darkGrayLum = relLuminance(darkGrayRgb)
      var darkGrayAccent = rgbToHex(darkGrayRgb[0], darkGrayRgb[1], darkGrayRgb[2])
      var darkGrayAccent2Rgb = mixRgb(darkGrayRgb, [186, 186, 194], 0.30)
      var darkGrayAccent2 = rgbToHex(darkGrayAccent2Rgb[0], darkGrayAccent2Rgb[1], darkGrayAccent2Rgb[2])
      var darkGraySendInk = darkGrayLum > 0.45 ? '#141416' : '#ffffff'
      var darkGrayInkRgb = mixRgb(darkGrayRgb, [250, 250, 252], 0.35)
      var darkGrayInk = rgbToHex(darkGrayInkRgb[0], darkGrayInkRgb[1], darkGrayInkRgb[2])

      return {
        hex: clean,
        rgb: lightGrayRgb.map(function (v) { return Math.round(v) }).join(','),
        darkRgb: darkGrayRgb.map(function (v) { return Math.round(v) }).join(','),
        lightAccent: lightGrayAccent,
        lightAccent2: lightGrayAccent2,
        lightAccentInk: lightGrayInk,
        lightSendInk: lightGraySendInk,
        darkAccent: darkGrayAccent,
        darkAccent2: darkGrayAccent2,
        darkAccentInk: darkGrayInk,
        darkSendInk: darkGraySendInk
      }
    }

    var isCool = rgb[2] > rgb[0] + 24
    var isVioletPrism = isCool && rgb[0] >= 80 && rgb[2] >= 180
    /* 恢复液态玻璃糖标志性的紫罗兰 -> 冰晶青 (#7364ff -> #54d2ff) 璀璨糖果折射光泽 */
    var tintLightTarget = isVioletPrism ? [84, 210, 255] : (isCool ? [118, 214, 255] : [255, 226, 208])
    var tintLightMix = isVioletPrism ? 0.56 : (isCool ? 0.42 : 0.34)
    var inkDarkAnchor = isCool ? [24, 28, 56] : [60, 42, 38]
    var darkLiftTarget = isCool ? [226, 238, 255] : [255, 232, 224]
    var darkAccent2Target = isVioletPrism ? [108, 224, 255] : (isCool ? [136, 224, 255] : [255, 244, 235])

    var lightRgb = lum > 0.86 ? mixRgb(rgb, inkDarkAnchor, 0.28) : rgb
    var lightLum = relLuminance(lightRgb)
    var lightAccent = rgbToHex(lightRgb[0], lightRgb[1], lightRgb[2])
    var lightAccent2Rgb = mixRgb(lightRgb, tintLightTarget, tintLightMix)
    var lightAccent2 = rgbToHex(lightAccent2Rgb[0], lightAccent2Rgb[1], lightAccent2Rgb[2])
    var lightSendInk = lightLum > 0.52 ? (isCool ? '#16142b' : '#3c2a26') : '#ffffff'
    var lightInkRgb = lightLum > 0.30 ? mixRgb(lightRgb, inkDarkAnchor, 0.34) : lightRgb
    var lightAccentInk = rgbToHex(lightInkRgb[0], lightInkRgb[1], lightInkRgb[2])

    var darkRgb = lum < 0.06 ? (isCool ? [168, 198, 255] : [255, 196, 184]) : mixRgb(rgb, darkLiftTarget, 0.22)
    var darkLum = relLuminance(darkRgb)
    var darkAccent = rgbToHex(darkRgb[0], darkRgb[1], darkRgb[2])
    var darkAccent2Rgb = mixRgb(darkRgb, darkAccent2Target, isVioletPrism ? 0.52 : 0.30)
    var darkAccent2 = rgbToHex(darkAccent2Rgb[0], darkAccent2Rgb[1], darkAccent2Rgb[2])
    var darkSendInk = darkLum > 0.48 ? (isCool ? '#141229' : '#2b1916') : '#ffffff'
    var darkInkRgb = darkLum < 0.25 ? mixRgb(darkRgb, darkLiftTarget, 0.44) : mixRgb(darkRgb, darkLiftTarget, 0.26)
    var darkAccentInk = rgbToHex(darkInkRgb[0], darkInkRgb[1], darkInkRgb[2])

    return {
      hex: clean,
      rgb: rgb.join(','),
      darkRgb: darkRgb.map(function (v) { return Math.round(v) }).join(','),
      lightAccent: lightAccent,
      lightAccent2: lightAccent2,
      lightAccentInk: lightAccentInk,
      lightSendInk: lightSendInk,
      darkAccent: darkAccent,
      darkAccent2: darkAccent2,
      darkAccentInk: darkAccentInk,
      darkSendInk: darkSendInk
    }
  }

  function normalizeEnum(val, table) {
    if (typeof val !== 'string') return null
    var k = val.trim().toLowerCase()
    return table[k] ? k : null
  }

  function normalizeSeasonalMode(val) {
    if (val === false) return 'off'
    if (val === true) return 'color'
    return normalizeEnum(val, VALID_SEASONAL)
  }

  function sanitizeSettings(raw, fallback) {
    var base = fallback || DEFAULTS
    var baseApp = (base.appearance === 'light' || base.appearance === 'dark' || base.appearance === 'auto') ? base.appearance : 'auto'
    var out = {
      enabled: base.enabled !== false,
      appearance: baseApp,
      variant: normalizeEnum(base.variant, VALID_VARIANT) || DEFAULT_VARIANT,
      accent: normalizeAccentHex(base.accent) || DEFAULT_ACCENT,
      frost: normalizeEnum(base.frost, VALID_FROST) || DEFAULT_FROST,
      seasonal: normalizeSeasonalMode(base.seasonal) || DEFAULT_SEASONAL,
      companion: base.companion !== false,
      reduceMotion: Boolean(base.reduceMotion)
    }
    if (!raw || typeof raw !== 'object') return out
    if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled
    if (raw.appearance === 'light' || raw.appearance === 'dark' || raw.appearance === 'auto') out.appearance = raw.appearance
    var v = normalizeEnum(raw.variant, VALID_VARIANT)
    if (v) out.variant = v
    var a = normalizeAccentHex(raw.accent)
    if (a) out.accent = a
    var f = normalizeEnum(raw.frost, VALID_FROST)
    if (f) out.frost = f
    var se = normalizeSeasonalMode(raw.seasonal)
    if (se) out.seasonal = se
    if (typeof raw.companion === 'boolean') out.companion = raw.companion
    if (typeof raw.reduceMotion === 'boolean') out.reduceMotion = raw.reduceMotion
    return out
  }

  function getVariantTokens(variant) {
    if (variant === 'candy') {
      /* 04 液态玻璃糖（candy）：大底柔和粉彩水雾不抢戏 + 玻璃组件高透水晶切面闪光（bling 棱镜折光 & 鼠标流光） */
      return {
        lightBg: '#edf0ff',
        lightWin: 'rgba(252, 253, 255, 0.34)',
        lightOrb1: 'rgba(188, 182, 255, 0.52)',
        lightOrb2: 'rgba(172, 232, 255, 0.48)',
        lightOrb3: 'rgba(214, 228, 255, 0.34)',
        lightOrb4: 'rgba(255, 206, 234, 0.40)',
        lightSidebar: 'linear-gradient(180deg,rgba(251,250,255,.46) 0%,rgba(244,247,255,.30) 54%,rgba(249,248,255,.40) 100%)',
        lightCard: 'linear-gradient(155deg,rgba(255,255,255,.52) 0%,rgba(255,255,255,.24) 52%,rgba(238,248,255,.42) 100%)',
        lightElev: 'linear-gradient(155deg,rgba(255,255,255,.68) 0%,rgba(255,255,255,.38) 54%,rgba(242,250,255,.56) 100%)',
        lightDlg: 'linear-gradient(160deg,rgba(255,255,255,.70) 0%,rgba(246,249,255,.46) 55%,rgba(250,250,255,.58) 100%)',
        lightSidebarSolid: 'rgba(248, 248, 255, 0.42)',
        lightElevSolid: 'rgba(255, 255, 255, 0.62)',
        lightBubble: 'linear-gradient(145deg,rgba(240,238,255,.60) 0%,rgba(222,240,255,.42) 100%)',
        lightInk: '#1f1c33',
        lightInkSoft: '#484269',
        lightMuted: '#6e688e',
        lightHair: 'rgba(42, 34, 92, 0.085)',
        lightHairStrong: 'rgba(42, 34, 92, 0.15)',
        lightRim: 'rgba(58, 46, 128, 0.09)',
        lightSpec: 'inset 0 1.5px 1px rgba(255,255,255,.82),inset 0 -1.5px 1px rgba(132,224,255,.26),0 14px 34px -8px rgba(52,42,118,.11),0 4px 12px -2px rgba(84,210,255,.09)',
        lightInsetSpec: 'inset 0 1px .5px rgba(255,255,255,.62),inset 0 -1px .5px rgba(146,222,255,.16),0 4px 14px -4px rgba(52,42,118,.055)',
        lightPillSpec: 'inset 0 1px .5px rgba(255,255,255,.76),inset 0 -1px .5px rgba(132,224,255,.20),0 3px 8px -2px rgba(52,42,118,.08)',
        lightShadow: '0 28px 72px -12px rgba(42,34,96,.17)',
        lightPulseShadow: 'inset 0 1.5px 1px rgba(255,255,255,.80),0 20px 48px -8px rgba(42,34,96,.16)',
        lightScrim: 'rgba(24,20,52,.08)',
        darkBg: '#100f1c',
        darkWin: 'rgba(18, 17, 32, 0.34)',
        darkOrb1: 'rgba(96, 74, 198, 0.38)',
        darkOrb2: 'rgba(38, 132, 188, 0.32)',
        darkOrb3: 'rgba(68, 92, 176, 0.24)',
        darkOrb4: 'rgba(136, 62, 132, 0.26)',
        darkSidebar: 'linear-gradient(180deg,rgba(30,28,52,.52) 0%,rgba(22,21,40,.38) 56%,rgba(28,26,48,.48) 100%)',
        darkCard: 'linear-gradient(155deg,rgba(52,48,86,.50) 0%,rgba(34,31,58,.32) 54%,rgba(42,46,78,.42) 100%)',
        darkElev: 'linear-gradient(155deg,rgba(66,60,106,.64) 0%,rgba(44,41,74,.44) 56%,rgba(54,54,92,.56) 100%)',
        darkDlg: 'linear-gradient(160deg,rgba(50,46,84,.74) 0%,rgba(34,31,60,.58) 100%)',
        darkSidebarSolid: 'rgba(28, 26, 48, 0.50)',
        darkElevSolid: 'rgba(54, 50, 88, 0.66)',
        darkBubble: 'linear-gradient(145deg,rgba(78,70,130,.56) 0%,rgba(50,56,98,.42) 100%)',
        darkInk: '#f3f1fc',
        darkInkSoft: '#c9c3e6',
        darkMuted: '#8e88b0',
        darkHair: 'rgba(232, 228, 255, 0.10)',
        darkHairStrong: 'rgba(232, 228, 255, 0.18)',
        darkRim: 'rgba(224, 220, 255, 0.13)',
        darkSpec: 'inset 0 1.5px 1px rgba(255,255,255,.26),inset 0 -1px .5px rgba(108,224,255,.14),0 18px 44px -8px rgba(4,3,14,.52)',
        darkInsetSpec: 'inset 0 1px 0 rgba(255,255,255,.15),0 6px 16px -6px rgba(0,0,0,.32)',
        darkPillSpec: 'inset 0 1px 0 rgba(255,255,255,.22),inset 0 -1px 0 rgba(108,224,255,.12),0 2px 7px -2px rgba(0,0,0,.28)',
        darkPulseShadow: 'inset 0 1.5px 1px rgba(255,255,255,.24),0 22px 54px -8px rgba(0,0,0,.54)',
        radiusCard: '26px',
        radiusBubble: '24px',
        sat: '212%',
        contrast: '1.04',
        blurBonus: -6
      }
    }
    if (variant === 'sesame') {
      /* 03 黑白芝麻（sesame）：极简中性银灰斜向受光毛玻璃 */
      return {
        lightBg: '#e8e9ed',
        lightWin: 'rgba(246, 247, 250, 0.22)',
        lightOrb1: 'rgba(255, 255, 255, 0.95)',
        lightOrb2: 'rgba(176, 180, 194, 0.68)',
        lightOrb3: 'rgba(206, 210, 222, 0.64)',
        lightOrb4: 'rgba(255, 255, 255, 0.88)',
        lightSidebar: 'linear-gradient(180deg,rgba(252,252,254,.52) 0%,rgba(242,243,247,.36) 55%,rgba(248,248,251,.46) 100%)',
        lightCard: 'linear-gradient(155deg,rgba(255,255,255,.64) 0%,rgba(255,255,255,.40) 55%,rgba(248,249,252,.52) 100%)',
        lightElev: 'linear-gradient(155deg,rgba(255,255,255,.78) 0%,rgba(255,255,255,.56) 56%,rgba(250,250,253,.68) 100%)',
        lightDlg: 'linear-gradient(160deg,rgba(255,255,255,.76) 0%,rgba(246,247,250,.58) 100%)',
        lightSidebarSolid: 'rgba(246, 246, 249, 0.48)',
        lightElevSolid: 'rgba(255, 255, 255, 0.74)',
        lightBubble: 'linear-gradient(145deg,rgba(238,239,244,.72) 0%,rgba(226,228,235,.54) 100%)',
        lightInk: '#17171a',
        lightInkSoft: '#45454b',
        lightMuted: '#72727b',
        lightHair: 'rgba(20, 20, 26, 0.08)',
        lightHairStrong: 'rgba(20, 20, 26, 0.14)',
        lightRim: 'rgba(20, 20, 28, 0.085)',
        lightSpec: 'inset 0 1px .5px rgba(255,255,255,.50),0 10px 28px -8px rgba(18,18,24,.08),0 2px 6px -1px rgba(18,18,24,.035)',
        lightInsetSpec: 'inset 0 1px 0 rgba(255,255,255,.34),0 4px 14px -4px rgba(18,18,24,.045)',
        lightPillSpec: 'inset 0 1px 0 rgba(255,255,255,.46),0 2px 6px -1px rgba(18,18,24,.045)',
        lightShadow: '0 26px 66px -12px rgba(18,18,22,.15)',
        lightPulseShadow: 'inset 0 1px .5px rgba(255,255,255,.52),0 18px 44px -6px rgba(18,18,22,.13)',
        lightScrim: 'rgba(18,18,24,.08)',
        darkBg: '#0f0f12',
        darkWin: 'rgba(18, 18, 22, 0.28)',
        darkOrb1: 'rgba(96, 96, 110, 0.50)',
        darkOrb2: 'rgba(62, 62, 74, 0.46)',
        darkOrb3: 'rgba(80, 82, 96, 0.42)',
        darkOrb4: 'rgba(54, 54, 66, 0.44)',
        darkSidebar: 'linear-gradient(180deg,rgba(28,28,33,.58) 0%,rgba(20,20,24,.44) 56%,rgba(25,25,30,.52) 100%)',
        darkCard: 'linear-gradient(155deg,rgba(44,44,50,.56) 0%,rgba(30,30,35,.40) 56%,rgba(38,38,44,.48) 100%)',
        darkElev: 'linear-gradient(155deg,rgba(58,58,66,.72) 0%,rgba(42,42,48,.54) 58%,rgba(50,50,58,.64) 100%)',
        darkDlg: 'linear-gradient(160deg,rgba(44,44,52,.76) 0%,rgba(30,30,36,.62) 100%)',
        darkSidebarSolid: 'rgba(24, 24, 29, 0.56)',
        darkElevSolid: 'rgba(50, 50, 58, 0.72)',
        darkBubble: 'linear-gradient(145deg,rgba(64,64,74,.66) 0%,rgba(48,48,56,.52) 100%)',
        darkInk: '#f5f5f7',
        darkInkSoft: '#c8c8cf',
        darkMuted: '#8a8a93',
        darkHair: 'rgba(255, 255, 255, 0.09)',
        darkHairStrong: 'rgba(255, 255, 255, 0.16)',
        darkRim: 'rgba(255, 255, 255, 0.11)',
        darkSpec: 'inset 0 1px .5px rgba(255,255,255,.12),0 16px 38px -8px rgba(0,0,0,.46)',
        darkInsetSpec: 'inset 0 1px 0 rgba(255,255,255,.07),0 6px 16px -6px rgba(0,0,0,.30)',
        darkPillSpec: 'inset 0 1px 0 rgba(255,255,255,.11),0 2px 6px -1px rgba(0,0,0,.26)',
        darkPulseShadow: 'inset 0 1px .5px rgba(255,255,255,.13),0 20px 52px -8px rgba(0,0,0,.52)',
        radiusCard: '22px',
        radiusBubble: '21px',
        sat: '142%',
        contrast: '1.01',
        blurBonus: 4
      }
    }
    if (variant === 'cloud') {
      /* 02 晴空云朵（cloud）：macOS Sequoia 高通透空气磨砂（无粗白边，细腻冷调光学切边） */
      return {
        lightBg: '#e4f0fb',
        lightWin: 'rgba(246, 251, 255, 0.18)',
        lightOrb1: 'rgba(116, 188, 255, 0.72)',
        lightOrb2: 'rgba(108, 226, 210, 0.66)',
        lightOrb3: 'rgba(164, 194, 255, 0.58)',
        lightOrb4: 'rgba(138, 212, 255, 0.64)',
        lightSidebar: 'linear-gradient(180deg,rgba(246,251,255,.46) 0%,rgba(234,245,255,.30) 55%,rgba(242,249,255,.40) 100%)',
        lightCard: 'linear-gradient(155deg,rgba(255,255,255,.58) 0%,rgba(255,255,255,.32) 55%,rgba(242,249,255,.46) 100%)',
        lightElev: 'linear-gradient(155deg,rgba(255,255,255,.74) 0%,rgba(255,255,255,.48) 56%,rgba(245,251,255,.62) 100%)',
        lightDlg: 'linear-gradient(160deg,rgba(255,255,255,.72) 0%,rgba(242,249,255,.52) 100%)',
        lightSidebarSolid: 'rgba(238, 246, 254, 0.44)',
        lightElevSolid: 'rgba(255, 255, 255, 0.68)',
        lightBubble: 'linear-gradient(145deg,rgba(226,241,255,.68) 0%,rgba(206,232,255,.48) 100%)',
        lightInk: '#182334',
        lightInkSoft: '#3f5069',
        lightMuted: '#657a96',
        lightHair: 'rgba(24, 46, 78, 0.08)',
        lightHairStrong: 'rgba(24, 46, 78, 0.14)',
        lightRim: 'rgba(24, 48, 84, 0.085)',
        lightSpec: 'inset 0 1px .5px rgba(255,255,255,.46),0 10px 28px -8px rgba(20,50,92,.085),0 2px 6px -1px rgba(20,50,92,.035)',
        lightInsetSpec: 'inset 0 1px 0 rgba(255,255,255,.32),0 4px 14px -4px rgba(20,50,92,.045)',
        lightPillSpec: 'inset 0 1px 0 rgba(255,255,255,.44),0 2px 6px -1px rgba(20,50,92,.045)',
        lightShadow: '0 26px 66px -12px rgba(24,54,96,.15)',
        lightPulseShadow: 'inset 0 1px .5px rgba(255,255,255,.48),0 18px 44px -6px rgba(24,54,96,.13)',
        lightScrim: 'rgba(18,34,58,.08)',
        darkBg: '#0d131c',
        darkWin: 'rgba(15, 22, 34, 0.26)',
        darkOrb1: 'rgba(38, 92, 160, 0.66)',
        darkOrb2: 'rgba(22, 104, 118, 0.58)',
        darkOrb3: 'rgba(54, 76, 138, 0.52)',
        darkOrb4: 'rgba(32, 86, 142, 0.54)',
        darkSidebar: 'linear-gradient(180deg,rgba(26,38,56,.54) 0%,rgba(19,28,42,.40) 56%,rgba(24,35,52,.48) 100%)',
        darkCard: 'linear-gradient(155deg,rgba(40,56,82,.54) 0%,rgba(28,40,60,.36) 56%,rgba(35,49,72,.46) 100%)',
        darkElev: 'linear-gradient(155deg,rgba(52,72,104,.68) 0%,rgba(38,52,78,.50) 58%,rgba(46,64,92,.60) 100%)',
        darkDlg: 'linear-gradient(160deg,rgba(40,56,82,.74) 0%,rgba(26,38,58,.58) 100%)',
        darkSidebarSolid: 'rgba(24, 34, 50, 0.52)',
        darkElevSolid: 'rgba(46, 63, 90, 0.68)',
        darkBubble: 'linear-gradient(145deg,rgba(46,78,118,.62) 0%,rgba(34,58,92,.48) 100%)',
        darkInk: '#eff6fd',
        darkInkSoft: '#bfcfe4',
        darkMuted: '#8096b2',
        darkHair: 'rgba(218, 236, 255, 0.09)',
        darkHairStrong: 'rgba(218, 236, 255, 0.16)',
        darkRim: 'rgba(218, 236, 255, 0.11)',
        darkSpec: 'inset 0 1px .5px rgba(255,255,255,.12),0 16px 38px -8px rgba(0,0,0,.44)',
        darkInsetSpec: 'inset 0 1px 0 rgba(255,255,255,.07),0 6px 16px -6px rgba(0,0,0,.28)',
        darkPillSpec: 'inset 0 1px 0 rgba(255,255,255,.11),0 2px 6px -1px rgba(0,0,0,.24)',
        darkPulseShadow: 'inset 0 1px .5px rgba(255,255,255,.13),0 20px 52px -8px rgba(0,0,0,.48)',
        radiusCard: '20px',
        radiusBubble: '20px',
        sat: '205%',
        contrast: '1.02',
        blurBonus: 6
      }
    }
    /* 01 白桃奶冻（peach）默认主配色 */
    return {
      lightBg: '#fbeee5',
      lightWin: 'rgba(255, 249, 245, 0.20)',
      lightOrb1: 'rgba(255, 166, 138, 0.70)',
      lightOrb2: 'rgba(255, 206, 146, 0.68)',
      lightOrb3: 'rgba(255, 164, 186, 0.60)',
      lightOrb4: 'rgba(255, 186, 158, 0.64)',
      lightSidebar: 'linear-gradient(180deg,rgba(255,248,243,.48) 0%,rgba(255,241,233,.32) 55%,rgba(255,245,239,.42) 100%)',
      lightCard: 'linear-gradient(155deg,rgba(255,255,255,.60) 0%,rgba(255,255,255,.34) 55%,rgba(255,247,242,.48) 100%)',
      lightElev: 'linear-gradient(155deg,rgba(255,255,255,.76) 0%,rgba(255,255,255,.50) 56%,rgba(255,249,245,.64) 100%)',
      lightDlg: 'linear-gradient(160deg,rgba(255,255,255,.74) 0%,rgba(255,247,242,.54) 100%)',
      lightSidebarSolid: 'rgba(255, 245, 239, 0.46)',
      lightElevSolid: 'rgba(255, 255, 255, 0.70)',
      lightBubble: 'linear-gradient(145deg,rgba(255,234,222,.70) 0%,rgba(255,218,204,.50) 100%)',
      lightInk: '#3c2a26',
      lightInkSoft: '#644b45',
      lightMuted: '#8e736c',
      lightHair: 'rgba(88, 52, 42, 0.08)',
      lightHairStrong: 'rgba(88, 52, 42, 0.14)',
      lightRim: 'rgba(92, 52, 40, 0.085)',
      lightSpec: 'inset 0 1px .5px rgba(255,255,255,.48),0 12px 30px -8px rgba(104,54,40,.09),0 2px 6px -1px rgba(104,54,40,.04)',
      lightInsetSpec: 'inset 0 1px 0 rgba(255,255,255,.34),0 4px 14px -4px rgba(104,54,40,.045)',
      lightPillSpec: 'inset 0 1px 0 rgba(255,255,255,.46),0 2px 6px -1px rgba(104,54,40,.045)',
      lightShadow: '0 28px 68px -12px rgba(96,52,40,.16)',
      lightPulseShadow: 'inset 0 1px .5px rgba(255,255,255,.50),0 18px 44px -6px rgba(96,52,40,.13)',
      lightScrim: 'rgba(56,36,30,.08)',
      darkBg: '#181211',
      darkWin: 'rgba(24, 18, 17, 0.26)',
      darkOrb1: 'rgba(142, 64, 50, 0.64)',
      darkOrb2: 'rgba(122, 50, 76, 0.56)',
      darkOrb3: 'rgba(112, 74, 46, 0.50)',
      darkOrb4: 'rgba(128, 58, 62, 0.52)',
      darkSidebar: 'linear-gradient(180deg,rgba(46,34,32,.56) 0%,rgba(34,25,23,.40) 56%,rgba(42,31,29,.48) 100%)',
      darkCard: 'linear-gradient(155deg,rgba(64,48,44,.54) 0%,rgba(46,34,32,.36) 56%,rgba(56,42,39,.46) 100%)',
      darkElev: 'linear-gradient(155deg,rgba(80,60,56,.68) 0%,rgba(58,44,41,.50) 58%,rgba(70,53,50,.60) 100%)',
      darkDlg: 'linear-gradient(160deg,rgba(62,46,43,.74) 0%,rgba(44,32,30,.58) 100%)',
      darkSidebarSolid: 'rgba(42, 31, 29, 0.52)',
      darkElevSolid: 'rgba(70, 53, 50, 0.68)',
      darkBubble: 'linear-gradient(145deg,rgba(102,60,52,.64) 0%,rgba(78,46,40,.48) 100%)',
      darkInk: '#fbf1ed',
      darkInkSoft: '#dcc7c0',
      darkMuted: '#a28983',
      darkHair: 'rgba(255, 232, 224, 0.09)',
      darkHairStrong: 'rgba(255, 232, 224, 0.16)',
      darkRim: 'rgba(255, 238, 232, 0.11)',
      darkSpec: 'inset 0 1px .5px rgba(255,235,228,.12),0 16px 38px -8px rgba(0,0,0,.44)',
      darkInsetSpec: 'inset 0 1px 0 rgba(255,235,228,.07),0 6px 16px -6px rgba(0,0,0,.28)',
      darkPillSpec: 'inset 0 1px 0 rgba(255,235,228,.11),0 2px 6px -1px rgba(0,0,0,.24)',
      darkPulseShadow: 'inset 0 1px .5px rgba(255,235,228,.13),0 20px 52px -8px rgba(0,0,0,.48)',
      radiusCard: '24px',
      radiusBubble: '22px',
      sat: '188%',
      contrast: '1.02',
      blurBonus: 2
    }
  }

  function getBlurPx(frost, variant) {
    var base = frost === 'soft' ? 18 : (frost === 'deep' ? 36 : 28)
    var vt = getVariantTokens(variant)
    return Math.max(12, base + (vt.blurBonus || 0))
  }

  var cachedStaticCss = null

  function buildTokensCss(settings) {
    var S = sanitizeSettings(settings)
    var pal = deriveAccentPalette(S.accent)
    var vt = getVariantTokens(S.variant)
    var blurPx = getBlurPx(S.frost, S.variant)

    var H = 'html[data-mochi-root]'
    var HD = 'html[data-mochi-root][data-mochi-theme=dark]'
    var B = 'body[data-mochi]'
    var D = 'body[data-mochi][data-mochi-theme=dark]'
    var SPRING_BOUNCE = 'cubic-bezier(0.34, 1.56, 0.64, 1)'
    var SPRING_SOFT = 'cubic-bezier(0.22, 1.28, 0.36, 1)'

    return [
      H + ',' + B + '{',
      'color-scheme:light;',
      '--mochi-bg:' + vt.lightBg + ';--mochi-win:' + vt.lightWin + ';',
      '--mochi-orb-1:' + vt.lightOrb1 + ';--mochi-orb-2:' + vt.lightOrb2 + ';--mochi-orb-3:' + vt.lightOrb3 + ';--mochi-orb-4:' + vt.lightOrb4 + ';',
      '--mochi-sidebar:' + vt.lightSidebar + ';--mochi-card:' + vt.lightCard + ';--mochi-elev:' + vt.lightElev + ';--mochi-dlg:' + vt.lightDlg + ';--mochi-bubble:' + vt.lightBubble + ';',
      '--mochi-sidebar-solid:' + vt.lightSidebarSolid + ';--mochi-elev-solid:' + vt.lightElevSolid + ';',
      '--mochi-ink:' + vt.lightInk + ';--mochi-ink-soft:' + vt.lightInkSoft + ';--mochi-muted:' + vt.lightMuted + ';',
      '--mochi-hair:' + vt.lightHair + ';--mochi-hair-strong:' + vt.lightHairStrong + ';--mochi-rim:' + vt.lightRim + ';',
      '--mochi-accent:' + pal.lightAccent + ';--mochi-accent-2:' + pal.lightAccent2 + ';--mochi-accent-ink:' + pal.lightAccentInk + ';--mochi-send-ink:' + pal.lightSendInk + ';',
      '--mochi-accent-rgb:' + pal.rgb + ';',
      '--mochi-warn:#d97706;--mochi-warn-bg:rgba(217,119,6,.11);--mochi-warn-bd:rgba(217,119,6,.36);',
      '--mochi-danger:#dc2626;--mochi-danger-bg:rgba(220,38,38,.11);--mochi-danger-bd:rgba(220,38,38,.42);',
      '--mochi-blur:' + blurPx + 'px;--mochi-sat:' + vt.sat + ';--mochi-contrast:' + vt.contrast + ';',
      '--mochi-r-card:' + vt.radiusCard + ';--mochi-r-bubble:' + vt.radiusBubble + ';',
      '--mochi-spec:' + vt.lightSpec + ';--mochi-inset-spec:' + vt.lightInsetSpec + ';--mochi-pill-spec:' + vt.lightPillSpec + ';',
      '--mochi-shadow:' + vt.lightShadow + ';',
      '--mochi-spring:' + SPRING_BOUNCE + ';--mochi-spring-soft:' + SPRING_SOFT + ';',
      '--mochi-zh:"SF Pro Rounded","SF Pro Text","PingFang SC","Hiragino Sans GB","Noto Sans SC",system-ui,-apple-system,sans-serif;',
      '--mochi-mono:"SF Mono","JetBrains Mono","Menlo",ui-monospace,monospace;',
      '--background:transparent!important;--content:transparent!important;--shell:transparent!important;--body-background:transparent!important;',
      '--popover:var(--mochi-elev-solid)!important;--popover-foreground:var(--mochi-ink)!important;--dialog:var(--mochi-elev-solid)!important;',
      '--foreground:var(--mochi-ink)!important;--code-foreground:var(--mochi-ink)!important;',
      '--sidebar:transparent!important;--sidebar-background:transparent!important;--sidebar-secondary:rgba(var(--mochi-accent-rgb),.10)!important;--sidebar-muted:rgba(var(--mochi-accent-rgb),.08)!important;',
      '--card:var(--mochi-elev-solid)!important;--card-border:var(--mochi-rim)!important;--border:var(--mochi-hair)!important;',
      '--glass:var(--mochi-elev-solid)!important;--glass-border:var(--mochi-rim)!important;--glass-highlight:rgba(255,255,255,.45)!important;',
      '--secondary:rgba(var(--mochi-accent-rgb),.09)!important;--secondary-foreground:var(--mochi-ink-soft)!important;',
      '--muted:rgba(var(--mochi-accent-rgb),.08)!important;--muted-foreground:var(--mochi-muted)!important;--placeholder:var(--mochi-muted)!important;',
      '--primary:var(--mochi-accent)!important;--primary-foreground:var(--mochi-send-ink)!important;--link:var(--mochi-accent-ink)!important;',
      '--sash-line:var(--mochi-hair)!important;--sash-glow:var(--mochi-accent)!important;',
      '--home-glow:transparent!important;--scrim:' + vt.lightScrim + '!important;',
      '--onyx-frame:transparent!important;--onyx-well:var(--mochi-elev-solid)!important;--onyx-raised:var(--mochi-elev-solid)!important;',
      '--onyx-selected:var(--mochi-elev-solid)!important;--onyx-key:var(--mochi-elev-solid)!important;--shell-canvas:transparent!important;--card-edge:var(--mochi-hair)!important;',
      '--focus-ring-color:rgba(var(--mochi-accent-rgb),.34)!important;--bg-selection:rgba(var(--mochi-accent-rgb),.18)!important;',
      '--vscode-editor-background:transparent!important;--vscode-editorGutter-background:transparent!important;',
      '--vscode-sideBar-background:transparent!important;--vscode-panel-background:transparent!important;',
      '--vscode-titleBar-activeBackground:transparent!important;--vscode-button-background:var(--mochi-accent)!important;',
      '}',
      HD + ',' + D + '{',
      'color-scheme:dark;',
      '--mochi-bg:' + vt.darkBg + ';--mochi-win:' + vt.darkWin + ';',
      '--mochi-orb-1:' + vt.darkOrb1 + ';--mochi-orb-2:' + vt.darkOrb2 + ';--mochi-orb-3:' + vt.darkOrb3 + ';--mochi-orb-4:' + vt.darkOrb4 + ';',
      '--mochi-sidebar:' + vt.darkSidebar + ';--mochi-card:' + vt.darkCard + ';--mochi-elev:' + vt.darkElev + ';--mochi-dlg:' + vt.darkDlg + ';--mochi-bubble:' + vt.darkBubble + ';',
      '--mochi-sidebar-solid:' + vt.darkSidebarSolid + ';--mochi-elev-solid:' + vt.darkElevSolid + ';',
      '--mochi-ink:' + vt.darkInk + ';--mochi-ink-soft:' + vt.darkInkSoft + ';--mochi-muted:' + vt.darkMuted + ';',
      '--mochi-hair:' + vt.darkHair + ';--mochi-hair-strong:' + vt.darkHairStrong + ';--mochi-rim:' + vt.darkRim + ';',
      '--mochi-accent:' + pal.darkAccent + ';--mochi-accent-2:' + pal.darkAccent2 + ';--mochi-accent-ink:' + pal.darkAccentInk + ';--mochi-send-ink:' + pal.darkSendInk + ';',
      '--mochi-accent-rgb:' + pal.darkRgb + ';',
      '--mochi-warn:#fbbf24;--mochi-warn-bg:rgba(245,158,11,.15);--mochi-warn-bd:rgba(251,191,36,.44);',
      '--mochi-danger:#f87171;--mochi-danger-bg:rgba(248,113,113,.16);--mochi-danger-bd:rgba(248,113,113,.50);',
      '--mochi-spec:' + vt.darkSpec + ';--mochi-inset-spec:' + vt.darkInsetSpec + ';--mochi-pill-spec:' + vt.darkPillSpec + ';',
      '--mochi-shadow:0 30px 76px -12px rgba(0,0,0,.58);',
      '--scrim:rgba(8,6,14,.38)!important;--bg-selection:rgba(var(--mochi-accent-rgb),.24)!important;',
      '}'
    ].join('\n')
  }

  function getStaticCss() {
    if (cachedStaticCss) return cachedStaticCss

    var H = 'html[data-mochi-root]'
    var B = 'body[data-mochi]'
    var D = 'body[data-mochi][data-mochi-theme=dark]'
    var SB_COL = B + ' :is([data-testid="sidebar-split"] > div:first-child,[data-mochi-slot="sidebar"])'
    var CV = B + ' :is([data-testid="conversation-view"],[data-mochi-slot="conversation"])'
    var CV_SINGLE_ART = B + ':is([data-mochi-variant="cloud"],[data-mochi-variant="candy"]) :is([data-testid="conversation-view"],[data-mochi-slot="conversation"])'
    var CV_CLOUD = B + '[data-mochi-variant="cloud"] :is([data-testid="conversation-view"],[data-mochi-slot="conversation"])'
    var B_CANDY = B + '[data-mochi-variant="candy"]'
    var D_CANDY = D + '[data-mochi-variant="candy"]'
    var HOME = B + ' :is(.agy-home,[data-mochi-slot="home"])'
    var AUX = B + ' :is([data-side-panel-body],[data-mochi-slot="aux"])'
    var OVERVIEW_CARD = B + ' [data-testid="overview-panel"]'
    var DLG = B + ' :is([role="dialog"],.agy-dialog,.settings-modal-container)'

    /* ── 2. 零 GPU 模糊静态四色柔焦底景、窗口轻纱与弹簧过渡净化 ──────── */
    var BASE = [
      H + '{background:var(--mochi-bg)!important;color:var(--mochi-ink)!important;font-family:var(--mochi-zh)!important;-webkit-font-smoothing:antialiased}',
      B + '{background:transparent!important;color:var(--mochi-ink)!important;font-family:var(--mochi-zh)!important;-webkit-font-smoothing:antialiased}',
      B + ' ::selection{background:var(--bg-selection)}',
      B + ' ::-webkit-scrollbar{width:7px;height:7px}',
      B + ' ::-webkit-scrollbar-track{background:transparent}',
      B + ' ::-webkit-scrollbar-thumb{background:var(--mochi-hair-strong);border-radius:999px}',
      B + ' :is(.agy-shell,[data-testid="chat-backdrop-root"],[data-testid="main-content-body"],[data-main-content-body],[data-testid="overview-panel-host"],[data-pane-id],[data-split-panes],[data-split-root],[data-testid="sidebar-split"],[data-testid="aux-pane-split"],[data-mochi-slot="shell"]){background:transparent!important;background-image:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;--card-gap:0px!important;--card-gap-right:0px!important;padding:0!important;margin:0!important;gap:0!important;border:0!important;box-shadow:none!important}',
      B + ' :is(.agy-sheet,.agy-sheet[data-sheet-inset]){background:var(--mochi-win)!important;background-image:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;transform:none!important;--card-gap:0px!important;--card-gap-right:0px!important;padding:0!important;margin:0!important;gap:0!important;border:0!important;box-shadow:none!important}',
      B + ' .agy-shell{position:relative;z-index:1}',
      B + ' .agy-inset-shell{--card-gap:0px!important;--card-gap-right:0px!important;padding:0!important;margin:0!important;box-shadow:none!important}',
      B + ' :is([data-testid="conversation-view"],[data-testid="autoscroll-viewport"]){background:transparent!important;background-image:none!important;margin:0!important;border:0!important;box-shadow:none!important}',
      B + ' [data-tiling-pane] > div:not(.agy-inset-shell):not([data-testid="overview-panel-host"]):not([data-testid="overview-panel"]):not([data-side-panel-body]){margin:0!important;border:0!important;box-shadow:none!important}',
      B + ' :is(.agy-sheet,.agy-inset-shell,[data-main-content-body],[data-side-panel-body],[data-testid="main-content-body"],[data-tiling-pane],[data-pane-id],[data-mochi-seam-pane="1"])::after,' +
      B + ' :is(.agy-sheet,.agy-inset-shell,[data-main-content-body],[data-side-panel-body],[data-testid="main-content-body"],[data-tiling-pane],[data-pane-id],[data-mochi-seam-pane="1"])::before{display:none!important;content:none!important;box-shadow:none!important;border:0!important}',
      B + ' [data-testid="conversation-view"]::before{display:none!important;background:none!important}',
      B + ' [data-testid="conversation-view"] [data-testid="autoscroll-viewport"]{-webkit-mask-image:none!important;mask-image:none!important}',
      CV + ' div.pointer-events-none[class*="bottom-0"]{display:none!important;background:none!important;opacity:0!important}',
      CV + ' > div:last-child:not(.surface-composer-card):not([data-testid*="holiday-"]):not([data-testid*="seasonal-"]):not([data-testid*="festive-"]),' +
      CV + ' > div:last-child > div:not(.surface-composer-card):not([data-testid*="holiday-"]):not([data-testid*="seasonal-"]):not([data-testid*="festive-"]){background:transparent!important;background-image:none!important;box-shadow:none!important}',
      /* 单一静态层四重 radial-gradient 背光：0 高斯模糊滤镜、0 无限动画重采样，静止态 GPU 0% 占用且让上层 backdrop-filter 100% 命中缓存 */
      '#mochi-chrome{position:fixed;inset:0;pointer-events:none;z-index:0;background:radial-gradient(circle at 8% 6%,var(--mochi-orb-1) 0%,transparent 52%),radial-gradient(circle at 10% 92%,var(--mochi-orb-2) 0%,transparent 48%),radial-gradient(circle at 54% 34%,var(--mochi-orb-3) 0%,transparent 48%),radial-gradient(circle at 92% 88%,var(--mochi-orb-4) 0%,transparent 52%)}',
      /* 剥离宿主 Tailwind transition-all 对物理弹簧的竞争拖拽，并统一锁定中心缩放支点 */
      B + ' :is(.mochi-companion-stage,[data-testid="new-conversation-button"],[data-testid="automations-button"],button[data-testid="project-header"],[data-testid="sidebar-navigation-items"] :is(button,a),[data-testid="send-button"],[data-testid="input-cancel-button"],[data-testid="composer-footer"] button,.agy-composer-footer button,[data-testid="input-box-bottom-toolbar"] button,[data-testid="conversation-row-sidebar"],.agy-sidebar-row,.mochi-sys button,[data-testid="overview-panel"] :is(button,a,[role="button"]),[data-testid="changed-files-card"],[data-testid="changed-files-card"] button,[data-testid="cascade-system-message-toolbar"] button,[data-mochi-artifact-box="1"],[data-mochi-pill="1"],.inline-pill:not([data-mochi-artifact-title="1"]),.demo-top-btn,#' + SETTINGS_SEC_ID + ' button:not(.sw)){transform-origin:center center!important;transition-property:background-color,border-color,color,box-shadow,opacity,filter!important;transition-duration:180ms!important;transition-timing-function:ease!important}'
    ]

    /* ── 3. 左侧栏 Vibrancy 磨砂、清除分组头灰底、分栏热区保护与底部状态卡 ── */
    var SIDEBAR = [
      B + ' .agy-shell > aside.bg-sidebar,' + SB_COL + '{--background:transparent!important;--content:transparent!important;--sidebar:transparent!important;--sidebar-background:transparent!important;--card:var(--mochi-elev-solid)!important;--shell:transparent!important;--onyx-raised:var(--mochi-elev-solid)!important;--onyx-well:var(--mochi-elev-solid)!important;--shell-canvas:transparent!important;background:var(--mochi-sidebar)!important;backdrop-filter:blur(calc(var(--mochi-blur) * 1.15)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;-webkit-backdrop-filter:blur(calc(var(--mochi-blur) * 1.15)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;border-right:0!important;box-shadow:none!important}',
      B + ' [data-testid="sidebar-split"]:has(> div:nth-child(2)[data-sash-handle]) > div:first-child{border-right:1px solid var(--mochi-hair)!important}',
      'body[data-mochi][data-mochi-demo="1"] [data-testid="conversation-list-sidebar"]{background:var(--mochi-sidebar)!important;backdrop-filter:blur(calc(var(--mochi-blur) * 1.15)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;-webkit-backdrop-filter:blur(calc(var(--mochi-blur) * 1.15)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;border-right:1px solid var(--mochi-hair)!important}',
      SB_COL + ' > *,' + SB_COL + ' :is([data-mochi-sb-wrap="1"],[data-mochi-sb-stack="1"],aside,nav,header,footer,[data-testid="conversation-list-sidebar"]){background:transparent!important;border-right:0!important}',
      /* 彻底剥净侧边栏内部「已置顶」「项目列表」「FocusZone」等吸顶分组头与包裹层的宿主灰色背景块（低开销直接选择器） */
      SB_COL + ' :is(.bg-sidebar,.sticky,[data-testid="section-header"],[data-testid="pinned-section-header"],[data-testid="coordinator-section-header"],button[data-testid="project-header"]):not([data-testid="new-conversation-button"]):not([data-testid="conversation-row-sidebar"]):not(.agy-sidebar-row):not([data-selected="true"]):not(.mochi-sys),' +
      B + ' [data-testid="conversation-list-sidebar"] :is(.bg-sidebar,.sticky,[data-testid="section-header"],[data-testid="pinned-section-header"],[data-testid="coordinator-section-header"],button[data-testid="project-header"]):not([data-testid="conversation-row-sidebar"]):not(.agy-sidebar-row):not([data-selected="true"]){background:transparent!important;background-color:transparent!important;background-image:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;border-top:0!important;border-bottom:0!important;box-shadow:none!important}',
      /* 保留 [data-sash-handle] 与 [data-testid="tiling-splitter"] 原生拖拽热区 */
      B + ' :is([data-testid="sidebar-split"],[data-testid="aux-pane-split"]) > div:nth-child(2):not([data-sash-handle]){width:1px!important;min-width:1px!important;background:var(--mochi-hair)!important;border:0!important;box-shadow:none!important}',
      B + ' :is(.agy-inset-shell,[data-tiling-pane],[data-side-panel-strip]){border-color:var(--mochi-hair)!important;--sash-line:var(--mochi-hair)!important}',
      B + ' :is(.agy-shell .agy-inset-shell,.agy-inset-shell){border-left:1px solid var(--mochi-hair)!important;background:var(--mochi-sidebar)!important}',
      B + ' [data-testid="aux-pane-split"] > div:nth-child(2):not([data-sash-handle]) ~ div :is(.agy-inset-shell,[data-testid="overview-panel-host"],[data-testid="overview-panel"]){border-left:0!important}',
      B + ' [data-sash-handle]{background:transparent!important;background-image:none!important;--sash-line:transparent!important;box-shadow:none!important;border:0!important;z-index:26!important}',
      B + ' [data-sash-handle]::before,' + B + ' [data-sash-handle]::after{display:none!important;content:none!important;border:0!important;box-shadow:none!important}',
      B + ' [data-sash-handle] > *,' + B + ' [data-sash-handle] .bg-border{width:1px!important;opacity:0!important;background:var(--mochi-accent)!important;border:0!important;box-shadow:none!important;transition:opacity 160ms ease,width 160ms ease!important}',
      B + ' [data-sash-handle]:is(:hover,:active,[data-dragging]:not([data-dragging="false"])) > *,' + B + ' [data-sash-handle]:is(:hover,:active,[data-dragging]:not([data-dragging="false"])) .bg-border{width:2px!important;opacity:1!important;background:var(--mochi-accent)!important}',
      B + ' :is([data-testid="tiling-splitter"],[data-panel-resize-handle-id],[data-testid="bottom-terminal-panel-resize-handle"]){position:relative!important;background:transparent!important;background-image:none!important;border:0!important;box-shadow:none!important;z-index:26!important}',
      B + ' [data-testid="tiling-splitter"]::before{content:""!important;display:block!important;position:absolute!important;top:0;bottom:0;left:50%;width:1px;transform:translateX(-50%);pointer-events:none;background:var(--mochi-hair)!important;opacity:1!important;transition:background-color 160ms ease,width 160ms ease,height 160ms ease}',
      B + ' [data-testid="tiling-splitter"]:is([data-orientation="horizontal"],[aria-orientation="horizontal"],.cursor-row-resize)::before{top:50%;bottom:auto;left:0;right:0;width:auto;height:1px;transform:translateY(-50%)}',
      B + ' [data-testid="tiling-splitter"]:is(:hover,:active,[data-dragging]:not([data-dragging="false"]))::before{width:2px;background:var(--mochi-accent)!important}',
      B + ' [data-testid="tiling-splitter"]:is([data-orientation="horizontal"],[aria-orientation="horizontal"],.cursor-row-resize):is(:hover,:active,[data-dragging]:not([data-dragging="false"]))::before{width:auto;height:2px;background:var(--mochi-accent)!important}',
      B + ' [data-testid="tiling-splitter"] + [data-tiling-pane],' + B + ' [data-split-panes] > [data-tiling-pane]:first-child,' + B + ' [data-testid="sidebar-split"] > div:nth-child(3) [data-tiling-pane]:first-child{border-left:0!important}',
      B + ' [data-split-panes] > [data-sash-handle] + [data-tiling-pane]{border-left:1px solid var(--mochi-hair)!important}',
      B + ' :is([data-testid="sidebar-split"] > div:nth-child(3),.agy-sheet,[data-testid="main-content-body"],[data-main-content-body],[data-pane-id],[data-mochi-seam-pane="1"],[data-testid="pane-titlebar-toolbar"]){border-left:0!important;box-shadow:none!important}',
      B + ' [data-mochi-seam-dup="1"]{opacity:0!important;background:transparent!important;border:0!important;box-shadow:none!important}',
      /* 侧栏文档流品牌头 */
      '.mochi-brand-flow{display:flex;align-items:center;justify-content:space-between;padding:10px 14px 7px;user-select:none;pointer-events:none;flex-shrink:0}',
      '.mochi-brand-flow .m-title{font-weight:700;font-size:13.5px;letter-spacing:.01em;color:var(--mochi-ink)}',
      '.mochi-brand-flow .m-badge{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:600;padding:2px 9px;border-radius:999px;background:rgba(var(--mochi-accent-rgb),.14);color:var(--mochi-accent-ink);box-shadow:inset 0 1px 0 rgba(255,255,255,.55)}',
      '.mochi-brand-flow .m-badge i{width:6px;height:6px;border-radius:999px;background:var(--mochi-accent);display:inline-block}',
      /* 新建对话：圆润通透玻璃浮卡（padding-box 杜绝边框泛白） */
      B + ' [data-testid="new-conversation-button"]{position:relative!important;border-radius:16px!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-elev)!important;background-clip:padding-box!important;box-shadow:var(--mochi-spec)!important;backdrop-filter:blur(calc(var(--mochi-blur) * 0.75)) saturate(var(--mochi-sat))!important;-webkit-backdrop-filter:blur(calc(var(--mochi-blur) * 0.75)) saturate(var(--mochi-sat))!important;color:var(--mochi-ink)!important;font-weight:600!important}',
      B + ' [data-testid="new-conversation-button"]:hover{box-shadow:var(--mochi-spec),0 0 0 2px rgba(var(--mochi-accent-rgb),.14)!important}',
      B + ' [data-testid="new-conversation-button"] kbd{font-family:var(--mochi-mono)!important;font-size:10.5px!important;background:rgba(var(--mochi-accent-rgb),.10)!important;border:0!important;border-radius:6px!important;padding:1px 6px!important;color:var(--mochi-muted)!important}',
      /* 导航、分组头与项目头 */
      B + ' :is([data-testid="automations-button"],[data-testid="sidebar-navigation-items"] a,[data-testid="sidebar-navigation-items"] button:not([data-testid="new-conversation-button"])){border-radius:12px!important;border:1px solid transparent!important}',
      B + ' :is([data-testid="automations-button"],[data-testid="sidebar-navigation-items"] a,[data-testid="sidebar-navigation-items"] button:not([data-testid="new-conversation-button"])):hover{background:rgba(var(--mochi-accent-rgb),.10)!important}',
      B + ' :is([data-testid="section-header"],[data-testid="pinned-section-header"],[data-testid="coordinator-section-header"],[data-testid*="section-header"]){color:var(--mochi-muted)!important;font-weight:600!important}',
      B + ' button[data-testid="project-header"]{color:var(--mochi-ink-soft)!important;font-weight:600!important;background:transparent!important;border-radius:10px!important}',
      B + ' button[data-testid="project-header"],' + B + ' button[data-testid="project-header"] :is(span,.truncate){font-size:14px!important;line-height:21px!important;min-width:0!important;max-width:100%!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important;}',
      B + ' button[data-testid="project-header"]:hover{background:rgba(var(--mochi-accent-rgb),.08)!important;color:var(--mochi-ink)!important}',
      /* 会话列表未读圆点与圆润选中态 */
      B + ' :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row){border-radius:13px!important;border:1px solid transparent!important}',
      B + ' :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row):not([data-selected="true"]):hover{background:rgba(var(--mochi-accent-rgb),.09)!important}',
      B + ' :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row):not([data-selected="true"]) :is(span,div):not([data-testid="status-loading-spinner"]):has(> :is(span,div):empty:only-child){background:rgba(var(--mochi-accent-rgb),.18)!important;border-radius:999px!important}',
      B + ' :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row):not([data-selected="true"]) :is(span,div):not([data-testid="status-loading-spinner"]) > :is(span,div):empty:only-child,' +
      B + ' :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row) [data-agent-state-dot]{background:var(--mochi-accent)!important;border-radius:999px!important}',
      H + ' ' + B + ' :is([data-testid="conversation-row-sidebar"][data-selected="true"],.agy-sidebar-row[data-selected="true"],[data-testid="sidebar-navigation-items"] [aria-current="page"],[data-testid="sidebar-navigation-items"] [data-selected="true"]){background:var(--mochi-elev)!important;background-clip:padding-box!important;color:var(--mochi-ink)!important;border:1px solid var(--mochi-rim)!important;box-shadow:var(--mochi-spec)!important;font-weight:600!important;--row-bg:transparent!important;--sidebar-muted:transparent!important}',
      B + ' :is(.agy-sidebar-row .agy-row-actions,[data-testid="conversation-row-sidebar"] .agy-row-actions){background:none!important;background-image:none!important}',
      /* 底部毛玻璃状态卡（黄金两行：首行 4 枚等宽 Pulse 胶囊，次行左雷达右设置+时钟） */
      '.mochi-sys{position:relative;margin:8px 10px 10px;padding:9px 10px;border-radius:18px;background:var(--mochi-card);background-clip:padding-box;border:1px solid var(--mochi-rim);box-shadow:var(--mochi-spec);backdrop-filter:blur(calc(var(--mochi-blur) * 0.9)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast));-webkit-backdrop-filter:blur(calc(var(--mochi-blur) * 0.9)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast));display:flex;flex-direction:column;gap:7px;font-size:11px;user-select:none;flex-shrink:0}',
      '.mochi-sys [hidden]{display:none!important}',
      '.mochi-sys .r{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}',
      '.mochi-sys .mochi-pulse{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;width:100%}',
      '.mochi-sys .mochi-pulse-chip{appearance:none;border:1px solid var(--mochi-hair);background:var(--mochi-elev);color:var(--mochi-ink-soft);border-radius:999px;padding:3px 4px;font-size:9.5px;font-family:var(--mochi-mono);font-variant-numeric:tabular-nums;display:inline-flex;align-items:center;justify-content:center;gap:2.5px;white-space:nowrap;min-width:0;cursor:pointer;transition:background-color 160ms ease,color 160ms ease,border-color 160ms ease}',
      '.mochi-sys .mochi-pulse-chip svg{width:11px;height:11px;stroke:currentColor;fill:none;stroke-width:1.6;flex-shrink:0}',
      '.mochi-sys .mochi-pulse-chip svg .p-fill{fill:currentColor;stroke:none;opacity:.34}',
      '.mochi-sys .mochi-pulse-chip[data-tone="live"]{color:var(--mochi-accent-ink);border-color:rgba(var(--mochi-accent-rgb),.32)}',
      '.mochi-sys .mochi-pulse-chip[data-tone="warn"]{color:var(--mochi-warn);background:var(--mochi-warn-bg);border-color:var(--mochi-warn-bd)}',
      '.mochi-sys .mochi-pulse-chip[data-tone="danger"]{color:var(--mochi-danger);background:var(--mochi-danger-bg);border-color:var(--mochi-danger-bd);font-weight:700}',
      '.mochi-sys .mochi-pulse-chip[data-active="1"],.mochi-sys .mochi-pulse-chip:hover{background-color:var(--mochi-accent)!important;background-image:none!important;color:var(--mochi-send-ink)!important;border-color:transparent!important}',
      '.mochi-sys .mochi-pulse-chip[data-active="1"] .pv,.mochi-sys .mochi-pulse-chip:hover .pv{color:var(--mochi-send-ink)!important}',
      '.mochi-sys .mochi-left{display:inline-flex;align-items:center;gap:5px;min-width:0;overflow:hidden}',
      '.mochi-sys .mochi-right{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}',
      '.mochi-sys .mochi-dot{width:6px;height:6px;border-radius:999px;background:#34c759;flex-shrink:0}',
      '.mochi-sys.busy .mochi-dot{background:var(--mochi-accent);animation:mochi-pulse-dot 1.1s ease-in-out infinite}',
      '.mochi-sys .st-txt{font-size:10.5px;color:var(--mochi-ink-soft);font-weight:500}',
      '.mochi-sys .mochi-sys-act{appearance:none;border:0;background:rgba(var(--mochi-accent-rgb),.12);color:var(--mochi-accent-ink);font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:999px;white-space:nowrap;cursor:pointer;transition:background-color 160ms ease,color 160ms ease}',
      '.mochi-sys .mochi-sys-act:hover{background:var(--mochi-accent);color:var(--mochi-send-ink)}',
      '.mochi-sys .mochi-pill-act{padding:1px 6px;font-size:10px;font-family:var(--mochi-mono)}',
      '.mochi-sys .clk{font-family:var(--mochi-mono);font-variant-numeric:tabular-nums;font-size:10.5px;color:var(--mochi-muted);flex-shrink:0}',
      B + ' [data-ag-pulse-bar="true"][data-mochi-pulse-docked="1"]{flex:0 0 1px!important;width:1px!important;min-width:1px!important;max-width:1px!important;height:1px!important;min-height:1px!important;margin:0!important;padding:0!important;border:0!important;overflow:visible!important;pointer-events:none!important}',
      '@keyframes mochi-pulse-dot{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.35);opacity:.45}}'
    ]

    /* ── 4. 空会话主页白桃小麻糬伴侣与圆润毛玻璃输入框 ──────────────── */
    var HERO_COMPOSER = [
      HOME + '{position:relative!important;isolation:isolate!important;background:transparent!important}',
      HOME + '::before,' + HOME + '::after{background:none!important;display:none!important}',
      HOME + ' [data-testid="home-greeting"]{position:relative!important;display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:center!important;gap:4px!important;padding:24px 0 20px!important;margin-bottom:8px!important;text-align:center!important}',
      HOME + ' [data-testid="home-greeting"]:has(> .mochi-companion) .home-greeting-mark{display:none!important}',
      HOME + ' [data-testid="home-greeting"] :is(h1,.home-greeting-title){margin:4px 0 2px!important;font-family:var(--mochi-zh)!important;font-size:clamp(22px,3.2vh,30px)!important;font-weight:700!important;letter-spacing:-0.01em!important;color:var(--mochi-ink)!important}',
      '.mochi-companion{position:relative;display:flex;flex-direction:column;align-items:center;margin-bottom:4px;user-select:none}',
      /* 关键修复：仅在处于空会话主页时才运行 svg 漂浮动画，进入对话视图后零合成器开销 */
      '.mochi-companion-stage{position:relative;width:108px;height:98px;display:grid;place-items:center;cursor:pointer}',
      '.mochi-companion-stage svg{width:94px;height:94px;overflow:visible}',
      B + '[data-mochi-home="1"] .mochi-companion-stage svg{animation:mochi-float 4.2s ease-in-out infinite}',
      '.mochi-companion-bubble{position:absolute;top:-6px;right:-66px;padding:4px 10px;border-radius:14px 14px 14px 4px;background:var(--mochi-elev);border:1px solid var(--mochi-rim);box-shadow:var(--mochi-spec);font-size:11px;color:var(--mochi-ink);white-space:nowrap;opacity:0;transform:translateY(6px) scale(.82);pointer-events:none;transition:opacity 180ms ease,transform 360ms var(--mochi-spring)}',
      '.mochi-companion-bubble[data-show="1"]{opacity:1;transform:translateY(0) scale(1)}',
      '.mochi-hero-sub{margin-top:2px;font-size:12.5px;color:var(--mochi-muted);letter-spacing:.01em}',
      '@keyframes mochi-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}',
      /* 圆润毛玻璃输入框：将 backdrop-filter 与折射流光放到 ::before / ::after 伪元素上，严防父级创建 fixed 包含块困死内部 antigravity-pulse 详情弹窗！ */
      B + ' :is(#antigravity\\.agentSidePanelInputBox,[data-testid="agent-input-box"]){background:transparent!important;border:0!important;box-shadow:none!important}',
      B + ' :is(#antigravity\\.agentSidePanelInputBox,[data-testid="agent-input-box"])[data-mochi-seasonal-host="1"]{position:relative!important;overflow:visible!important}',
      B + ' :is(.surface-composer-card,[data-mochi-composer="1"]){position:relative!important;border-radius:var(--mochi-r-card)!important;padding:12px 15px 10px!important;border:0!important;background:transparent!important;box-shadow:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;transform:none!important;overflow:visible!important}',
      B + ' :is(.surface-composer-card,[data-mochi-composer="1"])::before{content:""!important;position:absolute!important;inset:0!important;border-radius:var(--mochi-r-card)!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-card)!important;background-clip:padding-box!important;box-shadow:var(--mochi-spec)!important;backdrop-filter:blur(var(--mochi-blur)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;-webkit-backdrop-filter:blur(var(--mochi-blur)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;pointer-events:none!important;z-index:0!important;transition:box-shadow 240ms ease,border-color 220ms ease!important}',
      B_CANDY + ' :is(.surface-composer-card,[data-mochi-composer="1"])::before{background:radial-gradient(250px circle at var(--mochi-mx,50%) var(--mochi-my,0%),rgba(255,255,255,.62) 0%,rgba(132,224,255,.22) 38%,rgba(168,154,255,.10) 58%,transparent 76%),var(--mochi-card)!important;background-clip:padding-box!important}',
      D_CANDY + ' :is(.surface-composer-card,[data-mochi-composer="1"])::before{background:radial-gradient(250px circle at var(--mochi-mx,50%) var(--mochi-my,0%),rgba(255,255,255,.26) 0%,rgba(108,224,255,.18) 38%,rgba(150,139,255,.10) 58%,transparent 76%),var(--mochi-card)!important;background-clip:padding-box!important}',
      B + ' :is(.surface-composer-card,[data-mochi-composer="1"]):focus-within::before{box-shadow:var(--mochi-spec),0 0 0 3px rgba(var(--mochi-accent-rgb),.20)!important;border-color:rgba(var(--mochi-accent-rgb),.42)!important}',
      B + ' .surface-composer-card > div:not([data-testid="holiday-frost-overlay"]):not([data-testid*="seasonal-"]):not([data-testid*="festive-"]),' + B + ' .surface-composer-card :is(.agy-composer-footer,[data-testid="composer-footer"]){background:transparent!important;border:0!important;box-shadow:none!important;position:relative;z-index:1}',
      B + ' .surface-composer-card > [data-testid="holiday-frost-overlay"]{border-radius:var(--mochi-r-card)!important;overflow:hidden!important;opacity:.42!important;z-index:0!important;pointer-events:none!important}',
      B + ' :is([data-testid="holiday-snow-overlay"],[data-testid*="seasonal-"][data-testid*="overlay"],[data-testid*="festive-"][data-testid*="overlay"]):not(.surface-composer-card > *){top:var(--mochi-seasonal-top,0px)!important;background:transparent!important;pointer-events:none!important;z-index:22!important}',
      B + ' :is([data-testid="holiday-snow-overlay"],[data-testid*="seasonal-"][data-testid*="overlay"],[data-testid*="festive-"][data-testid*="overlay"]):not(.surface-composer-card > *) > canvas{transform:translateY(4px) translateZ(0)!important;clip-path:inset(-160px 18px var(--mochi-seasonal-clip-b,0px) 18px)!important}',
      B + ' [data-testid="holiday-frost-dismiss-button"]{display:none!important;opacity:0!important;pointer-events:none!important}',
      B + '[data-mochi-seasonal="mono"] :is([data-testid="holiday-snow-overlay"],[data-testid="holiday-frost-overlay"]){filter:grayscale(1) contrast(1.04)!important;opacity:.65!important}',
      B + '[data-mochi-seasonal="off"] :is([data-testid="holiday-snow-overlay"],[data-testid="holiday-frost-overlay"],[data-testid="holiday-snow-ridge-hit"],[data-testid*="seasonal-"],[data-testid*="festive-"]){display:none!important}',
      /* 发送/停止按钮：饱满立体圆丸 + 语音按钮去套娃框 */
      B + ' :is([data-testid="send-button"],[data-testid="input-cancel-button"]){border-radius:999px!important;background:linear-gradient(135deg,var(--mochi-accent),var(--mochi-accent-2))!important;color:var(--mochi-send-ink)!important;border:0!important;box-shadow:inset 0 1.5px 0 rgba(255,255,255,.58),0 6px 18px rgba(var(--mochi-accent-rgb),.34)!important;transition:filter 160ms ease,box-shadow 180ms ease!important}',
      B + ' :is([data-testid="send-button"],[data-testid="input-cancel-button"]) *{color:var(--mochi-send-ink)!important}',
      B + ' [data-testid="input-cancel-button"] > :is(div,span){background:var(--mochi-send-ink)!important;border-radius:3px!important}',
      B + ' :is([data-testid="send-button"],[data-testid="input-cancel-button"]):not(:disabled):hover{filter:brightness(1.05)!important;box-shadow:inset 0 1.5px 0 rgba(255,255,255,.7),0 8px 22px rgba(var(--mochi-accent-rgb),.42)!important}',
      B + ' [data-testid="send-button"]:disabled{background:var(--mochi-hair)!important;color:var(--mochi-muted)!important;box-shadow:none!important;opacity:.75!important}',
      B + ' .surface-composer-card :not(.agy-composer-footer):not([data-testid="composer-footer"]):not([data-testid="input-box-bottom-toolbar"]):has(> [data-testid="voice-live-pill"],> [data-testid="voice-start-button"]){background:transparent!important;border:0!important;padding:0!important;box-shadow:none!important}',
      B + ' :is([data-testid="composer-footer"],.agy-composer-footer,[data-testid="input-box-bottom-toolbar"]) button:not([data-testid="send-button"]):not([data-testid="input-cancel-button"]):not([data-testid="voice-live-pill"]):not([data-testid="voice-start-button"]){border-radius:999px!important;background:rgba(var(--mochi-accent-rgb),.08)!important;border:1px solid var(--mochi-hair)!important;color:var(--mochi-ink-soft)!important;font-size:11.5px!important;box-shadow:none!important;transition:background-color 160ms ease,color 160ms ease!important}',
      B + ' :is([data-testid="composer-footer"],.agy-composer-footer,[data-testid="input-box-bottom-toolbar"]) button:not([data-testid="send-button"]):not([data-testid="input-cancel-button"]):hover{background:rgba(var(--mochi-accent-rgb),.15)!important;color:var(--mochi-ink)!important}',
      B + ' :is([data-testid="voice-live-pill"],[data-testid="voice-start-button"],[data-tooltip-id="input-send-button-record-tooltip"]){border-radius:999px!important;background:transparent!important;border:0!important;box-shadow:none!important;color:var(--mochi-ink-soft)!important}',
      /* 步骤计划卡 / 审批卡 */
      B + ' :is([data-testid="step-plan"],[data-testid="queued-messages-card"],[data-testid="interaction-takeover-card"],.agy-takeover-frame,[data-testid="side-question-panel"]){border-radius:16px!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-card)!important;background-clip:padding-box!important;box-shadow:var(--mochi-inset-spec)!important;backdrop-filter:blur(22px) saturate(var(--mochi-sat))!important;-webkit-backdrop-filter:blur(22px) saturate(var(--mochi-sat))!important}',
      B + ' .agy-takeover-card{border:0!important;background:transparent!important;box-shadow:none!important}'
    ]

    /* ── 5. 对话流气泡、零白框代码块、多介质胶囊、Artifact 交付卡与棱镜流光 ── */
    var FLOW = [
      CV + ' .agy-user-bubble-frame{background:transparent!important;border:0!important;padding:0!important;box-shadow:none!important}',
      CV + ' :is([data-testid="user-message-bubble"],.agy-user-bubble){position:relative!important;border-radius:var(--mochi-r-bubble) var(--mochi-r-bubble) 6px var(--mochi-r-bubble)!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-bubble)!important;background-clip:padding-box!important;box-shadow:var(--mochi-spec)!important;backdrop-filter:blur(24px) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;-webkit-backdrop-filter:blur(24px) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;color:var(--mochi-ink)!important}',
      /* 代码块与行内代码：强制清零 pre > div 宿主默认内边距，消灭顶栏四周 4px 白框夹缝 */
      CV + ' :is(pre,code,.code-block,.code-line){font-family:var(--mochi-mono)!important}',
      CV + ' pre{margin:10px 0!important;padding:12px 14px!important;border-radius:16px!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-card)!important;background-clip:padding-box!important;box-shadow:var(--mochi-inset-spec)!important;backdrop-filter:blur(24px) saturate(var(--mochi-sat))!important;-webkit-backdrop-filter:blur(24px) saturate(var(--mochi-sat))!important;overflow-x:auto}',
      CV + ' pre:has(> div){margin:10px 0!important;padding:0!important;border:0!important;background:transparent!important;box-shadow:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;overflow:visible!important}',
      CV + ' pre > div{margin:0!important;padding:0!important;border-radius:16px!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-card)!important;background-clip:padding-box!important;box-shadow:var(--mochi-inset-spec)!important;backdrop-filter:blur(24px) saturate(var(--mochi-sat))!important;-webkit-backdrop-filter:blur(24px) saturate(var(--mochi-sat))!important;overflow:hidden!important}',
      CV + ' pre > div > div:first-child{margin:0!important;border-radius:0!important;border:0!important;border-bottom:1px solid var(--mochi-hair)!important;background:rgba(var(--mochi-accent-rgb),.06)!important;padding:6px 14px!important;font-family:var(--mochi-mono)!important;font-size:11px!important;color:var(--mochi-ink-soft)!important}',
      CV + ' pre > div > div:not(:first-child){background:transparent!important;border:0!important;box-shadow:none!important}',
      CV + ' code:not(pre code):not([data-mochi-pill-wrap="1"]):not([data-mochi-pill="1"] code){border:0!important;border-radius:7px!important;background:rgba(var(--mochi-accent-rgb),.11)!important;color:var(--mochi-accent-ink)!important;padding:1.5px 6px!important;font-size:.87em!important}',
      CV + ' code[data-mochi-pill-wrap="1"],' + CV + ' [data-mochi-pill="1"] code,' + CV + ' pre code{border:0!important;background:transparent!important;padding:0!important;font-size:inherit!important;color:inherit!important}',
      /* 行内多介质胶囊（轻盈微透光学切边） */
      CV + ' :is([data-mochi-pill="1"],[data-testid="entity-pill"],[data-testid="resource-link"],.inline-pill):not([data-mochi-artifact-title="1"]){display:inline-flex!important;align-items:center!important;gap:5px!important;height:23px!important;line-height:21px!important;padding:0 10px 0 8px!important;margin:1.5px 2px!important;vertical-align:-2px;border-radius:999px!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-elev)!important;background-clip:padding-box!important;box-shadow:var(--mochi-pill-spec)!important;color:var(--mochi-ink)!important;font-family:var(--mochi-mono)!important;font-size:11.5px!important;font-weight:500!important;text-decoration:none!important}',
      CV + ' [data-mochi-pill="1"]:is([data-mochi-kind="media"],[data-mochi-kind="audio"]){background:linear-gradient(135deg,var(--mochi-accent),var(--mochi-accent-2))!important;border-color:transparent!important;box-shadow:inset 0 1px 0 rgba(255,255,255,.38),0 3px 9px -2px rgba(var(--mochi-accent-rgb),.26)!important;color:var(--mochi-send-ink)!important;font-weight:600!important}',
      CV + ' [data-mochi-pill="1"]:is([data-mochi-kind="media"],[data-mochi-kind="audio"]) *{color:var(--mochi-send-ink)!important}',
      CV + ' [data-mochi-pill="1"][data-mochi-kind="image"]{border-color:rgba(var(--mochi-accent-rgb),.28)!important;background:var(--mochi-elev)!important;color:var(--mochi-accent-ink)!important;font-weight:600!important}',
      CV + ' [data-mochi-pill="1"][data-mochi-kind="doc"]{border-style:dashed!important;border-color:var(--mochi-hair-strong)!important;font-family:var(--mochi-zh)!important}',
      /* 修改文件总结卡 */
      CV + ' [data-testid="changed-files-card"]{padding:0!important;margin:10px 0!important;border-radius:16px!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-card)!important;background-clip:padding-box!important;box-shadow:var(--mochi-inset-spec)!important;backdrop-filter:blur(22px) saturate(var(--mochi-sat))!important;-webkit-backdrop-filter:blur(22px) saturate(var(--mochi-sat))!important;overflow:hidden!important}',
      CV + ' [data-testid="changed-files-card"] > div,' + CV + ' [data-testid="changed-files-card"] > div > div,' + CV + ' [data-testid="changed-files-card-header"]{border:0!important;background:transparent!important;box-shadow:none!important;margin:0!important}',
      CV + ' [data-testid="changed-files-card-header"]{padding:9px 14px!important;font-size:12px!important;color:var(--mochi-ink)!important}',
      CV + ' :is([data-testid="changed-files-card-review"],[data-testid="changed-files-card"] button){height:26px!important;padding:0 12px!important;border-radius:999px!important;border:0!important;background:rgba(var(--mochi-accent-rgb),.14)!important;color:var(--mochi-accent-ink)!important;font-weight:600!important;font-size:11.5px!important;box-shadow:none!important}',
      CV + ' :is([data-testid="changed-files-card-review"],[data-testid="changed-files-card"] button):hover{background:var(--mochi-accent)!important;color:var(--mochi-send-ink)!important}',
      /* 核心 Artifact 交付卡：白桃/芝麻为「双层软垫盒装」，晴空云朵为「Quick Look 通透窗」，液态玻璃糖为「单层高折射棱镜水晶盒」 */
      CV + ' :is([data-mochi-artifact-box="1"],[data-testid="artifact-card"],[data-testid="bubble-artifact-card"],.artifact-card){position:relative!important;isolation:isolate!important;display:flex!important;flex-direction:column!important;align-items:stretch!important;justify-content:flex-start!important;gap:0!important;margin:14px 0!important;padding:18px 20px 18px 20px!important;border-radius:var(--mochi-r-card)!important;border:1px solid var(--mochi-rim)!important;background:rgba(var(--mochi-accent-rgb),.08)!important;background-clip:padding-box!important;box-shadow:var(--mochi-spec)!important;backdrop-filter:blur(var(--mochi-blur)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;-webkit-backdrop-filter:blur(var(--mochi-blur)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;text-align:left!important;cursor:pointer!important}',
      CV_SINGLE_ART + ' :is([data-mochi-artifact-box="1"],[data-testid="artifact-card"],[data-testid="bubble-artifact-card"],.artifact-card){background:var(--mochi-elev)!important;background-clip:padding-box!important;padding:15px 18px 16px!important}',
      CV + ' [data-mochi-artifact-box="1"] > :not(.mochi-art-frame){position:relative!important;z-index:1!important}',
      CV + ' .mochi-art-frame{position:absolute!important;inset:6px!important;border-radius:calc(var(--mochi-r-card) - 6px)!important;background:var(--mochi-elev)!important;background-clip:padding-box!important;border:1px solid var(--mochi-hair)!important;box-shadow:var(--mochi-inset-spec)!important;pointer-events:none!important;z-index:0!important}',
      CV_SINGLE_ART + ' .mochi-art-frame{display:none!important}',
      /* 04 液态玻璃糖（candy）：璀璨水晶切面 1.5px 斜向折光亮边 + 鼠标跟随棱镜闪光（bling 感集中在玻璃器物本体，不染花大背景） */
      B_CANDY + ' :is([data-mochi-artifact-box="1"],[data-testid="artifact-card"],[data-testid="bubble-artifact-card"],.artifact-card){background:radial-gradient(240px circle at var(--mochi-mx,50%) var(--mochi-my,0%),rgba(255,255,255,.62) 0%,rgba(132,224,255,.22) 36%,rgba(168,154,255,.10) 56%,transparent 74%),var(--mochi-elev)!important;background-clip:padding-box!important}',
      D_CANDY + ' :is([data-mochi-artifact-box="1"],[data-testid="artifact-card"],[data-testid="bubble-artifact-card"],.artifact-card){background:radial-gradient(240px circle at var(--mochi-mx,50%) var(--mochi-my,0%),rgba(255,255,255,.26) 0%,rgba(108,224,255,.18) 38%,rgba(150,139,255,.10) 58%,transparent 74%),var(--mochi-elev)!important;background-clip:padding-box!important}',
      B_CANDY + ' :is([data-testid="user-message-bubble"],.agy-user-bubble){background:radial-gradient(190px circle at var(--mochi-mx,75%) var(--mochi-my,0%),rgba(255,255,255,.52) 0%,rgba(142,224,255,.16) 42%,transparent 72%),var(--mochi-bubble)!important;background-clip:padding-box!important}',
      D_CANDY + ' :is([data-testid="user-message-bubble"],.agy-user-bubble){background:radial-gradient(190px circle at var(--mochi-mx,75%) var(--mochi-my,0%),rgba(255,255,255,.22) 0%,rgba(108,224,255,.14) 42%,transparent 72%),var(--mochi-bubble)!important;background-clip:padding-box!important}',
      B_CANDY + ' :is(.surface-composer-card,[data-mochi-composer="1"],[data-mochi-artifact-box="1"],[data-testid="artifact-card"],[data-testid="bubble-artifact-card"],.artifact-card,[data-testid="user-message-bubble"],.agy-user-bubble,[data-testid="new-conversation-button"],.mochi-sys)::after{content:""!important;position:absolute!important;inset:0!important;border-radius:inherit!important;padding:1.5px!important;background:radial-gradient(180px circle at var(--mochi-mx,24%) var(--mochi-my,0%),rgba(255,255,255,.94) 0%,rgba(116,224,255,.62) 38%,rgba(176,152,255,.36) 58%,transparent 78%),linear-gradient(135deg,rgba(255,255,255,.82) 0%,rgba(255,255,255,.10) 42%,rgba(126,222,255,.38) 76%,rgba(172,154,255,.46) 100%)!important;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0)!important;-webkit-mask-composite:xor!important;mask-composite:exclude!important;pointer-events:none!important;z-index:2!important}',
      D_CANDY + ' :is(.surface-composer-card,[data-mochi-composer="1"],[data-mochi-artifact-box="1"],[data-testid="artifact-card"],[data-testid="bubble-artifact-card"],.artifact-card,[data-testid="user-message-bubble"],.agy-user-bubble,[data-testid="new-conversation-button"],.mochi-sys)::after{background:radial-gradient(180px circle at var(--mochi-mx,24%) var(--mochi-my,0%),rgba(255,255,255,.76) 0%,rgba(108,224,255,.54) 38%,rgba(166,148,255,.34) 58%,transparent 78%),linear-gradient(135deg,rgba(255,255,255,.42) 0%,rgba(255,255,255,.04) 44%,rgba(108,224,255,.28) 76%,rgba(158,144,255,.36) 100%)!important}',
      CV + ' .mochi-art-eyebrow{order:-10!important;display:flex!important;flex-direction:row!important;align-items:center!important;justify-content:space-between!important;gap:8px!important;width:100%!important;margin:0 0 8px 0!important;pointer-events:none!important;user-select:none!important}',
      CV + ' .mochi-art-eyebrow-l{display:inline-flex;align-items:center;gap:7px}',
      CV + ' .mochi-art-dots{display:none;align-items:center;gap:4px}',
      CV_CLOUD + ' .mochi-art-dots{display:inline-flex}',
      CV + ' .mochi-art-dots i{width:7px;height:7px;border-radius:999px;background:var(--mochi-hair-strong);display:block}',
      CV + ' .mochi-art-kicker{display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:999px;background:rgba(var(--mochi-accent-rgb),.14);color:var(--mochi-accent-ink);font-family:var(--mochi-mono);font-size:10px;font-weight:700;letter-spacing:.06em}',
      CV + ' .mochi-art-open{padding:3px 10px;border-radius:999px;background:var(--mochi-accent);color:var(--mochi-send-ink);font-size:11px;font-weight:600;transition:filter 160ms ease}',
      CV + ' [data-mochi-artifact-box="1"]:hover .mochi-art-open{filter:brightness(1.06)}',
      CV + ' :is([data-mochi-artifact-sheet="1"],[data-mochi-artifact-inner="1"]):not([data-mochi-artifact-head="1"]){appearance:none!important;display:flex!important;flex-direction:column!important;align-items:stretch!important;justify-content:flex-start!important;text-align:left!important;width:100%!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;background-image:none!important;box-shadow:none!important;outline:0!important;gap:0!important;cursor:pointer!important}',
      CV + ' [data-mochi-artifact-box="1"] [data-mochi-artifact-head="1"]:not([data-mochi-artifact-sheet="1"]):not([data-mochi-artifact-inner="1"]){display:flex!important;flex-direction:row!important;align-items:center!important;justify-content:flex-start!important;gap:7px!important;width:100%!important;padding:0!important;margin:0!important;border:0!important;background:transparent!important;box-shadow:none!important;text-align:left!important;font-family:var(--mochi-zh)!important;font-size:15px!important;font-weight:700!important;line-height:1.4!important;color:var(--mochi-ink)!important}',
      CV + ' :is([data-mochi-artifact-title="1"],[data-mochi-artifact-box="1"] :is(.inline-pill,[data-testid="entity-pill"],[data-testid="resource-link"]),[data-testid="bubble-artifact-card"] :is(.inline-pill,[data-testid="entity-pill"],[data-testid="resource-link"])){display:inline-flex!important;align-items:center!important;justify-content:flex-start!important;gap:7px!important;border:0!important;background:transparent!important;box-shadow:none!important;padding:0!important;margin:0!important;height:auto!important;line-height:1.4!important;font-family:var(--mochi-zh)!important;font-size:15px!important;font-weight:700!important;color:var(--mochi-ink)!important;text-decoration:none!important;text-align:left!important}',
      CV + ' [data-mochi-artifact-box="1"][data-mochi-has-summary="1"] [data-mochi-artifact-head="1"]{margin-bottom:5px!important}',
      CV + ' [data-mochi-artifact-body="1"]{display:block!important;width:100%!important;padding:0!important;margin:4px 0 0 0!important;background:transparent!important;border:0!important;text-align:left!important;font-family:var(--mochi-zh)!important;font-size:12.5px!important;font-weight:400!important;line-height:1.62!important;color:var(--mochi-ink-soft)!important}',
      CV + ' [data-mochi-artifact-body="1"] p{margin:0!important}',
      CV + ' :is([data-mochi-artifact-box="1"],[data-testid="artifact-card"],[data-testid="bubble-artifact-card"],.artifact-card) .proceed-button{margin-left:auto!important;height:26px!important;padding:0 12px!important;border-radius:999px!important;border:0!important;background:var(--mochi-accent)!important;color:var(--mochi-send-ink)!important;font-weight:600!important;font-size:11.5px!important}',
      /* 思考链路与工具折叠行：平时轻盈无硬框，悬停浮现柔和磨砂微底色，彻底告别满屏白条噪点 */
      CV + ' :is([data-testid="thinking-collapsible-trigger"],[data-testid="worked-for-collapsible"],[data-testid="tool-group-collapsible"]){border-radius:11px!important;padding:4px 8px!important;margin-left:-8px!important;background:transparent!important;border:0!important;color:var(--mochi-muted)!important;font-size:12px!important;box-shadow:none!important;transition:background-color 160ms ease,color 160ms ease}',
      CV + ' :is([data-testid="thinking-collapsible-trigger"],[data-testid="worked-for-collapsible"],[data-testid="tool-group-collapsible"]):hover{color:var(--mochi-ink)!important;background:rgba(var(--mochi-accent-rgb),.09)!important}',
      CV + ' [data-testid="thinking-collapsible-trigger"][aria-expanded="true"] + div{margin:4px 0 8px 6px!important;padding:2px 0 2px 12px!important;border:0!important;border-left:1.5px dashed var(--mochi-hair-strong)!important;background:transparent!important;color:var(--mochi-muted)!important}',
      CV + ' [data-testid="cascade-system-message-toolbar"] button{border-radius:999px!important;border:0!important;background:transparent!important;color:var(--mochi-muted)!important;transition:background-color 140ms ease,color 140ms ease}',
      CV + ' [data-testid="cascade-system-message-toolbar"] button:hover{background:rgba(var(--mochi-accent-rgb),.11)!important;color:var(--mochi-ink)!important}',
      CV + ' :is([data-testid="planner-response-text"],.mochi-prose) table{border-collapse:separate!important;border-spacing:0!important;border-radius:16px!important;overflow:hidden!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-card)!important;box-shadow:var(--mochi-spec)!important}',
      CV + ' :is([data-testid="planner-response-text"],.mochi-prose) th{background:rgba(var(--mochi-accent-rgb),.08)!important;font-size:11.5px!important;font-weight:600!important;color:var(--mochi-ink)!important;border-bottom:1px solid var(--mochi-hair)!important}',
      CV + ' :is([data-testid="planner-response-text"],.mochi-prose) td{border-bottom:1px solid var(--mochi-hair)!important}',
      /* 真机 pane-titlebar-toolbar 不画通栏底边 */
      B + ' [data-testid="pane-titlebar-toolbar"]:not(.demo-topbar){border:0!important;background:transparent!important;box-shadow:none!important}'
    ]

    /* ── 6. 右上角概览悬浮卡（macOS Widget 风格）与右侧分屏辅助栏 ──── */
    var RIGHT_AUX = [
      OVERVIEW_CARD + '{border-radius:20px!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-card)!important;background-clip:padding-box!important;box-shadow:var(--mochi-spec)!important;backdrop-filter:blur(var(--mochi-blur)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;-webkit-backdrop-filter:blur(var(--mochi-blur)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important}',
      OVERVIEW_CARD + ' :is(button,a,[role="button"]){border-radius:11px!important;transition:background-color 150ms ease!important}',
      OVERVIEW_CARD + ' :is(button,a,[role="button"]):hover{background:rgba(var(--mochi-accent-rgb),.10)!important}',
      AUX + '{border-left:1px solid var(--mochi-hair)!important;background:var(--mochi-sidebar)!important;backdrop-filter:blur(calc(var(--mochi-blur) * 1.15)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;-webkit-backdrop-filter:blur(calc(var(--mochi-blur) * 1.15)) saturate(var(--mochi-sat)) contrast(var(--mochi-contrast))!important;box-shadow:none!important}',
      B + ' .agy-inset-shell [data-side-panel-body]{border-left:0!important}',
      AUX + ' > div{background:transparent!important;border-left:0!important}',
      B + ' :is(.xterm,.xterm-viewport,.xterm-scrollable-element){background:transparent!important}',
      AUX + ' [role="tablist"]{border-bottom:1px solid var(--mochi-hair)!important}',
      AUX + ' :is([role="tab"],.agy-aux-tab){border-radius:999px!important;border:1px solid transparent!important;font-size:11.5px!important}',
      AUX + ' :is([role="tab"],.agy-aux-tab):is([aria-selected="true"],[data-active="true"],[data-state="active"]){background:var(--mochi-elev)!important;background-clip:padding-box!important;color:var(--mochi-ink)!important;border-color:var(--mochi-rim)!important;box-shadow:var(--mochi-pill-spec)!important;font-weight:600!important}',
      AUX + ' :is([role="tab"],.agy-aux-tab):is([aria-selected="true"],[data-active="true"],[data-state="active"])::after{display:none!important}'
    ]

    /* ── 7. 浮层菜单、设置弹窗与 Tiny Mochi 控制面板（无突兀白角，清透层叠磨砂） ── */
    var POP_SETTINGS = [
      B + ' :is([data-radix-dialog-overlay],[data-slot="dialog-overlay"],div.fixed.inset-0[data-state="open"]:not([role="dialog"])){background:var(--scrim)!important;backdrop-filter:blur(3px)!important;-webkit-backdrop-filter:blur(3px)!important}',
      B + ' [data-radix-popper-content-wrapper] :is([role="menu"],[role="listbox"],[data-testid="model-selector-panel"]){border-radius:18px!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-dlg)!important;background-clip:padding-box!important;backdrop-filter:blur(32px) saturate(205%)!important;-webkit-backdrop-filter:blur(32px) saturate(205%)!important;box-shadow:var(--mochi-spec),var(--mochi-shadow)!important}',
      B + ' [role="tooltip"]{border-radius:10px!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-dlg)!important;background-clip:padding-box!important;color:var(--mochi-ink)!important;box-shadow:var(--mochi-inset-spec)!important;font-size:11.5px!important}',
      DLG + '{border-radius:24px!important;border:1px solid var(--mochi-rim)!important;background:var(--mochi-dlg)!important;background-clip:padding-box!important;backdrop-filter:blur(38px) saturate(215%) contrast(var(--mochi-contrast))!important;-webkit-backdrop-filter:blur(38px) saturate(215%) contrast(var(--mochi-contrast))!important;box-shadow:var(--mochi-spec),var(--mochi-shadow)!important;overflow:hidden!important}',
      DLG + ' > div,' + DLG + ' div.p-6{background:transparent!important}',
      DLG + ' [data-mochi-dlg-sidebar="1"],' + DLG + ' > div > aside:first-child{background:rgba(var(--mochi-accent-rgb),.04)!important;border-right:1px solid var(--mochi-hair)!important}',
      DLG + ' :is([data-mochi-nav-active="1"],nav [aria-current="page"],nav [aria-selected="true"],aside [aria-selected="true"],[data-mochi-dlg-sidebar="1"] [aria-selected="true"],[data-mochi-dlg-sidebar="1"] [data-active="true"]){border-radius:12px!important;border:1px solid var(--mochi-hair)!important;background:var(--mochi-elev)!important;background-clip:padding-box!important;color:var(--mochi-ink)!important;box-shadow:var(--mochi-pill-spec)!important;font-weight:600!important}',
      DLG + ' [data-mochi-search-box="1"]{border-radius:12px!important;border:1px solid var(--mochi-hair-strong)!important;background:var(--mochi-card)!important;background-clip:padding-box!important;box-shadow:none!important}',
      DLG + ' [data-mochi-search-flush="1"]{margin:10px 8px 6px!important;width:auto!important;border-radius:12px!important;border:1px solid var(--mochi-hair-strong)!important;background:var(--mochi-card)!important;background-clip:padding-box!important}',
      DLG + ' [data-mochi-search-mid="1"]{border:0!important;background:transparent!important;box-shadow:none!important}',
      DLG + ' :is([data-mochi-search-inner="1"],[data-mochi-search-box="1"] input,[data-mochi-search-flush="1"] input){border:0!important;background:transparent!important;box-shadow:none!important;outline:0!important}',
      DLG + ' :is([data-mochi-choice-card="1"],[role="radiogroup"]:not(.mochi-seg):not([data-slot="toggle-group"]) > :is([role="radio"],button,label)){border-radius:16px!important;border:1px solid var(--mochi-hair)!important;background:var(--mochi-card)!important;background-clip:padding-box!important;box-shadow:none!important}',
      DLG + ' :is([data-mochi-card-active="1"],[role="radiogroup"]:not(.mochi-seg):not([data-slot="toggle-group"]) > :is([role="radio"],button,label):is([aria-checked="true"],[data-state="checked"],[aria-pressed="true"],[data-selected="true"])){border:1.5px solid var(--mochi-accent)!important;background:var(--mochi-elev)!important;background-clip:padding-box!important;box-shadow:var(--mochi-inset-spec)!important}',
      B + ' [role="switch"]:not(.sw){border-radius:999px!important;border:0!important;background:var(--mochi-hair-strong)!important}',
      B + ' [role="switch"]:not(.sw)[aria-checked="true"]{background:var(--mochi-accent)!important}',
      /* Tiny Mochi 设置分节（内嵌分组采用微暗发丝边 var(--mochi-hair) + 克制微丝光，彻底消除顶边粗白杠） */
      ':is(html,body):not([data-mochi]):not([data-mochi-root]) #' + SETTINGS_SEC_ID + '{--mochi-card:rgba(128,128,138,.06);--mochi-elev:rgba(255,255,255,.92);--mochi-ink:inherit;--mochi-muted:rgba(120,120,130,.86);--mochi-hair:rgba(125,125,135,.16);--mochi-hair-strong:rgba(125,125,135,.34);--mochi-rim:rgba(125,125,135,.20);--mochi-inset-spec:none;--mochi-spec:none;--mochi-accent:#ff7e6b;--mochi-accent-ink:#c25645;--mochi-accent-rgb:255,126,107;--mochi-send-ink:#ffffff;--mochi-blur:16px;--mochi-sat:140%;--mochi-spring:cubic-bezier(0.34,1.56,0.64,1)}',
      ':is(html.dark,body.dark,html[data-theme="dark"],body[data-hos-theme="dark"]):not([data-mochi]):not([data-mochi-root]) #' + SETTINGS_SEC_ID + '{--mochi-card:rgba(255,255,255,.04);--mochi-elev:rgba(36,36,40,.92);--mochi-muted:rgba(180,180,190,.76);--mochi-hair:rgba(255,255,255,.12);--mochi-hair-strong:rgba(255,255,255,.28);--mochi-rim:rgba(255,255,255,.16);--mochi-accent-ink:#ffa99b}',
      '#' + SETTINGS_SEC_ID + '{position:relative;margin-top:22px;padding:18px 20px;border-radius:20px;background:var(--mochi-card);background-clip:padding-box;border:1px solid var(--mochi-hair);box-shadow:var(--mochi-inset-spec);transition:box-shadow 260ms ease}',
      '#' + SETTINGS_SEC_ID + '[data-skin-off="1"] .mochi-sec-more{display:none!important}',
      '#' + SETTINGS_SEC_ID + '[data-skin-off="1"]{padding:14px 18px}',
      '#' + SETTINGS_SEC_ID + '[data-mochi-flash="1"]{box-shadow:var(--mochi-spec),0 0 0 3px rgba(var(--mochi-accent-rgb),.36)}',
      '#' + SETTINGS_SEC_ID + ' .mochi-sec-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}',
      '#' + SETTINGS_SEC_ID + ' .mochi-sec-title{font-weight:700;font-size:15px;color:var(--mochi-ink)}',
      '#' + SETTINGS_SEC_ID + ' .mochi-sec-ver{font-family:var(--mochi-mono);font-size:10.5px;padding:2px 9px;border-radius:999px;background:rgba(var(--mochi-accent-rgb),.14);color:var(--mochi-accent-ink);font-weight:600}',
      '#' + SETTINGS_SEC_ID + ' .k{font-size:11px;font-weight:600;color:var(--mochi-muted);margin:14px 0 6px;letter-spacing:.04em}',
      '#' + SETTINGS_SEC_ID + ' .row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:9px 0;border-top:1px solid var(--mochi-hair)}',
      '#' + SETTINGS_SEC_ID + ' .row > div:first-child{min-width:0;flex:1}',
      '#' + SETTINGS_SEC_ID + ' .row b{display:block;font-size:13px;font-weight:600;color:var(--mochi-ink)}',
      '#' + SETTINGS_SEC_ID + ' .row small{display:block;font-size:11.5px;color:var(--mochi-muted);margin-top:2px;line-height:1.5}',
      '#' + SETTINGS_SEC_ID + ' .sw{width:42px;height:24px;border-radius:999px;border:0;background:var(--mochi-hair-strong);position:relative;cursor:pointer;flex-shrink:0;transition:background-color 220ms ease}',
      '#' + SETTINGS_SEC_ID + ' .sw::after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:999px;background:#fff;box-shadow:0 2px 6px rgba(0,0,0,.18);transition:transform 320ms var(--mochi-spring),background-color 180ms ease}',
      '#' + SETTINGS_SEC_ID + ' .sw[aria-checked="true"]{background:var(--mochi-accent)}',
      '#' + SETTINGS_SEC_ID + ' .sw[aria-checked="true"]::after{transform:translateX(18px);background:var(--mochi-send-ink)}',
      '#' + SETTINGS_SEC_ID + ' .mochi-seg{display:inline-flex;flex-wrap:wrap;justify-content:flex-end;gap:3px;padding:3px;border-radius:12px;background:rgba(var(--mochi-accent-rgb),.08);border:1px solid var(--mochi-hair);flex-shrink:0}',
      '#' + SETTINGS_SEC_ID + ' .mochi-seg button{border:0;background:transparent;color:var(--mochi-muted);padding:4px 9px;border-radius:9px;font-size:11.5px;white-space:nowrap;cursor:pointer}',
      '#' + SETTINGS_SEC_ID + ' .mochi-seg button[aria-checked="true"]{background:var(--mochi-elev);color:var(--mochi-ink);box-shadow:var(--mochi-pill-spec,0 2px 6px rgba(0,0,0,.08));font-weight:600}',
      '#' + SETTINGS_SEC_ID + ' .mochi-cp{display:inline-flex;align-items:center;gap:6px}',
      '#' + SETTINGS_SEC_ID + ' .mochi-cp-swatch{position:relative;width:28px;height:28px;border-radius:10px;border:1px solid var(--mochi-rim);box-shadow:var(--mochi-spec);overflow:hidden;cursor:pointer;display:inline-block}',
      '#' + SETTINGS_SEC_ID + ' .mochi-cp-fill{position:absolute;inset:0;display:block}',
      '#' + SETTINGS_SEC_ID + ' .mochi-cp-color{position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer}',
      '#' + SETTINGS_SEC_ID + ' .mochi-cp-hex{width:84px;padding:4px 8px;border-radius:10px;border:1px solid var(--mochi-hair-strong);background:var(--mochi-elev);color:var(--mochi-ink);font-family:var(--mochi-mono);font-size:12px;text-transform:uppercase}',
      '#' + SETTINGS_SEC_ID + ' .mochi-cp-reset{padding:4px 10px;border-radius:10px;border:1px solid var(--mochi-hair-strong);background:transparent;color:var(--mochi-ink);font-size:11.5px;cursor:pointer}',
      '#' + SETTINGS_SEC_ID + ' .mochi-cp-reset[disabled]{opacity:.4;cursor:not-allowed}',
      '#' + SETTINGS_SEC_ID + ' .note{margin-top:10px;font-size:11.5px;color:var(--mochi-muted);line-height:1.55}'
    ]

    /* ── 8. 减弱动效保护 ───────────────────────────────────────────── */
    var MOTION = [
      B + '[data-mochi-motion="low"] *,' + B + '[data-mochi-motion="low"] *::before,' + B + '[data-mochi-motion="low"] *::after{animation-duration:1ms!important;transition-duration:1ms!important}',
      '@media (prefers-reduced-motion: reduce){' + B + ' *,' + B + ' *::before,' + B + ' *::after{animation-duration:1ms!important;transition-duration:1ms!important}}'
    ]

    cachedStaticCss = [].concat(BASE, SIDEBAR, HERO_COMPOSER, FLOW, RIGHT_AUX, POP_SETTINGS, MOTION).join('\n')
    return cachedStaticCss
  }

  function buildCssText(settings) {
    return buildTokensCss(settings) + '\n' + getStaticCss()
  }

  function buildPulseShadowCss(settings, isDark) {
    var S = sanitizeSettings(settings)
    var pal = deriveAccentPalette(S.accent)
    var vt = getVariantTokens(S.variant)
    var acc = isDark ? pal.darkAccent : pal.lightAccent
    var accInk = isDark ? pal.darkAccentInk : pal.lightAccentInk
    var sendInk = isDark ? pal.darkSendInk : pal.lightSendInk
    var blurPx = getBlurPx(S.frost, S.variant)

    var vars = isDark
      ? [
          '--pulse-scheme:dark!important;',
          '--pulse-card:' + vt.darkElevSolid + '!important;--pulse-background:' + vt.darkSidebarSolid + '!important;',
          '--pulse-foreground:' + vt.darkInk + '!important;--pulse-label:' + vt.darkInkSoft + '!important;',
          '--pulse-muted:' + vt.darkMuted + '!important;--pulse-subtle:' + vt.darkMuted + '!important;',
          '--pulse-border:' + vt.darkRim + '!important;--pulse-separator:' + vt.darkHair + '!important;',
          '--pulse-accent:' + acc + '!important;--pulse-quota-accent:' + acc + '!important;--pulse-context-accent:' + acc + '!important;',
          '--mochi-p-accent-ink:' + accInk + ';--mochi-p-send-ink:' + sendInk + ';',
          '--mochi-p-shadow:' + vt.darkPulseShadow + ';'
        ].join('')
      : [
          '--pulse-scheme:light!important;',
          '--pulse-card:' + vt.lightElevSolid + '!important;--pulse-background:' + vt.lightSidebarSolid + '!important;',
          '--pulse-foreground:' + vt.lightInk + '!important;--pulse-label:' + vt.lightInkSoft + '!important;',
          '--pulse-muted:' + vt.lightMuted + '!important;--pulse-subtle:' + vt.lightMuted + '!important;',
          '--pulse-border:' + vt.lightRim + '!important;--pulse-separator:' + vt.lightHair + '!important;',
          '--pulse-accent:' + acc + '!important;--pulse-quota-accent:' + acc + '!important;--pulse-context-accent:' + acc + '!important;',
          '--mochi-p-accent-ink:' + accInk + ';--mochi-p-send-ink:' + sendInk + ';',
          '--mochi-p-shadow:' + vt.lightPulseShadow + ';'
        ].join('')

    return [
      ':host{' + vars + '--mochi-p-blur:' + blurPx + 'px;--mochi-p-zh:"SF Pro Rounded","PingFang SC","Noto Sans SC",system-ui,sans-serif;font-family:var(--mochi-p-zh)!important}',
      /* 关键修复：antigravity-pulse 在窄容器会置 data-layout=blocked { visibility:hidden!important }，停靠态必须强制保持可见并放行浮卡交互！ */
      ':host([data-mochi-pulse-docked="1"][data-layout="blocked"]){visibility:visible!important}',
      ':host([data-mochi-pulse-docked="1"]) .bar{width:1px!important;min-width:1px!important;max-width:1px!important;height:1px!important;min-height:1px!important;padding:0!important;margin:0!important;gap:0!important;border:0!important;opacity:0!important;overflow:hidden!important;pointer-events:none!important}',
      ':host([data-mochi-pulse-docked="1"]) .bar > *,:host([data-mochi-pulse-docked="1"]) .density-stage,:host([data-mochi-pulse-docked="1"]) #language-guide{display:none!important}',
      ':host([data-mochi-pulse-docked="1"]) :is(.card,.settings-dialog):not([hidden]){position:fixed!important;left:var(--mochi-pulse-x,10px)!important;right:auto!important;top:auto!important;bottom:var(--mochi-pulse-b,78px)!important;max-height:calc(100vh - var(--mochi-pulse-b,78px) - 18px)!important;max-width:calc(100vw - 20px)!important;visibility:visible!important;opacity:1!important;pointer-events:auto!important;z-index:2147483000!important}',
      ':host([data-mochi-pulse-docked="1"]) .card:not([hidden]){width:min(292px,calc(100vw - 20px))!important}',
      ':host([data-mochi-pulse-docked="1"]) .settings-dialog:not([hidden]){width:min(480px,calc(100vw - 20px))!important}',
      '.card,.settings-dialog{border:1px solid var(--pulse-border)!important;border-radius:22px!important;background:var(--pulse-card)!important;backdrop-filter:blur(var(--mochi-p-blur)) saturate(185%)!important;-webkit-backdrop-filter:blur(var(--mochi-p-blur)) saturate(185%)!important;box-shadow:var(--mochi-p-shadow)!important;font-family:var(--mochi-p-zh)!important}',
      '.card :is(button,.mini-pill-btn,.context-rounds-pill,.context-compact-btn),.settings-dialog button{border-radius:999px!important}',
      '.segmented-button[aria-pressed="true"],.bar-switch[aria-checked="true"]{background:var(--pulse-accent)!important;color:var(--mochi-p-send-ink)!important;border-color:transparent!important}'
    ].join('\n')
  }

  function createTinyMochi(win, initialConfig) {
    var doc = win.document
    var initCfg = initialConfig || {}
    var codeHash = String(initCfg.codeHash || '')
    var bindingName = String(initCfg.binding || '__tinyMochiSetting')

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
      } catch (e) { /* noop */ }
    }

    function readLocalSettings() {
      var merged = sanitizeSettings(initCfg, DEFAULTS)
      if (initCfg.managedByUnified) return merged
      try {
        var raw = JSON.parse(win.localStorage.getItem(STORAGE_KEY) || '{}')
        if (initCfg.forceEnable || initCfg.forceStandby) delete raw.enabled
        merged = sanitizeSettings(raw, merged)
      } catch (e) { /* noop */ }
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
      var peer = win.__agyHarnessOs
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
      } catch (e) { /* noop */ }
    }

    var S = readLocalSettings()
    var styleTag = null
    var tokensStyleTag = null
    var chrome = null
    var bodyMO = null
    var themeMO = null
    var bootMO = null
    var mediaQuery = null
    var timer = 0
    var raf = 0
    var throttleTimer = 0
    var lastEnsureAt = 0
    var springRaf = 0
    var openSettingsTimer = 0
    var pulseSyncTimer = 0
    var flashTimer = 0
    var quipTimer = 0
    var radarRunIdx = 0
    var radarUnreadIdx = 0
    var glareBound = false
    var started = false
    var destroyed = false

    /* ── 轻量内置物理弹簧状态表（中心支点零垂直逃逸，100% 保全按钮点击热区） ── */
    var activeSprings = []
    var hoveredTarget = null
    var pressedTarget = null
    var pendingClickRescue = null
    var rescueTimer = 0
    var glareRaf = 0
    var pendingGlareEvent = null
    var glareTouchedNodes = []
    var cachedGlareSurface = null
    var cachedGlareRect = null
    var cachedGlareAt = 0
    var lastGlareX = -999
    var lastGlareY = -999

    function findSpringEntry(node) {
      for (var i = 0; i < activeSprings.length; i++) {
        if (activeSprings[i].el === node) return activeSprings[i]
      }
      return null
    }

    function getSpringTarget(elNode) {
      if (!elNode || typeof elNode.closest !== 'function') return null
      var t = elNode.closest(
        '.mochi-companion-stage,' +
        '[data-testid="new-conversation-button"],' +
        '[data-testid="automations-button"],' +
        'button[data-testid="project-header"],' +
        '[data-testid="sidebar-navigation-items"] button,' +
        '[data-testid="sidebar-navigation-items"] a,' +
        '[data-testid="send-button"],' +
        '[data-testid="input-cancel-button"],' +
        '[data-testid="composer-footer"] button,' +
        '.agy-composer-footer button,' +
        '[data-testid="input-box-bottom-toolbar"] button,' +
        '[data-testid="conversation-row-sidebar"],' +
        '.agy-sidebar-row,' +
        '.mochi-sys button,' +
        '[data-testid="overview-panel"] button,' +
        '[data-testid="changed-files-card"] button,' +
        '[data-testid="changed-files-card"],' +
        '[data-testid="cascade-system-message-toolbar"] button,' +
        '[data-mochi-artifact-box="1"],' +
        '[data-mochi-pill="1"],' +
        '.inline-pill:not([data-mochi-artifact-title="1"]),' +
        '.demo-top-btn,' +
        '#' + SETTINGS_SEC_ID + ' button'
      )
      if (!t) return null
      /* 严禁让输入框父级本身产生 transform，保护内部 antigravity-pulse fixed 浮层包含块 */
      if (t.classList && t.classList.contains('surface-composer-card')) return null
      if (t.hasAttribute && t.hasAttribute('data-mochi-composer')) return null
      return t
    }

    function getSpringProfile(node) {
      if (!node) return null
      /* 仅 108x98 大尺寸主页伴侣玩具保留大幅果冻压扁位移；所有常规按钮/胶囊/行严格 hoverY=0 & pressY=0，彻底杜绝按钮下沉逃出指针落点导致 click 丢失！ */
      if (node.classList && node.classList.contains('mochi-companion-stage')) {
        return { hoverX: 1.07, hoverYScale: 1.07, hoverY: -3.5, hoverImpulse: 0.36, squashX: 1.20, squashY: 0.80, pressY: 2.5, popImpulse: 2.4 }
      }
      if (
        (node.hasAttribute && node.hasAttribute('data-mochi-artifact-box')) ||
        (node.getAttribute && node.getAttribute('data-testid') === 'changed-files-card')
      ) {
        return { hoverX: 1.008, hoverYScale: 1.008, hoverY: 0, hoverImpulse: 0.06, squashX: 0.990, squashY: 0.990, pressY: 0, popImpulse: 0.38 }
      }
      var tid = node.getAttribute ? (node.getAttribute('data-testid') || '') : ''
      if (
        tid === 'conversation-row-sidebar' ||
        tid === 'automations-button' ||
        tid === 'project-header' ||
        (node.classList && node.classList.contains('agy-sidebar-row'))
      ) {
        return { hoverX: 1.012, hoverYScale: 1.012, hoverY: 0, hoverImpulse: 0.08, squashX: 0.985, squashY: 0.985, pressY: 0, popImpulse: 0.52 }
      }
      return { hoverX: 1.025, hoverYScale: 1.025, hoverY: 0, hoverImpulse: 0.14, squashX: 0.968, squashY: 0.968, pressY: 0, popImpulse: 0.86 }
    }

    function stepSpringLoop() {
      springRaf = 0
      var params = VARIANT_SPRING[S.variant] || VARIANT_SPRING.peach
      var dt = 1 / 60
      var nextList = []
      for (var i = 0; i < activeSprings.length; i++) {
        var sp = activeSprings[i]
        if (!sp.el || !sp.el.isConnected) continue
        if (S.reduceMotion) {
          sp.el.style.removeProperty('transform')
          continue
        }
        var ax = (params.stiffness * (sp.tx - sp.sx) - params.damping * sp.vx) / params.mass
        var ay = (params.stiffness * (sp.ty - sp.sy) - params.damping * sp.vy) / params.mass
        var ap = (params.stiffness * (sp.tyPos - sp.y) - params.damping * sp.vPos) / params.mass
        sp.vx += ax * dt
        sp.vy += ay * dt
        sp.vPos += ap * dt
        sp.sx += sp.vx * dt
        sp.sy += sp.vy * dt
        sp.y += sp.vPos * dt
        sp.el.style.setProperty(
          'transform',
          'translate3d(0,' + sp.y.toFixed(2) + 'px,0) scale(' + sp.sx.toFixed(4) + ',' + sp.sy.toFixed(4) + ')'
        )
        var settled =
          Math.abs(sp.tx - sp.sx) < 0.0008 &&
          Math.abs(sp.ty - sp.sy) < 0.0008 &&
          Math.abs(sp.tyPos - sp.y) < 0.04 &&
          Math.abs(sp.vx) < 0.005 &&
          Math.abs(sp.vy) < 0.005 &&
          Math.abs(sp.vPos) < 0.05
        if (settled) {
          sp.sx = sp.tx
          sp.sy = sp.ty
          sp.y = sp.tyPos
          sp.vx = 0
          sp.vy = 0
          sp.vPos = 0
          if (sp.tx === 1 && sp.ty === 1 && sp.tyPos === 0) {
            sp.el.style.removeProperty('transform')
          } else {
            sp.el.style.setProperty(
              'transform',
              'translate3d(0,' + sp.y.toFixed(2) + 'px,0) scale(' + sp.sx.toFixed(4) + ',' + sp.sy.toFixed(4) + ')'
            )
          }
        } else {
          nextList.push(sp)
        }
      }
      activeSprings = nextList
      if (activeSprings.length > 0 && win.requestAnimationFrame) {
        springRaf = win.requestAnimationFrame(stepSpringLoop)
      }
    }

    function pushSpringState(node, tx, ty, tyPos, vyImpulse, isPress) {
      if (!node || S.reduceMotion) return
      var sp = findSpringEntry(node)
      if (!sp) {
        sp = { el: node, sx: 1, sy: 1, y: 0, vx: 0, vy: 0, vPos: 0, tx: 1, ty: 1, tyPos: 0 }
        activeSprings.push(sp)
      }
      sp.tx = tx
      sp.ty = ty
      sp.tyPos = tyPos
      if (isPress) {
        sp.vx = 0
        sp.vy = -0.18
        sp.vPos = tyPos !== 0 ? 4 : 0
      } else if (vyImpulse) {
        sp.vy += vyImpulse
        sp.vx += tyPos !== 0 ? (-vyImpulse * 0.42) : (vyImpulse * 0.72)
        if (tyPos !== 0) sp.vPos -= vyImpulse * 9
      }
      if (!springRaf && win.requestAnimationFrame) {
        springRaf = win.requestAnimationFrame(stepSpringLoop)
      }
    }

    function clearAllSprings() {
      if (springRaf && win.cancelAnimationFrame) { win.cancelAnimationFrame(springRaf); springRaf = 0 }
      for (var i = 0; i < activeSprings.length; i++) {
        if (activeSprings[i].el && activeSprings[i].el.style && activeSprings[i].el.style.removeProperty) {
          activeSprings[i].el.style.removeProperty('transform')
        }
      }
      if (hoveredTarget && hoveredTarget.style && hoveredTarget.style.removeProperty) {
        hoveredTarget.style.removeProperty('transform')
      }
      if (pressedTarget && pressedTarget.style && pressedTarget.style.removeProperty) {
        pressedTarget.style.removeProperty('transform')
      }
      activeSprings = []
      hoveredTarget = null
      pressedTarget = null
    }

    function clearAllGlare() {
      if (glareRaf && win.cancelAnimationFrame) { win.cancelAnimationFrame(glareRaf); glareRaf = 0 }
      pendingGlareEvent = null
      cachedGlareSurface = null
      cachedGlareRect = null
      for (var i = 0; i < glareTouchedNodes.length; i++) {
        var n = glareTouchedNodes[i]
        if (n && n.style && n.style.removeProperty) {
          n.style.removeProperty('--mochi-mx')
          n.style.removeProperty('--mochi-my')
        }
      }
      glareTouchedNodes = []
    }

    function syncGlareBinding() {
      var want = Boolean(started && S.enabled && S.variant === 'candy' && !S.reduceMotion)
      if (want && !glareBound) {
        doc.addEventListener('pointermove', onGlarePointerMove, true)
        glareBound = true
      } else if (!want && glareBound) {
        if (doc.removeEventListener) doc.removeEventListener('pointermove', onGlarePointerMove, true)
        glareBound = false
        clearAllGlare()
      }
    }

    function onGlarePointerMove(e) {
      if (!glareBound || !e || !e.target) return
      pendingGlareEvent = e
      if (!glareRaf && win.requestAnimationFrame) {
        glareRaf = win.requestAnimationFrame(function () {
          glareRaf = 0
          var ev = pendingGlareEvent
          pendingGlareEvent = null
          if (!ev || !ev.target || typeof ev.target.closest !== 'function') return
          var surface = ev.target.closest(
            '.surface-composer-card,[data-mochi-composer="1"],[data-mochi-artifact-box="1"],[data-testid="artifact-card"],[data-testid="bubble-artifact-card"],.artifact-card,[data-testid="user-message-bubble"],.agy-user-bubble,[data-testid="new-conversation-button"],.mochi-sys'
          )
          if (!surface || !surface.getBoundingClientRect || !surface.style) return
          var now = Date.now()
          if (surface !== cachedGlareSurface || !cachedGlareRect || now - cachedGlareAt > 320) {
            cachedGlareSurface = surface
            cachedGlareRect = surface.getBoundingClientRect()
            cachedGlareAt = now
            lastGlareX = -999
            lastGlareY = -999
          }
          if (cachedGlareRect.width <= 0 || cachedGlareRect.height <= 0) return
          var rawX = Math.round((ev.clientX || 0) - cachedGlareRect.left)
          var rawY = Math.round((ev.clientY || 0) - cachedGlareRect.top)
          if (Math.abs(rawX - lastGlareX) < 3 && Math.abs(rawY - lastGlareY) < 3) return
          lastGlareX = rawX
          lastGlareY = rawY
          surface.style.setProperty('--mochi-mx', rawX + 'px')
          surface.style.setProperty('--mochi-my', rawY + 'px')
          if (glareTouchedNodes.indexOf(surface) === -1) {
            if (glareTouchedNodes.length > 48) glareTouchedNodes.shift()
            glareTouchedNodes.push(surface)
          }
        })
      }
    }

    function isPopupOpenTrigger(node) {
      if (!node || !node.getAttribute) return false
      return node.getAttribute('aria-expanded') === 'true' || node.getAttribute('data-state') === 'open'
    }

    function onSpringPointerOver(e) {
      if (!started || !S.enabled || S.reduceMotion || !e || !e.target) return
      var next = getSpringTarget(e.target)
      if (next && ((next.hasAttribute && next.hasAttribute('disabled')) || isPopupOpenTrigger(next))) next = null
      if (next === hoveredTarget) return
      if (hoveredTarget && hoveredTarget !== pressedTarget) {
        pushSpringState(hoveredTarget, 1, 1, 0, 0, false)
      }
      hoveredTarget = next
      if (next && next !== pressedTarget) {
        var prof = getSpringProfile(next)
        if (prof) pushSpringState(next, prof.hoverX, prof.hoverYScale, prof.hoverY, prof.hoverImpulse, false)
      }
    }

    function onSpringPointerOut(e) {
      if (!hoveredTarget || !e) return
      /* 按压尚未松手期间严禁因微缩触发伪 pointerout 重置，确保点击事件链完整稳定 */
      if (pressedTarget && hoveredTarget === pressedTarget) return
      var rel = e.relatedTarget
      var next = rel ? getSpringTarget(rel) : null
      if (next === hoveredTarget) return
      var prev = hoveredTarget
      hoveredTarget = null
      if (prev !== pressedTarget) {
        pushSpringState(prev, 1, 1, 0, 0, false)
      }
    }

    function onSpringPointerDown(e) {
      if (!started || !S.enabled || !e || !e.target) return
      if (typeof e.button === 'number' && e.button !== 0) return
      var clickCand = typeof e.target.closest === 'function'
        ? e.target.closest('button, a, [role="button"], [role="switch"], [role="radio"], [role="tab"], [role="menuitem"], [data-testid="conversation-row-sidebar"], .agy-sidebar-row, [data-mochi-pill="1"]')
        : null
      if (clickCand && !(clickCand.hasAttribute && clickCand.hasAttribute('disabled'))) {
        pendingClickRescue = {
          el: clickCand,
          x: typeof e.clientX === 'number' ? e.clientX : 0,
          y: typeof e.clientY === 'number' ? e.clientY : 0,
          at: Date.now(),
          fired: false
        }
      } else {
        pendingClickRescue = null
      }
      if (S.reduceMotion) return
      var target = getSpringTarget(e.target)
      if (!target || (target.hasAttribute && target.hasAttribute('disabled'))) return
      pressedTarget = target
      hoveredTarget = target
      var prof = getSpringProfile(target)
      if (prof) {
        pushSpringState(target, prof.squashX, prof.squashY, prof.pressY, 0, true)
      }
    }

    function onSpringPointerUp(e) {
      var rescue = pendingClickRescue
      if (e && e.type === 'pointercancel') {
        pendingClickRescue = null
        rescue = null
      }
      if (rescue && e && e.type === 'pointerup' && win.setTimeout && typeof e.clientX === 'number') {
        var dx = Math.abs(e.clientX - rescue.x)
        var dy = Math.abs(e.clientY - rescue.y)
        if (dx <= 6 && dy <= 6 && Date.now() - rescue.at < 900) {
          if (rescueTimer && win.clearTimeout) win.clearTimeout(rescueTimer)
          rescueTimer = win.setTimeout(function () {
            rescueTimer = 0
            if (pendingClickRescue === rescue) pendingClickRescue = null
            if (
              !rescue.fired &&
              rescue.el &&
              rescue.el.isConnected &&
              !(rescue.el.hasAttribute && rescue.el.hasAttribute('disabled')) &&
              typeof rescue.el.click === 'function'
            ) {
              rescue.fired = true
              rescue.el.click()
            }
          }, 0)
        } else {
          pendingClickRescue = null
        }
      }
      if (!pressedTarget) return
      var t = pressedTarget
      pressedTarget = null
      var prof = getSpringProfile(t)
      var impulse = prof ? prof.popImpulse : 1.45
      if (hoveredTarget === t && prof && t.isConnected) {
        pushSpringState(t, prof.hoverX, prof.hoverYScale, prof.hoverY, impulse, false)
      } else {
        pushSpringState(t, 1, 1, 0, impulse, false)
      }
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

    function svgEl(tag, attrs, children) {
      var n = doc.createElementNS(SVGNS, tag)
      if (attrs) {
        for (var k in attrs) n.setAttribute(k, String(attrs[k]))
      }
      if (children) {
        for (var i = 0; i < children.length; i++) n.appendChild(children[i])
      }
      return n
    }

    function q(sel, root) {
      return (root || doc).querySelector(sel)
    }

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

    function isAntigravityHost() {
      return Boolean(
        q('.agy-shell, .agy-home, [data-testid="sidebar-split"], [data-testid="conversation-view"], [data-testid="agent-input-box"], [data-mochi-demo]')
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
      if (b && b.getAttribute('data-mochi-demo-theme')) {
        return b.getAttribute('data-mochi-demo-theme') === 'dark'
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
        doc.documentElement.setAttribute('data-mochi-theme', mode)
        doc.body.setAttribute('data-mochi-theme', mode)
      }
    }

    function setTextFast(node, txt) {
      if (!node) return
      var fc = node.firstChild
      if (fc && fc.nodeType === 3 && !fc.nextSibling) {
        if (fc.nodeValue !== txt) fc.nodeValue = txt
      } else if (node.textContent !== txt) {
        node.textContent = txt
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

      if (tokensOnly && styleTag) return
      styleTag = q('style[data-plugin-css="' + CSS_ID + '"]')
      if (!styleTag) {
        styleTag = el('style')
        styleTag.setAttribute('data-plugin', NS)
        styleTag.setAttribute('data-plugin-css', CSS_ID)
        head.appendChild(styleTag)
      }
      var staticCss = getStaticCss()
      if (styleTag.textContent !== staticCss) styleTag.textContent = staticCss
    }

    function buildChrome() {
      chrome = doc.getElementById('mochi-chrome')
      if (chrome) return
      chrome = el('div', { id: 'mochi-chrome', 'aria-hidden': 'true' })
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
      return q('[data-mochi-slot="sidebar"]') || q('[data-testid="conversation-list-sidebar"]')
    }

    function findSidebarStack(sb) {
      var cached = q('[data-mochi-sb-stack="1"]', sb)
      if (cached) return cached
      if (sb.getAttribute && sb.getAttribute('data-mochi-sb-stack') === '1') return sb
      var seed = q('[data-testid="conversation-list-sidebar"]', sb) || q('[data-testid="new-conversation-button"]', sb)
      if (!seed) return sb
      var best = null
      var cur = seed
      while (cur && sb.contains(cur)) {
        if (win.getComputedStyle) {
          var cs = win.getComputedStyle(cur)
          if (cs.display === 'flex' && cs.flexDirection === 'column') best = cur
        } else if (cur.tagName === 'ASIDE') {
          best = cur
        }
        if (cur === sb) break
        cur = cur.parentElement
      }
      return best || (seed.closest && seed.closest('aside')) || seed.parentElement || sb
    }

    function isElementVisible(node) {
      if (!node || node.hidden || node.hasAttribute('hidden')) return false
      if (win.getComputedStyle && win.getComputedStyle(node).display === 'none') return false
      if (node.offsetParent !== null) return true
      var r = node.getBoundingClientRect()
      return r.width > 0 && r.height > 0
    }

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
        if (d.closest && d.closest('[data-ag-pulse-bar], .mochi-sys')) continue
        if (q('input[type="search"], input[placeholder*="Search" i], input[placeholder*="搜索"], [data-testid*="settings-nav-item" i], [data-mochi-settings-body], [data-hos-settings-body]', d)) {
          return d
        }
        if (!fallback) fallback = d
      }
      return fallback
    }

    function polishSettingsDialog() {
      var dlg = findVisibleSettingsDialog()
      if (!dlg) return
      dlg.querySelectorAll('[data-mochi-search-mid]').forEach(function (n) { n.removeAttribute('data-mochi-search-mid') })

      var dlgSidebar = null
      var sInp = q('input[type="search"], input[placeholder*="Search" i], input[placeholder*="搜索"]', dlg)
      if (sInp) {
        var sw = sInp.parentElement
        while (sw && sw !== dlg) {
          var swr = sw.getBoundingClientRect()
          if (swr.height >= 180 && swr.width >= 140 && swr.width <= 320) dlgSidebar = sw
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
      if (dlgSidebar && dlgSidebar !== dlg) dlgSidebar.setAttribute('data-mochi-dlg-sidebar', '1')

      if (sInp) {
        sInp.setAttribute('data-mochi-search-inner', '1')
        var sbRect = dlgSidebar ? dlgSidebar.getBoundingClientRect() : null
        var sParent = sInp.parentElement
        if (sParent && sParent !== dlg && sParent !== dlgSidebar && !sParent.hasAttribute('data-mochi-search-flush')) {
          var spRect = sParent.getBoundingClientRect()
          var noLayout = spRect.width === 0 && spRect.height === 0
          var isInset = noLayout || !sbRect || sbRect.width === 0 || (spRect.width > 0 && spRect.width <= sbRect.width - 6 && spRect.left >= sbRect.left + 3)
          if (isInset) {
            dlg.querySelectorAll('[data-mochi-search-box]').forEach(function (n) { if (n !== sParent) n.removeAttribute('data-mochi-search-box') })
            sParent.setAttribute('data-mochi-search-box', '1')
          } else if (spRect.height > 0 && spRect.height <= 46) {
            dlg.querySelectorAll('[data-mochi-search-box]').forEach(function (n) { n.removeAttribute('data-mochi-search-box') })
            sParent.setAttribute('data-mochi-search-flush', '1')
          }
        }
      }

      var headings = dlg.querySelectorAll('div.p-6 h2, div.p-6 h1, h2, h1')
      var activeTitle = ''
      for (var hi = 0; hi < headings.length; hi++) {
        var hNode = headings[hi]
        if (dlgSidebar && dlgSidebar.contains(hNode)) continue
        if (hNode.closest && hNode.closest('#' + SETTINGS_SEC_ID)) continue
        if (hasBareClass(hNode.className, /^sr-only$/)) continue
        var hTxt = (hNode.textContent || '').trim()
        if (hTxt) { activeTitle = hTxt; break }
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
            Boolean(activeTitle && nTxt === activeTitle) ||
            hasBareClass(nCls, /^(bg-secondary|bg-sidebar-secondary|bg-sidebar-accent|bg-sidebar-muted|bg-accent|bg-muted)(?:\/\d+)?$/)
          if (isNavOn) nb.setAttribute('data-mochi-nav-active', '1')
          else nb.removeAttribute('data-mochi-nav-active')
        }
      }
    }

    function findAppearancePanel() {
      var targets = { Appearance: 1, '外观': 1, '外觀': 1, '外観': 1 }
      var dlg = findVisibleSettingsDialog()
      var rootScope = dlg || doc
      var headings = rootScope.querySelectorAll('div.p-6 h1, div.p-6 h2, div.p-6 h3, [role="dialog"] h1, [role="dialog"] h2, [role="dialog"] h3, [data-mochi-settings-body] h2, [data-hos-settings-body] h2')
      for (var i = 0; i < headings.length; i++) {
        var h = headings[i]
        if (h.closest && (h.closest('[data-mochi-dlg-sidebar="1"]') || h.closest('aside') || h.closest('nav'))) continue
        if (hasBareClass(h.className, /^sr-only$/)) continue
        var t = (h.textContent || '').trim()
        if (targets[t]) return h.closest('div.p-6') || h.parentElement
      }
      return q('[data-mochi-settings-body], [data-hos-settings-body]')
    }

    function triggerHostActivate(node) {
      if (!node) return
      try {
        if (typeof win.PointerEvent === 'function') {
          node.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
          node.dispatchEvent(new win.PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0 }))
        }
      } catch (e) { /* noop */ }
      if (typeof node.click === 'function') node.click()
    }

    function findAppearanceNavButton(dlg) {
      if (!dlg) return null
      var byTestId = q('[data-testid="settings-nav-item-appearance"], [data-testid*="nav-item-appearance" i]', dlg)
      if (byTestId) return byTestId
      var btns = dlg.querySelectorAll('button, a, [role="tab"], [role="menuitem"], [role="button"]')
      for (var i = 0; i < btns.length; i++) {
        var b = btns[i]
        if (b.closest && b.closest('#' + SETTINGS_SEC_ID)) continue
        var txt = (b.textContent || '').replace(/\s+/g, ' ').trim()
        if (/^(Appearance|外观|外觀|外観)$/i.test(txt)) return b
      }
      return null
    }

    function openMochiSettings() {
      if (initCfg.managedByUnified && win.__harnessStudio && typeof win.__harnessStudio.open === 'function') {
        try { win.__harnessStudio.open('appearance'); return } catch (e) {}
      }
      function focusSec() {
        mountSettingsSection()
        var sec = doc.getElementById(SETTINGS_SEC_ID)
        if (!sec || !isElementVisible(sec)) return false
        if (typeof sec.scrollIntoView === 'function') sec.scrollIntoView({ behavior: 'smooth', block: 'center' })
        polishSettingsDialog()
        sec.setAttribute('data-mochi-flash', '1')
        if (flashTimer && win.clearTimeout) win.clearTimeout(flashTimer)
        if (win.setTimeout) {
          flashTimer = win.setTimeout(function () {
            flashTimer = 0
            var live = doc.getElementById(SETTINGS_SEC_ID)
            if (live) live.removeAttribute('data-mochi-flash')
          }, 1200)
        }
        return true
      }

      if (focusSec()) return
      var dlg = findVisibleSettingsDialog()
      if (dlg) {
        var navBtn = findAppearanceNavButton(dlg)
        if (navBtn) {
          triggerHostActivate(navBtn)
          if (focusSec()) return
        }
      } else {
        var sb = findSidebarColumn()
        var openBtn = q('[data-testid*="settings" i], #btn-open-settings, #btn-settings-top', sb || doc)
        if (openBtn) triggerHostActivate(openBtn)
      }

      var attempts = 0
      function stepToAppearance() {
        attempts++
        if (focusSec()) return
        var openDlg = findVisibleSettingsDialog()
        if (openDlg) {
          var appBtn = findAppearanceNavButton(openDlg)
          if (appBtn) triggerHostActivate(appBtn)
          if (focusSec()) return
        }
        if (attempts < 16 && win.setTimeout) {
          openSettingsTimer = win.setTimeout(stepToAppearance, 50)
        }
      }
      if (openSettingsTimer && win.clearTimeout) win.clearTimeout(openSettingsTimer)
      stepToAppearance()
    }

    function collectSidebarRadar() {
      var rows = doc.querySelectorAll('[data-testid="conversation-row-sidebar"], .agy-sidebar-row')
      var bgRunningRows = []
      var unreadRows = []
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i]
        if (r.getAttribute('data-selected') === 'true') continue
        if (q('[data-testid="status-loading-spinner"]', r)) {
          bgRunningRows.push(r)
          continue
        }
        if (q('[data-agent-state-dot]', r)) unreadRows.push(r)
      }
      return { bgRunningRows: bgRunningRows, unreadRows: unreadRows }
    }

    function makeCompanionSvg(variantId) {
      var id = variantId || S.variant || 'peach'
      var uid = 'mc-' + id
      var svg = svgEl('svg', { viewBox: '0 0 110 100', 'aria-hidden': 'true' })
      var defs = svgEl('defs')
      if (id === 'sesame') {
        /* 03 黑白芝麻小团子（纯黑白灰配色：软糯白米团 + 炭黑圆耳 + 芝麻碎点） */
        defs.appendChild(svgEl('radialGradient', { id: uid, cx: '0.42', cy: '0.30', r: '0.70' }, [
          svgEl('stop', { offset: '0', 'stop-color': '#ffffff' }),
          svgEl('stop', { offset: '0.72', 'stop-color': '#f3f3f6' }),
          svgEl('stop', { offset: '1', 'stop-color': '#d7d8de' })
        ]))
        svg.appendChild(defs)
        svg.appendChild(svgEl('ellipse', { cx: '55', cy: '86', rx: '33', ry: '6', fill: '#18181b', opacity: '0.16' }))
        /* 炭黑小圆耳 */
        svg.appendChild(svgEl('circle', { cx: '32', cy: '31', r: '11.5', fill: '#222226', stroke: '#ffffff', 'stroke-width': '1.8' }))
        svg.appendChild(svgEl('circle', { cx: '78', cy: '31', r: '11.5', fill: '#222226', stroke: '#ffffff', 'stroke-width': '1.8' }))
        svg.appendChild(svgEl('circle', { cx: '32', cy: '31', r: '5', fill: '#52525b', opacity: '0.45' }))
        svg.appendChild(svgEl('circle', { cx: '78', cy: '31', r: '5', fill: '#52525b', opacity: '0.45' }))
        /* Q 弹大福主体 */
        svg.appendChild(svgEl('path', { d: 'M19 63 C19 36 35 23 55 23 C75 23 91 36 91 63 C91 79 77 85 55 85 C33 85 19 79 19 63 Z', fill: 'url(#' + uid + ')', stroke: '#ffffff', 'stroke-width': '2' }))
        svg.appendChild(svgEl('path', { d: 'M34 36 C42 29 52 27 63 29', stroke: '#ffffff', 'stroke-width': '3.5', 'stroke-linecap': 'round', opacity: '0.92', fill: 'none' }))
        /* 额头三颗细腻黑芝麻碎点 */
        svg.appendChild(svgEl('ellipse', { cx: '49', cy: '38', rx: '1.6', ry: '2.4', transform: 'rotate(-16 49 38)', fill: '#3f3f46', opacity: '0.78' }))
        svg.appendChild(svgEl('ellipse', { cx: '55', cy: '35', rx: '1.5', ry: '2.3', fill: '#27272a', opacity: '0.84' }))
        svg.appendChild(svgEl('ellipse', { cx: '61', cy: '38', rx: '1.6', ry: '2.4', transform: 'rotate(16 61 38)', fill: '#3f3f46', opacity: '0.78' }))
        /* 眼睛、高光、中性灰腮红与微笑 */
        svg.appendChild(svgEl('circle', { cx: '43', cy: '56', r: '3.2', fill: '#18181b' }))
        svg.appendChild(svgEl('circle', { cx: '67', cy: '56', r: '3.2', fill: '#18181b' }))
        svg.appendChild(svgEl('circle', { cx: '41.8', cy: '54.7', r: '1.1', fill: '#ffffff' }))
        svg.appendChild(svgEl('circle', { cx: '65.8', cy: '54.7', r: '1.1', fill: '#ffffff' }))
        svg.appendChild(svgEl('ellipse', { cx: '35', cy: '63', rx: '5.5', ry: '2.8', fill: '#71717a', opacity: '0.28' }))
        svg.appendChild(svgEl('ellipse', { cx: '75', cy: '63', rx: '5.5', ry: '2.8', fill: '#71717a', opacity: '0.28' }))
        svg.appendChild(svgEl('path', { d: 'M51 60 Q55 64 59 60', stroke: '#18181b', 'stroke-width': '2.2', 'stroke-linecap': 'round', fill: 'none' }))
      } else if (id === 'candy') {
        /* 04 液态玻璃糖小果冻（高折射紫青琉璃半透晶球 + 双高光弧 + 水晶反光点） */
        defs.appendChild(svgEl('radialGradient', { id: uid, cx: '0.36', cy: '0.28', r: '0.72' }, [
          svgEl('stop', { offset: '0', 'stop-color': '#ffffff', 'stop-opacity': '0.96' }),
          svgEl('stop', { offset: '0.52', 'stop-color': '#dcd6ff', 'stop-opacity': '0.68' }),
          svgEl('stop', { offset: '1', 'stop-color': '#86d6ff', 'stop-opacity': '0.82' })
        ]))
        svg.appendChild(defs)
        svg.appendChild(svgEl('ellipse', { cx: '55', cy: '86', rx: '31', ry: '6', fill: '#7364ff', opacity: '0.24' }))
        svg.appendChild(svgEl('path', { d: 'M20 62 C20 35 35 22 55 22 C75 22 90 35 90 62 C90 79 76 85 55 85 C34 85 20 79 20 62 Z', fill: 'url(#' + uid + ')', stroke: '#ffffff', 'stroke-width': '2.4' }))
        svg.appendChild(svgEl('path', { d: 'M32 38 C39 29 51 26 65 28', stroke: '#ffffff', 'stroke-width': '4', 'stroke-linecap': 'round', fill: 'none', opacity: '0.95' }))
        svg.appendChild(svgEl('circle', { cx: '73', cy: '36', r: '2.6', fill: '#ffffff', opacity: '0.92' }))
        svg.appendChild(svgEl('circle', { cx: '44', cy: '56', r: '3.2', fill: '#221c42' }))
        svg.appendChild(svgEl('circle', { cx: '66', cy: '56', r: '3.2', fill: '#221c42' }))
        svg.appendChild(svgEl('circle', { cx: '42.6', cy: '54.5', r: '1.2', fill: '#ffffff' }))
        svg.appendChild(svgEl('circle', { cx: '64.6', cy: '54.5', r: '1.2', fill: '#ffffff' }))
        svg.appendChild(svgEl('ellipse', { cx: '36', cy: '63', rx: '5', ry: '2.6', fill: '#a99cff', opacity: '0.45' }))
        svg.appendChild(svgEl('ellipse', { cx: '74', cy: '63', rx: '5', ry: '2.6', fill: '#6cd8ff', opacity: '0.45' }))
        svg.appendChild(svgEl('path', { d: 'M51 59 Q55 63 59 59', stroke: '#221c42', 'stroke-width': '2.1', 'stroke-linecap': 'round', fill: 'none' }))
      } else if (id === 'cloud') {
        defs.appendChild(svgEl('linearGradient', { id: uid, x1: '0', y1: '0', x2: '0', y2: '1' }, [
          svgEl('stop', { offset: '0', 'stop-color': '#ffffff' }),
          svgEl('stop', { offset: '1', 'stop-color': '#dceeff' })
        ]))
        svg.appendChild(defs)
        svg.appendChild(svgEl('circle', { cx: '55', cy: '54', r: '39', fill: 'none', stroke: '#318eff', 'stroke-opacity': '0.18', 'stroke-width': '2', 'stroke-dasharray': '5 6' }))
        svg.appendChild(svgEl('path', { d: 'M24 64 C16 64 14 52 22 47 C22 33 36 25 50 29 C58 21 75 24 79 38 C89 40 93 54 85 63 C81 69 72 72 55 72 C38 72 28 70 24 64 Z', fill: 'url(#' + uid + ')', stroke: '#ffffff', 'stroke-width': '2' }))
        svg.appendChild(svgEl('circle', { cx: '45', cy: '52', r: '2.9', fill: '#1e304a' }))
        svg.appendChild(svgEl('circle', { cx: '65', cy: '52', r: '2.9', fill: '#1e304a' }))
        svg.appendChild(svgEl('ellipse', { cx: '38', cy: '58', rx: '4.5', ry: '2.4', fill: '#7cc2ff', opacity: '0.45' }))
        svg.appendChild(svgEl('ellipse', { cx: '72', cy: '58', rx: '4.5', ry: '2.4', fill: '#7cc2ff', opacity: '0.45' }))
        svg.appendChild(svgEl('path', { d: 'M51 55 Q55 59 59 55', stroke: '#1e304a', 'stroke-width': '2', 'stroke-linecap': 'round', fill: 'none' }))
      } else {
        /* 01 白桃奶冻小麻糬 */
        defs.appendChild(svgEl('radialGradient', { id: uid, cx: '0.42', cy: '0.32', r: '0.68' }, [
          svgEl('stop', { offset: '0', 'stop-color': '#ffffff' }),
          svgEl('stop', { offset: '0.72', 'stop-color': '#fff3ec' }),
          svgEl('stop', { offset: '1', 'stop-color': '#ffd2c3' })
        ]))
        svg.appendChild(defs)
        svg.appendChild(svgEl('ellipse', { cx: '55', cy: '86', rx: '34', ry: '6', fill: '#ff8a7a', opacity: '0.22' }))
        svg.appendChild(svgEl('path', { d: 'M19 63 C19 36 35 23 55 23 C75 23 91 36 91 63 C91 79 77 85 55 85 C33 85 19 79 19 63 Z', fill: 'url(#' + uid + ')', stroke: '#ffffff', 'stroke-width': '2' }))
        svg.appendChild(svgEl('path', { d: 'M34 36 C42 29 52 27 63 29', stroke: '#ffffff', 'stroke-width': '3.5', 'stroke-linecap': 'round', opacity: '0.9', fill: 'none' }))
        svg.appendChild(svgEl('path', { d: 'M65 24 C67 14 77 12 80 18 C75 23 70 25 65 24 Z', fill: '#79c994' }))
        svg.appendChild(svgEl('circle', { cx: '43', cy: '56', r: '3.2', fill: '#47302b' }))
        svg.appendChild(svgEl('circle', { cx: '67', cy: '56', r: '3.2', fill: '#47302b' }))
        svg.appendChild(svgEl('circle', { cx: '41.8', cy: '54.7', r: '1.1', fill: '#ffffff' }))
        svg.appendChild(svgEl('circle', { cx: '65.8', cy: '54.7', r: '1.1', fill: '#ffffff' }))
        svg.appendChild(svgEl('ellipse', { cx: '35', cy: '63', rx: '5.5', ry: '3', fill: '#ff8775', opacity: '0.45' }))
        svg.appendChild(svgEl('ellipse', { cx: '75', cy: '63', rx: '5.5', ry: '3', fill: '#ff8775', opacity: '0.45' }))
        svg.appendChild(svgEl('path', { d: 'M51 60 Q55 64 59 60', stroke: '#47302b', 'stroke-width': '2.2', 'stroke-linecap': 'round', fill: 'none' }))
      }
      return svg
    }

    function ensureSidebarParts() {
      var sb = findSidebarColumn()
      if (!sb) return
      var sbStack = findSidebarStack(sb)
      if (sbStack) {
        sbStack.setAttribute('data-mochi-sb-stack', '1')
        var wp = sbStack.parentElement
        while (wp && wp !== sb && sb.contains(wp)) {
          wp.setAttribute('data-mochi-sb-wrap', '1')
          wp = wp.parentElement
        }
      }

      var newBtn = q('[data-testid="new-conversation-button"]')
      if (newBtn && newBtn.parentNode && !q('.mochi-brand-flow')) {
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
          var brand = el('div', { className: 'mochi-brand-flow', 'aria-hidden': 'true' }, [
            el('span', { className: 'm-title', textContent: 'Antigravity' }),
            el('span', { className: 'm-badge' }, [el('i'), 'mochi'])
          ])
          anchor.parentNode.insertBefore(brand, anchor)
        }
      }

      var existingSys = doc.querySelectorAll('.mochi-sys')
      for (var si = 0; si < existingSys.length; si++) {
        if (existingSys[si].parentElement !== sbStack) existingSys[si].remove()
      }

      if (!q(':scope > .mochi-sys', sbStack)) {
        var pulseRow = el('div', { className: 'mochi-pulse', role: 'toolbar', 'aria-label': 'Pulse telemetry', hidden: '' })
        var pulseWrapRow = el('div', { className: 'r mochi-pulse-wrap', hidden: '' }, [pulseRow])

        var cmdBtn = el('button', {
          type: 'button',
          className: 'mochi-sys-act mochi-cmd',
          title: '打开设置 → 外观 → Tiny Mochi',
          onclick: function (e) {
            if (e && e.stopPropagation) e.stopPropagation()
            openMochiSettings()
          }
        }, ['mochi 设置'])

        var btnBgRun = el('button', {
          type: 'button',
          className: 'mochi-sys-act mochi-pill-act mochi-bgrun',
          hidden: '',
          onclick: function (e) {
            if (e && e.stopPropagation) e.stopPropagation()
            var rows = collectSidebarRadar().bgRunningRows
            if (!rows.length) return
            var target = rows[radarRunIdx % rows.length]
            radarRunIdx = (radarRunIdx + 1) % rows.length
            if (typeof target.click === 'function') target.click()
          }
        })
        var btnUnread = el('button', {
          type: 'button',
          className: 'mochi-sys-act mochi-pill-act mochi-unread',
          hidden: '',
          onclick: function (e) {
            if (e && e.stopPropagation) e.stopPropagation()
            var rows = collectSidebarRadar().unreadRows
            if (!rows.length) return
            var target = rows[radarUnreadIdx % rows.length]
            radarUnreadIdx = (radarUnreadIdx + 1) % rows.length
            if (typeof target.click === 'function') target.click()
          }
        })

        var sys = el('div', { className: 'mochi-sys', 'data-ag-no-i18n': '' }, [
          pulseWrapRow,
          el('div', { className: 'r mochi-radar' }, [
            el('div', { className: 'mochi-left' }, [
              el('i', { className: 'mochi-dot' }),
              el('span', { className: 'st-txt', textContent: 'READY' }),
              btnBgRun,
              btnUnread
            ]),
            el('div', { className: 'mochi-right' }, [
              cmdBtn,
              el('span', { className: 'clk', textContent: '--:--:--' })
            ])
          ])
        ])
        sbStack.appendChild(sys)
      }
    }

    function ensureHero() {
      var home = q('.agy-home, [data-mochi-slot="home"]')
      if (isElementVisible(home)) doc.body.setAttribute('data-mochi-home', '1')
      else doc.body.removeAttribute('data-mochi-home')

      if (!home) return
      var greeting = q('[data-testid="home-greeting"]', home)
      if (!greeting) return
      var existingComp = q(':scope > .mochi-companion', greeting)
      var existingSub = q(':scope > .mochi-hero-sub', greeting)
      if (!S.companion) {
        if (existingComp) existingComp.remove()
        if (existingSub) existingSub.remove()
        return
      }
      var meta = VARIANT_META[S.variant] || VARIANT_META.peach
      if (!existingComp) {
        var bubble = el('span', { className: 'mochi-companion-bubble', textContent: meta.quips[0] })
        var stage = el('div', {
          className: 'mochi-companion-stage',
          title: '点我捏一捏~',
          onclick: function () {
            var list = (VARIANT_META[S.variant] || VARIANT_META.peach).quips
            bubble.textContent = list[Math.floor(Math.random() * list.length)]
            bubble.setAttribute('data-show', '1')
            if (quipTimer && win.clearTimeout) win.clearTimeout(quipTimer)
            if (win.setTimeout) {
              quipTimer = win.setTimeout(function () {
                quipTimer = 0
                bubble.removeAttribute('data-show')
              }, 1400)
            }
          }
        }, [makeCompanionSvg(S.variant), bubble])
        var comp = el('div', { className: 'mochi-companion', 'data-mochi-comp-var': S.variant }, [stage])
        greeting.insertBefore(comp, greeting.firstChild)
      } else if (existingComp.getAttribute('data-mochi-comp-var') !== S.variant) {
        var stg = q('.mochi-companion-stage', existingComp)
        if (stg) {
          var oldSvg = q('svg', stg)
          if (oldSvg) oldSvg.remove()
          stg.insertBefore(makeCompanionSvg(S.variant), stg.firstChild)
        }
        existingComp.setAttribute('data-mochi-comp-var', S.variant)
      }
      if (!existingSub) {
        greeting.appendChild(el('span', { className: 'mochi-hero-sub', textContent: meta.subtitle }))
      } else if (existingSub.textContent !== meta.subtitle) {
        existingSub.textContent = meta.subtitle
      }
    }

    function syncSeasonalComposer() {
      var hosts = doc.querySelectorAll('[data-testid="agent-input-box"], #antigravity\\.agentSidePanelInputBox')
      for (var i = 0; i < hosts.length; i++) {
        var host = hosts[i]
        if (S.seasonal === 'off') {
          host.removeAttribute('data-mochi-seasonal-host')
          host.style.removeProperty('--mochi-seasonal-top')
          host.style.removeProperty('--mochi-seasonal-clip-b')
          continue
        }
        var ov = q('[data-testid="holiday-snow-overlay"], [data-testid*="seasonal-"][data-testid*="overlay"], [data-testid*="festive-"][data-testid*="overlay"]', host)
        var card = q('.surface-composer-card, [data-mochi-composer="1"]', host)
        if (ov && card) {
          host.setAttribute('data-mochi-seasonal-host', '1')
          var hr = host.getBoundingClientRect()
          var cr = card.getBoundingClientRect()
          var topPx = (hr.height > 0 && cr.height > 0) ? Math.max(0, Math.round(cr.top - hr.top)) : 0
          host.style.setProperty('--mochi-seasonal-top', topPx + 'px')
          var cv = q('canvas', ov)
          if (cv && cr.height > 0) {
            var cvr = cv.getBoundingClientRect()
            var clipB = cvr.height > 0 ? Math.max(0, Math.ceil(cvr.bottom - cr.top)) : 0
            host.style.setProperty('--mochi-seasonal-clip-b', clipB + 'px')
          }
        } else {
          host.removeAttribute('data-mochi-seasonal-host')
          host.style.removeProperty('--mochi-seasonal-top')
          host.style.removeProperty('--mochi-seasonal-clip-b')
        }
      }
    }

    function makePulseGlyphSvg(cardId) {
      var svg = svgEl('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' })
      if (cardId === 'speed') {
        svg.appendChild(svgEl('path', { d: 'M1.5 8.5h2.8l1.9-5 2.8 9 2-4h3.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
      } else if (cardId === 'cache') {
        svg.appendChild(svgEl('rect', { x: '2.5', y: '3', width: '11', height: '4', rx: '2' }))
        svg.appendChild(svgEl('rect', { x: '2.5', y: '9', width: '11', height: '4', rx: '2' }))
      } else if (cardId === 'quota') {
        svg.appendChild(svgEl('rect', { x: '2.5', y: '2.5', width: '11', height: '11', rx: '3.5' }))
        svg.appendChild(svgEl('rect', { 'class': 'p-fill', x: '4.5', y: '6.5', width: '7', height: '5', rx: '1.5' }))
      } else {
        svg.appendChild(svgEl('circle', { cx: '8', cy: '8', r: '5' }))
      }
      return svg
    }

    function extractPulseChipMeta(pulseNode, chip) {
      var sr = pulseNode.shadowRoot
      var id = chip.getAttribute('data-card') || ''
      var expanded = chip.getAttribute('aria-expanded') === 'true'
      var val = '—'
      var tone = ''
      if (id === 'speed') {
        var tpsEl = q('#tps', chip)
        var rawTps = tpsEl ? (tpsEl.textContent || '').trim() : ''
        if (/^\d+(?:\.\d+)?$/.test(rawTps)) val = String(Math.round(parseFloat(rawTps)))
        if (chip.getAttribute('data-running') === 'true') tone = 'live'
      } else if (id === 'cache') {
        var numEl = q('#cache-total-num', chip)
        val = numEl ? (numEl.textContent || '').trim() : '—'
      } else if (id === 'quota') {
        var qEl = q('#quota-text', chip)
        var qStrong = qEl ? q('strong', qEl) : null
        var qSource = (qStrong ? qStrong.textContent : (qEl ? qEl.textContent : '')) || ''
        var qMatch = /(\d+)%/.exec(qSource)
        if (!qMatch && qEl) qMatch = /(\d+)%/.exec(qEl.textContent || '')
        if (qMatch) {
          var qPct = parseInt(qMatch[1], 10)
          val = qPct + '%'
          var paceEl = sr ? q('#quota-pace', sr) : null
          var paceKind = paceEl && !paceEl.hidden ? (paceEl.getAttribute('data-pace') || '') : ''
          if (qPct <= 10) tone = 'danger'
          else if (qPct <= 25 || paceKind === 'exhaust' || paceKind === 'tight') tone = 'warn'
        }
      } else if (id === 'context') {
        var ctxEl = q('#context-percent', chip)
        val = ctxEl ? (ctxEl.textContent || '').trim() : '—'
        var cMatch = /(\d+)%/.exec(val)
        var cPct = cMatch ? parseInt(cMatch[1], 10) : null
        var cAlert = chip.getAttribute('data-alert') || ''
        if (cAlert === 'danger' || (cPct !== null && cPct >= 90)) tone = 'danger'
        else if (cAlert === 'warning' || (cPct !== null && cPct >= 75)) tone = 'warn'
      }
      return { id: id, val: val, tone: tone, expanded: expanded, tip: (chip.getAttribute('title') || id + ' ' + val).trim() }
    }

    function teardownPulseBridge() {
      var bars = doc.querySelectorAll('[data-ag-pulse-bar],[data-mochi-pulse-docked]')
      for (var i = 0; i < bars.length; i++) {
        var n = bars[i]
        n.removeAttribute('data-mochi-pulse-docked')
        if (n.style && typeof n.style.removeProperty === 'function') {
          n.style.removeProperty('--mochi-pulse-x')
          n.style.removeProperty('--mochi-pulse-b')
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

    function syncPulseBridge() {
      var sys = q('.mochi-sys')
      var pulseWrapRow = sys ? q('.mochi-pulse-wrap', sys) : null
      var pulseRow = sys ? q('.mochi-pulse', sys) : null
      var allBars = doc.querySelectorAll('[data-ag-pulse-bar="true"]')

      if (!sys || !pulseRow || !allBars.length) {
        if (pulseWrapRow) setHidden(pulseWrapRow, true)
        if (pulseRow) setHidden(pulseRow, true)
        return
      }

      var isDark = isHostDark()
      var sig = VERSION + '|' + S.variant + '|' + S.accent + '|' + S.frost + '|' + (isDark ? 'dark' : 'light')
      var sysRect = sys.getBoundingClientRect ? sys.getBoundingClientRect() : null
      var winH = win.innerHeight || 900
      var anchorX = (sysRect && sysRect.width > 0) ? Math.max(8, Math.round(sysRect.left)) : 10
      var anchorB = (sysRect && sysRect.height > 0 && sysRect.top > 0) ? Math.max(12, Math.round(winH - sysRect.top + 8)) : 74

      var primaryBar = doc.getElementById('ag-pulse-status-bar') || allBars[0]
      var shadowCss = null
      for (var i = 0; i < allBars.length; i++) {
        var barNode = allBars[i]
        if (!barNode.shadowRoot) continue
        barNode.setAttribute('data-mochi-pulse-docked', '1')
        barNode.style.setProperty('--mochi-pulse-x', anchorX + 'px')
        barNode.style.setProperty('--mochi-pulse-b', anchorB + 'px')
        var st = q('#' + PULSE_STYLE_ID, barNode.shadowRoot)
        if (!st) {
          st = el('style', { id: PULSE_STYLE_ID })
          barNode.shadowRoot.appendChild(st)
        }
        if (st.getAttribute('data-mochi-sig') !== sig) {
          if (shadowCss === null) shadowCss = buildPulseShadowCss(S, isDark)
          st.textContent = shadowCss
          st.setAttribute('data-mochi-sig', sig)
        }
      }

      if (!primaryBar || !primaryBar.shadowRoot) {
        setHidden(pulseWrapRow, true)
        setHidden(pulseRow, true)
        return
      }

      var rawChips = primaryBar.shadowRoot.querySelectorAll('[data-card]')
      var metas = []
      for (var ci = 0; ci < rawChips.length; ci++) {
        if (!rawChips[ci].hidden) metas.push(extractPulseChipMeta(primaryBar, rawChips[ci]))
      }
      if (!metas.length) {
        setHidden(pulseWrapRow, true)
        setHidden(pulseRow, true)
        return
      }

      setHidden(pulseWrapRow, false)
      setHidden(pulseRow, false)

      var existingBtns = pulseRow.querySelectorAll('.mochi-pulse-chip')
      if (existingBtns.length !== metas.length) {
        while (pulseRow.firstChild) pulseRow.removeChild(pulseRow.firstChild)
        for (var nb = 0; nb < metas.length; nb++) {
          ;(function (cardId) {
            var btn = el('button', {
              type: 'button',
              className: 'mochi-pulse-chip',
              'data-pulse-id': cardId,
              onpointerdown: function (e) {
                if (e && e.stopPropagation) e.stopPropagation()
                var liveChip = primaryBar && primaryBar.shadowRoot ? primaryBar.shadowRoot.querySelector('[data-card="' + cardId + '"]') : null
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
                  try { doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) } catch (err) { /* noop */ }
                } else {
                  if (hostNode.getAttribute('data-layout') === 'blocked') {
                    hostNode.setAttribute('data-layout', 'ready')
                  }
                  liveChip.click()
                }
                syncPulseBridge()
                schedulePulseSync()
              }
            }, [makePulseGlyphSvg(cardId), el('span', { className: 'pv' })])
            pulseRow.appendChild(btn)
          })(metas[nb].id)
        }
        existingBtns = pulseRow.querySelectorAll('.mochi-pulse-chip')
      }

      for (var ui = 0; ui < metas.length; ui++) {
        var meta = metas[ui]
        var bEl = existingBtns[ui]
        var pvEl = q('.pv', bEl)
        if (pvEl && pvEl.textContent !== meta.val) pvEl.textContent = meta.val
        if (meta.expanded) bEl.setAttribute('data-active', '1')
        else bEl.removeAttribute('data-active')
        if (meta.tone) bEl.setAttribute('data-tone', meta.tone)
        else bEl.removeAttribute('data-tone')
        bEl.setAttribute('title', meta.tip)
        bEl.setAttribute('aria-expanded', String(Boolean(meta.expanded)))
      }
    }

    function classifyArtifactKind(rawStr) {
      var clean = String(rawStr || '').split(/[?#]/)[0].replace(/:\d+(?::\d+)?$/, '').replace(/[#)\]\s]+$/, '').trim()
      var m = /\.([a-z0-9]{1,8})$/i.exec(clean)
      if (!m) return 'code'
      var ext = m[1].toLowerCase()
      if (/^(mp4|mov|webm|mkv|avi|m4v)$/.test(ext)) return 'media'
      if (/^(wav|mp3|flac|m4a|aac|ogg|opus)$/.test(ext)) return 'audio'
      if (/^(png|jpg|jpeg|webp|avif|gif|svg|ico|psd|fig|sketch|pdf|stl|3mf|obj|glb|gltf)$/.test(ext)) return 'image'
      if (/^(md|mdx|txt|srt|vtt|ass|doc|docx|ppt|pptx|epub|tex|rtf)$/.test(ext)) return 'doc'
      return 'code'
    }

    function polishConversationArtifacts() {
      var cvs = doc.querySelectorAll('[data-testid="conversation-view"], [data-mochi-slot="conversation"]')
      var kickerText = (VARIANT_META[S.variant] || VARIANT_META.peach).artKicker
      for (var ci = 0; ci < cvs.length; ci++) {
        var cv = cvs[ci]
        var explicitBoxes = cv.querySelectorAll('[data-testid="bubble-artifact-card"], [data-testid="artifact-card"], .artifact-card')
        var boxList = []
        for (var ei = 0; ei < explicitBoxes.length; ei++) boxList.push(explicitBoxes[ei])

        /* 过滤父子嵌套，杜绝双挂载 */
        var cleanBoxes = []
        for (var cbi = 0; cbi < boxList.length; cbi++) {
          var cand = boxList[cbi]
          var nested = false
          for (var cbj = 0; cbj < boxList.length; cbj++) {
            if (cbi !== cbj && boxList[cbj].contains && boxList[cbj].contains(cand)) { nested = true; break }
          }
          if (!nested) cleanBoxes.push(cand)
        }

        for (var bi = 0; bi < cleanBoxes.length; bi++) {
          var box = cleanBoxes[bi]
          box.setAttribute('data-mochi-artifact-box', '1')

          /* 精确区分标题行与包含标题+摘要的纵向栈（兼容真机 button.bg-card 包裹） */
          var titlePill = q('.inline-pill, [data-testid="entity-pill"], [data-testid="resource-link"]', box)
          var headNode = null
          var stackContainer = box
          var hasChildSummary = false

          if (titlePill) {
            titlePill.setAttribute('data-mochi-artifact-title', '1')
            var pNode = titlePill.parentElement
            if (pNode && pNode !== box) {
              var pHasSummary = false
              if (pNode.children) {
                for (var pi2 = 0; pi2 < pNode.children.length; pi2++) {
                  var sib = pNode.children[pi2]
                  if (sib === titlePill || sib.tagName === 'BUTTON') continue
                  if (sib.classList && (sib.classList.contains('mochi-art-frame') || sib.classList.contains('mochi-art-eyebrow'))) continue
                  if ((sib.textContent || '').trim() || (sib.children && sib.children.length > 0)) { pHasSummary = true; break }
                }
              }
              if (pHasSummary) { headNode = titlePill; stackContainer = pNode }
              else { headNode = pNode; stackContainer = pNode.parentElement || box }
            } else {
              headNode = titlePill
              stackContainer = box
            }
            var ancWrap = stackContainer
            while (ancWrap && ancWrap !== box) {
              ancWrap.removeAttribute('data-mochi-artifact-head')
              if (ancWrap.parentElement === box) ancWrap.setAttribute('data-mochi-artifact-sheet', '1')
              else ancWrap.setAttribute('data-mochi-artifact-inner', '1')
              ancWrap = ancWrap.parentElement
            }
          }

          if (headNode) {
            headNode.removeAttribute('data-mochi-artifact-sheet')
            headNode.removeAttribute('data-mochi-artifact-inner')
            headNode.setAttribute('data-mochi-artifact-head', '1')
          }
          if (stackContainer && stackContainer.children) {
            for (var si = 0; si < stackContainer.children.length; si++) {
              var bodyEl = stackContainer.children[si]
              if (bodyEl === headNode || bodyEl.tagName === 'BUTTON') continue
              if (bodyEl.classList && (bodyEl.classList.contains('mochi-art-frame') || bodyEl.classList.contains('mochi-art-eyebrow'))) continue
              bodyEl.setAttribute('data-mochi-artifact-body', '1')
              if ((bodyEl.textContent || '').trim()) hasChildSummary = true
            }
          }
          if (hasChildSummary) box.setAttribute('data-mochi-has-summary', '1')
          else box.removeAttribute('data-mochi-has-summary')

          if (!q(':scope > .mochi-art-frame', box)) {
            box.appendChild(el('div', { className: 'mochi-art-frame', 'aria-hidden': 'true' }))
          }
          var existingEye = q(':scope > .mochi-art-eyebrow', box)
          if (!existingEye) {
            box.appendChild(el('div', { className: 'mochi-art-eyebrow', 'aria-hidden': 'true' }, [
              el('span', { className: 'mochi-art-eyebrow-l' }, [
                el('span', { className: 'mochi-art-dots' }, [el('i'), el('i'), el('i')]),
                el('span', { className: 'mochi-art-kicker', textContent: kickerText })
              ]),
              el('span', { className: 'mochi-art-open', textContent: '查阅 \u2197' })
            ]))
          } else {
            var kNode = q('.mochi-art-kicker', existingEye)
            if (kNode && kNode.textContent !== kickerText) kNode.textContent = kickerText
          }
        }

        /* 增量标记正文多介质行内胶囊：跳过已处理的 [data-mochi-pill="1"]，流式输出零重复扫描 */
        var pills = cv.querySelectorAll('[data-testid="entity-pill"]:not([data-mochi-pill="1"]), [data-testid="resource-link"]:not([data-mochi-pill="1"]), .inline-pill:not([data-mochi-pill="1"]), a[href^="file:"]:not([data-mochi-pill="1"]), a[href^="vscode-"]:not([data-mochi-pill="1"])')
        for (var ki = 0; ki < pills.length; ki++) {
          var pill = pills[ki]
          if (pill.hasAttribute('data-mochi-artifact-title')) continue
          if (pill.closest && pill.closest('[data-mochi-artifact-box="1"], [data-testid="bubble-artifact-card"], [data-testid="artifact-card"], .artifact-card')) continue
          var href = pill.getAttribute('href') || ''
          var targetStr = pill.getAttribute('data-uri') || href || pill.getAttribute('title') || ''
          var kind = classifyArtifactKind(targetStr)
          if (kind === 'code') {
            var txtKind = classifyArtifactKind(pill.textContent || '')
            if (txtKind !== 'code') kind = txtKind
          }
          pill.setAttribute('data-mochi-pill', '1')
          pill.setAttribute('data-mochi-kind', kind)
          var pWrap = pill.parentElement
          if (pWrap && pWrap.tagName === 'CODE' && pWrap.children && pWrap.children.length === 1) {
            pWrap.setAttribute('data-mochi-pill-wrap', '1')
          }
        }
      }
    }

    function syncSettingsSectionUi(sec) {
      if (!sec) return
      if (S.enabled) sec.removeAttribute('data-skin-off')
      else sec.setAttribute('data-skin-off', '1')
      sec.querySelectorAll('button[data-mochi-key]').forEach(function (btn) {
        btn.setAttribute('aria-checked', String(Boolean(S[btn.getAttribute('data-mochi-key')])))
      })
      sec.querySelectorAll('button[data-mochi-variant-opt]').forEach(function (btn) {
        btn.setAttribute('aria-checked', String(S.variant === btn.getAttribute('data-mochi-variant-opt')))
      })
      sec.querySelectorAll('button[data-mochi-frost-opt]').forEach(function (btn) {
        btn.setAttribute('aria-checked', String(S.frost === btn.getAttribute('data-mochi-frost-opt')))
      })
      sec.querySelectorAll('button[data-mochi-seasonal-opt]').forEach(function (btn) {
        btn.setAttribute('aria-checked', String(S.seasonal === btn.getAttribute('data-mochi-seasonal-opt')))
      })
      var fillEl = q('.mochi-cp-fill', sec)
      if (fillEl) fillEl.style.setProperty('background', S.accent)
      var colorInp = q('.mochi-cp-color', sec)
      if (colorInp && colorInp.value !== S.accent) {
        colorInp.value = S.accent
        colorInp.setAttribute('value', S.accent)
      }
      var hexInp = q('.mochi-cp-hex', sec)
      if (hexInp && doc.activeElement !== hexInp) {
        var up = S.accent.toUpperCase()
        hexInp.value = up
        hexInp.setAttribute('value', up)
      }
      var resetBtn = q('.mochi-cp-reset', sec)
      var defAcc = VARIANT_ACCENTS[S.variant] || DEFAULT_ACCENT
      if (resetBtn) {
        if (S.accent === defAcc) resetBtn.setAttribute('disabled', '')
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
          'data-mochi-key': key,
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
          el('div', null, [el('b', { textContent: title }), desc ? el('small', { textContent: desc }) : null]),
          ctrl
        ])
      }

      var variantCtrl = el('div', { className: 'mochi-seg', role: 'radiogroup', 'aria-label': '配色方案' }, [
        ['peach', '白桃奶冻'],
        ['cloud', '晴空云朵'],
        ['sesame', '黑白芝麻'],
        ['candy', '液态玻璃糖']
      ].map(function (pair) {
        return el('button', {
          type: 'button',
          role: 'radio',
          'data-mochi-variant-opt': pair[0],
          'aria-checked': String(S.variant === pair[0]),
          textContent: pair[1],
          onclick: function () {
            var nextAcc = VARIANT_ACCENTS[pair[0]] || DEFAULT_ACCENT
            updateSettings({ variant: pair[0], accent: nextAcc })
          }
        })
      }))

      var frostCtrl = el('div', { className: 'mochi-seg', role: 'radiogroup', 'aria-label': '毛玻璃层次' }, [
        ['soft', '轻雾'],
        ['medium', '标准'],
        ['deep', '浓磨砂']
      ].map(function (pair) {
        return el('button', {
          type: 'button',
          role: 'radio',
          'data-mochi-frost-opt': pair[0],
          'aria-checked': String(S.frost === pair[0]),
          textContent: pair[1],
          onclick: function () { updateSettings({ frost: pair[0] }) }
        })
      }))

      var seasonalCtrl = el('div', { className: 'mochi-seg', role: 'radiogroup', 'aria-label': '季节特效' }, [
        ['color', '原色'],
        ['mono', '单色'],
        ['off', '屏蔽']
      ].map(function (pair) {
        return el('button', {
          type: 'button',
          role: 'radio',
          'data-mochi-seasonal-opt': pair[0],
          'aria-checked': String(S.seasonal === pair[0]),
          textContent: pair[1],
          onclick: function () { updateSettings({ seasonal: pair[0] }) }
        })
      }))

      var swatchFill = el('i', { className: 'mochi-cp-fill' })
      swatchFill.style.setProperty('background', S.accent)
      var colorInput = el('input', {
        type: 'color',
        className: 'mochi-cp-color',
        value: S.accent,
        'aria-label': '选择自定义强调色',
        oninput: function (e) {
          var norm = normalizeAccentHex(e && e.target ? e.target.value : colorInput.value)
          if (norm) updateSettings({ accent: norm }, true)
        },
        onchange: function (e) {
          var norm = normalizeAccentHex(e && e.target ? e.target.value : colorInput.value)
          if (norm) updateSettings({ accent: norm }, false)
        }
      })
      var hexInput = el('input', {
        type: 'text',
        className: 'mochi-cp-hex',
        maxlength: '7',
        spellcheck: 'false',
        value: S.accent.toUpperCase(),
        'aria-label': '强调色十六进制色值',
        oninput: function (e) {
          var raw = String((e && e.target ? e.target.value : hexInput.value) || '').trim()
          if (/^#?[0-9a-f]{6}$/i.test(raw)) {
            var norm = normalizeAccentHex(raw)
            if (norm) updateSettings({ accent: norm })
          }
        },
        onblur: function () {
          var norm = normalizeAccentHex(hexInput.value)
          if (norm) updateSettings({ accent: norm })
          hexInput.value = S.accent.toUpperCase()
        }
      })
      var resetBtn = el('button', {
        type: 'button',
        className: 'mochi-cp-reset',
        textContent: '重置',
        onclick: function () { updateSettings({ accent: VARIANT_ACCENTS[S.variant] || DEFAULT_ACCENT }) }
      })
      if (S.accent === (VARIANT_ACCENTS[S.variant] || DEFAULT_ACCENT)) resetBtn.setAttribute('disabled', '')

      var sec = el('section', { id: SETTINGS_SEC_ID, 'data-ag-no-i18n': '' }, [
        el('div', { className: 'mochi-sec-head' }, [
          el('span', { className: 'mochi-sec-title', textContent: 'Tiny Mochi' }),
          el('span', { className: 'mochi-sec-ver', textContent: 'v' + VERSION })
        ]),
        makeRow('启用 Tiny Mochi', '开启时自动关闭另一套主题；关掉后恢复 Antigravity 原生界面。', makeSwitch('enabled', '启用 Tiny Mochi')),
        el('div', { className: 'mochi-sec-more' }, [
          el('div', { className: 'k', textContent: '皮肤与毛玻璃' }),
          makeRow('配色方案', '白桃奶冻、晴空云朵、黑白芝麻与液态玻璃糖（高透棱镜折射 + 鼠标跟随流光）四组一键切换。', variantCtrl),
          makeRow('毛玻璃厚度', '调节侧栏、输入框、交付卡与悬浮菜单的磨砂折射层次。', frostCtrl),
          makeRow('强调色', '点击色块呼出取色器，或输入任意 #RRGGBB 色值。', el('div', { className: 'mochi-cp' }, [
            el('label', { className: 'mochi-cp-swatch', title: '点击选色' }, [swatchFill, colorInput]),
            hexInput,
            resetBtn
          ])),
          makeRow('季节特效', '适配官方节日输入框积雪高度，并自动隐藏挡手浮钮。', seasonalCtrl),
          el('div', { className: 'k', textContent: '陪伴与 Q 弹手感' }),
          makeRow('主页小麻糬伴侣', '在空会话主页显示随配色切换的可捏小麻糬（白桃团子 / 晴空云朵 / 黑白芝麻 / 水晶玻璃糖）。', makeSwitch('companion', '主页小麻糬伴侣')),
          makeRow('减弱弹簧动效', '关闭悬停弹跳、按压物理回弹与鼠标流光追随；系统减动画时自动生效。', makeSwitch('reduceMotion', '减弱弹簧动效')),
          el('div', { className: 'note', textContent: '四组配色均内置三团柔焦壁纸背光与浅/深色毛玻璃层级，自动跟随 Antigravity「外观」切换。' })
        ])
      ])
      if (!S.enabled) sec.setAttribute('data-skin-off', '1')
      panel.appendChild(sec)
    }

    function applyAttrs() {
      var h = doc.documentElement
      var b = doc.body
      h.setAttribute('data-mochi-root', '')
      h.setAttribute('data-mochi-platform', detectPlatform())
      b.setAttribute('data-mochi', '')
      b.setAttribute('data-mochi-variant', S.variant || DEFAULT_VARIANT)
      b.setAttribute('data-mochi-frost', S.frost || DEFAULT_FROST)
      b.setAttribute('data-mochi-seasonal', S.seasonal || DEFAULT_SEASONAL)
      if (S.reduceMotion) b.setAttribute('data-mochi-motion', 'low')
      else b.removeAttribute('data-mochi-motion')
      syncThemeAttr()
    }

    function pad(n) { return (n < 10 ? '0' : '') + n }

    function tick() {
      if (doc.hidden) return
      var d = new Date()
      var clk = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
      var sys = q('.mochi-sys')
      if (sys) {
        var clkEl = q('.clk', sys)
        setTextFast(clkEl, clk)
        var isRunning = Boolean(doc.body.getAttribute('data-mochi-running') === 'true' || q('[data-testid="input-cancel-button"]'))
        sys.classList.toggle('busy', isRunning)
        var stTxt = q('.st-txt', sys)
        setTextFast(stTxt, isRunning ? 'BUSY' : 'READY')

        var radar = collectSidebarRadar()
        var bgBtn = q('.mochi-bgrun', sys)
        if (bgBtn) {
          if (radar.bgRunningRows.length) {
            setTextFast(bgBtn, radar.bgRunningRows.length + ' run')
            setHidden(bgBtn, false)
          } else {
            setHidden(bgBtn, true)
          }
        }
        var unBtn = q('.mochi-unread', sys)
        if (unBtn) {
          if (radar.unreadRows.length) {
            setTextFast(unBtn, radar.unreadRows.length + ' new')
            setHidden(unBtn, false)
          } else {
            setHidden(unBtn, true)
          }
        }
      }
    }

    function hasAnyDialogCandidate() {
      return Boolean(q('[role="dialog"], .agy-dialog, .settings-modal-container, [data-mochi-settings-body], [data-hos-settings-body]'))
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
      if (pendingClickRescue && e && e.target) {
        if (e.target === pendingClickRescue.el || (pendingClickRescue.el.contains && pendingClickRescue.el.contains(e.target))) {
          pendingClickRescue.fired = true
        }
      }
      if (started && S.enabled && e && e.target && typeof e.target.closest === 'function') {
        var artBox = e.target.closest('[data-mochi-artifact-box="1"]')
        if (
          artBox &&
          !e.target.closest('button') &&
          !e.target.closest('a') &&
          !e.target.closest('.inline-pill') &&
          !e.target.closest('[data-testid="entity-pill"]') &&
          !e.target.closest('[data-testid="resource-link"]')
        ) {
          var trig = q('[data-mochi-artifact-title="1"], .inline-pill, [data-testid="entity-pill"], [data-testid="resource-link"], button', artBox)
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

    function onWinResize() {
      cachedGlareRect = null
      syncSeasonalComposer()
      syncPulseBridge()
    }

    function removeSkinNodesAndAttrs() {
      clearAllSprings()
      clearAllGlare()
      if (chrome) { chrome.remove(); chrome = null }
      teardownPulseBridge()
      doc.querySelectorAll('.mochi-brand-flow,.mochi-sys,.mochi-companion,.mochi-hero-sub,.mochi-art-frame,.mochi-art-eyebrow').forEach(function (n) { n.remove() })
      var customAttrs = [
        'data-mochi-sb-stack',
        'data-mochi-sb-wrap',
        'data-mochi-seam-pane',
        'data-mochi-seam-dup',
        'data-mochi-seasonal-host',
        'data-mochi-pill',
        'data-mochi-kind',
        'data-mochi-pill-wrap',
        'data-mochi-artifact-box',
        'data-mochi-artifact-sheet',
        'data-mochi-artifact-inner',
        'data-mochi-artifact-head',
        'data-mochi-artifact-title',
        'data-mochi-artifact-body',
        'data-mochi-has-summary',
        'data-mochi-dlg-sidebar',
        'data-mochi-nav-active',
        'data-mochi-search-box',
        'data-mochi-search-flush',
        'data-mochi-search-mid',
        'data-mochi-search-inner',
        'data-mochi-choice-card',
        'data-mochi-card-active'
      ]
      doc.querySelectorAll('[' + customAttrs.join('],[') + ']').forEach(function (n) {
        if (n.style && typeof n.style.removeProperty === 'function') {
          n.style.removeProperty('--mochi-seasonal-top')
          n.style.removeProperty('--mochi-seasonal-clip-b')
        }
        for (var i = 0; i < customAttrs.length; i++) n.removeAttribute(customAttrs[i])
      })
      ;['data-mochi-root', 'data-mochi-theme', 'data-mochi-platform'].forEach(function (a) { doc.documentElement.removeAttribute(a) })
      ;['data-mochi', 'data-mochi-theme', 'data-mochi-variant', 'data-mochi-frost', 'data-mochi-seasonal', 'data-mochi-motion', 'data-mochi-home'].forEach(function (a) { doc.body.removeAttribute(a) })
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
      syncGlareBinding()
      ensureAll()
      win.addEventListener('resize', onWinResize)
      win.addEventListener('pointerup', onSpringPointerUp)
      win.addEventListener('pointercancel', onSpringPointerUp)
      doc.addEventListener('click', onDocClick, true)
      doc.addEventListener('pointerover', onSpringPointerOver, true)
      doc.addEventListener('pointerout', onSpringPointerOut, true)
      doc.addEventListener('pointerdown', onSpringPointerDown, true)
      doc.addEventListener('pointerdown', schedulePulseSync, true)
      doc.addEventListener('keydown', onDocKeyDown, true)
      if (!timer) timer = win.setInterval(tick, 1000)
      tick()
    }

    function pauseSkinKeepSettings() {
      if (!started) return
      started = false
      syncGlareBinding()
      if (timer) { win.clearInterval(timer); timer = 0 }
      if (throttleTimer && win.clearTimeout) { win.clearTimeout(throttleTimer); throttleTimer = 0 }
      if (openSettingsTimer && win.clearTimeout) { win.clearTimeout(openSettingsTimer); openSettingsTimer = 0 }
      if (pulseSyncTimer && win.clearTimeout) { win.clearTimeout(pulseSyncTimer); pulseSyncTimer = 0 }
      if (flashTimer && win.clearTimeout) { win.clearTimeout(flashTimer); flashTimer = 0 }
      if (quipTimer && win.clearTimeout) { win.clearTimeout(quipTimer); quipTimer = 0 }
      if (rescueTimer && win.clearTimeout) { win.clearTimeout(rescueTimer); rescueTimer = 0 }
      pendingClickRescue = null
      win.removeEventListener('resize', onWinResize)
      win.removeEventListener('pointerup', onSpringPointerUp)
      win.removeEventListener('pointercancel', onSpringPointerUp)
      if (doc.removeEventListener) {
        doc.removeEventListener('click', onDocClick, true)
        doc.removeEventListener('pointerover', onSpringPointerOver, true)
        doc.removeEventListener('pointerout', onSpringPointerOut, true)
        doc.removeEventListener('pointerdown', onSpringPointerDown, true)
        doc.removeEventListener('pointerdown', schedulePulseSync, true)
        doc.removeEventListener('keydown', onDocKeyDown, true)
      }
      removeSkinNodesAndAttrs()
    }

    function isOwnSkinNode(node) {
      if (!node || node.nodeType !== 1) return false
      var id = node.id || ''
      if (id === 'mochi-chrome' || id === SETTINGS_SEC_ID) return true
      var cls = String(node.className || '')
      if (cls.indexOf('mochi-') !== -1) return true
      if (node.closest && node.closest('#mochi-chrome,.mochi-sys,.mochi-brand-flow,.mochi-companion,#' + SETTINGS_SEC_ID)) return true
      return false
    }

    function isPureSelfMutation(records) {
      if (!records || !records.length) return false
      for (var i = 0; i < records.length; i++) {
        var rec = records[i]
        if (!isOwnSkinNode(rec.target)) return false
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
        themeMO.observe(doc.body, { attributes: true, attributeFilter: ['class', 'data-agy-theme', 'data-mochi-demo-theme'] })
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
        a.variant === b.variant &&
        a.accent === b.accent &&
        a.frost === b.frost &&
        a.seasonal === b.seasonal &&
        a.companion === b.companion &&
        a.reduceMotion === b.reduceMotion
      )
    }

    function updateSettings(patch, skipBridge) {
      var merged = {}
      for (var k in S) merged[k] = S[k]
      for (var pk in patch) merged[pk] = patch[pk]
      var nextS = sanitizeSettings(merged, S)
      if (isSameSettings(S, nextS)) return
      S = nextS
      writeLocalSettings(S)
      if (!skipBridge) {
        try {
          var send = win[bindingName]
          if (typeof send === 'function') send(JSON.stringify(S))
        } catch (e) { /* noop */ }
      }
      if (!S.enabled) {
        if (readActiveSkinOwner() === NS) writeActiveSkinOwner('none')
        pauseSkinKeepSettings()
      } else {
        writeActiveSkinOwner(NS)
        pausePeerSkin()
        if (!started) startSkin()
        else {
          injectCss(true)
          applyAttrs()
          syncGlareBinding()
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
      syncGlareBinding()
      if (timer) { win.clearInterval(timer); timer = 0 }
      if (throttleTimer && win.clearTimeout) { win.clearTimeout(throttleTimer); throttleTimer = 0 }
      if (openSettingsTimer && win.clearTimeout) { win.clearTimeout(openSettingsTimer); openSettingsTimer = 0 }
      if (pulseSyncTimer && win.clearTimeout) { win.clearTimeout(pulseSyncTimer); pulseSyncTimer = 0 }
      if (flashTimer && win.clearTimeout) { win.clearTimeout(flashTimer); flashTimer = 0 }
      if (quipTimer && win.clearTimeout) { win.clearTimeout(quipTimer); quipTimer = 0 }
      if (rescueTimer && win.clearTimeout) { win.clearTimeout(rescueTimer); rescueTimer = 0 }
      pendingClickRescue = null
      if (raf) { win.cancelAnimationFrame(raf); raf = 0 }
      clearAllSprings()
      clearAllGlare()
      if (bodyMO) { bodyMO.disconnect(); bodyMO = null }
      if (themeMO) { themeMO.disconnect(); themeMO = null }
      if (bootMO) { bootMO.disconnect(); bootMO = null }
      if (mediaQuery && typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', syncThemeAttr)
      }
      mediaQuery = null
      win.removeEventListener('resize', onWinResize)
      win.removeEventListener('pointerup', onSpringPointerUp)
      win.removeEventListener('pointercancel', onSpringPointerUp)
      if (doc.removeEventListener) {
        doc.removeEventListener('click', onDocClick, true)
        doc.removeEventListener('pointerover', onSpringPointerOver, true)
        doc.removeEventListener('pointerout', onSpringPointerOut, true)
        doc.removeEventListener('pointermove', onGlarePointerMove, true)
        doc.removeEventListener('pointerdown', onSpringPointerDown, true)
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
    DEFAULT_VARIANT: DEFAULT_VARIANT,
    DEFAULT_ACCENT: DEFAULT_ACCENT,
    DEFAULTS: DEFAULTS,
    normalizeAccentHex: normalizeAccentHex,
    deriveAccentPalette: deriveAccentPalette,
    sanitizeSettings: sanitizeSettings,
    buildCssText: buildCssText,
    buildPulseShadowCss: buildPulseShadowCss,
    createTinyMochi: createTinyMochi
  }
})
