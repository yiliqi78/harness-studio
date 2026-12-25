// Node 22+ zero-dependency unit tests for Harness Studio Unified Theme Framework
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const themes = require('../shared/themes/registry.js');
const store = require('../shared/runtime/theme-store.cjs');
const layout = require('../shared/runtime/layout-manager.js');

function mkTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hs-theme-test-'));
}

test('registry 规范化与三大家族解析', () => {
  const s1 = themes.normalizeSelection({ palette: 'spring' });
  assert.equal(s1.family, 'suite');
  assert.equal(s1.variant, 'spring');

  const s2 = themes.normalizeSelection({ family: 'archive', appearance: 'dark' });
  assert.equal(s2.family, 'archive');
  assert.equal(s2.accent, '#ff6b00');
  assert.equal(themes.resolveMode(s2, false), 'dark');

  const s3 = themes.normalizeSelection({ family: 'mochi', variant: 'candy', appearance: 'auto' });
  assert.equal(s3.family, 'mochi');
  assert.equal(s3.variant, 'candy');
  assert.equal(s3.accent, '#7364ff');
  assert.equal(themes.resolveMode(s3, true), 'dark');
  assert.equal(themes.resolveMode(s3, false), 'light');
});

test('theme-store 全局切换清空单模块覆盖，单模块覆盖隔离且可恢复跟随全局', () => {
  const tmp = mkTmpDir();
  const themePath = path.join(tmp, 'theme.json');

  // 1. 设全局为麻薯·晴空云朵
  let st = store.setGlobalTheme({ family: 'mochi', variant: 'cloud', appearance: 'light' }, { themePath });
  assert.equal(st.global.enabled, true);
  assert.equal(st.global.family, 'mochi');
  assert.equal(st.global.variant, 'cloud');
  assert.deepEqual(st.overrides, {});

  // 2. 给 tiny-inbox 设单模块覆盖为档案·深色
  st = store.setModuleOverride('tiny-inbox', { family: 'archive', appearance: 'dark' }, { themePath });
  assert.equal(st.overrides['tiny-inbox'].family, 'archive');
  assert.equal(st.overrides['tiny-inbox'].appearance, 'dark');

  const effInbox = themes.resolveEffective(st, 'tiny-inbox', false);
  const effRole = themes.resolveEffective(st, 'role-manager', false);
  assert.equal(effInbox.source, 'override');
  assert.equal(effInbox.family, 'archive');
  assert.equal(effInbox.mode, 'dark');
  assert.equal(effRole.source, 'global');
  assert.equal(effRole.family, 'mochi');
  assert.equal(effRole.variant, 'cloud');

  // 3. 单模块恢复跟随全局
  st = store.setModuleOverride('tiny-inbox', null, { themePath });
  assert.equal(st.overrides['tiny-inbox'], undefined);
  assert.equal(themes.resolveEffective(st, 'tiny-inbox', false).family, 'mochi');

  // 4. 再次设置单模块覆盖后，执行全局切换 -> 必须清空所有 overrides
  st = store.setModuleOverride('daily-session-hub', { family: 'suite', variant: 'night' }, { themePath });
  assert.ok(st.overrides['daily-session-hub']);
  st = store.setGlobalTheme({ family: 'archive', appearance: 'light' }, { themePath });
  assert.deepEqual(st.overrides, {});
  assert.equal(themes.resolveEffective(st, 'daily-session-hub', false).family, 'archive');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('theme-store 首次启动无损迁移旧版 tiny-mochi / agy-harness-os 配置', () => {
  const tmp = mkTmpDir();
  const fakeGemini = path.join(tmp, '.gemini');
  const mochiDir = path.join(fakeGemini, 'antigravity', 'plugin_data', 'tiny-mochi');
  fs.mkdirSync(mochiDir, { recursive: true });
  fs.writeFileSync(path.join(mochiDir, 'config.json'), JSON.stringify({
    enabled: true,
    variant: 'sesame',
    accent: '#222226',
    frost: 'deep',
    companion: false,
  }));

  const themePath = path.join(tmp, 'theme.json');
  const st = store.readThemeState({
    themePath,
    env: { ANTIGRAVITY_GEMINI_DIR: fakeGemini },
  });
  assert.equal(st.global.enabled, true);
  assert.equal(st.global.family, 'mochi');
  assert.equal(st.global.variant, 'sesame');
  assert.equal(st.global.options.frost, 'deep');
  assert.equal(st.global.options.companion, false);
  assert.ok(fs.existsSync(themePath));

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Python theme_store.py 与 Node theme-store.cjs 读写完全互通', () => {
  const tmp = mkTmpDir();
  const themePath = path.join(tmp, 'theme.json');
  store.setGlobalTheme({ family: 'mochi', variant: 'peach', appearance: 'auto' }, { themePath });

  const pyScript = `
import json, os, sys
sys.path.insert(0, ${JSON.stringify(path.join(__dirname, '..', 'shared', 'runtime'))})
import theme_store
st = theme_store.read_theme_state()
assert st["global"]["family"] == "mochi", st
st2 = theme_store.apply_theme_patch({"scope": "module", "moduleId": "tiny-inbox", "family": "archive", "appearance": "dark"})
p, ct = theme_store.resolve_shared_asset("/design/tokens.css")
assert p is not None and p.exists() and "text/css" in ct
print(json.dumps(st2))
`;
  const out = execFileSync('python3', ['-c', pyScript], {
    env: { ...process.env, HARNESS_THEME_FILE: themePath },
    encoding: 'utf8',
  });
  const parsed = JSON.parse(out);
  assert.equal(parsed.overrides['tiny-inbox'].family, 'archive');

  const reRead = store.readThemeState({ themePath });
  assert.equal(reRead.overrides['tiny-inbox'].family, 'archive');
  assert.equal(reRead.overrides['tiny-inbox'].appearance, 'dark');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('layout-manager 统一几何计算与视口边界夹紧', () => {
  const g1 = layout.resolvePanelGeom('system-control', {
    vw: 1440,
    vh: 900,
    anchorRect: { right: 240, top: 80 },
  });
  assert.equal(g1.x, 250); // 240 + default dockGap(10)
  assert.equal(g1.y, 18);
  assert.equal(g1.h, 864); // 900 - 18 - 18

  const g2 = layout.resolvePanelGeom('system-control', {
    vw: 800,
    vh: 600,
    saved: { x: 9999, y: -50, w: 700, h: 550 },
  });
  assert.equal(g2.x, 88); // 800 - 700 - 12
  assert.equal(g2.y, 12);
});

test('全部模块 cdp.cjs 可正常生成注入脚本，且 CSS 顺序符合 [design -> core.css -> themes]', () => {
  const repoRoot = path.resolve(__dirname, '..');

  const businessModules = [
    { id: 'daily-session-hub', cdp: 'modules/daily-session-hub/plugin/src/cdp.cjs', cssField: 'coreCss', bootVar: '__DAILY_SESSION_HUB_BOOT__' },
    { id: 'role-manager', cdp: 'modules/role-manager/plugin/src/cdp.cjs', cssField: 'coreCss', bootVar: '__ROLE_MANAGER_BOOT__' },
    { id: 'system-control', cdp: 'modules/system-control/plugin/src/cdp.cjs', cssField: 'coreCss', bootVar: '__HARNESS_CONTROL_BOOT__' },
    { id: 'tiny-inbox', cdp: 'modules/tiny-inbox/plugin/src/cdp.cjs', cssField: 'css', bootVar: '__TINY_INBOX_BOOT__' },
    { id: 'mind-pack', cdp: 'modules/mind-pack/plugin/src/cdp.cjs', cssField: 'coreCss', bootVar: '__MIND_PACK_BOOT__' },
    { id: 'praise-me', cdp: 'modules/praise-me/plugin/src/cdp.cjs', cssField: 'coreCss', bootVar: '__PRAISE_ME_BOOT__' },
  ];

  for (const mod of businessModules) {
    const cdpMod = require(path.join(repoRoot, mod.cdp));
    const built = cdpMod.buildInjectionSource();
    assert.ok(built && typeof built.script === 'string' && built.script.length > 5000, `${mod.id} script 应正常生成`);
    assert.ok(built.script.includes('HarnessThemes'), `${mod.id} 应注入 shared/themes/registry.js`);
    assert.ok(built.script.includes('HarnessThemeBus'), `${mod.id} 应注入 shared/runtime/theme-bus.js`);
    assert.ok(built.script.includes('HarnessLayout'), `${mod.id} 应注入 shared/runtime/layout-manager.js`);
    assert.ok(built.script.includes('HarnessUI'), `${mod.id} 应注入 shared/design/ui-kit.js`);

    const designIdx = built.script.indexOf('--hs-dock-gap');
    const archiveIdx = built.script.indexOf('data-theme-family=\\"archive\\"');
    const mochiIdx = built.script.indexOf('data-theme-family=\\"mochi\\"');
    assert.ok(designIdx > 0 && archiveIdx > designIdx && mochiIdx > designIdx, `${mod.id} 主题覆写 CSS 必须位于设计基座之后`);
  }

  // harness-theme 宿主引擎
  const htCdp = require(path.join(repoRoot, 'modules/harness-theme/plugin/src/cdp.cjs'));
  const htBuilt = htCdp.buildInjectionSource();
  assert.ok(htBuilt.script.length > 100000, 'harness-theme 应包含三大家族完整宿主引擎');
  assert.ok(htBuilt.script.includes('__AGY_HARNESS_OS_BOOT_CFG__'));
  assert.ok(htBuilt.script.includes('__TINY_MOCHI_BOOT_CFG__'));
  assert.ok(htBuilt.script.includes('__HARNESS_THEME_BOOT__'));

  // 根插件
  const rootCdp = require(path.join(repoRoot, 'plugin/src/cdp.cjs'));
  const rootSrc = rootCdp.buildInjectSource({ autoOpenOnboarding: false });
  assert.ok(rootSrc.includes('__HARNESS_STUDIO_BOOT__'));
  assert.ok(rootSrc.includes('themeState'));
});

test('独立网页端 Python HTTP 后端 /shared/* 静态路由与 /api/theme 读写联调', () => {
  const tmp = mkTmpDir();
  const themePath = path.join(tmp, 'theme.json');
  const isoEnv = { ANTIGRAVITY_GEMINI_DIR: path.join(tmp, '.gemini') };
  const repoRoot = path.resolve(__dirname, '..');

  const pyScript = `
import json, os, sys, threading, urllib.request
sys.path.insert(0, ${JSON.stringify(path.join(repoRoot, 'modules', 'daily-session-hub', 'core'))})
import hub_api

srv = hub_api.QuietThreadingHTTPServer(("127.0.0.1", 0), hub_api.make_handler("test-tok-123", sandbox=True))
port = srv.server_address[1]
t = threading.Thread(target=srv.serve_forever, daemon=True)
t.start()

try:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    # 1. /shared/* 与 /design/* 兼容映射
    for p in ("/shared/design/tokens.css", "/shared/themes/mochi/tokens.css", "/shared/runtime/theme-bus.js", "/design/tokens.css"):
        with opener.open(f"http://127.0.0.1:{port}{p}", timeout=5) as r:
            assert r.status == 200, p
            body = r.read().decode("utf-8")
            assert len(body) > 50, p

    # 2. GET /api/theme (带 token)
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/theme", headers={"X-Hub-Token": "test-tok-123"})
    with opener.open(req, timeout=5) as r:
        data = json.loads(r.read().decode("utf-8"))
        assert data["ok"] is True and "global" in data["theme"]

    # 3. POST /api/theme 设单模块覆盖
    payload = json.dumps({"scope": "module", "moduleId": "daily-session-hub", "family": "archive", "appearance": "dark"}).encode("utf-8")
    req2 = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/theme",
        data=payload,
        method="POST",
        headers={"X-Hub-Token": "test-tok-123", "Content-Type": "application/json"},
    )
    with opener.open(req2, timeout=5) as r:
        data2 = json.loads(r.read().decode("utf-8"))
        assert data2["ok"] is True
        assert data2["theme"]["overrides"]["daily-session-hub"]["family"] == "archive"
        assert data2["theme"]["overrides"]["daily-session-hub"]["appearance"] == "dark"

    print("WEB_HTTP_OK")
finally:
    srv.shutdown()
    srv.server_close()
`;

  const out = execFileSync('python3', ['-c', pyScript], {
    env: { ...process.env, HARNESS_THEME_FILE: themePath },
    encoding: 'utf8',
  });
  assert.ok(out.includes('WEB_HTTP_OK'));

  const disk = store.readThemeState({ themePath });
  assert.equal(disk.overrides['daily-session-hub'].family, 'archive');
  assert.equal(disk.overrides['daily-session-hub'].appearance, 'dark');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('工程红线：全仓库 0 处原生 <select>、宿主注入 0 处 innerHTML、旧重复 design/ 已清零', () => {
  const repoRoot = path.resolve(__dirname, '..');

  function walkFiles(dir, exts, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === '__pycache__') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walkFiles(full, exts, out);
      else if (exts.some((ext) => ent.name.endsWith(ext))) out.push(full);
    }
    return out;
  }

  // 1. 0 处原生 <select>
  const uiFiles = [
    ...walkFiles(path.join(repoRoot, 'plugin'), ['.js', '.html']),
    ...walkFiles(path.join(repoRoot, 'shared'), ['.js', '.html']),
    ...walkFiles(path.join(repoRoot, 'modules'), ['.js', '.html']),
  ];
  const selectHits = [];
  for (const f of uiFiles) {
    const content = fs.readFileSync(f, 'utf8');
    if (/<select\b/i.test(content)) selectHits.push(path.relative(repoRoot, f));
  }
  assert.deepEqual(selectHits, [], `发现禁用原生 <select>: ${selectHits.join(', ')}`);

  // 2. 宿主脚本 0 处 innerHTML（Trusted Types 红线）
  const hostScripts = uiFiles.filter((file) => file.endsWith('.js') && (
    file.includes(path.join('plugin', 'src') + path.sep) ||
    file.endsWith(path.join('ui', 'core.js')) ||
    file.startsWith(path.join(repoRoot, 'shared') + path.sep)
  ));
  for (const f of hostScripts) {
    const src = fs.readFileSync(f, 'utf8');
    // 剔除行内与块注释后再校验
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    assert.equal(/\binnerHTML\b/.test(codeOnly), false, `宿主脚本禁止使用 innerHTML: ${path.relative(repoRoot, f)}`);
  }

  // 3. 8 份旧重复 design/ 目录已全部删除，仅保留 shared/design
  const oldDesignDirs = [
    'plugin/ui/design',
    'modules/harness-theme/plugin/design',
    'modules/daily-session-hub/plugin/ui/design',
    'modules/role-manager/plugin/ui/design',
    'modules/system-control/plugin/ui/design',
    'modules/tiny-inbox/plugin/ui/design',
    'modules/mind-pack/plugin/ui/design',
    'modules/praise-me/plugin/ui/design',
  ];
  for (const rel of oldDesignDirs) {
    assert.equal(fs.existsSync(path.join(repoRoot, rel)), false, `旧 design 拷贝应已清理: ${rel}`);
  }
  assert.equal(fs.existsSync(path.join(repoRoot, 'shared/design/tokens.css')), true);
});

test('theme-bus 与 ui-kit 浏览器态联动、自定义强调色与纯 DOM 下拉输出', () => {
  const vm = require('node:vm');
  const repoRoot = path.resolve(__dirname, '..');

  const storeMap = new Map();
  const dispatched = [];
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Set,
    Map,
    URL,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    },
    localStorage: {
      getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
      setItem: (k, v) => { storeMap.set(k, String(v)); },
      removeItem: (k) => { storeMap.delete(k); },
    },
    addEventListener: () => {},
    dispatchEvent: (ev) => { dispatched.push(ev); },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  for (const rel of [
    'shared/design/ui-kit.js',
    'shared/themes/registry.js',
    'shared/runtime/theme-bus.js',
  ]) {
    vm.runInContext(fs.readFileSync(path.join(repoRoot, rel), 'utf8'), ctx, { filename: rel });
  }

  const bus = sandbox.HarnessThemeBus;
  const ui = sandbox.HarnessUI;
  assert.ok(bus && ui);

  // 全局切麻薯·白桃奶冻（深色）
  bus.setGlobal({ family: 'mochi', variant: 'peach', appearance: 'dark', accent: '#ff7e6b' }, { persist: false });
  // 单模块覆写 tiny-inbox 为档案·浅色
  bus.setModuleOverride('tiny-inbox', { family: 'archive', appearance: 'light', accent: '#1d63b8' }, { persist: false });

  const makeMockEl = () => {
    const attrs = {};
    const vars = {};
    return {
      attrs,
      vars,
      setAttribute: (k, v) => { attrs[k] = String(v); },
      removeAttribute: (k) => { delete attrs[k]; },
      style: {
        setProperty: (k, v) => { vars[k] = String(v); },
        removeProperty: (k) => { delete vars[k]; },
      },
    };
  };

  const inboxEl = makeMockEl();
  const dshEl = makeMockEl();
  bus.applyToElements(inboxEl, 'tiny-inbox');
  bus.applyToElements(dshEl, 'daily-session-hub');

  assert.equal(inboxEl.attrs['data-theme-family'], 'archive');
  assert.equal(inboxEl.attrs['data-theme-mode'], 'light');
  assert.ok(inboxEl.vars['--arch-acc']);
  assert.equal(dshEl.attrs['data-theme-family'], 'mochi');
  assert.equal(dshEl.attrs['data-theme-variant'], 'peach');
  assert.equal(dshEl.attrs['data-theme-mode'], 'dark');
  assert.ok(dshEl.vars['--m-acc']);

  // 验证模块内微缩色窗布局：零原生 <select>、零嵌套下拉、5 色窗 + 恢复全局
  const pickerHtml = bus.renderModuleSkinPicker('tiny-inbox');
  assert.ok(pickerHtml.includes('data-hskin-picker="tiny-inbox"'));
  assert.ok(pickerHtml.includes('h-sk__swatch'));
  assert.ok(pickerHtml.includes('data-hskin-pick="suite:her"'));
  assert.ok(pickerHtml.includes('data-hskin-pick="family:archive"'));
  assert.ok(pickerHtml.includes('data-hskin-pick="family:mochi"'));
  assert.ok(pickerHtml.includes('恢复全局'));
  assert.equal(pickerHtml.includes('h-dd__list'), false, '模块内皮肤区不应再包含嵌套滚动下拉');
  assert.equal(/<select\b/i.test(pickerHtml), false);

  // 验证全局切换清空单模块覆盖
  bus.setGlobal({ family: 'suite', variant: 'her' }, { persist: false });
  bus.applyToElements(inboxEl, 'tiny-inbox');
  assert.equal(inboxEl.attrs['data-theme-family'], 'suite');
  assert.equal(inboxEl.attrs['data-theme-variant'], 'her');
  assert.equal(bus.isModuleOverridden('tiny-inbox'), false);
  const followHtml = bus.renderModuleSkinPicker('tiny-inbox');
  assert.ok(followHtml.includes('跟随全局'));
  assert.equal(followHtml.includes('h-sk__sub'), false, '素白主题不展开多余二级行');

  // 验证热升级：模拟旧版 1.0 总线被新版热替换时不丢失状态与订阅
  let fired = 0;
  bus.subscribe(() => { fired += 1; });
  bus.__version = '1.0';
  bus.renderModuleSkinPicker = () => 'LEGACY_OLD_HTML';
  vm.runInContext(fs.readFileSync(path.join(repoRoot, 'shared/runtime/theme-bus.js'), 'utf8'), ctx, { filename: 'theme-bus-hot.js' });
  assert.equal(bus.__version, '1.3');
  assert.ok(bus.renderModuleSkinPicker('tiny-inbox').includes('h-sk__swatch'));
  bus.setGlobal({ family: 'archive', appearance: 'light' }, { persist: false });
  assert.ok(fired > 0);
});

test('Python 静态资源解析防御路径穿越并支持 /shared/* 与 /design/* 兼容映射', () => {
  const pyScript = `
import sys
sys.path.insert(0, ${JSON.stringify(path.join(__dirname, '..', 'shared', 'runtime'))})
import theme_store

must_hit = [
    "/shared/design/tokens.css",
    "/shared/design/layout.css",
    "/shared/design/ui-kit.js",
    "/shared/themes/registry.js",
    "/shared/themes/archive/tokens.css",
    "/shared/themes/mochi/tokens.css",
    "/shared/runtime/theme-bus.js",
    "/shared/runtime/ui-kit.js",
    "/shared/runtime/layout-manager.js",
    "/design/tokens.css",
    "/design/icons.js",
]
for url in must_hit:
    p, ct = theme_store.resolve_shared_asset(url)
    assert p is not None and p.exists(), f"missing: {url}"
    assert ct, f"no ctype: {url}"

must_block = [
    "/shared/../package.json",
    "/design/../../README.md",
    "/etc/passwd",
]
for url in must_block:
    p, _ = theme_store.resolve_shared_asset(url)
    assert p is None, f"should block: {url}"
print("PY_STATIC_OK")
`;
  const out = execFileSync('python3', ['-c', pyScript], { encoding: 'utf8' });
  assert.ok(out.includes('PY_STATIC_OK'));
});

test('引导仅列已有本地目录，解码 URI、去重并优先推荐有规则和角色库的项目', async (t) => {
  const { existingWorkspace, projectFolders } = await import('../plugin/src/config.mjs');
  const { pathToFileURL } = require('node:url');
  const home = mkTmpDir();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const projects = path.join(home, '.gemini', 'config', 'projects');
  const dir = path.join(home, 'demo folder');
  fs.mkdirSync(projects, { recursive: true });
  fs.mkdirSync(path.join(dir, '06_Agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '');
  fs.writeFileSync(path.join(projects, 'broken.json'), '{');
  fs.writeFileSync(path.join(projects, 'folders.json'), JSON.stringify({
    projectResources: { resources: [
      { folderUri: projects }, { folderUri: 'https://example.invalid' },
      { folderUri: path.join(home, 'missing') },
      { gitFolder: { folderUri: pathToFileURL(dir).href } }, { folderUri: dir },
    ] },
  }));
  assert.deepEqual(projectFolders(), [
    { dir: fs.realpathSync(dir), markers: ['AGENTS.md', '06_Agents/'] },
    { dir: fs.realpathSync(projects), markers: [] },
  ]);
  assert.throws(() => existingWorkspace('relative'));
  assert.throws(() => existingWorkspace(path.join(dir, 'AGENTS.md')));
});

test('Node 后台未登录只查状态，已登录才传提示词，两个步骤均禁用浏览器', { skip: process.platform === 'win32' }, async (t) => {
  const { startQuietConversation } = await import('../shared/runtime/quiet-agy.mjs');
  const home = mkTmpDir();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bin = path.join(home, '.local', 'bin', 'agy');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, `#!/bin/sh
echo "$1 $2 $BROWSER $NO_BROWSER" >> "$HOME/calls"
if [ "$1" = login ]; then test -f "$HOME/ready"; exit $?; fi
echo '{"conversation_id":"demo"}'
`, { mode: 0o700 });
  const previous = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (previous === undefined) delete process.env.HOME; else process.env.HOME = previous; });
  assert.equal(await startQuietConversation('test'), '');
  fs.writeFileSync(path.join(home, 'ready'), '');
  assert.equal(await startQuietConversation('test'), 'demo');
  assert.deepEqual(fs.readFileSync(path.join(home, 'calls'), 'utf8').trim().split('\n'), [
    'login --status false 1', 'login --status false 1', '--output-format json false 1',
  ]);
});

test('三套皮肤的项目标题与文字节点统一字号，窄栏允许收缩并单行省略', () => {
  const header = 'button[data-testid="project-header"]';
  for (const file of ['bridge.css', 'engines/mochi-engine.js', 'engines/archive-engine.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../modules/harness-theme/plugin/src', file), 'utf8');
    const rules = source.split('}').map(rule => rule.split('{'));
    const declarations = rules
      .filter(([selector]) => selector.includes(header + ',') && selector.includes(header + ' :is(span,'))
      .flatMap(([, body]) => body.replace(/\s+/g, '').split(';'));
    for (const prop of ['font-size:14px', 'line-height:21px', 'min-width:0', 'max-width:100%',
      'white-space:nowrap', 'overflow:hidden', 'text-overflow:ellipsis']) {
      assert.ok(declarations.includes(prop + '!important'), file + ' ' + prop);
    }
  }
});

test('侧栏菜单隐藏项落盘 theme.json，且切换主题/停用皮肤/Python 改写均不丢失', () => {
  const tmp = mkTmpDir();
  const themePath = path.join(tmp, 'theme.json');
  const isoOpts = { themePath, env: { ANTIGRAVITY_GEMINI_DIR: path.join(tmp, '.gemini') } };

  // 1. 初始在原版（enabled: false）下设置隐藏侧栏项，不能误开启皮肤
  let st = store.applyThemeAction({
    action: 'setHiddenNav',
    hiddenNavItems: ['automations-button', 'text:自动化', 'text:人格工坊', 'text:人格工坊', '  '],
    updatedBy: 'host',
  }, isoOpts);
  assert.equal(st.global.enabled, false);
  assert.deepEqual(st.hiddenNavItems, ['automations-button', 'text:自动化', 'text:人格工坊']);

  // 2. 切换全局主题、设置单模块覆盖、停用宿主主题后，hiddenNavItems 均保持不变
  st = store.setGlobalTheme({ family: 'suite', variant: 'spring' }, isoOpts);
  assert.deepEqual(st.hiddenNavItems, ['automations-button', 'text:自动化', 'text:人格工坊']);
  st = store.setModuleOverride('tiny-inbox', { family: 'archive', appearance: 'dark' }, isoOpts);
  assert.deepEqual(st.hiddenNavItems, ['automations-button', 'text:自动化', 'text:人格工坊']);
  st = store.disableHostTheme(isoOpts);
  assert.equal(st.global.enabled, false);
  assert.deepEqual(st.hiddenNavItems, ['automations-button', 'text:自动化', 'text:人格工坊']);

  // 3. Python 端读写互通：模块改主题不丢 hiddenNavItems，且支持 action=setHiddenNav
  const pyScript = `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(__dirname, '..', 'shared', 'runtime'))})
import theme_store
st0 = theme_store.read_theme_state()
assert st0["hiddenNavItems"] == ["automations-button", "text:自动化", "text:人格工坊"], st0
st1 = theme_store.apply_theme_patch({"scope": "module", "moduleId": "role-manager", "family": "mochi", "variant": "cloud"})
assert st1["hiddenNavItems"] == ["automations-button", "text:自动化", "text:人格工坊"], st1
st2 = theme_store.apply_theme_patch({"action": "setHiddenNav", "hiddenNavItems": ["automations-button", "text:插件"]})
print(json.dumps(st2))
`;
  const out = execFileSync('python3', ['-c', pyScript], {
    env: { ...process.env, HARNESS_THEME_FILE: themePath },
    encoding: 'utf8',
  });
  const parsed = JSON.parse(out);
  assert.deepEqual(parsed.hiddenNavItems, ['automations-button', 'text:插件']);
  assert.deepEqual(store.readThemeState({ themePath }).hiddenNavItems, ['automations-button', 'text:插件']);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('模拟客户端重启换端口（空 localStorage）：侧栏隐藏状态从 theme.json 恢复且支持双键清理', () => {
  const vm = require('node:vm');
  const tmp = mkTmpDir();
  const themePath = path.join(tmp, 'theme.json');
  const isoEnv = { ANTIGRAVITY_GEMINI_DIR: path.join(tmp, '.gemini') };
  const repoRoot = path.resolve(__dirname, '..');
  const htCdp = require(path.join(repoRoot, 'modules/harness-theme/plugin/src/cdp.cjs'));

  function makeMockDom(navEntries) {
    const styleById = new Map();
    const makeEl = (tag) => {
      const attrs = new Map();
      const children = [];
      const el = {
        tagName: tag.toUpperCase(),
        id: '',
        className: '',
        classList: { contains: () => false, add: () => {}, remove: () => {} },
        textContent: '',
        dataset: {},
        style: {},
        children,
        parentNode: null,
        parentElement: null,
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => { attrs.set(k, String(v)); if (k === 'id') el.id = String(v); },
        removeAttribute: (k) => { attrs.delete(k); },
        appendChild: (c) => {
          c.parentNode = el;
          c.parentElement = el;
          children.push(c);
          if (c.id) styleById.set(c.id, c);
          return c;
        },
        removeChild: (c) => {
          const idx = children.indexOf(c);
          if (idx >= 0) children.splice(idx, 1);
          if (c.id) styleById.delete(c.id);
          c.parentNode = null;
          c.parentElement = null;
          return c;
        },
        insertBefore: (c) => el.appendChild(c),
        addEventListener: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
        closest: () => null,
        getBoundingClientRect: () => ({ left: 16, top: 20, bottom: 48, width: 240, height: 28 }),
        contains: (x) => x === el || children.includes(x),
      };
      return el;
    };

    const navEls = navEntries.map(({ tid, label }) => {
      const a = makeEl('a');
      if (tid) a.setAttribute('data-testid', tid);
      a.textContent = label;
      return a;
    });
    const sidebarWrap = makeEl('div');
    sidebarWrap.setAttribute('data-testid', 'sidebar-navigation-items');
    sidebarWrap.querySelectorAll = () => navEls;

    const html = makeEl('html');
    const head = makeEl('head');
    const body = makeEl('body');
    body.appendChild(sidebarWrap);

    const document = {
      readyState: 'complete',
      documentElement: html,
      head,
      body,
      createElement: (tag) => makeEl(tag),
      createElementNS: (_ns, tag) => makeEl(tag),
      getElementById: (id) => styleById.get(id) || null,
      querySelector: (sel) => (sel === '[data-testid="sidebar-navigation-items"]' ? sidebarWrap : null),
      querySelectorAll: (sel) => (sel === '[data-ht-nav-hidden]' ? navEls.filter((n) => n.getAttribute('data-ht-nav-hidden') === '1') : []),
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    return { document, navEls };
  }

  function bootSimulatedWindow(themeState, navEntries, initialLocalStorage = {}, targetThemePath = themePath) {
    const { document, navEls } = makeMockDom(navEntries);
    const lsMap = new Map(Object.entries(initialLocalStorage));
    const sandbox = {
      console, Date, Math, JSON, Object, Array, Set, Map, URL,
      setTimeout: () => 0,
      clearTimeout: () => {},
      CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
      MutationObserver: class MutationObserver { observe() {} disconnect() {} },
      localStorage: {
        getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
        setItem: (k, v) => { lsMap.set(k, String(v)); },
        removeItem: (k) => { lsMap.delete(k); },
      },
      document,
      innerWidth: 1440,
      innerHeight: 900,
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
      getComputedStyle: () => ({ overflowY: 'visible', flexDirection: 'column' }),
      [htCdp.BINDING_NAME]: (raw) => {
        store.applyThemeAction(JSON.parse(raw), { themePath: targetThemePath, env: isoEnv });
      },
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    const ctx = vm.createContext(sandbox);
    const { script } = htCdp.buildInjectionSource(themeState);
    vm.runInContext(script, ctx, { filename: 'harness-theme-injected.js' });
    return { sandbox, navEls, lsMap };
  }

  const sampleNav = [
    { tid: 'automations-button', label: '自动化' },
    { tid: 'plugins-button', label: '插件' },
    { tid: 'plugin-sidebar-mcp-app-item', label: 'CEO 中控' },
    { tid: 'plugin-sidebar-mcp-app-item', label: '人格工坊' },
  ];

  // 会话 1（旧端口）：隐藏「自动化」与「人格工坊」
  const win1 = bootSimulatedWindow(store.readThemeState({ themePath, env: isoEnv }), sampleNav);
  win1.sandbox.__harnessTheme.setSidebarItemVisible('automations-button', false);
  win1.sandbox.__harnessTheme.setSidebarItemVisible('text:人格工坊', false);

  const savedDisk = store.readThemeState({ themePath, env: isoEnv });
  assert.ok(savedDisk.hiddenNavItems.includes('automations-button'));
  assert.ok(savedDisk.hiddenNavItems.includes('text:自动化'));
  assert.ok(savedDisk.hiddenNavItems.includes('text:人格工坊'));

  // 会话 2（模拟重启换新端口：全新空 localStorage，sidecar 从磁盘 theme.json 重新注入）
  const win2 = bootSimulatedWindow(store.readThemeState({ themePath, env: isoEnv }), sampleNav, {});
  const items2 = win2.sandbox.__harnessTheme.getSidebarItems();
  assert.equal(items2.find((x) => x.label === '自动化').visible, false);
  assert.equal(items2.find((x) => x.label === '人格工坊').visible, false);
  assert.equal(items2.find((x) => x.label === 'CEO 中控').visible, true);
  assert.equal(win2.navEls[0].getAttribute('data-ht-nav-hidden'), '1');
  assert.equal(win2.navEls[3].getAttribute('data-ht-nav-hidden'), '1');
  assert.equal(win2.navEls[2].getAttribute('data-ht-nav-hidden'), null);

  // 通过单 key 恢复「自动化」可见，必须同步清理 text:自动化 双键
  win2.sandbox.__harnessTheme.setSidebarItemVisible('automations-button', true);
  const afterRestore = store.readThemeState({ themePath, env: isoEnv });
  assert.equal(afterRestore.hiddenNavItems.includes('automations-button'), false);
  assert.equal(afterRestore.hiddenNavItems.includes('text:自动化'), false);
  assert.equal(afterRestore.hiddenNavItems.includes('text:人格工坊'), true);

  // 会话 3（测试旧版本 localStorage 一次性无损迁移到空磁盘）
  const themePathMig = path.join(tmp, 'theme-mig.json');
  const win3 = bootSimulatedWindow(store.readThemeState({ themePath: themePathMig, env: isoEnv }), sampleNav, {
    harness_theme_hidden_nav_v1: JSON.stringify(['plugins-button', 'text:插件']),
  }, themePathMig);
  assert.equal(win3.sandbox.__harnessTheme.getSidebarItems().find((x) => x.label === '插件').visible, false);
  assert.deepEqual(Array.from(win3.sandbox.HarnessThemeBus.getHiddenNav()), ['plugins-button', 'text:插件']);
  assert.deepEqual(store.readThemeState({ themePath: themePathMig, env: isoEnv }).hiddenNavItems, ['plugins-button', 'text:插件']);

  fs.rmSync(tmp, { recursive: true, force: true });
});
