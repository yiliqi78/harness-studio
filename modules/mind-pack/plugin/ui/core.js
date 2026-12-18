/* Mind Pack（思维行囊）独立可挂载悬浮 UI — Harness UI 视觉规范 */
(function (global) {
  'use strict';

  const GEOM_KEY = 'mp-window-geom-v2';
  const PIN_KEY = 'mp-pin-widget-v1';
  const TAG_COLORS_KEY = 'dsh-tag-colors-v1';
  const DRAFT_KEY = 'mp-drafts-v1';
  const PALETTE_KEY = 'harness_ui_palette_v1';

  const PALETTE_OPTIONS = [
    { id: 'auto', label: '自动（跟随宿主）' },
    { id: 'her', label: '素白' },
    { id: 'spring', label: '春带彩' },
    { id: 'night', label: '暗夜' },
  ];

  // 严格按 Harness UI 分类色顺序取用（紫、绿、黄、蓝、红）
  const TAG_TONES = [
    '--tone-violet',
    '--tone-jade',
    '--tone-amber',
    '--tone-azure',
    '--tone-rose',
  ];

  // 预置 7 位插件角色标签（与全局规则双 @ 唤醒表一致）
  const PRESET_ROLE_TAGS = [
    '系统中控',
    '角色管理',
    'CEO中控',
    '任务管理',
    'Tiny Inbox',
    '思维行囊',
    '超级小熊',
  ];
  const PRESET_ROLE_TAG_SET = new Set(PRESET_ROLE_TAGS);

  function resolveRoleWakePrefix(tag) {
    const t = String(tag || '').trim();
    if (!t || !PRESET_ROLE_TAG_SET.has(t)) return '';
    return `@@${t}`;
  }

  function buildLaunchPrompt(note) {
    const content = String(note?.content || '');
    const base = `从思维行囊带入以下便签内容，请围绕它帮我展开处理：\n\n${content}`;
    const wake = resolveRoleWakePrefix(note?.tag);
    if (!wake || /^\s*@@/.test(content)) return base;
    return `${wake}\n${base}`;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function relTime(ts) {
    if (!ts) return '';
    const ms = ts > 1e12 ? ts : ts * 1000;
    const diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diff < 60) return '刚刚';
    if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }

  function isTodayTs(ts) {
    if (!ts) return false;
    const ms = ts > 1e12 ? ts : ts * 1000;
    const SHIFT = 6 * 3600 * 1000;
    const d = new Date(ms - SHIFT);
    const now = new Date(Date.now() - SHIFT);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  }

  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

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
    if (global.HarnessUI && typeof global.HarnessUI.mountHelpers === 'function') {
      global.HarnessUI.mountHelpers(scope);
      return;
    }
    try { if (global.HIcons && typeof global.HIcons.mount === 'function') global.HIcons.mount(scope); } catch {}
    try { if (global.HKnot && typeof global.HKnot.mount === 'function') global.HKnot.mount(scope); } catch {}
    try { if (global.HLively && typeof global.HLively.mount === 'function') global.HLively.mount(scope); } catch {}
  }

  const MODULE_ID = 'mind-pack';

  function createMindPackUI(opts) {
    const { mount, rpc, onNavigate = null, onCountsChange = null } = opts;

    const savedGeom = loadJson(GEOM_KEY, { x: null, y: null, w: 408, h: 620, userDragged: false });
    const savedPin = loadJson(PIN_KEY, { pinned: false, collapsed: true, x: null, y: 76 });
    const savedTagColors = loadJson(TAG_COLORS_KEY, {});
    const savedDrafts = loadJson(DRAFT_KEY, { content: '', tag: '', pinContent: '', pinTag: '' });
    const initPref = (() => {
      try { return normalizePalettePref(localStorage.getItem(PALETTE_KEY) || 'auto'); } catch { return 'auto'; }
    })();

    const state = {
      open: false,
      notes: [],
      counts: { active_notes: 0, pinned_notes: 0, today_notes: 0, archived_notes: 0 },
      filter: 'active',
      query: '',
      draftContent: String(savedDrafts.content || ''),
      draftTag: String(savedDrafts.tag || ''),
      pinDraftContent: String(savedDrafts.pinContent || ''),
      pinDraftTag: String(savedDrafts.pinTag || ''),
      paletteMenuOpen: false,
      skinDrop: '',
      tagDropOpen: false,
      editTagDropOpen: false,
      pinTagDropOpen: false,
      tagColors: savedTagColors,
      editingId: '',
      editDraft: '',
      editTag: '',
      openMenuId: '',
      openMenuUp: false,
      confirmDelId: '',
      launchingId: '',
      digestSubmitting: false,
      digestFallbackPrompt: false,
      suppressClickUntil: 0,
      geom: savedGeom,
      pinWidget: savedPin,
      palettePref: initPref,
      palette: resolvePaletteFromPref(initPref),
    };

    const root = document.createElement('div');
    root.className = 'h-root mp-root';
    root.setAttribute('data-palette', state.palette);
    mount.appendChild(root);

    function saveDrafts() {
      saveJson(DRAFT_KEY, {
        content: state.draftContent || '',
        tag: state.draftTag || '',
        pinContent: state.pinDraftContent || '',
        pinTag: state.pinDraftTag || '',
      });
    }

    function applyPaletteToDom() {
      const shell = root.querySelector('[data-shell]');
      const pinEl = root.querySelector('[data-pin-widget]');
      if (global.HarnessThemeBus) {
        const eff = global.HarnessThemeBus.applyToElements([root, shell, pinEl], MODULE_ID);
        state.palette = eff.legacyPalette;
        return;
      }
      root.setAttribute('data-palette', state.palette);
      if (shell) shell.setAttribute('data-palette', state.palette);
      if (pinEl) pinEl.setAttribute('data-palette', state.palette);
    }

    function syncTheme() {
      applyPaletteToDom();
      if (state.paletteMenuOpen) render();
    }

    function setPalette(pref, resolved) {
      if (global.HarnessThemeBus) {
        syncTheme();
        return;
      }
      const nextPref = normalizePalettePref(pref || state.palettePref);
      const nextResolved = (resolved === 'her' || resolved === 'spring' || resolved === 'night')
        ? resolved
        : resolvePaletteFromPref(nextPref);
      const changed = state.palettePref !== nextPref || state.palette !== nextResolved;
      state.palettePref = nextPref;
      state.palette = nextResolved;
      applyPaletteToDom();
      if (changed && state.paletteMenuOpen) render();
    }

    function selectPalette(pref) {
      if (global.HarnessThemeBus) {
        global.HarnessThemeBus.setModuleOverride(MODULE_ID, { family: 'suite', variant: normalizePalettePref(pref) });
        state.paletteMenuOpen = false;
        state.skinDrop = '';
        applyPaletteToDom();
        render();
        return;
      }
      const nextPref = normalizePalettePref(pref);
      const nextResolved = resolvePaletteFromPref(nextPref);
      try { localStorage.setItem(PALETTE_KEY, nextPref); } catch {}
      state.palettePref = nextPref;
      state.palette = nextResolved;
      state.paletteMenuOpen = false;
      applyPaletteToDom();
      render();
      try {
        window.dispatchEvent(new CustomEvent('harness:palette-change', {
          detail: { palette: nextPref, resolved: nextResolved, source: 'mind-pack' },
        }));
      } catch {}
    }

    // 兼容旧版 setSkin 调用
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

    let toastTimer = null;
    function showToast(msg, actionOpt = null) {
      let wrap = root.querySelector('.mp-toast-wrap');
      if (!wrap) {
        wrap = document.createElement('div');
        wrap.className = 'mp-toast-wrap';
        root.appendChild(wrap);
      }
      wrap.replaceChildren();
      const toast = document.createElement('div');
      toast.className = 'h-toast';
      const txt = document.createElement('span');
      txt.textContent = msg;
      toast.appendChild(txt);
      if (actionOpt && actionOpt.label && typeof actionOpt.onClick === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mp-toast-act';
        btn.textContent = actionOpt.label;
        btn.onclick = (ev) => {
          ev.stopPropagation();
          clearTimeout(toastTimer);
          wrap.classList.remove('show', 'has-action');
          actionOpt.onClick();
        };
        toast.appendChild(btn);
        wrap.classList.add('has-action');
      } else {
        wrap.classList.remove('has-action');
      }
      wrap.appendChild(toast);
      wrap.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => wrap.classList.remove('show', 'has-action'), actionOpt ? 4500 : 2200);
    }

    function getTagToneStyle(tag) {
      const t = String(tag || '').trim();
      if (!t) return '';
      let idx = state.tagColors[t];
      if (typeof idx !== 'number' || idx < 0) {
        const presetIdx = PRESET_ROLE_TAGS.indexOf(t);
        if (presetIdx >= 0) {
          idx = presetIdx % TAG_TONES.length;
        } else {
          idx = Math.floor(Math.random() * TAG_TONES.length);
          state.tagColors[t] = idx;
          saveJson(TAG_COLORS_KEY, state.tagColors);
        }
      }
      const toneVar = TAG_TONES[idx % TAG_TONES.length];
      return `--tone:var(${toneVar})`;
    }

    function customTags() {
      const set = new Set();
      for (const k of Object.keys(state.tagColors || {})) {
        const t = String(k || '').trim();
        if (t && !PRESET_ROLE_TAG_SET.has(t)) set.add(t);
      }
      for (const n of state.notes) {
        const t = String(n.tag || '').trim();
        if (t && !PRESET_ROLE_TAG_SET.has(t)) set.add(t);
      }
      return Array.from(set).slice(0, 24);
    }

    function renderTagDropItemsHtml(curTag, pickAction) {
      const customs = customTags();
      const renderBtn = (tg, title = '') => `
        <button type="button" class="mp-tag-pick-btn mp-tone-pill" style="${getTagToneStyle(tg)}" data-action="${pickAction}" data-tag="${esc(tg)}"${title ? ` data-tip="${esc(title)}"` : ''}>${esc(tg)}</button>
      `;
      return `
        <div class="mp-tag-group">
          <div class="mp-tag-group-hd">插件角色 · 一键新会话自动 @@</div>
          <div class="mp-tag-group-list">
            ${PRESET_ROLE_TAGS.map((tg) => renderBtn(tg, `选择后一键新会话自动唤醒 @@${tg}`)).join('')}
          </div>
        </div>
        ${customs.length > 0 ? `
          <div class="mp-tag-group">
            <div class="mp-tag-group-hd">自定义标签</div>
            <div class="mp-tag-group-list">
              ${customs.map((tg) => renderBtn(tg)).join('')}
            </div>
          </div>
        ` : ''}
        ${curTag ? `<div class="mp-tag-group-foot"><button type="button" class="mp-tag-pick-btn mp-tone-neutral" data-action="${pickAction}" data-tag="">清空标签</button></div>` : ''}
      `;
    }

    function renderPaletteMenuHtml() {
      if (!state.paletteMenuOpen) return '';
      if (global.HarnessThemeBus && typeof global.HarnessThemeBus.renderModuleSkinPicker === 'function') {
        return `
          <div class="h-menu h-glass h-glass--pop mp-palette-menu" role="menu" style="min-width:244px;padding:10px;">
            ${global.HarnessThemeBus.renderModuleSkinPicker(MODULE_ID, state.skinDrop)}
          </div>
        `;
      }
      return `
        <div class="h-menu h-glass h-glass--pop mp-palette-menu" role="menu">
          <div class="h-menu__cap">界面皮肤</div>
          ${PALETTE_OPTIONS.map((opt) => {
            const on = state.palettePref === opt.id;
            return `
              <button type="button" class="h-menu__item mp-palette-item" role="menuitemradio" aria-checked="${on ? 'true' : 'false'}" data-action="palette-set" data-palette-id="${opt.id}">
                <span>${opt.label}</span>
                ${on ? '<span class="mp-palette-check"><i class="h-i" data-i="ok" data-s="14"></i></span>' : ''}
              </button>
            `;
          }).join('')}
        </div>
      `;
    }

    function resolveGeom(anchorRect = null, hostRect = null) {
      if (global.HarnessLayout && typeof global.HarnessLayout.resolveWidgetGeom === 'function') {
        return global.HarnessLayout.resolveWidgetGeom(MODULE_ID, {
          saved: state.geom,
          anchorRect,
          hostRect,
          defaultW: 408,
          minW: 340,
          maxW: 540,
          minH: 300,
          minAutoH: 240,
          maxAutoH: Math.min(620, (window.innerHeight || 800) - 36),
          autoHeight: true,
        });
      }
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const w = clamp(Number(state.geom.w) || 408, 340, Math.min(540, vw - 24));
      const defaultH = hostRect && hostRect.height > 200
        ? Math.round(clamp(hostRect.height * 0.78, 460, vh - 108))
        : Math.round(clamp(vh * 0.76, 460, vh - 108));
      const manualH = Boolean(state.geom.manualH && state.geom.h);
      const h = clamp(manualH ? Number(state.geom.h) : defaultH, 300, vh - 28);
      let x = state.geom.userDragged ? state.geom.x : null;
      let y = state.geom.userDragged ? state.geom.y : null;
      if (x == null || y == null) {
        if (hostRect && hostRect.right > 0) {
          x = Math.round(hostRect.right + 10);
          y = Math.round(hostRect.top);
          if (x + w > vw - 12) x = Math.max(12, vw - w - 12);
        } else if (anchorRect && anchorRect.right > 0) {
          x = Math.round(anchorRect.right + 14);
          y = Math.round(Math.max(18, anchorRect.top - 10));
          if (x + w > vw - 12) x = Math.max(12, vw - w - 12);
        } else {
          x = vw - w - 20;
          y = 18;
        }
      }
      x = clamp(Number(x), 12, Math.max(12, vw - w - 12));
      y = clamp(Number(y), 12, Math.max(12, vh - (manualH ? h : 240) - 12));
      const maxH = Math.max(240, vh - y - 12);
      return { x, y, w, h, maxH, minAutoH: Math.min(240, maxH), autoHeight: !manualH, manualH };
    }

    function resolvePinPos() {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const w = state.pinWidget.collapsed ? 52 : 332;
      const h = state.pinWidget.collapsed ? 52 : 360;
      const x = state.pinWidget.x == null ? Math.max(16, vw - w - 20) : clamp(Number(state.pinWidget.x), 12, Math.max(12, vw - w - 12));
      const y = clamp(Number(state.pinWidget.y ?? 76), 12, Math.max(12, vh - Math.min(h, 80)));
      return { x, y };
    }

    function applyGeomStyles() {
      const shell = root.querySelector('[data-shell]');
      if (shell) {
        const g = resolveGeom();
        if (global.HarnessLayout && typeof global.HarnessLayout.applyAdaptiveGeom === 'function') {
          global.HarnessLayout.applyAdaptiveGeom(shell, g);
        } else {
          shell.style.left = `${g.x}px`;
          shell.style.top = `${g.y}px`;
          shell.style.width = `${g.w}px`;
          shell.style.height = g.autoHeight ? 'auto' : `${g.h}px`;
          if (g.maxH) shell.style.maxHeight = `${g.maxH}px`;
        }
      }
      const pinEl = root.querySelector('[data-pin-widget]');
      if (pinEl) {
        const pos = resolvePinPos();
        pinEl.style.left = `${pos.x}px`;
        pinEl.style.top = `${pos.y}px`;
      }
    }

    async function refreshNotes() {
      const res = await rpc('notes_list', { status: 'all' }).catch(() => ({ ok: false }));
      if (res?.ok && Array.isArray(res.notes)) state.notes = res.notes;
      if (res?.counts) {
        state.counts = res.counts;
        if (onCountsChange) onCountsChange(state.counts);
      }
      render();
    }

    function filteredNotes() {
      const q = state.query.trim().toLowerCase();
      return state.notes.filter((n) => {
        if (state.filter === 'active' && n.status !== 'active') return false;
        if (state.filter === 'pinned' && (n.status !== 'active' || !n.pinned)) return false;
        if (state.filter === 'archived' && n.status !== 'archived') return false;
        if (q && !`${n.content} ${n.tag}`.toLowerCase().includes(q)) return false;
        return true;
      });
    }

    function setTagDropOpen(kind, isOpen) {
      if (kind === 'main') state.tagDropOpen = Boolean(isOpen);
      else if (kind === 'edit') state.editTagDropOpen = Boolean(isOpen);
      else if (kind === 'pin') state.pinTagDropOpen = Boolean(isOpen);
      const drop = root.querySelector(`[data-tag-drop="${kind}"]`);
      if (drop) {
        if (isOpen) {
          const curVal = kind === 'main' ? state.draftTag : (kind === 'edit' ? state.editTag : state.pinDraftTag);
          const pickAct = kind === 'main' ? 'tag-pick' : (kind === 'edit' ? 'edit-tag-pick' : 'pin-tag-pick');
          window.HarnessUI.renderInto(drop, renderTagDropItemsHtml(curVal, pickAct));
          drop.removeAttribute('hidden');
        } else {
          drop.setAttribute('hidden', '');
        }
      }
    }

    async function launchFromNote(note) {
      if (!note || state.launchingId) return;
      state.launchingId = note.id;
      render();
      showToast('正在创建新会话…');
      try {
        const title = (note.tag ? `${note.tag}：` : '') + note.content.replace(/\s+/g, ' ').slice(0, 14);
        const prompt = buildLaunchPrompt(note);
        const res = await rpc('start_conversation', { title, prompt });
        if (!res?.ok || !res.conversation_id) {
          showToast(res?.error || '创建新会话失败');
          return;
        }
        if (window.__praiseMe?.trackSession) {
          window.__praiseMe.trackSession({
            pluginId: 'mind-pack',
            conversationId: res.conversation_id,
            featureName: note.tag ? `思维行囊 · ${note.tag}` : '思维行囊一键新会话',
            intent: title,
          });
        }
        const autoArchive = !note.pinned && note.status === 'active';
        const patch = { linked_conversation_id: res.conversation_id };
        if (autoArchive) patch.status = 'archived';
        await rpc('note_update', Object.assign({ id: note.id }, patch));
        await refreshNotes();

        if (autoArchive) {
          const nid = note.id;
          showToast('已开启新会话并自动归档', {
            label: '撤销归档',
            onClick: async () => {
              await rpc('note_update', { id: nid, status: 'active' });
              showToast('已恢复到活跃行囊');
              await refreshNotes();
            },
          });
        } else {
          showToast(note.pinned ? '已开启新会话（置顶模板已保留）' : '已开启新会话');
        }
        if (typeof onNavigate === 'function') {
          setTimeout(() => onNavigate(res.conversation_id), 650);
        }
      } finally {
        state.launchingId = '';
        render();
      }
    }

    async function runDigest(targetNotes, scopeLabel) {
      if (state.digestSubmitting || !targetNotes.length) return;
      state.digestSubmitting = true;
      state.digestFallbackPrompt = false;
      render();
      const listText = targetNotes.map((n, i) => `${i + 1}. ${n.tag ? `[${n.tag}] ` : ''}${n.content}`).join('\n');
      const prompt = `以下是${scopeLabel}「思维行囊」里记录的 ${targetNotes.length} 条灵感碎片，请按「值得沉淀的规则或方法论」「可推进的项目想法」「备忘参考」三类归纳清楚，并给出后续落位建议。\n\n${listText}`;
      showToast('正在打包整理灵感…');
      try {
        const res = await rpc('start_conversation', { title: '今日灵感整理', prompt });
        if (!res?.ok || !res.conversation_id) {
          showToast(res?.error || '提交失败，请稍后再试');
          return;
        }
        const toArchiveIds = targetNotes.filter((n) => !n.pinned && n.status === 'active').map((n) => n.id);
        if (toArchiveIds.length > 0) {
          await rpc('notes_archive_batch', { ids: toArchiveIds });
        }
        await refreshNotes();
        if (toArchiveIds.length > 0) {
          showToast(`已提交整理并自动归档 ${toArchiveIds.length} 条`, {
            label: '撤销归档',
            onClick: async () => {
              await Promise.all(toArchiveIds.map((nid) => rpc('note_update', { id: nid, status: 'active' })));
              showToast(`已恢复 ${toArchiveIds.length} 条便签`);
              await refreshNotes();
            },
          });
        } else {
          showToast('已提交整理（置顶模板已保留）');
        }
        if (typeof onNavigate === 'function') {
          setTimeout(() => onNavigate(res.conversation_id), 800);
        }
      } finally {
        state.digestSubmitting = false;
        render();
      }
    }

    function renderCardsHtml() {
      const list = filteredNotes();
      if (list.length === 0) {
        if (state.query.trim()) return `<div class="h-empty"><p class="h-empty__line">没有找到包含「${esc(state.query.trim())}」的便签。</p></div>`;
        if (state.filter === 'archived') return '<div class="h-empty"><p class="h-empty__line">暂无已归档便签。<br/>处理过的便签会自动归档到这里。</p></div>';
        if (state.filter === 'pinned') return '<div class="h-empty"><p class="h-empty__line">暂无置顶模板。<br/>置顶的常用话术在处理后不会自动归档。</p></div>';
        return '<div class="h-empty"><p class="h-empty__line">行囊里还是空的。<br/>随手记一条，处理完会自动归档保持清爽。</p></div>';
      }
      return list.map((n) => {
        const menuOpen = state.openMenuId === n.id;
        const confirmingDel = state.confirmDelId === n.id;
        return `
          <article class="h-card mp-note-card${menuOpen ? ' menu-open' : ''}">
            <div class="mp-note-meta">
              <div class="mp-ops">
                ${n.pinned ? '<span class="h-badge h-badge--info">置顶</span>' : ''}
                ${n.tag ? `<span class="h-badge mp-tone-pill" style="${getTagToneStyle(n.tag)}">${esc(n.tag)}</span>` : ''}
                ${n.client && n.client !== 'antigravity' ? `<span class="h-badge">${esc(n.client)}</span>` : ''}
              </div>
              <span class="mp-time">${esc(relTime(n.updated_at || n.created_at))}</span>
            </div>
            ${state.editingId === n.id ? `
              <div class="mp-edit">
                <textarea class="mp-edit-ta" data-input="edit-content">${esc(state.editDraft)}</textarea>
                <div class="mp-composer-foot">
                  <div class="mp-tag-picker">
                    <input class="mp-tag-input" type="text" value="${esc(state.editTag)}" placeholder="标签" data-input="edit-tag" />
                    <div class="h-glass h-glass--pop mp-tag-drop" data-tag-drop="edit" ${state.editTagDropOpen ? '' : 'hidden'}>
                      ${renderTagDropItemsHtml(state.editTag, 'edit-tag-pick')}
                    </div>
                  </div>
                  <div class="mp-ops">
                    <button type="button" class="h-btn h-btn--ghost h-btn--sm" data-action="edit-cancel">取消</button>
                    <button type="button" class="h-btn h-btn--ink h-btn--sm" data-action="edit-save" data-id="${esc(n.id)}">保存</button>
                  </div>
                </div>
              </div>
            ` : `
              <div class="mp-body">${esc(n.content)}</div>
              <div class="mp-actions">
                <div class="mp-ops">
                  <button type="button" class="h-btn h-btn--ink h-btn--sm" data-action="note-start" data-id="${esc(n.id)}" ${state.launchingId ? 'disabled' : ''}>${state.launchingId === n.id ? '创建中…' : '一键新会话'}</button>
                  ${n.linked_conversation_id ? `<button type="button" class="h-btn h-btn--soft h-btn--sm" data-action="open-conv" data-id="${esc(n.linked_conversation_id)}">去会话</button>` : ''}
                </div>
                <div class="mp-ops">
                  <button type="button" class="h-btn h-btn--ghost h-btn--sm" data-action="edit-open" data-id="${esc(n.id)}">编辑</button>
                  <div class="mp-menu-wrap">
                    <button type="button" class="h-ibtn h-ibtn--ghost h-ibtn--sm" data-action="menu-toggle" data-id="${esc(n.id)}" aria-label="更多操作"><i class="h-i" data-i="more" data-s="14"></i></button>
                    ${menuOpen ? `
                      <div class="h-menu h-glass h-glass--pop mp-menu-pop${state.openMenuUp ? ' up' : ''}">
                        <button type="button" class="h-menu__item" data-action="note-copy" data-id="${esc(n.id)}"><i class="h-i" data-i="copy" data-s="14"></i>复制</button>
                        <button type="button" class="h-menu__item" data-action="note-pin" data-id="${esc(n.id)}"><i class="h-i" data-i="pin" data-s="14"></i>${n.pinned ? '取消置顶' : '置顶'}</button>
                        <button type="button" class="h-menu__item" data-action="note-archive" data-id="${esc(n.id)}"><i class="h-i" data-i="keep" data-s="14"></i>${n.status === 'archived' ? '恢复' : '归档'}</button>
                        <div class="h-menu__sep"></div>
                        ${confirmingDel ? `
                          <div class="mp-menu-confirm">
                            <button type="button" class="h-btn h-btn--danger h-btn--sm" data-action="del-confirm" data-id="${esc(n.id)}">确认删</button>
                            <button type="button" class="h-btn h-btn--ghost h-btn--sm" data-action="del-cancel">取消</button>
                          </div>
                        ` : `<button type="button" class="h-menu__item is-danger" data-action="del-ask" data-id="${esc(n.id)}"><i class="h-i" data-i="trash" data-s="14"></i>删除</button>`}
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

    function renderPinWidget() {
      if (!state.pinWidget.pinned) return '';
      const activeNotes = state.notes.filter((n) => n.status === 'active');
      const overflowCount = Math.max(0, activeNotes.length - 8);
      if (state.pinWidget.collapsed) {
        return `
          <aside class="h-glass mp-pin-widget mp-pin-orb" data-pin-widget data-pin-drag data-palette="${state.palette}">
            <button type="button" class="mp-pin-orb-btn" data-action="pin-collapse" data-tip="点击展开思维行囊（按住可拖动）" aria-label="展开思维行囊">
              <i class="h-i" data-i="pack" data-s="22"></i>
              ${activeNotes.length > 0 ? `<span class="h-n">${activeNotes.length}</span>` : ''}
            </button>
          </aside>
        `;
      }
      return `
        <aside class="h-root h-glass h-glass--shell h-panel mp-pin-widget mp-pin-card" data-pin-widget data-palette="${state.palette}">
          <header class="h-panel__bar mp-dragbar" data-pin-drag>
            <div class="h-panel__id">
              <button type="button" class="h-mark h-mark--plain mp-mark-btn" data-action="pin-collapse" data-tip="点击收起为圆形小背包" aria-label="收起为圆形小背包"><i class="h-i" data-i="pack" data-s="16"></i></button>
              <span class="h-panel__title">思维行囊</span>
              <span class="h-count">${activeNotes.length}</span>
            </div>
            <div class="h-panel__acts mp-head-acts">
              <button type="button" class="h-btn h-btn--ghost h-btn--sm" data-action="pin-open-main" data-tip="打开完整行囊">完整</button>
              <button type="button" class="h-ibtn h-ibtn--sm" data-action="toggle-pin" data-tip="取消悬浮钉住" aria-label="取消悬浮钉住"><i class="h-i" data-i="x" data-s="14"></i></button>
            </div>
          </header>
          <div class="mp-pin-body">
            <div class="mp-composer-wrap mp-composer-compact">
              <textarea class="mp-textarea mp-textarea-compact" placeholder="随手记一条灵感…（⌘+Enter 存）" data-input="pin-content">${esc(state.pinDraftContent)}</textarea>
              <div class="mp-composer-foot">
                <div class="mp-tag-picker">
                  <input class="mp-tag-input" type="text" value="${esc(state.pinDraftTag)}" placeholder="标签" data-input="pin-tag" />
                  <div class="h-glass h-glass--pop mp-tag-drop" data-tag-drop="pin" ${state.pinTagDropOpen ? '' : 'hidden'}>
                    ${renderTagDropItemsHtml(state.pinDraftTag, 'pin-tag-pick')}
                  </div>
                </div>
                <button type="button" class="h-btn h-btn--ink h-btn--sm" data-action="pin-save">存入</button>
              </div>
            </div>
            <div class="mp-pin-list">
              ${activeNotes.length === 0 ? '<div class="h-empty"><p class="h-empty__line">暂无活跃便签</p></div>' : activeNotes.slice(0, 8).map((n) => `
                <div class="h-card mp-note-card">
                  ${n.tag ? `<div><span class="h-badge mp-tone-pill" style="${getTagToneStyle(n.tag)}">${esc(n.tag)}</span></div>` : ''}
                  <div class="mp-body">${esc(n.content)}</div>
                  <div class="mp-actions">
                    <button type="button" class="h-btn h-btn--soft h-btn--sm" data-action="note-start" data-id="${esc(n.id)}" ${state.launchingId ? 'disabled' : ''}>${state.launchingId === n.id ? '创建中…' : '一键新会话'}</button>
                    <div class="mp-ops">
                      <button type="button" class="h-btn h-btn--ghost h-btn--sm" data-action="note-copy" data-id="${esc(n.id)}">复制</button>
                      <button type="button" class="h-btn h-btn--ghost h-btn--sm" data-action="note-archive" data-id="${esc(n.id)}">归档</button>
                    </div>
                  </div>
                </div>
              `).join('')}
              ${overflowCount > 0 ? `<button type="button" class="mp-pin-more" data-action="pin-open-main">还有 ${overflowCount} 条，打开完整行囊</button>` : ''}
            </div>
          </div>
        </aside>
      `;
    }

    function render() {
      const prevScroll = root.querySelector('.mp-scroll')?.scrollTop || 0;
      const prevToast = root.querySelector('.mp-toast-wrap');
      applyPaletteToDom();
      const activeCount = state.notes.filter((n) => n.status === 'active').length;

      window.HarnessUI.renderInto(root, `
        <div class="h-root h-glass h-glass--shell h-panel mp-shell" data-shell data-palette="${state.palette}" ${state.open ? '' : 'hidden'} role="dialog" aria-label="思维行囊">
          <header class="h-panel__bar mp-dragbar" data-drag data-tip="按住拖动，双击复位">
            <div class="h-panel__id">
              <span class="h-mark h-mark--plain"><i class="h-i" data-i="pack" data-s="16"></i></span>
              <span class="h-panel__title">思维行囊</span>
              <span class="h-count">${activeCount}</span>
            </div>
            <div class="h-panel__acts mp-head-acts">
              <button type="button" class="h-btn h-btn--soft h-btn--sm" data-action="digest" ${state.digestSubmitting ? 'disabled' : ''}>${state.digestSubmitting ? '整理中…' : '今日整理'}</button>
              <button type="button" class="h-ibtn h-ibtn--sm${state.pinWidget.pinned ? ' mp-pin-active' : ''}" aria-pressed="${state.pinWidget.pinned ? 'true' : 'false'}" data-action="toggle-pin" data-tip="${state.pinWidget.pinned ? '已悬浮钉住，点击取消' : '悬浮为圆形小背包'}" aria-label="悬浮钉住"><i class="h-i" data-i="pin" data-s="14"></i></button>
              <div class="mp-pop-wrap">
                <button type="button" class="h-ibtn h-ibtn--sm" data-action="palette-toggle" data-tip="外观主题" aria-label="外观主题" aria-expanded="${state.paletteMenuOpen ? 'true' : 'false'}"><i class="h-i" data-i="palette" data-s="14"></i></button>
                ${renderPaletteMenuHtml()}
              </div>
              <button type="button" class="h-ibtn h-ibtn--sm" data-action="close" data-tip="关闭 (Esc)" aria-label="关闭"><i class="h-i" data-i="x" data-s="14"></i></button>
            </div>
          </header>

          <div class="mp-composer-wrap">
            <textarea class="mp-textarea" placeholder="随手记一条灵感、常用话术或碎片…（⌘+Enter 存入，处理后自动归档）" data-input="content">${esc(state.draftContent)}</textarea>
            <div class="mp-composer-foot">
              <div class="mp-tag-picker">
                <input class="mp-tag-input" type="text" value="${esc(state.draftTag)}" placeholder="标签" data-input="tag" />
                <div class="h-glass h-glass--pop mp-tag-drop" data-tag-drop="main" ${state.tagDropOpen ? '' : 'hidden'}>
                  ${renderTagDropItemsHtml(state.draftTag, 'tag-pick')}
                </div>
              </div>
              <button type="button" class="h-btn h-btn--ink h-btn--sm" data-action="save">存入</button>
            </div>
          </div>

          ${state.digestFallbackPrompt ? `
            <div class="mp-banner">
              <span>今日暂无新增灵感，整理全部 ${activeCount} 条？</span>
              <div class="mp-ops">
                <button type="button" class="h-btn h-btn--ink h-btn--sm" data-action="digest-all">整理全部</button>
                <button type="button" class="h-btn h-btn--ghost h-btn--sm" data-action="digest-close">取消</button>
              </div>
            </div>
          ` : ''}

          <div class="mp-toolbar">
            <div class="h-seg h-seg--sm" role="tablist">
              <button type="button" class="${state.filter === 'active' ? 'is-on' : ''}" data-filter="active">活跃</button>
              <button type="button" class="${state.filter === 'pinned' ? 'is-on' : ''}" data-filter="pinned">置顶</button>
              <button type="button" class="${state.filter === 'archived' ? 'is-on' : ''}" data-filter="archived">已归档</button>
            </div>
            <label class="h-search">
              <i class="h-i" data-i="search" data-s="14"></i>
              <input class="h-input" type="search" placeholder="搜便签…" value="${esc(state.query)}" data-input="search" />
            </label>
          </div>

          <div class="mp-scroll">${renderCardsHtml()}</div>

          <div class="mp-rz mp-rz-e" data-resize="e"></div>
          <div class="mp-rz mp-rz-s" data-resize="s"></div>
          <div class="mp-rz mp-rz-se" data-resize="se" aria-hidden="true"><span class="h-panel__grip"></span></div>
        </div>
        ${renderPinWidget()}
      `);

      if (prevToast && prevToast.classList.contains('show')) {
        root.appendChild(prevToast);
      }

      applyGeomStyles();
      applyPaletteToDom();
      mountDesignHelpers(root);
      bindEvents();
      const sc = root.querySelector('.mp-scroll');
      if (sc && prevScroll) sc.scrollTop = prevScroll;
    }

    function patchList() {
      const sc = root.querySelector('.mp-scroll');
      if (!sc) return;
      const prev = sc.scrollTop;
      window.HarnessUI.renderInto(sc, renderCardsHtml());
      mountDesignHelpers(sc);
      sc.scrollTop = prev;
    }

    const dragLifecycle = new AbortController();
    let activeGeomDrag = null;
    function endGeomDrag(ev) {
      if (!activeGeomDrag) return;
      if (activeGeomDrag.isPointer && ev?.pointerId != null && activeGeomDrag.pid != null && ev.pointerId !== activeGeomDrag.pid) return;
      const { ctrl, pid, isPointer, kind, moved } = activeGeomDrag;
      activeGeomDrag = null;
      ctrl.abort();
      if (isPointer && pid != null && root.hasPointerCapture?.(pid)) {
        try { root.releasePointerCapture(pid); } catch {}
      }
      const sh = root.querySelector('[data-shell]');
      sh?.classList.remove('dragging', 'resizing');
      if (kind === 'pin') {
        if (moved) {
          state.suppressClickUntil = Date.now() + 260;
          saveJson(PIN_KEY, state.pinWidget);
        }
      } else {
        saveJson(GEOM_KEY, state.geom);
      }
    }

    function onWindowGeomStart(e) {
      if (activeGeomDrag || e.button !== 0 || e.isPrimary === false) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      if (!path.includes(root)) return;
      const rawTarget = path[0] || e.target;
      const target = rawTarget?.nodeType === 1 ? rawTarget : rawTarget?.parentElement;
      if (!target) return;

      const resizeEl = state.open ? target.closest?.('[data-resize]') : null;
      const dragBar = !resizeEl && state.open ? target.closest?.('[data-drag]') : null;
      const pinDrag = !resizeEl && !dragBar ? target.closest?.('[data-pin-drag]') : null;

      let kind = '';
      let dir = '';
      let targetBox = null;
      if (resizeEl) {
        kind = 'resize';
        dir = resizeEl.dataset.resize || 'se';
        targetBox = root.querySelector('[data-shell]');
      } else if (dragBar && !target.closest?.('button, input, textarea, select, a')) {
        kind = 'move';
        targetBox = root.querySelector('[data-shell]');
      } else if (pinDrag && (state.pinWidget.collapsed || !target.closest?.('button, input, textarea, select, a'))) {
        kind = 'pin';
        targetBox = root.querySelector('[data-pin-widget]');
      }
      if (!kind || !targetBox) return;

      e.preventDefault();
      e.stopPropagation();
      const rect = targetBox.getBoundingClientRect();
      const isPointer = e.type === 'pointerdown';
      const ctrl = new AbortController();
      const opts = { capture: true, signal: ctrl.signal };
      if (kind === 'move') targetBox.classList.add('dragging');
      else if (kind === 'resize') targetBox.classList.add('resizing');

      activeGeomDrag = { kind, dir, rect, sx: e.clientX, sy: e.clientY, pid: isPointer ? e.pointerId : null, isPointer, ctrl, moved: false };
      const onMove = (ev) => {
        if (!activeGeomDrag) return;
        if (isPointer && activeGeomDrag.pid != null && ev.pointerId !== activeGeomDrag.pid) return;
        const dx = ev.clientX - activeGeomDrag.sx;
        const dy = ev.clientY - activeGeomDrag.sy;
        const sh = activeGeomDrag.kind === 'pin' ? root.querySelector('[data-pin-widget]') : root.querySelector('[data-shell]');
        if (!sh) return;
        if (activeGeomDrag.kind === 'move') {
          const nx = clamp(activeGeomDrag.rect.left + dx, 8, Math.max(8, window.innerWidth - activeGeomDrag.rect.width - 8));
          const ny = clamp(activeGeomDrag.rect.top + dy, 8, Math.max(8, window.innerHeight - 60));
          sh.style.left = `${nx}px`;
          sh.style.top = `${ny}px`;
          state.geom.x = Math.round(nx);
          state.geom.y = Math.round(ny);
          state.geom.userDragged = true;
        } else if (activeGeomDrag.kind === 'resize') {
          let nw = activeGeomDrag.rect.width;
          let nh = activeGeomDrag.rect.height;
          if (activeGeomDrag.dir.includes('e')) nw = clamp(activeGeomDrag.rect.width + dx, 340, Math.min(560, window.innerWidth - activeGeomDrag.rect.left - 12));
          if (activeGeomDrag.dir.includes('s')) {
            nh = clamp(activeGeomDrag.rect.height + dy, 300, window.innerHeight - activeGeomDrag.rect.top - 12);
            state.geom.h = Math.round(nh);
            state.geom.manualH = true;
            sh.removeAttribute('data-auto-height');
            sh.style.height = `${Math.round(nh)}px`;
            sh.style.minHeight = '';
          }
          sh.style.width = `${Math.round(nw)}px`;
          state.geom.w = Math.round(nw);
          state.geom.x = Math.round(activeGeomDrag.rect.left);
          state.geom.y = Math.round(activeGeomDrag.rect.top);
          state.geom.userDragged = true;
        } else if (activeGeomDrag.kind === 'pin') {
          if (!activeGeomDrag.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) activeGeomDrag.moved = true;
          if (!activeGeomDrag.moved) return;
          const nx = clamp(activeGeomDrag.rect.left + dx, 8, Math.max(8, window.innerWidth - activeGeomDrag.rect.width - 8));
          const ny = clamp(activeGeomDrag.rect.top + dy, 8, Math.max(8, window.innerHeight - activeGeomDrag.rect.height - 8));
          sh.style.left = `${nx}px`;
          sh.style.top = `${ny}px`;
          state.pinWidget.x = Math.round(nx);
          state.pinWidget.y = Math.round(ny);
        }
      };

      window.addEventListener(isPointer ? 'pointermove' : 'mousemove', onMove, opts);
      window.addEventListener(isPointer ? 'pointerup' : 'mouseup', endGeomDrag, opts);
      window.addEventListener('blur', endGeomDrag, { signal: ctrl.signal });
      if (isPointer) {
        window.addEventListener('pointercancel', endGeomDrag, opts);
        root.addEventListener('lostpointercapture', endGeomDrag, opts);
        try { root.setPointerCapture(e.pointerId); } catch {}
      }
    }

    const capOpts = { capture: true, signal: dragLifecycle.signal };
    window.addEventListener('pointerdown', onWindowGeomStart, capOpts);
    window.addEventListener('mousedown', onWindowGeomStart, capOpts);

    function bindDragAndResize() {
      const dragBar = root.querySelector('[data-drag]');
      if (dragBar) {
        dragBar.ondblclick = (e) => {
          if (e.target.closest('button')) return;
          state.geom.x = null;
          state.geom.y = null;
          state.geom.userDragged = false;
          state.geom.manualH = false;
          saveJson(GEOM_KEY, state.geom);
          applyGeomStyles();
        };
      }
    }

    function bindEvents() {
      bindDragAndResize();

      root.onclick = async (e) => {
        if (Date.now() < state.suppressClickUntil) { e.preventDefault(); e.stopPropagation(); return; }
        if (state.paletteMenuOpen && global.HarnessThemeBus && typeof global.HarnessThemeBus.handleSkinPickerClick === 'function') {
          const skinRes = global.HarnessThemeBus.handleSkinPickerClick(e, MODULE_ID, state.skinDrop);
          if (skinRes.handled) {
            state.skinDrop = skinRes.openDrop;
            if (skinRes.closeMenu) state.paletteMenuOpen = false;
            if (skinRes.changed) applyPaletteToDom();
            render();
            return;
          }
          if (skinRes.openDrop !== state.skinDrop) state.skinDrop = skinRes.openDrop;
        }
        const target = e.target.closest('[data-action], [data-filter]');
        if (!target) {
          let needRender = false;
          if (!e.target.closest('.mp-tag-picker')) {
            if (state.tagDropOpen) setTagDropOpen('main', false);
            if (state.editTagDropOpen) setTagDropOpen('edit', false);
            if (state.pinTagDropOpen) setTagDropOpen('pin', false);
          }
          if (state.paletteMenuOpen && !e.target.closest('.mp-pop-wrap')) {
            state.paletteMenuOpen = false;
            state.skinDrop = '';
            needRender = true;
          }
          if ((state.openMenuId || state.confirmDelId) && !e.target.closest('.mp-menu-wrap')) {
            state.openMenuId = ''; state.confirmDelId = '';
            needRender = true;
          }
          if (needRender) render();
          return;
        }
        if (target.dataset.filter) { state.filter = target.dataset.filter; render(); return; }

        const action = target.dataset.action;
        const id = target.dataset.id || '';

        if (action === 'close') { close(); return; }
        if (action === 'palette-toggle') {
          e.stopPropagation();
          state.paletteMenuOpen = !state.paletteMenuOpen;
          if (!state.paletteMenuOpen) state.skinDrop = '';
          render();
          return;
        }
        if (action === 'palette-set') {
          e.stopPropagation();
          selectPalette(target.dataset.paletteId || 'auto');
          return;
        }
        if (action === 'toggle-pin') {
          state.pinWidget.pinned = !state.pinWidget.pinned;
          state.pinWidget.collapsed = false;
          saveJson(PIN_KEY, state.pinWidget);
          render();
          showToast(state.pinWidget.pinned ? '已钉为最前端悬浮行囊，点小背包可收成圆形球' : '已取消悬浮钉住');
          return;
        }
        if (action === 'pin-collapse') {
          state.pinWidget.collapsed = !state.pinWidget.collapsed;
          saveJson(PIN_KEY, state.pinWidget);
          render();
          return;
        }
        if (action === 'pin-open-main') { open(); return; }
        if (action === 'open-conv') {
          if (id && typeof onNavigate === 'function') onNavigate(id);
          return;
        }
        if (action === 'tag-pick') {
          e.stopPropagation();
          state.draftTag = target.dataset.tag || '';
          saveDrafts();
          const inp = root.querySelector('[data-input="tag"]');
          if (inp) inp.value = state.draftTag;
          setTagDropOpen('main', false);
          return;
        }
        if (action === 'edit-tag-pick') {
          e.stopPropagation();
          state.editTag = target.dataset.tag || '';
          const inp = root.querySelector('[data-input="edit-tag"]');
          if (inp) inp.value = state.editTag;
          setTagDropOpen('edit', false);
          return;
        }
        if (action === 'pin-tag-pick') {
          e.stopPropagation();
          state.pinDraftTag = target.dataset.tag || '';
          saveDrafts();
          const inp = root.querySelector('[data-input="pin-tag"]');
          if (inp) inp.value = state.pinDraftTag;
          setTagDropOpen('pin', false);
          return;
        }
        if (action === 'save' || action === 'pin-save') {
          const isPin = action === 'pin-save';
          const ta = root.querySelector(isPin ? '[data-input="pin-content"]' : '[data-input="content"]');
          const tagInp = root.querySelector(isPin ? '[data-input="pin-tag"]' : '[data-input="tag"]');
          const content = (ta?.value ?? (isPin ? state.pinDraftContent : state.draftContent) ?? '').trim();
          const tag = (tagInp ? tagInp.value : (isPin ? state.pinDraftTag : state.draftTag) || '').trim();
          if (!content) { showToast('先写点内容再存入'); return; }
          if (tag && !PRESET_ROLE_TAG_SET.has(tag) && typeof state.tagColors[tag] !== 'number') {
            state.tagColors[tag] = Math.floor(Math.random() * TAG_TONES.length);
            saveJson(TAG_COLORS_KEY, state.tagColors);
          }
          const res = await rpc('note_add', { content, tag, pinned: false, source: isPin ? 'pin-orb' : 'mind-pack', client: 'antigravity' });
          if (res?.ok) {
            if (ta) ta.value = '';
            if (tagInp) tagInp.value = '';
            if (isPin) { state.pinDraftContent = ''; state.pinDraftTag = ''; state.pinTagDropOpen = false; }
            else { state.draftContent = ''; state.draftTag = ''; state.tagDropOpen = false; }
            saveDrafts();
            showToast('已存入思维行囊');
            await refreshNotes();
          }
          return;
        }
        if (action === 'note-start') {
          const n = state.notes.find((x) => x.id === id);
          if (n) await launchFromNote(n);
          return;
        }
        if (action === 'edit-open') {
          const n = state.notes.find((x) => x.id === id);
          if (!n) return;
          state.openMenuId = ''; state.editingId = id; state.editDraft = n.content || ''; state.editTag = n.tag || '';
          render();
          const ta = root.querySelector('[data-input="edit-content"]');
          if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
          return;
        }
        if (action === 'edit-cancel') { state.editingId = ''; state.editTagDropOpen = false; render(); return; }
        if (action === 'edit-save') {
          const ta = root.querySelector('[data-input="edit-content"]');
          const tagInp = root.querySelector('[data-input="edit-tag"]');
          const content = (ta?.value || '').trim();
          const tag = (tagInp?.value || '').trim();
          if (!content) { showToast('便签内容不能为空'); return; }
          const res = await rpc('note_update', { id, content, tag });
          if (res?.ok) { state.editingId = ''; showToast('已更新'); await refreshNotes(); }
          return;
        }
        if (action === 'menu-toggle') {
          e.stopPropagation();
          state.confirmDelId = '';
          if (state.openMenuId === id) { state.openMenuId = ''; state.openMenuUp = false; }
          else {
            state.openMenuId = id;
            const sc = target.closest('.mp-scroll');
            state.openMenuUp = Boolean(sc && (sc.getBoundingClientRect().bottom - target.getBoundingClientRect().bottom) < 160);
          }
          render();
          return;
        }
        if (action === 'note-copy') {
          state.openMenuId = '';
          const n = state.notes.find((x) => x.id === id);
          if (n && navigator.clipboard) navigator.clipboard.writeText(n.content).then(() => showToast('已复制')).catch(() => {});
          render();
          return;
        }
        if (action === 'note-pin') {
          state.openMenuId = '';
          const n = state.notes.find((x) => x.id === id);
          if (n) { await rpc('note_update', { id, pinned: !n.pinned }); await refreshNotes(); }
          return;
        }
        if (action === 'note-archive') {
          state.openMenuId = '';
          const n = state.notes.find((x) => x.id === id);
          if (n) {
            const nextStatus = n.status === 'archived' ? 'active' : 'archived';
            await rpc('note_update', { id, status: nextStatus });
            await refreshNotes();
            if (nextStatus === 'archived') {
              showToast('已归档便签', {
                label: '撤销',
                onClick: async () => { await rpc('note_update', { id, status: 'active' }); await refreshNotes(); },
              });
            }
          }
          return;
        }
        if (action === 'del-ask') { e.stopPropagation(); state.confirmDelId = id; render(); return; }
        if (action === 'del-cancel') { e.stopPropagation(); state.confirmDelId = ''; render(); return; }
        if (action === 'del-confirm') {
          e.stopPropagation(); state.openMenuId = ''; state.confirmDelId = '';
          await rpc('note_delete', { id }); showToast('已删除'); await refreshNotes(); return;
        }
        if (action === 'digest') {
          const allActive = state.notes.filter((n) => n.status === 'active');
          if (!allActive.length) { showToast('当前没有待整理的灵感'); return; }
          const todayActive = allActive.filter((n) => isTodayTs(n.updated_at || n.created_at));
          if (!todayActive.length) { state.digestFallbackPrompt = true; render(); return; }
          await runDigest(todayActive, '今天');
          return;
        }
        if (action === 'digest-all') { await runDigest(state.notes.filter((n) => n.status === 'active'), '全部活跃'); return; }
        if (action === 'digest-close') { state.digestFallbackPrompt = false; render(); return; }
      };

      const sInp = root.querySelector('[data-input="search"]');
      if (sInp) {
        let composing = false;
        sInp.addEventListener('compositionstart', () => { composing = true; });
        sInp.addEventListener('compositionend', (e) => { composing = false; state.query = e.target.value; patchList(); });
        sInp.oninput = (e) => { if (!composing && !e.isComposing) { state.query = e.target.value; patchList(); } };
      }

      const ta = root.querySelector('[data-input="content"]');
      if (ta) {
        ta.oninput = (e) => { state.draftContent = e.target.value; saveDrafts(); };
        ta.onkeydown = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); root.querySelector('[data-action="save"]')?.click(); } };
      }
      const tagInp = root.querySelector('[data-input="tag"]');
      if (tagInp) {
        tagInp.onfocus = () => setTagDropOpen('main', true);
        tagInp.onclick = (e) => { e.stopPropagation(); setTagDropOpen('main', true); };
        tagInp.oninput = (e) => { state.draftTag = e.target.value; saveDrafts(); };
      }
      const pinTa = root.querySelector('[data-input="pin-content"]');
      if (pinTa) {
        pinTa.oninput = (e) => { state.pinDraftContent = e.target.value; saveDrafts(); };
        pinTa.onkeydown = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); root.querySelector('[data-action="pin-save"]')?.click(); } };
      }
      const pinTag = root.querySelector('[data-input="pin-tag"]');
      if (pinTag) {
        pinTag.onfocus = () => setTagDropOpen('pin', true);
        pinTag.onclick = (e) => { e.stopPropagation(); setTagDropOpen('pin', true); };
        pinTag.oninput = (e) => { state.pinDraftTag = e.target.value; saveDrafts(); };
      }
      const editTa = root.querySelector('[data-input="edit-content"]');
      if (editTa) {
        editTa.oninput = (e) => { state.editDraft = e.target.value; };
        editTa.onkeydown = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); root.querySelector('[data-action="edit-save"]')?.click(); } };
      }
      const editTag = root.querySelector('[data-input="edit-tag"]');
      if (editTag) {
        editTag.onfocus = () => setTagDropOpen('edit', true);
        editTag.onclick = (e) => { e.stopPropagation(); setTagDropOpen('edit', true); };
        editTag.oninput = (e) => { state.editTag = e.target.value; };
      }
    }

    // 4 层 Esc：1) 下拉菜单/换肤浮层 2) 卡片菜单/删除确认/整理提示 3) 行内编辑 4) 关闭面板
    function handleEscape() {
      if (!state.open) return false;
      if (state.paletteMenuOpen || state.tagDropOpen || state.editTagDropOpen || state.pinTagDropOpen) {
        const hadPal = state.paletteMenuOpen;
        state.paletteMenuOpen = false;
        setTagDropOpen('main', false); setTagDropOpen('edit', false); setTagDropOpen('pin', false);
        if (hadPal) render();
        return true;
      }
      if (state.openMenuId || state.confirmDelId || state.digestFallbackPrompt) {
        state.openMenuId = ''; state.confirmDelId = ''; state.digestFallbackPrompt = false; render(); return true;
      }
      if (state.editingId) { state.editingId = ''; render(); return true; }
      close();
      return true;
    }

    let lastAnchorRect = null;
    let lastHostRect = null;
    function open(anchorRect = null, hostRect = null) {
      if (anchorRect) lastAnchorRect = anchorRect;
      if (hostRect) lastHostRect = hostRect;
      state.geom = { x: null, y: null, w: 408, h: 620, userDragged: false, manualH: false };
      const g = resolveGeom(lastAnchorRect, lastHostRect);
      state.geom.x = g.x;
      state.geom.y = g.y;
      state.geom.h = g.h;
      state.open = true;
      render();
      refreshNotes();
    }
    function close() {
      state.open = false;
      state.paletteMenuOpen = false;
      render();
    }
    function toggle(anchorRect = null, hostRect = null) { if (state.open) close(); else open(anchorRect, hostRect); }
    function setPinned(v) {
      state.pinWidget.pinned = Boolean(v);
      saveJson(PIN_KEY, state.pinWidget);
      render();
      if (state.pinWidget.pinned) refreshNotes();
    }

    let lastAutoRefreshAt = 0;
    function autoRefreshOnResume() {
      if ((!state.open && !state.pinWidget.pinned) || state.editingId) return;
      const now = Date.now();
      if (now - lastAutoRefreshAt < 3000) return;
      lastAutoRefreshAt = now;
      refreshNotes();
    }
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') autoRefreshOnResume();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', autoRefreshOnResume);

    render();
    refreshNotes();

    return {
      open,
      close,
      toggle,
      setPinned,
      isOpen: () => state.open,
      isPinned: () => Boolean(state.pinWidget.pinned),
      setSkin,
      setPalette,
      syncTheme,
      refreshNotes,
      handleEscape,
      destroy: () => {
        endGeomDrag();
        dragLifecycle.abort();
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('focus', autoRefreshOnResume);
      },
    };
  }

  global.createMindPackUI = createMindPackUI;
})(window);
