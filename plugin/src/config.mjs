// Harness Studio — Unified Config & Starter Workspace Manager (Node >= 22, zero dependencies)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, '..', '..');
export const CATALOG_PATH = path.join(REPO_ROOT, 'config', 'catalog.json');
export const STARTER_TEMPLATE_DIR = path.join(REPO_ROOT, 'templates', 'starter-workspace');

export function resolveStudioHome(env = process.env) {
  const custom = String(env.HARNESS_STUDIO_HOME || '').trim();
  if (custom) return expandHome(custom);
  return path.join(os.homedir(), '.harness-studio');
}

export function resolveConfigPath(env = process.env) {
  return path.join(resolveStudioHome(env), 'config.json');
}

export function expandHome(p) {
  const raw = String(p || '').trim();
  if (!raw) return '';
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return path.join(os.homedir(), raw.slice(2));
  }
  return path.resolve(raw);
}

export function existingWorkspace(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!path.isAbsolute(raw) && raw !== '~' && !raw.startsWith('~/') && !raw.startsWith('~\\')) {
    throw new Error('请输入已有文件夹的绝对路径');
  }
  const dir = expandHome(raw);
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error('请选择已有文件夹');
  fs.accessSync(dir, fs.constants.R_OK | fs.constants.X_OK);
  return fs.realpathSync(dir);
}

export function projectFolders() {
  const projects = path.join(os.homedir(), '.gemini', 'config', 'projects');
  const result = new Map();
  let files;
  try { files = fs.readdirSync(projects); } catch { return []; }
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    let resources;
    try {
      resources = JSON.parse(fs.readFileSync(path.join(projects, file), 'utf8'))?.projectResources?.resources;
    } catch { continue; }
    if (!Array.isArray(resources)) continue;
    for (const item of resources) {
      for (const uri of [item?.folderUri, item?.gitFolder?.folderUri]) {
        if (typeof uri !== 'string') continue;
        try {
          const dir = existingWorkspace(uri.startsWith('file:') ? fileURLToPath(uri) : uri);
          const markers = [];
          if (fs.statSync(path.join(dir, 'AGENTS.md'), { throwIfNoEntry: false })?.isFile()) markers.push('AGENTS.md');
          if (fs.statSync(path.join(dir, '06_Agents'), { throwIfNoEntry: false })?.isDirectory()) markers.push('06_Agents/');
          result.set(dir, { dir, markers });
        } catch { /* Skip removed, inaccessible and non-local resources independently. */ }
      }
    }
  }
  return [...result.values()].sort((a, b) => b.markers.length - a.markers.length || a.dir.localeCompare(b.dir));
}

export function loadCatalog() {
  const raw = fs.readFileSync(CATALOG_PATH, 'utf8');
  return JSON.parse(raw);
}

export function getDefaultConfig(env = process.env) {
  const catalog = loadCatalog();
  const studioHome = resolveStudioHome(env);
  const defaultWorkspace = String(env.HARNESS_WORKSPACE_DIR || '').trim()
    ? expandHome(env.HARNESS_WORKSPACE_DIR)
    : path.join(studioHome, 'workspace');

  const enabledModules = {};
  for (const mod of catalog.modules) {
    enabledModules[mod.id] = Boolean(mod.defaultEnabled);
  }

  return {
    schemaVersion: 1,
    repoRoot: REPO_ROOT,
    workspaceDir: defaultWorkspace,
    pythonPath: '',
    userName: String(env.HARNESS_USER_NAME || '你').trim() || '你',
    assistantName: String(env.HARNESS_ASSISTANT_NAME || '助手').trim() || '助手',
    onboardingCompleted: false,
    autoSkipLegacyConflicts: true,
    enabledModules,
    updatedAt: new Date().toISOString(),
  };
}

export function loadConfig(env = process.env) {
  const defaults = getDefaultConfig(env);
  const cfgPath = resolveConfigPath(env);
  if (!fs.existsSync(cfgPath)) {
    return defaults;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const mergedEnabled = { ...defaults.enabledModules, ...(parsed.enabledModules || {}) };
    return {
      ...defaults,
      ...parsed,
      repoRoot: REPO_ROOT,
      enabledModules: mergedEnabled,
    };
  } catch {
    return defaults;
  }
}

export function saveConfig(nextCfg, env = process.env) {
  const studioHome = resolveStudioHome(env);
  fs.mkdirSync(studioHome, { recursive: true });
  const current = loadConfig(env);
  const merged = {
    ...current,
    ...nextCfg,
    repoRoot: REPO_ROOT,
    enabledModules: {
      ...current.enabledModules,
      ...(nextCfg.enabledModules || {}),
    },
    updatedAt: new Date().toISOString(),
  };
  if (merged.workspaceDir) {
    merged.workspaceDir = expandHome(merged.workspaceDir);
  }
  if (typeof merged.pythonPath === 'string') {
    const rawPy = merged.pythonPath.trim();
    merged.pythonPath = rawPy && (rawPy === '~' || rawPy.includes('/') || rawPy.includes('\\'))
      ? expandHome(rawPy)
      : rawPy;
  }
  const cfgPath = resolveConfigPath(env);
  const tmpPath = `${cfgPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, cfgPath);
  return merged;
}

function copyDirNoOverwrite(srcDir, dstDir, createdFiles) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirNoOverwrite(srcPath, dstPath, createdFiles);
    } else if (!fs.existsSync(dstPath)) {
      fs.copyFileSync(srcPath, dstPath);
      createdFiles.push(dstPath);
    }
  }
}

export function initStarterWorkspace(targetDir, env = process.env) {
  const resolved = expandHome(targetDir || loadConfig(env).workspaceDir);
  if (!resolved) {
    throw new Error('请提供有效的工作区路径');
  }
  const createdFiles = [];
  fs.mkdirSync(resolved, { recursive: true });
  if (fs.existsSync(STARTER_TEMPLATE_DIR)) {
    copyDirNoOverwrite(STARTER_TEMPLATE_DIR, resolved, createdFiles);
  }
  // Ensure core folders exist even if empty
  for (const sub of ['00_Inbox', '01_Projects', '06_Agents']) {
    fs.mkdirSync(path.join(resolved, sub), { recursive: true });
  }
  const updatedConfig = saveConfig({ workspaceDir: resolved }, env);
  return {
    ok: true,
    workspaceDir: resolved,
    createdCount: createdFiles.length,
    createdFiles: createdFiles.map((f) => path.relative(resolved, f)),
    config: updatedConfig,
  };
}
