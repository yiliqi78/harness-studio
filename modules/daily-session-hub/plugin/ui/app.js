/* Standalone Web UI adapter for Daily Session Hub */
(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const token = params.get('token') || '';

  async function api(method, path, body, timeoutMs = 60000) {
    const ms = Math.max(1000, Number(timeoutMs) || 60000);
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), ms) : null;
    try {
      const res = await fetch(path, {
        method,
        headers: {
          'X-Hub-Token': token,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        ...(ac ? { signal: ac.signal } : {}),
      });
      return await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    } catch {
      return { ok: false, error: '请求超时或本地服务未响应' };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function rpc(action, payload = {}) {
    switch (action) {
      case 'health':
        return api('GET', '/api/health');
      case 'notes_list':
        return api('GET', `/api/notes?status=${encodeURIComponent(payload.status || 'all')}`);
      case 'note_add':
        return api('POST', '/api/notes', payload);
      case 'note_update':
        return api('PATCH', `/api/notes/${encodeURIComponent(payload.id)}`, payload);
      case 'note_delete':
        return api('DELETE', `/api/notes/${encodeURIComponent(payload.id)}`);
      case 'carryovers_list':
        return api('GET', '/api/carryovers?include_done=1');
      case 'carryover_add':
        return api('POST', '/api/carryovers', payload);
      case 'carryover_update':
        return api('PATCH', `/api/carryovers/${encodeURIComponent(payload.id)}`, payload);
      case 'carryover_delete':
        return api('DELETE', `/api/carryovers/${encodeURIComponent(payload.id)}`);
      case 'carryovers_refresh':
        return api('POST', '/api/carryovers/refresh', {});
      case 'today_brief':
        return api('GET', '/api/today-brief');
      case 'today_collect':
        return api('POST', '/api/today-brief/collect', payload);
      case 'insights_get':
        return api('GET', `/api/insights?period=${encodeURIComponent(payload.period || '7d')}&force=${payload.force ? '1' : '0'}`);
      case 'insight_to_issue':
        return api('POST', '/api/insights/to-issue', payload);
      case 'inbox_todo_done':
        return api('POST', '/api/inbox-todos/done', payload);
      case 'local_search':
        return api(
          'GET',
          `/api/search?q=${encodeURIComponent(payload.q || '')}&scope=${encodeURIComponent(payload.scope || 'all')}&limit=${encodeURIComponent(payload.limit ?? 20)}`
        );
      case 'local_search_reindex':
        return api('POST', '/api/search/reindex', {});
      case 'reveal_file':
        return api('POST', '/api/reveal-file', { path: String(payload.path || '') });
      case 'sessions_list':
        return api('POST', '/api/sessions/enrich', { conversations: window.__SANDBOX_SESSIONS__ || [] });
      case 'session_detail': {
        const list = window.__SANDBOX_SESSIONS__ || [];
        const conv = list.find((c) => c.id === payload.conversation_id) || { id: payload.conversation_id };
        return api('POST', '/api/sessions/detail', { conversation: conv });
      }
      case 'session_rename':
      case 'session_pin':
      case 'session_archive':
      case 'session_auto_rename':
      case 'sessions_batch_auto_rename':
      case 'sessions_handoff_create':
      case 'consolidate_routines':
      case 'start_conversation':
        return { ok: false, error: '该操作需要在 Antigravity 客户端左侧栏「任务管理」中使用' };
      default:
        return { ok: false, error: `未知操作：${action}` };
    }
  }

  if (window.HarnessThemeBus && typeof window.HarnessThemeBus.connectStandaloneSync === 'function') {
    window.HarnessThemeBus.connectStandaloneSync({
      moduleId: 'daily-session-hub',
      token,
      tokenHeader: 'X-Hub-Token',
    });
  }

  window.createSessionHubUI({
    mount: document.getElementById('app'),
    rpc,
    standalone: true,
  });
})();
