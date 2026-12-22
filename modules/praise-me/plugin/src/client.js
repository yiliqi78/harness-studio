/* Praise Me（超级小熊）— Standalone Mountable Floating Widget (window.__praiseMe)
   Does NOT mount into Antigravity left sidebar; other plugins mount its bear avatar button into their headers. */
(function () {
  'use strict';

  const boot = window.__PRAISE_ME_BOOT__ || {};
  const BINDING = boot.binding || '__praiseMeRpc';
  const CODE_HASH = boot.codeHash || 'v1';

  if (window.__praiseMe && window.__praiseMe.codeHash === CODE_HASH) {
    if (boot.initialCounts && typeof window.__praiseMe._onCounts === 'function') {
      window.__praiseMe._onCounts(boot.initialCounts, '');
    }
    return;
  }
  if (window.__praiseMe && typeof window.__praiseMe.stop === 'function') {
    try { window.__praiseMe.stop(); } catch {}
  }

  const HOST_ID = 'praise-me-host';
  const MODULE_ID = 'praise-me';
  const SESAME_ICON_SVG = '<svg viewBox="0 0 110 100" aria-hidden="true" style="width:18px;height:18px;display:block;"><defs><radialGradient id="pm-btn-ses" cx="0.42" cy="0.30" r="0.70"><stop offset="0" stop-color="#ffffff"/><stop offset="0.72" stop-color="#f3f3f6"/><stop offset="1" stop-color="#d7d8de"/></radialGradient></defs><circle cx="32" cy="31" r="12" fill="#222226" stroke="#ffffff" stroke-width="2"/><circle cx="78" cy="31" r="12" fill="#222226" stroke="#ffffff" stroke-width="2"/><path d="M19 63 C19 36 35 23 55 23 C75 23 91 36 91 63 C91 79 77 85 55 85 C33 85 19 79 19 63 Z" fill="url(#pm-btn-ses)" stroke="#222226" stroke-opacity="0.22" stroke-width="2.2"/><ellipse cx="49" cy="38" rx="1.8" ry="2.6" transform="rotate(-16 49 38)" fill="#3f3f46" opacity="0.82"/><ellipse cx="55" cy="35" rx="1.7" ry="2.5" fill="#27272a" opacity="0.88"/><ellipse cx="61" cy="38" rx="1.8" ry="2.6" transform="rotate(16 61 38)" fill="#3f3f46" opacity="0.82"/><circle cx="43" cy="56" r="3.8" fill="#18181b"/><circle cx="67" cy="56" r="3.8" fill="#18181b"/><circle cx="41.6" cy="54.5" r="1.3" fill="#ffffff"/><circle cx="65.6" cy="54.5" r="1.3" fill="#ffffff"/><path d="M50 61 Q55 66 60 61" stroke="#18181b" stroke-width="2.6" stroke-linecap="round" fill="none"/></svg>';

  let reqSeq = 1;
  let counts = boot.initialCounts || { total: { all: 0, today: 0, week: 0, unread: 0, tracking: 0 }, by_plugin: {} };
  let host = null;
  let ui = null;
  let skinObserver = null;
  let htmlObserver = null;
  let colorSchemeMql = null;
  let unsubTheme = null;
  const pendingRpc = new Map();

  function rpc(action, payload = {}) {
    return new Promise((resolve) => {
      const fn = window[BINDING];
      if (typeof fn !== 'function') {
        resolve({ ok: false, offline: true, error: '「超级小熊」后台未就绪，请稍后再试' });
        return;
      }
      const id = `pm_${reqSeq++}_${Date.now().toString(36)}`;
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        resolve({ ok: false, error: '请求超时' });
      }, 65000);
      pendingRpc.set(id, { resolve, timer });
      try {
        fn(JSON.stringify({ id, action, payload }));
      } catch (err) {
        clearTimeout(timer);
        pendingRpc.delete(id);
        resolve({ ok: false, error: String(err?.message || err) });
      }
    });
  }

  function resolveRpc(id, result) {
    const entry = pendingRpc.get(id);
    if (!entry) return;
    pendingRpc.delete(id);
    clearTimeout(entry.timer);
    entry.resolve(result || { ok: false, error: '空响应' });
  }

  function isHostDark() {
    const b = document.body;
    const html = document.documentElement;
    if (b) {
      const mt = b.getAttribute('data-mochi-theme') || b.getAttribute('data-hos-theme');
      if (mt === 'dark') return true;
      if (mt === 'light') return false;
    }
    const isDarkEl = (el) => Boolean(el && (
      el.classList.contains('dark') ||
      el.classList.contains('dark-theme') ||
      el.classList.contains('theme-dark') ||
      el.classList.contains('vscode-dark') ||
      el.getAttribute('data-theme') === 'dark'
    ));
    const isLightEl = (el) => Boolean(el && (
      el.classList.contains('light') ||
      el.classList.contains('light-theme') ||
      el.classList.contains('theme-light') ||
      el.classList.contains('vscode-light') ||
      el.getAttribute('data-theme') === 'light'
    ));
    if (isDarkEl(b) || isDarkEl(html)) return true;
    if (isLightEl(b) || isLightEl(html)) return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches || false;
  }

  function syncSkin() {
    if (window.HarnessThemeBus) {
      window.HarnessThemeBus.setHostDarkHint(isHostDark());
    }
    if (ui && typeof ui.syncTheme === 'function') {
      ui.syncTheme();
    } else if (ui && typeof ui.setPalette === 'function') {
      ui.setPalette();
    }
  }

  if (window.HarnessThemeBus) {
    if (boot.themeState) {
      window.HarnessThemeBus.ingestState(boot.themeState, { reason: 'boot' });
    }
    window.HarnessThemeBus.registerModulePersister(MODULE_ID, (payload) => {
      rpc('theme_update', payload).then((res) => {
        if (res && res.ok && res.theme && window.HarnessThemeBus) {
          window.HarnessThemeBus.ingestState(res.theme, { reason: 'module-rpc' });
        }
      });
    });
    unsubTheme = window.HarnessThemeBus.subscribe(() => {
      if (ui && typeof ui.syncTheme === 'function') ui.syncTheme();
    });
  }

  function navigateConversation(convId) {
    if (!convId) return;
    if (ui) ui.close();
    try {
      window.history.pushState({}, '', `/c/${convId}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    } catch {}
  }

  function emitCounts(c) {
    counts = Object.assign({}, counts, c || {});
    if (ui) ui.setCounts(counts);
    try {
      window.dispatchEvent(new CustomEvent('praise-me:counts', { detail: counts }));
    } catch {}
  }

  function ensureUI() {
    if (ui && host && document.body.contains(host)) return;
    ui?.destroy?.();
    const old = document.getElementById(HOST_ID);
    if (old) old.remove();
    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = String(boot.coreCss || '');
    shadow.appendChild(style);
    const mount = document.createElement('div');
    shadow.appendChild(mount);
    ui = window.createPraiseMeUI({
      mount,
      rpc,
      onNavigate: navigateConversation,
      onCountsChange: emitCounts,
    });
    syncSkin();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape' && ui && ui.isOpen()) {
      if (ui.handleEscape()) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
  }

  let blurFrameTimer = null;
  const outsideEvents = ['pointerdown', 'mousedown', 'click'];
  function isProtectedPath(path) {
    if (path.some((el) => el && el.id === HOST_ID)) return true;
    return path.some((el) => el && el.getAttribute && (
      el.hasAttribute('data-praise-btn') ||
      el.getAttribute('data-action') === 'open-praise-me' ||
      el.getAttribute('data-act') === 'open-praise-me' ||
      el.getAttribute('data-action') === 'open_praise_me'
    ));
  }
  function onOutsidePress(e) {
    if (!ui || !ui.isOpen()) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
    if (isProtectedPath(path)) return;
    ui.close();
  }
  function onWindowBlur() {
    clearTimeout(blurFrameTimer);
    blurFrameTimer = setTimeout(() => {
      const active = document.activeElement;
      if (ui && ui.isOpen() && document.hasFocus() && active?.matches?.('iframe, webview') && !isProtectedPath([active])) {
        ui.close();
      }
    }, 0);
  }

  window.addEventListener('keydown', onKeyDown, true);
  for (const type of outsideEvents) window.addEventListener(type, onOutsidePress, true);
  window.addEventListener('blur', onWindowBlur);
  try {
    colorSchemeMql = window.matchMedia('(prefers-color-scheme: dark)');
    if (colorSchemeMql && typeof colorSchemeMql.addEventListener === 'function') {
      colorSchemeMql.addEventListener('change', syncSkin);
    }
  } catch {}
  skinObserver = new MutationObserver(() => syncSkin());
  if (document.body) {
    skinObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-mochi', 'data-mochi-variant', 'data-mochi-theme', 'data-hos', 'data-hos-theme', 'class', 'style'],
    });
  }
  htmlObserver = new MutationObserver(() => syncSkin());
  if (document.documentElement) {
    htmlObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
  }

  ensureUI();
  emitCounts(counts);

  function renderButtonHtml(pluginId, opts = {}) {
    const pid = String(pluginId || 'system-control').replace(/"/g, '&quot;');
    const cls = String(opts.className || '').replace(/"/g, '&quot;');
    const actionAttr = opts.extraAttr ? String(opts.extraAttr) : 'data-action="open-praise-me"';
    const extraStyle = String(opts.style || 'position:relative;display:inline-flex;align-items:center;justify-content:center;');
    const unread = Number(counts?.by_plugin?.[pluginId]?.unread || 0);
    const badgeHtml = opts.inlineBadge
      ? (unread > 0 ? `<span data-pm-badge="${pid}" style="font-size:10.5px;font-weight:700;">${unread}</span>` : `<span data-pm-badge="${pid}" hidden style="font-size:10.5px;font-weight:700;"></span>`)
      : `<span data-pm-badge="${pid}"${unread > 0 ? '' : ' hidden'} style="position:absolute;top:-4px;right:-4px;min-width:15px;height:15px;padding:0 3px;border-radius:999px;background:var(--acc,var(--ink,#1b1d22));color:var(--on-ink,#fff);font-size:9.5px;font-weight:700;line-height:15px;text-align:center;">${unread > 0 ? unread : ''}</span>`;
    return `<button type="button" class="${cls}" data-praise-btn="${pid}" ${actionAttr} data-tip="超级小熊" aria-label="超级小熊" style="${extraStyle}">${SESAME_ICON_SVG}${badgeHtml}</button>`;
  }

  function syncMountedBadges() {
    try {
      document.querySelectorAll('[data-pm-badge]').forEach((el) => {
        const pid = el.getAttribute('data-pm-badge');
        if (!pid) return;
        const n = Number(counts?.by_plugin?.[pid]?.unread || 0);
        el.textContent = n > 0 ? String(n) : '';
        el.hidden = n <= 0;
      });
    } catch {}
  }

  window.__praiseMe = {
    codeHash: CODE_HASH,
    hostId: HOST_ID,
    iconSvg: SESAME_ICON_SVG,
    renderButtonHtml,
    _resolve: resolveRpc,
    _onCounts: (c, eventType = '') => {
      emitCounts(c);
      syncMountedBadges();
      if (eventType && eventType !== 'hello' && ui && ui.isOpen()) {
        ui.refreshEntries(false);
      }
    },
    getCounts: (pluginId = '') => {
      if (pluginId) {
        return Object.assign(
          { all: 0, today: 0, week: 0, unread: 0, tracking: 0 },
          counts?.by_plugin?.[pluginId] || {},
        );
      }
      return Object.assign({}, counts);
    },
    open: (pluginId = 'system-control', anchorRect = null, hostRect = null) => {
      ensureUI();
      syncSkin();
      ui && ui.open(pluginId, anchorRect, hostRect);
    },
    close: () => { ui && ui.close(); },
    toggle: (pluginId = 'system-control', anchorRect = null, hostRect = null) => {
      ensureUI();
      syncSkin();
      ui && ui.toggle(pluginId, anchorRect, hostRect);
    },
    markAllRead: async (pluginId = '') => {
      const res = await rpc('mark_read', { plugin_id: String(pluginId || '') });
      if (res?.ok && res.counts) {
        emitCounts(res.counts);
        syncMountedBadges();
        if (ui && ui.isOpen()) ui.refreshEntries(false);
      }
      return res;
    },
    trackSession: async ({ pluginId, conversationId, featureName = '', intent = '', isExisting = false } = {}) => {
      if (!pluginId || !conversationId) return { ok: false, error: '缺少 pluginId 或 conversationId' };
      const res = await rpc('track_session', {
        plugin_id: pluginId,
        conversation_id: conversationId,
        feature_name: featureName,
        intent,
        is_existing: Boolean(isExisting),
      });
      if (res?.ok && res.counts) emitCounts(res.counts);
      return res;
    },
    logAction: async ({ pluginId, featureName = '', openingLine = '', factSummary = '', summary = '', impactNote = '', conversationId = '' } = {}) => {
      const fact = summary || factSummary;
      if (!pluginId || !fact) return { ok: false, error: '缺少 pluginId 或 summary' };
      const res = await rpc('action_add', {
        plugin_id: pluginId,
        feature_name: featureName,
        opening_line: openingLine,
        summary: fact,
        impact_note: impactNote,
        conversation_id: conversationId,
      });
      if (res?.ok && res.counts) emitCounts(res.counts);
      return res;
    },
    isOpen: () => Boolean(ui && ui.isOpen()),
    stop: () => {
      if (unsubTheme) { try { unsubTheme(); } catch {} unsubTheme = null; }
      if (window.HarnessThemeBus) window.HarnessThemeBus.registerModulePersister(MODULE_ID, null);
      if (skinObserver) skinObserver.disconnect();
      if (htmlObserver) htmlObserver.disconnect();
      if (colorSchemeMql && typeof colorSchemeMql.removeEventListener === 'function') {
        try { colorSchemeMql.removeEventListener('change', syncSkin); } catch {}
      }
      clearTimeout(blurFrameTimer);
      if (ui && typeof ui.destroy === 'function') {
        try { ui.destroy(); } catch {}
      }
      window.removeEventListener('keydown', onKeyDown, true);
      for (const type of outsideEvents) window.removeEventListener(type, onOutsidePress, true);
      window.removeEventListener('blur', onWindowBlur);
      if (host) host.remove();
    },
  };

  try {
    window.dispatchEvent(new CustomEvent('praise-me:ready', { detail: counts }));
  } catch {}
})();
