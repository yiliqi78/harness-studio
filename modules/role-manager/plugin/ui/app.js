/* Standalone Web UI adapter for Role Manager */
(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const token = params.get('token') || '';

  async function api(method, path, body, timeoutMs = 30000) {
    const ms = Math.max(1000, Number(timeoutMs) || 30000);
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), ms) : null;
    try {
      const res = await fetch(path, {
        method,
        headers: {
          'X-Role-Token': token,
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
      case 'config_get':
        return api('GET', '/api/config');
      case 'config_save':
        return api('POST', '/api/config', payload);
      case 'roles_list':
        return api('GET', '/api/roles');
      case 'role_detail':
        return api('GET', `/api/roles/${encodeURIComponent(payload.id || '')}`);
      case 'role_context_prompt':
        return api('GET', `/api/roles/${encodeURIComponent(payload.id || '')}/context-prompt`);
      case 'role_file_read':
        return api('GET', `/api/roles/${encodeURIComponent(payload.id || '')}/file?path=${encodeURIComponent(payload.path || '')}`);
      case 'role_file_write':
        return api('PUT', `/api/roles/${encodeURIComponent(payload.id || '')}/file`, payload);
      case 'role_memory_health':
        return api('GET', `/api/roles/${encodeURIComponent(payload.id || '')}/memory-health`);
      case 'role_file_diff':
        return api('POST', `/api/roles/${encodeURIComponent(payload.id || '')}/file/diff`, {
          path: payload.path || '',
          content: payload.content ?? '',
        });
      case 'role_init_module':
        return api('POST', `/api/roles/${encodeURIComponent(payload.id || '')}/init-module`, payload);
      case 'role_wish_add':
        return api('POST', `/api/roles/${encodeURIComponent(payload.id || '')}/wish`, payload);
      case 'role_create':
        return api('POST', '/api/roles', payload);
      case 'role_archive':
        return api('POST', `/api/roles/${encodeURIComponent(payload.id || '')}/archive`, {
          remove_from_registry: payload.remove_from_registry !== false,
        });
      case 'role_unarchive':
        return api('POST', `/api/roles/${encodeURIComponent(payload.id || '')}/unarchive`, {
          register_to_index: payload.register_to_index !== false,
        });
      case 'role_rename':
        return api('POST', `/api/roles/${encodeURIComponent(payload.id || '')}/rename`, { new_name: payload.new_name || '' });
      case 'team_pool_list':
        return api('GET', '/api/team/pool');
      case 'role_team_preview':
        return api('GET', `/api/roles/${encodeURIComponent(payload.id || '')}/team-preview`);
      case 'role_team_publish':
        return api('POST', `/api/roles/${encodeURIComponent(payload.id || '')}/publish-team`, payload, 45000);
      case 'repo_analyze':
        return api('POST', '/api/repo/analyze', { url: payload.url || '' }, 45000);
      case 'repo_create':
        return api('POST', '/api/repo/create', payload, 120000);
      case 'ideas_list':
        return api('GET', '/api/ideas');
      case 'idea_add':
        return api('POST', '/api/ideas', { content: payload.content || '', tag: payload.tag || '交互' });
      case 'idea_update':
        return api('POST', `/api/ideas/${encodeURIComponent(payload.id || '')}/update`, payload);
      case 'idea_delete':
        return api('POST', `/api/ideas/${encodeURIComponent(payload.id || '')}/delete`, {});
      case 'insights_get': {
        const d = payload.days !== undefined ? payload.days : 30;
        const r = payload.refresh ? '1' : '0';
        return api('GET', `/api/insights?days=${encodeURIComponent(String(d))}&refresh=${r}`, undefined, 60000);
      }
      case 'discovery_scan': {
        const d = payload.days !== undefined ? payload.days : 60;
        const r = payload.refresh ? '1' : '0';
        return api('GET', `/api/discovery/scan?days=${encodeURIComponent(String(d))}&refresh=${r}`, undefined, 60000);
      }
      case 'discovery_synthesize':
        return api('POST', '/api/discovery/synthesize', {
          days: payload.days !== undefined ? payload.days : 60,
          refresh: Boolean(payload.refresh),
        }, 110000);
      case 'role_event_record':
        return api('POST', '/api/events', {
          role_id: payload.role_id || '',
          type: payload.type || '',
          meta: payload.meta || {},
        });
      case 'role_avatar_gen':
        return api('POST', `/api/roles/${encodeURIComponent(payload.id || '')}/avatar`, { prompt: payload.prompt || '' }, 150000);
      case 'avatar_generate_draft':
        return api('POST', '/api/avatars/generate', {
          name: payload.name || '',
          summary: payload.summary || '',
          scenarios: payload.scenarios || '',
          values: payload.values || '',
          prompt: payload.prompt || '',
        }, 150000);
      case 'avatars_sync':
        return api('POST', '/api/avatars/sync', { force: Boolean(payload.force) });
      case 'avatars_status':
        return api('GET', '/api/avatars/status');
      case 'projects_discover':
        return api('GET', '/api/projects/discover');
      case 'projects_init_pm':
        return api('POST', '/api/projects/init-pm', {
          project_root: payload.project_root || '',
          name: payload.name || '',
        });
      case 'templates_list':
        return api('GET', '/api/templates');
      case 'core_request': {
        const m = String(payload.method || 'GET').toUpperCase();
        const p = String(payload.path || '/api/health');
        const q = payload.query ? '?' + new URLSearchParams(payload.query).toString() : '';
        const reqBody = (m === 'GET' || m === 'HEAD') ? undefined : payload.body;
        return api(m, `${p}${q}`, reqBody, payload.timeoutMs);
      }
      case 'start_conversation':
        return { ok: false, error: '一键打开新对话请在 Antigravity 左侧栏「角色管理」中使用' };
      default:
        return { ok: false, error: `未知操作：${action}` };
    }
  }

  if (window.HarnessThemeBus && typeof window.HarnessThemeBus.connectStandaloneSync === 'function') {
    window.HarnessThemeBus.connectStandaloneSync({
      moduleId: 'role-manager',
      token,
      tokenHeader: 'X-Role-Token',
    });
  }

  const app = window.createRoleManagerUI({
    mount: document.getElementById('app'),
    rpc,
    standalone: true,
  });

  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    app.syncHostTheme('night');
  }
})();
