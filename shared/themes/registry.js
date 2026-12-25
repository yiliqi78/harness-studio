/* Harness Studio · 统一 Theme Pack 注册表与规范化核心（Node / Browser / Shadow DOM 通用） */
(function (root, factory) {
  'use strict';
  const mod = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  }
  if (root) {
    root.HarnessThemes = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const SCHEMA_VERSION = 1;

  const DEFAULT_LAYOUT = {
    dockGap: 10,
    dockTop: 18,
    dockBottom: 18,
    viewportPad: 12,
    widgetGap: 14,
  };

  const DEFAULT_OPTIONS = {
    frost: 'medium',
    companion: true,
    chassis: true,
    seasonal: 'color',
    reduceMotion: false,
    showSidebarPill: true,
  };

  const PACKS = {
    suite: {
      id: 'suite',
      name: '套件',
      phase: 1,
      description: 'Harness UI 原生套件风格（素白磨砂 / 春带彩 / 暗夜 / 自动）',
      supportsAppearance: ['auto'],
      supportsAccent: false,
      variants: [
        { id: 'her', name: '素白', swatch: '#fafafb', appearance: 'light' },
        { id: 'spring', name: '春带彩', swatch: 'linear-gradient(135deg,#c9b7ff,#ffdca0,#9adbb8)', appearance: 'light' },
        { id: 'night', name: '暗夜', swatch: '#1c1f24', appearance: 'dark' },
        { id: 'auto', name: '自动', swatch: 'linear-gradient(135deg,#fafafb 50%,#1c1f24 50%)', appearance: 'auto' },
      ],
      defaultVariant: 'spring',
      defaultAppearance: 'auto',
      defaultAccent: '',
      layoutOverrides: {
        dockGap: 10,
        dockTop: 18,
        dockBottom: 18,
        viewportPad: 12,
      },
      hostDecorator: 'suite-host',
      structuralRenderer: null,
    },
    archive: {
      id: 'archive',
      name: '档案',
      phase: 1,
      description: '纯粹黑白工业档案风（原 Harness OS）：0 圆角、1px 锐线、双切角与信号点缀',
      supportsAppearance: ['light', 'dark', 'auto'],
      supportsAccent: true,
      variants: [
        { id: 'default', name: '标准档案', defaultAccent: '#ff6b00', swatch: '#ff6b00' },
      ],
      defaultVariant: 'default',
      defaultAppearance: 'auto',
      defaultAccent: '#ff6b00',
      layoutOverrides: {
        dockGap: 8,
        dockTop: 18,
        dockBottom: 18,
        viewportPad: 12,
      },
      hostDecorator: 'archive-host',
      structuralRenderer: null,
    },
    mochi: {
      id: 'mochi',
      name: '麻薯',
      phase: 1,
      description: 'macOS 通透毛玻璃与 Q 弹阻尼弹簧手感（原 Tiny Mochi 四配色）',
      supportsAppearance: ['light', 'dark', 'auto'],
      supportsAccent: true,
      variants: [
        { id: 'cloud', name: '晴空云朵', defaultAccent: '#318eff', swatch: '#318eff' },
        { id: 'peach', name: '白桃奶冻', defaultAccent: '#ff7e6b', swatch: '#ff7e6b' },
        { id: 'sesame', name: '黑白芝麻', defaultAccent: '#222226', swatch: '#222226' },
        { id: 'candy', name: '液态糖果', defaultAccent: '#7364ff', swatch: 'linear-gradient(135deg,#7364ff,#54d2ff)' },
      ],
      defaultVariant: 'peach',
      defaultAppearance: 'auto',
      defaultAccent: '#ff7e6b',
      layoutOverrides: {
        dockGap: 12,
        dockTop: 18,
        dockBottom: 18,
        viewportPad: 12,
      },
      hostDecorator: 'mochi-host',
      structuralRenderer: null,
    },
    // 二期预留特型全局主题（命名与 mochi:candy 隔离）
    'candy-block': {
      id: 'candy-block',
      name: '糖果（糖块）',
      phase: 2,
      description: '二期高审美特型全局主题：大色块硬边漫画风',
      supportsAppearance: ['light'],
      supportsAccent: false,
      variants: [{ id: 'default', name: '默认', swatch: 'conic-gradient(#ffd84d 0 25%,#7cc4ff 0 50%,#ff9ec2 0 75%,#8fe0b0 0)' }],
      defaultVariant: 'default',
      defaultAppearance: 'light',
      defaultAccent: '',
      layoutOverrides: { dockGap: 12, dockTop: 16, dockBottom: 16, viewportPad: 12 },
      hostDecorator: null,
      structuralRenderer: 'candy-block',
    },
    receipt: {
      id: 'receipt',
      name: '小票',
      phase: 2,
      description: '二期高审美特型全局主题：热敏小票与键盘流排版',
      supportsAppearance: ['light'],
      supportsAccent: false,
      variants: [{ id: 'default', name: '默认', swatch: 'repeating-linear-gradient(90deg,#1c1c1c 0 2px,#f4f1ea 2px 4px)' }],
      defaultVariant: 'default',
      defaultAppearance: 'light',
      defaultAccent: '',
      layoutOverrides: { dockGap: 10, dockTop: 16, dockBottom: 16, viewportPad: 12 },
      hostDecorator: null,
      structuralRenderer: 'receipt',
    },
  };

  const VALID_APPEARANCE = { light: 1, dark: 1, auto: 1 };
  const VALID_FROST = { soft: 1, medium: 1, deep: 1 };
  const VALID_SEASONAL = { color: 1, mono: 1, off: 1 };
  const LEGACY_ARCHIVE_ACCENTS = {
    orange: '#ff6b00',
    red: '#e52521',
    blue: '#1d63b8',
    mono: '#09090b',
  };

  // 二期特型结构主题运行时注册表
  const specialRenderers = Object.create(null);

  function registerSpecialRenderer(themeId, renderer) {
    if (!themeId || !renderer || typeof renderer.mount !== 'function') return false;
    specialRenderers[String(themeId)] = renderer;
    return true;
  }

  function getSpecialRenderer(themeId) {
    return specialRenderers[String(themeId)] || null;
  }

  function listPacks({ includePhase2 = false } = {}) {
    return Object.values(PACKS).filter((p) => includePhase2 || p.phase === 1);
  }

  function getPack(familyId) {
    return PACKS[String(familyId || '').trim().toLowerCase()] || PACKS.suite;
  }

  function normalizeAccentHex(val) {
    if (typeof val !== 'string') return '';
    const s = val.trim().toLowerCase();
    if (!s) return '';
    if (LEGACY_ARCHIVE_ACCENTS[s]) return LEGACY_ARCHIVE_ACCENTS[s];
    const m6 = /^#?([0-9a-f]{6})$/.exec(s);
    if (m6) return '#' + m6[1];
    const m3 = /^#?([0-9a-f]{3})$/.exec(s);
    if (m3) {
      const c = m3[1];
      return '#' + c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    }
    return '';
  }

  function hexToRgb(hex) {
    const clean = normalizeAccentHex(hex) || '#ff6b00';
    const h = clean.slice(1);
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  }

  function rgbToHex(r, g, b) {
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    const h2 = (v) => {
      const s = clamp(v).toString(16);
      return s.length < 2 ? '0' + s : s;
    };
    return '#' + h2(r) + h2(g) + h2(b);
  }

  function mixRgb(a, b, t) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ];
  }

  function relLuminance(rgb) {
    const lin = (u) => {
      const x = u / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  }

  function deriveArchiveAccent(hex) {
    const clean = normalizeAccentHex(hex) || '#ff6b00';
    const rgb = hexToRgb(clean);
    const lum = relLuminance(rgb);

    const lightRgb = lum > 0.88 ? mixRgb(rgb, [9, 9, 11], 0.28) : rgb;
    const lightLum = relLuminance(lightRgb);
    const lightAccent = rgbToHex(lightRgb[0], lightRgb[1], lightRgb[2]);
    const lightSendInk = lightLum > 0.40 ? '#09090b' : '#ffffff';
    const lightInkRgb = lightLum > 0.30 ? mixRgb(lightRgb, [9, 9, 11], 0.34) : lightRgb;
    const lightAccentInk = rgbToHex(lightInkRgb[0], lightInkRgb[1], lightInkRgb[2]);

    const darkRgb = lum < 0.035 ? [250, 250, 250] : rgb;
    const darkLum = relLuminance(darkRgb);
    const darkAccent = rgbToHex(darkRgb[0], darkRgb[1], darkRgb[2]);
    const darkSendInk = darkLum > 0.40 ? '#09090b' : '#ffffff';
    const darkInkRgb = darkLum < 0.18 ? mixRgb(darkRgb, [250, 250, 250], 0.42) : darkRgb;
    const darkAccentInk = rgbToHex(darkInkRgb[0], darkInkRgb[1], darkInkRgb[2]);

    return {
      hex: clean,
      rgb: lightRgb.map((v) => Math.round(v)).join(','),
      darkRgb: darkRgb.map((v) => Math.round(v)).join(','),
      lightAccent,
      lightAccent2: lightAccent,
      lightAccentInk,
      lightSendInk,
      darkAccent,
      darkAccent2: darkAccent,
      darkAccentInk,
      darkSendInk,
    };
  }

  function deriveMochiAccent(hex) {
    const clean = normalizeAccentHex(hex) || '#ff7e6b';
    const rgb = hexToRgb(clean);
    const lum = relLuminance(rgb);
    const chroma = Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2]);

    if (chroma <= 16) {
      const lightGrayRgb = lum > 0.72 ? [56, 56, 62] : rgb;
      const lightGrayLum = relLuminance(lightGrayRgb);
      const lightGrayAccent = rgbToHex(lightGrayRgb[0], lightGrayRgb[1], lightGrayRgb[2]);
      const lightGrayAccent2Rgb = mixRgb(lightGrayRgb, [132, 132, 140], 0.28);
      const lightGrayAccent2 = rgbToHex(lightGrayAccent2Rgb[0], lightGrayAccent2Rgb[1], lightGrayAccent2Rgb[2]);
      const lightGraySendInk = lightGrayLum > 0.50 ? '#171719' : '#ffffff';
      const lightGrayInkRgb = lightGrayLum > 0.24 ? mixRgb(lightGrayRgb, [24, 24, 28], 0.50) : lightGrayRgb;
      const lightGrayInk = rgbToHex(lightGrayInkRgb[0], lightGrayInkRgb[1], lightGrayInkRgb[2]);

      const darkGrayRgb = lum < 0.16 ? [234, 234, 238] : (lum < 0.52 ? mixRgb(rgb, [242, 242, 246], 0.62) : rgb);
      const darkGrayLum = relLuminance(darkGrayRgb);
      const darkGrayAccent = rgbToHex(darkGrayRgb[0], darkGrayRgb[1], darkGrayRgb[2]);
      const darkGrayAccent2Rgb = mixRgb(darkGrayRgb, [186, 186, 194], 0.30);
      const darkGrayAccent2 = rgbToHex(darkGrayAccent2Rgb[0], darkGrayAccent2Rgb[1], darkGrayAccent2Rgb[2]);
      const darkGraySendInk = darkGrayLum > 0.45 ? '#141416' : '#ffffff';
      const darkGrayInkRgb = mixRgb(darkGrayRgb, [250, 250, 252], 0.35);
      const darkGrayInk = rgbToHex(darkGrayInkRgb[0], darkGrayInkRgb[1], darkGrayInkRgb[2]);

      return {
        hex: clean,
        rgb: lightGrayRgb.map((v) => Math.round(v)).join(','),
        darkRgb: darkGrayRgb.map((v) => Math.round(v)).join(','),
        lightAccent: lightGrayAccent,
        lightAccent2: lightGrayAccent2,
        lightAccentInk: lightGrayInk,
        lightSendInk: lightGraySendInk,
        darkAccent: darkGrayAccent,
        darkAccent2: darkGrayAccent2,
        darkAccentInk: darkGrayInk,
        darkSendInk: darkGraySendInk,
      };
    }

    const isCool = rgb[2] > rgb[0] + 24;
    const isVioletPrism = isCool && rgb[0] >= 80 && rgb[2] >= 180;
    const tintLightTarget = isVioletPrism ? [84, 210, 255] : (isCool ? [118, 214, 255] : [255, 226, 208]);
    const tintLightMix = isVioletPrism ? 0.56 : (isCool ? 0.42 : 0.34);
    const inkDarkAnchor = isCool ? [24, 28, 56] : [60, 42, 38];
    const darkLiftTarget = isCool ? [226, 238, 255] : [255, 232, 224];
    const darkAccent2Target = isVioletPrism ? [108, 224, 255] : (isCool ? [136, 224, 255] : [255, 244, 235]);

    const lightRgb = lum > 0.86 ? mixRgb(rgb, inkDarkAnchor, 0.28) : rgb;
    const lightLum = relLuminance(lightRgb);
    const lightAccent = rgbToHex(lightRgb[0], lightRgb[1], lightRgb[2]);
    const lightAccent2Rgb = mixRgb(lightRgb, tintLightTarget, tintLightMix);
    const lightAccent2 = rgbToHex(lightAccent2Rgb[0], lightAccent2Rgb[1], lightAccent2Rgb[2]);
    const lightSendInk = lightLum > 0.52 ? (isCool ? '#16142b' : '#3c2a26') : '#ffffff';
    const lightInkRgb = lightLum > 0.30 ? mixRgb(lightRgb, inkDarkAnchor, 0.34) : lightRgb;
    const lightAccentInk = rgbToHex(lightInkRgb[0], lightInkRgb[1], lightInkRgb[2]);

    const darkRgb = lum < 0.06 ? (isCool ? [168, 198, 255] : [255, 196, 184]) : mixRgb(rgb, darkLiftTarget, 0.22);
    const darkLum = relLuminance(darkRgb);
    const darkAccent = rgbToHex(darkRgb[0], darkRgb[1], darkRgb[2]);
    const darkAccent2Rgb = mixRgb(darkRgb, darkAccent2Target, isVioletPrism ? 0.52 : 0.30);
    const darkAccent2 = rgbToHex(darkAccent2Rgb[0], darkAccent2Rgb[1], darkAccent2Rgb[2]);
    const darkSendInk = darkLum > 0.48 ? (isCool ? '#141229' : '#2b1916') : '#ffffff';
    const darkInkRgb = darkLum < 0.25 ? mixRgb(darkRgb, darkLiftTarget, 0.44) : mixRgb(darkRgb, darkLiftTarget, 0.26);
    const darkAccentInk = rgbToHex(darkInkRgb[0], darkInkRgb[1], darkInkRgb[2]);

    return {
      hex: clean,
      rgb: rgb.join(','),
      darkRgb: darkRgb.map((v) => Math.round(v)).join(','),
      lightAccent,
      lightAccent2,
      lightAccentInk,
      lightSendInk,
      darkAccent,
      darkAccent2,
      darkAccentInk,
      darkSendInk,
    };
  }

  function deriveAccentPalette(family, hex) {
    if (family === 'archive') return deriveArchiveAccent(hex);
    if (family === 'mochi') return deriveMochiAccent(hex);
    return null;
  }

  function getDefaultAccent(family, variant) {
    const pack = getPack(family);
    const v = (pack.variants || []).find((it) => it.id === variant);
    return (v && v.defaultAccent) || pack.defaultAccent || '';
  }

  function normalizeOptions(raw, fallback) {
    const base = Object.assign({}, DEFAULT_OPTIONS, fallback || {});
    const src = raw && typeof raw === 'object' ? raw : {};
    const frostRaw = String(src.frost || base.frost || 'medium').trim().toLowerCase();
    const seasonalRaw = src.seasonal === false ? 'off' : src.seasonal === true ? 'color' : String(src.seasonal || base.seasonal || 'color').trim().toLowerCase();
    return {
      frost: VALID_FROST[frostRaw] ? frostRaw : base.frost,
      companion: typeof src.companion === 'boolean' ? src.companion : Boolean(base.companion),
      chassis: typeof src.chassis === 'boolean' ? src.chassis : Boolean(base.chassis),
      seasonal: VALID_SEASONAL[seasonalRaw] ? seasonalRaw : base.seasonal,
      reduceMotion: typeof src.reduceMotion === 'boolean' ? src.reduceMotion : Boolean(base.reduceMotion),
      showSidebarPill: typeof src.showSidebarPill === 'boolean' ? src.showSidebarPill : Boolean(base.showSidebarPill),
    };
  }

  function normalizeHiddenNavItems(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const clean = item.trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
    return out;
  }

  function normalizeSelection(raw, fallback) {
    const fb = fallback && typeof fallback === 'object' ? fallback : {
      enabled: false,
      family: 'suite',
      variant: 'spring',
      appearance: 'auto',
      accent: '',
      options: DEFAULT_OPTIONS,
    };
    const src = raw && typeof raw === 'object' ? raw : {};

    // 兼容旧版单字符串 palette（her / spring / night / auto / sky / moss）
    let family = String(src.family || '').trim().toLowerCase();
    let variant = String(src.variant || '').trim().toLowerCase();
    let appearance = String(src.appearance || '').trim().toLowerCase();

    if (!family && typeof src.palette === 'string') {
      const p = src.palette.trim().toLowerCase();
      if (p === 'her' || p === 'spring' || p === 'night' || p === 'auto') {
        family = 'suite';
        variant = p;
      } else if (p === 'sky' || p === 'moss' || p === 'light') {
        family = 'suite';
        variant = 'her';
      } else if (p === 'dark') {
        family = 'suite';
        variant = 'night';
      }
    }
    if (family === 'harness' || family === 'hos' || family === 'agy-harness-os') family = 'archive';
    if (family === 'tiny-mochi') family = 'mochi';

    if (!PACKS[family]) family = PACKS[fb.family] ? fb.family : 'suite';
    const pack = PACKS[family];

    if (family === 'suite') {
      if (variant === 'sky' || variant === 'moss' || variant === 'light') variant = 'her';
      if (variant === 'dark') variant = 'night';
    }
    const validVariants = pack.variants.map((v) => v.id);
    if (!validVariants.includes(variant)) {
      variant = validVariants.includes(fb.variant) && fb.family === family ? fb.variant : pack.defaultVariant;
    }

    if (family === 'suite') {
      appearance = variant === 'night' ? 'dark' : variant === 'auto' ? 'auto' : 'light';
    } else if (!VALID_APPEARANCE[appearance]) {
      appearance = VALID_APPEARANCE[fb.appearance] ? fb.appearance : pack.defaultAppearance;
    }

    let accent = '';
    if (pack.supportsAccent) {
      accent = normalizeAccentHex(src.accent)
        || (fb.family === family && fb.variant === variant ? normalizeAccentHex(fb.accent) : '')
        || getDefaultAccent(family, variant);
    }

    const out = {
      family,
      variant,
      appearance,
      accent,
      options: normalizeOptions(src.options, fb.options),
    };
    if (typeof src.enabled === 'boolean') out.enabled = src.enabled;
    else if (typeof fb.enabled === 'boolean') out.enabled = fb.enabled;
    return out;
  }

  function createDefaultState() {
    return {
      schemaVersion: SCHEMA_VERSION,
      revision: 1,
      updatedAt: new Date().toISOString(),
      updatedBy: 'default',
      global: {
        enabled: false,
        family: 'suite',
        variant: 'spring',
        appearance: 'auto',
        accent: '',
        options: Object.assign({}, DEFAULT_OPTIONS),
      },
      overrides: {},
      hiddenNavItems: [],
    };
  }

  function normalizeState(raw) {
    const def = createDefaultState();
    if (!raw || typeof raw !== 'object') return def;
    const globalSel = normalizeSelection(raw.global || raw, def.global);
    if (typeof globalSel.enabled !== 'boolean') globalSel.enabled = false;
    const overrides = {};
    if (raw.overrides && typeof raw.overrides === 'object') {
      for (const [modId, sel] of Object.entries(raw.overrides)) {
        if (!modId || !sel || typeof sel !== 'object') continue;
        const clean = normalizeSelection(sel, {
          family: 'suite',
          variant: 'her',
          appearance: 'auto',
          accent: '',
          options: globalSel.options,
        });
        delete clean.enabled;
        overrides[String(modId)] = clean;
      }
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      revision: Number.isFinite(Number(raw.revision)) ? Math.max(1, Math.floor(Number(raw.revision))) : 1,
      updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : def.updatedAt,
      updatedBy: typeof raw.updatedBy === 'string' && raw.updatedBy ? raw.updatedBy : 'unknown',
      global: globalSel,
      overrides,
      hiddenNavItems: normalizeHiddenNavItems(raw.hiddenNavItems),
    };
  }

  function resolveMode(selection, hostDark) {
    const sel = selection || {};
    if (sel.family === 'suite') {
      if (sel.variant === 'night') return 'dark';
      if (sel.variant === 'auto') return hostDark ? 'dark' : 'light';
      return 'light';
    }
    if (sel.appearance === 'dark') return 'dark';
    if (sel.appearance === 'light') return 'light';
    return hostDark ? 'dark' : 'light';
  }

  function resolveLegacyPalette(selection, hostDark) {
    const mode = resolveMode(selection, hostDark);
    if (selection && selection.family === 'suite') {
      if (selection.variant === 'spring') return 'spring';
      if (selection.variant === 'night') return 'night';
      if (selection.variant === 'auto') return hostDark ? 'night' : 'her';
      return 'her';
    }
    return mode === 'dark' ? 'night' : 'her';
  }

  /**
   * 计算某个模块（或宿主）当前最终生效的主题。
   * - moduleId === 'host'：返回 global；若 global.enabled === false，active = false。
   * - 业务模块：若有 overrides[moduleId] 则用覆盖项；否则跟随 global（当 global.enabled === false 时降级为 suite:auto 随宿主明暗）。
   */
  function resolveEffective(state, moduleId, hostDark) {
    const st = normalizeState(state);
    const id = String(moduleId || 'host');
    if (id === 'host') {
      const sel = st.global;
      const mode = resolveMode(sel, hostDark);
      const legacyPalette = resolveLegacyPalette(sel, hostDark);
      const pack = getPack(sel.family);
      return {
        source: 'global',
        active: Boolean(sel.enabled),
        selection: sel,
        family: sel.family,
        variant: sel.variant,
        appearance: sel.appearance,
        mode,
        legacyPalette,
        accent: sel.accent,
        options: sel.options,
        layout: Object.assign({}, DEFAULT_LAYOUT, pack.layoutOverrides || {}),
        pack,
      };
    }

    const override = st.overrides && st.overrides[id];
    if (override) {
      const mode = resolveMode(override, hostDark);
      const legacyPalette = resolveLegacyPalette(override, hostDark);
      const pack = getPack(override.family);
      return {
        source: 'override',
        active: true,
        selection: override,
        family: override.family,
        variant: override.variant,
        appearance: override.appearance,
        mode,
        legacyPalette,
        accent: override.accent,
        options: override.options,
        layout: Object.assign({}, DEFAULT_LAYOUT, pack.layoutOverrides || {}),
        pack,
      };
    }

    const baseSel = st.global.enabled
      ? st.global
      : {
          family: 'suite',
          variant: 'auto',
          appearance: 'auto',
          accent: '',
          options: st.global.options,
        };
    const mode = resolveMode(baseSel, hostDark);
    const legacyPalette = resolveLegacyPalette(baseSel, hostDark);
    const pack = getPack(baseSel.family);
    return {
      source: 'global',
      active: true,
      hostEnabled: Boolean(st.global.enabled),
      selection: baseSel,
      family: baseSel.family,
      variant: baseSel.variant,
      appearance: baseSel.appearance,
      mode,
      legacyPalette,
      accent: baseSel.accent,
      options: baseSel.options,
      layout: Object.assign({}, DEFAULT_LAYOUT, pack.layoutOverrides || {}),
      pack,
    };
  }

  function formatSelectionLabel(sel) {
    if (!sel) return '套件 · 自动';
    const pack = getPack(sel.family);
    const v = (pack.variants || []).find((it) => it.id === sel.variant);
    if (sel.family === 'suite') return v ? v.name : '素白';
    const appLabel = sel.appearance === 'dark' ? '深色' : sel.appearance === 'light' ? '浅色' : '自动';
    if (sel.family === 'archive') return `档案 · ${appLabel}`;
    if (sel.family === 'mochi') return `麻薯 · ${(v && v.name) || '白桃奶冻'}（${appLabel}）`;
    return pack.name;
  }

  return {
    SCHEMA_VERSION,
    DEFAULT_LAYOUT,
    DEFAULT_OPTIONS,
    PACKS,
    listPacks,
    getPack,
    normalizeAccentHex,
    deriveAccentPalette,
    getDefaultAccent,
    normalizeOptions,
    normalizeHiddenNavItems,
    normalizeSelection,
    createDefaultState,
    normalizeState,
    resolveMode,
    resolveLegacyPalette,
    resolveEffective,
    formatSelectionLabel,
    registerSpecialRenderer,
    getSpecialRenderer,
  };
});
