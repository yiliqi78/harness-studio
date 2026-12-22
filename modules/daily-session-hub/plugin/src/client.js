/* Daily Session Hub — Antigravity Host Client (Left-sidebar "任务管理" + Shadow DOM Popover) */
(function () {
  'use strict';

  const boot = window.__DAILY_SESSION_HUB_BOOT__ || {};
  const BINDING = boot.binding || '__dailySessionHubRpc';
  const CODE_HASH = boot.codeHash || 'v1';

  if (window.__dailySessionHub && window.__dailySessionHub.codeHash === CODE_HASH) {
    if (boot.initialCounts && typeof window.__dailySessionHub.onCounts === 'function') {
      window.__dailySessionHub.onCounts(boot.initialCounts);
    }
    return;
  }
  if (window.__dailySessionHub && typeof window.__dailySessionHub.stop === 'function') {
    try { window.__dailySessionHub.stop(); } catch {}
  }

  const NAV_STYLE_ID = 'daily-session-hub-nav-style';
  const NAV_TEST_ID = 'sidebar-nav-item-daily-session-hub';
  const HOST_ID = 'daily-session-hub-popover-host';
  const MODULE_ID = 'daily-session-hub';
  const NAV_ICON = '<svg class="dsh-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M9.5 4.5v15"/><path d="M13 10h4"/><path d="M13 14h3.2"/></svg>';

  let disposed = false;
  let reqSeq = 1;
  let counts = boot.initialCounts || {};
  let navBtn = null;
  let host = null;
  let ui = null;
  let scanTimer = null;
  let unsubTheme = null;
  const pendingRpc = new Map();

  function rpc(action, payload = {}) {
    return new Promise((resolve) => {
      const fn = window[BINDING];
      if (typeof fn !== 'function') {
        resolve({ ok: false, offline: true, error: '插件后台未就绪，请稍后再试' });
        return;
      }
      const id = `dsh_${reqSeq++}_${Date.now().toString(36)}`;
      const timeoutMs = action === 'sessions_batch_auto_rename' ? 115000 : 65000;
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

  function ensureNavStyle() {
    if (document.getElementById(NAV_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = NAV_STYLE_ID;
    style.textContent = [
      '.dsh-nav-item{display:flex;align-items:center;gap:6px;width:100%;height:32px;padding:6px 8px;border:0;border-radius:7px;background:transparent;color:var(--secondary-foreground,inherit);font:inherit;font-size:14px;font-weight:400;line-height:20px;text-align:left;cursor:pointer;transition:background-color .12s ease,color .12s ease;}',
      '.dsh-nav-item:hover{background:var(--sidebar-muted,rgba(128,128,128,.12));color:var(--foreground,inherit);}',
      '.dsh-nav-item[data-active="true"]{background:var(--sidebar-muted,rgba(128,128,128,.18));color:var(--foreground,inherit);font-weight:500;}',
      '.dsh-nav-icon{width:16px;height:16px;flex:none;opacity:.85;}',
      '.dsh-nav-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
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
    ui = window.createSessionHubUI({
      mount,
      rpc,
      standalone: false,
      getAnchorRect: () => (navBtn ? navBtn.getBoundingClientRect() : null),
      onNavigate: navigateConversation,
      onOpenChange: (isOpen) => {
        if (navBtn) navBtn.setAttribute('data-active', isOpen ? 'true' : 'false');
      },
      onCountsChange: (c) => {
        counts = c || counts;
      },
    });
    if (ui && typeof ui.syncHostTheme === 'function') ui.syncHostTheme(hostSkin());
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

    const roleNav = navContainer.querySelector('[data-testid="sidebar-nav-item-role-manager"]');
    const ceoNav = navContainer.querySelector('[data-testid="sidebar-nav-item-ceo-console"]');
    const inboxNav = navContainer.querySelector('[data-testid="sidebar-nav-item-tiny-inbox"]');
    const pulseNav = navContainer.querySelector('[data-testid="sidebar-nav-item-antigravity-pulse"]');
    const anchor = roleNav || ceoNav || inboxNav || pulseNav || customizationsRow;

    const existing = document.querySelector(`[data-testid="${NAV_TEST_ID}"]`);
    if (existing && existing.parentElement === navContainer && existing === navBtn) {
      // 节点已稳定挂载在侧栏容器内时不再反复搬运，避免与其他插件锚点规则形成死循环跳动
      return;
    }
    if (existing) existing.remove();

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dsh-nav-item';
    btn.setAttribute('data-testid', NAV_TEST_ID);
    btn.setAttribute('aria-label', '任务管理');
    window.HarnessUI.renderInto(btn, `${NAV_ICON}<span class="dsh-nav-label">任务管理</span>`);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ensureUI();
      if (ui) ui.toggle();
    });

    if (anchor && anchor.parentElement === navContainer) anchor.insertAdjacentElement('afterend', btn);
    else navContainer.appendChild(btn);

    navBtn = btn;
    navBtn.setAttribute('data-active', ui && ui.isOpen() ? 'true' : 'false');
  }

  function createFileLinkCopyEnhancer() {
    const STYLE_ID = 'dsh-file-link-copy-style';
    const COPY_ICON = '<svg class="dsh-flc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 5.5V3.9A1.4 1.4 0 0 0 9.1 2.5H3.9A1.4 1.4 0 0 0 2.5 3.9v5.2a1.4 1.4 0 0 0 1.4 1.4h1.6"/></svg>';
    const FOLDER_ICON = '<svg class="dsh-flc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.2 4.4A1.4 1.4 0 0 1 3.6 3h2.7l1.3 1.5h4.8a1.4 1.4 0 0 1 1.4 1.4v5.7A1.4 1.4 0 0 1 12.4 13H3.6a1.4 1.4 0 0 1-1.4-1.4V4.4Z"/></svg>';
    const CHECK_ICON = '<svg class="dsh-flc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.8"/></svg>';
    const WARN_ICON = '<svg class="dsh-flc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5.8"/><path d="M8 5.2v3.3"/><circle cx="8" cy="10.9" r="0.5" fill="currentColor" stroke="none"/></svg>';
    const EXCLUDE_SELECTOR = '[data-testid="sidebar-navigation-items"], nav, aside, #daily-session-hub-popover-host, #mind-pack-host, #praise-me-host, [data-dsh-file-copy]';

    let active = false;
    let styleEl = null;
    let hoverBtn = null;
    let ctxMenu = null;
    let ctxCopyItem = null;
    let ctxRevealItem = null;
    let toastEl = null;
    let currentLink = null;
    let currentPath = '';
    let ctxPath = '';
    let hideTimer = null;
    let toastTimer = null;

    function isDarkSurface() {
      try {
        const bg = getComputedStyle(document.body).backgroundColor || '';
        const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
        if (m) {
          const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
          return lum < 128;
        }
      } catch {}
      return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    }

    function applyTheme(el) {
      if (!el) return;
      el.setAttribute('data-theme', isDarkSurface() ? 'dark' : 'light');
    }

    function extractLocalPath(el) {
      if (!el || el.nodeType !== 1) return '';
      const raw = (el.getAttribute('data-uri') || (el.tagName === 'A' ? el.getAttribute('href') : '') || '').trim();
      if (!/^file:\/\//i.test(raw)) return '';
      let pathStr = raw.replace(/^file:\/\/(?:localhost)?/i, '');
      pathStr = pathStr.split('#')[0].split('?')[0];
      try {
        pathStr = decodeURIComponent(pathStr);
      } catch {}
      if (/^\/[a-zA-Z]:\//.test(pathStr)) pathStr = pathStr.slice(1);
      if (!pathStr || (!pathStr.startsWith('/') && !/^[a-zA-Z]:\//.test(pathStr))) return '';
      return pathStr;
    }

    function resolveFileLink(target) {
      if (!target || target.nodeType !== 1) return null;
      if (typeof target.getRootNode === 'function' && target.getRootNode() !== document) return null;
      const el = target.closest('[data-uri], a[href]');
      if (!el || el.getRootNode() !== document) return null;
      if (el.closest(EXCLUDE_SELECTOR)) return null;
      const localPath = extractLocalPath(el);
      if (!localPath) return null;
      return { el, localPath };
    }

    async function copyText(text) {
      if (!text) return false;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {}
      const prevActive = document.activeElement;
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
      document.body.appendChild(ta);
      let ok = false;
      try {
        ta.focus({ preventScroll: true });
        ta.select();
        ta.setSelectionRange(0, text.length);
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      } finally {
        ta.remove();
        if (prevActive && typeof prevActive.focus === 'function') {
          try { prevActive.focus({ preventScroll: true }); } catch {}
        }
      }
      return ok;
    }

    function clearHideTimer() {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    }

    function hideHoverBtn() {
      clearHideTimer();
      currentLink = null;
      currentPath = '';
      if (hoverBtn) hoverBtn.style.display = 'none';
    }

    function scheduleHideHoverBtn(delay = 180) {
      clearHideTimer();
      hideTimer = setTimeout(() => {
        hideTimer = null;
        hideHoverBtn();
      }, delay);
    }

    function hideCtxMenu() {
      ctxPath = '';
      if (ctxMenu) ctxMenu.style.display = 'none';
    }

    function showToast(x, y, text = '已复制路径', opts = {}) {
      if (!toastEl) return;
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      const isError = Boolean(opts.error);
      const duration = Number(opts.duration || (isError ? 2000 : 1200));
      applyTheme(toastEl);
      toastEl.setAttribute('data-tone', isError ? 'error' : 'ok');
      window.HarnessUI.renderInto(toastEl, isError ? WARN_ICON : CHECK_ICON);
      const span = document.createElement('span');
      span.textContent = String(text || '');
      toastEl.appendChild(span);
      toastEl.style.display = 'inline-flex';
      toastEl.style.opacity = '0';
      const rect = toastEl.getBoundingClientRect();
      const pad = 10;
      const left = Math.max(pad, Math.min(x - rect.width / 2, window.innerWidth - rect.width - pad));
      const top = Math.max(pad, Math.min(y - rect.height - 12, window.innerHeight - rect.height - pad));
      toastEl.style.left = `${Math.round(left)}px`;
      toastEl.style.top = `${Math.round(top)}px`;
      toastEl.style.opacity = '1';
      toastTimer = setTimeout(() => {
        toastTimer = null;
        if (toastEl) {
          toastEl.style.opacity = '0';
          toastEl.style.display = 'none';
        }
      }, duration);
    }

    function positionHoverBtn(linkEl) {
      if (!hoverBtn || !linkEl) return;
      const rect = linkEl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        hideHoverBtn();
        return;
      }
      applyTheme(hoverBtn);
      hoverBtn.style.display = 'inline-flex';
      const btnRect = hoverBtn.getBoundingClientRect();
      const pad = 8;
      let left = rect.right + 4;
      let top = rect.top + (rect.height - btnRect.height) / 2;
      if (left + btnRect.width > window.innerWidth - pad) {
        left = Math.min(rect.right - btnRect.width, window.innerWidth - btnRect.width - pad);
        top = rect.top - btnRect.height - 3;
        if (top < pad) top = rect.bottom + 3;
      }
      left = Math.max(pad, Math.min(left, window.innerWidth - btnRect.width - pad));
      top = Math.max(pad, Math.min(top, window.innerHeight - btnRect.height - pad));
      hoverBtn.style.left = `${Math.round(left)}px`;
      hoverBtn.style.top = `${Math.round(top)}px`;
    }

    function showCtxMenu(x, y, localPath) {
      if (!ctxMenu || !ctxCopyItem || !ctxRevealItem) return;
      hideHoverBtn();
      ctxPath = localPath;
      applyTheme(ctxMenu);
      ctxCopyItem.dataset.tip = localPath;
      ctxRevealItem.dataset.tip = localPath;
      ctxMenu.style.display = 'flex';
      const rect = ctxMenu.getBoundingClientRect();
      const pad = 8;
      const left = Math.max(pad, Math.min(x + 2, window.innerWidth - rect.width - pad));
      const top = Math.max(pad, Math.min(y + 2, window.innerHeight - rect.height - pad));
      ctxMenu.style.left = `${Math.round(left)}px`;
      ctxMenu.style.top = `${Math.round(top)}px`;
    }

    function onMouseOver(e) {
      if (!active) return;
      if (hoverBtn && (e.target === hoverBtn || hoverBtn.contains(e.target))) {
        clearHideTimer();
        return;
      }
      if (ctxMenu && ctxMenu.style.display !== 'none') return;
      const hit = resolveFileLink(e.target);
      if (!hit) return;
      clearHideTimer();
      currentLink = hit.el;
      currentPath = hit.localPath;
      hoverBtn.dataset.tip = `复制路径：${hit.localPath}`;
      positionHoverBtn(hit.el);
    }

    function onMouseOut(e) {
      if (!active) return;
      const rel = e.relatedTarget;
      if (hoverBtn && rel && (rel === hoverBtn || hoverBtn.contains(rel))) return;
      if (currentLink && rel && (rel === currentLink || currentLink.contains(rel))) return;
      if (currentLink) scheduleHideHoverBtn(180);
    }

    function onContextMenu(e) {
      if (!active) return;
      const sel = window.getSelection ? String(window.getSelection().toString() || '').trim() : '';
      if (sel) return;
      const hit = resolveFileLink(e.target);
      if (!hit) {
        hideCtxMenu();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      showCtxMenu(e.clientX, e.clientY, hit.localPath);
    }

    function onPointerDown(e) {
      if (!active) return;
      if (ctxMenu && ctxMenu.style.display !== 'none') {
        if (e.target === ctxMenu || ctxMenu.contains(e.target)) return;
        hideCtxMenu();
      }
    }

    function onKeyDownLocal(e) {
      if (!active) return;
      if (e.key === 'Escape') {
        if (ctxMenu && ctxMenu.style.display !== 'none') {
          hideCtxMenu();
          e.preventDefault();
          e.stopPropagation();
        } else if (hoverBtn && hoverBtn.style.display !== 'none') {
          hideHoverBtn();
        }
      }
    }

    function onViewportChange() {
      if (!active) return;
      hideHoverBtn();
      hideCtxMenu();
    }

    function ensureElements() {
      const oldStyle = document.getElementById(STYLE_ID);
      if (oldStyle) oldStyle.remove();
      styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
      styleEl.textContent = [
        '.dsh-flc-btn,.dsh-flc-menu,.dsh-flc-toast{position:fixed;z-index:2147483000;box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;}',
        '.dsh-flc-btn{display:none;align-items:center;justify-content:center;gap:3px;height:22px;padding:0 6px;border-radius:6px;border:1px solid rgba(15,23,42,.12);background:rgba(255,255,255,.88);color:#334155;font-size:11px;font-weight:500;line-height:1;cursor:pointer;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 2px 8px rgba(15,23,42,.10);transition:background-color .12s ease,color .12s ease,transform .12s ease;}',
        '.dsh-flc-btn:hover{background:rgba(255,255,255,.98);color:#0f172a;transform:translateY(-0.5px);}',
        '.dsh-flc-btn[data-theme="dark"]{border-color:rgba(255,255,255,.14);background:rgba(30,32,38,.86);color:#e2e8f0;box-shadow:0 2px 10px rgba(0,0,0,.35);}',
        '.dsh-flc-btn[data-theme="dark"]:hover{background:rgba(44,47,56,.96);color:#fff;}',
        '.dsh-flc-menu{display:none;flex-direction:column;gap:2px;min-width:148px;padding:4px;border-radius:9px;border:1px solid rgba(15,23,42,.12);background:rgba(255,255,255,.92);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);box-shadow:0 8px 24px rgba(15,23,42,.14);}',
        '.dsh-flc-menu[data-theme="dark"]{border-color:rgba(255,255,255,.14);background:rgba(28,30,36,.92);box-shadow:0 10px 28px rgba(0,0,0,.45);}',
        '.dsh-flc-item{display:flex;align-items:center;gap:6px;width:100%;padding:6px 9px;border:0;border-radius:6px;background:transparent;color:#1e293b;font-size:12.5px;font-weight:500;line-height:1.2;text-align:left;cursor:pointer;white-space:nowrap;transition:background-color .1s ease;}',
        '.dsh-flc-item:hover{background:rgba(15,23,42,.07);}',
        '.dsh-flc-menu[data-theme="dark"] .dsh-flc-item{color:#f1f5f9;}',
        '.dsh-flc-menu[data-theme="dark"] .dsh-flc-item:hover{background:rgba(255,255,255,.10);}',
        '.dsh-flc-toast{display:none;align-items:center;gap:5px;padding:5px 10px;border-radius:999px;border:1px solid rgba(15,23,42,.10);background:rgba(255,255,255,.90);color:#0f172a;font-size:12px;font-weight:500;line-height:1.2;pointer-events:none;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);box-shadow:0 4px 16px rgba(15,23,42,.12);transition:opacity .15s ease;}',
        '.dsh-flc-toast[data-theme="dark"]{border-color:rgba(255,255,255,.14);background:rgba(28,30,36,.90);color:#f8fafc;box-shadow:0 6px 18px rgba(0,0,0,.42);}',
        '.dsh-flc-toast[data-tone="error"]{color:#b91c1c;border-color:rgba(185,28,28,.22);}',
        '.dsh-flc-toast[data-theme="dark"][data-tone="error"]{color:#fca5a5;border-color:rgba(252,165,165,.26);}',
        '.dsh-flc-ico{width:12px;height:12px;flex:none;}',
      ].join('');
      document.head.appendChild(styleEl);

      for (const node of document.querySelectorAll('[data-dsh-file-copy]')) node.remove();

      hoverBtn = document.createElement('button');
      hoverBtn.type = 'button';
      hoverBtn.className = 'dsh-flc-btn';
      hoverBtn.setAttribute('data-dsh-file-copy', 'btn');
      hoverBtn.setAttribute('aria-label', '复制本地路径');
      window.HarnessUI.renderInto(hoverBtn, `${COPY_ICON}<span>复制路径</span>`);
      hoverBtn.addEventListener('mouseenter', clearHideTimer);
      hoverBtn.addEventListener('mouseleave', () => scheduleHideHoverBtn(160));
      hoverBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      hoverBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const targetPath = currentPath;
        const x = e.clientX || (hoverBtn.getBoundingClientRect().left + 20);
        const y = e.clientY || hoverBtn.getBoundingClientRect().top;
        hideHoverBtn();
        if (!targetPath) return;
        const ok = await copyText(targetPath);
        if (ok) showToast(x, y, '已复制路径');
      });
      document.body.appendChild(hoverBtn);

      ctxMenu = document.createElement('div');
      ctxMenu.className = 'dsh-flc-menu';
      ctxMenu.setAttribute('data-dsh-file-copy', 'menu');
      ctxMenu.setAttribute('role', 'menu');

      ctxCopyItem = document.createElement('button');
      ctxCopyItem.type = 'button';
      ctxCopyItem.className = 'dsh-flc-item';
      ctxCopyItem.setAttribute('role', 'menuitem');
      ctxCopyItem.setAttribute('data-action', 'copy');
      window.HarnessUI.renderInto(ctxCopyItem, `${COPY_ICON}<span>复制本地路径</span>`);
      ctxCopyItem.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      ctxCopyItem.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const targetPath = ctxPath;
        const x = e.clientX;
        const y = e.clientY;
        hideCtxMenu();
        if (!targetPath) return;
        const ok = await copyText(targetPath);
        if (ok) showToast(x, y, '已复制路径');
      });

      ctxRevealItem = document.createElement('button');
      ctxRevealItem.type = 'button';
      ctxRevealItem.className = 'dsh-flc-item';
      ctxRevealItem.setAttribute('role', 'menuitem');
      ctxRevealItem.setAttribute('data-action', 'reveal');
      window.HarnessUI.renderInto(ctxRevealItem, `${FOLDER_ICON}<span>在 Finder 中打开</span>`);
      ctxRevealItem.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      ctxRevealItem.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const targetPath = ctxPath;
        const x = e.clientX;
        const y = e.clientY;
        hideCtxMenu();
        if (!targetPath) return;
        const res = await rpc('reveal_file', { path: targetPath });
        if (res && res.ok) {
          showToast(x, y, '已在 Finder 中打开');
        } else {
          showToast(x, y, String(res?.error || '打开 Finder 失败'), { error: true });
        }
      });

      ctxMenu.appendChild(ctxCopyItem);
      ctxMenu.appendChild(ctxRevealItem);
      document.body.appendChild(ctxMenu);

      toastEl = document.createElement('div');
      toastEl.className = 'dsh-flc-toast';
      toastEl.setAttribute('data-dsh-file-copy', 'toast');
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastEl);
    }

    function start() {
      if (active) stop();
      active = true;
      ensureElements();
      document.addEventListener('mouseover', onMouseOver, true);
      document.addEventListener('mouseout', onMouseOut, true);
      document.addEventListener('contextmenu', onContextMenu, true);
      window.addEventListener('pointerdown', onPointerDown, true);
      window.addEventListener('keydown', onKeyDownLocal, true);
      window.addEventListener('scroll', onViewportChange, true);
      window.addEventListener('resize', onViewportChange);
      window.addEventListener('blur', onViewportChange);
    }

    function stop() {
      active = false;
      clearHideTimer();
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      document.removeEventListener('mouseover', onMouseOver, true);
      document.removeEventListener('mouseout', onMouseOut, true);
      document.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDownLocal, true);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('blur', onViewportChange);
      if (styleEl) styleEl.remove();
      if (hoverBtn) hoverBtn.remove();
      if (ctxMenu) ctxMenu.remove();
      if (toastEl) toastEl.remove();
      styleEl = null;
      hoverBtn = null;
      ctxMenu = null;
      ctxCopyItem = null;
      ctxRevealItem = null;
      toastEl = null;
      currentLink = null;
      currentPath = '';
      ctxPath = '';
    }

    return { start, stop };
  }

  const fileLinkCopy = createFileLinkCopyEnhancer();

  function onKeyDown(e) {
    if (e.key === 'Escape' && ui && ui.isOpen()) {
      if (typeof ui.handleEscape === 'function') {
        if (ui.handleEscape()) {
          e.preventDefault();
          e.stopPropagation();
        }
      } else {
        ui.close();
      }
    }
  }
  const outsideEvents = ['pointerdown', 'mousedown', 'click'];
  function onOutsidePress(e) {
    if (!ui || !ui.isOpen()) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
    if (navBtn && path.includes(navBtn)) return;
    // 宿主容器可能铺满整个工作区，只有浮窗、便签和提示条算内部点击。
    if (path.includes(host) && ui.containsTarget(path[0])) return;
    if (path.some((el) => el && (el.id === 'mind-pack-host' || el.id === 'praise-me-host'))) return;
    ui.close();
  }
  window.addEventListener('keydown', onKeyDown, true);
  for (const type of outsideEvents) window.addEventListener(type, onOutsidePress, true);

  const skinObserver = new MutationObserver(() => {
    if (ui && typeof ui.syncHostTheme === 'function') ui.syncHostTheme(hostSkin());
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
    if (ui && typeof ui.syncHostTheme === 'function') ui.syncHostTheme(hostSkin());
  };
  colorSchemeMql?.addEventListener?.('change', onColorSchemeChange);

  mountNavEntry();
  ensureUI();
  fileLinkCopy.start();
  scanTimer = setInterval(mountNavEntry, 1500);

  window.__dailySessionHub = {
    codeHash: CODE_HASH,
    _resolve: resolveRpc,
    onCounts: (c, eventType = '') => {
      counts = c || counts;
      if (eventType && eventType !== 'hello' && ui && (ui.isOpen() || (typeof ui.isPinned === 'function' && ui.isPinned()))) {
        if (typeof ui.onExternalEvent === 'function') {
          ui.onExternalEvent(eventType, counts);
        }
      }
    },
    onProgress: (info) => {
      if (ui && typeof ui.onProgress === 'function') {
        ui.onProgress(info);
      }
    },
    open: () => { ensureUI(); ui && ui.open(); },
    stop: () => {
      disposed = true;
      if (unsubTheme) { try { unsubTheme(); } catch {} unsubTheme = null; }
      if (window.HarnessThemeBus) window.HarnessThemeBus.registerModulePersister(MODULE_ID, null);
      clearInterval(scanTimer);
      skinObserver.disconnect();
      colorSchemeMql?.removeEventListener?.('change', onColorSchemeChange);
      if (ui && typeof ui.destroy === 'function') ui.destroy();
      fileLinkCopy.stop();
      window.removeEventListener('keydown', onKeyDown, true);
      for (const type of outsideEvents) window.removeEventListener(type, onOutsidePress, true);
      if (navBtn) navBtn.remove();
      if (host) host.remove();
    },
  };
})();
