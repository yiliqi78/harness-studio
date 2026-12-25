// Harness Studio — Unified Theme State Store (Node >= 22, zero dependencies)
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const themes = require('../themes/registry.js');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SHARED_DIR = path.join(REPO_ROOT, 'shared');
const DESIGN_DIR = path.join(SHARED_DIR, 'design');
const THEMES_DIR = path.join(SHARED_DIR, 'themes');
const RUNTIME_DIR = path.join(SHARED_DIR, 'runtime');

function expandHome(p) {
  const raw = String(p || '').trim();
  if (!raw) return '';
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return path.join(os.homedir(), raw.slice(2));
  }
  return path.resolve(raw);
}

function resolveStudioHome(env = process.env) {
  const custom = String(env.HARNESS_STUDIO_HOME || '').trim();
  if (custom) return expandHome(custom);
  return path.join(os.homedir(), '.harness-studio');
}

function resolveThemePath(opts = {}) {
  if (opts.themePath) return path.resolve(opts.themePath);
  const env = opts.env || process.env;
  if (env.HARNESS_THEME_FILE) return path.resolve(env.HARNESS_THEME_FILE);
  return path.join(resolveStudioHome(env), 'theme.json');
}

function resolveGeminiDir(env = process.env, homeDir = os.homedir()) {
  const custom = String(env.ANTIGRAVITY_GEMINI_DIR || env.HARNESS_THEME_GEMINI_DIR || '').trim();
  if (custom) return path.resolve(custom);
  return path.join(homeDir, '.gemini');
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 首次初始化时从本机旧版独立皮肤插件（tiny-mochi / agy-harness-os / harness-theme）
 * 无损迁移当前启用态与偏好到统一 theme.json。
 */
function detectLegacyThemeConfig(opts = {}) {
  const env = opts.env || process.env;
  const homeDir = opts.homeDir || os.homedir();
  const dataRoot = path.join(resolveGeminiDir(env, homeDir), 'antigravity', 'plugin_data');

  const mochiCfg = readJsonSafe(path.join(dataRoot, 'tiny-mochi', 'config.json'));
  const hosCfg = readJsonSafe(path.join(dataRoot, 'agy-harness-os', 'config.json'));
  const htCfg = readJsonSafe(path.join(dataRoot, 'harness-theme', 'config.json'));

  const base = themes.createDefaultState();
  const mergedOptions = themes.normalizeOptions({
    frost: mochiCfg && mochiCfg.frost,
    companion: mochiCfg && typeof mochiCfg.companion === 'boolean' ? mochiCfg.companion : undefined,
    chassis: hosCfg && typeof hosCfg.chassis === 'boolean' ? hosCfg.chassis : undefined,
    seasonal: (mochiCfg && mochiCfg.seasonal) || (hosCfg && hosCfg.seasonal),
    reduceMotion: Boolean((mochiCfg && mochiCfg.reduceMotion) || (hosCfg && hosCfg.reduceMotion)),
    showSidebarPill: htCfg && typeof htCfg.showSidebarPill === 'boolean' ? htCfg.showSidebarPill : true,
  });

  if (mochiCfg && mochiCfg.enabled === true) {
    base.global = themes.normalizeSelection({
      enabled: true,
      family: 'mochi',
      variant: mochiCfg.variant || 'peach',
      appearance: 'auto',
      accent: mochiCfg.accent || '',
      options: mergedOptions,
    }, base.global);
    base.updatedBy = 'migrate:tiny-mochi';
    return { migrated: true, from: 'tiny-mochi', state: base };
  }

  if (hosCfg && hosCfg.enabled === true) {
    base.global = themes.normalizeSelection({
      enabled: true,
      family: 'archive',
      variant: 'default',
      appearance: 'auto',
      accent: hosCfg.accent || '#ff6b00',
      options: mergedOptions,
    }, base.global);
    base.updatedBy = 'migrate:agy-harness-os';
    return { migrated: true, from: 'agy-harness-os', state: base };
  }

  if (htCfg && typeof htCfg === 'object') {
    base.global = themes.normalizeSelection({
      enabled: Boolean(htCfg.enabled),
      family: 'suite',
      variant: htCfg.palette || 'spring',
      appearance: 'auto',
      accent: '',
      options: mergedOptions,
    }, base.global);
    base.updatedBy = 'migrate:harness-theme';
    return { migrated: true, from: 'harness-theme', state: base };
  }

  return { migrated: false, from: '', state: base };
}

function writeThemeStateAtomic(nextState, opts = {}) {
  const filePath = resolveThemePath(opts);
  const clean = themes.normalizeState(nextState);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, filePath);
  return clean;
}

function readThemeState(opts = {}) {
  const filePath = resolveThemePath(opts);
  const existing = readJsonSafe(filePath);
  if (existing && typeof existing === 'object') {
    return themes.normalizeState(existing);
  }
  const legacy = detectLegacyThemeConfig(opts);
  if (opts.autoPersistMigration !== false && legacy.migrated) {
    try {
      return writeThemeStateAtomic(legacy.state, opts);
    } catch {
      return legacy.state;
    }
  }
  return legacy.state;
}

function readThemeMtimeMs(opts = {}) {
  try {
    return fs.statSync(resolveThemePath(opts)).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * 切换全局主题：更新 global，清空所有单模块 overrides，实现全端同步联动。
 */
function setGlobalTheme(patch, opts = {}) {
  const cur = readThemeState(opts);
  const src = patch && typeof patch === 'object' ? patch : {};
  const nextFamily = src.family != null ? src.family : cur.global.family;
  const familyChanged = String(nextFamily).toLowerCase() !== String(cur.global.family).toLowerCase();
  const variantChanged = src.variant != null && String(src.variant).toLowerCase() !== String(cur.global.variant).toLowerCase();

  // 若切换了家族或子配色且未显式传入新 accent，自动重置为该配色的推荐强调色
  const nextRaw = {
    ...cur.global,
    ...src,
    options: {
      ...(cur.global.options || {}),
      ...((src.options && typeof src.options === 'object') ? src.options : {}),
    },
  };
  if ((familyChanged || variantChanged) && !src.accent) {
    nextRaw.accent = '';
  }
  if (typeof src.enabled !== 'boolean') {
    nextRaw.enabled = true;
  }

  const nextGlobal = themes.normalizeSelection(nextRaw, cur.global);
  const clearOverrides = opts.clearOverrides !== false && nextGlobal.enabled !== false;
  const nextState = {
    schemaVersion: themes.SCHEMA_VERSION,
    revision: cur.revision + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: String(opts.updatedBy || 'host'),
    global: nextGlobal,
    overrides: clearOverrides ? {} : { ...cur.overrides },
    hiddenNavItems: themes.normalizeHiddenNavItems(cur.hiddenNavItems),
  };
  return writeThemeStateAtomic(nextState, opts);
}

function disableHostTheme(opts = {}) {
  const cur = readThemeState(opts);
  const nextState = {
    ...cur,
    revision: cur.revision + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: String(opts.updatedBy || 'host'),
    global: {
      ...cur.global,
      enabled: false,
    },
    hiddenNavItems: themes.normalizeHiddenNavItems(cur.hiddenNavItems),
  };
  return writeThemeStateAtomic(nextState, opts);
}

function setHiddenNavItems(items, opts = {}) {
  const cur = readThemeState(opts);
  const nextState = {
    schemaVersion: themes.SCHEMA_VERSION,
    revision: cur.revision + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: String(opts.updatedBy || 'host'),
    global: cur.global,
    overrides: { ...(cur.overrides || {}) },
    hiddenNavItems: themes.normalizeHiddenNavItems(items),
  };
  return writeThemeStateAtomic(nextState, opts);
}

/**
 * 设置单模块覆盖皮肤：selection 为 null / { followGlobal: true } 时移除覆盖恢复跟随全局。
 */
function setModuleOverride(moduleId, selection, opts = {}) {
  const id = String(moduleId || '').trim();
  if (!id || id === 'host') return readThemeState(opts);
  const cur = readThemeState(opts);
  const nextOverrides = { ...(cur.overrides || {}) };

  if (!selection || selection.followGlobal === true) {
    delete nextOverrides[id];
  } else {
    const prev = nextOverrides[id] || cur.global;
    const famChanged = selection.family && String(selection.family).toLowerCase() !== String(prev.family).toLowerCase();
    const varChanged = selection.variant && String(selection.variant).toLowerCase() !== String(prev.variant).toLowerCase();
    const merged = {
      ...prev,
      ...selection,
      options: {
        ...(prev.options || cur.global.options || {}),
        ...((selection.options && typeof selection.options === 'object') ? selection.options : {}),
      },
    };
    if ((famChanged || varChanged) && !selection.accent) {
      merged.accent = '';
    }
    const clean = themes.normalizeSelection(merged, prev);
    delete clean.enabled;
    nextOverrides[id] = clean;
  }

  const nextState = {
    schemaVersion: themes.SCHEMA_VERSION,
    revision: cur.revision + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: String(opts.updatedBy || id),
    global: cur.global,
    overrides: nextOverrides,
    hiddenNavItems: themes.normalizeHiddenNavItems(cur.hiddenNavItems),
  };
  return writeThemeStateAtomic(nextState, opts);
}

/**
 * 统一处理来自客户端 / RPC / HTTP 的主题更新动作。
 */
function applyThemeAction(payload, opts = {}) {
  const p = payload && typeof payload === 'object' ? payload : {};
  if (p.action === 'setHiddenNav') {
    return setHiddenNavItems(p.hiddenNavItems, { ...opts, updatedBy: p.updatedBy || 'host' });
  }
  if (p.scope === 'module' && p.moduleId) {
    if (p.followGlobal || p.selection === null) {
      return setModuleOverride(p.moduleId, null, { ...opts, updatedBy: p.updatedBy || p.moduleId });
    }
    return setModuleOverride(p.moduleId, p.selection || p, { ...opts, updatedBy: p.updatedBy || p.moduleId });
  }
  if (p.action === 'disable') {
    return disableHostTheme({ ...opts, updatedBy: p.updatedBy || 'host' });
  }
  // 仅更新宿主全局选项或总开关（不改变 family/variant/appearance）时，不强制清空单模块覆盖
  const globalPatch = p.global && typeof p.global === 'object' ? p.global : p;
  const clearOverrides = p.clearOverrides !== undefined
    ? Boolean(p.clearOverrides)
    : Boolean(globalPatch.family || globalPatch.variant || globalPatch.appearance || globalPatch.palette);
  return setGlobalTheme(globalPatch, {
    ...opts,
    clearOverrides,
    updatedBy: p.updatedBy || 'host',
  });
}

/**
 * 读取统一公共设计基座与主题包 CSS/JS 拼接块，供全部业务模块 cdp.cjs 复用。
 */
function readSharedUiBundle() {
  const designCssFiles = ['tokens.css', 'layout.css', 'base.css', 'patterns.css'];
  const themeCssFiles = [
    path.join(THEMES_DIR, 'suite', 'tokens.css'),
    path.join(THEMES_DIR, 'archive', 'tokens.css'),
    path.join(THEMES_DIR, 'mochi', 'tokens.css'),
  ];
  const designJsFiles = ['icons.js', 'knot.js', 'lively.js', 'ui-kit.js'];
  const runtimeJsFiles = [
    path.join(RUNTIME_DIR, 'ui-kit.js'),
    path.join(THEMES_DIR, 'registry.js'),
    path.join(RUNTIME_DIR, 'layout-manager.js'),
    path.join(RUNTIME_DIR, 'theme-bus.js'),
  ];

  const designCssParts = [];
  for (const f of designCssFiles) {
    const fp = path.join(DESIGN_DIR, f);
    if (fs.existsSync(fp)) designCssParts.push(fs.readFileSync(fp, 'utf8'));
  }
  const themeCssParts = [];
  for (const fp of themeCssFiles) {
    if (fs.existsSync(fp)) themeCssParts.push(fs.readFileSync(fp, 'utf8'));
  }

  const jsParts = [];
  for (const f of designJsFiles) {
    const fp = path.join(DESIGN_DIR, f);
    if (fs.existsSync(fp)) jsParts.push(fs.readFileSync(fp, 'utf8'));
  }
  for (const fp of runtimeJsFiles) {
    if (fs.existsSync(fp)) jsParts.push(fs.readFileSync(fp, 'utf8'));
  }

  return {
    designCssParts,
    themeCssParts,
    cssParts: [...designCssParts, ...themeCssParts],
    jsParts,
    initialThemeState: readThemeState({ autoPersistMigration: false }),
  };
}

module.exports = {
  REPO_ROOT,
  SHARED_DIR,
  DESIGN_DIR,
  THEMES_DIR,
  RUNTIME_DIR,
  resolveStudioHome,
  resolveThemePath,
  detectLegacyThemeConfig,
  readThemeState,
  readThemeMtimeMs,
  writeThemeStateAtomic,
  setGlobalTheme,
  disableHostTheme,
  setHiddenNavItems,
  setModuleOverride,
  applyThemeAction,
  readSharedUiBundle,
};
