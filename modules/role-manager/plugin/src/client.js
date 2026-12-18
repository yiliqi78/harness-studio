/* Role Manager — Antigravity Host Client (Left-sidebar "角色管理" + Shadow DOM Popover) */
(function () {
  'use strict';

  const boot = window.__ROLE_MANAGER_BOOT__ || {};
  const BINDING = boot.binding || '__roleManagerRpc';
  const CODE_HASH = boot.codeHash || 'v1';

  if (window.__roleManager && window.__roleManager.codeHash === CODE_HASH) {
    if (boot.initialCounts && typeof window.__roleManager.onCounts === 'function') {
      window.__roleManager.onCounts(boot.initialCounts);
    }
    return;
  }
  if (window.__roleManager && typeof window.__roleManager.stop === 'function') {
    try { window.__roleManager.stop(); } catch {}
  }

  const NAV_STYLE_ID = 'role-manager-nav-style';
  const NAV_TEST_ID = 'sidebar-nav-item-role-manager';
  const HOST_ID = 'role-manager-popover-host';
  const MODULE_ID = 'role-manager';
  const NAV_ICON = '<svg class="rm-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9.5" cy="8" r="3.5"/><path d="M3.5 19.5c0-3.2 2.7-5.3 6-5.3s6 2.1 6 5.3"/><path d="M16 5.4a3.1 3.1 0 0 1 0 5.2"/><path d="M17.8 14.6c1.9.6 3.2 2.2 3.2 4.9"/></svg>';

  let disposed = false;
  let reqSeq = 1;
  let counts = boot.initialCounts || {};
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
        resolve({ ok: false, offline: true, error: '插件后台未就绪，请稍后再试' });
        return;
      }
      const id = `rm_${reqSeq++}_${Date.now().toString(36)}`;
      const timeoutMs = (action === 'role_avatar_gen' || action === 'avatar_generate_draft')
        ? 150000
        : (action === 'discovery_synthesize' ? 120000 : 35000);
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        resolve({ ok: false, error: '请求超时' });
      }, timeoutMs);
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
      '.rm-nav-item{display:flex;align-items:center;gap:6px;width:100%;height:32px;padding:6px 8px;border:0;border-radius:7px;background:transparent;color:var(--secondary-foreground,inherit);font:inherit;font-size:14px;font-weight:400;line-height:20px;text-align:left;cursor:pointer;transition:background-color .12s ease,color .12s ease;}',
      '.rm-nav-item:hover{background:var(--sidebar-muted,rgba(128,128,128,.12));color:var(--foreground,inherit);}',
      '.rm-nav-item[data-active="true"]{background:var(--sidebar-muted,rgba(128,128,128,.18));color:var(--foreground,inherit);font-weight:500;}',
      '.rm-nav-icon{width:16px;height:16px;flex:none;opacity:.85;}',
      '.rm-nav-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    ].join('');
    document.head.appendChild(style);
  }

  function navigateConversation(convId) {
    if (!convId) return;
    if (ui) ui.close(true);
    try {
      window.history.pushState({}, '', `/c/${convId}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    } catch {}
  }

  function sendToCurrentSession(promptText) {
    if (!promptText) return false;
    const candidates = Array.from(
      document.querySelectorAll('[contenteditable="true"], textarea')
    ).filter((el) => {
      if (host && host.contains(el)) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 20) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      return true;
    });
    if (!candidates.length) return false;
    // 优先选择最靠下方的可见对话输入框
    candidates.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
    const input = candidates[0];
    if (ui) ui.close(true);
    setTimeout(() => {
      try {
        input.focus();
        if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') {
          const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          const nextVal = (input.value ? `${input.value}\n` : '') + promptText;
          if (setter) setter.call(input, nextVal);
          else input.value = nextVal;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.selectionStart = input.selectionEnd = input.value.length;
        } else {
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(input);
          range.collapse(false);
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
          }
          const prefix = input.textContent && input.textContent.trim() ? '\n' : '';
          document.execCommand('insertText', false, prefix + promptText);
        }
      } catch {}
    }, 30);
    return true;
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
    ui = window.createRoleManagerUI({
      mount,
      rpc,
      standalone: false,
      getAnchorRect: () => (navBtn ? navBtn.getBoundingClientRect() : null),
      onNavigate: navigateConversation,
      onSendToSession: sendToCurrentSession,
      onOpenChange: (isOpen) => {
        if (navBtn) navBtn.setAttribute('data-active', isOpen ? 'true' : 'false');
      },
      onCountsChange: (c) => {
        counts = c || counts;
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

    const ceoNav = navContainer.querySelector('[data-testid="sidebar-nav-item-ceo-console"]');
    const inboxNav = navContainer.querySelector('[data-testid="sidebar-nav-item-tiny-inbox"]');
    const pulseNav = navContainer.querySelector('[data-testid="sidebar-nav-item-antigravity-pulse"]');
    const anchor = ceoNav || inboxNav || pulseNav || customizationsRow;

    const existing = document.querySelector(`[data-testid="${NAV_TEST_ID}"]`);
    if (existing && existing.parentElement === navContainer && existing === navBtn) {
      // 节点已稳定挂载在侧栏容器内时不再反复搬运，避免与其他插件锚点规则形成死循环跳动
      return;
    }
    if (existing) existing.remove();

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rm-nav-item';
    btn.setAttribute('data-testid', NAV_TEST_ID);
    btn.setAttribute('aria-label', '角色管理');
    window.HarnessUI.renderInto(btn, `${NAV_ICON}<span class="rm-nav-label">角色管理</span>`);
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

  function onKeyDown(e) {
    if (e.key === 'Escape' && ui && ui.isOpen()) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof ui.handleEscape === 'function') ui.handleEscape();
      else ui.close();
    }
  }
  let blurFrameTimer = null;
  const outsideEvents = ['pointerdown', 'mousedown', 'click'];
  function isProtectedPath(path) {
    if (navBtn && path.includes(navBtn)) return true;
    if (host && path.includes(host)) return true;
    return path.some((el) => {
      if (!el || el === window || el === document) return false;
      if (el.id === 'mind-pack-host' || el.id === 'praise-me-host') return true;
      const pid = String(el.getAttribute?.('data-plugin') || '').toLowerCase();
      return pid === 'mind-pack' || pid === 'praise-me';
    });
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

  skinObserver = new MutationObserver(() => {
    if (ui) ui.syncHostTheme(hostSkin());
  });
  if (document.documentElement) {
    skinObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    });
  }
  if (document.body) {
    skinObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    });
  }
  const colorSchemeMql = window.matchMedia?.('(prefers-color-scheme: dark)');
  const onColorSchemeChange = () => {
    if (ui) ui.syncHostTheme(hostSkin());
  };
  colorSchemeMql?.addEventListener?.('change', onColorSchemeChange);

  mountNavEntry();
  ensureUI();
  scanTimer = setInterval(mountNavEntry, 1500);

  window.__roleManager = {
    codeHash: CODE_HASH,
    _resolve: resolveRpc,
    onCounts: (c) => { counts = c || counts; },
    open: () => { ensureUI(); ui && ui.open(); },
    stop: () => {
      disposed = true;
      if (unsubTheme) { try { unsubTheme(); } catch {} unsubTheme = null; }
      if (window.HarnessThemeBus) window.HarnessThemeBus.registerModulePersister(MODULE_ID, null);
      clearInterval(scanTimer);
      if (skinObserver) skinObserver.disconnect();
      colorSchemeMql?.removeEventListener?.('change', onColorSchemeChange);
      if (ui && typeof ui.destroy === 'function') ui.destroy();
      clearTimeout(blurFrameTimer);
      window.removeEventListener('keydown', onKeyDown, true);
      for (const type of outsideEvents) window.removeEventListener(type, onOutsidePress, true);
      window.removeEventListener('blur', onWindowBlur);
      if (navBtn) navBtn.remove();
      if (host) host.remove();
    },
  };
})();
