// Tiny Inbox lightweight Sidecar daemon: mounts left-sidebar unread badge +
// Shadow DOM floating popover via CDP and bridges requests to ~/.agent-inbox API.
import { startQuietConversation } from '../../../../../shared/runtime/quiet-agy.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cdp = require('../../src/cdp.cjs');
const themeStore = require('../../../../../shared/runtime/theme-store.cjs');

const API_INFO_PATH = path.join(os.homedir(), '.agent-inbox', 'api.json');
// 新会话在哪个目录里启动：~/.agent-inbox/config.json 的 profile.workspace_root，没写就是用户主目录
function workspaceRoot() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.agent-inbox', 'config.json'), 'utf8'));
    const root = String(cfg?.profile?.workspace_root || '').replace(/^~(?=\/|$)/, os.homedir());
    if (root) return root;
  } catch { /* 用默认值 */ }
  return os.homedir();
}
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

async function callCore(method, reqPath, query = null, body = null) {
  const info = readApiInfo();
  if (!info) {
    return { ok: false, offline: true, error: '后台消息守护进程未启动（未找到 ~/.agent-inbox/api.json）' };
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
        'X-Inbox-Token': String(info.token),
        ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
      },
      body: method !== 'GET' && body !== null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    return data;
  } catch (err) {
    return { ok: false, offline: true, error: `无法连接本地消息内核：${err?.message || err}` };
  }
}

async function createAntigravityConversation({ title, prompt, uids = [] }) {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID || '';

  let convId = '';
  let lastErr = '';

  if (lsAddr && csrf) {
    try {
      const payload = {
        title: title || '处理收件箱消息',
        model: 'flash',
        tags: ['tiny-inbox'],
        prompt: [{ text: String(prompt || '') }],
      };
      if (projectId) payload.projectId = projectId;
      const res = await fetch(`http://${lsAddr}/product.v1.ConversationService/CreateConversation`, {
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
      if (res.ok && data) {
        convId = String(data?.conversation?.id || data?.conversationId || data?.id || '');
      } else {
        lastErr = data?.message || `HTTP ${res.status}`;
      }
    } catch (err) {
      lastErr = String(err?.message || err);
    }
  }

  // Fallback to agy CLI in background if LS env wasn't present
  if (!convId) {
    convId = await startQuietConversation(prompt, workspaceRoot());
  }

  if (!convId) {
    return { ok: false, error: lastErr || '无法创建新会话，请确认 Antigravity 语言服务在线' };
  }

  if (Array.isArray(uids) && uids.length) {
    await callCore('POST', '/api/messages/link-session', null, { uids, conversation_id: convId });
  }
  return { ok: true, conversation_id: convId };
}

async function handleRpc(action, payload = {}) {
  switch (action) {
    case 'theme_get':
      return { ok: true, theme: themeStore.readThemeState({ autoPersistMigration: false }) };
    case 'theme_update':
      return { ok: true, theme: themeStore.applyThemeAction({ ...payload, moduleId: payload.moduleId || 'tiny-inbox' }) };
    case 'health': {
      const res = await callCore('GET', '/api/health');
      if (res?.ok && res.counts) lastCounts = res.counts;
      return res;
    }
    case 'list': {
      const res = await callCore('GET', '/api/messages', {
        filter: payload.filter || 'unread',
        q: payload.q || '',
        limit: payload.limit || 80,
      });
      if (res?.ok && res.counts) lastCounts = res.counts;
      return res;
    }
    case 'threads': {
      const res = await callCore('GET', '/api/threads', { q: payload.q || '' });
      if (res?.ok && res.counts) lastCounts = res.counts;
      return res;
    }
    case 'thread':
      return callCore('GET', '/api/thread', {
        id: String(payload.id || ''),
        limit: payload.limit || '',
        before: payload.before || '',
        around: payload.around || '',
      });
    case 'today':
      return callCore('GET', '/api/today', { period: payload.period || 'today' });
    case 'thread_ack':
      return callCore('POST', '/api/threads/ack', null, payload);
    case 'thread_archive':
      return callCore('POST', '/api/threads/archive', null, payload);
    case 'triage':
      return callCore('POST', '/api/messages/triage', null, payload);
    case 'action_add':
      return callCore('POST', '/api/actions', null, payload);
    case 'todo_done':
      return callCore('POST', '/api/todos/done', null, payload);
    case 'detail':
      return callCore('GET', `/api/messages/${encodeURIComponent(String(payload.uid || ''))}`);
    case 'ack':
      return callCore('POST', '/api/messages/ack', null, payload);
    case 'archive':
      return callCore('POST', '/api/messages/archive', null, payload);
    case 'reply':
      return callCore('POST', '/api/messages/reply', null, payload);
    case 'todo':
      return callCore('POST', '/api/messages/todo', null, payload);
    case 'sync':
      return callCore('POST', '/api/sync', null, {});
    case 'media_ensure':
      return callCore('POST', '/api/media/ensure', null, payload);
    case 'media_b64':
      return callCore(
        'GET',
        `/api/media/lark-b64/${encodeURIComponent(String(payload.message_id || ''))}/${encodeURIComponent(String(payload.file_key || ''))}`,
        { channel: payload.channel || '' },
      );
    case 'save_mail_account':
      return callCore('POST', '/api/mail-accounts', null, payload);
    case 'test_mail_account':
      return callCore('POST', '/api/mail-accounts/test', null, payload);
    case 'delete_mail_account':
      return callCore('DELETE', `/api/mail-accounts/${encodeURIComponent(String(payload.id || ''))}`);
    case 'digest':
      return callCore('GET', '/api/digest', { period: payload.period || 'today' });
    case 'shortcuts':
      return callCore('GET', '/api/shortcuts');
    case 'save_shortcuts':
      return callCore('POST', '/api/shortcuts', null, payload);
    case 'feedback_list':
      return callCore('GET', '/api/feedback', { status: payload.status || 'open' });
    case 'feedback_add':
      return callCore('POST', '/api/feedback', null, payload);
    case 'feedback_resolve':
      return callCore('POST', '/api/feedback/resolve', null, payload);
    case 'watcher_config':
      return callCore('GET', '/api/watcher/config');
    case 'save_watcher_config':
      return callCore('POST', '/api/watcher/config', null, payload);
    case 'recordings_status':
      return callCore('GET', '/api/recordings/status');
    case 'recordings_config':
      return callCore('POST', '/api/recordings/config', null, payload);
    case 'recordings_sync':
      return callCore('POST', '/api/recordings/sync', null, payload);
    case 'recordings_ingest':
      return callCore('POST', '/api/recordings/ingest', null, payload);
    case 'recordings_extract_url':
      return callCore('POST', '/api/recordings/extract-url', null, payload);
    case 'recordings_task_todo':
      return callCore('POST', '/api/recordings/task-todo', null, payload);
    case 'recordings_task_done':
      return callCore('POST', '/api/recordings/task-done', null, payload);
    case 'recordings_task_dismiss':
      return callCore('POST', '/api/recordings/task-dismiss', null, payload);
    case 'recordings_reanalyze':
      return callCore('POST', '/api/recordings/reanalyze', null, payload);
    case 'recordings_backfill_group':
      return callCore('POST', '/api/recordings/backfill-group', null, payload);
    case 'recordings_collect_msg':
      return callCore('POST', '/api/recordings/collect-msg', null, payload);
    case 'recordings_markdown':
      return callCore('GET', `/api/recordings/${encodeURIComponent(String(payload.uid || ''))}/markdown`, {
        transcript: payload.transcript ? '1' : '0',
      });
    case 'recordings_auth_start':
      return callCore('POST', '/api/recordings/auth/start', null, payload);
    case 'recordings_auth_poll':
      return callCore('GET', '/api/recordings/auth/poll', { session_id: String(payload.session_id || '') });
    case 'recordings_auth_apikey':
      return callCore('POST', '/api/recordings/auth/apikey', null, payload);
    case 'avatars':
      return callCore('POST', '/api/avatars/batch', null, payload);
    case 'start_conversation':
      return createAntigravityConversation(payload);
    default:
      return { ok: false, error: `未知操作：${action}` };
  }
}

async function broadcastCounts(counts) {
  if (!counts) return;
  lastCounts = counts;
  const expr = `if (window.__tinyInbox && typeof window.__tinyInbox.onCounts === 'function') window.__tinyInbox.onCounts(${JSON.stringify(counts)});`;
  for (const entry of sessions.values()) {
    try {
      await entry.session.evaluate(expr);
    } catch {}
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
  const entry = { session, scriptId: null, mainContexts };
  sessions.set(id, entry);

  session.onClose = () => {
    sessions.delete(id);
  };

  session.on('Runtime.executionContextCreated', (params) => {
    const ctx = params?.context;
    if (ctx?.auxData?.isDefault === true) mainContexts.add(ctx.id);
  });
  session.on('Runtime.executionContextDestroyed', (params) => {
    if (params?.executionContextId) mainContexts.delete(params.executionContextId);
  });
  session.on('Runtime.executionContextsCleared', () => {
    mainContexts.clear();
  });

  session.on('Runtime.bindingCalled', async (params) => {
    if (!params || params.name !== cdp.BINDING_NAME) return;
    if (mainContexts.size > 0 && !mainContexts.has(params.executionContextId)) return;
    let req;
    try {
      req = JSON.parse(String(params.payload || '{}'));
    } catch {
      return;
    }
    const result = await handleRpc(req.action, req.payload || {}).catch((err) => ({
      ok: false,
      error: String(err?.message || err),
    }));
    const cbExpr = `if (window.__tinyInbox && typeof window.__tinyInbox._resolve === 'function') window.__tinyInbox._resolve(${JSON.stringify(req.id)}, ${JSON.stringify(result)});`;
    try {
      await session.evaluate(cbExpr);
    } catch {}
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
    const added = await session.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
    entry.scriptId = added?.identifier || null;
    await session.evaluate(script);
  } catch {
    sessions.delete(id);
    session.close();
  }
}

async function ensureInjected(entry) {
  const { script, codeHash } = cdp.buildInjectionSource(lastCounts || {});
  try {
    const check = await entry.session.evaluate(`({ hash: (window.__tinyInbox && window.__tinyInbox.codeHash) || "", nav: !!document.querySelector('[data-testid="sidebar-nav-item-tiny-inbox"]') })`);
    const curHash = String(check?.hash || '');
    if (curHash === codeHash && check?.nav) return;
    await entry.session.send('Runtime.addBinding', { name: cdp.BINDING_NAME });
    await entry.session.evaluate(script);
  } catch {}
}

async function pollWindows() {
  if (shuttingDown) return;
  const port = cdp.readActivePort();
  if (!port) return;
  let targets = [];
  try {
    targets = await cdp.listWorkbenchTargets(port);
  } catch {
    return;
  }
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
        headers: { 'X-Inbox-Token': String(info.token) },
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
                if (payload?.counts) {
                  await broadcastCounts(payload.counts);
                }
              } catch {}
            }
          }
        }
      }
    } catch {
      // Retry gently
    }
    if (!shuttingDown) await new Promise((r) => setTimeout(r, 3000));
  }
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try { sseAbort?.abort(); } catch {}
  const rmExpr = cdp.buildRemovalExpression();
  for (const entry of sessions.values()) {
    try {
      if (entry.scriptId) {
        await entry.session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: entry.scriptId });
      }
      await entry.session.evaluate(rmExpr);
    } catch {}
    entry.session.close();
  }
  sessions.clear();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

pollWindows();
setInterval(pollWindows, POLL_MS);
sseLoop();
