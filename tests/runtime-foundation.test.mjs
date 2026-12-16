import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildPythonCandidates,
  resolvePythonBinary,
  sanitizeDisplayPath,
} from '../shared/runtime/python-resolver.mjs';
import {
  probeModuleHealth,
  runDoctor,
} from '../plugin/src/doctor.mjs';
import {
  buildLaunchCommand,
  launchAntigravity,
  parseLaunchPort,
  planLaunch,
  resolveAntigravityApp,
} from '../plugin/src/launcher.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_PATH = path.join(REPO_ROOT, 'tools', 'cli.mjs');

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

test('python-resolver skips Python 3.9 and auto-discovers highest uv Python 3.12+', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-py-uv-'));
  try {
    const uv311 = path.join(tmpHome, '.local', 'share', 'uv', 'python', 'cpython-3.11.8-macos-aarch64-none', 'bin', 'python3');
    const uv312 = path.join(tmpHome, '.local', 'share', 'uv', 'python', 'cpython-3.12.12-macos-aarch64-none', 'bin', 'python3');
    fs.mkdirSync(path.dirname(uv311), { recursive: true });
    fs.mkdirSync(path.dirname(uv312), { recursive: true });
    fs.writeFileSync(uv311, '', 'utf8');
    fs.writeFileSync(uv312, '', 'utf8');

    const cands = buildPythonCandidates({ homeDir: tmpHome, platform: 'darwin', env: {} });
    const uvOrder = cands.filter((c) => c.source === 'uv').map((c) => c.executable);
    assert.deepEqual(uvOrder, [uv312, uv311]);

    const res = resolvePythonBinary({
      homeDir: tmpHome,
      platform: 'darwin',
      env: {},
      candidates: [
        { executable: 'python3', source: 'path' },
        { executable: uv312, source: 'uv' },
      ],
      probe: (exe) => {
        if (exe === 'python3') return { ok: true, version: 'Python 3.9.6', executable: '/usr/bin/python3', major: 3, minor: 9, patch: 6 };
        if (exe === uv312) return { ok: true, version: 'Python 3.12.12', executable: uv312, major: 3, minor: 12, patch: 12 };
        return { ok: false, version: '', executable: exe, major: 0, minor: 0, patch: 0 };
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.executable, uv312);
    assert.equal(res.source, 'uv');
    assert.equal(res.version, 'Python 3.12.12');
    assert.match(res.displayPath, /^~[\\/]\.local[\\/]share[\\/]uv[\\/]/, `expected sanitized path, got ${res.displayPath}`);
    assert.equal(res.fallbackFound?.version, 'Python 3.9.6');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('python-resolver prioritizes HARNESS_PYTHON_PATH over configuredPath and sanitizes paths cross-platform', () => {
  const cands = buildPythonCandidates({
    configuredPath: '/cfg/bin/python3.12',
    env: { HARNESS_PYTHON_PATH: '/env/bin/python3.13' },
    platform: 'darwin',
  });
  assert.equal(cands[0].source, 'env');
  assert.equal(cands[0].executable, '/env/bin/python3.13');
  assert.equal(cands[1].source, 'config');
  assert.equal(cands[1].executable, '/cfg/bin/python3.12');

  assert.equal(sanitizeDisplayPath('/opt/hs-home/foo', '/opt/hs-home/', 'darwin'), '~/foo');
  assert.equal(sanitizeDisplayPath('/opt/hs-home-2/foo', '/opt/hs-home', 'darwin'), '/opt/hs-home-2/foo');
  assert.equal(sanitizeDisplayPath('D:\\Work\\Demo\\bin\\python.exe', 'd:\\work\\demo\\', 'win32'), '~\\bin\\python.exe');

  // uv discovery supports UV_PYTHON_INSTALL_DIR and Windows APPDATA\uv\python
  const tmpUv = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-uv-win-'));
  try {
    const appData = path.join(tmpUv, 'AppData', 'Roaming');
    const winPy = path.join(appData, 'uv', 'python', 'cpython-3.12.9-windows-x86_64-none', 'python.exe');
    fs.mkdirSync(path.dirname(winPy), { recursive: true });
    fs.writeFileSync(winPy, '', 'utf8');
    const winCands = buildPythonCandidates({ homeDir: tmpUv, platform: 'win32', env: { APPDATA: appData } });
    assert.ok(winCands.some((c) => c.source === 'uv' && c.executable === winPy));
  } finally {
    fs.rmSync(tmpUv, { recursive: true, force: true });
  }

  const onlyOld = resolvePythonBinary({
    candidates: [{ executable: 'python3', source: 'path' }],
    probe: () => ({ ok: true, version: 'Python 3.9.6', executable: '/usr/bin/python3', major: 3, minor: 9, patch: 6 }),
  });
  assert.equal(onlyOld.ok, false);
  assert.equal(onlyOld.executable, null);
  assert.equal(onlyOld.fallbackFound?.version, 'Python 3.9.6');
});

test('probeModuleHealth verifies service identity, avoids token query/bearer leaks, and rejects stale api.json on foreign ok:true servers', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-mod-health-'));
  const token = 'secret-test-token-123456';
  const dataDir = path.join(tmpHome, '.role-manager');
  fs.mkdirSync(dataDir, { recursive: true });

  const capturedOkReqs = [];
  // 1) Authentic module matching single header token + service id
  const { server: okSrv, port: okPort } = await startTempServer((req, res) => {
    capturedOkReqs.push({ url: req.url, headers: { ...req.headers } });
    if (req.headers['x-role-token'] !== token) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'role-manager' }));
  });

  // 2) Foreign HTTP server returning HTML
  const { server: foreignHtmlSrv, port: foreignHtmlPort } = await startTempServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><body>Directory listing</body></html>');
  });

  // 3) Foreign JSON server returning {"ok": true} WITHOUT "service" while stale api.json points to a different port
  const capturedForeignReqs = [];
  const { server: foreignJsonSrv, port: foreignJsonPort } = await startTempServer((req, res) => {
    capturedForeignReqs.push({ url: req.url, headers: { ...req.headers } });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });

  // 4) Wrong Harness module on the port
  const { server: wrongSvcSrv, port: wrongSvcPort } = await startTempServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'tiny-inbox' }));
  });

  fs.writeFileSync(path.join(dataDir, 'api.json'), JSON.stringify({ port: okPort, token }), 'utf8');

  try {
    const rOk = await probeModuleHealth(
      { id: 'role-manager', port: okPort, dataDir: '~/.role-manager', backend: { healthPath: '/api/health' } },
      { homeDir: tmpHome },
    );
    assert.equal(rOk.state, 'online');
    assert.equal(rOk.verified, true);
    assert.equal(rOk.service, 'role-manager');
    assert.equal(capturedOkReqs.length, 1);
    assert.equal(capturedOkReqs[0].url, '/api/health');
    assert.equal(capturedOkReqs[0].headers.authorization, undefined);
    assert.equal(capturedOkReqs[0].headers['x-role-token'], token);
    assert.equal(capturedOkReqs[0].headers['x-inbox-token'], undefined);

    // Foreign HTML server on mod.port while api.json points elsewhere: first falls back or marks occupied
    fs.writeFileSync(path.join(dataDir, 'api.json'), JSON.stringify({ port: foreignHtmlPort, token }), 'utf8');
    const rForeignHtml = await probeModuleHealth(
      { id: 'role-manager', port: foreignHtmlPort, dataDir: '~/.role-manager', backend: { healthPath: '/api/health' } },
      { homeDir: tmpHome },
    );
    assert.equal(rForeignHtml.listening, true);
    assert.equal(rForeignHtml.verified, false);
    assert.equal(rForeignHtml.state, 'occupied');

    // Foreign {"ok": true} server with stale api.json pointing to different port: must NOT send token and must report occupied
    fs.writeFileSync(path.join(dataDir, 'api.json'), JSON.stringify({ port: 19999, token }), 'utf8');
    const rForeignJson = await probeModuleHealth(
      { id: 'role-manager', port: foreignJsonPort, dataDir: '~/.role-manager', backend: { healthPath: '/api/health' } },
      { homeDir: tmpHome },
    );
    assert.equal(rForeignJson.state, 'occupied');
    assert.equal(rForeignJson.verified, false);
    assert.equal(capturedForeignReqs[0].url, '/api/health');
    assert.equal(capturedForeignReqs[0].headers['x-role-token'], undefined);
    assert.equal(capturedForeignReqs[0].headers.authorization, undefined);

    const rWrong = await probeModuleHealth(
      { id: 'role-manager', port: wrongSvcPort, dataDir: '~/.role-manager', backend: { healthPath: '/api/health' } },
      { homeDir: tmpHome },
    );
    assert.equal(rWrong.state, 'occupied');
    assert.equal(rWrong.verified, false);
    assert.equal(rWrong.service, 'tiny-inbox');

    const rStopped = await probeModuleHealth(
      { id: 'role-manager', port: okPort, dataDir: '~/.role-manager', backend: { healthPath: '/api/health' } },
      { homeDir: tmpHome, probePortInUse: async () => false },
    );
    assert.equal(rStopped.state, 'stopped');
    assert.equal(rStopped.listening, false);

    // 5) Fallback to api.json port when defaultPort is occupied by a foreign server (tiny-inbox ephemeral port)
    fs.writeFileSync(path.join(dataDir, 'api.json'), JSON.stringify({ port: okPort, token }), 'utf8');
    const rFallbackOnline = await probeModuleHealth(
      { id: 'role-manager', port: foreignHtmlPort, dataDir: '~/.role-manager', backend: { healthPath: '/api/health' } },
      { homeDir: tmpHome },
    );
    assert.equal(rFallbackOnline.state, 'online');
    assert.equal(rFallbackOnline.verified, true);
    assert.equal(rFallbackOnline.port, okPort);

    // 6) Mid-body TCP reset & oversized streaming response must not crash Node or hang
    const { server: resetSrv, port: resetPort } = await startTempServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '200' });
      res.write('{"ok":');
      res.socket?.destroy();
    });
    const { server: bigSrv, port: bigPort } = await startTempServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('x'.repeat(128 * 1024));
    });
    try {
      const rReset = await probeModuleHealth(
        { id: 'role-manager', port: resetPort, dataDir: '~/.nonexistent-mod', backend: { healthPath: '/api/health' } },
        { homeDir: tmpHome, timeoutMs: 800 },
      );
      assert.equal(rReset.state, 'occupied');
      assert.equal(rReset.verified, false);

      const rBig = await probeModuleHealth(
        { id: 'role-manager', port: bigPort, dataDir: '~/.nonexistent-mod', backend: { healthPath: '/api/health' } },
        { homeDir: tmpHome, timeoutMs: 800 },
      );
      assert.equal(rBig.state, 'occupied');
      assert.equal(rBig.verified, false);
    } finally {
      await closeServer(resetSrv);
      await closeServer(bigSrv);
    }
  } finally {
    await closeServer(okSrv);
    await closeServer(foreignHtmlSrv);
    await closeServer(foreignJsonSrv);
    await closeServer(wrongSvcSrv);
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('runDoctor surfaces sanitized pythonPath and source in report.environment', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-doc-py-'));
  try {
    const fakePy = path.join(tmpDir, '.local', 'share', 'uv', 'python', 'cpython-3.12.12', 'bin', 'python3');
    const report = await runDoctor({
      env: { ...process.env, HARNESS_STUDIO_HOME: path.join(tmpDir, 'studio'), AGY_CDP_PORT: '' },
      homeDir: tmpDir,
      platform: 'darwin',
      resolvePythonBinary: () => ({
        ok: true,
        executable: fakePy,
        displayPath: '~/.local/share/uv/python/cpython-3.12.12/bin/python3',
        version: 'Python 3.12.12',
        major: 3,
        minor: 12,
        source: 'uv',
      }),
      probeCdp: async () => ({ reachable: false, targets: 0, workbenchTargets: 0, error: 'no_port' }),
      detectAntigravityRunning: () => false,
      probePortInUse: async () => false,
    });
    assert.equal(report.checks.find((c) => c.id === 'python3')?.status, 'pass');
    assert.equal(report.environment.pythonSource, 'uv');
    assert.equal(report.environment.pythonPath, '~/.local/share/uv/python/cpython-3.12.12/bin/python3');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('launcher quotes commands, strips ELECTRON_RUN_AS_NODE, probes explicit port, and handles spawn errors safely', async () => {
  assert.equal(parseLaunchPort(''), 0);
  assert.equal(parseLaunchPort('9222'), 9222);
  assert.throws(() => parseLaunchPort('-1'));
  assert.throws(() => parseLaunchPort('70000'));
  assert.throws(() => parseLaunchPort('abc'));

  const macSpaced = buildLaunchCommand({ platform: 'darwin', appPath: '/Applications/My Antigravity.app', port: 0 });
  assert.equal(macSpaced.display, "env -u ELECTRON_RUN_AS_NODE open -a '/Applications/My Antigravity.app' --args --remote-debugging-port=0");

  const winCmd = buildLaunchCommand({ platform: 'win32', appPath: 'C:\\Program Files\\Antigravity\\Antigravity.exe', port: 9222 });
  assert.equal(winCmd.display, 'set ELECTRON_RUN_AS_NODE= && "C:\\Program Files\\Antigravity\\Antigravity.exe" --remote-debugging-port=9222');
  assert.equal(
    resolveAntigravityApp({ platform: 'darwin', homeDir: '/opt/hs-home', env: { ANTIGRAVITY_APP_PATH: '~/Applications/Antigravity.app' } }),
    path.join('/opt/hs-home', 'Applications/Antigravity.app'),
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-launch-'));
  try {
    const portFile = path.join(tmpDir, 'DevToolsActivePort');
    fs.writeFileSync(portFile, '53680\n', 'utf8');

    // 1) Already connected
    const p1 = await planLaunch({
      env: { HARNESS_STUDIO_PORT_FILE: portFile },
      platform: 'darwin',
      skipAppExistsCheck: true,
      probeCdp: async () => ({ reachable: true, targets: 2, workbenchTargets: 1, error: null }),
    });
    assert.equal(p1.action, 'already_connected');
    assert.equal(p1.ok, true);

    // 2) Running without CDP and no --restart -> safe needs_restart
    const p2 = await planLaunch({
      env: { HARNESS_STUDIO_PORT_FILE: path.join(tmpDir, 'missing') },
      platform: 'darwin',
      skipAppExistsCheck: true,
      probeCdp: async () => ({ reachable: false, targets: 0, workbenchTargets: 0, error: 'no_port' }),
      detectAntigravityRunning: () => true,
    });
    assert.equal(p2.action, 'needs_restart');
    assert.equal(p2.ok, false);

    // 3) Restart flow strips ELECTRON_RUN_AS_NODE case-insensitively and polls DevToolsActivePort even with stale AGY_CDP_PORT
    let running = true;
    let launchedEnv = null;
    let launchedCmd = null;
    const probedPorts = [];
    const p3 = await launchAntigravity({
      env: {
        electron_run_as_node: '1',
        AGY_CDP_PORT: '9222',
        HARNESS_STUDIO_PORT_FILE: portFile,
      },
      platform: 'darwin',
      port: 0,
      restart: true,
      skipAppExistsCheck: true,
      waitTimeoutMs: 2000,
      detectAntigravityRunning: () => running,
      quitAntigravity: () => {
        running = false;
        return { ok: true };
      },
      spawnLaunch: async (cmd, spawnEnv) => {
        launchedCmd = cmd;
        launchedEnv = spawnEnv;
      },
      probeCdp: async (port) => {
        if (launchedCmd) probedPorts.push(port);
        return (launchedCmd && port === 53680)
          ? { reachable: true, targets: 1, workbenchTargets: 1, error: null }
          : { reachable: false, targets: 0, workbenchTargets: 0, error: 'ECONNREFUSED' };
      },
    });
    assert.equal(p3.ok, true);
    assert.equal(p3.action, 'launched');
    assert.equal(p3.cdpPort, 53680);
    assert.equal(launchedEnv.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(launchedEnv.electron_run_as_node, undefined);
    assert.ok(launchedCmd.args.includes('--remote-debugging-port=0'));
    assert.ok(probedPorts.includes(53680));

    // 4) Non-darwin missing binary returns structured launch_failed instead of unhandled spawn error crash
    const pMissingBin = await launchAntigravity({
      env: { HARNESS_STUDIO_PORT_FILE: path.join(tmpDir, 'missing-port') },
      platform: 'linux',
      appPath: path.join(tmpDir, 'definitely-does-not-exist-antigravity-bin'),
      waitTimeoutMs: 500,
      detectAntigravityRunning: () => false,
      probeCdp: async () => ({ reachable: false, targets: 0, workbenchTargets: 0, error: 'no_port' }),
    });
    assert.equal(pMissingBin.ok, false);
    assert.equal(pMissingBin.action, 'launch_failed');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI config --python-path and CLI launch validate flags and emit JSON errors cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-cli-rt-'));
  try {
    const fakePy = path.join(tmpDir, 'fake-python3.12');
    const env = {
      ...process.env,
      HARNESS_STUDIO_HOME: path.join(tmpDir, 'studio'),
      HARNESS_STUDIO_PORT_FILE: path.join(tmpDir, 'missing-port'),
      ANTIGRAVITY_APP_PATH: tmpDir,
      AGY_CDP_PORT: '',
    };

    const cfgOut = execFileSync(process.execPath, [CLI_PATH, 'config', '--python-path', fakePy], {
      env,
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(JSON.parse(cfgOut).pythonPath, fakePy);

    // Clear pythonPath via --python-path ""
    const cfgClear = execFileSync(process.execPath, [CLI_PATH, 'config', '--python-path', ''], {
      env,
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(JSON.parse(cfgClear).pythonPath, '');

    // Missing value before next flag must fail instead of saving '--user-name'
    assert.throws(() => {
      execFileSync(process.execPath, [CLI_PATH, 'config', '--python-path', '--user-name', 'Alice'], {
        env,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 10000,
      });
    });

    // Missing --port value with --json must emit structured JSON error to stdout
    let portErrJson = null;
    try {
      execFileSync(process.execPath, [CLI_PATH, 'launch', '--port', '--json'], {
        env,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 10000,
      });
      assert.fail('expected launch --port --json to exit non-zero');
    } catch (err) {
      portErrJson = JSON.parse(err.stdout);
    }
    assert.equal(portErrJson.ok, false);
    assert.equal(portErrJson.action, 'invalid_args');

    // Unknown/mistyped flags in launch and config must fail instead of silently running
    let typoLaunchErr = null;
    try {
      execFileSync(process.execPath, [CLI_PATH, 'launch', '--dryrun', '--json'], {
        env,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 10000,
      });
      assert.fail('expected launch --dryrun --json to fail');
    } catch (err) {
      typoLaunchErr = JSON.parse(err.stdout);
    }
    assert.equal(typoLaunchErr.ok, false);
    assert.equal(typoLaunchErr.action, 'invalid_args');

    assert.throws(() => {
      execFileSync(process.execPath, [CLI_PATH, 'config', '--pythonpath', fakePy], {
        env,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 10000,
      });
    });

    // Dry-run launch with --json (tolerates host running Antigravity without CDP -> needs_restart)
    let parsedLaunch = null;
    try {
      const launchRes = execFileSync(process.execPath, [CLI_PATH, 'launch', '--dry-run', '--json'], {
        env,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 10000,
      });
      parsedLaunch = JSON.parse(launchRes);
      assert.equal(parsedLaunch.dryRun, true);
      assert.match(parsedLaunch.launchCmd.display, /--remote-debugging-port=0/);
    } catch (err) {
      parsedLaunch = JSON.parse(err.stdout);
      assert.equal(parsedLaunch.dryRun, true);
      assert.equal(parsedLaunch.action, 'needs_restart');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
