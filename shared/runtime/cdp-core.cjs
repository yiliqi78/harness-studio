// Harness Studio — Shared Zero-Dependency CDP Core (Node >= 22)
// Single Source of Truth for Antigravity CDP port discovery, workbench target filtering,
// WebSocket RPC session management, and standard module UI injection bundles.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const themeStore = require('./theme-store.cjs');

const MAX_CDP_LIST_BYTES = 4 * 1024 * 1024; // 4 MiB safety cap for /json/list responses
const DEFAULT_PORT_FILE_ENV_KEYS = ['HARNESS_STUDIO_PORT_FILE', 'AGY_PORT_FILE'];

function expandHomePath(raw, homeDir = os.homedir()) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === '~') return homeDir;
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(homeDir, s.slice(2));
  return s;
}

function parseValidPort(raw) {
  const s = String(raw ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const p = Number.parseInt(s, 10);
  return Number.isInteger(p) && p > 0 && p <= 65535 ? p : null;
}

function resolveAppDataDir(platform = process.platform, homeDir = os.homedir(), env = process.env) {
  if (platform === 'darwin') return path.join(homeDir, 'Library', 'Application Support');
  if (platform === 'win32') return env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
  return env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
}

function resolvePortFile(opts = {}) {
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const homeDir = opts.homeDir || os.homedir();
  const keys = Array.isArray(opts.portFileEnvKeys) && opts.portFileEnvKeys.length > 0
    ? opts.portFileEnvKeys
    : DEFAULT_PORT_FILE_ENV_KEYS;

  for (const key of keys) {
    const val = expandHomePath(env[key], homeDir);
    if (val) return path.resolve(val);
  }
  return path.join(resolveAppDataDir(platform, homeDir, env), 'Antigravity', 'DevToolsActivePort');
}

function readActivePort(opts = {}) {
  const env = opts.env || process.env;
  const envPort = parseValidPort(env.AGY_CDP_PORT);
  if (envPort) return envPort;

  const homeDir = opts.homeDir || os.homedir();
  const portFile = opts.portFile
    ? path.resolve(expandHomePath(opts.portFile, homeDir))
    : resolvePortFile({
      env,
      platform: opts.platform || process.platform,
      homeDir,
      portFileEnvKeys: opts.portFileEnvKeys,
    });
  try {
    const lines = fs.readFileSync(portFile, 'utf8')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    return parseValidPort(lines[0]);
  } catch {
    return null;
  }
}

function createReadActivePort(portFileEnvKeys = []) {
  const keys = [];
  for (const k of [...portFileEnvKeys, ...DEFAULT_PORT_FILE_ENV_KEYS]) {
    if (k && !keys.includes(k)) keys.push(k);
  }
  return function readModuleActivePort(opts = {}) {
    return readActivePort({
      ...opts,
      portFileEnvKeys: opts.portFileEnvKeys || keys,
    });
  };
}

function isWorkbenchTarget(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  const url = String(target.url || '').trim();
  const title = String(target.title || '').trim();
  if (!url) return false;
  const low = url.toLowerCase();
  if (
    low.startsWith('devtools://') ||
    low.startsWith('data:') ||
    low.startsWith('blob:') ||
    low.startsWith('about:') ||
    low.startsWith('chrome:') ||
    low.startsWith('chrome-extension:') ||
    low.startsWith('plugin:')
  ) return false;
  if (/^(?:untitled|launchpad)$/i.test(title) || /\/launchpad(?:\.html)?(?:[?#]|$)/i.test(low)) return false;
  if (low.startsWith('app://') || low.startsWith('vscode-file://')) return true;
  if (low.startsWith('file://')) return /antigravity|workbench/i.test(low) || /\bantigravity\b/i.test(title);
  const m = /^(https?):\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/[^?#]*)?(?:[?#]|$)/i.exec(url);
  if (!m) return false;
  if (/\bantigravity\b/i.test(title)) return true;
  if (m[1].toLowerCase() === 'https' && (!title || /^127\.0\.0\.1(?::\d+)?/.test(title))) return true;
  return false;
}

function listWorkbenchTargets(port, timeoutMs = 2000) {
  const validPort = parseValidPort(port);
  if (!validPort) {
    return Promise.reject(new Error(`Invalid CDP port: ${port}`));
  }
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 2000;

  return new Promise((resolve, reject) => {
    let settled = false;
    let req = null;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      if (err) reject(err);
      else resolve(value);
    };

    const hardTimer = setTimeout(() => {
      try { req?.destroy(); } catch {}
      finish(new Error('CDP /json/list timeout'));
    }, effectiveTimeout);
    hardTimer.unref?.();

    try {
      req = http.get(
        { hostname: '127.0.0.1', port: validPort, path: '/json/list', agent: false, timeout: effectiveTimeout },
        (res) => {
          const chunks = [];
          let totalBytes = 0;
          res.on('error', (err) => {
            try { req.destroy(); } catch {}
            finish(err);
          });
          res.on('close', () => {
            if (!res.complete) finish(new Error('CDP /json/list connection closed prematurely'));
          });
          res.on('data', (c) => {
            if (settled) return;
            totalBytes += c.length;
            if (totalBytes > MAX_CDP_LIST_BYTES) {
              try { req.destroy(); } catch {}
              finish(new Error('CDP /json/list response too large'));
              return;
            }
            chunks.push(c);
          });
          res.on('end', () => {
            if (res.statusCode < 200 || res.statusCode >= 300) {
              finish(new Error(`CDP HTTP ${res.statusCode}`));
              return;
            }
            try {
              const list = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              finish(null, Array.isArray(list) ? list.filter(isWorkbenchTarget) : []);
            } catch (err) {
              finish(err);
            }
          });
        },
      );
    } catch (err) {
      finish(err);
      return;
    }

    req.on('timeout', () => {
      try { req.destroy(); } catch {}
      finish(new Error('CDP /json/list timeout'));
    });
    req.on('error', (err) => finish(err));
  });
}

class CdpSession {
  constructor(ws, { unwrapEvaluate = false, defaultSendTimeoutMs = 8000 } = {}) {
    this.ws = ws;
    this.unwrapEvaluate = Boolean(unwrapEvaluate);
    this.defaultSendTimeoutMs = defaultSendTimeoutMs;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
    this.onClose = null;

    ws.addEventListener('message', (evt) => {
      let msg;
      try {
        msg = JSON.parse(String(evt.data));
      } catch {
        return;
      }
      if (msg.method) {
        const handlers = this.listeners.get(msg.method);
        if (handlers) {
          for (const fn of handlers) {
            try { fn(msg.params || {}); } catch {}
          }
        }
        return;
      }
      const entry = msg.id && this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error) || 'CDP RPC error'));
      else entry.resolve(msg.result);
    });

    const onSocketClosed = () => this._markClosed();
    ws.addEventListener('close', onSocketClosed);
    ws.addEventListener('error', onSocketClosed);
  }

  _markClosed() {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('CDP session closed'));
    }
    this.pending.clear();
    if (typeof this.onClose === 'function') {
      try { this.onClose(); } catch {}
    }
  }

  static connect(wsUrl, timeoutMs = 3000, sessionOpts = {}) {
    const Ctor = this;
    const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 3000;
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws;
      try {
        ws = new WebSocket(wsUrl);
      } catch (err) {
        reject(err);
        return;
      }
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch {}
        reject(new Error('CDP WebSocket connect timeout'));
      }, effectiveTimeout);
      timer.unref?.();

      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      };

      ws.addEventListener('open', () => {
        if (settled) {
          try { ws.close(); } catch {}
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(new Ctor(ws, sessionOpts));
      }, { once: true });
      ws.addEventListener('error', () => fail(new Error('CDP WebSocket connect failed')), { once: true });
      ws.addEventListener('close', () => fail(new Error('CDP WebSocket closed before open')), { once: true });
    });
  }

  on(method, fn) {
    if (typeof fn !== 'function') return;
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(fn);
  }

  off(method, fn) {
    const set = this.listeners.get(method);
    if (!set) return;
    set.delete(fn);
    if (set.size === 0) this.listeners.delete(method);
  }

  send(method, params = {}, timeoutMs = this.defaultSendTimeoutMs) {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP session closed'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  async evaluate(expression, opts = {}) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: Boolean(opts.awaitPromise),
      returnByValue: opts.returnByValue !== undefined ? Boolean(opts.returnByValue) : true,
    });
    if (this.unwrapEvaluate) {
      if (res && res.exceptionDetails) {
        throw new Error(res.exceptionDetails.text || 'Runtime.evaluate exception');
      }
      return res && res.result ? res.result.value : undefined;
    }
    return res;
  }

  close() {
    this._markClosed();
    try { this.ws?.close(); } catch {}
  }
}

function createCdpSessionClass(sessionDefaults = {}) {
  return class ConfiguredCdpSession extends CdpSession {
    constructor(ws, opts = {}) {
      super(ws, { ...sessionDefaults, ...opts });
    }
  };
}

function buildModuleInjectionBundle({
  bindingName,
  bootGlobal,
  clientScriptPath,
  coreScriptPath,
  coreStylePath,
  cssField = 'coreCss',
  hashAlgorithm = 'sha1',
  hashLength = 12,
  defaultInitialCounts = {},
  initialCounts,
}) {
  const shared = themeStore.readSharedUiBundle();
  const rawCoreCss = fs.readFileSync(coreStylePath, 'utf8');
  const rawCoreJs = fs.readFileSync(coreScriptPath, 'utf8');
  const clientJs = fs.readFileSync(clientScriptPath, 'utf8');

  const coreCss = [...shared.designCssParts, rawCoreCss, ...shared.themeCssParts].join('\n\n');

  const hash = crypto.createHash(hashAlgorithm);
  for (const part of shared.cssParts) hash.update(part);
  for (const part of shared.jsParts) hash.update(part);
  hash.update(rawCoreCss).update(rawCoreJs).update(clientJs);
  const codeHash = hash.digest('hex').slice(0, hashLength);

  const resolvedCounts = initialCounts !== undefined
    ? (initialCounts || defaultInitialCounts)
    : defaultInitialCounts;

  const boot = {
    binding: bindingName,
    codeHash,
    [cssField]: coreCss,
    themeState: shared.initialThemeState,
    initialCounts: resolvedCounts,
  };

  const script = [
    `window.${bootGlobal} = ${JSON.stringify(boot)};`,
    ...shared.jsParts,
    rawCoreJs,
    clientJs,
  ].join('\n;\n');

  return { script, codeHash };
}

module.exports = {
  MAX_CDP_LIST_BYTES,
  DEFAULT_PORT_FILE_ENV_KEYS,
  expandHomePath,
  parseValidPort,
  resolveAppDataDir,
  resolvePortFile,
  readActivePort,
  createReadActivePort,
  isWorkbenchTarget,
  listWorkbenchTargets,
  CdpSession,
  createCdpSessionClass,
  buildModuleInjectionBundle,
};
