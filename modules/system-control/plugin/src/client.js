/* 系统中控 — Antigravity 宿主注入客户端（左侧栏「系统中控」按钮 + Shadow DOM 浮窗） */
(function () {
  'use strict';

  const boot = window.__HARNESS_CONTROL_BOOT__ || {};
  const BINDING = boot.binding || '__harnessControlRpc';
  const CODE_HASH = boot.codeHash || 'v1';

  // 新文档的预注入可能早于 <head>。留给 sidecar 在主文档就绪后重试。
  if (window !== window.top || !document.head || !document.body) return;
  if (window.__harnessControl && window.__harnessControl.codeHash === CODE_HASH) return;
  if (window.__harnessControl && typeof window.__harnessControl.stop === 'function') {
    try { window.__harnessControl.stop(); } catch {}
  }

  const NAV_STYLE_ID = 'system-control-nav-style';
  const NAV_TEST_ID = 'sidebar-nav-item-system-control';
  const HOST_ID = 'system-control-popover-host';
  const MODULE_ID = 'system-control';
  const NAV_ICON = '<svg class="hc-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 3.9a2 2 0 0 1 2 0l6 3.4a2 2 0 0 1 1 1.7v6a2 2 0 0 1-1 1.7l-6 3.4a2 2 0 0 1-2 0l-6-3.4a2 2 0 0 1-1-1.7V9a2 2 0 0 1 1-1.7l6-3.4z"/><circle cx="12" cy="12" r="3"/></svg>';

  let disposed = false;
  let reqSeq = 1;
  let navBtn = null;
  let host = null;
  let ui = null;
  let scanTimer = null;
  let skinObserver = null;
  let unsubTheme = null;
  const pendingRpc = new Map();

  function rpc(action, payload = {}) {
    return new Promise((resolve) => {
      const fn = window[BINDING];
      if (typeof fn !== 'function') {
        resolve({ ok: false, offline: true, error: '系统中控后台未就绪，请稍后再试' });
        return;
      }
      const id = `hc_${reqSeq++}_${Date.now().toString(36)}`;
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        resolve({ ok: false, error: '请求超时' });
      }, 45000);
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
    const html = document.documentElement;
    const body = document.body;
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
    if (isDarkEl(body) || isDarkEl(html)) return true;
    if (isLightEl(body) || isLightEl(html)) return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches || false;
  }

  function hostSkin() {
    const dark = isHostDark();
    if (window.HarnessThemeBus) window.HarnessThemeBus.setHostDarkHint(dark);
    return dark ? 'night' : 'her';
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

  function ensureNavStyle() {
    if (document.getElementById(NAV_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = NAV_STYLE_ID;
    style.textContent = [
      '.hc-nav-item{display:flex;align-items:center;gap:6px;width:100%;height:32px;padding:6px 8px;border:0;border-radius:7px;background:transparent;color:var(--secondary-foreground,inherit);font:inherit;font-size:14px;font-weight:400;line-height:20px;text-align:left;cursor:pointer;transition:background-color .12s ease,color .12s ease;}',
      '.hc-nav-item:hover{background:var(--sidebar-muted,rgba(128,128,128,.12));color:var(--foreground,inherit);}',
      '.hc-nav-item[data-active="true"]{background:var(--sidebar-muted,rgba(128,128,128,.18));color:var(--foreground,inherit);font-weight:500;}',
      '.hc-nav-icon{width:16px;height:16px;flex:none;opacity:.85;}',
      '.hc-nav-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    ].join('');
    document.head.appendChild(style);
  }

  function navigateConversation(convId) {
    if (!convId) return;
    if (ui) ui.close();
    try {
      window.history.pushState({}, '', `/c/${convId}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    } catch {}
  }

  function ensureUI() {
    if (ui && host && document.body.contains(host)) return;
    ui?.destroy();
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
    ui = window.createHarnessControlUI({
      mount,
      shadowRoot: shadow,
      hostEl: host,
      navTestId: NAV_TEST_ID,
      rpc,
      standalone: false,
      getAnchorRect: () => (navBtn ? navBtn.getBoundingClientRect() : null),
      onNavigate: navigateConversation,
      onOpenChange: (isOpen) => {
        if (navBtn) navBtn.setAttribute('data-active', isOpen ? 'true' : 'false');
      },
    });
    ui.syncHostTheme(hostSkin());
  }

  function findDirectChild(container, node) {
    if (!container || !node) return null;
    let cur = node;
    for (let depth = 0; depth < 8 && cur; depth++) {
      if (cur.parentElement === container) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function isHorizontalWrapper(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    if (el.getAttribute?.('data-testid') === 'sidebar-navigation-items') return false;
    const cls = typeof el.className === 'string' ? el.className : '';
    if (/\bflex-col\b|\bgrid-cols-1\b/.test(cls)) return false;
    if (/\bflex-row\b/.test(cls)) return true;
    try {
      const cs = getComputedStyle(el);
      if (cs && (cs.display === 'flex' || cs.display === 'inline-flex') && cs.flexDirection !== 'column' && cs.flexDirection !== 'column-reverse') {
        return true;
      }
    } catch {}
    return /\b(?:inline-)?flex\b/.test(cls);
  }

  function resolveNavTarget() {
    const customizations = document.querySelector('a[href="/customizations"]') || document.querySelector('[href="/customizations"]');
    const explicitList = document.querySelector('[data-testid="sidebar-navigation-items"]');
    let navContainer = null;
    if (explicitList && (!customizations || findDirectChild(explicitList, customizations))) {
      navContainer = explicitList;
    } else if (customizations?.parentElement) {
      let cur = customizations.parentElement;
      for (let depth = 0; depth < 6 && cur && isHorizontalWrapper(cur); depth++) {
        const parent = cur.parentElement;
        if (!parent || parent === document.body || parent === document.documentElement) break;
        cur = parent;
      }
      navContainer = cur;
    } else {
      navContainer = explicitList;
    }
    return { navContainer, customizationsRow: findDirectChild(navContainer, customizations) };
  }

  function mountNavEntry() {
    if (disposed) return;
    ensureNavStyle();
    const { navContainer, customizationsRow } = resolveNavTarget();
    if (!navContainer) return;

    const hubNav = navContainer.querySelector('[data-testid="sidebar-nav-item-daily-session-hub"]');
    const roleNav = navContainer.querySelector('[data-testid="sidebar-nav-item-role-manager"]');
    const ceoNav = navContainer.querySelector('[data-testid="sidebar-nav-item-ceo-console"]');
    const inboxNav = navContainer.querySelector('[data-testid="sidebar-nav-item-tiny-inbox"]');
    const pulseNav = navContainer.querySelector('[data-testid="sidebar-nav-item-antigravity-pulse"]');
    const anchor = hubNav || roleNav || ceoNav || inboxNav || pulseNav || customizationsRow;

    const existing = document.querySelector(`[data-testid="${NAV_TEST_ID}"]`);
    if (existing && existing.parentElement === navContainer && existing === navBtn) {
      // 节点已稳定挂载在侧栏容器内时不再反复搬运，避免与其他插件锚点规则形成死循环跳动
      return;
    }
    if (existing) existing.remove();

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hc-nav-item';
    btn.setAttribute('data-testid', NAV_TEST_ID);
    btn.setAttribute('aria-label', '系统中控');
    window.HarnessUI.renderInto(btn, `${NAV_ICON}<span class="hc-nav-label">系统中控</span>`);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ensureUI();
      if (ui) {
        ui.syncHostTheme(hostSkin());
        ui.toggle();
      }
    });

    if (anchor && anchor.parentElement === navContainer) anchor.insertAdjacentElement('afterend', btn);
    else navContainer.appendChild(btn);

    navBtn = btn;
    navBtn.setAttribute('data-active', ui && ui.isOpen() ? 'true' : 'false');
  }

  function start() {
    mountNavEntry();
    scanTimer = setInterval(mountNavEntry, 1800);
    skinObserver = new MutationObserver(() => {
      if (ui) ui.syncHostTheme(hostSkin());
    });
    skinObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
  }

  function stop() {
    disposed = true;
    if (unsubTheme) { try { unsubTheme(); } catch {} unsubTheme = null; }
    if (window.HarnessThemeBus) window.HarnessThemeBus.registerModulePersister(MODULE_ID, null);
    if (scanTimer) clearInterval(scanTimer);
    if (skinObserver) skinObserver.disconnect();
    if (ui && typeof ui.destroy === 'function') {
      try { ui.destroy(); } catch {}
    }
    if (navBtn) navBtn.remove();
    if (host) host.remove();
  }

  start();
  window.__harnessControl = { codeHash: CODE_HASH, _resolve: resolveRpc, stop };
})();
