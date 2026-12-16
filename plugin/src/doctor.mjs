// Harness Studio — Local Antigravity Environment & Compatibility Doctor (Node >= 22)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { loadCatalog, loadConfig, REPO_ROOT, resolveStudioHome } from './config.mjs';
import { resolvePythonBinary, sanitizeDisplayPath } from '../../shared/runtime/python-resolver.mjs';

function sanitizePath(p, homeDir = os.homedir(), platform = process.platform) {
  return sanitizeDisplayPath(p, homeDir, platform);
}

function cmdVersion(cmd, args = ['--version']) {
  try {
    const out = execFileSync(cmd, args, {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    return { ok: true, output: out.split(/\r?\n/)[0] || out };
  } catch {
    return { ok: false, output: '' };
  }
}

function parseMajorMinor(str) {
  const m = /(\d+)\.(\d+)/.exec(String(str || ''));
  if (!m) return { major: 0, minor: 0 };
  return { major: Number(m[1]), minor: Number(m[2]) };
}

function resolveAppDataDir(platform = process.platform, homeDir = os.homedir(), env = process.env) {
  if (platform === 'darwin') return path.join(homeDir, 'Library', 'Application Support');
  if (platform === 'win32') return env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
  return env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
}

function parseValidPort(raw) {
  const s = String(raw ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const p = Number.parseInt(s, 10);
  return Number.isInteger(p) && p > 0 && p <= 65535 ? p : null;
}

function resolvePortFile(env = process.env, platform = process.platform, homeDir = os.homedir()) {
  const explicit = String(env.HARNESS_STUDIO_PORT_FILE || env.AGY_PORT_FILE || '').trim();
  if (explicit) return path.resolve(explicit);
  return path.join(resolveAppDataDir(platform, homeDir, env), 'Antigravity', 'DevToolsActivePort');
}

export function readCdpPortInfo(opts = {}) {
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const homeDir = opts.homeDir || os.homedir();
  const portFile = resolvePortFile(env, platform, homeDir);
  let cdpPort = parseValidPort(env.AGY_CDP_PORT);
  let portSource = cdpPort ? 'env:AGY_CDP_PORT' : '';
  if (!cdpPort && fs.existsSync(portFile)) {
    try {
      const firstLine = fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]?.trim();
      const parsed = parseValidPort(firstLine);
      if (parsed) {
        cdpPort = parsed;
        portSource = sanitizePath(portFile, homeDir, platform);
      }
    } catch {}
  }
  return { portFile, cdpPort, portSource };
}

export function detectAntigravityProcess(platform = process.platform) {
  try {
    if (platform === 'darwin' || platform === 'linux') {
      const pgrepArgs = platform === 'darwin' ? ['-x', 'Antigravity'] : ['-i', '^antigravity'];
      const out = execFileSync('pgrep', pgrepArgs, {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const pids = out.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && s !== String(process.pid));
      return pids.length > 0;
    }
    if (platform === 'win32') {
      const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq Antigravity.exe', '/NH'], {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return /antigravity\.exe/i.test(out);
    }
    return null;
  } catch (err) {
    if (
      err &&
      typeof err.status === 'number' &&
      err.status === 1 &&
      (platform === 'darwin' || platform === 'linux') &&
      !String(err.stderr || '').trim()
    ) {
      return false;
    }
    return null;
  }
}

export function buildCdpGuidance(platform = process.platform, { running = null } = {}) {
  if (platform === 'darwin') {
    const cmd = 'env -u ELECTRON_RUN_AS_NODE open -a /Applications/Antigravity.app --args --remote-debugging-port=0';
    if (running === true) {
      return `请先完全退出 Antigravity（Cmd+Q），再带调试端口重启：${cmd}（使用 0 自动分配空闲端口，可避免与 Chrome 9222 冲突；也可设置环境变量 AGY_CDP_PORT）。`;
    }
    return `请先启动 Antigravity 桌面端；若打开后仍未连通，请带调试端口启动：${cmd}（也可设置环境变量 AGY_CDP_PORT）。`;
  }
  if (running === true) {
    return '请先完全退出 Antigravity，再在启动参数中加入 --remote-debugging-port=0 重新启动（或设置环境变量 AGY_CDP_PORT）。';
  }
  return '确保 Antigravity 桌面端已打开；若长期无法连通，请在启动参数中加入 --remote-debugging-port=0 重新启动（或设置环境变量 AGY_CDP_PORT）。';
}

export function evaluateCdpCheck({ cdpPort, portSource, cdpProbe, antigravityRunning, platform = process.platform }) {
  const cdpOk = Boolean(cdpProbe?.reachable && cdpProbe?.workbenchTargets > 0);
  if (cdpOk) {
    return {
      ok: true,
      status: 'pass',
      detail: `已连通（端口 ${cdpPort}，识别到 ${cdpProbe.workbenchTargets} 个工作台窗口，来源 ${portSource}）`,
      fix: '',
    };
  }

  if (cdpPort && cdpProbe?.reachable) {
    return {
      ok: false,
      status: 'warn',
      detail: `已连通端口 ${cdpPort}（${portSource}），但未发现 Antigravity 工作台窗口（当前页面数 ${cdpProbe.targets ?? 0}）`,
      fix: `请确认 Antigravity 主窗口已完全加载；若该端口被其他应用（如 Chrome）占用，${buildCdpGuidance(platform, { running: antigravityRunning })}`,
    };
  }

  let detail;
  if (cdpPort) {
    const reason = cdpProbe?.error || '未连通';
    const isEnvPort = portSource === 'env:AGY_CDP_PORT';
    if (antigravityRunning === true) {
      detail = isEnvPort
        ? `检测到 Antigravity 桌面端正在运行，但环境变量 AGY_CDP_PORT 指向的端口 ${cdpPort} 无法连通（${reason}），请确认端口配置或本次启动是否已开启远程调试`
        : `检测到 Antigravity 桌面端正在运行，但端口 ${cdpPort}（${portSource}）无法连通（${reason}），可能是本次启动未开启远程调试端口（端口文件为上次残留）`;
    } else if (antigravityRunning === false) {
      detail = isEnvPort
        ? `环境变量 AGY_CDP_PORT 指向端口 ${cdpPort}，但 Antigravity 桌面端当前未运行（${reason}）`
        : `检测到残留端口 ${cdpPort}（${portSource}），但 Antigravity 桌面端当前未运行（${reason}）`;
    } else {
      detail = `检测到端口 ${cdpPort}（${portSource}），但当前未连通（${reason}）`;
    }
  } else if (antigravityRunning === true) {
    detail = '检测到 Antigravity 桌面端正在运行，但未检测到 DevToolsActivePort（未开启远程调试端口，图形面板无法注入）';
  } else if (antigravityRunning === false) {
    detail = '未检测到 DevToolsActivePort（Antigravity 桌面端尚未运行）';
  } else {
    detail = '未检测到 DevToolsActivePort（Antigravity 可能尚未运行，或未开启远程调试端口）';
  }

  return {
    ok: false,
    status: 'warn',
    detail,
    fix: buildCdpGuidance(platform, { running: antigravityRunning }),
  };
}

export function probeCdp(port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const validPort = parseValidPort(port);
    if (!validPort) {
      resolve({ reachable: false, targets: 0, workbenchTargets: 0, error: port ? 'invalid_port' : 'no_port' });
      return;
    }
    let req;
    try {
      req = http.get(
        { hostname: '127.0.0.1', port: validPort, path: '/json/list', timeout: timeoutMs },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            try {
              const list = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              const arr = Array.isArray(list) ? list : [];
              const wb = arr.filter((t) => {
                if (!t || t.type !== 'page' || !t.webSocketDebuggerUrl) return false;
                const u = String(t.url || '').toLowerCase();
                const title = String(t.title || '');
                return (
                  u.startsWith('app://') ||
                  u.startsWith('vscode-file://') ||
                  /\bantigravity\b/i.test(title) ||
                  /antigravity|workbench/i.test(u)
                );
              });
              resolve({ reachable: true, targets: arr.length, workbenchTargets: wb.length, error: null });
            } catch (err) {
              resolve({ reachable: false, targets: 0, workbenchTargets: 0, error: String(err.message || err) });
            }
          });
        },
      );
    } catch (err) {
      resolve({ reachable: false, targets: 0, workbenchTargets: 0, error: err?.code || String(err?.message || err) });
      return;
    }
    req.on('timeout', () => {
      req.destroy();
      resolve({ reachable: false, targets: 0, workbenchTargets: 0, error: 'timeout' });
    });
    req.on('error', (err) => {
      resolve({ reachable: false, targets: 0, workbenchTargets: 0, error: err.code || String(err.message || err) });
    });
  });
}

const MODULE_AUTH_HEADER_MAP = {
  'role-manager': 'X-Role-Token',
  'daily-session-hub': 'X-Hub-Token',
  'system-control': 'X-Harness-Token',
  'tiny-inbox': 'X-Inbox-Token',
  'mind-pack': 'X-Pack-Token',
  'praise-me': 'X-Praise-Token',
};

function expandPathWithHome(raw, homeDir = os.homedir()) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === '~') return homeDir;
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(homeDir, s.slice(2));
  return path.resolve(s);
}

const MODULE_DATA_DIR_ENV_MAP = {
  'role-manager': 'ROLE_MANAGER_DATA_DIR',
  'daily-session-hub': 'SESSION_HUB_DATA_DIR',
  'mind-pack': 'MIND_PACK_DATA_DIR',
  'praise-me': 'PRAISE_ME_DATA_DIR',
};

function readModuleApiInfo(mod, homeDir = os.homedir(), env = process.env) {
  const envKey = MODULE_DATA_DIR_ENV_MAP[mod?.id];
  const rawDir = (envKey && env && env[envKey]) || mod?.dataDir || '';
  const dataDir = expandPathWithHome(rawDir, homeDir);
  if (!dataDir) return null;
  const apiPath = path.join(dataDir, 'api.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(apiPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

const MAX_HEALTH_BODY_BYTES = 65536;

function probeHealthOnPort(mod, targetPort, { apiInfo, apiPort, timeoutMs }) {
  const token = typeof apiInfo?.token === 'string' ? apiInfo.token.trim() : '';
  const authHeader = MODULE_AUTH_HEADER_MAP[mod.id] || '';
  const healthPath = String(mod?.backend?.healthPath || '/api/health');
  const headers = {};
  // Only send the single module-specific X-*-Token header (never query string or Bearer)
  // and only when api.json matches the probed port (prevents leaking tokens to foreign servers).
  if (token && authHeader && (!apiPort || apiPort === targetPort)) {
    headers[authHeader] = token;
  }

  const occupied = (extra = {}) => ({ port: targetPort, listening: true, verified: false, state: 'occupied', service: null, ...extra });

  return new Promise((resolve) => {
    let settled = false;
    let req;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      resolve(result);
    };
    const hardTimer = setTimeout(() => {
      try { req?.destroy(); } catch {}
      finish(occupied());
    }, timeoutMs);
    hardTimer.unref?.();

    try {
      req = http.get(
        { hostname: '127.0.0.1', port: targetPort, path: healthPath, headers, agent: false, timeout: timeoutMs },
        (res) => {
          const chunks = [];
          let totalBytes = 0;
          res.on('error', () => {
            try { req.destroy(); } catch {}
            finish(occupied());
          });
          res.on('close', () => {
            if (!res.complete) finish(occupied());
          });
          res.on('data', (c) => {
            if (settled) return;
            totalBytes += c.length;
            if (totalBytes > MAX_HEALTH_BODY_BYTES) {
              try { req.destroy(); } catch {}
              finish(occupied());
              return;
            }
            chunks.push(c);
          });
          res.on('end', () => {
            if (res.statusCode !== 200) {
              finish(occupied({ httpStatus: res.statusCode }));
              return;
            }
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              if (!body || typeof body !== 'object' || body.ok !== true) {
                finish(occupied());
                return;
              }
              const svc = typeof body.service === 'string' && body.service.trim() ? body.service.trim() : null;
              if (svc !== mod.id) {
                finish(occupied({ service: svc }));
                return;
              }
              finish({ port: targetPort, listening: true, verified: true, state: 'online', service: svc });
            } catch {
              finish(occupied());
            }
          });
        },
      );
    } catch {
      finish(occupied());
      return;
    }
    req.on('timeout', () => {
      try { req.destroy(); } catch {}
      finish(occupied());
    });
    req.on('error', (err) => {
      if (err && err.code === 'ECONNREFUSED') {
        finish({ port: targetPort, listening: false, verified: false, state: 'stopped', service: null });
        return;
      }
      finish(occupied());
    });
  });
}

export async function probeModuleHealth(mod, opts = {}) {
  const defaultPort = parseValidPort(mod?.port);
  if (!defaultPort) {
    return { port: null, listening: false, verified: false, state: 'none', service: null };
  }
  const homeDir = opts.homeDir || os.homedir();
  const env = opts.env || process.env;
  const apiInfo = readModuleApiInfo(mod, homeDir, env);
  const apiPort = parseValidPort(apiInfo?.port);
  const probePortFn = typeof opts.probePortInUse === 'function' ? opts.probePortInUse : probePortInUse;
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 1200;

  const defaultListening = await probePortFn(defaultPort);
  const defaultRes = defaultListening
    ? await probeHealthOnPort(mod, defaultPort, { apiInfo, apiPort, timeoutMs })
    : { port: defaultPort, listening: false, verified: false, state: 'stopped', service: null };

  if (defaultRes.state === 'online') {
    return defaultRes;
  }

  // Fallback to api.json port even when defaultPort is occupied (e.g., tiny-inbox binding ephemeral port)
  if (apiPort && apiPort !== defaultPort) {
    const altListening = await probePortFn(apiPort);
    if (altListening) {
      const altRes = await probeHealthOnPort(mod, apiPort, { apiInfo, apiPort, timeoutMs });
      if (altRes.state === 'online' || !defaultListening) {
        return altRes;
      }
    }
  }

  return defaultRes;
}

function probePortInUse(port, timeoutMs = 600) {
  return new Promise((resolve) => {
    if (!port) {
      resolve(false);
      return;
    }
    const sock = net.createConnection({ host: '127.0.0.1', port: Number(port) });
    let done = false;
    const finish = (inUse) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch {}
      resolve(inUse);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });
}

export function detectLegacyPluginConflicts(env = process.env) {
  const catalog = loadCatalog();
  const pluginsRoot = path.join(os.homedir(), '.gemini', 'config', 'plugins');
  const conflicts = [];
  if (!fs.existsSync(pluginsRoot)) return conflicts;

  for (const mod of catalog.modules) {
    if (!mod.legacyPluginDir) continue;
    const p = path.join(pluginsRoot, mod.legacyPluginDir);
    if (fs.existsSync(p)) {
      let target = '';
      try {
        if (fs.lstatSync(p).isSymbolicLink()) {
          target = sanitizePath(fs.readlinkSync(p));
        }
      } catch {}
      conflicts.push({
        moduleId: mod.id,
        moduleName: mod.name,
        legacyDir: mod.legacyPluginDir,
        kind: 'legacy',
        path: sanitizePath(p),
        symlinkTarget: target,
      });
    }
  }
  return conflicts;
}

export function detectPeerThemePlugins(env = process.env) {
  const catalog = loadCatalog();
  const pluginsRoot = path.join(os.homedir(), '.gemini', 'config', 'plugins');
  const peers = [];
  if (!fs.existsSync(pluginsRoot)) return peers;
  for (const mod of catalog.modules) {
    if (!Array.isArray(mod.peerThemePluginDirs)) continue;
    for (const dir of mod.peerThemePluginDirs) {
      if (!dir) continue;
      const p = path.join(pluginsRoot, dir);
      if (fs.existsSync(p)) {
        peers.push({ dir, path: sanitizePath(p) });
      }
    }
  }
  return peers;
}

export async function runDoctor(opts = {}) {
  const env = opts.env || process.env;
  const catalog = loadCatalog();
  const config = loadConfig(env);
  const checks = [];
  let score = 100;

  // 1. OS & Platform
  const platform = opts.platform || process.platform;
  const arch = process.arch;
  const osSupported = platform === 'darwin' || platform === 'linux' || platform === 'win32';
  checks.push({
    id: 'os',
    title: '操作系统与架构',
    status: platform === 'darwin' ? 'pass' : 'warn',
    weight: 5,
    detail: `${platform} (${arch}) · ${os.release()}`,
    fix: platform === 'darwin'
      ? ''
      : 'macOS 已完整验证；Linux / Windows 支持统一调度器运行，如遇 CDP 路径差异欢迎一键上报诊断包共创。',
  });
  if (!osSupported) score -= 20;
  else if (platform !== 'darwin') score -= 5;

  // 2. Node.js >= 22
  const nodeVer = process.versions.node;
  const nodeMajor = Number.parseInt(nodeVer.split('.')[0], 10) || 0;
  const nodeOk = nodeMajor >= 22;
  checks.push({
    id: 'node',
    title: 'Node.js 运行时（>= 22）',
    status: nodeOk ? 'pass' : 'fail',
    weight: 25,
    detail: `v${nodeVer}`,
    fix: nodeOk ? '' : '请升级 Node.js 到 22+（如 brew install node@22 或 nvm install 22）',
  });
  if (!nodeOk) score -= 25;

  // 3. Python 3 >= 3.10 (auto-detect config / PATH / Homebrew / uv / mise / pyenv)
  const homeDir = opts.homeDir || os.homedir();
  const resolvePyFn = typeof opts.resolvePythonBinary === 'function' ? opts.resolvePythonBinary : resolvePythonBinary;
  const pyInfo = resolvePyFn({ configuredPath: config.pythonPath, env, platform, homeDir });
  const pyOk = Boolean(pyInfo && pyInfo.ok);
  const pyDetail = pyOk
    ? `${pyInfo.version}${pyInfo.displayPath ? `（${pyInfo.source} · ${pyInfo.displayPath}）` : ''}`
    : pyInfo?.fallbackFound?.version
      ? `仅找到 ${pyInfo.fallbackFound.version}（${pyInfo.fallbackFound.displayPath || 'python3'}，需要 >= 3.10）`
      : '未检测到 Python 3.10+';
  checks.push({
    id: 'python3',
    title: 'Python 3 引擎（>= 3.10）',
    status: pyOk ? 'pass' : 'fail',
    weight: 20,
    detail: pyDetail,
    fix: pyOk
      ? ''
      : '6 个核心模块需要 Python 3.10+（macOS 可运行 brew install python@3.12 或 uv python install 3.12，也可用 harness-studio config --python-path <路径> 指定解释器）',
  });
  if (!pyOk) score -= 20;

  // 4. Antigravity plugin root & CLI
  const geminiPluginsDir = path.join(os.homedir(), '.gemini', 'config', 'plugins');
  const geminiExists = fs.existsSync(path.join(os.homedir(), '.gemini'));
  const studioInstalled = fs.existsSync(path.join(geminiPluginsDir, 'harness-studio'));
  const agyInstalled = [path.join(os.homedir(), '.local', 'bin'), ...(env.PATH || '').split(path.delimiter)]
    .some((dir) => {
      if (!dir) return false;
      const bin = path.join(dir, platform === 'win32' ? 'agy.exe' : 'agy');
      try { fs.accessSync(bin, fs.constants.X_OK); return fs.statSync(bin).isFile(); } catch { return false; }
    });
  checks.push({
    id: 'antigravity_home',
    title: 'Antigravity 本地配置目录',
    status: geminiExists ? 'pass' : 'warn',
    weight: 15,
    detail: geminiExists
      ? `已发现 ~/.gemini（套件挂载状态：${studioInstalled ? '已挂载' : '未挂载'}，agy CLI：${agyInstalled ? '已安装' : '未安装'}）`
      : '未发现 ~/.gemini 目录（请先启动一次 Antigravity 客户端）',
    fix: geminiExists ? '' : '请先安装并打开一次 Antigravity 桌面端，再重新运行 ./install.sh',
  });
  if (!geminiExists) score -= 15;

  // 5. CDP / DevToolsActivePort
  const { cdpPort, portSource } = readCdpPortInfo({ env, platform, homeDir });
  const cdpProbeFn = typeof opts.probeCdp === 'function' ? opts.probeCdp : probeCdp;
  const detectRunningFn = typeof opts.detectAntigravityRunning === 'function'
    ? opts.detectAntigravityRunning
    : detectAntigravityProcess;
  const cdpProbe = await cdpProbeFn(cdpPort);
  const cdpOk = Boolean(cdpProbe.reachable && cdpProbe.workbenchTargets > 0);
  const antigravityRunning = cdpOk ? true : detectRunningFn(platform);
  const cdpEval = evaluateCdpCheck({
    cdpPort,
    portSource,
    cdpProbe,
    antigravityRunning,
    platform,
  });
  checks.push({
    id: 'antigravity_cdp',
    title: 'Antigravity 图形面板注入通道（CDP）',
    status: cdpEval.status,
    weight: 20,
    detail: cdpEval.detail,
    fix: cdpEval.fix,
  });
  if (!cdpEval.ok) score -= 15;

  // 6. Workspace & Role Harness Foundation
  const wsDir = config.workspaceDir;
  const wsExists = Boolean(wsDir && fs.existsSync(wsDir));
  const agentsDir = wsExists ? path.join(wsDir, '06_Agents') : '';
  const agentsExists = Boolean(agentsDir && fs.existsSync(agentsDir));
  let roleCount = 0;
  if (agentsExists) {
    try {
      roleCount = fs
        .readdirSync(agentsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('_')).length;
    } catch {}
  }
  checks.push({
    id: 'workspace',
    title: 'Harness 角色工程工作区基座',
    status: wsExists && agentsExists ? 'pass' : 'warn',
    weight: 10,
    detail: wsExists
      ? `${sanitizePath(wsDir)}（06_Agents：${agentsExists ? `已就绪，发现 ${roleCount} 个角色` : '尚未初始化'}）`
      : `尚未创建工作区（默认路径：${sanitizePath(wsDir)}）`,
    fix: wsExists && agentsExists
      ? ''
      : '点击引导向导里的「一键初始化角色基座」或运行 harness-studio init-workspace 即可自动创建标准目录与示例角色。',
  });
  if (!wsExists || !agentsExists) score -= 8;

  // 7. Legacy Standalone Plugins & Deprecated Theme Plugins Check
  const conflicts = detectLegacyPluginConflicts(env);
  const peerThemes = detectPeerThemePlugins(env);
  const peerNote = peerThemes.length > 0
    ? `；检测到已收编的独立旧皮肤插件 ${peerThemes.map((p) => p.dir).join('、')}（建议归档停用以避免重复注入）`
    : '';
  const hasThemeConflict = peerThemes.length > 0;
  const fixes = [];
  if (conflicts.some(c => c.moduleId === 'daily-session-hub')) {
    fixes.push(
      '若旧版「任务管理」与「扩展插件」横向并列，套件内置新版已修复此问题。' +
      '新旧版默认共用 ~/.session-hub/hub.db。请先核对两端的数据目录（可用 SESSION_HUB_DATA_DIR 自定义），确认一致后退出客户端、停止相关服务并备份整个数据目录。' +
      '确认 ~/.gemini/config/plugins/daily-session-hub 是软链后，请在插件目录外归档旧软链，保留目标目录和原数据。重启后启用内置任务管理，核对任务和便签。'
    );
  }
  if (hasThemeConflict) {
    fixes.push('tiny-mochi 与 agy-harness-os 已整合进 Harness Studio 统一主题框架，运行 harness-studio cleanup-legacy-themes --apply 可将其安全归档至 ~/.harness-studio/archived-plugins/。');
  }
  if (conflicts.length && !fixes.length) {
    fixes.push('如需完全切换为 Harness Studio 统一管理，可先停用或移除对应的独立旧插件软链。');
  }
  const skipNote = config.autoSkipLegacyConflicts
    ? '套件跳过内置同名模块，避免重复注入'
    : '自动跳过已关闭，请避免重复注入';
  checks.push({
    id: 'legacy_conflicts',
    title: '已有独立插件冲突检测',
    status: conflicts.length === 0 && !hasThemeConflict ? 'pass' : 'warn',
    weight: 5,
    detail: conflicts.length === 0
      ? (hasThemeConflict
          ? `核心模块无冲突${peerNote}`
          : '无冲突（全新环境，全部模块与主题均由 Harness Studio 统一托管）')
      : `检测到 ${conflicts.length} 个独立版旧插件：${conflicts.map((c) => c.legacyDir).join('、')}（${skipNote}${peerNote}）`,
    fix: fixes.join(' '),
  });

  // 8. Module ports & service identity check (parallelized)
  const probePortFn = typeof opts.probePortInUse === 'function' ? opts.probePortInUse : probePortInUse;
  const probeModFn = typeof opts.probeModuleHealth === 'function' ? opts.probeModuleHealth : probeModuleHealth;
  const portMods = catalog.modules.filter((mod) => Boolean(mod.port));
  const probedEntries = await Promise.all(
    portMods.map(async (mod) => [mod.id, await probeModFn(mod, { homeDir, env, probePortInUse: probePortFn })]),
  );
  const portStatus = Object.fromEntries(probedEntries);

  // 9. Optional ecosystem tools
  const optionalTools = {
    git: cmdVersion('git', ['--version']),
    gh: cmdVersion('gh', ['--version']),
    larkCli: cmdVersion('lark-cli', ['--version']),
    codex: cmdVersion('codex', ['--version']),
  };

  score = Math.max(0, Math.min(100, score));
  const grade = !nodeOk || !pyOk ? 'blocked' : score >= 85 ? 'ready' : 'partial';

  return {
    checkedAt: new Date().toISOString(),
    suiteVersion: catalog.version,
    score,
    grade,
    gradeLabel: grade === 'ready' ? '完全适配' : grade === 'partial' ? '基本适配（可降级或按指引补齐）' : '缺少核心依赖',
    environment: {
      platform,
      arch,
      osRelease: os.release(),
      nodeVersion: nodeVer,
      pythonVersion: pyInfo?.version || null,
      pythonPath: pyInfo?.displayPath || null,
      pythonSource: pyInfo?.source || 'none',
      studioHome: sanitizePath(resolveStudioHome(env)),
      repoRoot: sanitizePath(REPO_ROOT),
      workspaceDir: sanitizePath(wsDir),
      cdpPort: cdpPort || null,
      cdpReachable: cdpProbe.reachable,
      workbenchTargets: cdpProbe.workbenchTargets,
      antigravityRunning,
    },
    checks,
    conflicts,
    peerThemes,
    portStatus,
    optionalTools: Object.fromEntries(
      Object.entries(optionalTools).map(([k, v]) => [k, { ok: v.ok, version: v.output || null }]),
    ),
  };
}

export function formatDiagnosticMarkdown(report) {
  const lines = [
    '### Harness Studio 本地环境诊断包（已自动脱敏）',
    '',
    `- **套件版本**：\`v${report.suiteVersion}\``,
    `- **适配度评分**：\`${report.score}/100\`（${report.gradeLabel}）`,
    `- **系统与架构**：\`${report.environment.platform} / ${report.environment.arch}\` (${report.environment.osRelease})`,
    `- **Node / Python**：Node \`v${report.environment.nodeVersion}\` · Python \`${report.environment.pythonVersion || '未安装'}\``,
    `- **Antigravity CDP**：端口 \`${report.environment.cdpPort || '无'}\` · 连通 \`${report.environment.cdpReachable}\` · 工作台窗口 \`${report.environment.workbenchTargets}\``,
    `- **已有独立插件冲突**：${report.conflicts.length ? report.conflicts.map((c) => `\`${c.legacyDir}\``).join(', ') : '无'}`,
    '',
    '#### 逐项体检结果',
    ...report.checks.map((c) => {
      const icon = c.status === 'pass' ? '✅' : c.status === 'warn' ? '⚠️' : '❌';
      return `- ${icon} **${c.title}**：${c.detail}${c.fix ? `（建议：${c.fix}）` : ''}`;
    }),
    '',
    '<details><summary>完整脱敏 JSON（供开发者排查）</summary>',
    '',
    '```json',
    JSON.stringify(report, null, 2),
    '```',
    '</details>',
  ];
  return lines.join('\n');
}

export function formatFeedbackBundleMarkdown(report, opts = {}) {
  const category = String(opts.category || opts.type || '体验建议').trim() || '体验建议';
  const summary = String(opts.summary || opts.title || '').trim() || '（待补充一句话描述）';
  const detail = String(opts.detail || '').trim() || '（可补充复现步骤、截图说明或期望体验）';
  const now = new Date().toISOString();

  return [
    `# Harness Studio 用户反馈包（免 GitHub 提交）`,
    '',
    `- **反馈类型**：${category}`,
    `- **问题摘要**：${summary}`,
    `- **生成时间**：${now}`,
    '',
    '## 详细说明',
    '',
    detail,
    '',
    '---',
    '',
    formatDiagnosticMarkdown(report),
    '',
  ].join('\n');
}

export function exportFeedbackFile(report, opts = {}, env = process.env) {
  const markdown = formatFeedbackBundleMarkdown(report, opts);
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const defaultFileName = `harness-studio-feedback-${ts}.md`;

  let outPath = String(opts.outPath || '').trim();
  if (outPath) {
    outPath = outPath.startsWith('~/') ? path.join(os.homedir(), outPath.slice(2)) : path.resolve(outPath);
  } else {
    const desktopDir = path.join(os.homedir(), 'Desktop');
    const baseDir = fs.existsSync(desktopDir)
      ? desktopDir
      : path.join(resolveStudioHome(env), 'feedback');
    outPath = path.join(baseDir, defaultFileName);
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, markdown, 'utf8');

  return {
    ok: true,
    filePath: outPath,
    displayPath: sanitizePath(outPath),
    markdown,
  };
}
