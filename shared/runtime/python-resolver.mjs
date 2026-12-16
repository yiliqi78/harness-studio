// Harness Studio — Unified Python >= 3.10 Discovery (Node >= 22, zero dependencies)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MIN_PYTHON_MAJOR = 3;
export const MIN_PYTHON_MINOR = 10;

export function sanitizeDisplayPath(p, homeDir = os.homedir(), platform = process.platform) {
  if (!p) return '';
  const s = String(p);
  const rawHome = String(homeDir || '').replace(/[\\/]+$/, '');
  if (!rawHome) return s;
  if (platform === 'win32') {
    const sNorm = s.replace(/\\/g, '/').toLowerCase();
    const hNorm = rawHome.replace(/\\/g, '/').toLowerCase();
    if (sNorm === hNorm) return '~';
    if (sNorm.startsWith(`${hNorm}/`)) {
      return '~' + s.slice(rawHome.length);
    }
    return s;
  }
  if (s === rawHome) return '~';
  if (s.startsWith(`${rawHome}/`)) {
    return '~' + s.slice(rawHome.length);
  }
  return s;
}

export function parsePythonVersion(str) {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(str || ''));
  if (!m) return { major: 0, minor: 0, patch: 0 };
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: m[3] ? Number(m[3]) : 0,
  };
}

export function isSupportedPythonVersion(ver) {
  return ver.major > MIN_PYTHON_MAJOR || (ver.major === MIN_PYTHON_MAJOR && ver.minor >= MIN_PYTHON_MINOR);
}

function defaultProbeExecutable(executable, env = process.env) {
  try {
    const out = execFileSync(
      executable,
      ['-c', 'import sys; print(f"Python {sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}\\n{sys.executable}")'],
      {
        encoding: 'utf8',
        timeout: 3000,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    ).trim();
    const lines = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const version = lines[0] || '';
    const resolvedPath = lines[1] || executable;
    const parsed = parsePythonVersion(version);
    if (parsed.major === 0) return { ok: false, version: '', executable: resolvedPath, ...parsed };
    return {
      ok: true,
      version,
      executable: resolvedPath,
      ...parsed,
    };
  } catch {
    return { ok: false, version: '', executable, major: 0, minor: 0, patch: 0 };
  }
}

function expandHome(raw, homeDir) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === '~') return homeDir;
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(homeDir, s.slice(2));
  return s;
}

function listUvCandidates(homeDir, platform, env = process.env) {
  const roots = [];
  const addRoot = (raw) => {
    const exp = expandHome(raw, homeDir);
    if (exp && !roots.includes(exp)) roots.push(exp);
  };
  if (env.UV_PYTHON_INSTALL_DIR) addRoot(env.UV_PYTHON_INSTALL_DIR);
  if (platform === 'win32') {
    addRoot(path.join(env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'), 'uv', 'python'));
  } else {
    addRoot(path.join(env.XDG_DATA_HOME || path.join(homeDir, '.local', 'share'), 'uv', 'python'));
  }
  addRoot(path.join(homeDir, '.local', 'share', 'uv', 'python'));

  const scored = [];
  for (const uvRoot of roots) {
    let entries;
    try {
      entries = fs.readdirSync(uvRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
      const m = /^cpython-(\d+)\.(\d+)(?:\.(\d+))?/i.exec(ent.name);
      if (!m) continue;
      const major = Number(m[1]);
      const minor = Number(m[2]);
      const patch = m[3] ? Number(m[3]) : 0;
      if (!isSupportedPythonVersion({ major, minor })) continue;
      const binPath = platform === 'win32'
        ? path.join(uvRoot, ent.name, 'python.exe')
        : path.join(uvRoot, ent.name, 'bin', 'python3');
      scored.push({ major, minor, patch, binPath });
    }
  }
  scored.sort((a, b) => b.major - a.major || b.minor - a.minor || b.patch - a.patch);
  return scored.map((s) => s.binPath);
}

function listFrameworkCandidates() {
  const fwRoot = '/Library/Frameworks/Python.framework/Versions';
  let entries;
  try {
    entries = fs.readdirSync(fwRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const scored = [];
  for (const ent of entries) {
    if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
    const m = /^(\d+)\.(\d+)$/.exec(ent.name);
    if (!m) continue;
    const major = Number(m[1]);
    const minor = Number(m[2]);
    if (!isSupportedPythonVersion({ major, minor })) continue;
    scored.push({ major, minor, binPath: path.join(fwRoot, ent.name, 'bin', 'python3') });
  }
  scored.sort((a, b) => b.major - a.major || b.minor - a.minor);
  return scored.map((s) => s.binPath);
}

export function buildPythonCandidates(opts = {}) {
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const homeDir = opts.homeDir || os.homedir();
  const candidates = [];
  const seen = new Set();

  const push = (executable, source, requireFile = false) => {
    const exp = expandHome(executable, homeDir);
    if (!exp || seen.has(exp)) return;
    if (requireFile) {
      try {
        if (!fs.statSync(exp).isFile()) return;
      } catch {
        return;
      }
    }
    seen.add(exp);
    candidates.push({ executable: exp, source });
  };

  if (env.HARNESS_PYTHON_PATH) push(env.HARNESS_PYTHON_PATH, 'env', false);
  if (opts.configuredPath) push(opts.configuredPath, 'config', false);

  const versionedNames = ['python3', 'python3.14', 'python3.13', 'python3.12', 'python3.11', 'python3.10'];
  for (const name of versionedNames) {
    push(name, 'path', false);
  }
  if (platform === 'win32') {
    push('python', 'path', false);
  }

  if (platform !== 'win32') {
    const knownDirs = [
      { dir: '/opt/homebrew/bin', source: 'homebrew' },
      { dir: '/usr/local/bin', source: 'homebrew' },
      { dir: path.join(homeDir, '.local', 'bin'), source: 'local' },
      { dir: path.join(homeDir, '.local', 'share', 'mise', 'shims'), source: 'mise' },
      { dir: path.join(homeDir, '.pyenv', 'shims'), source: 'pyenv' },
    ];
    for (const { dir, source } of knownDirs) {
      for (const name of versionedNames) {
        push(path.join(dir, name), source, true);
      }
    }
  }

  for (const uvBin of listUvCandidates(homeDir, platform, env)) {
    push(uvBin, 'uv', true);
  }
  if (platform === 'darwin') {
    for (const fwBin of listFrameworkCandidates()) {
      push(fwBin, 'framework', true);
    }
  }

  return candidates;
}

export function resolvePythonBinary(opts = {}) {
  const env = opts.env || process.env;
  const homeDir = opts.homeDir || os.homedir();
  const platform = opts.platform || process.platform;
  const probe = typeof opts.probe === 'function' ? opts.probe : defaultProbeExecutable;
  const candidates = Array.isArray(opts.candidates) ? opts.candidates : buildPythonCandidates(opts);

  let fallbackFound = null;
  for (const cand of candidates) {
    const res = probe(cand.executable, env);
    if (!res || !res.ok) continue;
    const resolvedExec = res.executable || cand.executable;
    if (isSupportedPythonVersion(res)) {
      return {
        ok: true,
        executable: resolvedExec,
        displayPath: sanitizeDisplayPath(resolvedExec, homeDir, platform),
        version: res.version,
        major: res.major,
        minor: res.minor,
        patch: res.patch || 0,
        source: cand.source,
        fallbackFound,
      };
    }
    if (!fallbackFound) {
      fallbackFound = {
        executable: resolvedExec,
        displayPath: sanitizeDisplayPath(resolvedExec, homeDir, platform),
        version: res.version,
        major: res.major,
        minor: res.minor,
        source: cand.source,
      };
    }
  }

  return {
    ok: false,
    executable: null,
    displayPath: fallbackFound ? fallbackFound.displayPath : null,
    version: fallbackFound ? fallbackFound.version : null,
    major: fallbackFound ? fallbackFound.major : 0,
    minor: fallbackFound ? fallbackFound.minor : 0,
    patch: 0,
    source: 'none',
    fallbackFound,
  };
}
