/* Praise Me（超级小熊 · 我厉害吧）全局精修交互核心 UI — Harness UI 视觉规范 */
(function () {
  'use strict';

  const PALETTE_KEY = 'harness_ui_palette_v1';
  const PALETTE_OPTIONS = [
    { id: 'auto', label: '自动（跟随宿主）' },
    { id: 'her', label: '素白' },
    { id: 'spring', label: '春带彩' },
    { id: 'night', label: '暗夜' },
  ];

  const SUPER_BRANCHES = [
    { plugin_id: 'system-control', name: '系统中控', shortName: '系统' },
    { plugin_id: 'tiny-inbox', name: '团队通讯', shortName: '团队' },
    { plugin_id: 'ceo-console', name: 'CEO 中控', shortName: 'CEO' },
    { plugin_id: 'role-manager', name: '角色管理', shortName: '角色' },
    { plugin_id: 'daily-session-hub', name: '任务管理', shortName: '任务' },
    { plugin_id: 'mind-pack', name: '思维行囊', shortName: '行囊' },
    { plugin_id: 'personality-workshop', name: '人格工坊', shortName: '人格' },
  ];

  const PLUGIN_NAMES = {
    'system-control': '系统中控',
    'tiny-inbox': '团队通讯',
    'ceo-console': 'CEO 中控',
    'role-manager': '角色管理',
    'daily-session-hub': '任务管理',
    'personality-workshop': '人格工坊',
    'mind-pack': '思维行囊',
    'harness-issues-board': 'Harness 改进看板',
    'harness-studio': 'Harness Studio',
  };

  const PLUGIN_ICON_MAP = {
    'system-control': 'pulse',
    'tiny-inbox': 'chat',
    'ceo-console': 'board',
    'role-manager': 'users',
    'daily-session-hub': 'ok-c',
    'mind-pack': 'inbox',
    'personality-workshop': 'me',
    all: 'inbox',
  };

  function makePluginIconSvg(pluginId) {
    const iconName = PLUGIN_ICON_MAP[pluginId] || 'inbox';
    if (window.HIcons && typeof window.HIcons.svg === 'function') {
      return window.HIcons.svg(iconName, 20);
    }
    return `<i class="h-i" data-i="${iconName}" data-s="20"></i>`;
  }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function makeSesameAvatarSvg(uidSuffix = 'hero') {
    const uid = `pm-ses-${uidSuffix}`;
    return `<svg viewBox="0 0 110 100" aria-hidden="true">
      <defs>
        <radialGradient id="${uid}" cx="0.42" cy="0.30" r="0.70">
          <stop offset="0" stop-color="#ffffff"/>
          <stop offset="0.72" stop-color="#f3f3f6"/>
          <stop offset="1" stop-color="#d7d8de"/>
        </radialGradient>
      </defs>
      <ellipse cx="55" cy="86" rx="33" ry="6" fill="#18181b" opacity="0.16"/>
      <circle cx="32" cy="31" r="11.5" fill="#222226" stroke="#ffffff" stroke-width="1.8"/>
      <circle cx="78" cy="31" r="11.5" fill="#222226" stroke="#ffffff" stroke-width="1.8"/>
      <circle cx="32" cy="31" r="5" fill="#52525b" opacity="0.45"/>
      <circle cx="78" cy="31" r="5" fill="#52525b" opacity="0.45"/>
      <path d="M19 63 C19 36 35 23 55 23 C75 23 91 36 91 63 C91 79 77 85 55 85 C33 85 19 79 19 63 Z" fill="url(#${uid})" stroke="#ffffff" stroke-width="2"/>
      <path d="M34 36 C42 29 52 27 63 29" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round" opacity="0.92" fill="none"/>
      <ellipse cx="49" cy="38" rx="1.6" ry="2.4" transform="rotate(-16 49 38)" fill="#3f3f46" opacity="0.78"/>
      <ellipse cx="55" cy="35" rx="1.5" ry="2.3" fill="#27272a" opacity="0.84"/>
      <ellipse cx="61" cy="38" rx="1.6" ry="2.4" transform="rotate(16 61 38)" fill="#3f3f46" opacity="0.78"/>
      <circle cx="43" cy="56" r="3.2" fill="#18181b"/>
      <circle cx="67" cy="56" r="3.2" fill="#18181b"/>
      <circle cx="41.8" cy="54.7" r="1.1" fill="#ffffff"/>
      <circle cx="65.8" cy="54.7" r="1.1" fill="#ffffff"/>
      <ellipse cx="35" cy="63" rx="5.5" ry="2.8" fill="#71717a" opacity="0.28"/>
      <ellipse cx="75" cy="63" rx="5.5" ry="2.8" fill="#71717a" opacity="0.28"/>
      <path d="M51 60 Q55 64 59 60" stroke="#18181b" stroke-width="2.2" stroke-linecap="round" fill="none"/>
    </svg>`;
  }

  function formatTime(tsSec) {
    if (!tsSec) return '';
    const d = new Date(Number(tsSec) * 1000);
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) return `今天 ${hhmm}`;
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    const isYest =
      d.getFullYear() === yest.getFullYear() &&
      d.getMonth() === yest.getMonth() &&
      d.getDate() === yest.getDate();
    if (isYest) return `昨天 ${hhmm}`;
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmm}`;
  }

  function normalizePalettePref(raw) {
    const v = String(raw || '').trim().toLowerCase();
    if (v === 'auto' || v === 'her' || v === 'spring' || v === 'night') return v;
    if (v === 'sky' || v === 'cloud' || v === 'moss') return 'her';
    return 'auto';
  }

  function detectHostDark() {
    const b = document.body;
    const html = document.documentElement;
    if (b) {
      const mt = b.getAttribute('data-mochi-theme') || b.getAttribute('data-hos-theme');
      if (mt === 'dark') return true;
      if (mt === 'light') return false;
    }
    if (html.classList.contains('dark') || html.getAttribute('data-theme') === 'dark') return true;
    if (html.classList.contains('light') || html.getAttribute('data-theme') === 'light') return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches || false;
  }

  function resolvePaletteFromPref(pref) {
    const p = normalizePalettePref(pref);
    if (p === 'auto') return detectHostDark() ? 'night' : 'her';
    return p;
  }

  function mountDesignHelpers(scope) {
    if (!scope) return;
    if (window.HarnessUI && typeof window.HarnessUI.mountHelpers === 'function') {
      window.HarnessUI.mountHelpers(scope);
      return;
    }
    try { if (window.HIcons && typeof window.HIcons.mount === 'function') window.HIcons.mount(scope); } catch {}
    try { if (window.HKnot && typeof window.HKnot.mount === 'function') window.HKnot.mount(scope); } catch {}
    try { if (window.HLively && typeof window.HLively.mount === 'function') window.HLively.mount(scope); } catch {}
  }

  const MODULE_ID = 'praise-me';

  function createPraiseMeUI({ mount, rpc, onNavigate, onCountsChange }) {
    const initPref = (() => {
      try { return normalizePalettePref(localStorage.getItem(PALETTE_KEY) || 'auto'); } catch { return 'auto'; }
    })();

    const state = {
      open: false,
      pluginId: 'system-control',
      isSuper: false,
      superTab: 'branches', // branches | loop
      branchFilter: 'system-control',
      selectedReportId: '',
      scopeAll: false,
      range: 'week', // today | week | all
      loading: false,
      harvesting: false,
      generatingReport: false,
      dispatchingPm: false,
      paletteMenuOpen: false,
      skinDrop: '',
      palettePref: initPref,
      palette: resolvePaletteFromPref(initPref),
      pluginMeta: { id: 'system-control', name: '系统中控', tagline: '' },
      superOverview: null,
      entries: [],
      cache: new Map(),
      counts: { total: { all: 0, today: 0, week: 0, unread: 0, tracking: 0 }, by_plugin: {} },
      patReplies: {},
      boingIds: new Set(),
      toastTimer: null,
      rect: { x: 0, y: 0, w: 420, h: 600, userDragged: false, manualH: false },
    };

    const root = document.createElement('div');
    root.className = 'h-root pm-root';
    root.setAttribute('data-palette', state.palette);
    window.HarnessUI.renderInto(root, `
      <div class="h-root h-glass h-glass--shell h-panel pm-shell" data-palette="${state.palette}" hidden role="dialog" aria-label="超级小熊">
        <header class="h-panel__bar pm-dragbar" data-drag data-tip="按住可拖动位置，双击复位">
          <div class="h-panel__id pm-brand-wrap">
            <button type="button" class="h-mark h-mark--plain pm-avatar-hero" data-action="boing-hero" data-tip="戳一下超级小熊" aria-label="超级小熊">${makeSesameAvatarSvg('hero')}</button>
            <div class="pm-brand-text">
              <div class="pm-title-row">
                <span class="h-panel__title">超级小熊</span>
                <span class="h-badge" data-el="plugin-pill">系统中控</span>
              </div>
              <p class="pm-tagline" data-el="tagline"></p>
            </div>
          </div>
          <div class="h-panel__acts pm-head-acts">
            <div class="h-seg h-seg--sm" data-el="super-mode-tabs" hidden role="tablist">
              <button type="button" class="is-on" data-super-tab="branches">各插件记录</button>
              <button type="button" data-super-tab="loop">周期复盘</button>
            </div>
            <button type="button" class="h-btn h-btn--soft h-btn--sm" data-action="harvest" data-el="harvest-btn" data-tip="检查刚刚完成的会话并同步最新记录">更新记录</button>
            <button type="button" class="h-btn h-btn--ink h-btn--sm" data-action="dispatch-pm-overview" data-el="pm-head-btn" hidden data-tip="把全量汇总发给 Harness 产品经理开启新会话">发给产品经理评估 ↗</button>
            <div class="pm-pop-wrap">
              <button type="button" class="h-ibtn h-ibtn--sm" data-action="palette-toggle" data-el="palette-btn" data-tip="外观主题" aria-label="外观主题" aria-expanded="false"><i class="h-i" data-i="palette" data-s="14"></i></button>
              <div class="h-menu h-glass h-glass--pop pm-palette-menu" data-el="palette-menu" hidden role="menu"></div>
            </div>
            <button type="button" class="h-ibtn h-ibtn--sm" data-action="close" data-tip="关闭（Esc）" aria-label="关闭"><i class="h-i" data-i="x" data-s="14"></i></button>
          </div>
        </header>

        <div class="pm-toolbar" data-el="branch-toolbar">
          <div class="h-seg h-seg--sm" role="tablist">
            <button type="button" data-range="today">今天</button>
            <button type="button" class="is-on" data-range="week">近 7 天</button>
            <button type="button" data-range="all">全部</button>
          </div>
          <div class="pm-toolbar-right">
            <span class="pm-stat-chip" data-el="stat-chip">0 条记录</span>
            <button type="button" class="h-btn h-btn--soft h-btn--sm" data-action="toggle-scope" data-el="scope-btn">看全部</button>
          </div>
        </div>

        <div class="pm-workspace">
          <aside class="pm-aside" data-el="aside" hidden></aside>
          <section class="pm-main">
            <div class="pm-main-head" data-el="super-main-head" hidden>
              <div class="pm-main-title" data-el="super-main-title">系统中控</div>
              <div class="pm-toolbar-right">
                <span class="pm-stat-chip" data-el="super-stat-chip">0 条记录</span>
                <div class="h-seg h-seg--sm" role="tablist">
                  <button type="button" data-range="today">今天</button>
                  <button type="button" class="is-on" data-range="week">近 7 天</button>
                  <button type="button" data-range="all">全部</button>
                </div>
              </div>
            </div>

            <div class="pm-tracking-bar" data-el="tracking-bar" hidden>
              <span class="h-dot h-dot--info h-dot--live"></span>
              <span data-el="tracking-text"></span>
            </div>

            <div class="pm-body" data-el="body"></div>
          </section>
        </div>

        <div class="pm-rz pm-rz-e" data-rz="e"></div>
        <div class="pm-rz pm-rz-s" data-rz="s"></div>
        <div class="pm-rz pm-rz-se" data-rz="se" aria-hidden="true"><span class="h-panel__grip"></span></div>
      </div>
      <div class="pm-toast-wrap" data-el="toast-wrap" hidden><div class="h-toast" data-el="toast"></div></div>
    `);
    mount.appendChild(root);
    mountDesignHelpers(root);

    const shell = root.querySelector('.pm-shell');
    const pluginPillEl = root.querySelector('[data-el="plugin-pill"]');
    const taglineEl = root.querySelector('[data-el="tagline"]');
    const superModeTabsEl = root.querySelector('[data-el="super-mode-tabs"]');
    const pmHeadBtnEl = root.querySelector('[data-el="pm-head-btn"]');
    const harvestBtnEl = root.querySelector('[data-el="harvest-btn"]');
    const paletteBtnEl = root.querySelector('[data-el="palette-btn"]');
    const paletteMenuEl = root.querySelector('[data-el="palette-menu"]');
    const branchToolbarEl = root.querySelector('[data-el="branch-toolbar"]');
    const statChipEl = root.querySelector('[data-el="stat-chip"]');
    const scopeBtnEl = root.querySelector('[data-el="scope-btn"]');
    const asideEl = root.querySelector('[data-el="aside"]');
    const superMainHeadEl = root.querySelector('[data-el="super-main-head"]');
    const superMainTitleEl = root.querySelector('[data-el="super-main-title"]');
    const superStatChipEl = root.querySelector('[data-el="super-stat-chip"]');
    const trackingBarEl = root.querySelector('[data-el="tracking-bar"]');
    const trackingTextEl = root.querySelector('[data-el="tracking-text"]');
    const bodyEl = root.querySelector('[data-el="body"]');
    const toastWrapEl = root.querySelector('[data-el="toast-wrap"]');
    const toastEl = root.querySelector('[data-el="toast"]');
    const heroAvatarEl = root.querySelector('[data-action="boing-hero"]');

    function renderPaletteMenu() {
      if (!paletteMenuEl || !paletteBtnEl) return;
      paletteBtnEl.setAttribute('aria-expanded', state.paletteMenuOpen ? 'true' : 'false');
      paletteMenuEl.hidden = !state.paletteMenuOpen;
      if (!state.paletteMenuOpen) return;
      if (window.HarnessThemeBus && typeof window.HarnessThemeBus.renderModuleSkinPicker === 'function') {
        paletteMenuEl.style.minWidth = '244px';
        paletteMenuEl.style.padding = '10px';
        window.HarnessUI.renderInto(paletteMenuEl, window.HarnessThemeBus.renderModuleSkinPicker(MODULE_ID, state.skinDrop));
        mountDesignHelpers(paletteMenuEl);
        return;
      }
      window.HarnessUI.renderInto(paletteMenuEl, `
        <div class="h-menu__cap">界面皮肤</div>
        ${PALETTE_OPTIONS.map((opt) => {
          const on = state.palettePref === opt.id;
          return `
            <button type="button" class="h-menu__item pm-palette-item" role="menuitemradio" aria-checked="${on ? 'true' : 'false'}" data-action="palette-set" data-palette-id="${opt.id}">
              <span>${opt.label}</span>
              ${on ? '<span class="pm-palette-check"><i class="h-i" data-i="ok" data-s="14"></i></span>' : ''}
            </button>
          `;
        }).join('')}
      `);
      mountDesignHelpers(paletteMenuEl);
    }

    function applyPaletteToDom() {
      if (window.HarnessThemeBus) {
        const eff = window.HarnessThemeBus.applyToElements([root, shell], MODULE_ID);
        state.palette = eff.legacyPalette;
      } else {
        root.setAttribute('data-palette', state.palette);
        shell.setAttribute('data-palette', state.palette);
      }
      renderPaletteMenu();
    }

    function syncTheme() {
      applyPaletteToDom();
    }

    function setPalette(pref, resolved) {
      if (window.HarnessThemeBus) {
        syncTheme();
        return;
      }
      const nextPref = normalizePalettePref(pref || state.palettePref);
      const nextResolved = (resolved === 'her' || resolved === 'spring' || resolved === 'night')
        ? resolved
        : resolvePaletteFromPref(nextPref);
      state.palettePref = nextPref;
      state.palette = nextResolved;
      applyPaletteToDom();
    }

    function selectPalette(pref) {
      if (window.HarnessThemeBus) {
        window.HarnessThemeBus.setModuleOverride(MODULE_ID, { family: 'suite', variant: normalizePalettePref(pref) });
        state.paletteMenuOpen = false;
        state.skinDrop = '';
        applyPaletteToDom();
        return;
      }
      const nextPref = normalizePalettePref(pref);
      const nextResolved = resolvePaletteFromPref(nextPref);
      try { localStorage.setItem(PALETTE_KEY, nextPref); } catch {}
      state.palettePref = nextPref;
      state.palette = nextResolved;
      state.paletteMenuOpen = false;
      applyPaletteToDom();
      try {
        window.dispatchEvent(new CustomEvent('harness:palette-change', {
          detail: { palette: nextPref, resolved: nextResolved, source: 'praise-me' },
        }));
      } catch {}
    }

    function setSkin(skin) {
      if (!skin) return;
      const pref = (() => {
        try { return normalizePalettePref(localStorage.getItem(PALETTE_KEY) || state.palettePref); } catch { return state.palettePref; }
      })();
      if (pref === 'auto') {
        setPalette('auto', skin.theme === 'dark' ? 'night' : 'her');
      } else {
        setPalette(pref, resolvePaletteFromPref(pref));
      }
    }

    function showToast(msg) {
      if (!toastEl || !toastWrapEl) return;
      toastEl.textContent = String(msg || '');
      toastWrapEl.hidden = false;
      clearTimeout(state.toastTimer);
      state.toastTimer = setTimeout(() => {
        toastWrapEl.hidden = true;
      }, 2400);
    }

    function applyRect() {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const minW = state.isSuper ? 640 : 360;
      const w = Math.max(minW, Math.min(state.rect.w, vw - 28));
      const manualH = Boolean(state.rect.manualH && Number.isFinite(state.rect.h));
      const h = Math.max(300, Math.min(state.rect.h || 520, vh - 28));
      const x = Math.max(14, Math.min(state.rect.x, vw - w - 14));
      const y = Math.max(14, Math.min(state.rect.y, vh - (manualH ? h : 260) - 14));
      const maxH = Math.max(240, vh - y - 14);
      state.rect = { ...state.rect, x, y, w, h: Math.min(h, maxH), maxH, minAutoH: Math.min(260, maxH), autoHeight: !manualH, manualH };
      if (window.HarnessLayout && typeof window.HarnessLayout.applyAdaptiveGeom === 'function') {
        window.HarnessLayout.applyAdaptiveGeom(shell, state.rect);
      } else {
        shell.style.left = `${x}px`;
        shell.style.top = `${y}px`;
        shell.style.width = `${w}px`;
        if (!manualH) {
          shell.setAttribute('data-auto-height', '1');
          shell.style.height = 'auto';
          shell.style.maxHeight = `${maxH}px`;
        } else {
          shell.removeAttribute('data-auto-height');
          shell.style.height = `${h}px`;
          shell.style.maxHeight = `${maxH}px`;
        }
      }
    }

    function positionNear(anchorRect, hostRect) {
      if (window.HarnessLayout && typeof window.HarnessLayout.resolveWidgetGeom === 'function') {
        const g = window.HarnessLayout.resolveWidgetGeom(MODULE_ID, {
          saved: state.rect,
          anchorRect,
          hostRect,
          defaultW: state.isSuper ? 840 : 420,
          minW: state.isSuper ? 640 : 360,
          maxW: state.isSuper ? 960 : 560,
          minH: 300,
          minAutoH: state.isSuper ? 380 : 260,
          maxAutoH: Math.min(state.isSuper ? 760 : 620, (window.innerHeight || 800) - 36),
          autoHeight: true,
        });
        state.rect = {
          ...state.rect,
          x: g.x,
          y: g.y,
          w: g.w,
          h: g.h,
          maxH: g.maxH,
          minAutoH: g.minAutoH,
          autoHeight: g.autoHeight,
          manualH: g.manualH,
        };
        applyRect();
        return;
      }
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const targetW = state.isSuper ? 840 : 420;
      const w = Math.min(targetW, vw - 28);
      const baseH = hostRect && hostRect.height ? hostRect.height : (vh - 36);
      const h = state.isSuper
        ? Math.min(Math.max(540, Math.round((vh - 36) * 0.84)), vh - 32)
        : Math.min(Math.max(460, Math.round(baseH * 0.78)), vh - 36);

      let x = Math.round((vw - w) / 2);
      let y = 18;
      if (state.isSuper) {
        if (hostRect && hostRect.right + 12 + w <= vw - 14) {
          x = Math.round(hostRect.right + 12);
          y = Math.round(hostRect.top);
        } else {
          x = Math.max(14, vw - w - 20);
          y = Math.max(18, Math.round((vh - h) / 2));
        }
      } else if (hostRect && typeof hostRect.right === 'number') {
        x = Math.round(hostRect.right + 10);
        y = Math.round(hostRect.top);
        if (x + w > vw - 14) x = Math.max(14, vw - w - 14);
      } else if (anchorRect && typeof anchorRect.right === 'number') {
        x = Math.round(anchorRect.right - w + 18);
        y = Math.round(anchorRect.bottom + 8);
      }
      state.rect = { x, y, w, h };
      applyRect();
    }

    function renderSuperAside() {
      const ov = state.superOverview;
      const totEntries = ov?.total_entries ?? (state.counts?.total?.all || 0);
      const pendingAll = (ov?.queue?.pending_p0 || 0) + (ov?.queue?.pending_p1 || 0);

      if (state.superTab === 'loop') {
        asideEl.classList.remove('rail');
        asideEl.classList.add('loop');
        const reports = ov?.reports || [];
        const rangeLabel = state.range === 'today' ? '今天' : (state.range === 'week' ? '近 7 天' : '全部');
        const listHtml = reports.length
          ? reports.map((r) => `
              <button type="button" class="pm-loop-nav-card${state.selectedReportId === r.id ? ' is-on' : ''}" data-select-report="${esc(r.id)}">
                <span class="pm-loop-nav-title">${esc(r.title)}</span>
                <span class="pm-loop-nav-meta">${esc(formatTime(r.created_at))}</span>
              </button>
            `).join('')
          : `<div class="pm-meta pm-meta-pad">还没有生成过周期复盘</div>`;

        window.HarnessUI.renderInto(asideEl, `
          <div class="pm-loop-summary">
            <span>共 <b>${totEntries}</b> 条</span>
            ${pendingAll > 0 ? `<span class="pm-loop-pending">待整理 ${pendingAll}</span>` : ''}
          </div>
          <button type="button" class="h-btn h-btn--ink pm-full-btn" data-action="generate-report" ${state.generatingReport ? 'disabled' : ''}>
            ${state.generatingReport ? '正在整理复盘…' : `生成${rangeLabel}复盘`}
          </button>
          <div class="pm-aside-label">历史复盘（${reports.length}）</div>
          <div class="pm-loop-list">${listHtml}</div>
        `);
        return;
      }

      asideEl.classList.remove('loop');
      asideEl.classList.add('rail');
      const ovMap = new Map((ov?.branches || []).map((b) => [b.plugin_id, b]));
      const itemsHtml = SUPER_BRANCHES.map((item) => {
        const cnt = ovMap.get(item.plugin_id)?.entry_count ?? (state.counts?.by_plugin?.[item.plugin_id]?.all || 0);
        return `
          <button type="button" class="pm-rail-item${state.branchFilter === item.plugin_id ? ' is-on' : ''}" data-branch="${esc(item.plugin_id)}" data-tip="${esc(item.name)}（${cnt} 条记录）" aria-label="${esc(item.name)}">
            <span class="pm-rail-icon">${makePluginIconSvg(item.plugin_id)}</span>
            <span class="pm-rail-label">${esc(item.shortName)}</span>
            ${cnt > 0 ? `<span class="pm-rail-count">${cnt}</span>` : ''}
          </button>
        `;
      }).join('');

      window.HarnessUI.renderInto(asideEl, `
        <nav class="pm-rail-list" aria-label="按插件切换">
          ${itemsHtml}
          <hr class="h-sep pm-rail-sep" />
          <button type="button" class="pm-rail-item${state.branchFilter === 'all' ? ' is-on' : ''}" data-branch="all" data-tip="全部插件（${totEntries} 条记录）" aria-label="全部插件">
            <span class="pm-rail-icon">${makePluginIconSvg('all')}</span>
            <span class="pm-rail-label">全部</span>
            ${totEntries > 0 ? `<span class="pm-rail-count">${totEntries}</span>` : ''}
          </button>
        </nav>
      `);
      mountDesignHelpers(asideEl);
    }

    function renderLoopMain() {
      const reports = state.superOverview?.reports || [];
      if (!reports.length) {
        return `
          <div class="pm-empty-wrap">
            <div class="pm-empty-avatar">${makeSesameAvatarSvg('loop-empty')}</div>
            <p class="pm-empty-title">还没有生成过周期复盘</p>
            <p class="pm-empty-desc">点左侧「生成复盘」，我会把所有插件的成果、走过的弯路和下一轮迭代建议整理出来，方便直接发给 Harness 产品经理。</p>
            <button type="button" class="h-btn h-btn--ink" data-action="generate-report" ${state.generatingReport ? 'disabled' : ''}>
              ${state.generatingReport ? '正在整理复盘…' : '立即生成一份复盘'}
            </button>
          </div>
        `;
      }
      const rep = reports.find((x) => x.id === state.selectedReportId) || reports[0];
      state.selectedReportId = rep.id;
      return `
        <div class="pm-report-detail">
          <article class="h-card h-card--stack">
            <div class="pm-report-head">
              <h4 class="pm-report-title">${esc(rep.title)}</h4>
              <span class="pm-meta">${esc(formatTime(rep.created_at))}</span>
            </div>
            <div class="h-block pm-block-ok">
              <span class="pm-report-block-label">本周期成果与系统状态</span>
              <div class="pm-report-block-text">${esc(rep.health_summary)}</div>
            </div>
            ${rep.detours_note ? `
              <div class="h-block pm-block-warn">
                <span class="pm-report-block-label">走过的弯路与待补短板</span>
                <div class="pm-report-block-text">${esc(rep.detours_note)}</div>
              </div>
            ` : ''}
            ${rep.next_directions ? `
              <div class="h-block">
                <span class="pm-report-block-label">下一轮迭代建议</span>
                <div class="pm-report-block-text">${esc(rep.next_directions)}</div>
              </div>
            ` : ''}
            <div class="pm-report-foot">
              <span class="pm-meta">${rep.kpi?.total_entries ? `统计覆盖 ${rep.kpi.total_entries} 条记录 · ${rep.kpi.active_branches || 0} 个活跃插件` : '超级小熊周期复盘'}</span>
              <div class="pm-actions">
                ${rep.conversation_id
                  ? `<button type="button" class="h-btn h-btn--soft h-btn--sm" data-action="open-conv" data-conv-id="${esc(rep.conversation_id)}">打开联动对话 ↗</button>`
                  : `<button type="button" class="h-btn h-btn--ink h-btn--sm" data-action="dispatch-pm-report" data-report-id="${esc(rep.id)}" ${state.dispatchingPm ? 'disabled' : ''}>${state.dispatchingPm ? '正在开启…' : '发给产品经理评估 ↗'}</button>`}
              </div>
            </div>
          </article>
        </div>
      `;
    }

    function render() {
      const isSuper = state.isSuper;
      harvestBtnEl.disabled = state.harvesting;
      harvestBtnEl.textContent = state.harvesting ? '正在检查…' : '更新记录';
      pmHeadBtnEl.disabled = state.dispatchingPm;
      pmHeadBtnEl.textContent = state.dispatchingPm ? '正在开启…' : '发给产品经理评估 ↗';

      if (isSuper) {
        pluginPillEl.textContent = '全局汇总';
        taglineEl.textContent = '汇总各插件成果与弯路经验，支持直接联动 Harness 产品经理';
        superModeTabsEl.hidden = false;
        pmHeadBtnEl.hidden = false;
        branchToolbarEl.hidden = true;
        asideEl.hidden = false;
        superMainHeadEl.hidden = false;

        root.querySelectorAll('[data-super-tab]').forEach((btn) => {
          btn.classList.toggle('is-on', btn.getAttribute('data-super-tab') === state.superTab);
        });
        renderSuperAside();

        if (state.superTab === 'loop') {
          superMainTitleEl.textContent = '周期复盘详情';
          superStatChipEl.textContent = `${(state.superOverview?.reports || []).length} 份复盘`;
        } else {
          const curBranch = SUPER_BRANCHES.find((b) => b.plugin_id === state.branchFilter);
          superMainTitleEl.textContent = state.branchFilter === 'all' ? '全部插件记录' : `${curBranch ? curBranch.name : state.branchFilter}记录`;
          superStatChipEl.textContent = `${(state.entries || []).length} 条记录`;
        }
      } else {
        pluginPillEl.textContent = state.pluginMeta?.name || PLUGIN_NAMES[state.pluginId] || state.pluginId;
        taglineEl.textContent = state.pluginMeta?.tagline || '';
        superModeTabsEl.hidden = true;
        pmHeadBtnEl.hidden = true;
        branchToolbarEl.hidden = false;
        asideEl.hidden = true;
        superMainHeadEl.hidden = true;
        scopeBtnEl.textContent = state.scopeAll ? '只看当前' : '看全部';
        statChipEl.textContent = `${(state.entries || []).length} 条记录`;
      }

      root.querySelectorAll('[data-range]').forEach((btn) => {
        btn.classList.toggle('is-on', btn.getAttribute('data-range') === state.range);
      });

      const effectivePid = isSuper ? state.branchFilter : (state.scopeAll ? 'all' : state.pluginId);
      const pCounts = effectivePid === 'all'
        ? (state.counts?.total || {})
        : (state.counts?.by_plugin?.[effectivePid] || { tracking: 0 });
      const trackingCnt = Number(pCounts.tracking || 0);
      if (trackingCnt > 0 && !(isSuper && state.superTab === 'loop')) {
        trackingBarEl.hidden = false;
        trackingTextEl.textContent = `后台正在整理 ${trackingCnt} 条新记录，关掉窗口也会自动继续`;
      } else {
        trackingBarEl.hidden = true;
      }

      if (isSuper && state.superTab === 'loop') {
        window.HarnessUI.renderInto(bodyEl, renderLoopMain());
        mountDesignHelpers(bodyEl);
        return;
      }

      const list = state.entries || [];
      if (state.loading && list.length === 0) {
        window.HarnessUI.renderInto(bodyEl, `<div class="pm-empty-wrap"><p class="pm-empty-desc">超级小熊正在翻记录本…</p></div>`);
        return;
      }

      if (list.length === 0) {
        const curName = isSuper
          ? (SUPER_BRANCHES.find((b) => b.plugin_id === state.branchFilter)?.name || '全部插件')
          : (state.pluginMeta?.name || '当前插件');
        window.HarnessUI.renderInto(bodyEl, `
          <div class="pm-empty-wrap">
            <div class="pm-empty-avatar">${makeSesameAvatarSvg('empty')}</div>
            <p class="pm-empty-title">${esc(curName)}这段时间还没有新记录</p>
            <p class="pm-empty-desc">你在${esc(curName)}里发起任务并完成后，我会自动把成果整理到这里。</p>
            <button type="button" class="h-btn h-btn--soft" data-action="harvest-discover">拉取近 3 天记录</button>
          </div>
        `);
        return;
      }

      const showPluginTag = (!isSuper && state.scopeAll) || (isSuper && state.branchFilter === 'all');
      const itemsHtml = list.map((item, idx) => {
        const reply = state.patReplies[item.id] || '';
        const isBoing = state.boingIds.has(item.id);
        const praised = item.praised_count > 0;
        const patLabel = praised ? `已夸 ${item.praised_count}` : '夸一下';
        return `
          <div class="h-tl" data-entry-id="${esc(item.id)}">
            <span class="h-dot"></span>
            <div class="pm-tl-row">
              <div class="pm-item-avatar${isBoing ? ' boing' : ''}">${makeSesameAvatarSvg(`i${idx}`)}</div>
              <div class="pm-bubble-col">
                <div class="pm-bubble-card">
                  <p class="pm-bubble-opening">${esc(item.opening_line)}</p>
                  <p class="pm-bubble-fact">${esc(item.fact_summary)}</p>
                  ${(item.impact_note || item.feature_name || showPluginTag) ? `
                    <div class="pm-impact-row">
                      ${item.impact_note ? `<span class="h-badge h-badge--success">${esc(item.impact_note)}</span>` : ''}
                      ${item.feature_name ? `<span class="h-badge">${esc(item.feature_name)}</span>` : ''}
                      ${showPluginTag ? `<span class="h-badge">${esc(item.plugin_name)}</span>` : ''}
                    </div>
                  ` : ''}
                  <div class="pm-bubble-foot">
                    <span class="pm-meta">${esc(formatTime(item.created_at))}</span>
                    <div class="pm-actions">
                      ${item.conversation_id ? `<button type="button" class="h-btn h-btn--ghost h-btn--sm" data-action="open-conv" data-conv-id="${esc(item.conversation_id)}">打开原对话 ↗</button>` : ''}
                      <button type="button" class="h-btn h-btn--sm ${praised ? 'pm-btn-praised' : 'h-btn--soft'}" data-action="pat" data-entry-id="${esc(item.id)}">${esc(patLabel)}</button>
                    </div>
                  </div>
                  ${reply ? `<div class="pm-pat-reply">${esc(reply)}</div>` : ''}
                </div>
              </div>
            </div>
          </div>
        `;
      }).join('');

      window.HarnessUI.renderInto(bodyEl, `<div class="h-timeline">${itemsHtml}</div>`);
      mountDesignHelpers(bodyEl);
    }

    async function refreshSuperOverview() {
      if (!state.isSuper) return;
      const res = await rpc('super_overview', { range: state.range });
      if (res?.ok && res.overview) {
        state.superOverview = res.overview;
        if (!state.selectedReportId && res.overview.reports?.length) {
          state.selectedReportId = res.overview.reports[0].id;
        }
        render();
      }
    }

    async function refreshEntries(markReadAfter = false) {
      const pid = state.isSuper ? state.branchFilter : (state.scopeAll ? 'all' : state.pluginId);
      const cacheKey = `${pid}:${state.range}`;
      const cached = state.cache.get(cacheKey);
      if (cached) {
        state.entries = cached.entries;
        if (cached.pluginMeta) state.pluginMeta = cached.pluginMeta;
        state.loading = false;
        render();
      } else {
        state.loading = true;
        render();
      }
      if (state.isSuper) refreshSuperOverview();
      const res = await rpc('entries_list', { plugin_id: pid, range: state.range, limit: 80 });
      state.loading = false;
      if (res?.ok) {
        state.entries = res.entries || [];
        if (res.plugin) state.pluginMeta = res.plugin;
        state.cache.set(cacheKey, { entries: state.entries, pluginMeta: state.pluginMeta });
        if (res.counts) {
          state.counts = res.counts;
          onCountsChange && onCountsChange(res.counts);
        }
      } else if (res?.error) {
        showToast(res.error);
      }
      render();
      if (markReadAfter && pid !== 'all') {
        const mr = await rpc('mark_read', { plugin_id: pid });
        if (mr?.ok && mr.counts) {
          state.counts = mr.counts;
          onCountsChange && onCountsChange(mr.counts);
        }
      }
    }

    async function triggerHarvest(discover = false) {
      if (state.harvesting) return;
      state.harvesting = true;
      render();
      const targetPid = state.isSuper
        ? (state.branchFilter === 'all' ? '' : state.branchFilter)
        : (state.scopeAll ? '' : state.pluginId);
      const res = await rpc('harvest', { force: true, discover, async: true, plugin_id: targetPid });
      state.harvesting = false;
      render();
      if (res?.ok) {
        showToast(res.boosted > 0 ? `已优先整理当前插件的 ${res.boosted} 条记录` : '后台已开始检查，有新记录会自动出现');
        await refreshEntries(false);
      } else {
        showToast(res?.error || '检查失败，请稍后再试');
      }
    }

    async function dispatchToHarnessPM(report = null) {
      if (state.dispatchingPm) return;
      state.dispatchingPm = true;
      render();
      showToast('正在开启 Harness 产品经理对话…');
      const ov = state.superOverview;
      const kpiLines = (ov?.branches || []).map((b) => `- ${b.name}：${b.entry_count} 条记录，获夸 ${b.pat_count} 次，待整理 ${b.tracking} 条`).join('\n');
      const prompt = report
        ? [
            '@@Harness产品经理 以下是超级小熊汇总的全部插件周期复盘，请结合现状做下一轮迭代评估：',
            '',
            `【复盘标题】${report.title}`,
            `【本周期成果与系统状态】${report.health_summary}`,
            report.detours_note ? `【走过的弯路与待补短板】${report.detours_note}` : '',
            report.next_directions ? `【下一轮迭代建议】${report.next_directions}` : '',
            kpiLines ? `\n【各插件统计】\n${kpiLines}` : '',
          ].filter(Boolean).join('\n')
        : [
            '@@Harness产品经理 我是系统中控里的超级小熊，刚汇总完本周期所有插件的记录统计，请帮你评估下一轮 Harness 优化重点：',
            '',
            kpiLines || '（正在汇总各插件数据）',
            '',
            '【近期重点记录】',
            ...(state.entries || []).slice(0, 8).map((e) => `- [${e.plugin_name}] ${e.fact_summary}（${e.impact_note || '已完成'}）`),
          ].join('\n');

      const res = await rpc('dispatch_harness_pm', {
        title: report ? `超级小熊复盘：${report.title}` : '超级小熊全局评估 · Harness 迭代',
        prompt,
        report_id: report?.id || '',
      });
      state.dispatchingPm = false;
      render();
      if (res?.ok && res.conversation_id) {
        showToast('已开启 Harness 产品经理对话');
        if (onNavigate) onNavigate(res.conversation_id);
      } else {
        showToast(res?.error || '开启对话失败');
      }
    }

    root.addEventListener('click', async (e) => {
      if (state.paletteMenuOpen && window.HarnessThemeBus && typeof window.HarnessThemeBus.handleSkinPickerClick === 'function') {
        const skinRes = window.HarnessThemeBus.handleSkinPickerClick(e, MODULE_ID, state.skinDrop);
        if (skinRes.handled) {
          state.skinDrop = skinRes.openDrop;
          if (skinRes.closeMenu) state.paletteMenuOpen = false;
          if (skinRes.changed) applyPaletteToDom();
          else renderPaletteMenu();
          return;
        }
        if (skinRes.openDrop !== state.skinDrop) state.skinDrop = skinRes.openDrop;
      }
      if (state.paletteMenuOpen && !e.target.closest('.pm-pop-wrap')) {
        state.paletteMenuOpen = false;
        state.skinDrop = '';
        renderPaletteMenu();
      }

      const target = e.target.closest('[data-action], [data-range], [data-super-tab], [data-branch], [data-select-report]');
      if (!target) return;

      const superTab = target.getAttribute('data-super-tab');
      if (superTab) {
        state.superTab = superTab;
        render();
        if (superTab === 'loop') await refreshSuperOverview();
        return;
      }

      const branch = target.getAttribute('data-branch');
      if (branch) {
        state.branchFilter = branch;
        await refreshEntries(false);
        return;
      }

      const selRep = target.getAttribute('data-select-report');
      if (selRep) {
        state.selectedReportId = selRep;
        render();
        return;
      }

      const range = target.getAttribute('data-range');
      if (range) {
        state.range = range;
        await refreshEntries(false);
        return;
      }

      const act = target.getAttribute('data-action');
      if (act === 'close') {
        close();
      } else if (act === 'palette-toggle') {
        e.stopPropagation();
        state.paletteMenuOpen = !state.paletteMenuOpen;
        if (!state.paletteMenuOpen) state.skinDrop = '';
        renderPaletteMenu();
      } else if (act === 'palette-set') {
        e.stopPropagation();
        selectPalette(target.getAttribute('data-palette-id') || 'auto');
      } else if (act === 'generate-report') {
        if (state.generatingReport) return;
        state.generatingReport = true;
        render();
        showToast('正在后台汇总全部插件记录与弯路经验…');
        const res = await rpc('super_generate_report', { range: state.range });
        if (res?.ok) {
          showToast('已在后台生成复盘，约 15 秒后自动出现');
          setTimeout(async () => {
            state.generatingReport = false;
            await refreshSuperOverview();
          }, 16000);
        } else {
          state.generatingReport = false;
          render();
          showToast(res?.error || '触发复盘失败');
        }
      } else if (act === 'dispatch-pm-overview') {
        await dispatchToHarnessPM(null);
      } else if (act === 'dispatch-pm-report') {
        const rid = target.getAttribute('data-report-id');
        const rep = (state.superOverview?.reports || []).find((x) => x.id === rid) || null;
        await dispatchToHarnessPM(rep);
      } else if (act === 'boing-hero') {
        heroAvatarEl.classList.remove('boing');
        void heroAvatarEl.offsetWidth;
        heroAvatarEl.classList.add('boing');
        showToast('被你戳了一下，好开心～');
      } else if (act === 'toggle-scope') {
        state.scopeAll = !state.scopeAll;
        await refreshEntries(false);
      } else if (act === 'harvest') {
        await triggerHarvest(false);
      } else if (act === 'harvest-discover') {
        await triggerHarvest(true);
      } else if (act === 'open-conv') {
        const cid = target.getAttribute('data-conv-id');
        if (cid && onNavigate) onNavigate(cid);
      } else if (act === 'pat') {
        const eid = target.getAttribute('data-entry-id');
        if (!eid) return;
        const res = await rpc('entry_pat', { id: eid });
        if (res?.ok && res.entry) {
          const idx = state.entries.findIndex((x) => x.id === eid);
          if (idx >= 0) state.entries[idx] = res.entry;
          state.patReplies[eid] = res.reply || '嘿嘿，谢谢你夸奖！';
          state.boingIds.add(eid);
          setTimeout(() => state.boingIds.delete(eid), 520);
          render();
        }
      }
    });

    // Drag header & resize handles (window capture + mouse fallback + pointer capture)
    const dragLifecycle = new AbortController();
    const head = root.querySelector('[data-drag]');
    if (head) {
      head.addEventListener('dblclick', (e) => {
        if (e.target.closest('button, [data-action="boing-hero"]')) return;
        state.rect = { x: 0, y: 0, w: state.isSuper ? 840 : 420, h: 600, userDragged: false, manualH: false };
        positionNear(null, null);
      }, { signal: dragLifecycle.signal });
    }
    let activeGeomDrag = null;
    function endGeomDrag(ev) {
      if (!activeGeomDrag) return;
      if (activeGeomDrag.isPointer && ev?.pointerId != null && activeGeomDrag.pid != null && ev.pointerId !== activeGeomDrag.pid) return;
      const { ctrl, pid, isPointer } = activeGeomDrag;
      activeGeomDrag = null;
      ctrl.abort();
      if (isPointer && pid != null && shell.hasPointerCapture?.(pid)) {
        try { shell.releasePointerCapture(pid); } catch {}
      }
      shell.classList.remove('dragging', 'resizing');
    }

    function onWindowGeomStart(e) {
      if (!state.open || activeGeomDrag || e.button !== 0 || e.isPrimary === false) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      if (!path.includes(shell)) return;
      const rawTarget = path[0] || e.target;
      const target = rawTarget?.nodeType === 1 ? rawTarget : rawTarget?.parentElement;
      if (!target) return;

      const rzEl = target.closest?.('[data-rz]');
      const dragEl = !rzEl && target.closest?.('[data-drag]');
      let dir = '';
      if (rzEl) {
        dir = rzEl.getAttribute('data-rz') || 'se';
        shell.classList.add('resizing');
      } else if (dragEl && !target.closest?.('button, [data-action="boing-hero"], input, select, textarea, a')) {
        dir = 'move';
        shell.classList.add('dragging');
      } else {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      const isPointer = e.type === 'pointerdown';
      const ctrl = new AbortController();
      const opts = { capture: true, signal: ctrl.signal };
      const sx = e.clientX, sy = e.clientY;
      const liveRect = shell.getBoundingClientRect();
      const ox = state.rect.x, oy = state.rect.y;
      const ow = liveRect.width || state.rect.w;
      const oh = liveRect.height || state.rect.h;
      activeGeomDrag = { ctrl, pid: isPointer ? e.pointerId : null, isPointer };

      const onMove = (ev) => {
        if (!activeGeomDrag) return;
        if (isPointer && activeGeomDrag.pid != null && ev.pointerId !== activeGeomDrag.pid) return;
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (dir === 'move') {
          state.rect.x = ox + dx;
          state.rect.y = oy + dy;
          state.rect.userDragged = true;
        } else {
          if (dir === 'e' || dir === 'se') state.rect.w = ow + dx;
          if (dir === 's' || dir === 'se') {
            state.rect.h = oh + dy;
            state.rect.manualH = true;
          }
          state.rect.userDragged = true;
        }
        applyRect();
      };

      window.addEventListener(isPointer ? 'pointermove' : 'mousemove', onMove, opts);
      window.addEventListener(isPointer ? 'pointerup' : 'mouseup', endGeomDrag, opts);
      window.addEventListener('blur', endGeomDrag, { signal: ctrl.signal });
      if (isPointer) {
        window.addEventListener('pointercancel', endGeomDrag, opts);
        shell.addEventListener('lostpointercapture', endGeomDrag, opts);
        try { shell.setPointerCapture(e.pointerId); } catch {}
      }
    }

    const capOpts = { capture: true, signal: dragLifecycle.signal };
    window.addEventListener('pointerdown', onWindowGeomStart, capOpts);
    window.addEventListener('mousedown', onWindowGeomStart, capOpts);

    function open(pluginId, anchorRect, hostRect) {
      const nextIsSuper = pluginId === 'system-control';
      state.isSuper = nextIsSuper;
      state.rect = { x: 0, y: 0, w: nextIsSuper ? 840 : 420, h: 600, userDragged: false, manualH: false };
      if (pluginId && pluginId !== state.pluginId) {
        state.pluginId = pluginId;
        state.scopeAll = false;
        state.superTab = 'branches';
        state.branchFilter = 'system-control';
        state.entries = [];
        state.pluginMeta = { id: pluginId, name: PLUGIN_NAMES[pluginId] || pluginId, tagline: '' };
      } else if (pluginId) {
        state.pluginId = pluginId;
        state.scopeAll = false;
      }
      if (window.__mindPack && typeof window.__mindPack.close === 'function') {
        try { window.__mindPack.close(); } catch {}
      }
      state.open = true;
      shell.hidden = false;
      positionNear(anchorRect, hostRect);
      refreshEntries(true);
    }

    function close() {
      state.open = false;
      state.paletteMenuOpen = false;
      renderPaletteMenu();
      shell.hidden = true;
    }

    function toggle(pluginId, anchorRect, hostRect) {
      if (state.open && (!pluginId || pluginId === state.pluginId)) {
        close();
      } else {
        open(pluginId, anchorRect, hostRect);
      }
    }

    function handleEscape() {
      if (!state.open) return false;
      if (state.paletteMenuOpen) {
        state.paletteMenuOpen = false;
        renderPaletteMenu();
        return true;
      }
      close();
      return true;
    }

    let lastAutoRefreshAt = 0;
    function autoRefreshOnResume() {
      if (!state.open) return;
      const now = Date.now();
      if (now - lastAutoRefreshAt < 3000) return;
      lastAutoRefreshAt = now;
      refreshEntries(false);
    }
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') autoRefreshOnResume();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', autoRefreshOnResume);

    return {
      open,
      close,
      toggle,
      isOpen: () => state.open,
      setSkin,
      setPalette,
      syncTheme,
      refreshEntries,
      setCounts: (c) => {
        if (c) state.counts = c;
        if (state.open) render();
      },
      handleEscape,
      destroy: () => {
        endGeomDrag();
        dragLifecycle.abort();
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('focus', autoRefreshOnResume);
      },
    };
  }

  window.createPraiseMeUI = createPraiseMeUI;
})();
