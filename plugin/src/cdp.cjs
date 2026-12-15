// Zero-dependency Chrome DevTools Protocol (CDP) connector for Harness Studio Onboarding Center (Node >= 22)
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const BINDING_NAME = '__harnessStudioRpc';
const CLIENT_SCRIPT_PATH = path.join(__dirname, 'client.js');
const themeStore = require('../../shared/runtime/theme-store.cjs');

function resolveAppDataDir(platform = process.platform, homeDir = os.homedir(), env = process.env) {
  if (platform === 'darwin') return path.join(homeDir, 'Library', 'Application Support');
  if (platform === 'win32') return env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
  return env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
}

function resolvePortFile(env = process.env, platform = process.platform, homeDir = os.homedir()) {
  const explicit = String(env.HARNESS_STUDIO_PORT_FILE || env.AGY_PORT_FILE || '').trim();
  if (explicit) return path.resolve(explicit);
  return path.join(resolveAppDataDir(platform, homeDir, env), 'Antigravity', 'DevToolsActivePort');
}

function readActivePort(opts = {}) {
  const env = opts.env || process.env;
  if (env.AGY_CDP_PORT) {
    const p = Number.parseInt(String(env.AGY_CDP_PORT).trim(), 10);
    if (Number.isInteger(p) && p > 0 && p <= 65535) return p;
  }
  const portFile = opts.portFile || resolvePortFile(env, opts.platform, opts.homeDir);
  try {
    const lines = fs.readFileSync(portFile, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const port = Number.parseInt(lines[0], 10);
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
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
  return new Promise((resolve, reject) => {
    const req = http.get(
      { hostname: '127.0.0.1', port: Number(port), path: '/json/list', agent: false, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`CDP /json/list HTTP ${res.statusCode}`));
            return;
          }
          try {
            const list = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve((Array.isArray(list) ? list : []).filter(isWorkbenchTarget));
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on('timeout', () => { req.destroy(); reject(new Error('CDP /json/list timeout')); });
    req.on('error', reject);
  });
}

function buildInjectSource(bootPayload) {
  const clientCode = fs.readFileSync(CLIENT_SCRIPT_PATH, 'utf8');
  const codeHash = crypto.createHash('sha1').update(clientCode).digest('hex').slice(0, 12);
  let themeState = null;
  try {
    themeState = themeStore.readThemeState({ autoPersistMigration: false });
  } catch {}
  const kit = fs.readFileSync(path.join(themeStore.DESIGN_DIR, 'ui-kit.js'), 'utf8');
  const tips = fs.readFileSync(path.join(themeStore.RUNTIME_DIR, 'ui-kit.js'), 'utf8');
  const boot = {
    tipCss: themeStore.readSharedUiBundle().cssParts.join('\n'),
    binding: BINDING_NAME,
    codeHash,
    themeState,
    ...bootPayload,
  };
  return `window.__HARNESS_STUDIO_BOOT__ = ${JSON.stringify(boot)};\n${kit}\n;${tips}\n;${clientCode}`;
}

class CdpSession {
  constructor(wsUrl, { onBindingCalled, onClose, logger } = {}) {
    this.wsUrl = wsUrl;
    this.onBindingCalled = onBindingCalled || (() => {});
    this.onClose = onClose || (() => {});
    this.logger = logger || console;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
  }

  connect(timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error('CDP WebSocket connect timeout'));
      }, timeoutMs);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(this);
      });
      ws.addEventListener('error', (err) => {
        clearTimeout(timer);
        reject(new Error(err?.message || 'CDP WebSocket error'));
      });
      ws.addEventListener('message', (evt) => {
        this._handleMessage(String(evt.data || ''));
      });
      ws.addEventListener('close', () => {
        this.closed = true;
        for (const { reject: rej, timer: t } of this.pending.values()) {
          clearTimeout(t);
          rej(new Error('CDP session closed'));
        }
        this.pending.clear();
        this.onClose();
      });
    });
  }

  _handleMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.id && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else entry.resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.bindingCalled' && msg.params?.name === BINDING_NAME) {
      this.onBindingCalled(msg.params.payload, this);
    }
  }

  send(method, params = {}, timeoutMs = 8000) {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP socket not open'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timeout`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async attachAndInject(bootPayload) {
    await this.send('Runtime.enable');
    await this.send('Runtime.addBinding', { name: BINDING_NAME });
    const expression = buildInjectSource(bootPayload);
    await this.send('Runtime.evaluate', { expression, awaitPromise: false, returnByValue: false });
  }

  async evaluate(expression) {
    return this.send('Runtime.evaluate', { expression, awaitPromise: false, returnByValue: false });
  }

  close() {
    this.closed = true;
    try { this.ws?.close(); } catch {}
  }
}

module.exports = {
  BINDING_NAME,
  readActivePort,
  listWorkbenchTargets,
  buildInjectSource,
  CdpSession,
};
