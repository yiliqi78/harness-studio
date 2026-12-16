// Zero-dependency Chrome DevTools Protocol (CDP) connector for tiny-inbox (Node >= 22)
'use strict';

const path = require('node:path');
const cdpCore = require('../../../../shared/runtime/cdp-core.cjs');

const BINDING_NAME = '__tinyInboxRpc';
const CLIENT_SCRIPT_PATH = path.join(__dirname, 'client.js');
const CORE_SCRIPT_PATH = path.join(__dirname, '..', 'ui', 'core.js');
const CORE_STYLE_PATH = path.join(__dirname, '..', 'ui', 'core.css');

const readActivePort = cdpCore.createReadActivePort(['TINY_INBOX_PORT_FILE']);
const CdpSession = cdpCore.createCdpSessionClass({ unwrapEvaluate: true, defaultSendTimeoutMs: 5000 });

// 注入脚本由三部分拼成：ui/core.css（界面样式，作为字符串带进去放进 Shadow DOM）、
// ui/core.js（和独立网页端共用的界面）、src/client.js（Antigravity 宿主里的挂载和通信）。
function buildInjectionSource(initialCounts = null) {
  return cdpCore.buildModuleInjectionBundle({
    bindingName: BINDING_NAME,
    bootGlobal: '__TINY_INBOX_BOOT__',
    clientScriptPath: CLIENT_SCRIPT_PATH,
    coreScriptPath: CORE_SCRIPT_PATH,
    coreStylePath: CORE_STYLE_PATH,
    cssField: 'css',
    hashAlgorithm: 'sha256',
    hashLength: 16,
    defaultInitialCounts: null,
    initialCounts,
  });
}

function buildRemovalExpression() {
  return `(function(){
    if (window.__tinyInbox && typeof window.__tinyInbox.stop === 'function') {
      window.__tinyInbox.stop();
      delete window.__tinyInbox;
    }
    delete window.__TINY_INBOX_BOOT__;
    delete window.TinyInboxCore;
    var s = document.getElementById('tiny-inbox-nav-style');
    if (s) s.remove();
    var nav = document.querySelector('[data-testid="sidebar-nav-item-tiny-inbox"]');
    if (nav) nav.remove();
    var host = document.getElementById('tiny-inbox-popover-host');
    if (host) host.remove();
    return true;
  })();`;
}

module.exports = {
  BINDING_NAME,
  CdpSession,
  readActivePort,
  listWorkbenchTargets: cdpCore.listWorkbenchTargets,
  buildInjectionSource,
  buildRemovalExpression,
};
