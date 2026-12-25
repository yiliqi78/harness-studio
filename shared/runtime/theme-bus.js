/* Harness Studio · 跨模块统一主题总线（宿主 + Shadow DOM 6 模块 + 独立网页端）
   核心语义：
   - 全局切换（setGlobal）：更新 global 并清空全部单模块 overrides，全端同步联动。
   - 单模块覆盖（setModuleOverride）：仅覆盖该模块；选回「跟随全局」则删除 overrides[moduleId]。
   - 纯 DOM 自绘下拉组件渲染（绝不使用原生选择框）。 */
(function (root) {
  'use strict';

  const T = root.HarnessThemes;
  if (!T) return;

  const BUS_VERSION = '1.3';
  const existingBus = root.HarnessThemeBus;
  if (existingBus && existingBus.__version === BUS_VERSION) {
    return;
  }

  function formatShortLabel(sel) {
    if (!sel) return '素白';
    if (sel.family === 'suite') {
      if (sel.variant === 'her') return '素白';
      if (sel.variant === 'spring') return '春带彩';
      if (sel.variant === 'night') return '暗夜';
      return '跟随系统';
    }
    if (sel.family === 'archive') return '档案';
    if (sel.family === 'mochi') {
      const shortNames = { cloud: '云朵', peach: '白桃', sesame: '芝麻', candy: '糖果' };
      return `麻薯·${shortNames[sel.variant] || '白桃'}`;
    }
    return sel.family;
  }

  function makeSkinPickerApi(busRef) {
    function renderModuleSkinPicker(moduleId, _openDropName, opts = {}) {
      const UI = root.HarnessUI;
      const esc = UI ? UI.esc : (s) => String(s == null ? '' : s).replace(/[&<>"]/g, '');
      const overridden = busRef.isModuleOverridden(moduleId);
      const eff = busRef.getEffective(moduleId);
      const st = busRef.getState();
      const globalShort = st && st.global && st.global.enabled ? formatShortLabel(st.global) : '系统';

      const styleCards = [
        { id: 'suite:her', label: '素白', bg: 'linear-gradient(180deg,#ffffff,#eff0f3)', bar: '#1b1d22' },
        { id: 'suite:spring', label: '春带彩', bg: 'linear-gradient(135deg,#e4d9ff,#faf0c8,#ccf4e5)', bar: '#8b6cf2' },
        { id: 'suite:night', label: '暗夜', bg: 'linear-gradient(180deg,#252832,#14161c)', bar: '#d6dae4' },
        { id: 'family:archive', label: '档案', bg: 'linear-gradient(180deg,#f7f7f5,#ebebe6)', bar: '#ff6b00' },
        { id: 'family:mochi', label: '麻薯', bg: 'linear-gradient(135deg,#ffe9e4,#e3f0ff)', bar: '#ff7e6b' },
      ];

      const activeStyleId = eff.family === 'archive'
        ? 'family:archive'
        : eff.family === 'mochi'
          ? 'family:mochi'
          : `suite:${eff.variant === 'auto' ? (eff.mode === 'dark' ? 'night' : 'her') : eff.variant}`;

      const cardsHtml = styleCards.map((c) => {
        const hit = c.id === activeStyleId;
        const cls = ['h-sk__card', hit ? (overridden ? 'is-on' : 'is-follow') : ''].filter(Boolean).join(' ');
        return `<button type="button" class="${cls}" data-hskin-pick="${c.id}" data-tip="${c.label}" aria-pressed="${hit ? 'true' : 'false'}"><span class="h-sk__swatch" style="background:${c.bg}"><span class="h-sk__bar" style="background:${c.bar}"></span></span><span class="h-sk__name">${c.label}</span></button>`;
      }).join('');

      let subHtml = '';
      if (eff.family === 'mochi' || eff.family === 'archive') {
        const modes = [
          { id: 'auto', label: '自动' },
          { id: 'light', label: '浅' },
          { id: 'dark', label: '深' },
        ];
        const segHtml = `<div class="h-sk__seg" role="group" aria-label="明暗模式">${modes.map((m) => `
          <button type="button" class="${eff.appearance === m.id ? 'is-on' : ''}" data-hskin-app="${m.id}" aria-pressed="${eff.appearance === m.id ? 'true' : 'false'}">${m.label}</button>
        `).join('')}</div>`;

        if (eff.family === 'mochi') {
          const mochiDots = [
            { id: 'cloud', label: '云朵', dot: '#318eff' },
            { id: 'peach', label: '白桃', dot: '#ff7e6b' },
            { id: 'sesame', label: '芝麻', dot: '#222226' },
            { id: 'candy', label: '糖果', dot: '#7364ff' },
          ];
          const dotsHtml = `<div class="h-sk__dots">${mochiDots.map((v) => `
            <button type="button" class="h-sk__vbtn${eff.variant === v.id ? ' is-on' : ''}" data-hskin-var="${v.id}" style="background:${v.dot}" data-tip="麻薯 · ${v.label}" aria-label="${v.label}" aria-pressed="${eff.variant === v.id ? 'true' : 'false'}"></button>
          `).join('')}</div>`;
          subHtml = `<div class="h-sk__sub">${dotsHtml}${segHtml}</div>`;
        } else {
          subHtml = `<div class="h-sk__sub"><span class="h-sk__lbl">明暗</span>${segHtml}</div>`;
        }
      }

      const hasGlobalSettings = Boolean(!opts.hideGlobalLink && root.__harnessStudio && typeof root.__harnessStudio.open === 'function');
      const rightParts = [];
      if (overridden) {
        rightParts.push('<button type="button" class="h-sk__reset" data-hskin-follow="1" data-tip="恢复跟随全局主题">恢复全局</button>');
      } else {
        rightParts.push(`<span class="h-sk__status" data-tip="当前跟随全局：${esc(globalShort)}">跟随全局</span>`);
      }
      if (hasGlobalSettings) {
        rightParts.push('<span class="h-sk__sep" aria-hidden="true">·</span><button type="button" class="h-sk__link" data-hskin-global="1" data-tip="打开全局外观设置">设置 ↗</button>');
      }

      return `<div class="h-sk" data-hskin-picker="${esc(moduleId)}"><div class="h-sk__hd"><span class="h-sk__title">外观</span><span class="h-sk__acts">${rightParts.join('')}</span></div><div class="h-sk__grid">${cardsHtml}</div>${subHtml}</div>`;
    }

    function handleSkinPickerClick(event, moduleId) {
      const target = event && event.target;
      if (!target || typeof target.closest !== 'function' || !target.closest('[data-hskin-picker]')) {
        return { handled: false, openDrop: '', changed: false };
      }

      const globalBtn = target.closest('[data-hskin-global]');
      if (globalBtn) {
        event.preventDefault();
        event.stopPropagation();
        try { root.__harnessStudio && root.__harnessStudio.open && root.__harnessStudio.open('appearance'); } catch {}
        return { handled: true, openDrop: '', changed: false, closeMenu: true };
      }

      const resetBtn = target.closest('[data-hskin-follow]');
      if (resetBtn) {
        event.preventDefault();
        event.stopPropagation();
        busRef.setModuleOverride(moduleId, null);
        return { handled: true, openDrop: '', changed: true };
      }

      const pickBtn = target.closest('[data-hskin-pick]');
      if (pickBtn) {
        event.preventDefault();
        event.stopPropagation();
        const val = pickBtn.getAttribute('data-hskin-pick') || '';
        if (val.startsWith('suite:')) {
          busRef.setModuleOverride(moduleId, { family: 'suite', variant: val.slice(6) });
        } else if (val === 'family:archive') {
          const prev = busRef.getEffective(moduleId);
          busRef.setModuleOverride(moduleId, {
            family: 'archive',
            variant: 'default',
            appearance: prev.family === 'archive' ? prev.appearance : 'auto',
          });
        } else if (val === 'family:mochi') {
          const prev = busRef.getEffective(moduleId);
          busRef.setModuleOverride(moduleId, {
            family: 'mochi',
            variant: prev.family === 'mochi' ? prev.variant : 'peach',
            appearance: prev.family === 'mochi' ? prev.appearance : 'auto',
          });
        }
        return { handled: true, openDrop: '', changed: true };
      }

      const varBtn = target.closest('[data-hskin-var]');
      if (varBtn) {
        event.preventDefault();
        event.stopPropagation();
        const v = varBtn.getAttribute('data-hskin-var') || 'peach';
        const prev = busRef.getEffective(moduleId);
        busRef.setModuleOverride(moduleId, {
          family: 'mochi',
          variant: v,
          appearance: prev.family === 'mochi' ? prev.appearance : 'auto',
        });
        return { handled: true, openDrop: '', changed: true };
      }

      const appBtn = target.closest('[data-hskin-app]');
      if (appBtn) {
        event.preventDefault();
        event.stopPropagation();
        const app = appBtn.getAttribute('data-hskin-app') || 'auto';
        const prev = busRef.getEffective(moduleId);
        busRef.setModuleOverride(moduleId, {
          family: prev.family,
          variant: prev.variant,
          appearance: app,
        });
        return { handled: true, openDrop: '', changed: true };
      }

      event.stopPropagation();
      return { handled: true, openDrop: '', changed: false };
    }

    return { renderModuleSkinPicker, handleSkinPickerClick };
  }

  // 页面里已有旧版本单例总线时，原地热升级 UI 渲染与交互函数，不丢失已有订阅者和状态
  if (existingBus) {
    const upgraded = makeSkinPickerApi(existingBus);
    existingBus.renderModuleSkinPicker = upgraded.renderModuleSkinPicker;
    existingBus.handleSkinPickerClick = upgraded.handleSkinPickerClick;
    if (typeof existingBus.getHiddenNav !== 'function') {
      existingBus.getHiddenNav = () => {
        const st = typeof existingBus.getState === 'function' ? existingBus.getState() : null;
        return T.normalizeHiddenNavItems(st && st.hiddenNavItems);
      };
    }
    if (typeof existingBus.setHiddenNav !== 'function') {
      const upgradedSetHiddenNav = (items, opts = {}) => {
        const cur = typeof existingBus.getState === 'function' ? existingBus.getState() : T.createDefaultState();
        const nextHidden = T.normalizeHiddenNavItems(items);
        const nextState = Object.assign({}, cur, {
          revision: (Number(cur && cur.revision) || 1) + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: String(opts.updatedBy || 'host'),
          hiddenNavItems: nextHidden,
        });
        if (typeof existingBus.ingestState === 'function') {
          existingBus.ingestState(nextState, { reason: 'hidden-nav-change', force: true });
        }
        return nextState;
      };
      upgradedSetHiddenNav.__noPersist = true;
      existingBus.setHiddenNav = upgradedSetHiddenNav;
    }
    existingBus.__version = BUS_VERSION;
    return;
  }

  const STATE_STORAGE_KEY = 'harness_studio_theme_state_v1';
  const LEGACY_PALETTE_KEY = 'harness_ui_palette_v1';
  const THEME_EVENT = 'harness:theme-change';
  const LEGACY_PALETTE_EVENT = 'harness:palette-change';

  let currentState = loadInitialState();
  let hostDarkOverride = null;
  let syncing = false;
  let globalPersister = null; // 由 harness-theme 客户端注入，用于写入 ~/.harness-studio/theme.json
  const modulePersisters = new Map(); // moduleId -> fn(actionPayload)
  const subscribers = new Set();

  function loadInitialState() {
    // 1. 优先读宿主/Sidecar 注入的初始 themeState（直接来自 theme.json）
    const bootCandidates = [
      root.__HARNESS_THEME_BOOT__ && root.__HARNESS_THEME_BOOT__.themeState,
      root.__HARNESS_STUDIO_BOOT__ && root.__HARNESS_STUDIO_BOOT__.themeState,
      root.__DAILY_SESSION_HUB_BOOT__ && root.__DAILY_SESSION_HUB_BOOT__.themeState,
      root.__ROLE_MANAGER_BOOT__ && root.__ROLE_MANAGER_BOOT__.themeState,
      root.__HARNESS_CONTROL_BOOT__ && root.__HARNESS_CONTROL_BOOT__.themeState,
      root.__TINY_INBOX_BOOT__ && root.__TINY_INBOX_BOOT__.themeState,
      root.__MIND_PACK_BOOT__ && root.__MIND_PACK_BOOT__.themeState,
      root.__PRAISE_ME_BOOT__ && root.__PRAISE_ME_BOOT__.themeState,
    ];
    for (const cand of bootCandidates) {
      if (cand && typeof cand === 'object' && cand.global) {
        return T.normalizeState(cand);
      }
    }
    // 2. 其次读 localStorage 缓存
    try {
      const raw = root.localStorage && root.localStorage.getItem(STATE_STORAGE_KEY);
      if (raw) return T.normalizeState(JSON.parse(raw));
    } catch {}
    // 3. 兜底兼容旧版 harness_ui_palette_v1
    const base = T.createDefaultState();
    try {
      const legacyPal = root.localStorage && root.localStorage.getItem(LEGACY_PALETTE_KEY);
      if (legacyPal) {
        base.global = T.normalizeSelection({ enabled: false, palette: legacyPal }, base.global);
      }
    } catch {}
    return base;
  }

  function persistLocal(state) {
    try {
      if (root.localStorage) {
        root.localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(state));
        const legacyMode = state.global.family === 'suite'
          ? state.global.variant
          : (state.global.appearance === 'dark' ? 'night' : state.global.appearance === 'light' ? 'her' : 'auto');
        root.localStorage.setItem(LEGACY_PALETTE_KEY, legacyMode);
      }
    } catch {}
  }

  function detectHostDark() {
    const doc = root.document;
    if (doc) {
      const html = doc.documentElement;
      const body = doc.body;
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
    }
    if (typeof hostDarkOverride === 'boolean') return hostDarkOverride;
    return Boolean(root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function setHostDarkHint(isDark) {
    const next = Boolean(isDark);
    if (hostDarkOverride === next) return;
    hostDarkOverride = next;
    notifyAll('host-dark');
  }

  function getState() {
    return currentState;
  }

  function getEffective(moduleId) {
    return T.resolveEffective(currentState, moduleId || 'host', detectHostDark());
  }

  function isModuleOverridden(moduleId) {
    return Boolean(moduleId && currentState.overrides && currentState.overrides[moduleId]);
  }

  function notifyAll(reason, extraDetail) {
    const hostDark = detectHostDark();
    const detail = Object.assign({
      reason: reason || 'update',
      state: currentState,
      hostDark,
    }, extraDetail || {});

    for (const fn of Array.from(subscribers)) {
      try { fn(detail); } catch {}
    }

    if (!syncing && typeof root.dispatchEvent === 'function') {
      syncing = true;
      try {
        root.dispatchEvent(new root.CustomEvent(THEME_EVENT, { detail }));
        const hostEff = T.resolveEffective(currentState, 'host', hostDark);
        root.dispatchEvent(new root.CustomEvent(LEGACY_PALETTE_EVENT, {
          detail: {
            mode: currentState.global.family === 'suite' ? currentState.global.variant : hostEff.legacyPalette,
            palette: currentState.global.family === 'suite' ? currentState.global.variant : hostEff.legacyPalette,
            resolved: hostEff.legacyPalette,
            source: 'theme-bus',
          },
        }));
      } catch {} finally {
        syncing = false;
      }
    }
  }

  function ingestState(nextState, { reason = 'sync', force = false } = {}) {
    const clean = T.normalizeState(nextState);
    if (!force && clean.revision < currentState.revision && clean.updatedAt <= currentState.updatedAt) {
      return currentState;
    }
    const prevJson = JSON.stringify(currentState);
    const nextJson = JSON.stringify(clean);
    if (!force && prevJson === nextJson) return currentState;
    currentState = clean;
    persistLocal(currentState);
    notifyAll(reason);
    return currentState;
  }

  function sendPersist(actionPayload, moduleId) {
    if (typeof globalPersister === 'function') {
      try { globalPersister(actionPayload); return true; } catch {}
    }
    if (moduleId && modulePersisters.has(moduleId)) {
      try { modulePersisters.get(moduleId)(actionPayload); return true; } catch {}
    }
    for (const fn of modulePersisters.values()) {
      try { fn(actionPayload); return true; } catch {}
    }
    return false;
  }

  function registerGlobalPersister(fn) {
    globalPersister = typeof fn === 'function' ? fn : null;
  }

  function registerModulePersister(moduleId, fn) {
    if (!moduleId) return;
    if (typeof fn === 'function') modulePersisters.set(String(moduleId), fn);
    else modulePersisters.delete(String(moduleId));
  }

  function setGlobal(patch, opts = {}) {
    const src = patch && typeof patch === 'object' ? patch : {};
    const cur = currentState;
    const famChanged = src.family && String(src.family).toLowerCase() !== String(cur.global.family).toLowerCase();
    const varChanged = src.variant && String(src.variant).toLowerCase() !== String(cur.global.variant).toLowerCase();
    const merged = Object.assign({}, cur.global, src, {
      options: Object.assign({}, cur.global.options, src.options || {}),
    });
    if ((famChanged || varChanged) && !src.accent) merged.accent = '';
    if (typeof src.enabled !== 'boolean') merged.enabled = true;

    const nextGlobal = T.normalizeSelection(merged, cur.global);
    const clearOverrides = opts.clearOverrides !== undefined
      ? Boolean(opts.clearOverrides)
      : Boolean(src.family || src.variant || src.appearance || src.palette);

    currentState = {
      schemaVersion: T.SCHEMA_VERSION,
      revision: cur.revision + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: String(opts.updatedBy || 'host'),
      global: nextGlobal,
      overrides: (clearOverrides && nextGlobal.enabled !== false) ? {} : Object.assign({}, cur.overrides),
      hiddenNavItems: T.normalizeHiddenNavItems(cur.hiddenNavItems),
    };
    persistLocal(currentState);
    if (opts.persist !== false) {
      sendPersist({
        scope: 'global',
        global: src,
        clearOverrides,
        updatedBy: currentState.updatedBy,
      });
    }
    notifyAll('global-change');
    return currentState;
  }

  function disableHost(opts = {}) {
    const cur = currentState;
    currentState = {
      schemaVersion: T.SCHEMA_VERSION,
      revision: cur.revision + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: String(opts.updatedBy || 'host'),
      global: Object.assign({}, cur.global, { enabled: false }),
      overrides: Object.assign({}, cur.overrides),
      hiddenNavItems: T.normalizeHiddenNavItems(cur.hiddenNavItems),
    };
    persistLocal(currentState);
    if (opts.persist !== false) {
      sendPersist({ action: 'disable', updatedBy: currentState.updatedBy });
    }
    notifyAll('host-disable');
    return currentState;
  }

  function getHiddenNav() {
    return T.normalizeHiddenNavItems(currentState.hiddenNavItems);
  }

  function setHiddenNav(items, opts = {}) {
    const cur = currentState;
    const nextHidden = T.normalizeHiddenNavItems(items);
    currentState = {
      schemaVersion: T.SCHEMA_VERSION,
      revision: cur.revision + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: String(opts.updatedBy || 'host'),
      global: cur.global,
      overrides: Object.assign({}, cur.overrides),
      hiddenNavItems: nextHidden,
    };
    persistLocal(currentState);
    if (opts.persist !== false) {
      sendPersist({
        action: 'setHiddenNav',
        hiddenNavItems: nextHidden,
        updatedBy: currentState.updatedBy,
      });
    }
    notifyAll('hidden-nav-change');
    return currentState;
  }

  function setModuleOverride(moduleId, selection, opts = {}) {
    const id = String(moduleId || '').trim();
    if (!id || id === 'host') return currentState;
    const cur = currentState;
    const nextOverrides = Object.assign({}, cur.overrides);
    const followGlobal = !selection || selection.followGlobal === true;

    if (followGlobal) {
      delete nextOverrides[id];
    } else {
      const prev = nextOverrides[id] || cur.global;
      const famChanged = selection.family && String(selection.family).toLowerCase() !== String(prev.family).toLowerCase();
      const varChanged = selection.variant && String(selection.variant).toLowerCase() !== String(prev.variant).toLowerCase();
      const merged = Object.assign({}, prev, selection, {
        options: Object.assign({}, prev.options || cur.global.options, selection.options || {}),
      });
      if ((famChanged || varChanged) && !selection.accent) merged.accent = '';
      const clean = T.normalizeSelection(merged, prev);
      delete clean.enabled;
      nextOverrides[id] = clean;
    }

    currentState = {
      schemaVersion: T.SCHEMA_VERSION,
      revision: cur.revision + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: String(opts.updatedBy || id),
      global: cur.global,
      overrides: nextOverrides,
      hiddenNavItems: T.normalizeHiddenNavItems(cur.hiddenNavItems),
    };
    persistLocal(currentState);
    if (opts.persist !== false) {
      sendPersist({
        scope: 'module',
        moduleId: id,
        followGlobal,
        selection: followGlobal ? null : nextOverrides[id],
        updatedBy: id,
      }, id);
    }
    notifyAll('module-override', { moduleId: id });
    return currentState;
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    subscribers.add(fn);
    return () => { subscribers.delete(fn); };
  }

  /**
   * 将模块生效主题写入 DOM 节点（支持 Shadow DOM 壳体与独立网页端 html 节点）。
   */
  function applyToElements(elements, moduleId) {
    const eff = getEffective(moduleId);
    const list = (Array.isArray(elements) ? elements : [elements]).filter(Boolean);
    const derived = eff.accent ? T.deriveAccentPalette(eff.family, eff.accent) : null;
    const isDark = eff.mode === 'dark';

    for (const el of list) {
      el.setAttribute('data-palette', eff.legacyPalette);
      el.setAttribute('data-theme', eff.mode);
      el.setAttribute('data-theme-family', eff.family);
      el.setAttribute('data-theme-variant', eff.variant);
      el.setAttribute('data-theme-mode', eff.mode);
      if (eff.family === 'mochi') {
        el.setAttribute('data-theme-frost', (eff.options && eff.options.frost) || 'medium');
      } else {
        el.removeAttribute('data-theme-frost');
      }
      if (eff.options && eff.options.reduceMotion) {
        el.setAttribute('data-theme-motion', 'low');
      } else {
        el.removeAttribute('data-theme-motion');
      }

      if (el.style) {
        if (derived && eff.family === 'archive') {
          el.style.setProperty('--arch-acc', isDark ? derived.darkAccent : derived.lightAccent);
          el.style.setProperty('--arch-acc-ink', isDark ? derived.darkAccentInk : derived.lightAccentInk);
          el.style.setProperty('--arch-send-ink', isDark ? derived.darkSendInk : derived.lightSendInk);
          el.style.setProperty('--acc', isDark ? derived.darkAccent : derived.lightAccent);
        } else if (derived && eff.family === 'mochi') {
          el.style.setProperty('--m-acc', isDark ? derived.darkAccent : derived.lightAccent);
          el.style.setProperty('--m-acc2', isDark ? derived.darkAccent2 : derived.lightAccent2);
          el.style.setProperty('--m-deep', isDark ? derived.darkAccentInk : derived.lightAccentInk);
          el.style.setProperty('--m-on-ink', isDark ? derived.darkSendInk : derived.lightSendInk);
          el.style.setProperty('--m-acc-rgb', isDark ? derived.darkRgb : derived.rgb);
        } else {
          ['--arch-acc', '--arch-acc-ink', '--arch-send-ink', '--acc', '--m-acc', '--m-acc2', '--m-deep', '--m-on-ink', '--m-acc-rgb']
            .forEach((k) => el.style.removeProperty(k));
        }
      }
    }
    return eff;
  }

  /**
   * 独立网页端与本机 ~/.harness-studio/theme.json 双向实时同步。
   */
  function connectStandaloneSync(opts = {}) {
    const moduleId = String(opts.moduleId || '');
    const token = String(opts.token || '');
    const tokenHeader = String(opts.tokenHeader || '');
    const pollMs = Number(opts.pollMs) > 500 ? Number(opts.pollMs) : 2000;
    let timer = null;
    let closed = false;

    function buildUrl(pathStr) {
      const url = new URL(pathStr, root.location.origin);
      if (token) url.searchParams.set('token', token);
      return url.toString();
    }

    function buildHeaders(withJson) {
      const h = {};
      if (token && tokenHeader) h[tokenHeader] = token;
      if (withJson) h['Content-Type'] = 'application/json';
      return h;
    }

    async function pull() {
      if (closed) return;
      try {
        const res = await root.fetch(buildUrl('/api/theme'), { headers: buildHeaders(false), cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.ok && data.theme) {
          ingestState(data.theme, { reason: 'web-poll' });
        }
      } catch {}
    }

    async function push(payload) {
      try {
        const res = await root.fetch(buildUrl('/api/theme'), {
          method: 'POST',
          headers: buildHeaders(true),
          body: JSON.stringify(payload),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.ok && data.theme) {
          ingestState(data.theme, { reason: 'web-save', force: true });
        }
      } catch {}
    }

    registerModulePersister(moduleId || 'web', push);
    pull();
    timer = root.setInterval(() => {
      if (!root.document || !root.document.hidden) pull();
    }, pollMs);

    const onVis = () => { if (!root.document || !root.document.hidden) pull(); };
    if (root.document) root.document.addEventListener('visibilitychange', onVis);
    root.addEventListener('focus', pull);

    return {
      pull,
      destroy() {
        closed = true;
        if (timer) root.clearInterval(timer);
        if (root.document) root.document.removeEventListener('visibilitychange', onVis);
        root.removeEventListener('focus', pull);
        registerModulePersister(moduleId || 'web', null);
      },
    };
  }

  // 监听跨标签页 storage 同步与系统明暗变化
  if (typeof root.addEventListener === 'function') {
    root.addEventListener('storage', (ev) => {
      if (!ev) return;
      if (ev.key === STATE_STORAGE_KEY && ev.newValue) {
        try { ingestState(JSON.parse(ev.newValue), { reason: 'storage' }); } catch {}
      } else if (ev.key === LEGACY_PALETTE_KEY && ev.newValue) {
        if (currentState.global.family === 'suite') {
          setGlobal({ family: 'suite', variant: ev.newValue }, { persist: false, clearOverrides: false });
        }
      }
    });
  }

  if (root.matchMedia) {
    try {
      const mq = root.matchMedia('(prefers-color-scheme: dark)');
      if (mq && typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', () => notifyAll('media-change'));
      }
    } catch {}
  }

  // 监听 Antigravity 宿主明暗 class / data-theme 变化，实时广播给所有订阅插件
  if (root.document && typeof root.MutationObserver === 'function') {
    try {
      let lastHostDark = detectHostDark();
      const onHostAttrChange = () => {
        const nextDark = detectHostDark();
        if (nextDark !== lastHostDark) {
          lastHostDark = nextDark;
          notifyAll('host-theme-change');
        }
      };
      const hostObs = new root.MutationObserver(onHostAttrChange);
      if (root.document.documentElement) {
        hostObs.observe(root.document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
      }
      if (root.document.body) {
        hostObs.observe(root.document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });
      }
    } catch {}
  }

  const bus = {
    __version: BUS_VERSION,
    STATE_STORAGE_KEY,
    LEGACY_PALETTE_KEY,
    THEME_EVENT,
    LEGACY_PALETTE_EVENT,
    getState,
    getEffective,
    isModuleOverridden,
    detectHostDark,
    setHostDarkHint,
    ingestState,
    setGlobal,
    disableHost,
    getHiddenNav,
    setHiddenNav,
    setModuleOverride,
    registerGlobalPersister,
    registerModulePersister,
    subscribe,
    applyToElements,
    connectStandaloneSync,
  };
  const pickerApi = makeSkinPickerApi(bus);
  bus.renderModuleSkinPicker = pickerApi.renderModuleSkinPicker;
  bus.handleSkinPickerClick = pickerApi.handleSkinPickerClick;

  root.HarnessThemeBus = bus;
})(typeof window !== 'undefined' ? window : globalThis);
