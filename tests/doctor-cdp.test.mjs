import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildCdpGuidance,
  evaluateCdpCheck,
  runDoctor,
} from '../plugin/src/doctor.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_PATH = path.join(REPO_ROOT, 'tools', 'cli.mjs');

test('evaluateCdpCheck: connected with workbench targets passes cleanly', () => {
  const res = evaluateCdpCheck({
    cdpPort: 53680,
    portSource: '~/Library/Application Support/Antigravity/DevToolsActivePort',
    cdpProbe: { reachable: true, targets: 3, workbenchTargets: 1, error: null },
    antigravityRunning: true,
    platform: 'darwin',
  });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'pass');
  assert.match(res.detail, /端口 53680/);
  assert.equal(res.fix, '');
});

test('evaluateCdpCheck: running Antigravity without DevToolsActivePort gives explicit CDP guidance (#26)', () => {
  const res = evaluateCdpCheck({
    cdpPort: null,
    portSource: '',
    cdpProbe: { reachable: false, targets: 0, workbenchTargets: 0, error: 'no_port' },
    antigravityRunning: true,
    platform: 'darwin',
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'warn');
  assert.match(res.detail, /Antigravity 桌面端正在运行/);
  assert.match(res.detail, /未开启远程调试端口/);
  assert.doesNotMatch(res.detail, /可能尚未运行/);
  assert.match(res.fix, /env -u ELECTRON_RUN_AS_NODE open -a \/Applications\/Antigravity\.app --args --remote-debugging-port=0/);
});

test('evaluateCdpCheck: stopped Antigravity without DevToolsActivePort distinguishes not running', () => {
  const res = evaluateCdpCheck({
    cdpPort: null,
    portSource: '',
    cdpProbe: { reachable: false, targets: 0, workbenchTargets: 0, error: 'no_port' },
    antigravityRunning: false,
    platform: 'darwin',
  });
  assert.equal(res.ok, false);
  assert.match(res.detail, /尚未运行/);
  assert.match(res.fix, /--remote-debugging-port=0/);
});

test('evaluateCdpCheck: stale DevToolsActivePort while Antigravity is running calls out leftover port file', () => {
  const res = evaluateCdpCheck({
    cdpPort: 59235,
    portSource: '~/Library/Application Support/Antigravity/DevToolsActivePort',
    cdpProbe: { reachable: false, targets: 0, workbenchTargets: 0, error: 'ECONNREFUSED' },
    antigravityRunning: true,
    platform: 'linux',
  });
  assert.equal(res.ok, false);
  assert.match(res.detail, /Antigravity 桌面端正在运行/);
  assert.match(res.detail, /端口 59235/);
  assert.match(res.detail, /上次残留/);
  assert.match(res.fix, /--remote-debugging-port=0/);
  assert.doesNotMatch(res.fix, /\/Applications\/Antigravity\.app/);
});

test('evaluateCdpCheck: reachable port with zero workbench targets warns about port conflict', () => {
  const res = evaluateCdpCheck({
    cdpPort: 9222,
    portSource: 'env:AGY_CDP_PORT',
    cdpProbe: { reachable: true, targets: 4, workbenchTargets: 0, error: null },
    antigravityRunning: true,
    platform: 'darwin',
  });
  assert.equal(res.ok, false);
  assert.match(res.detail, /未发现 Antigravity 工作台窗口/);
  assert.match(res.fix, /Chrome/);
  assert.match(res.fix, /--remote-debugging-port=0/);
});

test('evaluateCdpCheck: unreachable AGY_CDP_PORT does not claim stale port file', () => {
  const res = evaluateCdpCheck({
    cdpPort: 9333,
    portSource: 'env:AGY_CDP_PORT',
    cdpProbe: { reachable: false, targets: 0, workbenchTargets: 0, error: 'ECONNREFUSED' },
    antigravityRunning: true,
    platform: 'darwin',
  });
  assert.equal(res.ok, false);
  assert.match(res.detail, /AGY_CDP_PORT/);
  assert.doesNotMatch(res.detail, /端口文件为上次残留/);
});

test('buildCdpGuidance returns platform-appropriate commands', () => {
  const macRunning = buildCdpGuidance('darwin', { running: true });
  assert.match(macRunning, /Cmd\+Q/);
  assert.match(macRunning, /--remote-debugging-port=0/);
  const linuxRunning = buildCdpGuidance('linux', { running: true });
  assert.match(linuxRunning, /--remote-debugging-port=0/);
  assert.doesNotMatch(linuxRunning, /open -a/);
});

test('runDoctor integrates antigravityRunning detection when CDP is unavailable', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-doctor-cdp-'));
  try {
    const fakePortFile = path.join(tmpDir, 'DevToolsActivePort');
    const report = await runDoctor({
      env: {
        ...process.env,
        HARNESS_STUDIO_HOME: path.join(tmpDir, 'studio'),
        HARNESS_STUDIO_PORT_FILE: fakePortFile,
        AGY_CDP_PORT: '',
      },
      platform: 'darwin',
      probeCdp: async () => ({ reachable: false, targets: 0, workbenchTargets: 0, error: 'no_port' }),
      detectAntigravityRunning: () => true,
      probePortInUse: async () => false,
    });
    assert.equal(report.environment.antigravityRunning, true);
    const cdp = report.checks.find((c) => c.id === 'antigravity_cdp');
    assert.ok(cdp);
    assert.equal(cdp.status, 'warn');
    assert.match(cdp.detail, /Antigravity 桌面端正在运行/);
    assert.match(cdp.fix, /--remote-debugging-port=0/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runDoctor ignores invalid or out-of-range AGY_CDP_PORT and falls back to DevToolsActivePort without throwing', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-doctor-badport-'));
  try {
    const portFile = path.join(tmpDir, 'DevToolsActivePort');
    fs.writeFileSync(portFile, '54321\n/devtools/browser/test\n', 'utf8');
    for (const badEnvPort of ['99999', '-1', 'abc', '9222foo']) {
      let probedPort = null;
      const report = await runDoctor({
        env: {
          ...process.env,
          HARNESS_STUDIO_HOME: path.join(tmpDir, 'studio'),
          HARNESS_STUDIO_PORT_FILE: portFile,
          AGY_CDP_PORT: badEnvPort,
        },
        platform: 'darwin',
        probeCdp: async (port) => {
          probedPort = port;
          return { reachable: true, targets: 1, workbenchTargets: 1, error: null };
        },
        detectAntigravityRunning: () => true,
        probePortInUse: async () => false,
      });
      assert.equal(probedPort, 54321, `AGY_CDP_PORT=${badEnvPort} should fall back to DevToolsActivePort`);
      assert.equal(report.environment.cdpPort, 54321);
      assert.equal(report.checks.find((c) => c.id === 'antigravity_cdp')?.status, 'pass');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runDoctor forwards opts.homeDir when resolving default DevToolsActivePort', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-doctor-homedir-'));
  try {
    const portDir = path.join(tmpDir, 'Library', 'Application Support', 'Antigravity');
    fs.mkdirSync(portDir, { recursive: true });
    fs.writeFileSync(path.join(portDir, 'DevToolsActivePort'), '55555\n', 'utf8');
    let probedPort = null;
    const report = await runDoctor({
      env: {
        ...process.env,
        HARNESS_STUDIO_HOME: path.join(tmpDir, 'studio'),
        HARNESS_STUDIO_PORT_FILE: '',
        AGY_PORT_FILE: '',
        AGY_CDP_PORT: '',
      },
      homeDir: tmpDir,
      platform: 'darwin',
      probeCdp: async (port) => {
        probedPort = port;
        return { reachable: true, targets: 1, workbenchTargets: 1, error: null };
      },
      detectAntigravityRunning: () => true,
      probePortInUse: async () => false,
    });
    assert.equal(probedPort, 55555);
    assert.equal(report.environment.cdpPort, 55555);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI status prints CDP warning hint when DevToolsActivePort is missing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-cli-status-'));
  try {
    const env = {
      ...process.env,
      HARNESS_STUDIO_HOME: path.join(tmpDir, 'studio'),
      HARNESS_STUDIO_PORT_FILE: path.join(tmpDir, 'nonexistent-DevToolsActivePort'),
      AGY_CDP_PORT: '',
    };
    const out = execFileSync(process.execPath, [CLI_PATH, 'status'], {
      env,
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.match(out, /\[提示\] 图形面板通道（CDP）/);
    assert.match(out, /--remote-debugging-port=0/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('doctor 仅在独立任务管理共存时给出迁移指引，并保留旧皮肤建议和原数据', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-doctor-legacy-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const plugins = path.join(home, '.gemini/config/plugins');
  const link = path.join(plugins, 'daily-session-hub');
  const data = path.join(home, 'custom-data');
  const db = path.join(data, 'hub.db');
  fs.mkdirSync(plugins, { recursive: true });
  fs.mkdirSync(data);
  fs.writeFileSync(db, 'original');
  function doctor() {
    return execFileSync(process.execPath, [CLI_PATH, 'doctor'], {
      env: { ...process.env, HOME: home, USERPROFILE: home, HARNESS_STUDIO_HOME: path.join(home, 'studio'),
        SESSION_HUB_DATA_DIR: data, HARNESS_STUDIO_PORT_FILE: path.join(home, 'missing'), AGY_CDP_PORT: '' },
      encoding: 'utf8', timeout: 15000,
    });
  }
  fs.mkdirSync(path.join(plugins, 'role-manager'));
  assert.doesNotMatch(doctor(), /SESSION_HUB_DATA_DIR/);
  fs.symlinkSync(data, link, 'junction');
  const output = doctor();
  for (const hint of ['跳过内置', '「任务管理」与「扩展插件」横向并列', '内置新版已修复',
    '~/.session-hub/hub.db', 'SESSION_HUB_DATA_DIR', '核对', '备份', '归档旧软链']) {
    assert.ok(output.includes(hint), hint);
  }
  assert.ok(!output.includes(data));
  fs.mkdirSync(path.join(plugins, 'tiny-mochi'));
  const combined = doctor();
  assert.match(combined, /cleanup-legacy-themes/);
  assert.match(combined, /SESSION_HUB_DATA_DIR/);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.readFileSync(db, 'utf8'), 'original');
});
