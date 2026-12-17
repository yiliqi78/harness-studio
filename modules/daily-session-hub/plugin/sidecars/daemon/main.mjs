// Daily Session Hub Sidecar daemon:
// 1. Mounts left-sidebar "思维行囊" entry + Shadow DOM popover via CDP
// 2. Bridges notes/carryovers to local ~/.session-hub HTTP API
// 3. Connects directly to Antigravity ConversationService for List/Create/Update conversations
import { startQuietConversation } from '../../../../../shared/runtime/quiet-agy.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cdp = require('../../src/cdp.cjs');
const themeStore = require('../../../../../shared/runtime/theme-store.cjs');

const API_INFO_PATH = path.join(os.homedir(), '.session-hub', 'api.json');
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

function workspaceRoot() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.session-hub', 'config.json'), 'utf8'));
    const root = String(cfg?.profile?.workspace_root || '').replace(/^~(?=\/|$)/, os.homedir());
    if (root) return root;
  } catch {}
  return os.homedir();
}

async function callCore(method, reqPath, query = null, body = null, timeoutMs = 60000) {
  const info = readApiInfo();
  if (!info) {
    return { ok: false, offline: true, error: '后台服务未启动，请先运行 session-hub install-launchd' };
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
        'X-Hub-Token': String(info.token),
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

async function listEnrichedSessions(payload = {}) {
  const res = await callConversationService('ListConversations', {
    pageSize: Number(payload.pageSize || 60),
    includeArchived: Boolean(payload.includeArchived),
  });
  if (!res.ok) return { ok: false, sessions: [], error: res.error };
  const rawList = Array.isArray(res.data?.conversations) ? res.data.conversations : [];
  const enriched = await callCore('POST', '/api/sessions/enrich', null, { conversations: rawList });
  if (enriched?.ok) return enriched;
  return { ok: true, sessions: rawList };
}

async function getSessionDetail({ conversation_id }) {
  if (!conversation_id) return { ok: false, error: '缺少会话 ID' };
  const res = await callConversationService('GetConversation', { conversationId: String(conversation_id) });
  if (!res.ok) return res;
  const conv = res.data?.conversation || res.data || { id: String(conversation_id) };
  return callCore('POST', '/api/sessions/detail', null, { conversation: conv });
}

async function renameConversation({
  conversation_id,
  title,
  is_undo = false,
  record_snapshot = true,
  source = 'manual',
  update_time = '',
}) {
  if (!conversation_id || !title) return { ok: false, error: '缺少会话 ID 或标题' };
  const cleanTitle = String(title).trim();
  const res = await callConversationService('UpdateConversation', {
    conversationId: String(conversation_id),
    annotations: { title: cleanTitle },
  });
  if (!res.ok) return res;
  const metaBody = {
    conversation_id: String(conversation_id),
    suggested_title: cleanTitle,
  };
  if (is_undo) {
    metaBody.clear_rename_snapshot = true;
  } else if (record_snapshot) {
    metaBody.record_rename_snapshot = true;
    metaBody.last_renamed_title = cleanTitle;
    metaBody.last_renamed_source = String(source || 'manual');
    if (update_time) metaBody.last_renamed_update_time = String(update_time);
  }
  await callCore('POST', '/api/session-meta', null, metaBody);
  return { ok: true };
}

async function pinConversation({ conversation_id, pinned }) {
  if (!conversation_id) return { ok: false, error: '缺少会话 ID' };
  const res = await callConversationService('UpdateConversation', {
    conversationId: String(conversation_id),
    annotations: { pinned: Boolean(pinned) },
  });
  return res.ok ? { ok: true } : res;
}

async function archiveConversation({ conversation_id, archived = true }) {
  if (!conversation_id) return { ok: false, error: '缺少会话 ID' };
  const res = await callConversationService('UpdateConversation', {
    conversationId: String(conversation_id),
    annotations: { archived: Boolean(archived) },
  });
  return res.ok ? { ok: true } : res;
}

async function createMultiHandoffSession({ conversation_ids = [], focus_note = '', title = '' }) {
  const ids = Array.isArray(conversation_ids) ? conversation_ids.filter(Boolean) : [];
  if (!ids.length) return { ok: false, error: '请至少选择一个会话' };
  const convs = [];
  for (const cid of ids) {
    const r = await callConversationService('GetConversation', { conversationId: String(cid) });
    if (r.ok && r.data) {
      convs.push(r.data.conversation || r.data);
    } else {
      convs.push({ id: String(cid) });
    }
  }
  const packed = await callCore('POST', '/api/sessions/handoff-pack', null, {
    conversations: convs,
    focus_note: String(focus_note || ''),
  });
  if (!packed?.ok || !packed.prompt) {
    return { ok: false, error: packed?.error || '生成汇总 Handoff 失败' };
  }
  const finalTitle = String(title || packed.suggested_title || '多会话汇总 Handoff').trim();
  return createAntigravityConversation({ title: finalTitle, prompt: packed.prompt });
}

async function consolidateRoutineSessions({ conversation_ids = [] }) {
  const ids = Array.isArray(conversation_ids) ? conversation_ids.filter(Boolean) : [];
  let archivedCount = 0;
  for (const cid of ids) {
    const res = await archiveConversation({ conversation_id: cid, archived: true });
    if (res?.ok) archivedCount += 1;
  }
  const brief = await callCore('GET', '/api/today-brief');
  return { ok: true, archived_count: archivedCount, brief };
}

async function broadcastProgress(info) {
  if (!info) return;
  const expr = `if (window.__dailySessionHub && typeof window.__dailySessionHub.onProgress === 'function') window.__dailySessionHub.onProgress(${JSON.stringify(info)});`;
  for (const entry of sessions.values()) {
    try { await entry.session.evaluate(expr); } catch {}
  }
}

async function autoRenameConversation({ conversation_id }) {
  if (!conversation_id) return { ok: false, error: '缺少会话 ID' };
  await broadcastProgress({ kind: 'single', label: '正在读取对话脉络…', done: 0, total: 1, percent: 18, cap: 35 });
  const getRes = await callConversationService('GetConversation', { conversationId: String(conversation_id) });
  if (!getRes.ok) return getRes;
  const conv = getRes.data?.conversation || getRes.data || { id: String(conversation_id) };
  await broadcastProgress({ kind: 'single', label: '正在用模型提炼中文标题…', done: 0, total: 1, percent: 40, cap: 86 });
  const gen = await callCore('POST', '/api/sessions/auto-title', null, { conversation: conv });
  if (!gen?.ok || !gen.title) return { ok: false, error: gen?.error || '生成中文标题失败' };
  await broadcastProgress({ kind: 'single', label: '正在写回新标题…', done: 1, total: 1, percent: 94, cap: 98 });
  const upd = await renameConversation({ conversation_id, title: gen.title, record_snapshot: false });
  if (!upd.ok) return upd;
  await broadcastProgress({ kind: 'single', label: '重命名完成', done: 1, total: 1, percent: 100, cap: 100 });
  return { ok: true, title: gen.title, used_llm: Boolean(gen.used_llm) };
}

async function batchAutoRenameConversations({ conversation_ids = [], force = false }) {
  const ids = Array.from(new Set((Array.isArray(conversation_ids) ? conversation_ids : []).map((x) => String(x || '').trim()).filter(Boolean)));
  if (!ids.length) return { ok: false, error: '今日暂无需要重命名的会话' };

  const total = ids.length;
  await broadcastProgress({ kind: 'batch', label: `正在读取 ${total} 个会话脉络…`, done: 0, total, percent: 8, cap: 20 });

  const convs = [];
  for (let i = 0; i < ids.length; i += 6) {
    const slice = ids.slice(i, i + 6);
    const fetched = await Promise.all(
      slice.map(async (cid) => {
        const r = await callConversationService('GetConversation', { conversationId: cid });
        if (r.ok && r.data) return r.data.conversation || r.data;
        return { id: cid };
      }),
    );
    convs.push(...fetched);
    const pct = Math.min(20, Math.round(8 + (convs.length / total) * 12));
    await broadcastProgress({
      kind: 'batch',
      label: `读取对话脉络 ${convs.length}/${total}…`,
      done: 0,
      total,
      percent: pct,
      cap: 22,
    });
  }

  let renamed = 0;
  let kept = 0;
  let skipped = 0;
  let failed = 0;
  let processed = 0;
  let anyLlm = false;
  const items = [];

  // 每批 4 个会话，让用户每隔几秒就能看到真实进度推进并实时写回
  const CHUNK_SIZE = 4;
  const totalBatches = Math.ceil(convs.length / CHUNK_SIZE);

  for (let bIdx = 0; bIdx < totalBatches; bIdx++) {
    const chunk = convs.slice(bIdx * CHUNK_SIZE, (bIdx + 1) * CHUNK_SIZE);
    const basePct = 20 + Math.round((processed / total) * 76);
    const nextCap = Math.min(96, 20 + Math.round(((processed + chunk.length) / total) * 76) - 4);
    await broadcastProgress({
      kind: 'batch',
      label: `AI 正在分析标题（第 ${bIdx + 1}/${totalBatches} 批，共 ${processed}/${total}）…`,
      done: processed,
      total,
      percent: Math.max(22, basePct),
      cap: Math.max(basePct + 6, nextCap),
    });

    const gen = await callCore(
      'POST',
      '/api/sessions/batch-auto-title',
      null,
      { conversations: chunk, force: Boolean(force) },
      65000,
    );
    if (!gen?.ok || !Array.isArray(gen.results)) {
      failed += chunk.length;
      processed += chunk.length;
      continue;
    }
    if (gen.used_llm) anyLlm = true;

    for (const item of gen.results) {
      const cid = String(item?.id || '').trim();
      const title = String(item?.title || '').trim();
      processed += 1;
      if (!cid || !title) {
        failed += 1;
      } else if (item.skipped) {
        skipped += 1;
        items.push({ id: cid, old_title: String(item.old_title || ''), title, unchanged: true, skipped: true, used_llm: false });
      } else if (item.unchanged) {
        kept += 1;
        items.push({ id: cid, old_title: String(item.old_title || ''), title, unchanged: true, skipped: false, used_llm: Boolean(item.used_llm) });
      } else {
        const upd = await renameConversation({ conversation_id: cid, title, record_snapshot: false });
        if (upd?.ok) {
          renamed += 1;
          items.push({ id: cid, old_title: String(item.old_title || ''), title, unchanged: false, skipped: false, used_llm: Boolean(item.used_llm) });
        } else {
          failed += 1;
        }
      }
      const stepPct = Math.min(98, 20 + Math.round((processed / total) * 78));
      const statParts = [`更新 ${renamed}`, `保留 ${kept}`];
      if (skipped > 0) statParts.push(`跳过 ${skipped}`);
      await broadcastProgress({
        kind: 'batch',
        label: `已处理 ${processed}/${total}（${statParts.join('，')}）`,
        done: processed,
        total,
        percent: stepPct,
        cap: stepPct,
      });
    }
  }

  await broadcastProgress({ kind: 'batch', label: `重命名完成 ${processed}/${total}`, done: processed, total, percent: 100, cap: 100 });

  return {
    ok: renamed > 0 || kept > 0 || skipped > 0 || failed === 0,
    total,
    renamed,
    kept,
    skipped,
    failed,
    used_llm: anyLlm,
    items,
  };
}

async function createAntigravityConversation({ title, prompt }) {
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID || '';
  const reqBody = {
    title: String(title || '来自思维行囊的新会话').slice(0, 40),
    model: 'flash',
    tags: ['daily-session-hub'],
    prompt: [{ text: String(prompt || '') }],
  };
  if (projectId) reqBody.projectId = projectId;

  const res = await callConversationService('CreateConversation', reqBody);
  let convId = '';
  if (res.ok && res.data) {
    convId = String(res.data?.conversation?.id || res.data?.conversationId || res.data?.id || '');
  }

  // Fallback to agy CLI if LS env is missing
  if (!convId) {
    convId = await startQuietConversation(prompt, workspaceRoot());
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
      return { ok: true, theme: themeStore.applyThemeAction({ ...payload, moduleId: payload.moduleId || 'daily-session-hub' }) };
    case 'health': {
      const res = await callCore('GET', '/api/health');
      if (res?.ok && res.counts) lastCounts = res.counts;
      return res;
    }
    case 'sessions_list':
      return listEnrichedSessions(payload);
    case 'session_detail':
      return getSessionDetail(payload);
    case 'session_rename':
      return renameConversation(payload);
    case 'session_pin':
      return pinConversation(payload);
    case 'session_archive':
      return archiveConversation(payload);
    case 'session_auto_rename':
      return autoRenameConversation(payload);
    case 'sessions_batch_auto_rename':
      return batchAutoRenameConversations(payload);
    case 'today_brief':
      return callCore('GET', '/api/today-brief');
    case 'today_collect':
      return callCore('POST', '/api/today-brief/collect', null, { mode: payload.mode || 'open' });
    case 'consolidate_routines':
      return consolidateRoutineSessions(payload);
    case 'insights_get':
      return callCore('GET', '/api/insights', { period: payload.period || '7d', force: payload.force ? '1' : '0' });
    case 'insight_to_issue':
      return callCore('POST', '/api/insights/to-issue', null, payload);
    case 'inbox_todo_done':
      return callCore('POST', '/api/inbox-todos/done', null, payload);
    case 'local_search':
      return callCore('GET', '/api/search', {
        q: String(payload.q || ''),
        scope: String(payload.scope || 'all'),
        limit: String(payload.limit ?? 20),
      });
    case 'local_search_reindex':
      return callCore('POST', '/api/search/reindex', null, {});
    case 'sessions_handoff_create':
      return createMultiHandoffSession(payload);
    case 'notes_list': {
      const res = await callCore('GET', '/api/notes', { status: payload.status || 'all', q: payload.q || '' });
      if (res?.ok && res.counts) lastCounts = res.counts;
      return res;
    }
    case 'note_add':
      return callCore('POST', '/api/notes', null, payload);
    case 'note_update':
      return callCore('PATCH', `/api/notes/${encodeURIComponent(String(payload.id || ''))}`, null, payload);
    case 'note_delete':
      return callCore('DELETE', `/api/notes/${encodeURIComponent(String(payload.id || ''))}`);
    case 'carryovers_list':
      return callCore('GET', '/api/carryovers', { include_done: payload.include_done ? '1' : '0' });
    case 'carryover_add':
      return callCore('POST', '/api/carryovers', null, payload);
    case 'carryover_update':
      return callCore('PATCH', `/api/carryovers/${encodeURIComponent(String(payload.id || ''))}`, null, payload);
    case 'carryover_delete':
      return callCore('DELETE', `/api/carryovers/${encodeURIComponent(String(payload.id || ''))}`);
    case 'carryovers_refresh':
      return callCore('POST', '/api/carryovers/refresh', null, {});
    case 'start_conversation':
      return createAntigravityConversation(payload);
    case 'reveal_file':
      return callCore('POST', '/api/reveal-file', null, { path: String(payload.path || '') });
    default:
      return { ok: false, error: `未知操作：${action}` };
  }
}

async function broadcastCounts(counts, eventType = '') {
  if (!counts) return;
  lastCounts = counts;
  const expr = `if (window.__dailySessionHub && typeof window.__dailySessionHub.onCounts === 'function') window.__dailySessionHub.onCounts(${JSON.stringify(counts)}, ${JSON.stringify(String(eventType || ''))});`;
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
    const cbExpr = `if (window.__dailySessionHub && typeof window.__dailySessionHub._resolve === 'function') window.__dailySessionHub._resolve(${JSON.stringify(req.id)}, ${JSON.stringify(result)});`;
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
    const check = await entry.session.evaluate('window.__dailySessionHub && window.__dailySessionHub.codeHash || ""');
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
        headers: { 'X-Hub-Token': String(info.token) },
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
                if (payload?.counts) await broadcastCounts(payload.counts, payload.type || '');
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
