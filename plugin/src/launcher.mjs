// Harness Studio — Safe Antigravity CDP Launcher (Node >= 22, zero dependencies)
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  detectAntigravityProcess,
  probeCdp,
  readCdpPortInfo,
} from './doctor.mjs';

function expandHomePath(raw, homeDir) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === '~') return homeDir;
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(homeDir, s.slice(2));
  return s;
}

export function resolveAntigravityApp(opts = {}) {
  const platform = opts.platform || process.platform;
  const homeDir = opts.homeDir || os.homedir();
  const explicit = expandHomePath(opts.appPath || (opts.env || process.env).ANTIGRAVITY_APP_PATH || '', homeDir);
  if (explicit) return explicit;

  if (platform === 'darwin') {
    const candidates = [
      '/Applications/Antigravity.app',
      path.join(homeDir, 'Applications', 'Antigravity.app'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return '/Applications/Antigravity.app';
  }
  if (platform === 'win32') return 'Antigravity.exe';
  return 'antigravity';
}

export function parseLaunchPort(raw) {
  if (raw === undefined || raw === null || raw === '') return 0;
  const s = String(raw).trim();
  if (!/^\d+$/.test(s)) {
    throw new Error(`无效调试端口: ${raw}（请填写 0–65535，0 表示自动分配空闲端口）`);
  }
  const p = Number.parseInt(s, 10);
  if (!Number.isInteger(p) || p < 0 || p > 65535) {
    throw new Error(`调试端口越界: ${raw}（请填写 0–65535）`);
  }
  return p;
}

export function quoteShellArg(arg, platform = process.platform) {
  const s = String(arg ?? '');
  if (!s) return platform === 'win32' ? '""' : "''";
  if (platform === 'win32') {
    return /[\s"&|<>^()]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s;
  }
  return /^[A-Za-z0-9_./:@%+=,-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`;
}

export function buildLaunchCommand({ platform = process.platform, appPath, port = 0 }) {
  const flag = `--remote-debugging-port=${port}`;
  const quotedApp = quoteShellArg(appPath, platform);
  if (platform === 'darwin') {
    return {
      command: 'open',
      args: ['-a', appPath, '--args', flag],
      display: `env -u ELECTRON_RUN_AS_NODE open -a ${quotedApp} --args ${flag}`,
    };
  }
  if (platform === 'win32') {
    return {
      command: appPath,
      args: [flag],
      display: `set ELECTRON_RUN_AS_NODE= && ${quotedApp} ${flag}`,
    };
  }
  return {
    command: appPath,
    args: [flag],
    display: `env -u ELECTRON_RUN_AS_NODE ${quotedApp} ${flag}`,
  };
}

export async function planLaunch(opts = {}) {
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const homeDir = opts.homeDir || os.homedir();
  const port = parseLaunchPort(opts.port);
  const restart = Boolean(opts.restart);
  const appPath = resolveAntigravityApp({ platform, homeDir, env, appPath: opts.appPath });
  const cdpInfo = readCdpPortInfo({ env, platform, homeDir });
  const probeFn = typeof opts.probeCdp === 'function' ? opts.probeCdp : probeCdp;
  const detectFn = typeof opts.detectAntigravityRunning === 'function'
    ? opts.detectAntigravityRunning
    : detectAntigravityProcess;

  const probe = await probeFn(cdpInfo.cdpPort);
  const cdpOk = Boolean(probe?.reachable && probe?.workbenchTargets > 0);
  const running = cdpOk ? true : detectFn(platform);
  const launchCmd = buildLaunchCommand({ platform, appPath, port });

  if (cdpOk && !restart) {
    return {
      action: 'already_connected',
      ok: true,
      cdpPort: cdpInfo.cdpPort,
      workbenchTargets: probe.workbenchTargets,
      running: true,
      launchCmd,
      message: `Antigravity 已在运行且 CDP 通道已连通（端口 ${cdpInfo.cdpPort}，工作台窗口 ${probe.workbenchTargets} 个），无需重启。`,
    };
  }

  if (running === true && !restart) {
    return {
      action: 'needs_restart',
      ok: false,
      cdpPort: cdpInfo.cdpPort,
      workbenchTargets: 0,
      running: true,
      launchCmd,
      message: '检测到 Antigravity 正在运行但未开启远程调试端口；为避免丢失未保存内容，未自动强退。请先退出 Antigravity（Cmd+Q）后重试，或运行 harness-studio launch --restart 优雅重启。',
    };
  }

  if (platform === 'darwin' && !opts.skipAppExistsCheck && !fs.existsSync(appPath)) {
    return {
      action: 'app_not_found',
      ok: false,
      cdpPort: null,
      workbenchTargets: 0,
      running,
      launchCmd,
      message: `未找到 Antigravity 客户端：${appPath}（可通过 ANTIGRAVITY_APP_PATH 指定安装路径）。`,
    };
  }

  return {
    action: running === true && restart ? 'restart_and_launch' : 'launch',
    ok: true,
    cdpPort: cdpInfo.cdpPort,
    workbenchTargets: 0,
    running,
    launchCmd,
    message: running === true && restart
      ? `将优雅退出当前 Antigravity 并以调试端口（--remote-debugging-port=${port}）重新启动。`
      : `将以调试端口（--remote-debugging-port=${port}）启动 Antigravity。`,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultQuitAntigravity(platform) {
  if (platform === 'darwin') {
    try {
      execFileSync('osascript', ['-e', 'tell application "Antigravity" to quit'], {
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { ok: true };
    } catch (err) {
      const stderr = err?.stderr ? String(err.stderr).trim() : '';
      return { ok: false, error: stderr || err?.message || String(err) };
    }
  }
  return { ok: false, unsupported: true };
}

function spawnDetachedChecked(command, args, spawnEnv) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let child;
    try {
      child = spawn(command, args, {
        env: spawnEnv,
        detached: true,
        stdio: 'ignore',
      });
    } catch (err) {
      reject(err);
      return;
    }
    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      try {
        child.unref();
      } catch {}
      resolve();
    });
  });
}

export async function launchAntigravity(opts = {}) {
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const homeDir = opts.homeDir || os.homedir();
  const dryRun = Boolean(opts.dryRun);
  const requestedPort = parseLaunchPort(opts.port);
  const waitTimeoutMs = Number.isFinite(opts.waitTimeoutMs) ? opts.waitTimeoutMs : 8000;
  const detectFn = typeof opts.detectAntigravityRunning === 'function'
    ? opts.detectAntigravityRunning
    : detectAntigravityProcess;
  const probeFn = typeof opts.probeCdp === 'function' ? opts.probeCdp : probeCdp;
  const quitFn = typeof opts.quitAntigravity === 'function' ? opts.quitAntigravity : defaultQuitAntigravity;

  const plan = await planLaunch(opts);
  if (dryRun || plan.action === 'already_connected' || plan.action === 'needs_restart' || plan.action === 'app_not_found') {
    return { ...plan, dryRun };
  }

  if (plan.action === 'restart_and_launch') {
    const quitRes = await quitFn(platform);
    const unsupported = quitRes === false || Boolean(quitRes && typeof quitRes === 'object' && quitRes.unsupported);
    const quitOk = quitRes === true || Boolean(quitRes && typeof quitRes === 'object' && quitRes.ok);
    if (unsupported) {
      return {
        ...plan,
        ok: false,
        action: 'manual_quit_required',
        message: '当前平台不支持自动优雅退出，请手动退出 Antigravity 后运行 harness-studio launch。',
      };
    }
    if (!quitOk) {
      const detail = (quitRes && typeof quitRes === 'object' && quitRes.error) ? `：${quitRes.error}` : '';
      return {
        ...plan,
        ok: false,
        action: 'quit_failed',
        message: `尝试优雅退出 Antigravity 失败${detail}。请手动退出 Antigravity 后再运行 harness-studio launch。`,
      };
    }
    const quitDeadline = Date.now() + 6000;
    while (Date.now() < quitDeadline) {
      if (detectFn(platform) === false) break;
      await sleep(250);
    }
    if (detectFn(platform) === true) {
      return {
        ...plan,
        ok: false,
        action: 'quit_timeout',
        message: 'Antigravity 在 6 秒内未完全退出（可能有未保存弹窗），请确认退出后再运行 harness-studio launch。',
      };
    }
  }

  const spawnEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.toUpperCase() === 'ELECTRON_RUN_AS_NODE') continue;
    spawnEnv[k] = v;
  }

  try {
    if (typeof opts.spawnLaunch === 'function') {
      await opts.spawnLaunch(plan.launchCmd, spawnEnv);
    } else if (platform === 'darwin') {
      execFileSync(plan.launchCmd.command, plan.launchCmd.args, {
        env: spawnEnv,
        timeout: 8000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } else {
      await spawnDetachedChecked(plan.launchCmd.command, plan.launchCmd.args, spawnEnv);
    }
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : '';
    const detail = stderr || err?.message || String(err);
    return {
      ...plan,
      ok: false,
      action: 'launch_failed',
      message: `启动 Antigravity 失败：${detail}`,
    };
  }

  const deadline = Date.now() + waitTimeoutMs;
  const envWithoutCdpPort = { ...env, AGY_CDP_PORT: '' };
  while (Date.now() < deadline) {
    const info = readCdpPortInfo({ env, platform, homeDir });
    const fileInfo = readCdpPortInfo({ env: envWithoutCdpPort, platform, homeDir });
    const portsToProbe = [];
    if (requestedPort > 0) portsToProbe.push(requestedPort);
    if (info.cdpPort && !portsToProbe.includes(info.cdpPort)) portsToProbe.push(info.cdpPort);
    if (fileInfo.cdpPort && !portsToProbe.includes(fileInfo.cdpPort)) portsToProbe.push(fileInfo.cdpPort);
    for (const candidatePort of portsToProbe) {
      const probe = await probeFn(candidatePort);
      if (probe?.reachable && probe?.workbenchTargets > 0) {
        return {
          ...plan,
          ok: true,
          action: 'launched',
          cdpPort: candidatePort,
          workbenchTargets: probe.workbenchTargets,
          message: `已启动 Antigravity 并连通 CDP（端口 ${candidatePort}，识别到 ${probe.workbenchTargets} 个工作台窗口）。`,
        };
      }
    }
    await sleep(300);
  }

  return {
    ...plan,
    ok: true,
    action: 'launched_pending_cdp',
    cdpPort: null,
    workbenchTargets: 0,
    message: '已触发 Antigravity 启动，但工作台窗口仍在加载中；稍等片刻后运行 harness-studio doctor 核验 CDP 状态。',
  };
}
