// Harness Studio — Unified Orchestrator Sidecar Daemon (Node >= 22, zero dependencies)
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import {
  existingWorkspace,
  projectFolders,
  initStarterWorkspace,
  loadCatalog,
  loadConfig,
  REPO_ROOT,
  resolveConfigPath,
  resolveStudioHome,
  saveConfig,
} from '../../src/config.mjs';
import {
  detectLegacyPluginConflicts,
  exportFeedbackFile,
  formatDiagnosticMarkdown,
  formatFeedbackBundleMarkdown,
  runDoctor,
} from '../../src/doctor.mjs';
import { checkUpdate, getLocalVersionInfo, performUpdate } from '../../src/updater.mjs';
import { resolvePythonBinary } from '../../../shared/runtime/python-resolver.mjs';

const require = createRequire(import.meta.url);
const { readActivePort, listWorkbenchTargets, CdpSession } = require('../../src/cdp.cjs');
const themeStore = require('../../../shared/runtime/theme-store.cjs');

const catalog = loadCatalog();
const managedProcs = new Map(); // moduleId -> { backend: ChildProcess|null, sidecar: ChildProcess|null, startedAt: string }
const sessions = new Map(); // wsUrl -> CdpSession
let lastDoctorReport = null;
let shuttingDown = false;

function log(...args) {
  console.log('[harness-studio]', ...args);
}

function buildModuleEnv(cfg) {
  const studioHome = resolveStudioHome();
  return {
    ...process.env,
    HARNESS_STUDIO_HOME: studioHome,
    HARNESS_STUDIO_ROOT: REPO_ROOT,
    HARNESS_WORKSPACE_DIR: cfg.workspaceDir || '',
    HARNESS_USER_NAME: cfg.userName || '你',
    HARNESS_ASSISTANT_NAME: cfg.assistantName || '助手',
    // Legacy module env fallbacks
    ROLE_MANAGER_WORKSPACE: cfg.workspaceDir || '',
    SYSTEM_CONTROL_WORKSPACE: cfg.workspaceDir || '',
    SESSION_HUB_WORKSPACE: cfg.workspaceDir || '',
  };
}

function isProcRunning(proc) {
  return Boolean(proc && proc.exitCode === null && proc.signalCode === null);
}

function getRuntimeSummary() {
  const out = {};
  for (const mod of catalog.modules) {
    const entry = managedProcs.get(mod.id);
    const backendAlive = isProcRunning(entry?.backend);
    const sidecarAlive = isProcRunning(entry?.sidecar);
    out[mod.id] = {
      running: Boolean(entry && (backendAlive || sidecarAlive)),
      backendAlive,
      sidecarAlive,
      startedAt: entry?.startedAt || null,
    };
  }
  return out;
}

function terminateProc(proc, graceMs = 3000) {
  if (!isProcRunning(proc)) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    let killTimer = null;
    let hardTimer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      proc.off('exit', finish);
      proc.off('close', finish);
      if (killTimer) clearTimeout(killTimer);
      if (hardTimer) clearTimeout(hardTimer);
      resolve();
    };
    proc.once('exit', finish);
    proc.once('close', finish);
    try {
      proc.kill('SIGTERM');
    } catch {
      finish();
      return;
    }
    killTimer = setTimeout(() => {
      if (isProcRunning(proc)) {
        try { proc.kill('SIGKILL'); } catch {}
      }
    }, graceMs);
    killTimer.unref?.();
    hardTimer = setTimeout(finish, graceMs + 1000);
    hardTimer.unref?.();
  });
}

function stopModule(moduleId) {
  const entry = managedProcs.get(moduleId);
  if (!entry) return Promise.resolve();
  managedProcs.delete(moduleId);
  return Promise.all([
    terminateProc(entry.sidecar, 3000),
    terminateProc(entry.backend, 3000),
  ]).then(() => {
    log(`stopped module ${moduleId}`);
  });
}

let pythonWarnedMissing = false;

function startModule(mod, cfg, resolvedPyRes = null) {
  if (managedProcs.has(mod.id)) return;
  const env = buildModuleEnv(cfg);
  const entry = { backend: null, sidecar: null, pyBin: null, startedAt: new Date().toISOString() };
  managedProcs.set(mod.id, entry);

  // 1) Start Python backend if declared and supported Python >= 3.10 is available
  if (mod.backend && mod.backend.cli) {
    const cliAbs = path.join(REPO_ROOT, mod.backend.cli);
    if (fs.existsSync(cliAbs)) {
      const pyRes = resolvedPyRes || resolvePythonBinary({ configuredPath: cfg.pythonPath, env });
      if (pyRes && pyRes.ok && pyRes.executable) {
        const pyBin = pyRes.executable;
        entry.pyBin = pyBin;
        if (Array.isArray(mod.backend.initArgs) && mod.backend.initArgs.length > 0) {
          try {
            spawnSync(pyBin, [cliAbs, ...mod.backend.initArgs], {
              env,
              stdio: 'ignore',
              timeout: 8000,
            });
          } catch {}
        }
        const py = spawn(pyBin, [cliAbs, ...mod.backend.serveArgs], {
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        entry.backend = py;
        py.on('error', (err) => {
          log(`[${mod.id}:py] spawn error:`, err?.message || err);
        });
        py.stderr.on('data', (chunk) => {
          const txt = String(chunk).trim();
          if (txt) log(`[${mod.id}:py]`, txt.slice(0, 240));
        });
        py.on('exit', (code) => {
          if (!shuttingDown && managedProcs.get(mod.id) === entry) {
            log(`[${mod.id}:py] exited (${code})`);
          }
        });
      } else if (!pythonWarnedMissing) {
        pythonWarnedMissing = true;
        log('未检测到可用 Python >= 3.10，已跳过 Python 后端启动（请安装 Python >= 3.10 或运行 harness-studio config --python-path 指定解释器）。');
      }
    }
  }

  // 2) Start Node CDP sidecar
  if (mod.sidecar) {
    const sidecarAbs = path.join(REPO_ROOT, mod.sidecar);
    if (fs.existsSync(sidecarAbs)) {
      const nodeProc = spawn(process.execPath, ['--max-old-space-size=96', sidecarAbs], {
        cwd: path.dirname(sidecarAbs),
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      entry.sidecar = nodeProc;
      nodeProc.on('error', (err) => {
        log(`[${mod.id}:node] spawn error:`, err?.message || err);
      });
      nodeProc.stderr.on('data', (chunk) => {
        const txt = String(chunk).trim();
        if (txt) log(`[${mod.id}:node]`, txt.slice(0, 240));
      });
      nodeProc.on('exit', (code) => {
        if (!shuttingDown && managedProcs.get(mod.id) === entry) {
          log(`[${mod.id}:node] exited (${code})`);
        }
      });
    }
  }

  log(`started module ${mod.id}`);
}

let reconcilePromise = null;
let reconcilePending = false;

async function reconcileOnce() {
  if (shuttingDown) return;
  const cfg = loadConfig();
  const conflicts = cfg.autoSkipLegacyConflicts ? detectLegacyPluginConflicts() : [];
  const conflictIds = new Set(conflicts.map((c) => c.moduleId));
  let pyRes = null;

  for (const mod of catalog.modules) {
    if (shuttingDown) return;
    const wantOn = Boolean(cfg.enabledModules?.[mod.id]) && !conflictIds.has(mod.id);
    if (wantOn) {
      const needsPy = Boolean(mod.backend && mod.backend.cli);
      if (needsPy && !pyRes) {
        pyRes = resolvePythonBinary({ configuredPath: cfg.pythonPath, env: buildModuleEnv(cfg) });
        if (pyRes.ok) pythonWarnedMissing = false;
      }
      const existing = managedProcs.get(mod.id);
      const desiredPyBin = needsPy && pyRes?.ok ? pyRes.executable : null;
      if (existing && needsPy && existing.pyBin !== desiredPyBin) {
        log(`restarting module ${mod.id} due to pythonPath change (${existing.pyBin || 'none'} -> ${desiredPyBin || 'none'})`);
        await stopModule(mod.id);
        if (shuttingDown) return;
      }
      startModule(mod, cfg, pyRes);
    } else {
      await stopModule(mod.id);
    }
  }
}

async function reconcileModules() {
  if (shuttingDown) return;
  if (reconcilePromise) {
    reconcilePending = true;
    return reconcilePromise;
  }
  reconcilePromise = (async () => {
    do {
      reconcilePending = false;
      await reconcileOnce();
    } while (reconcilePending && !shuttingDown);
  })().finally(() => {
    reconcilePromise = null;
  });
  return reconcilePromise;
}

async function handleRpc(rawPayload, session) {
  let req;
  try { req = JSON.parse(rawPayload); } catch { return; }
  const { id, action, payload } = req || {};
  let res = { ok: false, error: `未知动作: ${action}` };

  try {
    if (action === 'getState') {
      if (!lastDoctorReport) lastDoctorReport = await runDoctor();
      res = {
        ok: true,
        catalog,
        config: loadConfig(),
        projects: projectFolders(),
        theme: themeStore.readThemeState({ autoPersistMigration: false }),
        doctor: lastDoctorReport,
        runtime: getRuntimeSummary(),
        localVersion: getLocalVersionInfo(),
      };
    } else if (action === 'runDoctor') {
      lastDoctorReport = await runDoctor();
      res = { ok: true, doctor: lastDoctorReport };
    } else if (action === 'applyConfig' || action === 'saveModules') {
      const enabledModules = payload?.enabledModules || {};
      const updates = { enabledModules, onboardingCompleted: true };
      if (payload?.workspaceDir !== undefined) updates.workspaceDir = existingWorkspace(payload.workspaceDir);
      const variant = enabledModules['harness-theme'] === false ? 'original' : payload?.quickSkin;
      let theme = themeStore.readThemeState({ autoPersistMigration: false });
      if (variant === 'original') {
        if (theme.global.enabled) theme = themeStore.disableHostTheme();
      } else if (variant != null) {
        if (!['her', 'spring', 'night'].includes(variant)) throw new Error('未知皮肤');
        theme = themeStore.applyThemeAction({ scope: 'global', global: {
          enabled: true, family: 'suite', variant, appearance: 'auto',
        } });
      }
      const next = saveConfig(updates);
      if (updates.workspaceDir) lastDoctorReport = null;
      await reconcileModules();
      res = { ok: true, config: next, theme, runtime: getRuntimeSummary() };
    } else if (action === 'saveIdentity') {
      const updates = {
        workspaceDir: payload?.workspaceDir,
        userName: payload?.userName,
        assistantName: payload?.assistantName,
      };
      if (typeof payload?.renameModel === 'string') {
        updates.renameModel = payload.renameModel.trim();
      }
      const next = saveConfig(updates);
      lastDoctorReport = await runDoctor();
      res = { ok: true, config: next, doctor: lastDoctorReport };
    } else if (action === 'initWorkspace') {
      const initUpdates = {
        userName: payload?.userName,
        assistantName: payload?.assistantName,
      };
      if (typeof payload?.renameModel === 'string') {
        initUpdates.renameModel = payload.renameModel.trim();
      }
      saveConfig(initUpdates);
      const initRes = initStarterWorkspace(payload?.workspaceDir);
      lastDoctorReport = await runDoctor();
      res = { ...initRes, doctor: lastDoctorReport };
    } else if (action === 'exportDiagnostic') {
      const report = await runDoctor();
      lastDoctorReport = report;
      res = { ok: true, markdown: formatDiagnosticMarkdown(report), report };
    } else if (action === 'exportFeedback') {
      const report = await runDoctor();
      lastDoctorReport = report;
      const opts = {
        category: payload?.category || '体验建议',
        summary: payload?.summary || '',
        detail: payload?.detail || '',
      };
      if (payload?.saveFile) {
        const saved = exportFeedbackFile(report, opts);
        res = { ...saved, report };
      } else {
        res = { ok: true, markdown: formatFeedbackBundleMarkdown(report, opts), report };
      }
    } else if (action === 'checkUpdate') {
      res = checkUpdate();
    } else if (action === 'themeGet') {
      res = { ok: true, theme: themeStore.readThemeState({ autoPersistMigration: false }) };
    } else if (action === 'themeUpdate') {
      res = { ok: true, theme: themeStore.applyThemeAction(payload || {}) };
    } else if (action === 'runUpdate') {
      const upd = performUpdate({ dryRun: Boolean(payload?.dryRun) });
      if (upd.ok && upd.updated && !upd.impact?.needsAppRestart && upd.impact?.affectedModules?.length) {
        try { await reconcileModules(); } catch {}
      }
      res = upd;
    }
  } catch (err) {
    res = { ok: false, error: String(err?.message || err) };
  }

  try {
    await session.evaluate(
      `window.__harnessStudio && window.__harnessStudio.resolveRpc(${JSON.stringify(id)}, ${JSON.stringify(res)});`,
    );
  } catch {}
}

async function pollCdp() {
  if (shuttingDown) return;
  const port = readActivePort();
  if (!port) return;
  let targets = [];
  try {
    targets = await listWorkbenchTargets(port);
  } catch {
    return;
  }

  const cfg = loadConfig();
  let currentHash = '';
  try {
    const clientCode = fs.readFileSync(path.join(REPO_ROOT, 'plugin', 'src', 'client.js'), 'utf8');
    currentHash = crypto.createHash('sha1').update(clientCode).digest('hex').slice(0, 12);
  } catch {}

  for (const t of targets) {
    const wsUrl = t.webSocketDebuggerUrl;
    if (!wsUrl) continue;
    if (sessions.has(wsUrl)) {
      // Survive Cmd+R window reloads and hot-reload client.js edits automatically
      const existingSess = sessions.get(wsUrl);
      try {
        const res = await existingSess.evaluate('(window.__harnessStudio && window.__harnessStudio.codeHash) || ""');
        const loadedHash = String(res?.result?.value || '');
        if (currentHash && loadedHash !== currentHash) {
          await existingSess.attachAndInject({ autoOpenOnboarding: !cfg.onboardingCompleted });
          log(`re-injected client.js (${loadedHash || 'none'} -> ${currentHash}) into ${t.title || wsUrl}`);
        }
      } catch {
        sessions.delete(wsUrl);
        try { existingSess.close(); } catch {}
      }
      continue;
    }
    const sess = new CdpSession(wsUrl, {
      onBindingCalled: (payload, s) => { handleRpc(payload, s); },
      onClose: () => { sessions.delete(wsUrl); },
    });
    sessions.set(wsUrl, sess);
    try {
      await sess.connect();
      await sess.attachAndInject({
        autoOpenOnboarding: !cfg.onboardingCompleted,
      });
      log(`injected onboarding UI into ${t.title || wsUrl}`);
    } catch (err) {
      sessions.delete(wsUrl);
      sess.close();
      log(`CDP attach failed: ${err.message}`);
    }
  }
}

function watchConfigFile() {
  const cfgPath = resolveConfigPath();
  const dir = path.dirname(cfgPath);
  fs.mkdirSync(dir, { recursive: true });
  let debounce = null;
  try {
    fs.watch(dir, (_, filename) => {
      if (filename && filename !== 'config.json') return;
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        lastDoctorReport = null;
        reconcileModules().catch((err) => log('reconcile error:', err?.message || err));
      }, 400);
    });
  } catch {}
}

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  log('shutting down orchestrator and managed modules...');
  for (const id of Array.from(managedProcs.keys())) {
    stopModule(id);
  }
  for (const sess of sessions.values()) {
    sess.close();
  }
  sessions.clear();
  setTimeout(() => process.exit(0), 500);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function boot() {
  log(`starting Harness Studio v${catalog.version} (repo: ${REPO_ROOT})`);
  lastDoctorReport = await runDoctor();
  await reconcileModules();
  watchConfigFile();
  await pollCdp();
  setInterval(pollCdp, 5000);
}

boot().catch((err) => {
  log('fatal error:', err?.message || err);
  process.exit(1);
});
