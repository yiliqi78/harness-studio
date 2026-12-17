// Role Manager Sidecar daemon:
// 1. Mounts left-sidebar "角色管理" entry + Shadow DOM popover via CDP
// 2. Bridges role inventory, file editing, wish log, and Role Designer v2 creation to ~/.role-manager HTTP API
// 3. Connects to Antigravity ConversationService to launch role sessions, blank-window evals, and guided interviews
import { startQuietConversation } from '../../../../../shared/runtime/quiet-agy.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cdp = require('../../src/cdp.cjs');
const themeStore = require('../../../../../shared/runtime/theme-store.cjs');

const API_INFO_PATH = path.join(os.homedir(), '.role-manager', 'api.json');
const POLL_MS = 2500;
const sessions = new Map();
let shuttingDown = false;
let lastCounts = null;
let sseAbort = null;

function readApiInfo() {
  try {
    const raw = JSON.parse(fs.readFileSync(API_INFO_PATH, 'utf8'));
    if (raw && raw.port && raw.token) return raw;
  } catch {}
  return null;
}

async function callCore(method, reqPath, query = null, body = null, timeoutMs = 30000) {
  const info = readApiInfo();
  if (!info) {
    return { ok: false, offline: true, error: '后台服务未启动，请先运行 role-manager install-launchd' };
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
        'X-Role-Token': String(info.token),
        ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
      },
      body: method !== 'GET' && body !== null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  } catch (err) {
    return { ok: false, offline: true, error: `无法连接本地内核：${err?.message || err}` };
  }
}

async function callConversationService(methodName, payload = {}) {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddr || !csrf) {
    return { ok: false, error: '未检测到 Antigravity 语言服务环境变量' };
  }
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

async function createAntigravityConversation({ title, prompt }) {
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID || '';
  const reqBody = {
    title: String(title || '来自角色管理的新会话').slice(0, 40),
    model: 'flash',
    tags: ['role-manager'],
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

  if (!convId) {
    return { ok: false, error: res.error || '无法创建新会话，请确认 Antigravity 语言服务在线' };
  }
  return { ok: true, conversation_id: convId };
}

async function handleRpc(action, payload = {}) {
  switch (action) {
    case 'theme_get':
      return { ok: true, theme: themeStore.readThemeState({ autoPersistMigration: false }) };
    case 'theme_update':
      return { ok: true, theme: themeStore.applyThemeAction({ ...payload, moduleId: payload.moduleId || 'role-manager' }) };
    case 'health': {
      const res = await callCore('GET', '/api/health');
      if (res?.ok && res.counts) lastCounts = res.counts;
      return res;
    }
    case 'config_get':
      return callCore('GET', '/api/config');
    case 'config_save':
      return callCore('POST', '/api/config', null, payload);
    case 'roles_list': {
      const res = await callCore('GET', '/api/roles');
      if (res?.ok && res.counts) lastCounts = res.counts;
      return res;
    }
    case 'role_detail':
      return callCore('GET', `/api/roles/${encodeURIComponent(String(payload.id || ''))}`);
    case 'role_context_prompt':
      return callCore('GET', `/api/roles/${encodeURIComponent(String(payload.id || ''))}/context-prompt`);
    case 'role_file_read':
      return callCore(
        'GET',
        `/api/roles/${encodeURIComponent(String(payload.id || ''))}/file`,
        { path: payload.path || '' },
      );
    case 'role_file_write':
      return callCore(
        'PUT',
        `/api/roles/${encodeURIComponent(String(payload.id || ''))}/file`,
        null,
        {
          path: payload.path || '',
          content: payload.content ?? '',
          expected_mtime_ns: payload.expected_mtime_ns ?? null,
          force: Boolean(payload.force),
        },
      );
    case 'role_memory_health':
      return callCore(
        'GET',
        `/api/roles/${encodeURIComponent(String(payload.id || ''))}/memory-health`,
      );
    case 'role_file_diff':
      return callCore(
        'POST',
        `/api/roles/${encodeURIComponent(String(payload.id || ''))}/file/diff`,
        null,
        {
          path: payload.path || '',
          content: payload.content ?? '',
        },
      );
    case 'role_init_module':
      return callCore(
        'POST',
        `/api/roles/${encodeURIComponent(String(payload.id || ''))}/init-module`,
        null,
        { module: payload.module || '' },
      );
    case 'role_wish_add':
      return callCore(
        'POST',
        `/api/roles/${encodeURIComponent(String(payload.id || ''))}/wish`,
        null,
        { content: payload.content || '', severity: payload.severity || 'normal' },
      );
    case 'role_create':
      return callCore('POST', '/api/roles', null, payload);
    case 'role_archive':
      return callCore(
        'POST',
        `/api/roles/${encodeURIComponent(String(payload.id || ''))}/archive`,
        null,
        { remove_from_registry: payload.remove_from_registry !== false },
      );
    case 'role_unarchive':
      return callCore(
        'POST',
        `/api/roles/${encodeURIComponent(String(payload.id || ''))}/unarchive`,
        null,
        { register_to_index: payload.register_to_index !== false },
      );
    case 'role_avatar_gen':
      return callCore(
        'POST',
        `/api/roles/${encodeURIComponent(String(payload.id || ''))}/avatar`,
        null,
        { prompt: payload.prompt || '' },
        150000,
      );
    case 'avatar_generate_draft':
      return callCore(
        'POST',
        '/api/avatars/generate',
        null,
        {
          name: payload.name || '',
          summary: payload.summary || '',
          scenarios: payload.scenarios || '',
          values: payload.values || '',
          prompt: payload.prompt || '',
        },
        150000,
      );
    case 'avatars_sync':
      return callCore('POST', '/api/avatars/sync', null, { force: Boolean(payload.force) });
    case 'avatars_status':
      return callCore('GET', '/api/avatars/status');
    case 'projects_discover':
      return callCore('GET', '/api/projects/discover');
    case 'projects_init_pm':
      return callCore('POST', '/api/projects/init-pm', null, {
        project_root: payload.project_root || '',
        name: payload.name || '',
      });
    case 'role_rename':
      return callCore(
        'POST',
        `/api/roles/${encodeURIComponent(String(payload.id || ''))}/rename`,
        null,
        { new_name: payload.new_name || '' },
      );
    case 'team_pool_list':
      return callCore('GET', '/api/team/pool');
    case 'role_team_preview':
      return callCore('GET', `/api/roles/${encodeURIComponent(String(payload.id || ''))}/team-preview`);
    case 'role_team_publish':
      return callCore(
        'POST',
        `/api/roles/${encodeURIComponent(String(payload.id || ''))}/publish-team`,
        null,
        payload,
        45000,
      );
    case 'repo_analyze':
      return callCore('POST', '/api/repo/analyze', null, { url: payload.url || '' }, 45000);
    case 'repo_create':
      return callCore('POST', '/api/repo/create', null, payload, 120000);
    case 'ideas_list':
      return callCore('GET', '/api/ideas');
    case 'idea_add':
      return callCore('POST', '/api/ideas', null, { content: payload.content || '', tag: payload.tag || '交互' });
    case 'idea_update':
      return callCore(
        'POST',
        `/api/ideas/${encodeURIComponent(String(payload.id || ''))}/update`,
        null,
        { status: payload.status, content: payload.content },
      );
    case 'idea_delete':
      return callCore('POST', `/api/ideas/${encodeURIComponent(String(payload.id || ''))}/delete`, null, {});
    case 'insights_get':
      return callCore('GET', '/api/insights', {
        days: payload.days !== undefined ? payload.days : 30,
        refresh: payload.refresh ? '1' : '0',
      }, null, 60000);
    case 'discovery_scan':
      return callCore('GET', '/api/discovery/scan', {
        days: payload.days !== undefined ? payload.days : 60,
        refresh: payload.refresh ? '1' : '0',
      }, null, 60000);
    case 'discovery_synthesize':
      return callCore('POST', '/api/discovery/synthesize', null, {
        days: payload.days !== undefined ? payload.days : 60,
        refresh: Boolean(payload.refresh),
      }, 110000);
    case 'role_event_record':
      return callCore('POST', '/api/events', null, {
        role_id: payload.role_id || '',
        type: payload.type || '',
        meta: payload.meta || {},
      });
    case 'core_request':
      return callCore(
        String(payload.method || 'GET').toUpperCase(),
        String(payload.path || '/api/health'),
        payload.query || null,
        payload.body !== undefined ? payload.body : null,
        Number(payload.timeoutMs || 30000),
      );
    case 'templates_list':
      return callCore('GET', '/api/templates');
    case 'start_conversation':
      return createAntigravityConversation(payload);
    default:
      return { ok: false, error: `未知操作：${action}` };
  }
}

async function broadcastCounts(counts) {
  if (!counts) return;
  lastCounts = counts;
  const expr = `if (window.__roleManager && typeof window.__roleManager.onCounts === 'function') window.__roleManager.onCounts(${JSON.stringify(counts)});`;
  for (const entry of sessions.values()) {
    try { await entry.session.evaluate(expr); } catch {}
  }
}

async function attachWindow(target) {
  const id = target.id || target.webSocketDebuggerUrl;
  if (sessions.has(id)) return;
  let session;
  try {
    session = await cdp.CdpSession.connect(target.webSocketDebuggerUrl);
  } catch {
    return;
  }
  const mainContexts = new Set();
  const entry = { session, mainContexts };
  sessions.set(id, entry);
  session.onClose = () => sessions.delete(id);

  session.on('Runtime.executionContextCreated', (p) => {
    if (p?.context?.auxData?.isDefault === true) mainContexts.add(p.context.id);
  });
  session.on('Runtime.executionContextDestroyed', (p) => {
    if (p?.executionContextId) mainContexts.delete(p.executionContextId);
  });
  session.on('Runtime.executionContextsCleared', () => mainContexts.clear());

  session.on('Runtime.bindingCalled', async (params) => {
    if (!params || params.name !== cdp.BINDING_NAME) return;
    if (mainContexts.size > 0 && !mainContexts.has(params.executionContextId)) return;
    let req;
    try { req = JSON.parse(String(params.payload || '{}')); } catch { return; }
    const result = await handleRpc(req.action, req.payload || {}).catch((err) => ({
      ok: false,
      error: String(err?.message || err),
    }));
    const cbExpr = `if (window.__roleManager && typeof window.__roleManager._resolve === 'function') window.__roleManager._resolve(${JSON.stringify(req.id)}, ${JSON.stringify(result)});`;
    try { await session.evaluate(cbExpr); } catch {}
  });

  try {
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await session.send('Runtime.addBinding', { name: cdp.BINDING_NAME });
    if (!lastCounts) {
      const h = await callCore('GET', '/api/health');
      if (h?.ok && h.counts) lastCounts = h.counts;
    }
    const { script } = cdp.buildInjectionSource(lastCounts);
    await session.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
    await session.evaluate(script);
  } catch {
    sessions.delete(id);
    session.close();
  }
}

async function ensureInjected(entry) {
  const { script, codeHash } = cdp.buildInjectionSource(lastCounts || {});
  try {
    const check = await entry.session.evaluate('window.__roleManager && window.__roleManager.codeHash || ""');
    const curHash = String(check?.result?.value || '');
    if (curHash === codeHash) return;
    await entry.session.send('Runtime.addBinding', { name: cdp.BINDING_NAME });
    await entry.session.evaluate(script);
  } catch {}
}

async function pollWindows() {
  if (shuttingDown) return;
  const port = cdp.readActivePort();
  if (!port) return;
  let targets = [];
  try { targets = await cdp.listWorkbenchTargets(port); } catch { return; }
  for (const t of targets) {
    const id = t.id || t.webSocketDebuggerUrl;
    if (!sessions.has(id)) {
      await attachWindow(t);
    } else {
      await ensureInjected(sessions.get(id));
    }
  }
}

async function sseLoop() {
  while (!shuttingDown) {
    const info = readApiInfo();
    if (!info) {
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    try {
      sseAbort = new AbortController();
      const res = await fetch(`http://127.0.0.1:${info.port}/api/events`, {
        headers: { 'X-Role-Token': String(info.token) },
        signal: sseAbort.signal,
      });
      if (!res.ok || !res.body) throw new Error(`SSE HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (!shuttingDown) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          for (const line of block.split('\n')) {
            if (line.startsWith('data:')) {
              try {
                const payload = JSON.parse(line.slice(5).trim());
                if (payload?.counts) await broadcastCounts(payload.counts);
              } catch {}
            }
          }
        }
      }
    } catch {
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

const pollTimer = setInterval(pollWindows, POLL_MS);
pollWindows();
sseLoop();

function shutdown() {
  shuttingDown = true;
  clearInterval(pollTimer);
  try { sseAbort?.abort(); } catch {}
  for (const entry of sessions.values()) entry.session.close();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
