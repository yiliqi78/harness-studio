/* Mind Pack — Standalone Mountable Floating Widget (window.__mindPack)
   Does NOT mount into Antigravity left sidebar; other plugins mount its backpack button into their headers. */
(function () {
  'use strict';

  const boot = window.__MIND_PACK_BOOT__ || {};
  const BINDING = boot.binding || '__mindPackRpc';
  const CODE_HASH = boot.codeHash || 'v1';

  if (window.__mindPack && window.__mindPack.codeHash === CODE_HASH) {
    if (boot.initialCounts && typeof window.__mindPack._onCounts === 'function') {
      window.__mindPack._onCounts(boot.initialCounts, '');
    }
    return;
  }
  if (window.__mindPack && typeof window.__mindPack.stop === 'function') {
    try { window.__mindPack.stop(); } catch {}
  }

  const HOST_ID = 'mind-pack-host';
  const MODULE_ID = 'mind-pack';
  const BACKPACK_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:16px;height:16px;display:block;"><path d="M9.4 6.2V4.9a2.6 2.6 0 0 1 5.2 0v1.3"/><rect x="5" y="6.3" width="14" height="14" rx="4.2" fill="currentColor" fill-opacity=".11"/><path d="M5 10.7H3.7a1.2 1.2 0 0 0-1.2 1.2v3.6a1.2 1.2 0 0 0 1.2 1.2H5"/><path d="M19 10.7h1.3a1.2 1.2 0 0 1 1.2 1.2v3.6a1.2 1.2 0 0 1-1.2 1.2H19"/><path d="M5.4 10.4c2 1.45 4.2 2.15 6.6 2.15s4.6-.7 6.6-2.15"/><rect x="10.7" y="11.1" width="2.6" height="2.7" rx="1" fill="currentColor" fill-opacity=".22"/><path d="M8.6 16.7h6.8"/></svg>';

  let reqSeq = 1;
  let counts = boot.initialCounts || { active_notes: 0 };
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
        resolve({ ok: false, offline: true, error: '思维行囊后台未就绪，请稍后再试' });
        return;
      }
      const id = `mp_${reqSeq++}_${Date.now().toString(36)}`;
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        resolve({ ok: false, error: '请求超时' });
      }, 35000);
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

  const BADGE_MUTE_KEY = 'mind-pack-badge-muted-count';
  function readMutedCount() {
    try {
      const raw = localStorage.getItem(BADGE_MUTE_KEY);
      if (raw === null || raw === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : null;
    } catch { return null; }
  }
  function writeMutedCount(n) {
    try {
      if (n === null || n === undefined) localStorage.removeItem(BADGE_MUTE_KEY);
      else localStorage.setItem(BADGE_MUTE_KEY, String(Math.max(0, Number(n) || 0)));
    } catch {}
  }
  function effectiveBadgeCount() {
    const raw = Number(counts?.active_notes || 0);
    if (raw <= 0) {
      if (readMutedCount() !== null) writeMutedCount(null);
      return 0;
    }
    const muted = readMutedCount();
    if (muted !== null) {
      if (raw <= muted) return 0;
      writeMutedCount(null);
    }
    return raw;
  }
  function syncMountedBadges() {
    try {
      const cnt = effectiveBadgeCount();
      document.querySelectorAll('[data-mp-badge]').forEach((el) => {
        el.textContent = cnt > 0 ? String(cnt) : '';
        el.hidden = cnt <= 0;
      });
    } catch {}
  }

  function emitCounts(c) {
    counts = Object.assign({}, counts, c || {});
    syncMountedBadges();
    try {
      window.dispatchEvent(new CustomEvent('mind-pack:counts', { detail: counts }));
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
    ui = window.createMindPackUI({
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
      el.hasAttribute('data-mp-btn') ||
      el.getAttribute('data-action') === 'open-mind-pack' ||
      el.getAttribute('data-act') === 'open-mind-pack' ||
      el.getAttribute('data-action') === 'open_mind_pack'
    ));
  }
  function onOutsidePress(e) {
    if (!ui || !ui.isOpen() || ui.isPinned()) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
    if (isProtectedPath(path)) return;
    ui.close();
  }
  function onWindowBlur() {
    clearTimeout(blurFrameTimer);
    blurFrameTimer = setTimeout(() => {
      const active = document.activeElement;
      if (ui && ui.isOpen() && !ui.isPinned() && document.hasFocus() && active?.matches?.('iframe, webview') && !isProtectedPath([active])) {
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

  function renderButtonHtml(opts = {}) {
    const cls = String(opts.className || '').replace(/"/g, '&quot;');
    const actionAttr = opts.extraAttr ? String(opts.extraAttr) : 'data-action="open-mind-pack"';
    const extraStyle = String(
      opts.style || 'position:relative;display:inline-flex;align-items:center;justify-content:center;',
    );
    const cnt = effectiveBadgeCount();
    const badgeHtml = `<span data-mp-badge${cnt > 0 ? '' : ' hidden'} style="position:absolute;top:-4px;right:-4px;min-width:15px;height:15px;padding:0 3px;border-radius:999px;background:var(--acc,var(--ink,#1b1d22));color:var(--on-ink,#fff);font-size:9.5px;font-weight:700;line-height:15px;text-align:center;pointer-events:none;">${cnt > 0 ? cnt : ''}</span>`;
    return `<button type="button" class="${cls}" ${actionAttr} data-tip="打开独立思维行囊" aria-label="思维行囊" style="${extraStyle}">${BACKPACK_ICON_SVG}${badgeHtml}</button>`;
  }

  window.__mindPack = {
    codeHash: CODE_HASH,
    hostId: HOST_ID,
    iconSvg: BACKPACK_ICON_SVG,
    renderButtonHtml,
    _resolve: resolveRpc,
    _onCounts: (c, eventType = '') => {
      emitCounts(c);
      if (eventType && eventType !== 'hello' && ui && (ui.isOpen() || ui.isPinned())) {
        ui.refreshNotes();
      }
    },
    getCounts: () => Object.assign({}, counts),
    getVisibleBadgeCount: () => effectiveBadgeCount(),
    clearBadge: () => {
      writeMutedCount(Number(counts?.active_notes || 0));
      syncMountedBadges();
      try {
        window.dispatchEvent(new CustomEvent('mind-pack:counts', { detail: counts }));
      } catch {}
      return { ok: true, visible: 0, active_notes: Number(counts?.active_notes || 0) };
    },
    open: (anchorRect = null, hostRect = null) => { ensureUI(); syncSkin(); ui && ui.open(anchorRect, hostRect); },
    close: () => { ui && ui.close(); },
    toggle: (anchorRect = null, hostRect = null) => { ensureUI(); syncSkin(); ui && ui.toggle(anchorRect, hostRect); },
    pin: () => { ensureUI(); syncSkin(); ui && ui.setPinned(true); },
    add: async (payload = {}) => {
      ensureUI();
      const res = await rpc('note_add', Object.assign({ source: 'plugin', client: 'antigravity' }, payload));
      if (res?.ok) {
        if (res.counts) emitCounts(res.counts);
        if (ui) ui.refreshNotes();
      }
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
    window.dispatchEvent(new CustomEvent('mind-pack:ready', { detail: counts }));
  } catch {}
})();
