// Zero-dependency Chrome DevTools Protocol (CDP) connector for Harness Studio Onboarding Center (Node >= 22)
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const cdpCore = require('../../shared/runtime/cdp-core.cjs');
const themeStore = require('../../shared/runtime/theme-store.cjs');

const BINDING_NAME = '__harnessStudioRpc';
const CLIENT_SCRIPT_PATH = path.join(__dirname, 'client.js');

const readActivePort = cdpCore.createReadActivePort(['HARNESS_STUDIO_PORT_FILE', 'AGY_PORT_FILE']);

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
    this._session = null;
    this.closed = false;
  }

  async connect(timeoutMs = 4000) {
    if (this.closed) throw new Error('CDP session closed');
    const sess = await cdpCore.CdpSession.connect(this.wsUrl, timeoutMs);
    if (this.closed) {
      sess.close();
      throw new Error('CDP session closed');
    }
    this._session = sess;
    sess.on('Runtime.bindingCalled', (params) => {
      if (params && params.name === BINDING_NAME) {
        this.onBindingCalled(params.payload, this);
      }
    });
    sess.onClose = () => {
      if (this.closed) return;
      this.closed = true;
      this.onClose();
    };
    return this;
  }

  send(method, params = {}, timeoutMs = 8000) {
    if (this.closed || !this._session) {
      return Promise.reject(new Error('CDP socket not open'));
    }
    return this._session.send(method, params, timeoutMs);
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
    if (this.closed) return;
    this.closed = true;
    const sess = this._session;
    this._session = null;
    if (sess) {
      sess.onClose = null;
      sess.close();
    }
  }
}

module.exports = {
  BINDING_NAME,
  readActivePort,
  listWorkbenchTargets: cdpCore.listWorkbenchTargets,
  buildInjectSource,
  CdpSession,
};
