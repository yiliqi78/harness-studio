/* 任务管理（Daily Session Hub）— Shared Core UI
   支持：左侧边栏吸附定位、顶栏拖动、边缘/右下角缩放、点外关闭、便签行囊 Pin 置顶迷你浮窗 */
(function (global) {
  'use strict';

  const GEOM_KEY = 'dsh-window-geom-v4';
  const PIN_KEY = 'dsh-pin-widget-v1';
  const SKIN_PREF_KEY = 'dsh-skin-pref-v1';
  const PALETTE_KEY = 'harness_ui_palette_v1';
  const PALETTE_EVENT = 'harness:palette-change';
  const TAG_COLORS_KEY = 'dsh-tag-colors-v1';
  const DRAFT_KEY = 'dsh-note-drafts-v1';
  const IGNORED_HANDOFFS_KEY = 'dsh-ignored-handoffs-v1';
  const IGNORED_YESTERDAY_KEY = 'dsh-ignored-yesterday-v1';
  const ACTIVE_LINKS_KEY = 'dsh-active-links-v1';

  const BACKPACK_SVG = `<svg class="dsh-pack-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M9.4 6.2V4.9a2.6 2.6 0 0 1 5.2 0v1.3"/>
    <rect x="5" y="6.3" width="14" height="14" rx="4.2" fill="currentColor" fill-opacity=".11"/>
    <path d="M5 10.7H3.7a1.2 1.2 0 0 0-1.2 1.2v3.6a1.2 1.2 0 0 0 1.2 1.2H5"/>
    <path d="M19 10.7h1.3a1.2 1.2 0 0 1 1.2 1.2v3.6a1.2 1.2 0 0 1-1.2 1.2H19"/>
    <path d="M5.4 10.4c2 1.45 4.2 2.15 6.6 2.15s4.6-.7 6.6-2.15"/>
    <rect x="10.7" y="11.1" width="2.6" height="2.7" rx="1" fill="currentColor" fill-opacity=".22"/>
    <path d="M8.6 16.7h6.8"/>
  </svg>`;

  const SKINS = [
    { id: 'auto', label: '自动' },
    { id: 'her', label: '素白' },
    { id: 'spring', label: '春带彩' },
    { id: 'night', label: '暗夜' },
  ];
  const VALID_PALETTES = new Set(SKINS.map((s) => s.id));

  function normalizePalette(val) {
    const v = String(val || '').trim();
    if (VALID_PALETTES.has(v)) return v;
    if (v === 'sky' || v === 'blue' || v === 'moss') return 'her';
    return '';
  }

  function loadSavedPalette() {
    try {
      const v = normalizePalette(localStorage.getItem(PALETTE_KEY));
      if (v) return v;
      const legacy = loadJson(SKIN_PREF_KEY, null);
      const lp = normalizePalette(legacy?.preset);
      if (lp) return lp;
      return 'auto';
    } catch {
      return 'auto';
    }
  }

  function saveSavedPalette(palette) {
    try {
      const v = normalizePalette(palette) || 'auto';
      localStorage.setItem(PALETTE_KEY, v);
    } catch {}
  }

  function resolveEffectivePalette(pref, hostTheme) {
    if (pref === 'auto') return hostTheme === 'night' ? 'night' : 'her';
    if (pref === 'spring' || pref === 'night' || pref === 'her') return pref;
    return 'her';
  }

  const TAG_PALETTE = [
    { bg: '#e8f1fe', fg: '#1d61d1', dbg: 'rgba(37, 99, 235, .24)', dfg: '#7cb5ff' },
    { bg: '#e4f2ea', fg: '#1f7a53', dbg: 'rgba(31, 122, 83, .26)', dfg: '#5ee3a0' },
    { bg: '#fef3c7', fg: '#b45309', dbg: 'rgba(180, 83, 9, .26)', dfg: '#fbbf24' },
    { bg: '#f0ecff', fg: '#6b4ce6', dbg: 'rgba(124, 92, 255, .24)', dfg: '#b8a3ff' },
    { bg: '#ffede9', fg: '#c84b36', dbg: 'rgba(226, 102, 84, .24)', dfg: '#ff9d8d' },
    { bg: '#e4f5f5', fg: '#0f766e', dbg: 'rgba(15, 118, 110, .26)', dfg: '#5eead4' },
    { bg: '#fce7f3', fg: '#be185d', dbg: 'rgba(190, 24, 93, .24)', dfg: '#f9a8d4' },
    { bg: '#e8eef5', fg: '#334155', dbg: 'rgba(100, 116, 139, .26)', dfg: '#cbd5e1' },
  ];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function relTime(tsOrIso) {
    if (!tsOrIso) return '';
    let ms = 0;
    if (typeof tsOrIso === 'number') ms = tsOrIso > 1e12 ? tsOrIso : tsOrIso * 1000;
    else ms = Date.parse(String(tsOrIso));
    if (!ms || Number.isNaN(ms)) return '';
    const diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diff < 60) return '刚刚';
    if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }

  function isTodayIso(iso) {
    if (!iso) return false;
    const ms = typeof iso === 'number' ? (iso > 1e12 ? iso : iso * 1000) : Date.parse(String(iso));
    if (!ms || Number.isNaN(ms)) return false;
    const SHIFT = 6 * 3600 * 1000; // 凌晨 06:00 作为自然日分界线
    const d = new Date(ms - SHIFT);
    const now = new Date(Date.now() - SHIFT);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? Object.assign({}, fallback, JSON.parse(raw)) : Object.assign({}, fallback);
    } catch {
      return Object.assign({}, fallback);
    }
  }

  function saveJson(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch {}
  }

  function createSessionHubUI(opts) {
    const {
      mount,
      rpc,
      standalone = false,
      getAnchorRect = null,
      onNavigate = null,
      onOpenChange = null,
      onCountsChange = null,
    } = opts;

    const savedGeom = loadJson(GEOM_KEY, { x: null, y: null, w: 640, h: 660 });
    const savedPin = loadJson(PIN_KEY, { pinned: false, collapsed: false, x: null, y: 64 });
    const savedTagColors = loadJson(TAG_COLORS_KEY, {});
    const savedDrafts = loadJson(DRAFT_KEY, { noteContent: '', noteTag: '', pinContent: '', pinTag: '', handoffFocus: '', handoffTitle: '' });
    const savedIgnoredHandoffs = loadJson(IGNORED_HANDOFFS_KEY, {});
    const savedIgnoredYesterday = loadJson(IGNORED_YESTERDAY_KEY, {});
    const savedActiveLinks = loadJson(ACTIVE_LINKS_KEY, {});
    const handoffKey = (h) => `${h?.source || ''}::${h?.title || ''}`;
    const inboxLinkKey = (uid) => `inbox::${uid || ''}`;
    const carryLinkKey = (cid) => `carry::${cid || ''}`;
    const savedSkinPref = { preset: loadSavedPalette() };

    const state = {
      open: standalone,
      loading: false,
      sessions: [],
      archivedSessions: [],
      archivedLoading: false,
      notes: [],
      carryovers: [],
      counts: { active_notes: 0, pinned_notes: 0, today_notes: 0, open_carryovers: 0 },
      leftView: 'sessions', // sessions | brief | insights
      sessionFilter: 'today',
      hidePinned: true,
      sessionQuery: '',
      localSearchScope: 'all', // all | sessions | docs | memory
      localSearchLoading: false,
      localSearchData: null,
      localSearchSeq: 0,
      localSearchTimer: null,
      selectedSessionId: '',
      selectedDetail: null,
      detailLoading: false,
      renamingInDetail: false,
      renameDraft: '',
      autoRenamingId: '',
      batchRenaming: false,
      batchRenameProgress: '',
      renameProg: { active: false, kind: '', label: '', done: 0, total: 0, percent: 0, cap: 0 },
      lastBatchRenamed: [],
      batchUndoing: false,
      openCardMenuId: '',
      openCardMenuUp: false,
      confirmingDeleteNoteId: '',
      confirmingAction: '',
      summarizingId: '',
      digestSubmitting: false,
      digestFallbackPrompt: false,
      lastDigestedIds: [],
      archivingDigested: false,
      launchingKey: '',
      selectMode: false,
      selectedIds: [],
      suppressClickUntil: 0,
      handoffModalOpen: false,
      handoffFocus: String(savedDrafts.handoffFocus || ''),
      handoffTitle: String(savedDrafts.handoffTitle || ''),
      handoffSubmitting: false,
      todayBrief: null,
      briefLoading: false,
      briefLoadingMode: '',
      ignoredHandoffs: savedIgnoredHandoffs,
      ignoredYesterday: savedIgnoredYesterday,
      activeLinks: savedActiveLinks,
      showDoneTodos: false,
      showAllOpenCarries: false,
      showAllDoneCarries: false,
      showYesterdaySessions: false,
      showIgnoredPanel: false,
      editingCarryId: '',
      editCarryDraft: '',
      insightPeriod: '7d', // 3d | 7d | 30d | all
      insights: null,
      insightsLoading: false,
      pushedIdeas: {},
      pushingIdeaIdx: -1,
      noteFilter: 'active',
      noteQuery: '',
      noteDraftContent: String(savedDrafts.noteContent || ''),
      noteDraftTag: String(savedDrafts.noteTag || ''),
      pinDraftContent: String(savedDrafts.pinContent || ''),
      pinDraftTag: String(savedDrafts.pinTag || ''),
      tagDropOpen: false,
      editTagDropOpen: false,
      pinTagDropOpen: false,
      tagColors: savedTagColors,
      editingNoteId: '',
      editNoteDraft: '',
      editNoteTag: '',
      settingsOpen: false,
      skinMenuOpen: false,
      skinDrop: '',
      carryOpen: false,
      geom: savedGeom,
      pinWidget: savedPin,
      skinPref: savedSkinPref,
      hostTheme: 'her',
    };

    function saveDrafts() {
      saveJson(DRAFT_KEY, {
        noteContent: state.noteDraftContent || '',
        noteTag: state.noteDraftTag || '',
        pinContent: state.pinDraftContent || '',
        pinTag: state.pinDraftTag || '',
        handoffFocus: state.handoffFocus || '',
        handoffTitle: state.handoffTitle || '',
      });
    }

    const root = document.createElement('div');
    root.className = `dsh-root${standalone ? ' standalone' : ''}`;
    mount.appendChild(root);

    let renameTickTimer = null;
    function patchRenameProgressDom() {
      const box = root.querySelector('[data-rename-prog]');
      if (!box) return;
      const p = state.renameProg;
      const lbl = box.querySelector('[data-prog-label]');
      const meta = box.querySelector('[data-prog-meta]');
      const fill = box.querySelector('[data-prog-fill]');
      const pct = clamp(Math.round(p.percent || 0), 6, 100);
      if (lbl) lbl.textContent = p.label || '正在重命名…';
      if (meta) {
        meta.textContent = p.total > 1 ? `${p.done}/${p.total} · ${pct}%` : `${pct}%`;
      }
      if (fill) fill.style.setProperty('--v', `${pct}%`);
      const btn = root.querySelector('[data-action="batch-auto-rename-ask"]');
      if (btn && state.batchRenaming) {
        btn.textContent = p.total > 0 ? `重命名中 ${pct}%` : '重命名中…';
      }
    }

    function startRenameProgress({ kind = 'batch', label = '正在准备…', total = 1, percent = 10, cap = 28 } = {}) {
      clearInterval(renameTickTimer);
      state.renameProg = { active: true, kind, label, done: 0, total, percent, cap };
      renameTickTimer = setInterval(() => {
        const p = state.renameProg;
        if (!p.active) { clearInterval(renameTickTimer); return; }
        const limit = clamp(Number(p.cap || 88), 10, 96);
        if (p.percent < limit) {
          const remain = limit - p.percent;
          const step = remain > 16 ? 2.2 : (remain > 6 ? 1.1 : 0.45);
          p.percent = Math.min(limit, p.percent + step);
          patchRenameProgressDom();
        }
      }, 650);
    }

    function updateRenameProgress(info) {
      if (!info || !state.renameProg.active) return;
      const p = state.renameProg;
      if (info.label) p.label = String(info.label);
      if (typeof info.done === 'number') p.done = info.done;
      if (typeof info.total === 'number' && info.total > 0) p.total = info.total;
      if (typeof info.percent === 'number') {
        p.percent = Math.max(p.percent, clamp(info.percent, 0, 100));
      }
      if (typeof info.cap === 'number') {
        p.cap = Math.max(p.percent, clamp(info.cap, 0, 100));
      }
      patchRenameProgressDom();
    }

    function stopRenameProgress() {
      clearInterval(renameTickTimer);
      renameTickTimer = null;
      state.renameProg = { active: false, kind: '', label: '', done: 0, total: 0, percent: 0, cap: 0 };
    }

    let toastTimer = null;
    function showToast(msg, actionOpt = null) {
      let el = root.querySelector('.dsh-toast');
      if (!el) {
        el = document.createElement('div');
        el.className = 'dsh-toast';
        root.appendChild(el);
      }
      el.replaceChildren();
      const txt = document.createElement('span');
      txt.textContent = msg;
      el.appendChild(txt);
      if (actionOpt && actionOpt.label && typeof actionOpt.onClick === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dsh-toast-act';
        btn.textContent = actionOpt.label;
        btn.onclick = (ev) => {
          ev.stopPropagation();
          clearTimeout(toastTimer);
          el.classList.remove('show', 'has-action');
          actionOpt.onClick();
        };
        el.appendChild(btn);
        el.classList.add('has-action');
      } else {
        el.classList.remove('has-action');
      }
      el.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show', 'has-action'), actionOpt ? 4500 : 2200);
    }

    function getTagStyle(tag) {
      const t = String(tag || '').trim();
      if (!t) return '';
      let idx = state.tagColors[t];
      if (typeof idx !== 'number' || idx < 0 || idx >= TAG_PALETTE.length) {
        idx = Math.floor(Math.random() * TAG_PALETTE.length);
        state.tagColors[t] = idx;
        saveJson(TAG_COLORS_KEY, state.tagColors);
      }
      const c = TAG_PALETTE[idx];
      const dark = resolveEffectivePalette(state.skinPref.preset, state.hostTheme) === 'night';
      return `background:${dark ? c.dbg : c.bg};color:${dark ? c.dfg : c.fg};`;
    }

    function knownTags() {
      const set = new Set(Object.keys(state.tagColors || {}));
      for (const n of state.notes) {
        if (n.tag && String(n.tag).trim()) set.add(String(n.tag).trim());
      }
      return Array.from(set).filter(Boolean).slice(0, 24);
    }

    const MODULE_ID = 'daily-session-hub';

    function applySkin() {
      const sh = root.querySelector('[data-shell]');
      if (window.HarnessThemeBus) {
        const eff = window.HarnessThemeBus.applyToElements(
          standalone ? [document.documentElement, root, sh] : [root, sh],
          MODULE_ID,
        );
        return eff.legacyPalette;
      }
      const resolved = resolveEffectivePalette(state.skinPref.preset, state.hostTheme);
      root.setAttribute('data-palette', resolved);
      root.setAttribute('data-theme', resolved === 'night' ? 'dark' : 'light');
      if (sh) sh.setAttribute('data-palette', resolved);
      return resolved;
    }

    function syncTheme() {
      applySkin();
      if (state.settingsOpen || state.skinMenuOpen) render();
    }

    let unsubThemeBus = null;
    if (window.HarnessThemeBus) {
      unsubThemeBus = window.HarnessThemeBus.subscribe(() => syncTheme());
    }

    function setPalette(picked, { persist = true, broadcast = false } = {}) {
      const next = normalizePalette(picked);
      if (!next) return;
      state.skinPref.preset = next;
      if (window.HarnessThemeBus) {
        if (persist) {
          window.HarnessThemeBus.setModuleOverride(MODULE_ID, { family: 'suite', variant: next });
        }
        applySkin();
        return;
      }
      if (persist) saveSavedPalette(next);
      const resolved = applySkin();
      if (broadcast) {
        try {
          window.dispatchEvent(new CustomEvent(PALETTE_EVENT, { detail: { palette: next, resolved } }));
        } catch {}
      }
    }

    function onGlobalPaletteChange(e) {
      if (e?.detail?.source === 'theme-bus') {
        syncTheme();
        return;
      }
      const incoming = normalizePalette(e?.detail?.palette || loadSavedPalette());
      if (!incoming) return;
      const prev = state.skinPref.preset;
      setPalette(incoming, { persist: false, broadcast: false });
      if (prev !== incoming && (state.settingsOpen || state.skinMenuOpen)) render();
    }

    function onStoragePaletteChange(e) {
      if (e.key !== PALETTE_KEY) return;
      const incoming = normalizePalette(e.newValue);
      if (!incoming) return;
      setPalette(incoming, { persist: false, broadcast: false });
      if (state.settingsOpen || state.skinMenuOpen) render();
    }

    window.addEventListener(PALETTE_EVENT, onGlobalPaletteChange);
    window.addEventListener('storage', onStoragePaletteChange);

    // 初次定位和拖动共用同一组下限，小窗口优先保证手柄可见。
    function shellSize(width, height, maxW, maxH) {
      return {
        w: clamp(width, Math.min(440, maxW), maxW),
        h: clamp(height, Math.min(460, maxH), maxH),
      };
    }

    function resolveShellGeom() {
      if (window.HarnessLayout && typeof window.HarnessLayout.resolvePanelGeom === 'function') {
        const g = window.HarnessLayout.resolvePanelGeom(MODULE_ID, {
          saved: state.geom,
          getAnchorRect,
          minW: 440,
          minH: 340,
          minAutoH: 280,
          maxAutoH: Math.min(660, (window.innerHeight || 800) - 36),
          autoHeight: true,
          widthRatio: 0.44,
          minDefaultW: 580,
          maxDefaultW: 720,
        });
        return { x: g.x, y: g.y, w: g.w, h: g.h, maxH: g.maxH, minAutoH: g.minAutoH, autoHeight: g.autoHeight, manualH: g.manualH };
      }
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const maxW = Math.max(1, vw - 24);
      const maxHAll = Math.max(1, vh - 24);
      const defW = Math.min(720, Math.max(580, Math.round(vw * 0.44)));
      const defH = Math.max(460, vh - 36);
      const manualH = Boolean(state.geom?.manualH && Number.isFinite(Number(state.geom?.h)));
      const { w, h } = shellSize(Number(state.geom.w) || defW, Number(state.geom.h) || defH, maxW, maxHAll);
      const anchor = getAnchorRect?.();
      const dockX = anchor?.right > 0 ? Math.round(anchor.right + 10) : 244;
      const x = clamp(Number(state.geom.x ?? dockX), 12, Math.max(12, vw - w - 12));
      const y = clamp(Number(state.geom.y ?? 18), 12, Math.max(12, vh - (manualH ? h : 280) - 12));
      const maxH = Math.max(1, vh - y - 12);
      return { x, y, w, h: Math.min(h, maxH), maxH, minAutoH: Math.min(280, maxH), autoHeight: !manualH, manualH };
    }

    function resolvePinPos() {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const w = state.pinWidget.collapsed ? 54 : 320;
      const h = state.pinWidget.collapsed ? 54 : 360;
      const x = state.pinWidget.x == null ? Math.max(16, vw - w - 20) : clamp(Number(state.pinWidget.x), 12, Math.max(12, vw - w - 12));
      const y = clamp(Number(state.pinWidget.y ?? 64), 12, Math.max(12, vh - Math.min(h, 80)));
      return { x, y };
    }

    async function refreshNotes() {
      const nRes = await rpc('notes_list', { status: 'all' }).catch(() => ({ ok: false }));
      if (nRes && nRes.ok && Array.isArray(nRes.notes)) state.notes = nRes.notes;
      if (nRes && nRes.counts) {
        state.counts = nRes.counts;
        if (onCountsChange) onCountsChange(state.counts);
      }
      render();
    }

    async function refreshCarryovers() {
      const [cRes, bRes] = await Promise.all([
        rpc('carryovers_list', { include_done: true }).catch(() => ({ ok: false })),
        rpc('today_brief', {}).catch(() => ({ ok: false })),
      ]);
      if (cRes && cRes.ok && Array.isArray(cRes.carryovers)) state.carryovers = cRes.carryovers;
      if (bRes && bRes.ok) {
        state.todayBrief = bRes;
        if (Array.isArray(bRes.carryovers)) state.carryovers = bRes.carryovers;
      }
      if (cRes && cRes.counts) {
        state.counts = cRes.counts;
        if (onCountsChange) onCountsChange(state.counts);
      }
      render();
    }

    async function refreshArchivedSessions() {
      state.archivedLoading = true;
      render();
      const sRes = await rpc('sessions_list', { pageSize: 80, includeArchived: true }).catch(() => ({ ok: false }));
      if (sRes && sRes.ok && Array.isArray(sRes.sessions)) {
        state.archivedSessions = sRes.sessions.filter((s) => s.archived);
      }
      state.archivedLoading = false;
      render();
    }

    async function refreshSessions() {
      const sRes = await rpc('sessions_list', { pageSize: 80 }).catch(() => ({ ok: false }));
      if (sRes && sRes.ok && Array.isArray(sRes.sessions)) state.sessions = sRes.sessions;
      if (state.sessionFilter === 'archived') {
        await refreshArchivedSessions();
        return;
      }
      render();
    }

    async function refreshAll() {
      state.loading = true;
      render();
      const [sRes, nRes, cRes, bRes] = await Promise.all([
        rpc('sessions_list', { pageSize: 80 }).catch(() => ({ ok: false })),
        rpc('notes_list', { status: 'all' }).catch(() => ({ ok: false })),
        rpc('carryovers_list', { include_done: true }).catch(() => ({ ok: false })),
        rpc('today_brief', {}).catch(() => ({ ok: false })),
      ]);
      if (sRes && sRes.ok && Array.isArray(sRes.sessions)) state.sessions = sRes.sessions;
      if (nRes && nRes.ok && Array.isArray(nRes.notes)) state.notes = nRes.notes;
      if (cRes && cRes.ok && Array.isArray(cRes.carryovers)) state.carryovers = cRes.carryovers;
      if (bRes && bRes.ok) {
        state.todayBrief = bRes;
        if (Array.isArray(bRes.carryovers)) state.carryovers = bRes.carryovers;
      }
      if (nRes && nRes.counts) {
        state.counts = nRes.counts;
        if (onCountsChange) onCountsChange(state.counts);
      }
      state.loading = false;
      render();
    }

    let sseDebounceTimer = null;
    const pendingSseTopics = new Set();
    function onExternalEvent(eventType, incomingCounts) {
      if (incomingCounts) {
        state.counts = Object.assign({}, state.counts, incomingCounts);
        if (onCountsChange) onCountsChange(state.counts);
      }
      if (eventType === 'notes_changed') pendingSseTopics.add('notes');
      else if (eventType === 'carryovers_changed') pendingSseTopics.add('carryovers');
      else if (eventType === 'sessions_changed') pendingSseTopics.add('sessions');
      else {
        pendingSseTopics.add('notes');
        pendingSseTopics.add('carryovers');
      }
      clearTimeout(sseDebounceTimer);
      sseDebounceTimer = setTimeout(async () => {
        const topics = Array.from(pendingSseTopics);
        pendingSseTopics.clear();
        if (!state.open && !state.pinWidget.pinned) return;
        const tasks = [];
        if (topics.includes('notes')) tasks.push(refreshNotes());
        if (topics.includes('carryovers') && state.open) tasks.push(refreshCarryovers());
        if (topics.includes('sessions') && state.open) tasks.push(refreshSessions());
        await Promise.all(tasks);
      }, 300);
    }

    async function loadInsights(period = state.insightPeriod, force = false) {
      state.insightPeriod = period;
      state.insightsLoading = true;
      render();
      const res = await rpc('insights_get', { period, force }).catch(() => ({ ok: false }));
      if (state.insightPeriod !== period) return;
      if (res && res.ok) {
        state.insights = res;
        state.pushedIdeas = (res.pushed_ideas && typeof res.pushed_ideas === 'object')
          ? Object.assign({}, res.pushed_ideas)
          : {};
      }
      state.insightsLoading = false;
      render();
    }

    async function openSessionDetail(convId, fallback = null) {
      state.selectedSessionId = convId;
      state.selectedDetail = state.sessions.find((s) => s.id === convId)
        || state.archivedSessions.find((s) => s.id === convId)
        || null;
      state.detailLoading = true;
      state.renamingInDetail = false;
      render();
      const res = await rpc('session_detail', { conversation_id: convId }).catch(() => ({ ok: false }));
      if (state.selectedSessionId !== convId) return;
      if (res && res.ok && res.detail) state.selectedDetail = res.detail;
      state.detailLoading = false;
      if (!state.selectedDetail) {
        state.selectedSessionId = '';
        if (fallback && fallback.snippet) {
          showToast(`${fallback.title || '历史会话'}：${fallback.snippet.slice(0, 80)}`);
        } else {
          showToast((res && res.error) || '未找到该会话的完整详情');
        }
      }
      render();
    }

    function filteredSessions() {
      const q = state.sessionQuery.trim().toLowerCase();
      if (state.sessionFilter === 'archived') {
        return state.archivedSessions.filter((s) => {
          if (q) {
            const hay = `${s.title} ${s.project_label} ${s.current_direction} ${s.origin_topic}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
      }
      return state.sessions.filter((s) => {
        if (state.hidePinned && s.pinned) return false;
        if (state.sessionFilter === 'today' && !isTodayIso(s.update_time || s.create_time)) return false;
        if (state.sessionFilter === 'running' && s.run_state !== 'RUN_STATE_RUNNING') return false;
        if (q) {
          const hay = `${s.title} ${s.project_label} ${s.current_direction} ${s.origin_topic}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function filteredNotes() {
      const q = state.noteQuery.trim().toLowerCase();
      return state.notes.filter((n) => {
        if (state.noteFilter === 'active' && n.status !== 'active') return false;
        if (state.noteFilter === 'pinned' && (n.status !== 'active' || !n.pinned)) return false;
        if (state.noteFilter === 'archived' && n.status !== 'archived') return false;
        if (q) {
          const hay = `${n.content} ${n.tag}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function recordActiveLink(linkKey, cid) {
      if (!linkKey || !cid) return;
      state.activeLinks[linkKey] = { cid: String(cid).trim(), startedAt: Date.now() };
      const keys = Object.keys(state.activeLinks);
      if (keys.length > 200) {
        keys
          .sort((a, b) => Number(state.activeLinks[a]?.startedAt || 0) - Number(state.activeLinks[b]?.startedAt || 0))
          .slice(0, keys.length - 160)
          .forEach((k) => { delete state.activeLinks[k]; });
      }
      saveJson(ACTIVE_LINKS_KEY, state.activeLinks);
    }

    async function launchNewSession({ title, prompt, noteId = '', carryoverId = '', lockKey = '', linkKey = '' }) {
      const key = lockKey || (noteId ? `note:${noteId}` : (carryoverId ? `carry:${carryoverId}` : 'launch'));
      if (state.launchingKey) return;
      state.launchingKey = key;
      render();
      showToast('正在创建新会话…');
      try {
        const res = await rpc('start_conversation', { title, prompt, note_id: noteId, carryover_id: carryoverId });
        if (!res || !res.ok || !res.conversation_id) {
          showToast(res?.error || '创建新会话失败');
          return;
        }
        const cid = res.conversation_id;
        showToast('已创建新会话，正在跳转');
        if (window.__praiseMe?.trackSession) {
          window.__praiseMe.trackSession({
            pluginId: 'daily-session-hub',
            conversationId: cid,
            featureName: carryoverId ? '遗留接续' : (noteId ? '便签一键新会话' : '任务管理新会话'),
            intent: title || String(prompt || '').slice(0, 60),
          });
        }
        if (linkKey) recordActiveLink(linkKey, cid);
        if (noteId) await rpc('note_update', { id: noteId, linked_conversation_id: cid });
        if (carryoverId) {
          const localCarry = state.carryovers.find((c) => c.id === carryoverId);
          if (localCarry) localCarry.linked_conversation_id = cid;
          const briefCarry = (state.todayBrief?.carryovers || []).find((c) => c.id === carryoverId);
          if (briefCarry) briefCarry.linked_conversation_id = cid;
          await rpc('carryover_update', { id: carryoverId, linked_conversation_id: cid });
        }
        render();
        if (typeof onNavigate === 'function') {
          onNavigate(cid);
          refreshSessions().catch(() => {});
        } else if (noteId) await refreshNotes();
        else if (carryoverId) await refreshCarryovers();
        else await refreshSessions();
      } finally {
        state.launchingKey = '';
        render();
      }
    }

    function renderDetailColumn() {
      const d = state.selectedDetail;
      if (!d) {
        if (!state.detailLoading) return '';
        return `
          <div class="dsh-detail-head">
            <button type="button" class="dsh-btn xs ghost" data-action="detail-back">← 返回列表</button>
          </div>
          <div class="dsh-detail-body">
            <div class="dsh-local-empty">正在加载会话详情…</div>
          </div>
        `;
      }
      const timeline = Array.isArray(d.timeline) ? d.timeline : [];
      return `
        <div class="dsh-detail-head">
          <button type="button" class="dsh-btn xs ghost" data-action="detail-back">← 返回列表</button>
          <div class="dsh-action-group">
            <button type="button" class="dsh-btn xs" data-action="detail-rename-open">按走向改名</button>
            <button type="button" class="dsh-btn xs primary" data-action="open-conv" data-id="${esc(d.id)}">直达对话</button>
          </div>
        </div>
        <div class="dsh-detail-body">
          <div>
            <h3 class="dsh-exact-title">${esc(d.exact_title || d.title)}</h3>
            <div class="dsh-detail-meta" style="margin-top:6px;">
              ${d.run_state === 'RUN_STATE_RUNNING' ? '<span class="dsh-tag">运行中</span>' : ''}
              ${d.pinned ? '<span class="dsh-tag neutral">已置顶</span>' : ''}
              ${d.project_label ? `<span class="dsh-tag">${esc(d.project_label)}</span>` : ''}
              ${d.turn_count ? `<span>共 ${d.turn_count} 轮</span>` : ''}
              <span>更新于 ${esc(relTime(d.update_time || d.create_time))}</span>
            </div>
          </div>
          ${state.renamingInDetail ? `
            <div class="dsh-rename-bar">
              <input class="dsh-search" type="text" value="${esc(state.renameDraft)}" data-input="rename-draft" placeholder="输入新标题…" />
              <button type="button" class="dsh-btn xs primary" data-action="rename-save" data-id="${esc(d.id)}">确认改名</button>
              <button type="button" class="dsh-btn xs ghost" data-action="rename-cancel">取消</button>
            </div>
          ` : ''}
          <div class="dsh-overview-card">
            <b>会话综述</b>
            ${state.detailLoading ? '正在整理会话脉络…' : esc(d.overview || d.summary || '暂无综述')}
          </div>
          <div class="dsh-timeline">
            <div class="dsh-timeline-title">时间线大纲</div>
            ${state.detailLoading ? '<div class="dsh-carry-meta">正在读取本地对话记录…</div>' : (
              timeline.length === 0
                ? '<div class="dsh-carry-meta">暂无本地对话轮次记录，点击右上角「直达对话」查看原窗口。</div>'
                : `<div class="dsh-tl-list">
                    ${timeline.map((item, idx) => {
                      const cls = idx === timeline.length - 1 ? ' now' : (idx === 0 ? ' start' : '');
                      return `
                        <div class="dsh-tl-item${cls}">
                          <span class="dsh-tl-dot"></span>
                          <div class="dsh-tl-meta">
                            <span class="dsh-tl-stage">${esc(item.stage)}</span>
                            ${item.time ? `<span>${esc(item.time)}</span>` : ''}
                          </div>
                          <div class="dsh-tl-text">${esc(item.text)}</div>
                        </div>
                      `;
                    }).join('')}
                  </div>`
            )}
          </div>
        </div>
      `;
    }

    function renderLeftNavBar() {
      return `
        <div class="dsh-nav-bar">
          <div class="dsh-tabs">
            <button type="button" class="dsh-tab${state.leftView === 'brief' ? ' active' : ''}" data-left-view="brief">今日启动</button>
            <button type="button" class="dsh-tab${state.leftView === 'sessions' ? ' active' : ''}" data-left-view="sessions">对话任务</button>
            <button type="button" class="dsh-tab${state.leftView === 'insights' ? ' active' : ''}" data-left-view="insights">周期洞察</button>
          </div>
          ${state.leftView === 'sessions' && state.sessionFilter !== 'archived' ? `
            <div class="dsh-action-group">
              <button type="button" class="dsh-btn xs ghost" data-action="toggle-select-mode">${state.selectMode ? '退出多选' : '多选'}</button>
              <button type="button" class="dsh-btn xs" aria-pressed="${state.hidePinned ? 'true' : 'false'}" data-action="toggle-hide-pinned">
                ${state.hidePinned ? `已屏蔽置顶 (${state.sessions.filter((s) => s.pinned).length})` : '显示置顶中'}
              </button>
            </div>
          ` : ''}
        </div>
      `;
    }

    function renderBriefColumn() {
      const b = state.todayBrief || {};
      const routines = state.sessions.filter((s) => s.is_routine && !s.archived);
      const inboxTodos = Array.isArray(b.inbox_todos) ? b.inbox_todos : [];
      const allHandoffs = Array.isArray(b.handoffs) ? b.handoffs : [];
      const activeHandoffs = allHandoffs
        .map((h, origIdx) => ({ h, origIdx }))
        .filter(({ h }) => !state.ignoredHandoffs[handoffKey(h)]);

      // 构建会话映射，用于把昨天对话显示为真实标题、排除已归档项，并校验关联卡片的进行中/已归档状态
      const sessionMap = new Map(state.sessions.map((s) => [s.id, s]));
      const archivedMap = new Map(state.archivedSessions.map((s) => [s.id, s]));
      const carryMap = new Map(state.carryovers.map((c) => [c.id, c]));

      function getLinkStatus(linkKey, dbCid = '') {
        const rec = linkKey ? state.activeLinks[linkKey] : null;
        const recCid = typeof rec === 'string' ? rec : (rec?.cid || '');
        const cid = String(dbCid || recCid || '').trim();
        if (!cid) return { status: 'idle', cid: '', startedAt: 0 };
        const startedAt = (rec && typeof rec === 'object' ? Number(rec.startedAt) : 0) || 0;
        const live = sessionMap.get(cid);
        if (live) return { status: live.archived ? 'archived' : 'active', cid, startedAt };
        if (archivedMap.has(cid)) return { status: 'archived', cid, startedAt };
        if (!state.sessions.length || (startedAt && Date.now() - startedAt < 5 * 60 * 1000)) {
          return { status: 'active', cid, startedAt };
        }
        if (state.sessions.length < 80) return { status: 'archived', cid, startedAt };
        return { status: 'active', cid, startedAt };
      }

      function renderStatusPill(link, extraStyle = '') {
        if (link.status === 'active') {
          const tip = link.startedAt ? `已发起对话 · ${relTime(link.startedAt)}` : '已关联进行中对话';
          return `<span class="dsh-status-pill running"${extraStyle ? ` style="${extraStyle}"` : ''} data-tip="${esc(tip)}">进行中</span>`;
        }
        if (link.status === 'archived') {
          return `<span class="dsh-status-pill archived"${extraStyle ? ` style="${extraStyle}"` : ''} data-tip="关联对话已归档，可重新发起">已归档</span>`;
        }
        return '';
      }
      const rawYesterday = Array.isArray(b.recent_sessions) ? b.recent_sessions : [];
      const recentSessions = rawYesterday
        .filter((s) => !state.ignoredYesterday[s.id])
        .filter((s) => {
          const live = sessionMap.get(s.id);
          return !live || !live.archived;
        })
        .map((s) => {
          const live = sessionMap.get(s.id);
          return {
            ...s,
            displayTitle: (live && (live.title || live.exact_title)) || s.title || s.origin,
            displayProject: (live && live.project_label) || s.project,
          };
        });

      const openInbox = inboxTodos.filter((t) => !t.done);
      const doneInbox = inboxTodos.filter((t) => t.done);
      const openCarries = state.carryovers.filter((c) => !c.done);
      const doneCarries = state.carryovers.filter((c) => c.done);
      const totalOpen = openCarries.length + openInbox.length;
      const totalDone = doneCarries.length + doneInbox.length;
      const visibleOpenCarries = state.showAllOpenCarries ? openCarries : openCarries.slice(0, 8);
      const hiddenOpenCount = Math.max(0, openCarries.length - visibleOpenCarries.length);
      const visibleDoneCarries = state.showAllDoneCarries ? doneCarries : doneCarries.slice(0, 6);
      const hiddenDoneCount = Math.max(0, doneCarries.length - visibleDoneCarries.length);
      const ignoredHandoffEntries = allHandoffs.filter((h) => state.ignoredHandoffs[handoffKey(h)]);
      const ignoredYesterdayEntries = rawYesterday.filter((s) => state.ignoredYesterday[s.id]);
      const ignoredTotal = ignoredHandoffEntries.length + ignoredYesterdayEntries.length;

      // 第一层：今日焦点（过滤已忽略的 handoff）
      const rawFocus = Array.isArray(b.focus_items) ? b.focus_items : [];
      const focusItems = rawFocus.filter((f) => {
        if (f.type === 'handoff') return !state.ignoredHandoffs[f.key];
        return true;
      });
      const focusHandoffKeys = new Set(focusItems.filter((f) => f.type === 'handoff').map((f) => f.key));
      // 第二层项目/交接：排除已经置顶在「今日焦点」里的那条，避免重复刷屏
      const remainingHandoffs = activeHandoffs.filter(({ h }) => !focusHandoffKeys.has(handoffKey(h)));

      return `
        ${renderLeftNavBar()}
        <div class="dsh-toolbar">
          <span class="dsh-time">${esc(b.date || '今日')} · ${focusItems.length ? `${focusItems.length} 项焦点` : '暂无紧急焦点'} · ${totalOpen} 项待办</span>
          <div class="dsh-action-group" style="margin-left:auto;">
            <button type="button" class="dsh-btn xs" data-action="collect-brief" data-mode="open" data-tip="汇总昨日遗留和今天要跟进的任务" ${state.briefLoading ? 'disabled' : ''}>${state.briefLoading && state.briefLoadingMode === 'open' ? '更新中…' : '晨间开工'}</button>
            <button type="button" class="dsh-btn xs" data-action="collect-brief" data-mode="close" data-tip="整理今天的进展，把未完成的事留到明天" ${state.briefLoading ? 'disabled' : ''}>${state.briefLoading && state.briefLoadingMode === 'close' ? '更新中…' : '傍晚收工'}</button>
          </div>
        </div>
        ${state.briefLoading ? `
          <div class="dsh-inline-progress">
            <div class="dsh-prog-top">
              <span class="dsh-prog-label-wrap"><span class="dsh-spin-dot"></span><span class="dsh-prog-label">正在采集${state.briefLoadingMode === 'close' ? '傍晚收工' : '晨间开工'}数据并同步交接待办…</span></span>
              <span class="dsh-prog-meta">约 15 秒</span>
            </div>
            <div class="h-bar h-bar--busy"><i></i></div>
          </div>
        ` : ''}
        <div class="dsh-scroll" data-scroll-key="brief">
          <section class="dsh-focus-hero">
            <div class="dsh-focus-head">
              <span class="dsh-focus-kicker">今日焦点</span>
              <span class="dsh-time">${focusItems.length ? `${focusItems.length} 项优先关注` : '轻装起步'}</span>
            </div>
            ${focusItems.length ? focusItems.map((f) => {
              const carryItem = f.type === 'carryover' ? carryMap.get(f.id) : null;
              const link = f.type === 'handoff'
                ? getLinkStatus(f.key)
                : (f.type === 'inbox'
                  ? getLinkStatus(inboxLinkKey(f.id))
                  : getLinkStatus(carryLinkKey(f.id), carryItem?.linked_conversation_id || ''));
              const isRunning = link.status === 'active';
              const isArchived = link.status === 'archived';
              const lockK = f.type === 'handoff' ? `handoff:${f.idx}` : (f.type === 'inbox' ? `inbox:${f.id}` : `carry:${f.id}`);
              const startAction = f.type === 'handoff' ? 'handoff-start' : (f.type === 'inbox' ? 'inbox-todo-start' : 'carry-start');
              const startAttr = f.type === 'handoff' ? `data-idx="${f.idx}"` : `data-id="${esc(f.id)}"`;
              const startLabel = f.type === 'handoff' ? (isArchived ? '重新继续' : '继续') : (isArchived ? '重新开始' : '开始');
              return `
              <div class="dsh-focus-item${isRunning ? ' is-running' : ''}">
                <div class="dsh-focus-main">
                  <div class="dsh-focus-title-row">
                    <span class="dsh-focus-badge">${esc(f.badge)}</span>
                    <span class="dsh-focus-title">${esc(f.title)}</span>
                    ${renderStatusPill(link)}
                  </div>
                  ${f.detail ? `<div class="dsh-focus-sub">${esc(f.detail)}</div>` : ''}
                </div>
                <div class="dsh-action-group" style="flex:none;">
                  ${isRunning ? `
                    <button type="button" class="dsh-btn xs ghost dsh-row-hover-op" data-action="${startAction}" ${startAttr} ${state.launchingKey ? 'disabled' : ''} data-tip="重新发起新对话">${state.launchingKey === lockK ? '创建中…' : '重开'}</button>
                    <button type="button" class="dsh-btn xs soft" data-action="open-conv" data-id="${esc(link.cid)}" data-tip="跳转到已发起的对话">查看对话</button>
                  ` : `
                    <button type="button" class="dsh-btn xs primary" data-action="${startAction}" ${startAttr} ${state.launchingKey ? 'disabled' : ''}>${state.launchingKey === lockK ? '创建中…' : startLabel}</button>
                  `}
                  ${f.type === 'handoff' ? `<button type="button" class="dsh-btn xs ghost" data-action="handoff-ignore" data-idx="${f.idx}">忽略</button>` : ''}
                </div>
              </div>
              `;
            }).join('') : `
              <div class="dsh-focus-sub">今天没有硬性时间节点或积压急件，可以从下方推进项目或记一条待办开始。</div>
            `}
          </section>

          <article class="dsh-card">
            <div class="dsh-session-top">
              <div class="dsh-session-title-row">
                <span class="dsh-session-title">今日待办</span>
                ${totalOpen > 0 ? `<span class="dsh-pill-count">${totalOpen}</span>` : ''}
              </div>
              <div class="dsh-action-group">
                ${openCarries.length > 0 ? (
                  state.confirmingAction === 'carry-toggle-all'
                    ? `<button type="button" class="dsh-btn xs danger" data-action="carry-toggle-all-confirm">确认完成本地 (${openCarries.length})</button><button type="button" class="dsh-btn xs ghost" data-action="confirm-cancel">取消</button>`
                    : `<button type="button" class="dsh-btn xs ghost" data-action="carry-toggle-all">${openInbox.length > 0 ? '完成本地待办' : '全部完成'}</button>`
                ) : ''}
                <button type="button" class="dsh-btn xs ghost" data-action="sync-carry">刷新同步</button>
              </div>
            </div>
            ${b.tiny_inbox_online === false ? '<div class="dsh-inbox-offline">Tiny Inbox 未启动，当前仅显示本地待办</div>' : ''}
            ${openInbox.map((t) => {
              const link = getLinkStatus(inboxLinkKey(t.uid));
              const isRunning = link.status === 'active';
              const isArchived = link.status === 'archived';
              return `
              <div class="dsh-todo-row${isRunning ? ' is-running' : ''}">
                <button type="button" class="dsh-todo-chk" role="checkbox" aria-checked="false" data-action="inbox-todo-toggle" data-id="${esc(t.uid)}" data-tip="标记完成"><svg viewBox="0 0 12 12"><polyline points="2.2 6.2 4.8 8.8 9.8 3.2"/></svg></button>
                <div class="dsh-carry-text">
                  <div><span class="dsh-tag" style="margin-right:5px;">收件箱</span>${esc(t.title)}${renderStatusPill(link, 'margin-left:6px;')}</div>
                  <div class="dsh-carry-meta">${esc(t.context)}</div>
                </div>
                <div class="dsh-todo-row-ops">
                  ${isRunning ? `
                    <button type="button" class="dsh-btn xs ghost dsh-todo-hover-op" data-action="inbox-todo-start" data-id="${esc(t.uid)}" ${state.launchingKey ? 'disabled' : ''} data-tip="重新发起新对话">${state.launchingKey === `inbox:${t.uid}` ? '创建中…' : '重开'}</button>
                    <button type="button" class="dsh-btn xs soft" data-action="open-conv" data-id="${esc(link.cid)}" data-tip="跳转到已发起的对话">查看对话</button>
                  ` : `
                    <button type="button" class="dsh-btn xs soft" data-action="inbox-todo-start" data-id="${esc(t.uid)}" ${state.launchingKey ? 'disabled' : ''}>${state.launchingKey === `inbox:${t.uid}` ? '创建中…' : (isArchived ? '重新开始' : '开始')}</button>
                  `}
                </div>
              </div>
              `;
            }).join('')}
            ${visibleOpenCarries.map((c) => {
              const link = getLinkStatus(carryLinkKey(c.id), c.linked_conversation_id || '');
              const isRunning = link.status === 'active';
              const isArchived = link.status === 'archived';
              return `
              <div class="dsh-todo-row${isRunning ? ' is-running' : ''}">
                <button type="button" class="dsh-todo-chk" role="checkbox" aria-checked="false" data-action="carry-toggle" data-id="${esc(c.id)}" data-tip="标记完成"><svg viewBox="0 0 12 12"><polyline points="2.2 6.2 4.8 8.8 9.8 3.2"/></svg></button>
                ${state.editingCarryId === c.id ? `
                  <input class="dsh-todo-edit-inp" type="text" value="${esc(state.editCarryDraft)}" data-input="carry-edit-title" data-id="${esc(c.id)}" />
                  <div class="dsh-todo-row-ops">
                    <button type="button" class="dsh-btn xs primary" data-action="carry-edit-save" data-id="${esc(c.id)}">保存</button>
                    <button type="button" class="dsh-btn xs ghost" data-action="carry-edit-cancel">取消</button>
                  </div>
                ` : `
                  <div class="dsh-carry-text">
                    <div>${esc(c.title)}${renderStatusPill(link, 'margin-left:6px;')}</div>
                    ${c.context ? `<div class="dsh-carry-meta">${esc(c.context)}</div>` : ''}
                  </div>
                  <div class="dsh-todo-row-ops">
                    <button type="button" class="dsh-btn xs ghost dsh-todo-hover-op" data-action="carry-edit-open" data-id="${esc(c.id)}" data-tip="编辑待办">改</button>
                    <button type="button" class="dsh-btn xs ghost dsh-todo-hover-op" data-action="carry-delete" data-id="${esc(c.id)}" data-tip="删除待办">删</button>
                    ${isRunning ? `
                      <button type="button" class="dsh-btn xs ghost dsh-todo-hover-op" data-action="carry-start" data-id="${esc(c.id)}" ${state.launchingKey ? 'disabled' : ''} data-tip="重新发起新对话">${state.launchingKey === `carry:${c.id}` ? '创建中…' : '重开'}</button>
                      <button type="button" class="dsh-btn xs soft" data-action="open-conv" data-id="${esc(link.cid)}" data-tip="跳转到已发起的对话">查看对话</button>
                    ` : `
                      <button type="button" class="dsh-btn xs soft" data-action="carry-start" data-id="${esc(c.id)}" ${state.launchingKey ? 'disabled' : ''}>${state.launchingKey === `carry:${c.id}` ? '创建中…' : (isArchived ? '重新开始' : '开始')}</button>
                    `}
                  </div>
                `}
              </div>
              `;
            }).join('')}
            ${hiddenOpenCount > 0 ? `<button type="button" class="dsh-fold-toggle" data-action="toggle-all-open-carries"><span>展开其余 ${hiddenOpenCount} 条本地待办</span><span>▾</span></button>` : (state.showAllOpenCarries && openCarries.length > 8 ? `<button type="button" class="dsh-fold-toggle" data-action="toggle-all-open-carries"><span>收起本地待办</span><span>▴</span></button>` : '')}
            ${totalOpen === 0 ? '<div class="dsh-carry-meta">当前没有未完成待办。</div>' : ''}
            <div class="dsh-todo-add">
              <span class="dsh-todo-add-plus" aria-hidden="true">+</span>
              <input class="dsh-todo-add-input" type="text" placeholder="添加今日待办，回车存入…" data-input="carry-new" />
            </div>
            ${totalDone > 0 ? `
              <button type="button" class="dsh-fold-toggle" data-action="toggle-done-todos">
                <span>已完成 (${totalDone})</span>
                <span>${state.showDoneTodos ? '收起 ▴' : '展开 ▾'}</span>
              </button>
              ${state.showDoneTodos ? `
                ${doneInbox.map((t) => `
                  <div class="dsh-todo-row done">
                    <button type="button" class="dsh-todo-chk on" role="checkbox" aria-checked="true" data-action="inbox-todo-toggle" data-id="${esc(t.uid)}" data-tip="取消完成"><svg viewBox="0 0 12 12"><polyline points="2.2 6.2 4.8 8.8 9.8 3.2"/></svg></button>
                    <div class="dsh-carry-text">
                      <div><span class="dsh-tag neutral" style="margin-right:5px;">收件箱</span>${esc(t.title)}</div>
                      <div class="dsh-carry-meta">${esc(t.context)}</div>
                    </div>
                  </div>
                `).join('')}
                ${visibleDoneCarries.map((c) => `
                  <div class="dsh-todo-row done">
                    <button type="button" class="dsh-todo-chk on" role="checkbox" aria-checked="true" data-action="carry-toggle" data-id="${esc(c.id)}" data-tip="取消完成"><svg viewBox="0 0 12 12"><polyline points="2.2 6.2 4.8 8.8 9.8 3.2"/></svg></button>
                    <div class="dsh-carry-text">
                      <div>${esc(c.title)}</div>
                    </div>
                    <button type="button" class="dsh-btn xs ghost dsh-todo-hover-op" data-action="carry-delete" data-id="${esc(c.id)}" data-tip="删除待办">删</button>
                  </div>
                `).join('')}
                ${hiddenDoneCount > 0 ? `<button type="button" class="dsh-fold-toggle" data-action="toggle-all-done-carries"><span>展开其余 ${hiddenDoneCount} 条已完成</span><span>▾</span></button>` : (state.showAllDoneCarries && doneCarries.length > 6 ? `<button type="button" class="dsh-fold-toggle" data-action="toggle-all-done-carries"><span>收起已完成</span><span>▴</span></button>` : '')}
              ` : ''}
            ` : ''}
          </article>

          ${remainingHandoffs.length ? `
            <article class="dsh-card">
              <div class="dsh-session-top">
                <span class="dsh-session-title">推进中项目与交接</span>
                <span class="dsh-time">${remainingHandoffs.length} 条</span>
              </div>
              ${remainingHandoffs.map(({ h, origIdx }) => {
                const link = getLinkStatus(handoffKey(h));
                const isRunning = link.status === 'active';
                const isArchived = link.status === 'archived';
                return `
                <div class="dsh-proj-row${isRunning ? ' is-running' : ''}">
                  <div class="dsh-carry-text">
                    <div class="dsh-proj-title-row">
                      <span class="dsh-proj-name">${esc(h.name || h.title)}</span>
                      ${renderStatusPill(link)}
                      ${h.active_date ? `<span class="dsh-proj-date">活跃于 ${esc(h.active_date.slice(5))}</span>` : ''}
                    </div>
                    ${h.next_action ? `<div class="dsh-proj-next">${esc(h.next_action)}</div>` : ''}
                  </div>
                  <div class="dsh-action-group" style="flex:none;">
                    ${isRunning ? `
                      <button type="button" class="dsh-btn xs ghost dsh-row-hover-op" data-action="handoff-start" data-idx="${origIdx}" ${state.launchingKey ? 'disabled' : ''} data-tip="重新发起新对话">${state.launchingKey === `handoff:${origIdx}` ? '创建中…' : '重开'}</button>
                      <button type="button" class="dsh-btn xs soft" data-action="open-conv" data-id="${esc(link.cid)}" data-tip="跳转到已发起的对话">查看对话</button>
                    ` : `
                      <button type="button" class="dsh-btn xs soft" data-action="handoff-start" data-idx="${origIdx}" ${state.launchingKey ? 'disabled' : ''}>${state.launchingKey === `handoff:${origIdx}` ? '创建中…' : (isArchived ? '重新继续' : '继续')}</button>
                    `}
                    <button type="button" class="dsh-btn xs ghost" data-action="handoff-ignore" data-idx="${origIdx}">忽略</button>
                  </div>
                </div>
                `;
              }).join('')}
            </article>
          ` : ''}

          ${routines.length > 0 ? `
            <div class="dsh-strip">
              <span>左侧栏有 ${routines.length} 条系统开工与收工对话可归档清理</span>
              <div class="dsh-action-group" style="flex:none;">
                ${state.confirmingAction === 'consolidate-routines'
                  ? `<button type="button" class="dsh-btn xs danger" data-action="consolidate-routines-confirm">确认归档 (${routines.length})</button><button type="button" class="dsh-btn xs ghost" data-action="confirm-cancel">取消</button>`
                  : `<button type="button" class="dsh-btn xs ghost" data-action="consolidate-routines">一键清理</button>`}
              </div>
            </div>
          ` : ''}

          ${recentSessions.length ? `
            <article class="dsh-card muted-card">
              <button type="button" class="dsh-fold-toggle" style="padding:0;" data-action="toggle-yesterday-sessions">
                <span class="dsh-session-title">昨天未收尾的对话（${recentSessions.length}）</span>
                <span>${state.showYesterdaySessions ? '收起 ▴' : '展开 ▾'}</span>
              </button>
              ${state.showYesterdaySessions ? recentSessions.map((s) => `
                <div class="dsh-todo-row">
                  <div class="dsh-carry-text">
                    <div>${esc(s.displayTitle)}</div>
                    <div class="dsh-carry-meta">${esc(s.displayProject)} · ${s.turns} 轮 · 最新：${esc(s.latest)}</div>
                  </div>
                  <div class="dsh-action-group" style="flex:none;">
                    <button type="button" class="dsh-btn xs soft" data-action="open-conv" data-id="${esc(s.id)}">接着聊</button>
                    <button type="button" class="dsh-btn xs ghost" data-action="yesterday-ignore" data-id="${esc(s.id)}">忽略</button>
                  </div>
                </div>
              `).join('') : ''}
            </article>
          ` : ''}

          ${ignoredTotal > 0 ? `
            <article class="dsh-card muted-card">
              <button type="button" class="dsh-fold-toggle" style="padding:0;" data-action="toggle-ignored-panel">
                <span>已忽略的项（${ignoredTotal}）</span>
                <span>${state.showIgnoredPanel ? '收起 ▴' : '展开恢复 ▾'}</span>
              </button>
              ${state.showIgnoredPanel ? `
                ${ignoredHandoffEntries.map((h) => `
                  <div class="dsh-todo-row">
                    <div class="dsh-carry-text">
                      <div><span class="dsh-tag neutral" style="margin-right:5px;">交接</span>${esc(h.name || h.title)}</div>
                    </div>
                    <button type="button" class="dsh-btn xs ghost" data-action="handoff-restore" data-key="${esc(handoffKey(h))}">恢复</button>
                  </div>
                `).join('')}
                ${ignoredYesterdayEntries.map((s) => `
                  <div class="dsh-todo-row">
                    <div class="dsh-carry-text">
                      <div><span class="dsh-tag neutral" style="margin-right:5px;">昨日对话</span>${esc(s.title || s.origin)}</div>
                    </div>
                    <button type="button" class="dsh-btn xs ghost" data-action="yesterday-restore" data-id="${esc(s.id)}">恢复</button>
                  </div>
                `).join('')}
                <div style="display:flex;justify-content:flex-end;padding-top:4px;">
                  <button type="button" class="dsh-btn xs ghost" data-action="ignored-restore-all">全部恢复</button>
                </div>
              ` : ''}
            </article>
          ` : ''}
        </div>
      `;
    }

    function renderInsightsColumn() {
      const ins = state.insights;
      const st = ins?.stats || {};
      const tips = ins?.session_tips || [];
      const ideas = ins?.system_ideas || [];
      const periods = [
        { k: '3d', lbl: '3天' },
        { k: '7d', lbl: '一周' },
        { k: '30d', lbl: '一个月' },
        { k: 'all', lbl: '更长' },
      ];
      return `
        ${renderLeftNavBar()}
        <div class="dsh-toolbar">
          <div class="dsh-tabs">
            ${periods.map((p) => `<button type="button" class="dsh-tab${state.insightPeriod === p.k ? ' active' : ''}" data-insight-period="${p.k}">${p.lbl}</button>`).join('')}
          </div>
          <button type="button" class="dsh-btn xs soft" data-action="insights-refresh" ${state.insightsLoading ? 'disabled' : ''}>${state.insightsLoading ? '分析中…' : '重新分析'}</button>
        </div>
        ${state.insightsLoading ? `
          <div class="dsh-inline-progress">
            <div class="dsh-prog-top">
              <span class="dsh-prog-label-wrap"><span class="dsh-spin-dot"></span><span class="dsh-prog-label">正在扫描历史会话并提炼周期洞察…</span></span>
              <span class="dsh-prog-meta">约 20–30 秒</span>
            </div>
            <div class="h-bar h-bar--busy"><i></i></div>
          </div>
        ` : ''}
        <div class="dsh-scroll" data-scroll-key="insights">
          ${state.insightsLoading && !ins ? '<div class="dsh-empty">正在扫描本机历史会话并提炼洞察…</div>' : (!ins ? '<div class="dsh-empty">点击上方周期标签即可生成会话洞察与系统迭代建议。</div>' : `
            ${!ins.used_llm ? '<small class="dsh-time">本地统计模式 · 登录 agy CLI 可解锁 AI 深度建议</small>' : ''}
            <div class="dsh-kpi-grid">
              <div class="dsh-kpi"><span class="dsh-kpi-val acc">${st.work_sessions ?? 0}</span><span class="dsh-kpi-lbl">业务会话</span></div>
              <div class="dsh-kpi"><span class="dsh-kpi-val">${st.avg_turns ?? 0}</span><span class="dsh-kpi-lbl">平均轮次</span></div>
              <div class="dsh-kpi"><span class="dsh-kpi-val">${st.drifted_count ?? 0}</span><span class="dsh-kpi-lbl">话题延展</span></div>
              <div class="dsh-kpi"><span class="dsh-kpi-val">${esc(st.peak_hour || '—')}</span><span class="dsh-kpi-lbl">活跃高峰</span></div>
            </div>

            ${(st.top_projects || []).length ? `
              <div class="dsh-action-group">
                ${st.top_projects.map((p) => `<span class="dsh-tag neutral">${esc(p.name)} · ${p.count}</span>`).join('')}
              </div>
            ` : ''}

            <div class="dsh-sec-title">
              <span>给你的 Session 协作建议</span>
              <span class="dsh-time">${esc(ins.generated_at || '')}</span>
            </div>
            ${tips.map((t) => `
              <article class="dsh-card">
                <div class="dsh-idea-title">${esc(t.title)}</div>
                <div class="dsh-idea-body">${esc(t.detail)}</div>
              </article>
            `).join('')}

            <div class="dsh-sec-title">
              <span>给 Harness 系统的迭代方向</span>
              <span class="dsh-time">${(typeof ins.feishu_configured === 'boolean' ? ins.feishu_configured : ins.board_source === 'feishu') ? '点一下写入飞书看板' : '点一下转入本地系统看板'}</span>
            </div>
            ${ideas.length === 0 ? '<div class="dsh-carry-meta">该周期内未发现明显系统摩擦或返工信号。</div>' : ideas.map((it, idx) => {
              const isFeishuBoard = typeof ins.feishu_configured === 'boolean'
                ? ins.feishu_configured
                : ins.board_source === 'feishu';
              const pushedCode = it.pushed_code || state.pushedIdeas[it.title];
              const isFallback = it.pushed_storage === 'fallback_db';
              const isLocal = it.pushed_storage === 'local' || (!isFeishuBoard && isFallback);
              const pushedLabel = isLocal ? '已入本地看板' : (isFallback ? '本地备用库' : '已入飞书看板');
              const pushBtnLabel = isFeishuBoard ? '写入飞书看板' : '转入本地系统看板';
              const isPushing = state.pushingIdeaIdx === idx;
              return `
                <article class="dsh-card">
                  <div class="dsh-idea-title">${esc(it.title)}</div>
                  <div class="dsh-idea-body">${esc(it.detail)}</div>
                  ${it.evidence ? `<div class="dsh-idea-ev">依据：${esc(it.evidence)}</div>` : ''}
                  <div class="dsh-card-actions">
                    <span class="dsh-tag neutral">${esc(it.category || '系统迭代')}</span>
                    ${pushedCode
                      ? `<span class="dsh-tag">${pushedLabel} ${esc(pushedCode)}</span>`
                      : `<button type="button" class="dsh-btn xs primary" data-action="push-idea" data-idx="${idx}" ${isPushing ? 'disabled' : ''}>${isPushing ? '写入中…' : pushBtnLabel}</button>`}
                  </div>
                </article>
              `;
            }).join('')}
          `)}
        </div>
      `;
    }

    function renderHandoffComposerColumn() {
      const picked = state.sessions.filter((s) => state.selectedIds.includes(s.id));
      return `
        <div class="dsh-detail-head">
          <button type="button" class="dsh-btn xs ghost" data-action="handoff-close">← 返回列表</button>
          <span class="dsh-session-title">汇总 Handoff（已选 ${picked.length} 个会话）</span>
          <button type="button" class="dsh-btn xs primary" data-action="handoff-submit" ${state.handoffSubmitting ? 'disabled' : ''}>${state.handoffSubmitting ? '生成中…' : '创建汇总新会话'}</button>
        </div>
        <div class="dsh-detail-body">
          <article class="dsh-card">
            <div class="dsh-session-top">
              <span class="dsh-session-title">注意力引导（置顶给新会话）</span>
              <span class="dsh-time">防止上下文稀释</span>
            </div>
            <textarea class="dsh-handoff-ta" data-input="handoff-focus" placeholder="写一段引导话给新会话，比如：\n「重点提取下面 3 个对话里关于 XX 的结论和未解决 Bug，忽略样式讨论，直接帮我列一份下一步执行清单。」（⌘+Enter 直接创建）">${esc(state.handoffFocus)}</textarea>
            <input class="dsh-search" type="text" value="${esc(state.handoffTitle)}" data-input="handoff-title" placeholder="新会话标题（可选，留空自动按引导生成）" />
          </article>

          <article class="dsh-card">
            <div class="dsh-session-top">
              <span class="dsh-session-title">即将汇总的会话</span>
              <span class="dsh-time">${picked.length} 个</span>
            </div>
            ${picked.map((s) => `
              <div class="dsh-todo-row">
                <div class="dsh-carry-text">
                  <div>${esc(s.title)}</div>
                  <div class="dsh-carry-meta">走向：${esc(s.current_direction || s.origin_topic || s.summary || '—')}</div>
                </div>
                <button type="button" class="dsh-btn xs ghost" data-action="session-toggle-select" data-id="${esc(s.id)}">移除</button>
              </div>
            `).join('')}
          </article>
        </div>
      `;
    }

    function renderSessionCardsHtml() {
      if (state.sessionFilter === 'archived' && state.archivedLoading) {
        return '<div class="dsh-empty">正在加载已归档会话…</div>';
      }
      const sessions = filteredSessions();
      if (sessions.length === 0) {
        if (state.sessionQuery.trim()) {
          return `<div class="dsh-empty">没有找到包含「${esc(state.sessionQuery.trim())}」的任务。<br/>试试换个关键词，或切到「全部」查看。</div>`;
        }
        if (state.sessionFilter === 'running') {
          return '<div class="dsh-empty">当前没有正在运行的对话任务。</div>';
        }
        if (state.sessionFilter === 'archived') {
          return '<div class="dsh-empty">暂无已归档的历史对话。</div>';
        }
        if (state.sessionFilter === 'today') {
          return '<div class="dsh-empty">今日暂无未置顶的活跃任务。<br/>可切到「全部」或从右侧思维行囊一键生成新任务。</div>';
        }
        return '<div class="dsh-empty">当前筛选下没有可显示的任务。</div>';
      }
      const isArchivedView = state.sessionFilter === 'archived';
      return sessions.map((s) => {
        const origin = s.origin_topic || s.summary || '暂无初始记录';
        const nowDir = s.current_direction || s.summary || origin;
        const checked = state.selectedIds.includes(s.id);
        const menuOpen = state.openCardMenuId === s.id;
        const hasSubmeta = Boolean(s.is_routine || s.project_label);
        return `
          <article class="dsh-card clickable${checked ? ' selected' : ''}${menuOpen ? ' menu-open' : ''}" data-session-card="${esc(s.id)}" data-action="${state.selectMode ? 'session-toggle-select' : 'open-detail'}" data-id="${esc(s.id)}">
            <div class="dsh-session-top">
              <div class="dsh-session-title-row">
                ${state.selectMode ? `<span class="dsh-circle-chk${checked ? ' on' : ''}" aria-hidden="true"><svg viewBox="0 0 12 12"><polyline points="2.2 6.2 4.8 8.8 9.8 3.2"/></svg></span>` : ''}
                <span class="dsh-dot${s.run_state === 'RUN_STATE_RUNNING' ? ' running' : ''}"></span>
                <span class="dsh-session-title" data-tip="${esc(s.title)}">${esc(s.title)}</span>
              </div>
              <div class="dsh-action-group" style="flex:none;">
                ${state.selectMode ? '' : `<button type="button" class="dsh-btn xs soft dsh-card-jump" data-action="open-conv" data-id="${esc(s.id)}" data-tip="直接跳转到该对话">直达</button>`}
                <span class="dsh-time">${esc(relTime(s.update_time || s.create_time))}</span>
                ${state.selectMode ? '' : `
                  <div class="dsh-menu-wrap">
                    <button type="button" class="dsh-btn xs ghost" data-action="card-menu-toggle" data-id="${esc(s.id)}" data-tip="更多任务操作">⋯</button>
                    ${menuOpen ? `
                      <div class="dsh-card-menu${state.openCardMenuUp ? ' up' : ''}">
                        <button type="button" class="dsh-menu-opt" data-action="open-conv" data-id="${esc(s.id)}"><span>跳转对话</span></button>
                        ${isArchivedView ? `
                          <button type="button" class="dsh-menu-opt" data-action="session-unarchive" data-id="${esc(s.id)}"><span>恢复任务</span></button>
                        ` : `
                          <button type="button" class="dsh-menu-opt" data-action="card-start-select" data-id="${esc(s.id)}"><span>多选此任务</span></button>
                          <button type="button" class="dsh-menu-opt" data-action="card-summarize" data-id="${esc(s.id)}" ${state.summarizingId ? 'disabled' : ''}><span>${state.summarizingId === s.id ? '总结中…' : '总结此任务'}</span></button>
                          <button type="button" class="dsh-menu-opt" data-action="card-to-note" data-id="${esc(s.id)}"><span>存进思维行囊</span></button>
                          <div class="dsh-card-menu-sep"></div>
                          <button type="button" class="dsh-menu-opt" data-action="session-auto-rename" data-id="${esc(s.id)}" ${state.autoRenamingId ? 'disabled' : ''}><span>${state.autoRenamingId === s.id ? '自动命名中…' : 'AI 中文命名'}</span></button>
                          <button type="button" class="dsh-menu-opt" data-action="session-pin" data-id="${esc(s.id)}"><span>${s.pinned ? '取消置顶' : '置顶任务'}</span></button>
                          <button type="button" class="dsh-menu-opt" data-action="session-archive" data-id="${esc(s.id)}"><span>归档任务</span></button>
                        `}
                      </div>
                    ` : ''}
                  </div>
                `}
              </div>
            </div>
            ${hasSubmeta ? `
              <div class="dsh-session-submeta">
                ${s.is_routine ? '<span class="dsh-tag neutral">开工与收工</span>' : ''}
                ${s.project_label ? `<span class="dsh-tag">${esc(s.project_label)}</span>` : ''}
              </div>
            ` : ''}
            <div class="dsh-two-lines">
              <div class="dsh-line-row"><span class="dsh-line-k">起点</span><span class="dsh-line-v">${esc(origin)}</span></div>
              <div class="dsh-line-row"><span class="dsh-line-k now">走向</span><span class="dsh-line-v">${esc(nowDir)}</span></div>
            </div>
          </article>
        `;
      }).join('');
    }

    function renderLeftListColumn() {
      const selCount = state.selectedIds.length;
      const todayRenameAll = state.sessions.filter(
        (s) => isTodayIso(s.update_time || s.create_time) && !s.archived && (!state.hidePinned || !s.pinned)
      );
      const todayRenamePending = todayRenameAll.filter((s) => !s.rename_skipped);
      const todayRenameSkippedCount = todayRenameAll.length - todayRenamePending.length;
      return `
        ${renderLeftNavBar()}

        <div class="dsh-toolbar">
          <div class="dsh-tabs">
            <button type="button" class="dsh-tab${state.sessionFilter === 'today' ? ' active' : ''}" data-session-filter="today">今日</button>
            <button type="button" class="dsh-tab${state.sessionFilter === 'all' ? ' active' : ''}" data-session-filter="all">全部</button>
            <button type="button" class="dsh-tab${state.sessionFilter === 'running' ? ' active' : ''}" data-session-filter="running">运行中</button>
            <button type="button" class="dsh-tab${state.sessionFilter === 'archived' ? ' active' : ''}" data-session-filter="archived">已归档</button>
          </div>
          <input class="dsh-search" type="search" placeholder="搜标题、文档、记忆或便签…" value="${esc(state.sessionQuery)}" data-input="session-search" />
          ${state.sessionFilter !== 'archived' ? `
            <button type="button" class="dsh-btn xs soft${state.batchRenaming ? ' is-busy' : ''}" data-action="batch-auto-rename-ask" ${state.batchRenaming || state.autoRenamingId ? 'disabled' : ''} data-tip="按当前话题走向一键重命名今日未置顶会话（自动跳过未变动会话）">${state.batchRenaming ? `重命名中 ${clamp(Math.round(state.renameProg.percent || 8), 6, 100)}%` : '重命名今日'}</button>
          ` : ''}
        </div>

        ${state.confirmingAction === 'batch-auto-rename' ? `
          <div class="dsh-note-banner">
            ${todayRenamePending.length === 0 ? `
              <span>今日 ${todayRenameSkippedCount} 个会话自上次重命名后均无新对话，无需重复处理。</span>
              <div class="dsh-action-group" style="flex:none;">
                <button type="button" class="dsh-btn xs soft" data-action="batch-auto-rename-force">全部重审</button>
                <button type="button" class="dsh-btn xs ghost" data-action="confirm-cancel">关闭</button>
              </div>
            ` : `
              <span>${todayRenameSkippedCount > 0 ? `跳过 ${todayRenameSkippedCount} 个未变动会话，仅重命名其余 ${todayRenamePending.length} 个？` : `按当前走向重命名今日 ${todayRenamePending.length} 个会话？（已准确的原名会保留）`}</span>
              <div class="dsh-action-group" style="flex:none;">
                <button type="button" class="dsh-btn xs primary" data-action="batch-auto-rename-confirm">${todayRenameSkippedCount > 0 ? `重命名 ${todayRenamePending.length} 个` : '确认重命名'}</button>
                ${todayRenameSkippedCount > 0 ? `<button type="button" class="dsh-btn xs soft" data-action="batch-auto-rename-force">全部重审</button>` : ''}
                <button type="button" class="dsh-btn xs ghost" data-action="confirm-cancel">取消</button>
              </div>
            `}
          </div>
        ` : ''}

        ${state.batchRenaming || state.autoRenamingId ? (() => {
          const rp = state.renameProg;
          const pct = clamp(Math.round(rp.percent || 12), 6, 100);
          const lbl = rp.label || (state.batchRenaming ? '正在批量分析今日会话标题…' : '正在用模型提炼中文标题…');
          const meta = rp.total > 1 ? `${rp.done}/${rp.total} · ${pct}%` : `${pct}%`;
          return `
            <div class="dsh-inline-progress" data-rename-prog>
              <div class="dsh-prog-top">
                <span class="dsh-prog-label-wrap">
                  <span class="dsh-spin-dot"></span>
                  <span class="dsh-prog-label" data-prog-label>${esc(lbl)}</span>
                </span>
                <span class="dsh-prog-meta" data-prog-meta>${esc(meta)}</span>
              </div>
              <div class="h-bar">
                <i data-prog-fill style="--v:${pct}%"></i>
              </div>
            </div>
          `;
        })() : ''}

        ${!state.batchRenaming && state.lastBatchRenamed.length > 0 ? `
          <div class="dsh-note-banner">
            <span>已更新 ${state.lastBatchRenamed.length} 个会话标题</span>
            <div class="dsh-action-group" style="flex:none;">
              <button type="button" class="dsh-btn xs soft" data-action="batch-rename-undo" ${state.batchUndoing ? 'disabled' : ''}>${state.batchUndoing ? '恢复中…' : '撤销本次改名'}</button>
              <button type="button" class="dsh-btn xs ghost" data-action="batch-rename-dismiss">✕</button>
            </div>
          </div>
        ` : ''}

        ${state.selectMode ? `
          <div class="dsh-select-bar" data-select-bar>
            <span class="dsh-time" data-select-count style="color:var(--fg);font-weight:600;">${selCount > 0 ? `已选 ${selCount} 个任务` : '点选要汇总的任务'}</span>
            <div class="dsh-action-group">
              <button type="button" class="dsh-btn xs ghost" data-action="session-clear-select">取消</button>
              <button type="button" class="dsh-btn xs primary" data-action="handoff-open" data-handoff-btn ${selCount === 0 ? 'disabled' : ''}>汇总 Handoff</button>
            </div>
          </div>
        ` : ''}

        <div class="dsh-scroll" data-scroll-key="left">
          ${renderSessionCardsHtml()}
          ${renderLocalSearchSectionHtml()}
        </div>
      `;
    }

    function renderTagDropItemsHtml(curTag, pickAction) {
      const tags = knownTags();
      return `
        ${tags.length === 0 ? '<span class="dsh-carry-meta" style="padding:2px 4px;">输入新标签并存入</span>' : tags.map((tg) => `
          <button type="button" class="dsh-tag-pick-btn" style="${getTagStyle(tg)}" data-action="${pickAction}" data-tag="${esc(tg)}">${esc(tg)}</button>
        `).join('')}
        ${curTag ? `<button type="button" class="dsh-tag-pick-btn" style="background:var(--bg2);color:var(--fg2);" data-action="${pickAction}" data-tag="">清空</button>` : ''}
      `;
    }

    function renderPinWidget() {
      if (standalone || !state.pinWidget.pinned) return '';
      const pos = resolvePinPos();
      const activeNotes = state.notes.filter((n) => n.status === 'active');
      const overflowCount = Math.max(0, activeNotes.length - 8);
      if (state.pinWidget.collapsed) {
        return `
          <aside class="dsh-pin-widget collapsed" data-pin-widget data-pin-drag style="left:${pos.x}px;top:${pos.y}px;">
            <button type="button" class="dsh-pin-orb-btn" data-action="pin-collapse" data-tip="点击展开思维行囊（按住可拖动）" aria-label="展开思维行囊">
              ${BACKPACK_SVG}
              ${activeNotes.length > 0 ? `<span class="dsh-pack-count">${activeNotes.length}</span>` : ''}
            </button>
          </aside>
        `;
      }
      return `
        <aside class="dsh-pin-widget" data-pin-widget style="left:${pos.x}px;top:${pos.y}px;">
          <div class="dsh-pin-head" data-pin-drag>
            <div class="dsh-pin-title">
              <button type="button" class="dsh-pin-pack-btn" data-action="pin-collapse" data-tip="点击收起为圆形小背包" aria-label="收起思维行囊">
                ${BACKPACK_SVG}
              </button>
              <span>思维行囊</span>
              <span class="dsh-pill-count">${activeNotes.length}</span>
            </div>
            <div class="dsh-action-group">
              <button type="button" class="dsh-btn xs ghost" data-action="pin-open-main" data-tip="打开任务管理">任务</button>
              <button type="button" class="dsh-btn xs ghost" data-action="toggle-pin-widget" data-tip="取消钉在最前">✕</button>
            </div>
          </div>
          <div class="dsh-pin-body">
            <div class="dsh-pin-input">
              <textarea placeholder="随手记一条灵感…（⌘+Enter 存）" data-input="pin-note-content">${esc(state.pinDraftContent)}</textarea>
              <div class="dsh-composer-foot">
                <div class="dsh-tag-picker">
                  <input class="dsh-tag-input" type="text" value="${esc(state.pinDraftTag)}" placeholder="标签" data-input="pin-note-tag" />
                  <div class="dsh-tag-drop" data-tag-drop="pin" ${state.pinTagDropOpen ? '' : 'hidden'}>
                    ${renderTagDropItemsHtml(state.pinDraftTag, 'pin-tag-pick')}
                  </div>
                </div>
                <button type="button" class="dsh-btn xs primary" data-action="pin-note-save">存入</button>
              </div>
            </div>
            <div class="dsh-pin-list">
              ${activeNotes.length === 0 ? '<div class="dsh-carry-meta" style="text-align:center;padding:10px 0;">暂无活跃便签</div>' : activeNotes.slice(0, 8).map((n) => `
                <div class="dsh-pin-card">
                  ${n.tag ? `<div><span class="dsh-tag" style="${getTagStyle(n.tag)}">${esc(n.tag)}</span></div>` : ''}
                  <div class="dsh-pin-card-text">${esc(n.content)}</div>
                  <div class="dsh-card-actions">
                    <button type="button" class="dsh-btn xs soft" data-action="note-start" data-id="${esc(n.id)}" ${state.launchingKey ? 'disabled' : ''}>${state.launchingKey === `note:${n.id}` ? '创建中…' : '一键新会话'}</button>
                    <div class="dsh-action-group">
                      <button type="button" class="dsh-btn xs ghost" data-action="note-copy" data-id="${esc(n.id)}">复制</button>
                      <button type="button" class="dsh-btn xs ghost" data-action="note-archive" data-id="${esc(n.id)}">归档</button>
                    </div>
                  </div>
                </div>
              `).join('')}
              ${overflowCount > 0 ? `<button type="button" class="dsh-pin-more" data-action="pin-open-main">还有 ${overflowCount} 条，打开主窗口查看</button>` : ''}
            </div>
          </div>
        </aside>
      `;
    }

    function renderNoteCardsHtml() {
      const notes = filteredNotes();
      if (notes.length === 0) {
        return `<div class="dsh-empty">行囊里还是空的。<br/>随手记一条，随时一键生成新会话。</div>`;
      }
      return notes.map((n) => {
        const noteMenuOpen = state.openCardMenuId === `note:${n.id}`;
        const confirmingDel = state.confirmingDeleteNoteId === n.id;
        return `
          <article class="dsh-card${noteMenuOpen ? ' menu-open' : ''}">
            <div class="dsh-note-meta">
              <div class="dsh-action-group">
                ${n.pinned ? '<span class="dsh-tag">置顶</span>' : ''}
                ${n.tag ? `<span class="dsh-tag" style="${getTagStyle(n.tag)}">${esc(n.tag)}</span>` : ''}
              </div>
              <span class="dsh-time">${esc(relTime(n.updated_at || n.created_at))}</span>
            </div>
            ${state.editingNoteId === n.id ? `
              <div class="dsh-note-edit">
                <textarea data-input="edit-note-content">${esc(state.editNoteDraft)}</textarea>
                <div class="dsh-composer-foot">
                  <div class="dsh-tag-picker">
                    <input class="dsh-tag-input" type="text" value="${esc(state.editNoteTag)}" placeholder="标签" data-input="edit-note-tag" />
                    <div class="dsh-tag-drop" data-tag-drop="edit" ${state.editTagDropOpen ? '' : 'hidden'}>
                      ${renderTagDropItemsHtml(state.editNoteTag, 'edit-tag-pick')}
                    </div>
                  </div>
                  <div class="dsh-action-group">
                    <button type="button" class="dsh-btn xs ghost" data-action="note-edit-cancel">取消</button>
                    <button type="button" class="dsh-btn xs primary" data-action="note-edit-save" data-id="${esc(n.id)}">保存</button>
                  </div>
                </div>
              </div>
            ` : `
              <div class="dsh-note-body">${esc(n.content)}</div>
              <div class="dsh-card-actions">
                <div class="dsh-action-group">
                  <button type="button" class="dsh-btn xs primary" data-action="note-start" data-id="${esc(n.id)}" ${state.launchingKey ? 'disabled' : ''}>${state.launchingKey === `note:${n.id}` ? '创建中…' : '一键新会话'}</button>
                  ${n.linked_conversation_id ? `<button type="button" class="dsh-btn xs soft" data-action="open-conv" data-id="${esc(n.linked_conversation_id)}">去会话</button>` : ''}
                </div>
                <div class="dsh-action-group">
                  <button type="button" class="dsh-btn xs ghost" data-action="note-edit-open" data-id="${esc(n.id)}">编辑</button>
                  <div class="dsh-menu-wrap">
                    <button type="button" class="dsh-btn xs ghost" data-action="note-menu-toggle" data-id="${esc(n.id)}" data-tip="更多便签操作">⋯</button>
                    ${noteMenuOpen ? `
                      <div class="dsh-card-menu compact${state.openCardMenuUp ? ' up' : ''}">
                        <button type="button" class="dsh-menu-opt" data-action="note-copy" data-id="${esc(n.id)}"><span>复制</span></button>
                        <button type="button" class="dsh-menu-opt" data-action="note-pin" data-id="${esc(n.id)}"><span>${n.pinned ? '取消置顶' : '置顶'}</span></button>
                        <button type="button" class="dsh-menu-opt" data-action="note-archive" data-id="${esc(n.id)}"><span>${n.status === 'archived' ? '恢复' : '归档'}</span></button>
                        <div class="dsh-card-menu-sep"></div>
                        ${confirmingDel ? `
                          <div class="dsh-menu-confirm">
                            <button type="button" class="dsh-btn xs danger" data-action="note-delete-confirm" data-id="${esc(n.id)}">确认删除</button>
                            <button type="button" class="dsh-btn xs ghost" data-action="note-delete-cancel">取消</button>
                          </div>
                        ` : `
                          <button type="button" class="dsh-menu-opt danger" data-action="note-delete-ask" data-id="${esc(n.id)}"><span>删除</span></button>
                        `}
                      </div>
                    ` : ''}
                  </div>
                </div>
              </div>
            `}
          </article>
        `;
      }).join('');
    }

    let finishResize = null;
    let renderPending = false;

    function startResize(e) {
      if (!state.open || finishResize || e.button !== 0) return;
      const handle = e.composedPath().find(el => el?.dataset?.resize);
      if (!handle || !root.contains(handle)) return;
      const shell = handle.closest('[data-shell]');
      const dir = handle.dataset.resize;
      const rect = shell.getBoundingClientRect();
      const maxW = Math.max(1, window.innerWidth - rect.left - 12);
      const maxH = Math.max(1, window.innerHeight - rect.top - 12);
      const pointer = e.type === 'pointerdown';
      const controller = new AbortController();
      const options = { capture: true, signal: controller.signal };
      e.preventDefault();
      e.stopPropagation();
      shell.classList.add('resizing');

      function move(ev) {
        if (pointer && ev.pointerId !== e.pointerId) return;
        const { w, h } = shellSize(
          rect.width + (dir.includes('e') ? ev.clientX - e.clientX : 0),
          rect.height + (dir.includes('s') ? ev.clientY - e.clientY : 0),
          maxW, maxH,
        );
        state.geom.w = Math.round(w);
        if (dir.includes('s')) {
          state.geom.h = Math.round(h);
          state.geom.manualH = true;
          shell.removeAttribute('data-auto-height');
          shell.style.height = `${state.geom.h}px`;
          shell.style.minHeight = '';
        }
        state.geom.x = Math.round(rect.left);
        state.geom.y = Math.round(rect.top);
        if (state.geom.rightCollapsed) state.geom.collapsedW = state.geom.w;
        else state.geom.expandedW = state.geom.w;
        shell.style.width = `${state.geom.w}px`;
      }

      finishResize = (ev) => {
        if (pointer && ev?.pointerId != null && ev.pointerId !== e.pointerId) return;
        controller.abort();
        finishResize = null;
        shell.classList.remove('resizing');
        if (pointer && handle.hasPointerCapture?.(e.pointerId)) handle.releasePointerCapture(e.pointerId);
        saveJson(GEOM_KEY, state.geom);
        if (renderPending) render();
      };
      window.addEventListener('blur', finishResize, { signal: controller.signal });
      window.addEventListener(pointer ? 'pointermove' : 'mousemove', move, options);
      window.addEventListener(pointer ? 'pointerup' : 'mouseup', finishResize, options);
      if (pointer) {
        window.addEventListener('pointercancel', finishResize, options);
        handle.addEventListener('lostpointercapture', finishResize, options);
        // 部分宿主没有活动指针可捕获，此时仍可由 window 跟踪。
        try { handle.setPointerCapture?.(e.pointerId); } catch {}
      }
    }

    if (!standalone) {
      window.addEventListener('pointerdown', startResize, true);
      window.addEventListener('mousedown', startResize, true);
    }

    function render() {
      // 异步刷新会替换整棵 DOM，拖动结束后再更新，避免丢失指针。
      if (finishResize) {
        renderPending = true;
        return;
      }
      renderPending = false;
      // 重绘前记住左右栏滚动条位置，彻底消除长按/点按钮后跳回顶部
      const savedScrolls = {};
      root.querySelectorAll('[data-scroll-key]').forEach((el) => {
        savedScrolls[el.dataset.scrollKey] = el.scrollTop;
      });
      const resolvedPalette = applySkin();
      const activeNotesCount = (window.__mindPack?.getCounts?.()?.active_notes) ?? state.counts.active_notes ?? state.notes.filter((n) => n.status === 'active').length;
      const g = resolveShellGeom();
      const shellSizeStyle = g.autoHeight
        ? `left:${g.x}px;top:${g.y}px;width:${g.w}px;height:auto;max-height:${g.maxH}px;min-height:${g.minAutoH}px;`
        : `left:${g.x}px;top:${g.y}px;width:${g.w}px;height:${g.h}px;max-height:${g.maxH}px;`;

      window.HarnessUI.renderInto(root, `
        <div class="h-root h-glass h-glass--shell h-panel dsh-shell" data-palette="${resolvedPalette}" data-shell ${g.autoHeight ? 'data-auto-height="1"' : ''} ${state.open ? '' : 'hidden'} style="${shellSizeStyle}" role="dialog" aria-label="任务管理">
          <header class="h-panel__bar dsh-header" data-drag data-tip="按住拖动位置，双击恢复侧栏吸附">
            <div class="h-panel__id dsh-brand">
              <span class="h-mark"><i class="h-i" data-i="board" data-s="16"></i></span>
              <div>
                <div class="h-panel__title">任务管理</div>
                <div class="h-panel__sub">今日启动 · 对话脉络</div>
              </div>
            </div>
            <div class="h-panel__acts dsh-header-actions">
              <div class="dsh-menu-wrap">
                <button type="button" class="h-ibtn ${state.skinMenuOpen ? 'is-on' : ''}" aria-expanded="${state.skinMenuOpen}" data-action="toggle-skin" data-tip="外观主题" aria-label="外观主题"><i class="h-i" data-i="palette" data-s="17"></i></button>
                ${state.skinMenuOpen ? `
                  <div class="h-menu h-glass h-glass--pop dsh-pop-menu" style="min-width:252px;">
                    <div class="dsh-menu-skin" style="display:flex;flex-direction:column;align-items:stretch;gap:0;padding:4px 6px;">
                      ${window.HarnessThemeBus && typeof window.HarnessThemeBus.renderModuleSkinPicker === 'function'
                        ? window.HarnessThemeBus.renderModuleSkinPicker(MODULE_ID, state.skinDrop)
                        : `<div class="h-seg h-seg--sm" role="group" aria-label="外观">
                            ${SKINS.map(({ id, label }) => `
                              <button type="button" class="${state.skinPref.preset === id ? 'is-on' : ''}" data-skin-preset="${id}" aria-pressed="${state.skinPref.preset === id}">${label}</button>
                            `).join('')}
                          </div>`}
                    </div>
                  </div>
                ` : ''}
              </div>
              <div class="dsh-menu-wrap">
                <button type="button" class="h-ibtn ${state.settingsOpen ? 'is-on' : ''}" aria-expanded="${state.settingsOpen}" data-action="toggle-settings" data-tip="设置与操作" aria-label="设置与操作"><i class="h-i" data-i="gear" data-s="18"></i></button>
                ${state.settingsOpen ? `
                  <div class="h-menu h-glass h-glass--pop dsh-pop-menu" style="min-width:168px;">
                    <button type="button" class="h-menu__item" data-action="refresh"><span>${state.loading ? '正在刷新…' : '刷新任务数据'}</span></button>
                  </div>
                ` : ''}
              </div>
              ${window.__praiseMe?.renderButtonHtml?.('daily-session-hub', { className: 'h-ibtn' }) || `
                <button type="button" class="h-ibtn" data-action="open-praise-me" data-tip="超级小熊" aria-label="超级小熊">
                  <i class="h-i" data-i="bear" data-s="18"></i>
                </button>
              `}
              ${window.__mindPack?.renderButtonHtml?.({ className: 'h-ibtn' }) || `
                <button type="button" class="h-ibtn" data-action="open-mind-pack" data-tip="思维行囊" aria-label="思维行囊">
                  <i class="h-i" data-i="pack" data-s="18"></i>
                  <span class="h-n" data-mp-badge${activeNotesCount > 0 ? '' : ' hidden'}>${esc(activeNotesCount)}</span>
                </button>
              `}
              ${!standalone ? '<button type="button" class="h-ibtn h-ibtn--ghost" data-action="close-panel" data-tip="关闭" aria-label="关闭"><i class="h-i" data-i="x" data-s="18"></i></button>' : ''}
            </div>
          </header>

          <div class="dsh-main">
            <section class="dsh-col dsh-col-left">
              ${state.handoffModalOpen
                ? renderHandoffComposerColumn()
                : (state.selectedSessionId
                  ? renderDetailColumn()
                  : (state.leftView === 'brief'
                    ? renderBriefColumn()
                    : (state.leftView === 'insights' ? renderInsightsColumn() : renderLeftListColumn())))}
            </section>
          </div>

          <div class="dsh-rz dsh-rz-e" data-resize="e"></div>
          <div class="dsh-rz dsh-rz-s" data-resize="s"></div>
          <span class="h-panel__grip dsh-rz dsh-rz-se" data-resize="se" aria-hidden="true"></span>
        </div>
      `);

      applySkin();
      if (window.HarnessUI?.mountHelpers) {
        window.HarnessUI.mountHelpers(root);
      } else {
        if (window.HIcons?.mount) window.HIcons.mount(root);
        if (window.HKnot?.mount) window.HKnot.mount(root);
        if (window.HLively?.mount) window.HLively.mount(root);
      }

      bindEvents();
      // 恢复滚动位置，锚定当前卡片
      root.querySelectorAll('[data-scroll-key]').forEach((el) => {
        const prev = savedScrolls[el.dataset.scrollKey];
        if (typeof prev === 'number' && prev > 0) el.scrollTop = prev;
      });
    }

    function bindDragAndResize() {
      if (standalone) return;
      const shell = root.querySelector('[data-shell]');
      const dragBar = root.querySelector('[data-drag]');
      if (shell && dragBar) {
        dragBar.ondblclick = (e) => {
          if (e.target.closest('button')) return;
          state.geom.x = null;
          state.geom.y = null;
          state.geom.manualH = false;
          saveJson(GEOM_KEY, state.geom);
          render();
          showToast('已复位吸附到左侧栏并恢复自适应高度');
        };
        dragBar.onpointerdown = (e) => {
          if (e.button !== 0 || e.target.closest('button')) return;
          const rect = shell.getBoundingClientRect();
          const startX = e.clientX;
          const startY = e.clientY;
          const origL = rect.left;
          const origT = rect.top;
          shell.classList.add('dragging');
          const onMove = (ev) => {
            const nx = clamp(origL + (ev.clientX - startX), 8, Math.max(8, window.innerWidth - rect.width - 8));
            const ny = clamp(origT + (ev.clientY - startY), 8, Math.max(8, window.innerHeight - 60));
            shell.style.left = `${nx}px`;
            shell.style.top = `${ny}px`;
            state.geom.x = Math.round(nx);
            state.geom.y = Math.round(ny);
          };
          const onUp = () => {
            shell.classList.remove('dragging');
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            saveJson(GEOM_KEY, state.geom);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        };
      }

      const splitter = root.querySelector('[data-splitter]');
      const rightCol = root.querySelector('[data-right-col]');
      if (splitter && rightCol && shell) {
        splitter.onpointerdown = (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          const startX = e.clientX;
          const startW = rightCol.getBoundingClientRect().width;
          const maxW = Math.max(340, Math.min(560, shell.getBoundingClientRect().width - 320));
          shell.classList.add('splitting');
          const onMove = (ev) => {
            const nw = clamp(Math.round(startW - (ev.clientX - startX)), 340, maxW);
            rightCol.style.width = `${nw}px`;
            state.geom.rightW = nw;
          };
          const onUp = () => {
            shell.classList.remove('splitting');
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            saveJson(GEOM_KEY, state.geom);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        };
      }

      const pinEl = root.querySelector('[data-pin-widget]');
      const pinDrag = root.querySelector('[data-pin-drag]');
      if (pinEl && pinDrag) {
        pinDrag.onpointerdown = (e) => {
          const isOrb = state.pinWidget.collapsed;
          if (e.button !== 0 || (!isOrb && e.target.closest('button'))) return;
          const rect = pinEl.getBoundingClientRect();
          const startX = e.clientX;
          const startY = e.clientY;
          const origL = rect.left;
          const origT = rect.top;
          let moved = false;
          const onMove = (ev) => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;
            if (!moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) moved = true;
            if (!moved) return;
            const nx = clamp(origL + dx, 8, Math.max(8, window.innerWidth - rect.width - 8));
            const ny = clamp(origT + dy, 8, Math.max(8, window.innerHeight - rect.height - 8));
            pinEl.style.left = `${nx}px`;
            pinEl.style.top = `${ny}px`;
            state.pinWidget.x = Math.round(nx);
            state.pinWidget.y = Math.round(ny);
          };
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            if (moved) {
              state.suppressClickUntil = Date.now() + 260;
              saveJson(PIN_KEY, state.pinWidget);
            }
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        };
      }
    }

    function calcMenuUp(triggerBtn, estimatedHeight) {
      if (!triggerBtn) return false;
      const scrollEl = triggerBtn.closest('.dsh-scroll');
      if (!scrollEl) return false;
      const btnRect = triggerBtn.getBoundingClientRect();
      const scrollRect = scrollEl.getBoundingClientRect();
      const spaceBelow = scrollRect.bottom - btnRect.bottom;
      const spaceAbove = btnRect.top - scrollRect.top;
      return spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    }

    function bindSessionCardLongPress() {
      // 长按任意会话卡片（420ms）自动激活多选模式（已归档视图或正在拖选文本时不触发）
      root.querySelectorAll('[data-session-card]').forEach((card) => {
        if (state.selectMode || state.sessionFilter === 'archived') return;
        let timer = null;
        let sx = 0;
        let sy = 0;
        const cancel = () => {
          if (timer) { clearTimeout(timer); timer = null; }
          card.classList.remove('pressing');
        };
        card.onpointerdown = (e) => {
          if (e.button !== 0 || e.target.closest('button')) return;
          sx = e.clientX;
          sy = e.clientY;
          card.classList.add('pressing');
          timer = setTimeout(() => {
            timer = null;
            card.classList.remove('pressing');
            const selText = window.getSelection ? String(window.getSelection()).trim() : '';
            if (selText) return;
            state.suppressClickUntil = Date.now() + 320;
            const cid = card.dataset.sessionCard;
            state.selectMode = true;
            if (cid && !state.selectedIds.includes(cid)) {
              state.selectedIds = state.selectedIds.concat([cid]);
            }
            render();
            showToast('已进入多选模式，继续点选或点「汇总 Handoff」');
          }, 420);
        };
        card.onpointermove = (e) => {
          if (timer && (Math.abs(e.clientX - sx) > 8 || Math.abs(e.clientY - sy) > 8)) cancel();
        };
        card.onpointerup = cancel;
        card.onpointerleave = cancel;
        card.onpointercancel = cancel;
      });
    }

    function setTagDropOpen(kind, isOpen) {
      if (kind === 'main') state.tagDropOpen = Boolean(isOpen);
      else if (kind === 'edit') state.editTagDropOpen = Boolean(isOpen);
      else if (kind === 'pin') state.pinTagDropOpen = Boolean(isOpen);
      const drop = root.querySelector(`[data-tag-drop="${kind}"]`);
      if (drop) {
        if (isOpen) {
          const curVal = kind === 'main' ? state.noteDraftTag : (kind === 'edit' ? state.editNoteTag : state.pinDraftTag);
          const pickAct = kind === 'main' ? 'tag-pick' : (kind === 'edit' ? 'edit-tag-pick' : 'pin-tag-pick');
          window.HarnessUI.renderInto(drop, renderTagDropItemsHtml(curVal, pickAct));
          drop.removeAttribute('hidden');
        } else {
          drop.setAttribute('hidden', '');
        }
      }
    }

    function renderLocalHighlightText(snippet, highlights) {
      const text = String(snippet || '');
      const spans = Array.isArray(highlights) ? highlights : [];
      if (!spans.length) return esc(text);
      const chars = Array.from(text);
      let out = '';
      let pos = 0;
      for (const pair of spans) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const s = Math.max(pos, Math.min(chars.length, Number(pair[0]) || 0));
        const e = Math.max(s, Math.min(chars.length, Number(pair[1]) || 0));
        if (e <= s) continue;
        out += esc(chars.slice(pos, s).join('')) + `<mark class="dsh-search-mark">${esc(chars.slice(s, e).join(''))}</mark>`;
        pos = e;
      }
      out += esc(chars.slice(pos).join(''));
      return out;
    }

    function renderLocalSearchSectionHtml() {
      const q = state.sessionQuery.trim();
      if (!q) return '';
      const data = state.localSearchData;
      const items = (data && data.ok && Array.isArray(data.items)) ? data.items : [];
      const scopeMap = { all: '全部', sessions: '对话', docs: '文档', memory: '记忆' };
      const scopeLbl = (sc) => (sc === 'memory' ? '记忆' : sc === 'sessions' ? '对话' : '文档');
      const meta = data && data.ok
        ? `命中 ${items.length} 条 · ${data.elapsed_ms ?? 0} ms · 0 Token`
        : (data && data.ok === false
          ? (data.error || '本地索引检索失败')
          : (state.localSearchLoading ? '本地索引检索中…' : '本地全文索引 · 0 Token'));
      const bodyHtml = (state.localSearchLoading || !data) && !items.length
        ? '<div class="dsh-local-empty">正在检索工作区文档、记忆与历史记录…</div>'
        : (data && data.ok === false
          ? `<div class="dsh-local-empty">${esc(data.error || '本地索引检索失败，请稍后重试。')}</div>`
          : (items.length === 0
            ? '<div class="dsh-local-empty">本地全文索引无命中，可切换范围或点「刷新」。</div>'
            : `<div class="dsh-local-list">${items.map((it) => `
              <button type="button" class="dsh-local-hit" data-action="local-search-open"
                data-scope="${esc(it.scope)}"
                data-record-kind="${esc(it.record_kind || '')}"
                data-record-id="${esc(it.record_id || '')}"
                data-abs-path="${esc(it.abs_path || '')}"
                data-title="${esc(it.title || '')}"
                data-snippet="${esc(it.snippet || '')}">
                <div class="dsh-local-hit-top">
                  <span class="dsh-local-hit-title">${esc(it.title)}</span>
                  <span class="dsh-local-hit-tags">
                    ${it.readonly ? '<span class="dsh-local-badge">只读</span>' : ''}
                    <span class="dsh-local-badge">${scopeLbl(it.scope)}</span>
                  </span>
                </div>
                <div class="dsh-local-hit-snip">${renderLocalHighlightText(it.snippet, it.highlights)}</div>
                <div class="dsh-local-hit-path">${esc(it.rel_path)}${it.line_no ? ` · L${it.line_no}` : ''}</div>
              </button>
            `).join('')}</div>`
          )
        );
      return `
        <div class="dsh-local-search">
          <div class="dsh-local-head">
            <div class="dsh-local-title-wrap">
              <span class="dsh-local-title">本地全文索引</span>
              <span class="dsh-local-meta">${esc(meta)}</span>
            </div>
            <button type="button" class="dsh-btn xs soft" data-action="local-search-reindex">刷新</button>
          </div>
          <div class="dsh-local-scopes">
            ${['all', 'sessions', 'docs', 'memory'].map((sc) => `
              <button type="button" class="dsh-tab${state.localSearchScope === sc ? ' active' : ''}" data-action="local-search-scope" data-scope="${sc}">${scopeMap[sc]}</button>
            `).join('')}
          </div>
          ${bodyHtml}
        </div>
      `;
    }

    async function runDshLocalSearchNow() {
      if (state.localSearchTimer) {
        clearTimeout(state.localSearchTimer);
        state.localSearchTimer = null;
      }
      const q = state.sessionQuery.trim();
      const seq = ++state.localSearchSeq;
      if (!q) {
        state.localSearchLoading = false;
        state.localSearchData = null;
        patchSessionList();
        return;
      }
      state.localSearchLoading = true;
      patchSessionList();
      const res = await rpc('local_search', {
        q,
        scope: state.localSearchScope,
        limit: 15,
      }).catch(() => ({ ok: false, items: [] }));
      if (seq !== state.localSearchSeq) return;
      state.localSearchLoading = false;
      state.localSearchData = res && res.ok
        ? res
        : { ok: false, items: [], error: (res && res.error) || '本地索引检索失败' };
      patchSessionList();
    }

    function scheduleDshLocalSearch() {
      if (state.localSearchTimer) clearTimeout(state.localSearchTimer);
      if (!state.sessionQuery.trim()) {
        runDshLocalSearchNow();
        return;
      }
      state.localSearchTimer = setTimeout(() => {
        state.localSearchTimer = null;
        runDshLocalSearchNow();
      }, 220);
    }

    function patchSessionList() {
      const listEl = root.querySelector('[data-scroll-key="left"]');
      if (!listEl) return;
      const prevScroll = listEl.scrollTop;
      window.HarnessUI.renderInto(listEl, renderSessionCardsHtml() + renderLocalSearchSectionHtml());
      listEl.scrollTop = prevScroll;
      bindSessionCardLongPress();
    }

    function patchNoteList() {
      const listEl = root.querySelector('[data-scroll-key="right"]');
      if (!listEl) return;
      const prevScroll = listEl.scrollTop;
      window.HarnessUI.renderInto(listEl, renderNoteCardsHtml());
      listEl.scrollTop = prevScroll;
    }

    async function runDigestNotes(targetNotes, scopeLabel) {
      if (state.digestSubmitting) return;
      if (!targetNotes.length) { showToast('当前没有待整理的灵感碎片'); return; }
      state.digestSubmitting = true;
      state.digestFallbackPrompt = false;
      render();
      const listText = targetNotes.map((n, i) => `${i + 1}. ${n.tag ? `[${n.tag}] ` : ''}${n.content}`).join('\n');
      const prompt = `以下是${scopeLabel}「思维行囊」里记录的 ${targetNotes.length} 条灵感碎片，提交给你（Harness 主人格）做归纳梳理。\n\n请按「值得沉淀的规则或方法论」「可推进的项目想法」「备忘参考」三类帮我归纳清楚，并给出后续落位建议。注意：这些灵感碎片仍保留在思维行囊中，不要擅自归档或删除。\n\n${listText}`;
      showToast('正在整理灵感并提交给你的 Harness 主人格…');
      try {
        const res = await rpc('start_conversation', { title: '今日灵感整理', prompt });
        if (!res || !res.ok || !res.conversation_id) {
          showToast(res?.error || '提交失败，请稍后再试');
          return;
        }
        state.lastDigestedIds = targetNotes.map((n) => n.id);
        showToast('灵感已整理并提交给你的 Harness 主人格，原灵感仍保留在行囊中');
        if (typeof onNavigate === 'function') {
          setTimeout(() => onNavigate(res.conversation_id), 900);
        }
      } finally {
        state.digestSubmitting = false;
        render();
      }
    }

    function bindEvents() {
      bindDragAndResize();

      root.onclick = async (e) => {
        if (Date.now() < state.suppressClickUntil) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (state.skinMenuOpen && window.HarnessThemeBus && typeof window.HarnessThemeBus.handleSkinPickerClick === 'function') {
          const skinRes = window.HarnessThemeBus.handleSkinPickerClick(e, MODULE_ID, state.skinDrop);
          if (skinRes.handled) {
            state.skinDrop = skinRes.openDrop;
            if (skinRes.closeMenu) state.skinMenuOpen = false;
            if (skinRes.changed) applySkin();
            render();
            return;
          }
          if (skinRes.openDrop !== state.skinDrop) state.skinDrop = skinRes.openDrop;
        }
        const target = e.target.closest('[data-action], [data-skin-preset], [data-left-view], [data-insight-period], [data-session-filter], [data-note-filter]');
        if (!target) {
          if (!e.target.closest('.dsh-tag-picker')) {
            if (state.tagDropOpen) setTagDropOpen('main', false);
            if (state.editTagDropOpen) setTagDropOpen('edit', false);
            if (state.pinTagDropOpen) setTagDropOpen('pin', false);
          }
          if ((state.settingsOpen || state.skinMenuOpen || state.openCardMenuId || state.confirmingDeleteNoteId || state.confirmingAction) && !e.target.closest('.dsh-menu-wrap, .dsh-tag-picker')) {
            state.settingsOpen = false;
            state.skinMenuOpen = false;
            state.skinDrop = '';
            state.openCardMenuId = '';
            state.openCardMenuUp = false;
            state.confirmingDeleteNoteId = '';
            state.confirmingAction = '';
            render();
          }
          return;
        }

        if ((state.settingsOpen || state.skinMenuOpen) && !target.closest('.dsh-header .dsh-menu-wrap')) {
          state.settingsOpen = false;
          state.skinMenuOpen = false;
          state.skinDrop = '';
          root.querySelectorAll('.dsh-pop-menu').forEach((m) => m.remove());
          root.querySelector('[data-action="toggle-settings"]')?.setAttribute('aria-expanded', 'false');
          root.querySelector('[data-action="toggle-skin"]')?.setAttribute('aria-expanded', 'false');
        }
        if (target.dataset.skinPreset) {
          const next = normalizePalette(target.dataset.skinPreset);
          if (!next) return;
          setPalette(next, { persist: true, broadcast: true });
          state.skinMenuOpen = false;
          render();
          return;
        }
        if (target.dataset.leftView) {
          state.leftView = target.dataset.leftView;
          state.selectedSessionId = '';
          render();
          if (state.leftView === 'insights' && (!state.insights || state.insights.period !== state.insightPeriod)) {
            await loadInsights(state.insightPeriod, false);
          }
          return;
        }
        if (target.dataset.insightPeriod) {
          await loadInsights(target.dataset.insightPeriod, false);
          return;
        }
        if (target.dataset.sessionFilter) {
          const nextFilter = target.dataset.sessionFilter;
          state.sessionFilter = nextFilter;
          if (nextFilter === 'archived') {
            state.selectMode = false;
            state.selectedIds = [];
            state.handoffModalOpen = false;
            await refreshArchivedSessions();
          } else {
            render();
          }
          return;
        }
        if (target.dataset.noteFilter) { state.noteFilter = target.dataset.noteFilter; render(); return; }

        const action = target.dataset.action;
        const id = target.dataset.id || '';

        if (action === 'insights-refresh') { await loadInsights(state.insightPeriod, true); return; }
        if (action === 'collect-brief') {
          const mode = target.dataset.mode || 'open';
          state.briefLoading = true;
          state.briefLoadingMode = mode;
          render();
          showToast(mode === 'close' ? '正在采集傍晚收工数据（约 15 秒）…' : '正在采集晨间开工数据（约 15 秒）…');
          const res = await rpc('today_collect', { mode });
          state.briefLoading = false;
          state.briefLoadingMode = '';
          if (res?.ok) {
            state.todayBrief = res;
            if (Array.isArray(res.carryovers)) state.carryovers = res.carryovers;
            showToast(`采集完成，已刷新「${mode === 'close' ? '傍晚收工' : '晨间开工'}」概览`);
          } else {
            showToast(res?.collect?.stderr || res?.error || '采集失败，请检查日志');
          }
          render();
          return;
        }
        if (action === 'confirm-cancel') {
          state.confirmingAction = '';
          render();
          return;
        }
        if (action === 'carry-toggle-all') {
          state.confirmingAction = 'carry-toggle-all';
          render();
          return;
        }
        if (action === 'carry-toggle-all-confirm') {
          state.confirmingAction = '';
          const hasOpen = state.carryovers.some((c) => !c.done);
          await Promise.all(
            state.carryovers
              .filter((c) => (hasOpen ? !c.done : c.done))
              .map((c) => rpc('carryover_update', { id: c.id, done: hasOpen }))
          );
          showToast(hasOpen ? '已全部勾选完成' : '已全部取消勾选');
          await refreshCarryovers();
          return;
        }
        if (action === 'consolidate-routines') {
          const routines = state.sessions.filter((s) => s.is_routine && !s.archived);
          if (!routines.length) return;
          state.confirmingAction = 'consolidate-routines';
          render();
          return;
        }
        if (action === 'consolidate-routines-confirm') {
          state.confirmingAction = '';
          const routines = state.sessions.filter((s) => s.is_routine && !s.archived);
          if (!routines.length) { render(); return; }
          showToast(`正在收束并归档 ${routines.length} 个开工与收工会话…`);
          const res = await rpc('consolidate_routines', { conversation_ids: routines.map((s) => s.id) });
          if (res?.ok) {
            showToast(`已收束并归档 ${res.archived_count || 0} 个开工与收工会话`);
            await Promise.all([refreshSessions(), refreshCarryovers()]);
          } else {
            showToast(res?.error || '收束归档失败');
            render();
          }
          return;
        }
        if (action === 'push-idea') {
          const idx = Number(target.dataset.idx);
          if (state.pushingIdeaIdx === idx) return;
          const item = (state.insights?.system_ideas || [])[idx];
          if (!item) return;
          const isFeishuBoard = typeof state.insights?.feishu_configured === 'boolean'
            ? state.insights.feishu_configured
            : state.insights?.board_source === 'feishu';
          state.pushingIdeaIdx = idx;
          render();
          showToast(isFeishuBoard ? '正在写入飞书看板…' : '正在转入本地系统看板…');
          const res = await rpc('insight_to_issue', item).catch((e) => ({ ok: false, error: String(e?.message || '请求失败') }));
          state.pushingIdeaIdx = -1;
          if (res?.ok && res.issue_code) {
            const resFeishuConfigured = typeof res.feishu_configured === 'boolean' ? res.feishu_configured : isFeishuBoard;
            item.pushed_code = res.issue_code;
            item.pushed_storage = res.storage || (res.feishu_synced ? 'feishu' : (resFeishuConfigured ? 'fallback_db' : 'local'));
            if (item.title) state.pushedIdeas[item.title] = res.issue_code;
            if (res.already_exists) {
              showToast(resFeishuConfigured
                ? `飞书看板已有同类 Issue：${res.issue_code}（未重复创建）`
                : `本地系统看板已有同类 Issue：${res.issue_code}（未重复创建）`);
            } else if (item.pushed_storage === 'local' || !resFeishuConfigured) {
              showToast(`已转入本地系统看板：${res.issue_code}`);
            } else if (item.pushed_storage === 'fallback_db') {
              showToast(`飞书不可用，已暂存本地备用库：${res.issue_code}`);
            } else {
              showToast(`已写入飞书看板：${res.issue_code}`);
            }
            render();
          } else {
            showToast(res?.error || (isFeishuBoard ? '写入飞书看板失败' : '转入本地系统看板失败'));
            render();
          }
          return;
        }

        if (action === 'toggle-right-col') {
          const vw = window.innerWidth || 1280;
          const curW = Number(state.geom.w) || (state.geom.rightCollapsed ? 600 : 940);
          const rightW = clamp(Number(state.geom.rightW) || 360, 340, 560);
          if (state.geom.rightCollapsed) {
            state.geom.collapsedW = curW;
            state.geom.rightCollapsed = false;
            if (!standalone) {
              const targetW = Math.max(Number(state.geom.expandedW) || 940, curW + rightW - 48);
              state.geom.w = clamp(targetW, Math.min(720, vw - 24), vw - 24);
            }
          } else {
            state.geom.expandedW = curW;
            state.geom.rightCollapsed = true;
            if (!standalone) {
              state.geom.w = clamp(Number(state.geom.collapsedW) || 600, 420, vw - 24);
            }
          }
          saveJson(GEOM_KEY, state.geom);
          render();
          return;
        }
        if (action === 'toggle-skin') { state.skinMenuOpen = !state.skinMenuOpen; state.settingsOpen = false; state.skinDrop = ''; render(); return; }
        if (action === 'toggle-settings') { state.settingsOpen = !state.settingsOpen; state.skinMenuOpen = false; state.skinDrop = ''; render(); return; }
        if (action === 'note-edit-open') {
          state.openCardMenuId = '';
          const n = state.notes.find((x) => x.id === id);
          if (!n) return;
          state.editingNoteId = id;
          state.editNoteDraft = n.content || '';
          state.editNoteTag = n.tag || '';
          render();
          const ta = root.querySelector('[data-input="edit-note-content"]');
          if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
          return;
        }
        if (action === 'note-edit-cancel') { state.editingNoteId = ''; render(); return; }
        if (action === 'note-edit-save') {
          const ta = root.querySelector('[data-input="edit-note-content"]');
          const tagInp = root.querySelector('[data-input="edit-note-tag"]');
          const content = (ta?.value || '').trim();
          const tag = (tagInp?.value || '').trim();
          if (!content) { showToast('便签内容不能为空'); return; }
          const res = await rpc('note_update', { id, content, tag });
          if (res?.ok) {
            state.editingNoteId = '';
            showToast('已更新便签');
            await refreshNotes();
          } else showToast(res?.error || '保存失败');
          return;
        }
        if (action === 'close-panel') {
          close();
          return;
        }
        if (action === 'open-praise-me') {
          e.stopPropagation();
          const sh = root.querySelector('[data-shell]');
          if (window.__praiseMe && typeof window.__praiseMe.toggle === 'function') {
            window.__praiseMe.toggle('daily-session-hub', target.getBoundingClientRect(), sh ? sh.getBoundingClientRect() : null);
          } else {
            showToast(standalone ? '请在 Antigravity 中打开超级小熊' : '「超级小熊」插件正在加载，请稍候或重启 Antigravity');
          }
          return;
        }
        if (action === 'open-mind-pack') {
          e.stopPropagation();
          const sh = root.querySelector('[data-shell]');
          if (window.__praiseMe?.close) window.__praiseMe.close();
          if (window.__mindPack && typeof window.__mindPack.toggle === 'function') {
            window.__mindPack.toggle(target.getBoundingClientRect(), sh ? sh.getBoundingClientRect() : null);
          } else {
            showToast(standalone ? '请在 Antigravity 中打开思维行囊' : '独立思维行囊插件正在加载，请稍候或重启 Antigravity');
          }
          return;
        }
        if (action === 'close') { close(); return; }
        if (action === 'refresh') { state.settingsOpen = false; await refreshAll(); return; }
        if (action === 'toggle-hide-pinned') { state.hidePinned = !state.hidePinned; render(); return; }
        if (action === 'toggle-carry') { state.carryOpen = !state.carryOpen; render(); return; }
        if (action === 'toggle-pin-widget') {
          state.pinWidget.pinned = !state.pinWidget.pinned;
          state.pinWidget.collapsed = false;
          saveJson(PIN_KEY, state.pinWidget);
          render();
          showToast(state.pinWidget.pinned ? '已钉为最前端浮动便签卡' : '已取消浮动钉住');
          return;
        }
        if (action === 'pin-collapse') {
          state.pinWidget.collapsed = !state.pinWidget.collapsed;
          saveJson(PIN_KEY, state.pinWidget);
          render();
          return;
        }
        if (action === 'pin-open-main') { open(); return; }
        if (action === 'open-detail') { if (id) await openSessionDetail(id); return; }
        if (action === 'detail-back') { state.selectedSessionId = ''; state.selectedDetail = null; state.renamingInDetail = false; render(); return; }
        if (action === 'detail-rename-open') {
          const d = state.selectedDetail;
          state.renamingInDetail = true;
          state.renameDraft = (d && (d.suggested_title || d.exact_title || d.title)) || '';
          render();
          const inp = root.querySelector('[data-input="rename-draft"]');
          if (inp) { inp.focus(); inp.select(); }
          return;
        }
        if (action === 'rename-cancel') { state.renamingInDetail = false; render(); return; }
        if (action === 'rename-save') {
          const inp = root.querySelector('[data-input="rename-draft"]');
          const newTitle = (inp ? inp.value : state.renameDraft).trim();
          if (!newTitle) return;
          const sessObj = state.sessions.find((s) => s.id === id) || state.sessionDetail || {};
          const res = await rpc('session_rename', {
            conversation_id: id,
            title: newTitle,
            source: 'manual',
            update_time: String(sessObj.update_time || ''),
          });
          if (res?.ok) {
            state.renamingInDetail = false;
            showToast('已更新会话标题');
            await refreshSessions();
            if (state.selectedSessionId === id) await openSessionDetail(id);
          } else showToast(res?.error || '改名失败');
          return;
        }
        if (action === 'card-menu-toggle') {
          e.stopPropagation();
          state.confirmingDeleteNoteId = '';
          if (state.openCardMenuId === id) {
            state.openCardMenuId = '';
            state.openCardMenuUp = false;
          } else {
            state.openCardMenuId = id;
            state.openCardMenuUp = calcMenuUp(target, 256);
          }
          render();
          return;
        }
        if (action === 'note-menu-toggle') {
          e.stopPropagation();
          const key = `note:${id}`;
          state.confirmingDeleteNoteId = '';
          if (state.openCardMenuId === key) {
            state.openCardMenuId = '';
            state.openCardMenuUp = false;
          } else {
            state.openCardMenuId = key;
            state.openCardMenuUp = calcMenuUp(target, 168);
          }
          render();
          return;
        }
        if (action === 'card-start-select') {
          e.stopPropagation();
          state.openCardMenuId = '';
          state.openCardMenuUp = false;
          state.selectMode = true;
          if (id && !state.selectedIds.includes(id)) state.selectedIds = state.selectedIds.concat([id]);
          render();
          return;
        }
        if (action === 'card-to-note') {
          e.stopPropagation();
          state.openCardMenuId = '';
          state.openCardMenuUp = false;
          const s = state.sessions.find((x) => x.id === id);
          if (!s) return;
          const content = `【任务备忘】${s.title}\n最新走向：${s.current_direction || s.origin_topic || s.summary || '—'}`;
          const payload = {
            content,
            tag: s.project_label || '任务',
            pinned: false,
            source: 'daily-session-hub',
            linked_conversation_id: s.id,
          };
          const res = window.__mindPack && typeof window.__mindPack.add === 'function'
            ? await window.__mindPack.add(payload)
            : await rpc('note_add', payload);
          if (res?.ok) {
            showToast('已存入独立思维行囊');
          }
          return;
        }
        if (action === 'card-summarize') {
          e.stopPropagation();
          if (state.summarizingId) return;
          state.openCardMenuId = '';
          state.openCardMenuUp = false;
          const s = state.sessions.find((x) => x.id === id);
          if (!s) return;
          state.summarizingId = id;
          render();
          showToast('正在提取任务脉络并生成总结会话…');
          try {
            const res = await rpc('sessions_handoff_create', {
              conversation_ids: [id],
              focus_note: '请帮我把这一个任务的完整过程做一次清晰总结：1）最终达成了什么结论/产出；2）踩了哪些坑；3）还留有哪些未完成的后续事项。',
              title: `总结：${String(s.title || '').slice(0, 14)}`,
            });
            if (res?.ok && res.conversation_id) {
              showToast('已生成总结会话，正在跳转');
              if (typeof onNavigate === 'function') onNavigate(res.conversation_id);
            } else showToast(res?.error || '生成总结失败');
          } finally {
            state.summarizingId = '';
            render();
          }
          return;
        }
        if (action === 'toggle-select-mode') {
          state.selectMode = !state.selectMode;
          if (!state.selectMode) {
            state.selectedIds = [];
            state.handoffModalOpen = false;
          }
          render();
          return;
        }
        if (action === 'session-toggle-select') {
          e.stopPropagation();
          if (!id) return;
          const idx = state.selectedIds.indexOf(id);
          const nowSelected = idx === -1;
          if (nowSelected) {
            state.selectedIds = state.selectedIds.concat([id]);
          } else {
            state.selectedIds = state.selectedIds.filter((x) => x !== id);
          }
          // 若当前在汇总确认页里移除，走完整重绘；在任务列表页走零重绘原地切换，0ms 瞬时响应
          if (state.handoffModalOpen) {
            if (!state.selectedIds.length) state.handoffModalOpen = false;
            render();
            return;
          }
          const cardEl = root.querySelector(`[data-session-card="${CSS.escape(id)}"]`);
          if (cardEl) {
            cardEl.classList.toggle('selected', nowSelected);
            const chkEl = cardEl.querySelector('.dsh-circle-chk');
            if (chkEl) chkEl.classList.toggle('on', nowSelected);
          }
          const cntEl = root.querySelector('[data-select-count]');
          if (cntEl) {
            cntEl.textContent = state.selectedIds.length > 0 ? `已选 ${state.selectedIds.length} 个任务` : '点选要汇总的任务';
          }
          const btnEl = root.querySelector('[data-handoff-btn]');
          if (btnEl) btnEl.disabled = state.selectedIds.length === 0;
          return;
        }
        if (action === 'session-clear-select') {
          state.selectMode = false;
          state.selectedIds = [];
          state.handoffModalOpen = false;
          render();
          return;
        }
        if (action === 'handoff-open') {
          if (!state.selectedIds.length) return;
          state.handoffModalOpen = true;
          render();
          const ta = root.querySelector('[data-input="handoff-focus"]');
          if (ta) ta.focus();
          return;
        }
        if (action === 'handoff-close') {
          state.handoffModalOpen = false;
          render();
          return;
        }
        if (action === 'handoff-submit') {
          if (!state.selectedIds.length || state.handoffSubmitting) return;
          const ta = root.querySelector('[data-input="handoff-focus"]');
          const ti = root.querySelector('[data-input="handoff-title"]');
          const focusNote = (ta ? ta.value : state.handoffFocus).trim();
          const customTitle = (ti ? ti.value : state.handoffTitle).trim();
          state.handoffFocus = focusNote;
          state.handoffTitle = customTitle;
          state.handoffSubmitting = true;
          render();
          showToast(`正在汇总 ${state.selectedIds.length} 个会话并创建新对话…`);
          const res = await rpc('sessions_handoff_create', {
            conversation_ids: state.selectedIds,
            focus_note: focusNote,
            title: customTitle,
          });
          state.handoffSubmitting = false;
          if (res?.ok && res.conversation_id) {
            state.selectMode = false;
            state.selectedIds = [];
            state.handoffModalOpen = false;
            state.handoffFocus = '';
            state.handoffTitle = '';
            saveDrafts();
            showToast('汇总 Handoff 新会话已创建，正在跳转');
            if (typeof onNavigate === 'function') onNavigate(res.conversation_id);
            else await refreshAll();
          } else {
            showToast(res?.error || '创建汇总会话失败');
            render();
          }
          return;
        }
        if (action === 'open-conv') {
          e.stopPropagation();
          if (id && typeof onNavigate === 'function') onNavigate(id);
          else if (id) showToast('请在 Antigravity 客户端左侧栏中打开该对话');
          return;
        }
        if (action === 'session-pin') {
          e.stopPropagation();
          state.openCardMenuId = '';
          state.openCardMenuUp = false;
          const s = state.sessions.find((x) => x.id === id);
          if (!s) return;
          const res = await rpc('session_pin', { conversation_id: id, pinned: !s.pinned });
          if (res?.ok) {
            showToast(s.pinned ? '已取消置顶' : (state.hidePinned ? '已置顶，点右上角可查看已置顶会话' : '已置顶该会话'));
            await refreshSessions();
          } else showToast(res?.error || '置顶操作失败');
          return;
        }
        if (action === 'session-archive') {
          e.stopPropagation();
          state.openCardMenuId = '';
          state.openCardMenuUp = false;
          const archivedId = id;
          const res = await rpc('session_archive', { conversation_id: archivedId, archived: true });
          if (res?.ok) {
            if (state.selectedSessionId === archivedId) {
              state.selectedSessionId = '';
              state.selectedDetail = null;
            }
            await refreshSessions();
            showToast('已归档该会话', {
              label: '撤销',
              onClick: async () => {
                const undoRes = await rpc('session_archive', { conversation_id: archivedId, archived: false });
                if (undoRes?.ok) {
                  showToast('已撤销归档');
                  await refreshSessions();
                } else showToast(undoRes?.error || '撤销失败');
              },
            });
          } else showToast(res?.error || '归档失败');
          return;
        }
        if (action === 'session-unarchive') {
          e.stopPropagation();
          state.openCardMenuId = '';
          state.openCardMenuUp = false;
          const res = await rpc('session_archive', { conversation_id: id, archived: false });
          if (res?.ok) {
            showToast('已恢复该会话');
            await refreshSessions();
          } else showToast(res?.error || '恢复失败');
          return;
        }
        if (action === 'session-auto-rename') {
          e.stopPropagation();
          state.openCardMenuId = '';
          state.openCardMenuUp = false;
          if (!id || state.autoRenamingId || state.batchRenaming) return;
          state.autoRenamingId = id;
          startRenameProgress({ kind: 'single', label: '正在读取对话脉络…', total: 1, percent: 12, cap: 86 });
          render();
          try {
            const res = await rpc('session_auto_rename', { conversation_id: id });
            if (res?.ok && res.title) {
              updateRenameProgress({ label: '重命名完成', done: 1, total: 1, percent: 100, cap: 100 });
              showToast(`已重命名为：${res.title}`);
              await refreshSessions();
            } else {
              showToast(res?.error || '自动命名失败');
            }
          } finally {
            state.autoRenamingId = '';
            stopRenameProgress();
            render();
          }
          return;
        }
        if (action === 'batch-auto-rename-ask') {
          if (state.batchRenaming || state.autoRenamingId) return;
          const todayAll = state.sessions.filter(
            (s) => isTodayIso(s.update_time || s.create_time) && !s.archived && (!state.hidePinned || !s.pinned)
          );
          if (!todayAll.length) {
            showToast('今日暂无需要重命名的会话');
            return;
          }
          state.confirmingAction = 'batch-auto-rename';
          render();
          return;
        }
        if (action === 'batch-auto-rename-confirm' || action === 'batch-auto-rename-force' || action === 'batch-auto-rename') {
          const forceAll = action === 'batch-auto-rename-force';
          state.confirmingAction = '';
          if (state.batchRenaming || state.autoRenamingId) return;
          const todayAll = state.sessions.filter(
            (s) => isTodayIso(s.update_time || s.create_time) && !s.archived && (!state.hidePinned || !s.pinned)
          );
          const todayTargets = forceAll ? todayAll : todayAll.filter((s) => !s.rename_skipped);
          const preSkipped = forceAll ? 0 : todayAll.length - todayTargets.length;
          if (!todayTargets.length) {
            showToast(preSkipped > 0 ? `今日 ${preSkipped} 个会话自上次重命名后均无新对话` : '今日暂无需要重命名的会话');
            render();
            return;
          }
          const oldTitleMap = new Map(todayTargets.map((s) => [s.id, String(s.title || '').trim()]));
          state.batchRenaming = true;
          state.lastBatchRenamed = [];
          state.batchRenameProgress = `重命名中 (${todayTargets.length})…`;
          startRenameProgress({
            kind: 'batch',
            label: preSkipped > 0
              ? `已跳过 ${preSkipped} 个未变动会话，正在处理其余 ${todayTargets.length} 个…`
              : `正在准备重命名今日 ${todayTargets.length} 个会话…`,
            total: todayTargets.length,
            percent: 8,
            cap: 26,
          });
          render();
          try {
            let res = await rpc('sessions_batch_auto_rename', {
              conversation_ids: todayTargets.map((s) => s.id),
              force: forceAll,
            });
            // 若旧版 sidecar 尚未重启，自动降级为逐批调用单会话智能重命名
            if (!res?.ok && String(res?.error || '').includes('未知操作')) {
              let renamed = 0;
              let kept = 0;
              let failed = 0;
              let done = 0;
              const fallbackItems = [];
              for (let i = 0; i < todayTargets.length; i += 2) {
                const slice = todayTargets.slice(i, i + 2);
                const basePct = Math.round((done / todayTargets.length) * 90) + 8;
                updateRenameProgress({
                  label: `AI 正在分析标题 ${done}/${todayTargets.length}…`,
                  done,
                  total: todayTargets.length,
                  percent: basePct,
                  cap: Math.min(95, basePct + Math.round((slice.length / todayTargets.length) * 85)),
                });
                const batchRes = await Promise.all(
                  slice.map((s) =>
                    rpc('session_auto_rename', { conversation_id: s.id })
                      .then((r) => ({ id: s.id, r, oldTitle: String(s.title || '').trim() }))
                      .catch(() => ({ id: s.id, r: { ok: false }, oldTitle: '' }))
                  )
                );
                for (const { id: cid, r, oldTitle } of batchRes) {
                  done += 1;
                  if (r?.ok) {
                    const nextTitle = String(r.title || '').trim();
                    if (nextTitle === oldTitle) kept += 1;
                    else {
                      renamed += 1;
                      fallbackItems.push({ id: cid, old_title: oldTitle, title: nextTitle, unchanged: false });
                    }
                  } else {
                    failed += 1;
                  }
                }
                const pctNow = Math.min(98, Math.round((done / todayTargets.length) * 96));
                updateRenameProgress({
                  label: `已处理 ${done}/${todayTargets.length}（更新 ${renamed}，保留 ${kept}）`,
                  done,
                  total: todayTargets.length,
                  percent: pctNow,
                  cap: pctNow,
                });
              }
              res = { ok: renamed > 0 || kept > 0 || failed === 0, total: todayTargets.length, renamed, kept, skipped: 0, failed, items: fallbackItems };
            }
            if (res?.ok) {
              updateRenameProgress({ label: '重命名完成', done: todayTargets.length, total: todayTargets.length, percent: 100, cap: 100 });
              const renamed = Number(res.renamed || 0);
              const kept = Number(res.kept || 0);
              const skippedTotal = preSkipped + Number(res.skipped || 0);
              const failed = Number(res.failed || 0);
              const changed = Array.isArray(res.items)
                ? res.items
                    .filter((it) => it && !it.unchanged && it.id)
                    .map((it) => ({
                      id: it.id,
                      old_title: String(it.old_title || oldTitleMap.get(it.id) || '').trim(),
                      title: String(it.title || '').trim(),
                    }))
                    .filter((it) => it.old_title && it.old_title !== it.title)
                : [];
              state.lastBatchRenamed = changed;
              if (renamed === 0 && failed === 0) {
                if (kept > 0 && skippedTotal > 0) {
                  showToast(`${kept} 个原名已准确，跳过 ${skippedTotal} 个未变动会话`);
                } else if (kept > 0) {
                  showToast(`今日 ${kept} 个会话标题均已准确，无需改动`);
                } else if (skippedTotal > 0) {
                  showToast(`今日 ${skippedTotal} 个会话自上次重命名后均无新对话`);
                }
              } else {
                const parts = [`已更新 ${renamed} 个会话`];
                if (kept > 0) parts.push(`保留 ${kept} 个原名`);
                if (skippedTotal > 0) parts.push(`跳过 ${skippedTotal} 个未变动`);
                if (failed > 0) parts.push(`${failed} 个失败`);
                showToast(parts.join('，'));
              }
              await refreshSessions();
            } else {
              showToast(res?.error || '批量智能重命名失败');
            }
          } finally {
            state.batchRenaming = false;
            state.batchRenameProgress = '';
            stopRenameProgress();
            render();
          }
          return;
        }
        if (action === 'batch-rename-dismiss') {
          state.lastBatchRenamed = [];
          render();
          return;
        }
        if (action === 'batch-rename-undo') {
          if (state.batchUndoing || !state.lastBatchRenamed.length) return;
          state.batchUndoing = true;
          render();
          let restored = 0;
          try {
            for (const item of state.lastBatchRenamed) {
              const r = await rpc('session_rename', {
                conversation_id: item.id,
                title: item.old_title,
                is_undo: true,
              });
              if (r?.ok) restored += 1;
            }
            state.lastBatchRenamed = [];
            showToast(`已恢复 ${restored} 个会话原标题`);
            await refreshSessions();
          } finally {
            state.batchUndoing = false;
            render();
          }
          return;
        }
        if (action === 'sync-carry') {
          const res = await rpc('carryovers_refresh', {});
          if (res?.ok) {
            state.carryovers = res.carryovers || [];
            showToast(`已从专注区同步 ${res.sync?.imported || 0} 条待接续事项`);
            render();
          }
          return;
        }
        if (action === 'carry-toggle') {
          const item = state.carryovers.find((c) => c.id === id);
          if (item) { await rpc('carryover_update', { id, done: !item.done }); await refreshCarryovers(); }
          return;
        }
        if (action === 'carry-edit-open') {
          const item = state.carryovers.find((c) => c.id === id);
          if (!item) return;
          state.editingCarryId = id;
          state.editCarryDraft = item.title || '';
          render();
          const inp = root.querySelector('[data-input="carry-edit-title"]');
          if (inp) { inp.focus(); inp.select(); }
          return;
        }
        if (action === 'carry-edit-cancel') {
          state.editingCarryId = '';
          state.editCarryDraft = '';
          render();
          return;
        }
        if (action === 'carry-edit-save') {
          const inp = root.querySelector('[data-input="carry-edit-title"]');
          const title = (inp ? inp.value : state.editCarryDraft).trim();
          if (!title) { showToast('待办内容不能为空'); return; }
          const res = await rpc('carryover_update', { id, title });
          if (res?.ok) {
            state.editingCarryId = '';
            state.editCarryDraft = '';
            showToast('已更新待办');
            await refreshCarryovers();
          } else showToast(res?.error || '更新待办失败');
          return;
        }
        if (action === 'carry-delete') {
          const res = await rpc('carryover_delete', { id });
          if (res?.ok) {
            if (state.editingCarryId === id) state.editingCarryId = '';
            showToast('已删除待办');
            await refreshCarryovers();
          } else showToast(res?.error || '删除待办失败');
          return;
        }
        if (action === 'toggle-all-open-carries') {
          state.showAllOpenCarries = !state.showAllOpenCarries;
          render();
          return;
        }
        if (action === 'toggle-all-done-carries') {
          state.showAllDoneCarries = !state.showAllDoneCarries;
          render();
          return;
        }
        if (action === 'toggle-ignored-panel') {
          state.showIgnoredPanel = !state.showIgnoredPanel;
          render();
          return;
        }
        if (action === 'handoff-restore') {
          const k = target.dataset.key || '';
          if (k && state.ignoredHandoffs[k]) {
            delete state.ignoredHandoffs[k];
            saveJson(IGNORED_HANDOFFS_KEY, state.ignoredHandoffs);
            showToast('已恢复该条交接');
            render();
          }
          return;
        }
        if (action === 'yesterday-restore') {
          if (id && state.ignoredYesterday[id]) {
            delete state.ignoredYesterday[id];
            saveJson(IGNORED_YESTERDAY_KEY, state.ignoredYesterday);
            showToast('已恢复该条昨日对话');
            render();
          }
          return;
        }
        if (action === 'ignored-restore-all') {
          state.ignoredHandoffs = {};
          state.ignoredYesterday = {};
          state.showIgnoredPanel = false;
          saveJson(IGNORED_HANDOFFS_KEY, {});
          saveJson(IGNORED_YESTERDAY_KEY, {});
          showToast('已恢复全部忽略项');
          render();
          return;
        }
        if (action === 'inbox-todo-toggle') {
          const item = (state.todayBrief?.inbox_todos || []).find((t) => t.uid === id);
          if (item) {
            const res = await rpc('inbox_todo_done', { uid: id, done: !item.done });
            if (res?.ok) {
              showToast(item.done ? '已恢复收件箱待办' : '已同步标记收件箱待办完成');
              await refreshCarryovers();
            } else showToast(res?.error || '同步收件箱失败');
          }
          return;
        }
        if (action === 'inbox-todo-start') {
          const item = (state.todayBrief?.inbox_todos || []).find((t) => t.uid === id);
          if (item) {
            const prompt = `处理来自收件箱的待办：${item.title}\n来源：${item.context}\n请先核对相关背景并给出推进方案。`;
            await launchNewSession({ title: item.title.slice(0, 18), prompt, lockKey: `inbox:${item.uid}`, linkKey: inboxLinkKey(item.uid) });
          }
          return;
        }
        if (action === 'handoff-start') {
          const idx = Number(target.dataset.idx);
          const item = (state.todayBrief?.handoffs || [])[idx];
          if (item) {
            const prompt = `接续推进今天的交接事项（Handoff）：${item.title}\n来源文件：${item.source}\n请先读一下对应交接背景再开始处理。`;
            await launchNewSession({ title: item.title.slice(0, 18), prompt, lockKey: `handoff:${idx}`, linkKey: handoffKey(item) });
          }
          return;
        }
        if (action === 'handoff-ignore') {
          const idx = Number(target.dataset.idx);
          const item = (state.todayBrief?.handoffs || [])[idx];
          if (item) {
            state.ignoredHandoffs[handoffKey(item)] = true;
            saveJson(IGNORED_HANDOFFS_KEY, state.ignoredHandoffs);
            showToast('已忽略该条交接');
            render();
          }
          return;
        }
        if (action === 'toggle-done-todos') {
          state.showDoneTodos = !state.showDoneTodos;
          render();
          return;
        }
        if (action === 'toggle-yesterday-sessions') {
          state.showYesterdaySessions = !state.showYesterdaySessions;
          render();
          return;
        }
        if (action === 'yesterday-ignore') {
          if (id) {
            state.ignoredYesterday[id] = true;
            saveJson(IGNORED_YESTERDAY_KEY, state.ignoredYesterday);
            showToast('已忽略该条历史对话');
            render();
          }
          return;
        }
        if (action === 'carry-start') {
          const item = state.carryovers.find((c) => c.id === id);
          if (item) {
            const prompt = `接续推进这项遗留任务：${item.title}${item.context ? `\n背景：${item.context}` : ''}\n请先核对相关文件与现状，给出下一步动作。`;
            await launchNewSession({ title: item.title.slice(0, 18), prompt, carryoverId: item.id, linkKey: carryLinkKey(item.id) });
          }
          return;
        }
        if (action === 'tag-drop-toggle') {
          e.stopPropagation();
          setTagDropOpen('main', !state.tagDropOpen);
          return;
        }
        if (action === 'tag-pick') {
          e.stopPropagation();
          state.noteDraftTag = target.dataset.tag || '';
          saveDrafts();
          const inp = root.querySelector('[data-input="note-tag"]');
          if (inp) inp.value = state.noteDraftTag;
          setTagDropOpen('main', false);
          return;
        }
        if (action === 'edit-tag-pick') {
          e.stopPropagation();
          state.editNoteTag = target.dataset.tag || '';
          const inp = root.querySelector('[data-input="edit-note-tag"]');
          if (inp) inp.value = state.editNoteTag;
          setTagDropOpen('edit', false);
          return;
        }
        if (action === 'pin-tag-pick') {
          e.stopPropagation();
          state.pinDraftTag = target.dataset.tag || '';
          saveDrafts();
          const inp = root.querySelector('[data-input="pin-note-tag"]');
          if (inp) inp.value = state.pinDraftTag;
          setTagDropOpen('pin', false);
          return;
        }
        if (action === 'note-save' || action === 'pin-note-save') {
          const isPin = action.startsWith('pin-');
          const ta = root.querySelector(isPin ? '[data-input="pin-note-content"]' : '[data-input="note-content"]');
          const tagInp = root.querySelector(isPin ? '[data-input="pin-note-tag"]' : '[data-input="note-tag"]');
          const content = (ta?.value ?? (isPin ? state.pinDraftContent : state.noteDraftContent) ?? '').trim();
          const tag = (tagInp ? tagInp.value : (isPin ? state.pinDraftTag : state.noteDraftTag) || '').trim();
          if (!content) { showToast('先写点内容再存入'); return; }
          if (tag && typeof state.tagColors[tag] !== 'number') {
            state.tagColors[tag] = Math.floor(Math.random() * TAG_PALETTE.length);
            saveJson(TAG_COLORS_KEY, state.tagColors);
          }
          const res = await rpc('note_add', { content, tag, pinned: false, source: isPin ? 'pin-widget' : 'ui' });
          if (res?.ok && res.note) {
            if (ta) ta.value = '';
            if (tagInp) tagInp.value = '';
            if (isPin) {
              state.pinDraftContent = '';
              state.pinDraftTag = '';
              state.pinTagDropOpen = false;
            } else {
              state.noteDraftContent = '';
              state.noteDraftTag = '';
              state.tagDropOpen = false;
            }
            saveDrafts();
            showToast('已存入思维行囊');
            await refreshNotes();
          }
          return;
        }
        if (action === 'note-start') {
          const n = state.notes.find((x) => x.id === id);
          if (!n) return;
          const title = (n.tag ? `${n.tag}：` : '') + n.content.replace(/\s+/g, ' ').slice(0, 14);
          const prompt = `从思维行囊带入以下便签内容，请围绕它帮我展开处理：\n\n${n.content}`;
          await launchNewSession({ title, prompt, noteId: n.id, lockKey: `note:${n.id}` });
          return;
        }
        if (action === 'note-copy') {
          state.openCardMenuId = '';
          state.openCardMenuUp = false;
          state.confirmingDeleteNoteId = '';
          const n = state.notes.find((x) => x.id === id);
          if (n && navigator.clipboard) navigator.clipboard.writeText(n.content).then(() => showToast('已复制便签内容')).catch(() => {});
          render();
          return;
        }
        if (action === 'note-pin') {
          state.openCardMenuId = '';
          state.openCardMenuUp = false;
          state.confirmingDeleteNoteId = '';
          const n = state.notes.find((x) => x.id === id);
          if (n) { await rpc('note_update', { id, pinned: !n.pinned }); await refreshNotes(); }
          return;
        }
        if (action === 'note-archive') {
          state.openCardMenuId = '';
          state.openCardMenuUp = false;
          state.confirmingDeleteNoteId = '';
          const n = state.notes.find((x) => x.id === id);
          if (n) { await rpc('note_update', { id, status: n.status === 'archived' ? 'active' : 'archived' }); await refreshNotes(); }
          return;
        }
        if (action === 'note-delete-ask') {
          e.stopPropagation();
          state.confirmingDeleteNoteId = id;
          render();
          return;
        }
        if (action === 'note-delete-cancel') {
          e.stopPropagation();
          state.confirmingDeleteNoteId = '';
          render();
          return;
        }
        if (action === 'note-delete-confirm') {
          e.stopPropagation();
          state.openCardMenuId = '';
          state.openCardMenuUp = false;
          state.confirmingDeleteNoteId = '';
          await rpc('note_delete', { id });
          showToast('已删除便签');
          await refreshNotes();
          return;
        }
        if (action === 'digest-notes') {
          if (state.digestSubmitting) return;
          const allActive = state.notes.filter((n) => n.status === 'active');
          if (!allActive.length) { showToast('当前没有待整理的灵感碎片'); return; }
          const todayActive = allActive.filter((n) => isTodayIso(n.updated_at || n.created_at));
          if (!todayActive.length) {
            state.digestFallbackPrompt = true;
            render();
            showToast('逻辑今日暂无新增灵感，可选择整理全部活跃便签');
            return;
          }
          await runDigestNotes(todayActive, '今天');
          return;
        }
        if (action === 'digest-notes-all') {
          const allActive = state.notes.filter((n) => n.status === 'active');
          await runDigestNotes(allActive, '当前全部活跃');
          return;
        }
        if (action === 'digest-prompt-close') {
          state.digestFallbackPrompt = false;
          render();
          return;
        }
        if (action === 'digest-batch-dismiss') {
          state.lastDigestedIds = [];
          render();
          return;
        }
        if (action === 'local-search-scope') {
          state.localSearchScope = target.dataset.scope || 'all';
          if (state.sessionQuery.trim()) await runDshLocalSearchNow();
          else patchSessionList();
          return;
        }
        if (action === 'local-search-reindex') {
          if (state.localSearchReindexing) return;
          state.localSearchReindexing = true;
          showToast('正在增量刷新本地索引…');
          try {
            const res = await rpc('local_search_reindex', {}).catch(() => ({ ok: false }));
            if (res && res.ok) {
              const st = res.stats || {};
              showToast(`索引已刷新：共 ${st.total_count ?? 0} 条（${res.elapsed_ms ?? 0} ms）`);
              if (state.sessionQuery.trim()) await runDshLocalSearchNow();
            } else {
              showToast((res && res.error) || '刷新索引失败');
            }
          } finally {
            state.localSearchReindexing = false;
          }
          return;
        }
        if (action === 'local-search-open') {
          const absPath = target.dataset.absPath || '';
          const recKind = target.dataset.recordKind || '';
          const recId = target.dataset.recordId || '';
          const title = target.dataset.title || '';
          const snippet = target.dataset.snippet || '';
          if (absPath) {
            const res = await rpc('reveal_file', { path: absPath }).catch(() => ({ ok: false }));
            if (res && res.ok) showToast(`已定位原文件：${title}`);
            else showToast((res && res.error) || '无法定位原文件');
          } else if (recKind === 'session' && recId) {
            await openSessionDetail(recId, { title, snippet });
          } else {
            showToast(`${title}：${snippet.slice(0, 80)}`);
          }
          return;
        }
        if (action === 'digest-archive-batch') {
          if (state.archivingDigested) return;
          const toArchive = state.lastDigestedIds.filter((nid) => state.notes.some((n) => n.id === nid && n.status === 'active'));
          if (!toArchive.length) { state.lastDigestedIds = []; render(); return; }
          state.archivingDigested = true;
          render();
          try {
            await Promise.all(toArchive.map((nid) => rpc('note_update', { id: nid, status: 'archived' })));
            state.lastDigestedIds = [];
            showToast(`已归档本次整理的 ${toArchive.length} 条便签`);
            await refreshNotes();
          } finally {
            state.archivingDigested = false;
            render();
          }
          return;
        }
      };

      bindSessionCardLongPress();

      const sSearch = root.querySelector('[data-input="session-search"]');
      if (sSearch) {
        let composing = false;
        sSearch.addEventListener('compositionstart', () => { composing = true; });
        sSearch.addEventListener('compositionend', (e) => {
          composing = false;
          state.sessionQuery = e.target.value;
          patchSessionList();
          scheduleDshLocalSearch();
        });
        sSearch.oninput = (e) => {
          if (composing || e.isComposing) return;
          state.sessionQuery = e.target.value;
          patchSessionList();
          scheduleDshLocalSearch();
        };
      }
      const nSearch = root.querySelector('[data-input="note-search"]');
      if (nSearch) {
        let composing = false;
        nSearch.addEventListener('compositionstart', () => { composing = true; });
        nSearch.addEventListener('compositionend', (e) => {
          composing = false;
          state.noteQuery = e.target.value;
          patchNoteList();
        });
        nSearch.oninput = (e) => {
          if (composing || e.isComposing) return;
          state.noteQuery = e.target.value;
          patchNoteList();
        };
      }
      const carryNew = root.querySelector('[data-input="carry-new"]');
      if (carryNew) {
        carryNew.onkeydown = async (e) => {
          if (e.key === 'Enter' && !e.isComposing && e.target.value.trim()) {
            const title = e.target.value.trim();
            e.target.value = '';
            await rpc('carryover_add', { title });
            await refreshCarryovers();
          }
        };
      }
      const carryEditInp = root.querySelector('[data-input="carry-edit-title"]');
      if (carryEditInp) {
        carryEditInp.oninput = (e) => { state.editCarryDraft = e.target.value; };
        carryEditInp.onkeydown = (e) => {
          if (e.key === 'Enter' && !e.isComposing) {
            const btn = root.querySelector('[data-action="carry-edit-save"]');
            if (btn) btn.click();
          }
        };
      }
      const noteTagInp = root.querySelector('[data-input="note-tag"]');
      if (noteTagInp) {
        noteTagInp.onfocus = () => setTagDropOpen('main', true);
        noteTagInp.onclick = (e) => { e.stopPropagation(); setTagDropOpen('main', true); };
        noteTagInp.oninput = (e) => {
          state.noteDraftTag = e.target.value;
          saveDrafts();
        };
      }
      const pinTagInp = root.querySelector('[data-input="pin-note-tag"]');
      if (pinTagInp) {
        pinTagInp.onfocus = () => setTagDropOpen('pin', true);
        pinTagInp.onclick = (e) => { e.stopPropagation(); setTagDropOpen('pin', true); };
        pinTagInp.oninput = (e) => {
          state.pinDraftTag = e.target.value;
          saveDrafts();
        };
      }
      const noteTa = root.querySelector('[data-input="note-content"]');
      if (noteTa) {
        noteTa.oninput = (e) => {
          state.noteDraftContent = e.target.value;
          saveDrafts();
        };
        noteTa.onkeydown = (e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            const btn = root.querySelector('[data-action="note-save"]');
            if (btn) btn.click();
          }
        };
      }
      const pinTa = root.querySelector('[data-input="pin-note-content"]');
      if (pinTa) {
        pinTa.oninput = (e) => {
          state.pinDraftContent = e.target.value;
          saveDrafts();
        };
        pinTa.onkeydown = (e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            const btn = root.querySelector('[data-action="pin-note-save"]');
            if (btn) btn.click();
          }
        };
      }
      const editTa = root.querySelector('[data-input="edit-note-content"]');
      if (editTa) {
        editTa.oninput = (e) => { state.editNoteDraft = e.target.value; };
        editTa.onkeydown = (e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            const btn = root.querySelector('[data-action="note-edit-save"]');
            if (btn) btn.click();
          }
        };
      }
      const editTagInp = root.querySelector('[data-input="edit-note-tag"]');
      if (editTagInp) {
        editTagInp.onfocus = () => setTagDropOpen('edit', true);
        editTagInp.onclick = (e) => { e.stopPropagation(); setTagDropOpen('edit', true); };
        editTagInp.oninput = (e) => { state.editNoteTag = e.target.value; };
      }
      const hfTa = root.querySelector('[data-input="handoff-focus"]');
      if (hfTa) {
        hfTa.oninput = (e) => { state.handoffFocus = e.target.value; saveDrafts(); };
        hfTa.onkeydown = (e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            const btn = root.querySelector('[data-action="handoff-submit"]');
            if (btn) btn.click();
          }
        };
      }
      const hfTi = root.querySelector('[data-input="handoff-title"]');
      if (hfTi) hfTi.oninput = (e) => { state.handoffTitle = e.target.value; saveDrafts(); };
      const renInp = root.querySelector('[data-input="rename-draft"]');
      if (renInp) {
        renInp.oninput = (e) => { state.renameDraft = e.target.value; };
        renInp.onkeydown = (e) => {
          if (e.key === 'Enter' && !e.isComposing) {
            const btn = root.querySelector('[data-action="rename-save"]');
            if (btn) btn.click();
          }
        };
      }
    }

    function handleEscape() {
      if (!state.open && !standalone) return false;
      // 层级 1：下拉菜单、标签面板、删除或批量操作确认态
      if (state.tagDropOpen || state.editTagDropOpen || state.pinTagDropOpen) {
        if (state.tagDropOpen) setTagDropOpen('main', false);
        if (state.editTagDropOpen) setTagDropOpen('edit', false);
        if (state.pinTagDropOpen) setTagDropOpen('pin', false);
        return true;
      }
      if (state.settingsOpen || state.skinMenuOpen || state.openCardMenuId || state.confirmingDeleteNoteId || state.confirmingAction || state.digestFallbackPrompt) {
        state.settingsOpen = false;
        state.skinMenuOpen = false;
        state.skinDrop = '';
        state.openCardMenuId = '';
        state.openCardMenuUp = false;
        state.confirmingDeleteNoteId = '';
        state.confirmingAction = '';
        state.digestFallbackPrompt = false;
        render();
        return true;
      }
      // 层级 2：行内编辑便签 / 行内编辑待办 / 详情页会话改名
      if (state.editingNoteId) {
        state.editingNoteId = '';
        state.editTagDropOpen = false;
        render();
        return true;
      }
      if (state.editingCarryId) {
        state.editingCarryId = '';
        state.editCarryDraft = '';
        render();
        return true;
      }
      if (state.renamingInDetail) {
        state.renamingInDetail = false;
        render();
        return true;
      }
      // 层级 3：Handoff 汇总页 / 会话详情页 / 多选模式
      if (state.handoffModalOpen) {
        state.handoffModalOpen = false;
        render();
        return true;
      }
      if (state.selectedSessionId) {
        state.selectedSessionId = '';
        state.selectedDetail = null;
        render();
        return true;
      }
      if (state.selectMode) {
        state.selectMode = false;
        state.selectedIds = [];
        render();
        return true;
      }
      // 层级 4：关闭主浮窗
      if (!standalone && state.open) {
        close();
        return true;
      }
      return false;
    }

    if (standalone) {
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && handleEscape()) {
          e.preventDefault();
        }
      });
    }

    function open() {
      state.geom = {
        ...state.geom,
        x: null,
        y: null,
        w: null,
        h: null,
        manualH: false,
      };
      state.open = true;
      render();
      if (onOpenChange) onOpenChange(true);
      refreshAll();
    }

    function close() {
      if (standalone) return;
      finishResize?.();
      state.open = false;
      state.settingsOpen = false;
      state.skinMenuOpen = false;
      state.skinDrop = '';
      if (window.__mindPack?.close) window.__mindPack.close();
      if (window.__praiseMe?.close) window.__praiseMe.close();
      render();
      if (onOpenChange) onOpenChange(false);
    }

    function toggle() { if (state.open) close(); else open(); }
    function containsTarget(target) {
      return root.contains(target) && Boolean(target.closest?.('[data-shell], [data-pin-widget], .dsh-toast'));
    }

    function onPackCounts(ev) {
      const cnt = Number(ev?.detail?.active_notes || 0);
      state.counts.active_notes = cnt;
      const badge = root.querySelector('[data-mp-badge]');
      if (badge) {
        badge.textContent = cnt > 0 ? String(cnt) : '';
        badge.hidden = cnt <= 0;
      }
    }
    window.addEventListener('mind-pack:counts', onPackCounts);

    let lastAutoRefreshAt = 0;
    function autoRefreshOnResume() {
      if (!state.open || state.loading) return;
      const now = Date.now();
      if (now - lastAutoRefreshAt < 3000) return;
      lastAutoRefreshAt = now;
      refreshAll();
    }
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') autoRefreshOnResume();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', autoRefreshOnResume);

    render();
    if (standalone) refreshAll();

    return {
      open,
      close,
      toggle,
      isOpen: () => state.open,
      isPinned: () => Boolean(state.pinWidget.pinned),
      refresh: refreshAll,
      refreshNotes,
      refreshCarryovers,
      refreshSessions,
      onExternalEvent,
      onProgress: updateRenameProgress,
      handleEscape,
      containsTarget,
      syncHostTheme: (skin) => {
        state.hostTheme = skin === 'night' ? 'night' : 'her';
        if (window.HarnessThemeBus) window.HarnessThemeBus.setHostDarkHint(skin === 'night');
        applySkin();
      },
      syncTheme,
      destroy: () => {
        state.open = false;
        if (unsubThemeBus) { try { unsubThemeBus(); } catch {} unsubThemeBus = null; }
        clearTimeout(sseDebounceTimer);
        if (state.localSearchTimer) {
          clearTimeout(state.localSearchTimer);
          state.localSearchTimer = null;
        }
        window.removeEventListener('mind-pack:counts', onPackCounts);
        window.removeEventListener('focus', autoRefreshOnResume);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pointerdown', startResize, true);
        window.removeEventListener('mousedown', startResize, true);
        finishResize?.();
        window.removeEventListener(PALETTE_EVENT, onGlobalPaletteChange);
        window.removeEventListener('storage', onStoragePaletteChange);
      },
    };
  }

  global.createSessionHubUI = createSessionHubUI;
})(window);
