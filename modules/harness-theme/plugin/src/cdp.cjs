// Zero-dependency Chrome DevTools Protocol (CDP) connector for Harness Theme Unified Engine (Node >= 22)
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const cdpCore = require('../../../../shared/runtime/cdp-core.cjs');
const themeStore = require('../../../../shared/runtime/theme-store.cjs');
const themeRegistry = require('../../../../shared/themes/registry.js');

const PLUGIN_NAME = 'harness-theme';
const BINDING_NAME = '__harnessThemeSetting';

const TOKENS_CSS_PATH = path.join(themeStore.DESIGN_DIR, 'tokens.css');
const BRIDGE_CSS_PATH = path.join(__dirname, 'bridge.css');
const CLIENT_JS_PATH = path.join(__dirname, 'client.js');
const REGISTRY_JS_PATH = path.join(themeStore.THEMES_DIR, 'registry.js');
const LAYOUT_JS_PATH = path.join(themeStore.RUNTIME_DIR, 'layout-manager.js');
const BUS_JS_PATH = path.join(themeStore.RUNTIME_DIR, 'theme-bus.js');
const ARCHIVE_ENGINE_PATH = path.join(__dirname, 'engines', 'archive-engine.js');
const MOCHI_ENGINE_PATH = path.join(__dirname, 'engines', 'mochi-engine.js');

const readActivePort = cdpCore.createReadActivePort(['HARNESS_THEME_PORT_FILE']);
const CdpSession = cdpCore.createCdpSessionClass({ defaultSendTimeoutMs: 5000 });

function resolveStateDir(env = process.env) {
  const explicit = String(env.HARNESS_THEME_STATE_DIR || '').trim();
  if (explicit) return path.resolve(explicit);
  return path.join(themeStore.resolveStudioHome(env), 'runtime', PLUGIN_NAME);
}

function readThemeState(opts = {}) {
  return themeStore.readThemeState(opts);
}

function readThemeMtimeMs(opts = {}) {
  return themeStore.readThemeMtimeMs(opts);
}

function applyThemeAction(payload, opts = {}) {
  return themeStore.applyThemeAction(payload, opts);
}

function buildInjectionSource(themeState) {
  const cleanState = themeRegistry.normalizeState(themeState || readThemeState({ autoPersistMigration: false }));
  const tokensCss = fs.readFileSync(TOKENS_CSS_PATH, 'utf8');
  const bridgeCss = fs.readFileSync(BRIDGE_CSS_PATH, 'utf8');
  const registryJs = fs.readFileSync(REGISTRY_JS_PATH, 'utf8');
  const layoutJs = fs.readFileSync(LAYOUT_JS_PATH, 'utf8');
  const busJs = fs.readFileSync(BUS_JS_PATH, 'utf8');
  const archiveEngineJs = fs.readFileSync(ARCHIVE_ENGINE_PATH, 'utf8');
  const mochiEngineJs = fs.readFileSync(MOCHI_ENGINE_PATH, 'utf8');
  const clientJs = fs.readFileSync(CLIENT_JS_PATH, 'utf8');

  const codeHash = crypto
    .createHash('sha1')
    .update(tokensCss)
    .update(bridgeCss)
    .update(registryJs)
    .update(layoutJs)
    .update(busJs)
    .update(archiveEngineJs)
    .update(mochiEngineJs)
    .update(clientJs)
    .digest('hex')
    .slice(0, 12);

  const boot = {
    binding: BINDING_NAME,
    codeHash,
    themeState: cleanState,
    tokensCss,
    bridgeCss,
  };

  const script = [
    'window.__TINY_MOCHI_BOOT_CFG__ = false;',
    'window.__AGY_HARNESS_OS_BOOT_CFG__ = false;',
    `window.__HARNESS_THEME_BOOT__ = ${JSON.stringify(boot)};`,
    registryJs,
    layoutJs,
    busJs,
    archiveEngineJs,
    mochiEngineJs,
    clientJs,
  ].join('\n;\n');

  return { script, codeHash };
}

module.exports = {
  PLUGIN_NAME,
  BINDING_NAME,
  resolveStateDir,
  readActivePort,
  readThemeState,
  readThemeMtimeMs,
  applyThemeAction,
  listWorkbenchTargets: cdpCore.listWorkbenchTargets,
  CdpSession,
  buildInjectionSource,
};
