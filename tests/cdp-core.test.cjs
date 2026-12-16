'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cdpCore = require('../shared/runtime/cdp-core.cjs');

const REPO_ROOT = path.resolve(__dirname, '..');

function startTempServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

class MockWebSocket extends EventTarget {
  constructor() {
    super();
    this.readyState = WebSocket.OPEN;
    this.sent = [];
    this.closedCalls = 0;
  }

  send(data) {
    this.sent.push(JSON.parse(String(data)));
  }

  close() {
    this.closedCalls += 1;
    this.readyState = WebSocket.CLOSED;
    this.dispatchEvent(new Event('close'));
  }

  emitMessage(obj) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(obj) }));
  }
}

test('cdp-core parseValidPort & createReadActivePort validate strictly and respect env precedence', () => {
  assert.equal(cdpCore.parseValidPort('9222'), 9222);
  assert.equal(cdpCore.parseValidPort('9222abc'), null);
  assert.equal(cdpCore.parseValidPort('0'), null);
  assert.equal(cdpCore.parseValidPort('70000'), null);
  assert.equal(cdpCore.parseValidPort(''), null);

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-cdp-port-'));
  try {
    const modPortFile = path.join(tmpHome, 'mod-port');
    const studioPortFile = path.join(tmpHome, 'studio-port');
    const defaultDir = path.join(tmpHome, 'Library', 'Application Support', 'Antigravity');
    fs.mkdirSync(defaultDir, { recursive: true });
    fs.writeFileSync(modPortFile, '41001\n/devtools/browser/abc\n', 'utf8');
    fs.writeFileSync(studioPortFile, '41002\n', 'utf8');
    fs.writeFileSync(path.join(defaultDir, 'DevToolsActivePort'), '41003\n', 'utf8');

    const readHubPort = cdpCore.createReadActivePort(['SESSION_HUB_PORT_FILE']);

    // 1) AGY_CDP_PORT wins when valid
    assert.equal(readHubPort({ env: { AGY_CDP_PORT: '9333', SESSION_HUB_PORT_FILE: modPortFile }, homeDir: tmpHome, platform: 'darwin' }), 9333);
    // 2) Invalid AGY_CDP_PORT falls back to module-specific port file (with ~ expansion)
    assert.equal(readHubPort({ env: { AGY_CDP_PORT: 'bad', SESSION_HUB_PORT_FILE: '~/mod-port' }, homeDir: tmpHome, platform: 'darwin' }), 41001);
    // 3) Falls back to HARNESS_STUDIO_PORT_FILE
    assert.equal(readHubPort({ env: { HARNESS_STUDIO_PORT_FILE: studioPortFile }, homeDir: tmpHome, platform: 'darwin' }), 41002);
    // 4) Falls back to default platform DevToolsActivePort
    assert.equal(readHubPort({ env: {}, homeDir: tmpHome, platform: 'darwin' }), 41003);
    // 5) Missing file returns null
    assert.equal(readHubPort({ env: {}, homeDir: path.join(tmpHome, 'missing'), platform: 'darwin' }), null);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('cdp-core isWorkbenchTarget filters Antigravity workbenches accurately', () => {
  assert.equal(cdpCore.isWorkbenchTarget({ type: 'page', url: 'vscode-file://vscode-app/workbench.html', title: 'Workspace', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/1' }), true);
  assert.equal(cdpCore.isWorkbenchTarget({ type: 'page', url: 'app://antigravity/index.html', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/2' }), true);
  assert.equal(cdpCore.isWorkbenchTarget({ type: 'page', url: 'http://127.0.0.1:3000/', title: 'Antigravity Workbench', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/3' }), true);

  assert.equal(cdpCore.isWorkbenchTarget({ type: 'page', url: 'devtools://devtools/bundled/inspector.html', title: 'DevTools', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/4' }), false);
  assert.equal(cdpCore.isWorkbenchTarget({ type: 'page', url: 'app://antigravity/launchpad.html', title: 'Launchpad', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/5' }), false);
  assert.equal(cdpCore.isWorkbenchTarget({ type: 'background_page', url: 'app://antigravity/bg.html', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/6' }), false);
  assert.equal(cdpCore.isWorkbenchTarget({ type: 'page', url: 'https://example.com', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/7' }), false);
  assert.equal(cdpCore.isWorkbenchTarget({ type: 'page', url: 'app://antigravity/index.html', title: 'Antigravity' }), false);
});

test('cdp-core listWorkbenchTargets handles normal list, HTTP error, invalid port, and premature socket reset', async () => {
  await assert.rejects(() => cdpCore.listWorkbenchTargets('bad-port'), /Invalid CDP port/);

  const { server: okSrv, port: okPort } = await startTempServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([
      { type: 'page', url: 'vscode-file://vscode-app/workbench.html', title: 'My Project', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/wb' },
      { type: 'page', url: 'devtools://devtools/inspector.html', title: 'DevTools', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/dt' },
    ]));
  });
  const { server: errSrv, port: errPort } = await startTempServer((_req, res) => {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('boom');
  });
  const { server: resetSrv, port: resetPort } = await startTempServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '500' });
    res.write('[{"type":"page"');
    res.socket?.destroy();
  });

  try {
    const targets = await cdpCore.listWorkbenchTargets(okPort, 1500);
    assert.equal(targets.length, 1);
    assert.equal(targets[0].webSocketDebuggerUrl, 'ws://127.0.0.1:9222/wb');

    await assert.rejects(() => cdpCore.listWorkbenchTargets(errPort, 1500), /CDP HTTP 500/);
    await assert.rejects(() => cdpCore.listWorkbenchTargets(resetPort, 1500));
  } finally {
    await closeServer(okSrv);
    await closeServer(errSrv);
    await closeServer(resetSrv);
  }
});

test('cdp-core CdpSession handles RPC, events, raw vs unwrapped evaluate, and close cleanup', async () => {
  // 1) Standard session (raw evaluate)
  const ws1 = new MockWebSocket();
  const s1 = new cdpCore.CdpSession(ws1);
  let bindingPayload = null;
  const handler = (params) => { bindingPayload = params.payload; };
  s1.on('Runtime.bindingCalled', handler);
  ws1.emitMessage({ method: 'Runtime.bindingCalled', params: { payload: 'hello' } });
  assert.equal(bindingPayload, 'hello');
  s1.off('Runtime.bindingCalled', handler);
  ws1.emitMessage({ method: 'Runtime.bindingCalled', params: { payload: 'ignored' } });
  assert.equal(bindingPayload, 'hello');

  const evalP1 = s1.evaluate('1 + 1');
  assert.equal(ws1.sent.length, 1);
  ws1.emitMessage({ id: ws1.sent[0].id, result: { result: { value: 2 } } });
  const rawRes = await evalP1;
  assert.equal(rawRes.result.value, 2);

  // Close rejects pending calls and triggers onClose once
  let closeCount = 0;
  s1.onClose = () => { closeCount += 1; };
  const pendingP = s1.send('Runtime.enable');
  s1.close();
  s1.close();
  await assert.rejects(() => pendingP, /CDP session closed/);
  assert.equal(closeCount, 1);
  await assert.rejects(() => s1.send('Runtime.enable'), /CDP session closed/);

  // 2) Unwrapping session (used by tiny-inbox)
  const UnwrapSession = cdpCore.createCdpSessionClass({ unwrapEvaluate: true });
  const ws2 = new MockWebSocket();
  const s2 = new UnwrapSession(ws2);
  const evalP2 = s2.evaluate('({ hash: "abc", nav: true })');
  ws2.emitMessage({ id: ws2.sent[0].id, result: { result: { value: { hash: 'abc', nav: true } } } });
  assert.deepEqual(await evalP2, { hash: 'abc', nav: true });

  const evalErrP = s2.evaluate('throw new Error("x")');
  ws2.emitMessage({ id: ws2.sent[1].id, result: { exceptionDetails: { text: 'Uncaught Error: x' } } });
  await assert.rejects(() => evalErrP, /Uncaught Error: x/);
});

test('all 8 cdp.cjs connectors delegate to shared/runtime/cdp-core.cjs and preserve exports', () => {
  const connectors = [
    { rel: 'plugin/src/cdp.cjs', exports: ['BINDING_NAME', 'readActivePort', 'listWorkbenchTargets', 'buildInjectSource', 'CdpSession'] },
    { rel: 'modules/daily-session-hub/plugin/src/cdp.cjs', exports: ['BINDING_NAME', 'readActivePort', 'listWorkbenchTargets', 'CdpSession', 'buildInjectionSource'] },
    { rel: 'modules/role-manager/plugin/src/cdp.cjs', exports: ['BINDING_NAME', 'readActivePort', 'listWorkbenchTargets', 'CdpSession', 'buildInjectionSource'] },
    { rel: 'modules/system-control/plugin/src/cdp.cjs', exports: ['BINDING_NAME', 'readActivePort', 'listWorkbenchTargets', 'CdpSession', 'buildInjectionSource'] },
    { rel: 'modules/mind-pack/plugin/src/cdp.cjs', exports: ['BINDING_NAME', 'readActivePort', 'listWorkbenchTargets', 'CdpSession', 'buildInjectionSource'] },
    { rel: 'modules/praise-me/plugin/src/cdp.cjs', exports: ['BINDING_NAME', 'readActivePort', 'listWorkbenchTargets', 'CdpSession', 'buildInjectionSource'] },
    { rel: 'modules/tiny-inbox/plugin/src/cdp.cjs', exports: ['BINDING_NAME', 'CdpSession', 'readActivePort', 'listWorkbenchTargets', 'buildInjectionSource', 'buildRemovalExpression'] },
    { rel: 'modules/harness-theme/plugin/src/cdp.cjs', exports: ['PLUGIN_NAME', 'BINDING_NAME', 'resolveStateDir', 'readActivePort', 'readThemeState', 'readThemeMtimeMs', 'applyThemeAction', 'listWorkbenchTargets', 'CdpSession', 'buildInjectionSource'] },
  ];

  for (const item of connectors) {
    const abs = path.join(REPO_ROOT, item.rel);
    const src = fs.readFileSync(abs, 'utf8');
    assert.match(src, /shared\/runtime\/cdp-core\.cjs/, `${item.rel} must delegate to shared/runtime/cdp-core.cjs`);
    assert.doesNotMatch(src, /function\s+(?:isWorkbenchTarget|listWorkbenchTargets|resolveAppDataDir)\b/, `${item.rel} must not duplicate cdp-core helpers`);

    const mod = require(abs);
    for (const key of item.exports) {
      assert.ok(key in mod && mod[key] !== undefined, `${item.rel} missing export ${key}`);
    }
    assert.equal(mod.listWorkbenchTargets, cdpCore.listWorkbenchTargets, `${item.rel} should share listWorkbenchTargets`);
  }

  // Verify tiny-inbox session unwraps evaluate while standard module session does not
  const tinyCdp = require(path.join(REPO_ROOT, 'modules/tiny-inbox/plugin/src/cdp.cjs'));
  const roleCdp = require(path.join(REPO_ROOT, 'modules/role-manager/plugin/src/cdp.cjs'));
  assert.equal(new tinyCdp.CdpSession(new MockWebSocket()).unwrapEvaluate, true);
  assert.equal(new roleCdp.CdpSession(new MockWebSocket()).unwrapEvaluate, false);
  assert.match(tinyCdp.buildRemovalExpression(), /tiny-inbox-popover-host/);
});
