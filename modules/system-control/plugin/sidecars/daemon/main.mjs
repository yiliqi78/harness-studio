// Harness Control Sidecar daemon
import { startQuietConversation } from '../../../../../shared/runtime/quiet-agy.mjs';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cdp = require('../../src/cdp.cjs');
const themeStore = require('../../../../../shared/runtime/theme-store.cjs');

const API_INFO_PATH = path.join(os.homedir(), '.system-control', 'api.json');
const POLL_MS = 2500;
const sessions = new Map();
let shuttingDown = false;
let lastCounts = null;

function readApiInfo() {
  try {
    const raw = JSON.parse(fs.readFileSync(API_INFO_PATH, 'utf8'));
    if (raw && raw.port && raw.token) return raw;
  } catch {}
  return null;
}

async function callCore(method, reqPath, query = null, body = null, timeoutMs = 45000) {
  const info = readApiInfo();
  if (!info) {
    return { ok: false, offline: true, error: '系统中控后台未启动，请先运行 system-control install-launchd' };
  }
  const qs = new URLSearchParams();
  if (query && typeof query === 'object') {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const url = `http://127.0.0.1:${info.port}${reqPath}${suffix}`;
  try {
    const res = await fetch(url, {
      method,
      headers: {
        'X-Harness-Token': String(info.token),
        ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
      },
      body: method !== 'GET' && body !== null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  } catch (err) {
    return { ok: false, offline: true, error: `无法连接本地后台：${err?.message || err}` };
  }
}

async function callConversationService(methodName, payload = {}) {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddr || !csrf) return { ok: false, error: '未检测到 Antigravity 语言服务环境变量' };
  try {
    const res = await fetch(`http://${lsAddr}/product.v1.ConversationService/${methodName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, error: data?.message || `HTTP ${res.status}` };
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function createAntigravityConversation({ title, prompt, tags }) {
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID || '';
  const reqBody = {
    title: String(title || '来自 系统中控的指令').slice(0, 40),
    tags: Array.isArray(tags) && tags.length ? tags : ['system-control'],
    prompt: [{ text: String(prompt || '') }],
  };
  if (projectId) reqBody.projectId = projectId;
  const res = await callConversationService('CreateConversation', reqBody);
  let convId = '';
  if (res.ok && res.data) {
    convId = String(res.data?.conversation?.id || res.data?.conversationId || res.data?.id || '');
  }
  if (!convId) {
    convId = await startQuietConversation(prompt);
  }
  if (!convId) return { ok: false, error: res.error || '无法创建新对话' };
  return { ok: true, conversation_id: convId };
}

async function handleRpc(action, payload = {}) {
  switch (action) {
    case 'theme_get':
      return { ok: true, theme: themeStore.readThemeState({ autoPersistMigration: false }) };
    case 'theme_update':
      return { ok: true, theme: themeStore.applyThemeAction({ ...payload, moduleId: payload.moduleId || 'system-control' }) };
    case 'switch_workspace': return callCore('POST', '/api/workspace', null, payload);
    case 'snapshot':
      return callCore('GET', '/api/snapshot', { save_health: payload.save_health ? '1' : '0' });
    case 'board_pull':
      return callCore('POST', '/api/board/pull', null, {});
    case 'issue_create':
      return callCore('POST', '/api/issues/create', null, payload);
    case 'issue_status':
      return callCore('POST', '/api/issues/status', null, payload);
    case 'idea_create':
      return callCore('POST', '/api/ideas/create', null, payload);
    case 'idea_promote':
      return callCore('POST', '/api/ideas/promote', null, payload);
    case 'idea_delete':
      return callCore('POST', '/api/ideas/delete', null, payload);
    case 'health_run':
      return callCore('POST', '/api/health/run', null, {});
    case 'preview_file':
      return callCore('GET', '/api/preview', { path: payload.path || '' });
    case 'save_file':
      return callCore('POST', '/api/file/save', null, payload);
    case 'local_search':
      return callCore('GET', '/api/search', {
        q: String(payload.q || ''),
        scope: String(payload.scope || 'all'),
        limit: String(payload.limit ?? 20),
      });
    case 'local_search_reindex':
      return callCore('POST', '/api/search/reindex', null, {});
    case 'skills_inventory':
      return callCore('GET', '/api/skills', {
        days: payload.days !== undefined ? String(payload.days) : '30',
        force: payload.force ? '1' : '0',
      });
    case 'skill_remove':
      return callCore('POST', '/api/skills/remove', null, payload);
    case 'skill_cleanup':
      return callCore('POST', '/api/skills/cleanup', null, payload);
    case 'script_run':
      return callCore('POST', '/api/scripts/run', null, payload);
    case 'service_restart':
      return callCore('POST', '/api/services/restart', null, payload);
    case 'service_logs':
      return callCore('GET', '/api/service-logs', { label: payload.label || '' });
    case 'start_conversation':
      return createAntigravityConversation(payload);
    case 'xray_sessions':
      return callCore('GET', '/api/xray/sessions');
    case 'xray_analyze':
      return callCore('GET', '/api/xray/analyze', {
        session_id: payload.session_id || '',
        hide_engineering: payload.hide_engineering === false ? '0' : '1',
        turn: payload.turn || '',
      });
    case 'xray_start_test': {
      const built = await callCore('POST', '/api/xray/build-test-prompt', null, payload);
      if (!built || !built.ok) return built || { ok: false, error: '构建测试会话指令失败' };
      return createAntigravityConversation({
        title: built.title,
        prompt: built.prompt,
        tags: built.tags,
      });
    }
    case 'xray_open_board': {
      const info = readApiInfo();
      if (!info) return { ok: false, error: '系统中控本地服务未启动' };
      const sid = encodeURIComponent(String(payload.session_id || ''));
      const pal = payload.palette ? `&palette=${encodeURIComponent(String(payload.palette))}` : '';
      const tok = encodeURIComponent(String(info.token || ''));
      const url = `http://127.0.0.1:${info.port}/xray?session_id=${sid}${pal}&token=${tok}`;
      execFile('open', [url], () => {});
      return { ok: true, url };
    }
    case 'loop_summary':
      return callCore('GET', '/api/loop/summary', {
        status: payload.status || '',
        category: payload.category || '',
        min_count: payload.min_count || '',
      });
    case 'loop_record':
      return callCore('POST', '/api/loop/record', null, payload);
    case 'loop_status':
      return callCore('POST', '/api/loop/suggestion/status', null, payload);
    case 'loop_promote':
      return callCore('POST', '/api/loop/suggestion/promote', null, payload);
    case 'loop_delete_run':
      return callCore('POST', '/api/loop/run/delete', null, payload);
    default:
      return { ok: false, error: `未知操作：${action}` };
  }
}

async function attachWindow(target) {
  const id = target.id || target.webSocketDebuggerUrl;
  if (sessions.has(id)) return;
  let session;
  try { session = await cdp.CdpSession.connect(target.webSocketDebuggerUrl); } catch { return; }
  const mainContexts = new Set();
  const entry = { session, mainContexts, injecting: false, failed: false };
  sessions.set(id, entry);
  session.onClose = () => sessions.delete(id);

  session.on('Runtime.executionContextCreated', (p) => { if (p?.context?.auxData?.isDefault === true) mainContexts.add(p.context.id); });
  session.on('Runtime.executionContextDestroyed', (p) => { if (p?.executionContextId) mainContexts.delete(p.executionContextId); });
  session.on('Runtime.executionContextsCleared', () => mainContexts.clear());

  session.on('Runtime.bindingCalled', async (params) => {
    if (!params || params.name !== cdp.BINDING_NAME) return;
    if (mainContexts.size > 0 && !mainContexts.has(params.executionContextId)) return;
    let req;
    try { req = JSON.parse(String(params.payload || '{}')); } catch { return; }
    const result = await handleRpc(req.action, req.payload || {}).catch((err) => ({ ok: false, error: String(err?.message || err) }));
    const cbExpr = `if (window.__harnessControl && typeof window.__harnessControl._resolve === 'function') window.__harnessControl._resolve(${JSON.stringify(req.id)}, ${JSON.stringify(result)});`;
    try { await session.evaluate(cbExpr); } catch {}
  });

  try {
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await session.send('Runtime.addBinding', { name: cdp.BINDING_NAME });
    // 固定的预注入脚本会在刷新后重放旧版本。每次都从当前工作台主文档核对版本。
    session.on('Page.domContentEventFired', () => ensureInjected(entry));
    await ensureInjected(entry);
  } catch {
    sessions.delete(id);
    session.close();
  }
}

async function ensureInjected(entry) {
  if (entry.injecting) return;
  entry.injecting = true;
  try {
    const { script, codeHash } = cdp.buildInjectionSource(lastCounts || {});
    const check = await entry.session.evaluate('document.head && document.body ? window.__harnessControl?.codeHash || "" : null');
    if (check.result?.value === null || check.result?.value === codeHash) return;
    const applied = await entry.session.evaluate(script + '\n;window.__harnessControl?.codeHash');
    if (applied.exceptionDetails || applied.result?.value !== codeHash) throw new Error('version mismatch');
    console.info('[system-control] 工作台已加载', codeHash);
    entry.failed = false;
  } catch {
    if (!entry.failed) console.warn('[system-control] 未能核实工作台版本，下次轮询重试');
    entry.failed = true;
  } finally {
    entry.injecting = false;
  }
}

async function pollWindows() {
  if (shuttingDown) return;
  const port = cdp.readActivePort();
  if (!port) return;
  let targets = [];
  try { targets = await cdp.listWorkbenchTargets(port); } catch { return; }
  for (const t of targets) {
    const id = t.id || t.webSocketDebuggerUrl;
    if (!sessions.has(id)) await attachWindow(t);
    else await ensureInjected(sessions.get(id));
  }
}

const pollTimer = setInterval(pollWindows, POLL_MS);
pollWindows();

function shutdown() {
  shuttingDown = true;
  clearInterval(pollTimer);
  for (const entry of sessions.values()) entry.session.close();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
