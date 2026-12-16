// Zero-dependency Chrome DevTools Protocol (CDP) connector for Harness Control (Node >= 22)
'use strict';

const path = require('node:path');
const cdpCore = require('../../../../shared/runtime/cdp-core.cjs');

const BINDING_NAME = '__harnessControlRpc';
const CLIENT_SCRIPT_PATH = path.join(__dirname, 'client.js');
const UI_DIR = path.join(__dirname, '..', 'ui');
const CORE_SCRIPT_PATH = path.join(UI_DIR, 'core.js');
const CORE_STYLE_PATH = path.join(UI_DIR, 'core.css');

const readActivePort = cdpCore.createReadActivePort(['HARNESS_CONTROL_PORT_FILE']);

function buildInjectionSource(initialCounts = {}) {
  return cdpCore.buildModuleInjectionBundle({
    bindingName: BINDING_NAME,
    bootGlobal: '__HARNESS_CONTROL_BOOT__',
    clientScriptPath: CLIENT_SCRIPT_PATH,
    coreScriptPath: CORE_SCRIPT_PATH,
    coreStylePath: CORE_STYLE_PATH,
    initialCounts,
  });
}

module.exports = {
  BINDING_NAME,
  readActivePort,
  listWorkbenchTargets: cdpCore.listWorkbenchTargets,
  CdpSession: cdpCore.CdpSession,
  buildInjectionSource,
};
