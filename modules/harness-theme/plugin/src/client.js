// Harness Theme Unified Host Client · 零 innerHTML / Trusted Types 兼容
// 统一托管：套件（素白/春带彩/暗夜/自动） + 档案（原 Harness OS） + 麻薯（原 Tiny Mochi 四配色）
;(function () {
  'use strict';

  const boot = window.__HARNESS_THEME_BOOT__;
  const T = window.HarnessThemes;
  const Bus = window.HarnessThemeBus;
  if (!boot || !T || !Bus) return;

  const HIDDEN_NAV_KEY = 'harness_theme_hidden_nav_v1';
  const NAV_HIDE_STYLE_ID = 'harness-theme-nav-hide-css';
  const SPEC_STYLE_ID = 'harness-theme-spec-css';
  const BRIDGE_STYLE_ID = 'harness-theme-bridge-css';
  const BRAND_ID = 'harness-theme-brand';
  const FLOAT_NAV_BAR_ID = 'harness-theme-float-bar';
  const FLOAT_NAV_BTN_ID = 'harness-theme-float-nav-btn';
  const SETTINGS_STYLE_ID = 'harness-theme-settings-css';
  const DOCK_ID = 'harness-theme-dock';
  const NAV_POP_ID = 'harness-theme-nav-pop';
  const SETTINGS_SEC_ID = 'harness-theme-settings-sec';

  if (window.__harnessTheme && typeof window.__harnessTheme.stop === 'function') {
    try { window.__harnessTheme.stop(); } catch {}
  }

  const NAV_HIDE_CSS = '[data-ht-nav-hidden="1"]{display:none !important;}';

  // 独立运行（无 Harness Studio 引导中心）时的兜底外观设置卡片样式（零 innerHTML）
  const SETTINGS_WIDGET_CSS = [
    '#' + SETTINGS_SEC_ID + '{--ht-bg:rgba(128,128,138,.07);--ht-ink:inherit;--ht-muted:rgba(110,115,128,.88);--ht-line:rgba(125,125,135,.16);--ht-seg:rgba(125,125,135,.12);--ht-btn:#ffffff;--ht-btn-ink:#18181b;--ht-acc:#3b6cf6;--ht-acc-soft:rgba(59,108,246,.12);margin-top:20px;padding:16px 18px;border-radius:16px;border:1px solid var(--ht-line);background:var(--surface,var(--ht-bg));color:var(--ink,var(--ht-ink));font-family:var(--sans,-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif);box-sizing:border-box}',
    ':is(html.dark,body.dark,html[data-theme="dark"],body[data-theme="dark"],body[data-palette="night"],body[data-hos-theme="dark"],body[data-mochi-theme="dark"]) #' + SETTINGS_SEC_ID + '{--ht-bg:rgba(255,255,255,.04);--ht-muted:rgba(180,185,196,.78);--ht-line:rgba(255,255,255,.12);--ht-seg:rgba(255,255,255,.08);--ht-btn:rgba(255,255,255,.14);--ht-btn-ink:#f4f4f6}',
    '#' + SETTINGS_SEC_ID + ' .ht-sec-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}',
    '#' + SETTINGS_SEC_ID + ' .ht-sec-title{font-size:15px;font-weight:600;color:var(--ink,var(--ht-ink))}',
    '#' + SETTINGS_SEC_ID + ' .ht-sec-badge{font-size:11px;padding:2px 9px;border-radius:999px;background:var(--acc-soft,var(--ht-acc-soft));color:var(--acc,var(--ht-acc));font-weight:600}',
    '#' + SETTINGS_SEC_ID + ' .ht-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:10px 0;border-top:1px solid var(--line,var(--ht-line));flex-wrap:wrap}',
    '#' + SETTINGS_SEC_ID + ' .ht-row-label{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}',
    '#' + SETTINGS_SEC_ID + ' .ht-row-label b{font-size:13px;font-weight:600;color:var(--ink,var(--ht-ink))}',
    '#' + SETTINGS_SEC_ID + ' .ht-row-label small{font-size:11.5px;color:var(--ink-3,var(--ht-muted));line-height:1.45}',
    '#' + SETTINGS_SEC_ID + ' .ht-seg{display:inline-flex;flex:none;gap:2px;padding:3px;border-radius:999px;background:var(--fill-2,var(--ht-seg));flex-wrap:wrap}',
    '#' + SETTINGS_SEC_ID + ' .ht-seg button{appearance:none;border:0;background:transparent;color:var(--ink-3,var(--ht-muted));height:26px;padding:0 11px;border-radius:999px;font-size:12px;font-family:inherit;cursor:pointer;white-space:nowrap;transition:background-color .14s ease,color .14s ease}',
    '#' + SETTINGS_SEC_ID + ' .ht-seg button[aria-pressed="true"]{background:var(--raise,var(--ht-btn));color:var(--ink,var(--ht-btn-ink));font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.12)}',
    // 极淡微光呼吸动效（常驻入口轻提示，悬停/展开时静止，遵循减弱动效偏好）
    '@keyframes ht-subtle-breathe{0%,72%,100%{box-shadow:0 0 0 0 rgba(124,92,250,0);opacity:.82}86%{box-shadow:0 0 0 4px rgba(124,92,250,.14);opacity:1}}',
    '#' + BRAND_ID + ' .ht-brand-icon-btn, #' + FLOAT_NAV_BTN_ID + '{animation:ht-subtle-breathe 6.5s ease-in-out infinite}',
    '#' + BRAND_ID + ' .ht-brand-icon-btn:hover, #' + BRAND_ID + ' .ht-brand-icon-btn[aria-expanded="true"], #' + FLOAT_NAV_BTN_ID + ':hover, #' + FLOAT_NAV_BTN_ID + '[aria-expanded="true"]{animation:none;opacity:1}',
    '@media (prefers-reduced-motion: reduce){#' + BRAND_ID + ' .ht-brand-icon-btn, #' + FLOAT_NAV_BTN_ID + '{animation:none}}',
    // 非 suite 皮肤（原版 / 档案 / 麻薯）下的常驻流式入口行与按钮（不用 position:absolute 避免在不同皮肤头部跑偏）
    '#' + FLOAT_NAV_BAR_ID + '{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;box-sizing:border-box;padding:4px 6px 4px 10px;flex-shrink:0;user-select:none}',
    '#' + FLOAT_NAV_BAR_ID + ' .ht-float-label{font-size:12px;font-weight:600;letter-spacing:.01em;opacity:.58;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.hos-brand-flow .ht-hos-subrow{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;pointer-events:auto}',
    '.hos-brand-flow .ht-hos-subrow .b2{margin-top:0 !important}',
    '.mochi-brand-flow .ht-mochi-acts{display:inline-flex;align-items:center;gap:6px;pointer-events:auto;flex-shrink:0}',
    '#' + FLOAT_NAV_BTN_ID + '{position:relative;flex:none;pointer-events:auto;appearance:none;border:1px solid rgba(125,125,135,.22);background:rgba(255,255,255,.78);color:#27272a;width:26px;height:26px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;backdrop-filter:blur(8px);transition:background-color .15s ease,border-color .15s ease,color .15s ease}',
    '#' + FLOAT_NAV_BTN_ID + ' svg{width:14px;height:14px}',
    '#' + FLOAT_NAV_BTN_ID + ':hover{background:#ffffff;border-color:rgba(124,92,250,.45)}',
    ':is(html.dark,body.dark,body.dark-theme,body.theme-dark,html[data-theme="dark"],body[data-theme="dark"],body[data-hos-theme="dark"],body[data-mochi-theme="dark"]) #' + FLOAT_NAV_BTN_ID + '{background:rgba(36,38,44,.82);color:#e4e4e7;border-color:rgba(255,255,255,.16)}',
    // 档案皮肤专属按钮视觉：工业方角细框融入 .hos-brand-flow
    'body[data-theme-family="archive"] #' + FLOAT_NAV_BTN_ID + '{width:22px;height:22px;border-radius:4px;background:transparent;border:1px solid var(--hos-hair,rgba(125,125,135,.28));color:var(--hos-muted,inherit);backdrop-filter:none}',
    'body[data-theme-family="archive"] #' + FLOAT_NAV_BTN_ID + ':hover{background:var(--hos-box-bg,#18181b);border-color:var(--hos-box-bg,#18181b);color:var(--hos-box-ink,#ffffff)}',
    // 麻薯皮肤专属按钮视觉：圆润柔光毛玻璃融入 .mochi-brand-flow
    'body[data-theme-family="mochi"] #' + FLOAT_NAV_BTN_ID + '{width:24px;height:24px;border-radius:999px;background:var(--mochi-elev,rgba(255,255,255,.72));border:1px solid var(--mochi-rim,rgba(125,125,135,.22));color:var(--mochi-ink,inherit)}',
    'body[data-theme-family="mochi"] #' + FLOAT_NAV_BTN_ID + ':hover{border-color:var(--mochi-accent,rgba(124,92,250,.5));background:var(--mochi-elev-solid,#ffffff)}',
    // 弹窗内快捷外观切换区 + 底部全局设置快捷跳转（全 5 套皮肤与原版共用结构）
    '#' + NAV_POP_ID + ' .ht-pop-theme-sec{padding:2px 2px 10px;margin-bottom:8px;border-bottom:1px solid var(--line,rgba(125,125,135,.16))}',
    '#' + NAV_POP_ID + ' .ht-pop-theme-row{display:flex;align-items:center;justify-content:space-between;margin-bottom:7px;padding:0 2px}',
    '#' + NAV_POP_ID + ' .ht-pop-theme-seg{display:grid;grid-template-columns:repeat(5,1fr);gap:3px;padding:3px;border-radius:999px;background:var(--fill-2,rgba(125,125,135,.11))}',
    '#' + NAV_POP_ID + ' .ht-pop-theme-seg button{appearance:none;border:0;background:transparent;color:var(--ink-2,inherit);height:26px;padding:0 4px;border-radius:999px;font-size:11.5px;font-family:inherit;cursor:pointer;white-space:nowrap;transition:background-color .14s ease,color .14s ease,box-shadow .14s ease}',
    '#' + NAV_POP_ID + ' .ht-pop-theme-seg button:hover{color:var(--ink,inherit)}',
    '#' + NAV_POP_ID + ' .ht-pop-theme-seg button[aria-pressed="true"]{background:var(--raise,#ffffff);color:var(--ink,#18181b);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.12)}',
    ':is(html.dark,body.dark,body.dark-theme,body.theme-dark,html[data-theme="dark"],body[data-theme="dark"],body[data-hos-theme="dark"],body[data-mochi-theme="dark"]):not([data-harness-theme="1"]) #' + NAV_POP_ID + ' .ht-pop-theme-seg button[aria-pressed="true"]{background:rgba(255,255,255,.18);color:#ffffff}',
    '#' + NAV_POP_ID + ' .ht-pop-foot{margin-top:8px;padding-top:8px;border-top:1px solid var(--line,rgba(125,125,135,.16))}',
    '#' + NAV_POP_ID + ' .ht-pop-settings-btn{display:flex;align-items:center;justify-content:space-between;width:100%;appearance:none;border:0;background:var(--fill-1,rgba(125,125,135,.08));color:var(--ink,inherit);padding:8px 10px;border-radius:10px;font-size:12px;font-weight:500;font-family:inherit;cursor:pointer;transition:background-color .14s ease}',
    '#' + NAV_POP_ID + ' .ht-pop-settings-btn:hover{background:var(--fill-2,rgba(125,125,135,.16))}',
    // 以下兜底样式仅在非套件皮肤状态生效（body:not([data-harness-theme="1"])），绝不覆盖 bridge.css 的视觉
    'body:not([data-harness-theme="1"]) #' + NAV_POP_ID + '{position:fixed;z-index:2147483500;width:272px;max-height:76vh;overflow:auto;padding:12px;border-radius:18px;background:var(--paper,#ffffff);color:var(--ink,#18181b);border:1px solid var(--line,rgba(125,125,135,.22));box-shadow:0 14px 32px rgba(0,0,0,.18);font-family:var(--sans,-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif)}',
    ':is(html.dark,body.dark,body.dark-theme,body.theme-dark,html[data-theme="dark"],body[data-theme="dark"],body[data-hos-theme="dark"],body[data-mochi-theme="dark"]):not([data-harness-theme="1"]) #' + NAV_POP_ID + '{background:#1e2026;color:#f4f4f6;border-color:rgba(255,255,255,.14)}',
    'body:not([data-harness-theme="1"]) #' + NAV_POP_ID + ' .ht-pop-head{display:flex;align-items:center;justify-content:space-between;padding:2px 4px 10px;border-bottom:1px solid var(--line,rgba(125,125,135,.16));margin-bottom:6px}',
    'body:not([data-harness-theme="1"]) #' + NAV_POP_ID + ' .ht-pop-title{font-size:12.5px;font-weight:600}',
    'body:not([data-harness-theme="1"]) #' + NAV_POP_ID + ' .ht-pop-reset{border:0;background:rgba(125,125,135,.12);color:inherit;font-size:11.5px;cursor:pointer;padding:3px 10px;border-radius:999px}',
    'body:not([data-harness-theme="1"]) #' + NAV_POP_ID + ' .ht-pop-item{display:flex;align-items:center;justify-content:space-between;width:100%;border:0;background:transparent;color:inherit;padding:7px 8px;border-radius:10px;font-size:12.5px;cursor:pointer;text-align:left}',
    'body:not([data-harness-theme="1"]) #' + NAV_POP_ID + ' .ht-pop-item:hover{background:rgba(125,125,135,.1)}',
    'body:not([data-harness-theme="1"]) #' + NAV_POP_ID + ' .ht-pop-chk{width:18px;height:18px;border-radius:999px;border:1.5px solid rgba(125,125,135,.35);display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#ffffff}',
    'body:not([data-harness-theme="1"]) #' + NAV_POP_ID + ' .ht-pop-item[data-visible="1"] .ht-pop-chk{background:#7c5cfa;border-color:#7c5cfa;color:#ffffff}',
  ].join('\n');

  let stopped = false;
  let hiddenNav = new Set();
  let activeEngine = null; // { family: 'archive' | 'mochi', inst }
  let observer = null;
  let themeObserver = null;
  let mediaQuery = null;
  let mediaListener = null;
  let outsideClickHandler = null;
  let unsubBus = null;

  function loadLegacyHiddenNav() {
    try {
      const raw = window.localStorage.getItem(HIDDEN_NAV_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return T.normalizeHiddenNavItems(parsed);
      }
    } catch {}
    return [];
  }

  function saveHiddenNavCache(list) {
    try { window.localStorage.setItem(HIDDEN_NAV_KEY, JSON.stringify(list)); } catch {}
  }

  function readBusHiddenNav() {
    if (typeof Bus.getHiddenNav === 'function') return Bus.getHiddenNav();
    const st = Bus.getState();
    return T.normalizeHiddenNavItems(st && st.hiddenNavItems);
  }

  function syncHiddenNavFromBus() {
    const list = readBusHiddenNav();
    hiddenNav = new Set(list);
    saveHiddenNavCache(list);
  }

  function saveHiddenNav() {
    const list = T.normalizeHiddenNavItems([...hiddenNav]);
    hiddenNav = new Set(list);
    saveHiddenNavCache(list);
    if (typeof Bus.setHiddenNav === 'function') {
      Bus.setHiddenNav(list, { updatedBy: 'host' });
      if (Bus.setHiddenNav.__noPersist) {
        persistToSidecar({ action: 'setHiddenNav', hiddenNavItems: list, updatedBy: 'host' });
      }
    } else {
      persistToSidecar({ action: 'setHiddenNav', hiddenNavItems: list, updatedBy: 'host' });
    }
  }

  function getNavItemKey(el) {
    const tid = (el.getAttribute('data-testid') || '').trim();
    const txt = (el.textContent || '').trim().replace(/\s+/g, ' ');
    const cleanLabel = txt.replace(/v\d+\.\d+\.\d+.*$/, '').replace(/\d+$/, '').trim();
    if (tid && tid !== 'plugin-sidebar-mcp-app-item') return { key: tid, label: cleanLabel || tid };
    return { key: 'text:' + (cleanLabel || txt), label: cleanLabel || txt };
  }

  function collectSidebarNavItems() {
    const navWrap = document.querySelector('[data-testid="sidebar-navigation-items"]');
    if (!navWrap) return [];
    const out = [];
    const els = navWrap.querySelectorAll('a, button');
    for (const el of els) {
      const tid = (el.getAttribute('data-testid') || '').trim();
      if (tid === 'new-conversation-button') continue;
      if (/-(collapse|more|expand)-button$/i.test(tid)) continue;
      const { key, label } = getNavItemKey(el);
      if (!label || label === tid) continue;
      out.push({ el, key, label });
    }
    return out;
  }

  function applyHiddenNav() {
    ensureStyle(NAV_HIDE_STYLE_ID, NAV_HIDE_CSS);
    const items = collectSidebarNavItems();
    for (const item of items) {
      const shouldHide = hiddenNav.has(item.key) || hiddenNav.has('text:' + item.label);
      if (shouldHide) item.el.setAttribute('data-ht-nav-hidden', '1');
      else item.el.removeAttribute('data-ht-nav-hidden');
    }
  }

  function restoreHiddenNav() {
    document.querySelectorAll('[data-ht-nav-hidden]').forEach((el) => el.removeAttribute('data-ht-nav-hidden'));
  }

  function ensureStyle(id, cssText) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('style');
      el.id = id;
      el.setAttribute('data-harness-theme-style', '1');
      (document.head || document.documentElement).appendChild(el);
    }
    if (el.textContent !== cssText) el.textContent = cssText;
    return el;
  }

  function removeStyle(id) {
    const el = document.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  // 若用户本机尚未移除旧独立插件 tiny-mochi / agy-harness-os，先温和暂停其外部实例防止双份注入冲突
  function pauseLegacyExternalPeers() {
    for (const key of ['__tinyMochi', '__agyHarnessOs']) {
      const peer = window[key];
      if (peer && peer !== (activeEngine && activeEngine.inst) && typeof peer.updateSettings === 'function') {
        try {
          const ps = typeof peer.getSettings === 'function' ? peer.getSettings() : null;
          if (!ps || ps.enabled !== false) peer.updateSettings({ enabled: false });
        } catch {}
      }
    }
  }

  function teardownSuiteHost(keepDock = false) {
    removeStyle(SPEC_STYLE_ID);
    removeStyle(BRIDGE_STYLE_ID);
    const brand = document.getElementById(BRAND_ID);
    if (brand && brand.parentNode) brand.parentNode.removeChild(brand);
    restoreNewConversationIcon();
    if (!keepDock) {
      const dock = document.getElementById(DOCK_ID);
      if (dock && dock.parentNode) dock.parentNode.removeChild(dock);
    }
    const html = document.documentElement;
    const body = document.body;
    if (html) {
      html.removeAttribute('data-harness-theme');
      html.removeAttribute('data-palette');
    }
    if (body) {
      body.removeAttribute('data-harness-theme');
      body.removeAttribute('data-palette');
    }
  }

  function svgNode(tag, attrs, children) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const c of children) el.appendChild(c);
    }
    return el;
  }

  function makeSlidersIcon() {
    return svgNode('svg', {
      viewBox: '0 0 16 16',
      fill: 'none',
      'aria-hidden': 'true',
    }, [
      svgNode('path', { d: 'M2.5 4.2h11', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round' }),
      svgNode('path', { d: 'M2.5 8h11', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round' }),
      svgNode('path', { d: 'M2.5 11.8h11', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round' }),
      svgNode('circle', { cx: '5.5', cy: '4.2', r: '1.35', fill: 'currentColor' }),
      svgNode('circle', { cx: '10.5', cy: '8', r: '1.35', fill: 'currentColor' }),
      svgNode('circle', { cx: '6.8', cy: '11.8', r: '1.35', fill: 'currentColor' }),
    ]);
  }

  function removeFloatingNavTrigger() {
    const btn = document.getElementById(FLOAT_NAV_BTN_ID);
    if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
    const bar = document.getElementById(FLOAT_NAV_BAR_ID);
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
  }

  function getOrCreateFloatingBtn() {
    const existing = document.getElementById(FLOAT_NAV_BTN_ID);
    if (existing) return existing;
    const btn = document.createElement('button');
    btn.id = FLOAT_NAV_BTN_ID;
    btn.type = 'button';
    btn.dataset.tip = '外观切换与侧栏菜单管理';
    btn.setAttribute('aria-label', '外观切换与侧栏菜单管理');
    btn.setAttribute('aria-expanded', 'false');
    btn.appendChild(makeSlidersIcon());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openNavPopover(btn);
    });
    return btn;
  }

  function mountFloatingNavTrigger(familyOverride) {
    ensureStyle(SETTINGS_STYLE_ID, SETTINGS_WIDGET_CSS);
    const eff = Bus.getEffective('host');
    const family = familyOverride || (eff.active ? eff.family : 'native');
    const btn = getOrCreateFloatingBtn();

    // 1. 档案皮肤：嵌进 .hos-brand-flow 副标题行最右侧（与 AGENTIC WORKBENCH 同行对齐）
    if (family === 'archive') {
      const hosBrand = document.querySelector('.hos-brand-flow');
      if (hosBrand) {
        const oldBar = document.getElementById(FLOAT_NAV_BAR_ID);
        if (oldBar && oldBar.parentNode) oldBar.parentNode.removeChild(oldBar);
        let subrow = hosBrand.querySelector('.ht-hos-subrow');
        if (!subrow) {
          subrow = document.createElement('div');
          subrow.className = 'ht-hos-subrow';
          const b2 = hosBrand.querySelector('.b2');
          if (b2) subrow.appendChild(b2);
          hosBrand.appendChild(subrow);
        }
        if (btn.parentElement !== subrow) subrow.appendChild(btn);
        return;
      }
    }

    // 2. 麻薯皮肤：嵌进 .mochi-brand-flow 右侧（与 .m-badge 并排右对齐）
    if (family === 'mochi') {
      const mochiBrand = document.querySelector('.mochi-brand-flow');
      if (mochiBrand) {
        const oldBar = document.getElementById(FLOAT_NAV_BAR_ID);
        if (oldBar && oldBar.parentNode) oldBar.parentNode.removeChild(oldBar);
        let acts = mochiBrand.querySelector('.ht-mochi-acts');
        if (!acts) {
          acts = document.createElement('div');
          acts.className = 'ht-mochi-acts';
          const badge = mochiBrand.querySelector('.m-badge');
          if (badge) acts.appendChild(badge);
          mochiBrand.appendChild(acts);
        }
        if (btn.parentElement !== acts) acts.appendChild(btn);
        return;
      }
    }

    // 3. 原版皮肤或引擎品牌头尚未挂载时的通用流式顶行：与档案/麻薯保持一致，优先插在「新建对话」正上方
    const navWrap = document.querySelector('[data-testid="sidebar-navigation-items"]');
    const newBtn = document.querySelector('[data-testid="new-conversation-button"]');
    let anchor = null;
    if (newBtn && newBtn.parentElement) {
      anchor = newBtn;
      while (
        anchor.parentElement
        && anchor.parentElement.getAttribute('data-testid') !== 'sidebar-split'
        && getComputedStyle(anchor.parentElement).flexDirection === 'row'
      ) {
        anchor = anchor.parentElement;
      }
    } else if (navWrap && navWrap.parentElement) {
      anchor = navWrap;
    }
    if (!anchor || !anchor.parentElement) return;
    const host = anchor.parentElement;
    let bar = document.getElementById(FLOAT_NAV_BAR_ID);
    if (!bar) {
      bar = document.createElement('div');
      bar.id = FLOAT_NAV_BAR_ID;
      bar.setAttribute('data-ag-no-i18n', '');
      const lbl = document.createElement('span');
      lbl.className = 'ht-float-label';
      lbl.textContent = 'Antigravity';
      bar.appendChild(lbl);
    }
    if (bar.parentElement !== host || bar.nextElementSibling !== anchor) {
      host.insertBefore(bar, anchor);
    }
    if (btn.parentElement !== bar) bar.appendChild(btn);
  }

  function mountSuiteBrandHeader() {
    removeFloatingNavTrigger();
    ensureStyle(SETTINGS_STYLE_ID, SETTINGS_WIDGET_CSS);
    const navWrap = document.querySelector('[data-testid="sidebar-navigation-items"]');
    if (!navWrap || !navWrap.parentElement) return;
    const host = navWrap.parentElement;
    const existing = document.getElementById(BRAND_ID);
    if (existing) {
      if (existing.parentElement !== host || existing.nextElementSibling !== navWrap) {
        host.insertBefore(existing, navWrap);
      }
      return;
    }
    const brand = document.createElement('div');
    brand.id = BRAND_ID;
    brand.setAttribute('data-ag-no-i18n', '');
    const left = document.createElement('div');
    left.className = 'ht-brand-left';
    const agyIcon = svgNode('svg', {
      class: 'ht-brand-logo',
      viewBox: '0 0 24 24',
      fill: 'none',
      'aria-hidden': 'true',
    }, [
      svgNode('path', {
        d: 'M4.8 18.6C6.9 11.4 9.5 5.4 12 5.4c2.5 0 5.1 6 7.2 13.2',
        stroke: 'currentColor',
        'stroke-width': '2.3',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
      svgNode('path', {
        d: 'M7.7 15.2c1.5-1.1 2.9-1.6 4.3-1.6s2.8.5 4.3 1.6',
        stroke: 'currentColor',
        'stroke-width': '2.1',
        'stroke-linecap': 'round',
      }),
    ]);
    const name = document.createElement('span');
    name.className = 'ht-brand-name';
    name.textContent = 'Antigravity';
    left.appendChild(agyIcon);
    left.appendChild(name);

    const actions = document.createElement('div');
    actions.className = 'ht-brand-actions';
    const custBtn = document.createElement('button');
    custBtn.id = 'harness-theme-brand-nav-btn';
    custBtn.type = 'button';
    custBtn.className = 'ht-brand-icon-btn';
    custBtn.dataset.tip = '外观切换与侧栏菜单管理';
    custBtn.setAttribute('aria-label', '外观切换与侧栏菜单管理');
    custBtn.setAttribute('aria-expanded', 'false');
    custBtn.appendChild(makeSlidersIcon());
    custBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openNavPopover(custBtn);
    });
    actions.appendChild(custBtn);
    brand.appendChild(left);
    brand.appendChild(actions);
    host.insertBefore(brand, navWrap);
  }

  function makeComposeIcon() {
    // 视觉规范库 icons.js -> compose (lucide/square-pen，16px 线宽 1.9 + 双层淡填充)
    return svgNode('svg', {
      class: 'h-i ht-new-conv-icon',
      viewBox: '0 0 24 24',
      width: '16',
      height: '16',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.9',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    }, [
      svgNode('g', {
        class: 'h-i__f',
        stroke: 'none',
        style: 'fill:var(--icon-tint,currentColor);opacity:var(--icon-fill,.16)',
      }, [
        svgNode('path', {
          d: 'M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1 -0.853 0.505l-2.873 0.84a0.5 0.5 0 0 1 -0.62 -0.62l0.84 -2.873a2 2 0 0 1 0.506 -0.852z',
        }),
      ]),
      svgNode('path', { d: 'M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' }),
      svgNode('path', { d: 'M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z' }),
    ]);
  }

  function mountNewConversationIcon() {
    const btn = document.querySelector('[data-testid="new-conversation-button"]');
    if (!btn) return;
    if (btn.querySelector('svg.ht-new-conv-icon')) return;
    const origSvg = btn.querySelector('svg:not(.ht-new-conv-icon)');
    if (!origSvg || !origSvg.parentElement) return;
    origSvg.setAttribute('data-ht-orig-icon', '1');
    origSvg.parentElement.insertBefore(makeComposeIcon(), origSvg);
  }

  function restoreNewConversationIcon() {
    const btn = document.querySelector('[data-testid="new-conversation-button"]');
    if (!btn) return;
    btn.querySelectorAll('svg.ht-new-conv-icon').forEach((el) => el.remove());
    btn.querySelectorAll('svg[data-ht-orig-icon="1"]').forEach((el) => el.removeAttribute('data-ht-orig-icon'));
  }

  function teardownExternalEngine() {
    if (!activeEngine) return;
    try {
      if (activeEngine.inst && typeof activeEngine.inst.stop === 'function') {
        activeEngine.inst.stop();
      }
    } catch {}
    activeEngine = null;
  }

  function findSidebarColumn() {
    const split = document.querySelector('[data-testid="sidebar-split"] > div:first-child');
    if (!split) return null;
    const settingsBtn = [...split.querySelectorAll('button, a')].find((el) => /^(设置|Settings)$/i.test((el.textContent || '').trim()));
    if (settingsBtn && settingsBtn.parentElement && settingsBtn.parentElement.parentElement) {
      return settingsBtn.parentElement.parentElement;
    }
    return split.querySelector('.flex-col') || null;
  }

  function closeNavPopover() {
    const pop = document.getElementById(NAV_POP_ID);
    if (pop && pop.parentNode) pop.parentNode.removeChild(pop);
    for (const id of ['harness-theme-brand-nav-btn', FLOAT_NAV_BTN_ID]) {
      const btn = document.getElementById(id);
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
    if (outsideClickHandler) {
      document.removeEventListener('pointerdown', outsideClickHandler, true);
      outsideClickHandler = null;
    }
  }

  function openNavPopover(anchorEl) {
    ensureStyle(SETTINGS_STYLE_ID, SETTINGS_WIDGET_CSS);
    if (document.getElementById(NAV_POP_ID)) {
      closeNavPopover();
      return;
    }
    const items = collectSidebarNavItems();
    const eff = Bus.getEffective('host');
    const pop = document.createElement('div');
    pop.id = NAV_POP_ID;

    // 区块 1：快捷外观切换（素白 / 春带彩 / 暗夜 + 右侧轻量原版还原）
    const themeSec = document.createElement('div');
    themeSec.className = 'ht-pop-theme-sec';
    const themeRow = document.createElement('div');
    themeRow.className = 'ht-pop-theme-row';
    const themeTitle = document.createElement('span');
    themeTitle.className = 'ht-pop-title';
    themeTitle.textContent = '外观风格';
    const nativeBtn = document.createElement('button');
    nativeBtn.type = 'button';
    nativeBtn.className = 'ht-pop-reset';
    nativeBtn.textContent = !eff.active ? '当前原版' : '恢复原版';
    nativeBtn.addEventListener('click', () => {
      Bus.disableHost();
      closeNavPopover();
    });
    themeRow.appendChild(themeTitle);
    themeRow.appendChild(nativeBtn);
    themeSec.appendChild(themeRow);

    const themeSeg = document.createElement('div');
    themeSeg.className = 'ht-pop-theme-seg';
    const quickThemes = [
      { family: 'suite', variant: 'her', label: '素白' },
      { family: 'suite', variant: 'spring', label: '春带彩' },
      { family: 'suite', variant: 'night', label: '暗夜' },
      { family: 'archive', variant: 'classic', label: '档案' },
      { family: 'mochi', variant: 'peach', label: '麻薯' },
    ];
    for (const qt of quickThemes) {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.textContent = qt.label;
      const isCurrent = eff.active && (
        qt.family === 'suite'
          ? (eff.family === 'suite' && eff.variant === qt.variant)
          : eff.family === qt.family
      );
      tb.setAttribute('aria-pressed', String(isCurrent));
      tb.addEventListener('click', () => {
        Bus.setGlobal({ enabled: true, family: qt.family, variant: qt.variant });
        themeSeg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === tb)));
        nativeBtn.textContent = '恢复原版';
      });
      themeSeg.appendChild(tb);
    }
    themeSec.appendChild(themeSeg);
    pop.appendChild(themeSec);

    // 区块 2：侧栏菜单显示管理
    const head = document.createElement('div');
    head.className = 'ht-pop-head';
    const title = document.createElement('span');
    title.className = 'ht-pop-title';
    title.textContent = '侧栏菜单显示管理';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'ht-pop-reset';
    resetBtn.textContent = '全部显示';
    resetBtn.addEventListener('click', () => {
      hiddenNav.clear();
      saveHiddenNav();
      applyHiddenNav();
      const liveAnchor = (anchorEl && document.contains(anchorEl))
        ? anchorEl
        : (document.getElementById('harness-theme-brand-nav-btn') || document.getElementById(FLOAT_NAV_BTN_ID));
      closeNavPopover();
      openNavPopover(liveAnchor);
    });
    head.appendChild(title);
    head.appendChild(resetBtn);
    pop.appendChild(head);

    const byLabel = new Map();
    for (const it of items) {
      if (!byLabel.has(it.label)) byLabel.set(it.label, { label: it.label, keys: [] });
      byLabel.get(it.label).keys.push(it.key);
    }

    for (const entry of byLabel.values()) {
      const isHidden = entry.keys.every((k) => hiddenNav.has(k) || hiddenNav.has('text:' + entry.label));
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'ht-pop-item';
      row.setAttribute('data-visible', isHidden ? '0' : '1');
      const lbl = document.createElement('span');
      lbl.textContent = entry.label;
      const chk = document.createElement('span');
      chk.className = 'ht-pop-chk';
      chk.textContent = isHidden ? '' : '✓';
      row.appendChild(lbl);
      row.appendChild(chk);
      row.addEventListener('click', () => {
        const nextVis = row.getAttribute('data-visible') !== '1';
        for (const k of entry.keys) {
          if (nextVis) hiddenNav.delete(k);
          else hiddenNav.add(k);
        }
        if (nextVis) hiddenNav.delete('text:' + entry.label);
        else hiddenNav.add('text:' + entry.label);
        saveHiddenNav();
        applyHiddenNav();
        row.setAttribute('data-visible', nextVis ? '1' : '0');
        chk.textContent = nextVis ? '✓' : '';
      });
      pop.appendChild(row);
    }

    // 区块 3：快捷直达 Harness Studio 全局设置
    const foot = document.createElement('div');
    foot.className = 'ht-pop-foot';
    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'ht-pop-settings-btn';
    const sLbl = document.createElement('span');
    sLbl.textContent = 'Harness Studio 全局设置';
    const sArr = document.createElement('span');
    sArr.textContent = '→';
    settingsBtn.appendChild(sLbl);
    settingsBtn.appendChild(sArr);
    settingsBtn.addEventListener('click', () => {
      closeNavPopover();
      if (window.__harnessStudio && typeof window.__harnessStudio.open === 'function') {
        window.__harnessStudio.open('appearance');
      }
    });
    foot.appendChild(settingsBtn);
    pop.appendChild(foot);

    document.body.appendChild(pop);
    const rect = anchorEl ? anchorEl.getBoundingClientRect() : { left: 16, top: window.innerHeight - 60, bottom: window.innerHeight - 28 };
    const popRect = pop.getBoundingClientRect();
    pop.style.left = Math.min(Math.max(12, rect.left), window.innerWidth - popRect.width - 12) + 'px';
    const openDown = rect.top < window.innerHeight / 2;
    const top = openDown
      ? Math.min(window.innerHeight - popRect.height - 12, (rect.bottom || rect.top + 32) + 8)
      : Math.max(12, rect.top - popRect.height - 8);
    pop.style.top = top + 'px';

    if (anchorEl) anchorEl.setAttribute('aria-expanded', 'true');
    outsideClickHandler = (ev) => {
      if (pop.contains(ev.target)) return;
      if (anchorEl && anchorEl.contains(ev.target)) return;
      closeNavPopover();
    };
    document.addEventListener('pointerdown', outsideClickHandler, true);
  }

  function mountSuiteSidebarDock() {
    // 底部重复切肤条已收拢至左上角常驻菜单入口，把左下角空间完整还给原生 Settings
    const existing = document.getElementById(DOCK_ID);
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  }

  function applyHostState() {
    if (stopped) return;
    const eff = Bus.getEffective('host');
    const html = document.documentElement;
    const body = document.body;

    if (!eff.active) {
      teardownSuiteHost();
      teardownExternalEngine();
      if (html) {
        html.removeAttribute('data-theme-family');
        html.removeAttribute('data-theme-variant');
        html.removeAttribute('data-theme-mode');
      }
      if (body) {
        body.removeAttribute('data-theme-family');
        body.removeAttribute('data-theme-variant');
        body.removeAttribute('data-theme-mode');
      }
      applyHiddenNav();
      mountFloatingNavTrigger('native');
      mountFallbackSettingsSection();
      return;
    }

    pauseLegacyExternalPeers();

    if (html) {
      html.setAttribute('data-theme-family', eff.family);
      html.setAttribute('data-theme-variant', eff.variant);
      html.setAttribute('data-theme-mode', eff.mode);
    }
    if (body) {
      body.setAttribute('data-theme-family', eff.family);
      body.setAttribute('data-theme-variant', eff.variant);
      body.setAttribute('data-theme-mode', eff.mode);
    }

    if (eff.family === 'suite') {
      teardownExternalEngine();
      ensureStyle(SPEC_STYLE_ID, boot.tokensCss || '');
      ensureStyle(BRIDGE_STYLE_ID, boot.bridgeCss || '');
      if (html) {
        html.setAttribute('data-harness-theme', '1');
        html.setAttribute('data-palette', eff.legacyPalette);
      }
      if (body) {
        body.setAttribute('data-harness-theme', '1');
        body.setAttribute('data-palette', eff.legacyPalette);
      }
      mountSuiteBrandHeader();
      mountNewConversationIcon();
      mountSuiteSidebarDock(eff);
    } else if (eff.family === 'archive') {
      teardownSuiteHost();
      const engineCfg = {
        managedByUnified: true,
        enabled: true,
        appearance: eff.appearance,
        accent: eff.accent || '#ff6b00',
        chassis: Boolean(eff.options.chassis),
        seasonal: eff.options.seasonal || 'color',
        reduceMotion: Boolean(eff.options.reduceMotion),
      };
      if (activeEngine && activeEngine.family === 'archive') {
        activeEngine.inst.updateSettings(engineCfg, true);
      } else {
        teardownExternalEngine();
        if (window.__agyHarnessOsFactory && typeof window.__agyHarnessOsFactory.createHarnessOs === 'function') {
          const inst = window.__agyHarnessOsFactory.createHarnessOs(window, engineCfg);
          activeEngine = { family: 'archive', inst };
          inst.boot();
        }
      }
      mountFloatingNavTrigger('archive');
    } else if (eff.family === 'mochi') {
      teardownSuiteHost();
      const engineCfg = {
        managedByUnified: true,
        enabled: true,
        appearance: eff.appearance,
        variant: eff.variant || 'peach',
        accent: eff.accent || T.getDefaultAccent('mochi', eff.variant || 'peach'),
        frost: eff.options.frost || 'medium',
        seasonal: eff.options.seasonal || 'color',
        companion: Boolean(eff.options.companion),
        reduceMotion: Boolean(eff.options.reduceMotion),
      };
      if (activeEngine && activeEngine.family === 'mochi') {
        activeEngine.inst.updateSettings(engineCfg, true);
      } else {
        teardownExternalEngine();
        if (window.__tinyMochiFactory && typeof window.__tinyMochiFactory.createTinyMochi === 'function') {
          const inst = window.__tinyMochiFactory.createTinyMochi(window, engineCfg);
          activeEngine = { family: 'mochi', inst };
          inst.boot();
        }
      }
      mountFloatingNavTrigger('mochi');
    }

    applyHiddenNav();
    mountFallbackSettingsSection();
  }

  function findAppearanceContainer() {
    const dialogs = document.querySelectorAll('[role="dialog"]');
    for (const dlg of dialogs) {
      const headings = dlg.querySelectorAll('h1, h2, h3, [role="heading"], div, span');
      let found = null;
      for (const h of headings) {
        if (h.closest && h.closest('#' + SETTINGS_SEC_ID)) continue;
        const txt = (h.textContent || '').trim();
        if (/^(强调色|Accent Color|外观|Appearance)$/i.test(txt) && h.children.length === 0) {
          if (h.closest('nav, aside, button')) continue;
          found = h;
          break;
        }
      }
      if (found) {
        let cur = found.parentElement;
        while (cur && cur !== dlg) {
          const st = window.getComputedStyle(cur);
          if ((st.overflowY === 'auto' || st.overflowY === 'scroll') && cur.clientWidth > 260) {
            return cur.firstElementChild || cur;
          }
          cur = cur.parentElement;
        }
      }
    }
    return null;
  }

  function makeSegRow(title, desc, buttons) {
    const row = document.createElement('div');
    row.className = 'ht-row';
    const lbl = document.createElement('div');
    lbl.className = 'ht-row-label';
    const b = document.createElement('b');
    b.textContent = title;
    const s = document.createElement('small');
    s.textContent = desc;
    lbl.appendChild(b);
    lbl.appendChild(s);
    const seg = document.createElement('div');
    seg.className = 'ht-seg';
    for (const item of buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = item.label;
      btn.setAttribute('aria-pressed', String(Boolean(item.active)));
      btn.addEventListener('click', item.onClick);
      seg.appendChild(btn);
    }
    row.appendChild(lbl);
    row.appendChild(seg);
    return row;
  }

  // 当未挂载 Harness Studio 引导中心时，在原生「设置 → 外观」挂载纯 DOM 控制卡
  function mountFallbackSettingsSection() {
    if (window.__harnessStudio) {
      const stale = document.getElementById(SETTINGS_SEC_ID);
      if (stale && stale.parentNode) stale.parentNode.removeChild(stale);
      return;
    }
    const container = findAppearanceContainer();
    if (!container) return;
    ensureStyle(SETTINGS_STYLE_ID, SETTINGS_WIDGET_CSS);

    const old = document.getElementById(SETTINGS_SEC_ID);
    if (old && old.parentNode) old.parentNode.removeChild(old);

    const st = Bus.getState();
    const g = st.global;

    const sec = document.createElement('section');
    sec.id = SETTINGS_SEC_ID;

    const head = document.createElement('div');
    head.className = 'ht-sec-head';
    const title = document.createElement('span');
    title.className = 'ht-sec-title';
    title.textContent = 'Harness Studio 统一主题';
    const badge = document.createElement('span');
    badge.className = 'ht-sec-badge';
    badge.textContent = '全模块联动';
    head.appendChild(title);
    head.appendChild(badge);
    sec.appendChild(head);

    sec.appendChild(makeSegRow(
      '启用统一主题皮肤',
      '同步联动 Antigravity 主界面、全部 6 个业务模块与独立网页端。',
      [
        { label: g.enabled ? '已启用' : '已停用', active: g.enabled, onClick: () => (g.enabled ? Bus.disableHost() : Bus.setGlobal({ enabled: true }, { clearOverrides: false })) },
      ],
    ));

    sec.appendChild(makeSegRow(
      '主题系列',
      '切换全局主题家族后，所有模块将统一跟随新主题。',
      [
        { label: '套件', active: g.enabled && g.family === 'suite', onClick: () => Bus.setGlobal({ enabled: true, family: 'suite', variant: g.family === 'suite' ? g.variant : 'spring' }) },
        { label: '档案', active: g.enabled && g.family === 'archive', onClick: () => Bus.setGlobal({ enabled: true, family: 'archive', variant: 'default' }) },
        { label: '麻薯', active: g.enabled && g.family === 'mochi', onClick: () => Bus.setGlobal({ enabled: true, family: 'mochi', variant: g.family === 'mochi' ? g.variant : 'peach' }) },
      ],
    ));

    if (g.enabled && g.family === 'suite') {
      sec.appendChild(makeSegRow(
        '套件配色',
        '素白磨砂、春带彩、暗夜或跟随系统自动切换。',
        T.getPack('suite').variants.map((v) => ({
          label: v.name,
          active: g.variant === v.id,
          onClick: () => Bus.setGlobal({ enabled: true, family: 'suite', variant: v.id }),
        })),
      ));
    } else if (g.enabled && g.family === 'mochi') {
      sec.appendChild(makeSegRow(
        '麻薯配色',
        '晴空云朵、白桃奶冻、黑白芝麻、液态糖果。',
        T.getPack('mochi').variants.map((v) => ({
          label: v.name,
          active: g.variant === v.id,
          onClick: () => Bus.setGlobal({ enabled: true, family: 'mochi', variant: v.id }),
        })),
      ));
    }

    if (g.enabled && (g.family === 'archive' || g.family === 'mochi')) {
      sec.appendChild(makeSegRow(
        '浅色 / 深色模式',
        '手动锁定浅色、深色，或自动跟随宿主。',
        [
          { label: '浅色', active: g.appearance === 'light', onClick: () => Bus.setGlobal({ enabled: true, family: g.family, variant: g.variant, appearance: 'light' }) },
          { label: '深色', active: g.appearance === 'dark', onClick: () => Bus.setGlobal({ enabled: true, family: g.family, variant: g.variant, appearance: 'dark' }) },
          { label: '自动', active: g.appearance === 'auto', onClick: () => Bus.setGlobal({ enabled: true, family: g.family, variant: g.variant, appearance: 'auto' }) },
        ],
      ));
    }

    container.appendChild(sec);
  }

  function startObservers() {
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => {
      if (stopped) return;
      applyHiddenNav();
      const eff = Bus.getEffective('host');
      if (eff.active && eff.family === 'suite') {
        if (!document.getElementById(BRAND_ID)) mountSuiteBrandHeader();
        mountNewConversationIcon();
      } else {
        const fam = eff.active ? eff.family : 'native';
        const btn = document.getElementById(FLOAT_NAV_BTN_ID);
        const needsRelocate = !btn
          || (fam === 'archive' && document.querySelector('.hos-brand-flow') && !btn.closest('.hos-brand-flow'))
          || (fam === 'mochi' && document.querySelector('.mochi-brand-flow') && !btn.closest('.mochi-brand-flow'));
        if (needsRelocate) {
          mountFloatingNavTrigger(fam);
        }
      }
      if (!window.__harnessStudio && !document.getElementById(SETTINGS_SEC_ID)) {
        mountFallbackSettingsSection();
      }
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }

    if (themeObserver) themeObserver.disconnect();
    themeObserver = new MutationObserver(() => {
      if (stopped) return;
      const eff = Bus.getEffective('host');
      if (eff.active && eff.appearance === 'auto') {
        applyHostState();
      }
    });
    if (document.documentElement) {
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    }

    if (window.matchMedia) {
      mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      mediaListener = () => {
        if (!stopped) applyHostState();
      };
      if (mediaQuery.addEventListener) mediaQuery.addEventListener('change', mediaListener);
    }
  }

  function persistToSidecar(actionPayload) {
    const fn = window[boot.binding];
    if (typeof fn === 'function') {
      try { fn(JSON.stringify(actionPayload)); } catch {}
    }
  }

  function stop() {
    stopped = true;
    closeNavPopover();
    if (unsubBus) { unsubBus(); unsubBus = null; }
    Bus.registerGlobalPersister(null);
    if (observer) { observer.disconnect(); observer = null; }
    if (themeObserver) { themeObserver.disconnect(); themeObserver = null; }
    if (mediaQuery && mediaListener && mediaQuery.removeEventListener) {
      mediaQuery.removeEventListener('change', mediaListener);
    }
    teardownSuiteHost();
    teardownExternalEngine();
    removeFloatingNavTrigger();
    removeStyle(NAV_HIDE_STYLE_ID);
    removeStyle(SETTINGS_STYLE_ID);
    restoreHiddenNav();
    const sec = document.getElementById(SETTINGS_SEC_ID);
    if (sec && sec.parentNode) sec.parentNode.removeChild(sec);
    if (document.documentElement) {
      document.documentElement.removeAttribute('data-theme-family');
      document.documentElement.removeAttribute('data-theme-variant');
      document.documentElement.removeAttribute('data-theme-mode');
    }
    if (document.body) {
      document.body.removeAttribute('data-theme-family');
      document.body.removeAttribute('data-theme-variant');
      document.body.removeAttribute('data-theme-mode');
    }
  }

  // 注册全局持久化器并注入初始状态
  Bus.registerGlobalPersister(persistToSidecar);
  if (boot.themeState) {
    Bus.ingestState(boot.themeState, { reason: 'boot', force: true });
  }
  const initialDiskHidden = readBusHiddenNav();
  if (initialDiskHidden.length > 0) {
    hiddenNav = new Set(initialDiskHidden);
    saveHiddenNavCache(initialDiskHidden);
  } else {
    const legacyHidden = loadLegacyHiddenNav();
    if (legacyHidden.length > 0) {
      hiddenNav = new Set(legacyHidden);
      saveHiddenNav();
    } else {
      hiddenNav = new Set();
    }
  }
  unsubBus = Bus.subscribe((detail) => {
    if (stopped) return;
    syncHiddenNavFromBus();
    if (detail && detail.reason === 'hidden-nav-change') {
      applyHiddenNav();
      return;
    }
    applyHostState();
  });

  function getCompatSettings() {
    const st = Bus.getState();
    const g = st.global;
    return {
      enabled: Boolean(g.enabled),
      palette: g.family === 'suite' ? g.variant : (g.appearance === 'dark' ? 'night' : g.appearance === 'light' ? 'her' : 'auto'),
      family: g.family,
      variant: g.variant,
      appearance: g.appearance,
      accent: g.accent,
      options: { ...(g.options || {}) },
      overrides: { ...(st.overrides || {}) },
      showSidebarPill: Boolean(g.options && g.options.showSidebarPill),
    };
  }

  window.__harnessTheme = {
    codeHash: boot.codeHash,
    getState: () => Bus.getState(),
    getSettings: getCompatSettings,
    ingestState: (nextState) => Bus.ingestState(nextState, { reason: 'sidecar-sync', force: true }),
    refreshConfig: (nextState) => Bus.ingestState(nextState, { reason: 'sidecar-sync', force: true }),
    setGlobalTheme: (patch, opts) => Bus.setGlobal(patch, opts),
    disableHostTheme: () => Bus.disableHost(),
    setModuleOverride: (moduleId, sel) => Bus.setModuleOverride(moduleId, sel),
    clearAllOverrides: () => {
      const g = Bus.getState().global;
      Bus.setGlobal({ family: g.family, variant: g.variant, appearance: g.appearance, enabled: g.enabled }, { clearOverrides: true });
    },
    updateSettings: (patch) => {
      if (!patch || typeof patch !== 'object') return;
      if (patch.enabled === false && !patch.family && !patch.palette && !patch.variant) {
        Bus.disableHost();
        return;
      }
      Bus.setGlobal(patch, {
        clearOverrides: Boolean(patch.family || patch.variant || patch.appearance || patch.palette),
      });
    },
    setPalette: (m) => Bus.setGlobal({ enabled: true, family: 'suite', variant: m }),
    getSidebarItems: () => collectSidebarNavItems().map((it) => ({
      key: it.key,
      label: it.label,
      visible: !(hiddenNav.has(it.key) || hiddenNav.has('text:' + it.label)),
    })),
    setSidebarItemVisible: (key, visible) => {
      if (!key) return;
      const items = collectSidebarNavItems();
      const matched = items.filter((it) => it.key === key || ('text:' + it.label) === key);
      if (visible) {
        hiddenNav.delete(key);
        for (const it of matched) {
          hiddenNav.delete(it.key);
          hiddenNav.delete('text:' + it.label);
        }
      } else {
        hiddenNav.add(key);
        for (const it of matched) {
          hiddenNav.add(it.key);
          hiddenNav.add('text:' + it.label);
        }
      }
      saveHiddenNav();
      applyHiddenNav();
    },
    resetSidebarItems: () => {
      hiddenNav.clear();
      saveHiddenNav();
      applyHiddenNav();
    },
    stop,
  };

  function bootRun() {
    if (stopped) return;
    startObservers();
    applyHostState();
    setTimeout(() => { if (!stopped) applyHostState(); }, 800);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootRun, { once: true });
  } else {
    bootRun();
  }
})();
