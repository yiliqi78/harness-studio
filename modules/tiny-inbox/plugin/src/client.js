/* Tiny Inbox 插件前端：注入 Antigravity 主窗口的那一部分。
   界面本身在 ui/core.js（和独立网页端共用），由 cdp.cjs 拼在这个文件前面一起注入。
   这里只管宿主里的事：左侧导航里的入口和未读红点、放弹窗的 Shadow DOM、
   和 Sidecar 之间的请求通道、跟随当前皮肤（Harness OS 用档案，Tiny Mochi 用麻薯）。 */
(function () {
  'use strict';

  const boot = window.__TINY_INBOX_BOOT__ || {};
  const BINDING = boot.binding || '__tinyInboxRpc';
  const CODE_HASH = boot.codeHash || 'v5';

  if (window.__tinyInbox && window.__tinyInbox.codeHash === CODE_HASH) {
    if (boot.initialCounts && typeof window.__tinyInbox.onCounts === 'function') {
      window.__tinyInbox.onCounts(boot.initialCounts);
    }
    return;
  }
  if (window.__tinyInbox && typeof window.__tinyInbox.stop === 'function') {
    try { window.__tinyInbox.stop(); } catch {}
  }

  const NAV_STYLE_ID = 'tiny-inbox-nav-style';
  const NAV_TEST_ID = 'sidebar-nav-item-tiny-inbox';
  const HOST_ID = 'tiny-inbox-popover-host';
  const MODULE_ID = 'tiny-inbox';
  const NAV_ICON = '<svg class="tiny-inbox-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 11.5a7.5 7.5 0 0 1-7.5 7.5c-1.35 0-2.63-.35-3.74-.96L4 19.5l1.36-4.1A7.46 7.46 0 0 1 4.5 11.5a7.5 7.5 0 1 1 16 0z"/><path d="M9.2 11.5h.01M12.5 11.5h.01M15.8 11.5h.01" stroke-width="2.2"/></svg>';

  let disposed = false;
  let reqSeq = 1;
  let counts = boot.initialCounts || {};
  let navBtn = null;
  let navBadge = null;
  let host = null;
  let inbox = null;
  let scanTimer = null;
  let navObserver = null;
  let skinObserver = null;
  let unsubTheme = null;
  const pendingRpc = new Map();

  /* ───────── 和 Sidecar 的请求通道 ───────── */
  function rpc(action, payload = {}) {
    return new Promise((resolve) => {
      const fn = window[BINDING];
      if (typeof fn !== 'function') {
        resolve({ ok: false, offline: true, error: '插件后台还没准备好，稍等几秒再试' });
        return;
      }
      const id = `r${reqSeq++}_${Date.now().toString(36)}`;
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

  /* ───────── 跟随宿主皮肤 ───────── */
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
    try {
      const fm = getComputedStyle(document.body).color.match(/[\d.]+/g);
      if (fm && fm.length >= 3) return 0.2126 * Number(fm[0]) + 0.7152 * Number(fm[1]) + 0.0722 * Number(fm[2]) > 145;
    } catch {}
    return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches || false;
  }
  function hostPalette() {
    const dark = isHostDark();
    if (window.HarnessThemeBus) window.HarnessThemeBus.setHostDarkHint(dark);
    return dark ? 'night' : 'her';
  }
  function syncSkin() {
    if (window.HarnessThemeBus) window.HarnessThemeBus.setHostDarkHint(isHostDark());
    if (inbox && typeof inbox.syncHostTheme === 'function') inbox.syncHostTheme(hostPalette());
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
      if (inbox && typeof inbox.syncTheme === 'function') inbox.syncTheme();
    });
  }

  /* ───────── 左侧导航里的入口和未读红点 ───────── */
  function ensureNavStyle() {
    if (document.getElementById(NAV_STYLE_ID)) return;
    const parent = document.head || document.documentElement;
    if (!parent) return;
    const style = document.createElement('style');
    style.id = NAV_STYLE_ID;
    style.textContent = [
      '.tiny-inbox-nav-item{display:flex;align-items:center;gap:6px;width:100%;height:32px;padding:6px 8px;border:0;border-radius:7px;background:transparent;color:var(--secondary-foreground,inherit);font:inherit;font-size:14px;font-weight:400;line-height:20px;text-align:left;cursor:pointer;transition:background-color .12s ease,color .12s ease;}',
      '.tiny-inbox-nav-item:hover{background:var(--sidebar-muted,rgba(128,128,128,.12));color:var(--foreground,inherit);}',
      '.tiny-inbox-nav-item[data-active="true"]{background:var(--sidebar-muted,rgba(128,128,128,.18));color:var(--foreground,inherit);font-weight:500;}',
      '.tiny-inbox-nav-icon{width:16px;height:16px;flex:none;opacity:.85;}',
      '.tiny-inbox-nav-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.tiny-inbox-nav-badge{margin-left:auto;min-width:17px;height:17px;padding:0 5px;border-radius:99px;background:#D9463E;color:#fff;font-size:11px;font-weight:600;line-height:17px;text-align:center;font-variant-numeric:tabular-nums;flex:none;}',
      '.tiny-inbox-nav-badge[hidden]{display:none !important;}',
    ].join('');
    parent.appendChild(style);
  }
  function updateNavBadge() {
    if (!navBadge) return;
    const n = Number(counts?.unread || 0);
    navBadge.textContent = n > 99 ? '99+' : String(n);
    navBadge.hidden = n <= 0;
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

    const pulseNav = navContainer.querySelector('[data-testid="sidebar-nav-item-antigravity-pulse"]');
    const anchor = pulseNav || customizationsRow;

    const existing = document.querySelector(`[data-testid="${NAV_TEST_ID}"]`);
    if (existing && existing.parentElement === navContainer && existing === navBtn) {
      // 节点已稳定挂载在侧栏容器内时不再反复搬运，避免与其他插件锚点规则形成死循环跳动
      updateNavBadge();
      return;
    }
    if (existing) existing.remove();

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tiny-inbox-nav-item';
    btn.setAttribute('data-testid', NAV_TEST_ID);
    btn.setAttribute('aria-label', '团队通讯');
    window.HarnessUI.renderInto(btn, `${NAV_ICON}<span class="tiny-inbox-nav-label">团队通讯</span><span class="tiny-inbox-nav-badge" hidden></span>`);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ensureInbox();
      if (inbox) { syncSkin(); inbox.toggle(); }
    });

    if (anchor && anchor.parentElement === navContainer) anchor.insertAdjacentElement('afterend', btn);
    else navContainer.appendChild(btn);

    navBtn = btn;
    navBadge = btn.querySelector('.tiny-inbox-nav-badge');
    navBtn.setAttribute('data-active', inbox && inbox.isOpen() ? 'true' : 'false');
    updateNavBadge();
  }

  /* ───────── 弹窗 ───────── */
  function navigateConversation(convId) {
    if (!convId) return;
    if (inbox) inbox.close();
    try {
      window.history.pushState({}, '', `/c/${convId}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    } catch {}
  }
  async function startSession({ title, prompt, uids }) {
    const res = await rpc('start_conversation', { title, prompt, uids: uids || [] });
    if (!res.ok) return res;
    if (res.conversation_id) { navigateConversation(res.conversation_id); return { ok: true }; }
    return { ok: true, message: res.message || '已创建新会话' };
  }
  function ensureInbox() {
    if (inbox || disposed) return;
    const core = window.TinyInboxCore;
    if (!core || typeof core.mount !== 'function') return;
    document.getElementById(HOST_ID)?.remove();
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `${boot.css || ''}\n.pop, .lightbox { pointer-events: auto; }`;
    shadow.appendChild(style);
    document.body.appendChild(host);

    inbox = core.mount(shadow, {
      api: rpc,
      mode: 'popover',
      title: '团队通讯',
      hostPalette: hostPalette(),
      startSession,
      openSession: navigateConversation,
      // 第一次打开时贴着导航入口的右边（全局统一 1px 基准：right+10, top=18, bottom=18）
      anchor: () => {
        const r = navBtn?.getBoundingClientRect();
        return r && r.right > 0 ? { x: Math.round(r.right + 10), y: 18 } : { x: 244, y: 18 };
      },
      isAnchor: (path) => !!navBtn && path.includes(navBtn),
      onOpenChange: (open) => navBtn?.setAttribute('data-active', open ? 'true' : 'false'),
      onCounts: (c) => { counts = c; updateNavBadge(); },
    });
  }

  function scheduleMount() {
    if (disposed || scanTimer) return;
    scanTimer = setTimeout(() => { scanTimer = null; mountNavEntry(); }, 120);
  }
  let booted = false;
  function bootDom() {
    if (disposed || booted || !document.body) return;
    booted = true;
    navObserver = new MutationObserver(scheduleMount);
    skinObserver = new MutationObserver(syncSkin);
    navObserver.observe(document.body, { childList: true, subtree: true });
    const attributeFilter = ['class', 'data-theme'];
    skinObserver.observe(document.body, { attributes: true, attributeFilter });
    skinObserver.observe(document.documentElement, { attributes: true, attributeFilter });
    mountNavEntry();
    rpc('health').then((r) => {
      if (r?.ok && r.counts) { counts = r.counts; updateNavBadge(); }
    });
  }
  if (document.body) {
    bootDom();
  } else {
    document.addEventListener('DOMContentLoaded', bootDom, { once: true });
    window.addEventListener('load', bootDom, { once: true });
  }

  window.__tinyInbox = {
    codeHash: CODE_HASH,
    _resolve: resolveRpc,
    open() { ensureInbox(); if (inbox) { syncSkin(); inbox.open(); } },
    close() { if (inbox) inbox.close(); },
    toggle() { ensureInbox(); if (inbox) { syncSkin(); inbox.toggle(); } },
    onCounts(next) {
      if (!next) return;
      counts = next;
      updateNavBadge();
      if (inbox) inbox.onCounts(next);
    },
    stop() {
      disposed = true;
      if (unsubTheme) { try { unsubTheme(); } catch {} unsubTheme = null; }
      if (window.HarnessThemeBus) window.HarnessThemeBus.registerModulePersister(MODULE_ID, null);
      document.removeEventListener('DOMContentLoaded', bootDom);
      window.removeEventListener('load', bootDom);
      if (scanTimer) clearTimeout(scanTimer);
      navObserver?.disconnect();
      skinObserver?.disconnect();
      if (inbox) { try { inbox.destroy(); } catch {} inbox = null; }
      navBtn?.remove();
      host?.remove();
      document.getElementById(NAV_STYLE_ID)?.remove();
    },
  };
})();
