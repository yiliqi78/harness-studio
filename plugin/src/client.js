/* Harness Studio — Antigravity Host Client (Obsidian-style Global Settings Menu · Harness UI v0.8.1 tokens) */
(function () {
  'use strict';

  const boot = window.__HARNESS_STUDIO_BOOT__ || {};
  const BINDING = boot.binding || '__harnessStudioRpc';
  const CODE_HASH = boot.codeHash || 'v3';

  if (window.__harnessStudio && window.__harnessStudio.codeHash === CODE_HASH) {
    return;
  }
  if (window.__harnessStudio && typeof window.__harnessStudio.stop === 'function') {
    try { window.__harnessStudio.stop(); } catch {}
  }

  const MENU_STYLE_ID = 'harness-studio-settings-menu-style';
  const MENU_WRAP_ID = 'harness-studio-settings-menu-wrap';
  const MENU_BTN_ID = 'harness-studio-settings-menu-btn';
  const LEGACY_NAV_TEST_ID = 'sidebar-nav-item-harness-studio';
  const LEGACY_SETTINGS_SEC_ID = 'harness-studio-settings-sec';
  const MODAL_HOST_ID = 'harness-studio-popover-host';
  const PANE_HOST_ID = 'harness-studio-settings-pane-host';

  const HEX_ICON = '<svg class="hs-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 21 7 21 17 12 22 3 17 3 7 12 2"/><circle cx="12" cy="12" r="3"/></svg>';
  const SETTINGS_TAB_RE = /^(通用|常规|General|外观|Appearance|强调色|Accent Color|应用设置|App Settings|账户|账号|Account|编辑器|Editor|代理|Agent|模型|模型配置|Models|通知|Notifications|快捷键|Keybindings|Shortcuts|浏览器|Browser|Customizations)$/i;
  const FEEDBACK_ITEM_RE = /^(提供反馈|Provide Feedback|Send Feedback|Feedback)$/i;

  const MODULE_ICONS = {
    'role-manager': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    'daily-session-hub': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 9h8"/><path d="M8 13h6"/><path d="M8 17h4"/></svg>',
    'system-control': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 20 6.5 20 17.5 12 22 4 17.5 4 6.5 12 2"/><circle cx="12" cy="12" r="3"/></svg>',
    'tiny-inbox': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    'mind-pack': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 7h12a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V9a2 2 0 0 1 2-2z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/><path d="M9 13h6"/></svg>',
    'praise-me': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>',
    'harness-theme': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.5-.75 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c3.31 0 6-2.69 6-6 0-4.96-4.49-9-10-9z"/></svg>',
  };

  let disposed = false;
  let reqSeq = 1;
  let modalHost = null;
  let modalShadow = null;
  let paneHost = null;
  let paneShadow = null;
  let scanTimer = null;
  let domObserver = null;
  let resizeBound = false;

  let modalOpen = false;
  let pendingAutoOnboarding = Boolean(boot.autoOpenOnboarding);
  let embeddedOpen = false;
  let activeTab = 'modules'; // 'modules' | 'appearance' | 'workspace' | 'doctor'
  let activeSettingsCtx = null; // { dialog, sidebarCol, mountParent, insertBeforeEl, rightPane }
  const boundSidebarCols = new WeakSet();

  let state = {
    catalog: null,
    config: null,
    doctor: null,
    runtime: {},
    localVersion: null,
    updateInfo: null,
    feedbackCategory: '体验建议',
    feedbackSummary: '',
    feedbackExportPath: '',
    draftEnabled: {},
    projects: [],
    workspaceDraft: null,
    quickSkin: null,
    savedTheme: boot.themeState?.global,
    dirty: false,
    themeAdvOpen: false,
    busy: false,
    toast: '',
  };
  const pendingRpc = new Map();

  function rpc(action, payload = {}) {
    return new Promise((resolve) => {
      const fn = window[BINDING];
      if (typeof fn !== 'function') {
        resolve({ ok: false, error: 'Harness Studio 后台未就绪，请稍后再试' });
        return;
      }
      const id = `hs_${reqSeq++}_${Date.now().toString(36)}`;
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        resolve({ ok: false, error: '请求超时' });
      }, 30000);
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

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isDarkMode() {
    const html = document.documentElement;
    const body = document.body;
    if (!html || !body) return false;
    const tm = body.getAttribute('data-theme-mode') || html.getAttribute('data-theme-mode');
    if (tm === 'dark') return true;
    if (tm === 'light') return false;
    const sub = body.getAttribute('data-mochi-theme') || body.getAttribute('data-hos-theme');
    if (sub === 'dark') return true;
    if (sub === 'light') return false;
    if (html.classList.contains('dark') || body.classList.contains('dark')) return true;
    if (html.getAttribute('data-theme') === 'dark' || body.getAttribute('data-theme') === 'dark') return true;
    if (body.getAttribute('data-palette') === 'night') return true;
    return false;
  }

  function showToast(msg) {
    state.toast = msg;
    renderAll();
    setTimeout(() => {
      if (state.toast === msg) {
        state.toast = '';
        renderAll();
      }
    }, 3000);
  }

  function ensureMenuStyle() {
    if (document.getElementById(MENU_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = MENU_STYLE_ID;
    style.textContent = [
      `#${MENU_WRAP_ID}{margin-top:8px;padding:10px 8px 2px;border-top:1px solid rgba(27,29,34,.08);width:100%;box-sizing:border-box;}`,
      `:is(html.dark,body.dark,html[data-theme="dark"],body[data-theme="dark"],body[data-palette="night"]) #${MENU_WRAP_ID}{border-top-color:rgba(255,255,255,.09);}`,
      `#${MENU_WRAP_ID} .hs-menu-group{font-size:11px;font-weight:500;color:var(--muted-foreground,rgba(110,115,128,.82));padding:0 10px 6px;user-select:none;}`,
      `#${MENU_BTN_ID}{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;height:32px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:var(--secondary-foreground,inherit);font:inherit;font-size:13px;font-weight:500;line-height:18px;text-align:left;cursor:pointer;outline:none;transition:background-color .12s ease,color .12s ease;}`,
      `#${MENU_BTN_ID}:hover{background:rgba(27,29,34,.05);color:var(--foreground,inherit);}`,
      `#${MENU_BTN_ID}[data-active="true"]{background:rgba(27,29,34,.08);color:var(--foreground,#1b1d22);font-weight:600;}`,
      `:is(html.dark,body.dark,html[data-theme="dark"],body[data-theme="dark"],body[data-palette="night"]) #${MENU_BTN_ID}:hover{background:rgba(255,255,255,.06);}`,
      `:is(html.dark,body.dark,html[data-theme="dark"],body[data-theme="dark"],body[data-palette="night"]) #${MENU_BTN_ID}[data-active="true"]{background:rgba(255,255,255,.11);color:#f3f4f8;}`,
      `#${MENU_BTN_ID} .hs-menu-icon{width:15px;height:15px;flex:none;opacity:.78;}`,
      `#${MENU_BTN_ID}[data-active="true"] .hs-menu-icon{opacity:1;}`,
      `#${MENU_BTN_ID} .hs-menu-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}`,
    ].join('\n');
    document.head.appendChild(style);
  }

  function findGlobalSettingsContext() {
    const dialogs = document.querySelectorAll('[role="dialog"]');
    for (const dlg of dialogs) {
      if (dlg.closest && dlg.closest(`#${MODAL_HOST_ID}`)) continue;
      const dlgRect = dlg.getBoundingClientRect();
      if (dlgRect.width < 460 || dlgRect.height < 300) continue;

      const navItems = Array.from(dlg.querySelectorAll('button, [role="tab"], a')).filter((el) => {
        if (el.id === MENU_BTN_ID || el.closest(`#${MENU_WRAP_ID}`)) return false;
        const txt = (el.textContent || '').trim();
        if (!txt || txt.length > 32) return false;
        return SETTINGS_TAB_RE.test(txt);
      });
      if (navItems.length < 2) continue;

      // 1. Find the proven nav container holding the most matched Settings tab buttons
      const counts = new Map();
      for (const item of navItems) {
        let cur = item.parentElement;
        for (let depth = 0; depth < 5 && cur && cur !== dlg; depth++) {
          const r = cur.getBoundingClientRect();
          if (r.width >= 110 && r.width <= 340 && r.height >= 120) {
            counts.set(cur, (counts.get(cur) || 0) + 1);
            break;
          }
          cur = cur.parentElement;
        }
      }
      let navContainer = null;
      let bestCount = 0;
      for (const [el, cnt] of counts.entries()) {
        if (cnt > bestCount) {
          bestCount = cnt;
          navContainer = el;
        }
      }
      if (!navContainer) continue;

      // Climb from navContainer to the full Settings left sidebar column (strictly vertical, < 45% of dialog width)
      let sidebarCol = navContainer;
      let climb = navContainer.parentElement;
      while (climb && climb !== dlg) {
        const r = climb.getBoundingClientRect();
        const st = window.getComputedStyle(climb);
        const isRow = (st.display === 'flex' || st.display === 'inline-flex') && st.flexDirection === 'row';
        if (!isRow && r.width >= 110 && r.width <= Math.min(320, dlgRect.width * 0.42)) {
          sidebarCol = climb;
          climb = climb.parentElement;
        } else {
          break;
        }
      }
      const sideRect = sidebarCol.getBoundingClientRect();

      // Find the vertical scrollable nav list inside sidebarCol (contains both "设置" and "未归属项目/对话")
      // Appending here places "插件套件 / Harness Studio" right below "对话", cleanly above "提供反馈"
      let mountParent = navContainer;
      let cur = navContainer;
      while (cur && cur !== sidebarCol) {
        const st = window.getComputedStyle(cur);
        const isRow = (st.display === 'flex' || st.display === 'inline-flex') && st.flexDirection === 'row';
        if (!isRow && (st.overflowY === 'auto' || st.overflowY === 'scroll')) {
          mountParent = cur;
          break;
        }
        cur = cur.parentElement;
      }
      // If no overflow wrapper was found, use the highest vertical child inside sidebarCol that does not contain "提供反馈"
      if (mountParent === navContainer) {
        let p = navContainer.parentElement;
        while (p && p !== sidebarCol) {
          const st = window.getComputedStyle(p);
          const isRow = (st.display === 'flex' || st.display === 'inline-flex') && st.flexDirection === 'row';
          const hasFeedback = Array.from(p.querySelectorAll('button, a')).some((el) =>
            FEEDBACK_ITEM_RE.test((el.textContent || '').trim())
          );
          if (!isRow && !hasFeedback) {
            mountParent = p;
            p = p.parentElement;
          } else {
            break;
          }
        }
      }
      const insertBeforeEl = null;

      // 2. Locate the right content pane inside the same dialog (always bounded later by dlgRect in syncPanePosition)
      let rightPane = null;
      let bestScore = -Infinity;
      const candidates = dlg.querySelectorAll('div, main, section');
      for (const el of candidates) {
        if (el === sidebarCol || sidebarCol.contains(el) || el.contains(sidebarCol)) continue;
        const r = el.getBoundingClientRect();
        if (r.left < sideRect.right - 16) continue;
        if (r.width < 240 || r.height < 180) continue;
        const st = window.getComputedStyle(el);
        const isScrollable = st.overflowY === 'auto' || st.overflowY === 'scroll';
        const visibleW = Math.min(r.width, dlgRect.width);
        const visibleH = Math.min(r.height, dlgRect.height);
        const score = visibleW * visibleH + (isScrollable ? 500000 : 0);
        if (score > bestScore) {
          bestScore = score;
          rightPane = el;
        }
      }
      if (!rightPane) continue;

      return { dialog: dlg, sidebarCol, mountParent, insertBeforeEl, rightPane };
    }
    return null;
  }

  function syncPanePosition() {
    if (!paneHost) return;
    if (!embeddedOpen || !activeSettingsCtx || !document.body.contains(activeSettingsCtx.dialog)) {
      paneHost.style.display = 'none';
      return;
    }
    const dlgRect = activeSettingsCtx.dialog.getBoundingClientRect();
    const sideRect = activeSettingsCtx.sidebarCol.getBoundingClientRect();
    const paneRect = activeSettingsCtx.rightPane.getBoundingClientRect();

    // Intersect with dialog bounds so the embedded pane NEVER overflows outside the Settings dialog
    const left = Math.round(Math.max(paneRect.left, sideRect.right));
    const top = Math.round(Math.max(paneRect.top, dlgRect.top));
    const right = Math.round(Math.min(Math.max(paneRect.right, dlgRect.right), dlgRect.right));
    const bottom = Math.round(Math.min(paneRect.bottom, dlgRect.bottom));
    const width = right - left;
    const height = bottom - top;

    if (width < 120 || height < 120) {
      paneHost.style.display = 'none';
      return;
    }

    const dlgRadius = window.getComputedStyle(activeSettingsCtx.dialog).borderRadius || '12px';
    paneHost.style.display = 'block';
    paneHost.style.left = `${left}px`;
    paneHost.style.top = `${top}px`;
    paneHost.style.width = `${width}px`;
    paneHost.style.height = `${height}px`;
    paneHost.style.borderRadius = `0 ${dlgRadius} ${dlgRadius} 0`;
  }

  function ensurePaneHost() {
    if (paneHost && document.body.contains(paneHost)) return;
    paneHost = document.createElement('div');
    paneHost.id = PANE_HOST_ID;
    paneHost.style.cssText = 'position:fixed;display:none;z-index:2147483550;overflow:hidden;';
    document.body.appendChild(paneHost);
    paneShadow = paneHost.attachShadow({ mode: 'open' });
    window.HarnessTips.bind(paneShadow);
  }

  function ensureModalHost() {
    if (modalHost && document.body.contains(modalHost)) return;
    modalHost = document.createElement('div');
    modalHost.id = MODAL_HOST_ID;
    modalHost.style.cssText = 'position:fixed;inset:0;z-index:2147483600;pointer-events:none;';
    document.body.appendChild(modalHost);
    modalShadow = modalHost.attachShadow({ mode: 'open' });
    window.HarnessTips.bind(modalShadow);
  }

  function setEmbeddedOpen(open, tab) {
    if (tab && ['modules', 'appearance', 'workspace', 'doctor'].includes(tab)) {
      activeTab = tab;
    }
    embeddedOpen = Boolean(open);
    if (embeddedOpen) pendingAutoOnboarding = false;
    const btn = document.getElementById(MENU_BTN_ID);
    if (btn) btn.setAttribute('data-active', embeddedOpen ? 'true' : 'false');
    if (embeddedOpen) {
      ensurePaneHost();
      syncPanePosition();
      refreshState();
    } else if (paneHost) {
      paneHost.style.display = 'none';
    }
    renderAll();
  }

  function setModalOpen(open, tab) {
    if (tab && ['modules', 'appearance', 'workspace', 'doctor'].includes(tab)) {
      activeTab = tab;
    }
    modalOpen = Boolean(open);
    if (modalOpen) pendingAutoOnboarding = false;
    if (modalOpen) {
      ensureModalHost();
      refreshState();
    }
    renderAll();
  }

  function ensureSettingsMenu() {
    if (disposed) return;

    document.querySelector(`[data-testid="${LEGACY_NAV_TEST_ID}"]`)?.remove();
    document.getElementById(LEGACY_SETTINGS_SEC_ID)?.remove();

    const ctx = findGlobalSettingsContext();
    if (!ctx) {
      if (embeddedOpen) setEmbeddedOpen(false);
      activeSettingsCtx = null;
      return;
    }
    activeSettingsCtx = ctx;
    ensureMenuStyle();

    if (!boundSidebarCols.has(ctx.sidebarCol)) {
      boundSidebarCols.add(ctx.sidebarCol);
      ctx.sidebarCol.addEventListener('click', (e) => {
        if (!embeddedOpen) return;
        const target = e.target;
        if (target && target.closest && target.closest(`#${MENU_WRAP_ID}`)) return;
        if (target && target.closest && target.closest('button, [role="tab"], a')) {
          setEmbeddedOpen(false);
        }
      }, true);
    }

    let wrap = document.getElementById(MENU_WRAP_ID);
    if (wrap && wrap.parentElement === ctx.mountParent) {
      if (embeddedOpen) syncPanePosition();
      return;
    }
    if (wrap) wrap.remove();

    wrap = document.createElement('div');
    wrap.id = MENU_WRAP_ID;
    window.HarnessUI.renderInto(wrap, `
      <div class="hs-menu-group">插件套件</div>
      <button type="button" id="${MENU_BTN_ID}" data-active="${embeddedOpen ? 'true' : 'false'}">
        ${HEX_ICON}
        <span class="hs-menu-label">Harness Studio</span>
      </button>
    `);
    const btn = wrap.querySelector(`#${MENU_BTN_ID}`);
    btn?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setEmbeddedOpen(true);
    });

    if (ctx.insertBeforeEl && ctx.insertBeforeEl.parentElement === ctx.mountParent) {
      ctx.mountParent.insertBefore(wrap, ctx.insertBeforeEl);
    } else {
      ctx.mountParent.appendChild(wrap);
    }
    if (embeddedOpen) syncPanePosition();
  }

  async function refreshState() {
    state.busy = true;
    renderAll();
    const res = await rpc('getState');
    state.busy = false;
    if (res && res.ok) {
      state.catalog = res.catalog;
      state.projects = res.projects || [];
      state.savedTheme = res.theme?.global;
      state.config = res.config;
      state.doctor = res.doctor;
      state.runtime = res.runtime || {};
      state.localVersion = res.localVersion || null;
      if (!state.dirty) {
        state.draftEnabled = { ...(res.config?.enabledModules || {}) };
      }
    } else if (res && res.error) {
      showToast(res.error);
    }
    renderAll();
  }

  async function applyModules() {
    state.busy = true;
    renderAll();
    const res = await rpc('applyConfig', {
      enabledModules: state.draftEnabled,
      onboardingCompleted: true,
      workspaceDir: state.workspaceDraft ?? undefined,
      quickSkin: state.quickSkin,
    });
    state.busy = false;
    if (res && res.ok) {
      state.config = res.config;
      state.runtime = res.runtime || {};
      state.draftEnabled = { ...(res.config?.enabledModules || {}) };
      state.dirty = false;
      state.workspaceDraft = null;
      state.quickSkin = null;
      state.savedTheme = res.theme?.global;
      if (res.theme) window.HarnessThemeBus?.ingestState(res.theme, { force: true, reason: 'onboarding' });
      const shouldAutoClose = modalOpen;
      showToast(shouldAutoClose ? '已应用模块勾选，正在进入工作台' : '已应用模块勾选，后台热同步生效中');
      if (shouldAutoClose) {
        setTimeout(() => {
          if (!disposed && modalOpen) setModalOpen(false);
        }, 700);
      }
    } else {
      showToast(res?.error || '保存失败');
    }
    renderAll();
  }

  async function runDoctorNow() {
    state.busy = true;
    renderAll();
    const res = await rpc('runDoctor');
    state.busy = false;
    if (res && res.ok) {
      state.doctor = res.doctor;
      showToast(`环境体检完成：${res.doctor?.score ?? '--'}/100`);
    } else {
      showToast(res?.error || '体检失败');
    }
    renderAll();
  }

  async function saveWorkspaceAndInit(initFiles, rootEl) {
    const ws = rootEl?.getElementById('hs-ws-input')?.value?.trim() || '';
    const userName = rootEl?.getElementById('hs-user-input')?.value?.trim() || '你';
    const assistantName = rootEl?.getElementById('hs-asst-input')?.value?.trim() || '助手';
    const renameModel = rootEl?.getElementById('hs-rename-model-input')?.value?.trim() ?? '';
    state.busy = true;
    renderAll();
    const res = await rpc(initFiles ? 'initWorkspace' : 'saveIdentity', {
      workspaceDir: ws,
      userName,
      assistantName,
      renameModel,
    });
    state.busy = false;
    if (res && res.ok) {
      if (res.doctor) state.doctor = res.doctor;
      if (res.config) state.config = res.config;
      state.workspaceDraft = null;
      showToast(initFiles ? `工作区已初始化（新建 ${res.createdCount ?? 0} 个文件）` : '配置已保存');
      await refreshState();
    } else {
      showToast(res?.error || '操作失败');
    }
    renderAll();
  }

  async function copyDiagnostic() {
    const res = await rpc('exportDiagnostic');
    if (!res || !res.ok) {
      showToast(res?.error || '导出失败');
      return;
    }
    try {
      await navigator.clipboard.writeText(res.markdown || '');
      showToast('已复制脱敏诊断报告，可直接粘贴到 GitHub Issue 或群聊');
    } catch {
      showToast('请通过 CLI 运行 harness-studio diagnostic 复制');
    }
  }

  async function checkUpdateNow() {
    state.busy = true;
    renderAll();
    const res = await rpc('checkUpdate');
    state.busy = false;
    state.updateInfo = res || null;
    if (res && res.ok) {
      showToast(res.hasUpdate ? `发现 ${res.behind} 个新提交（${res.localSha} -> ${res.remoteSha}）` : `已是最新版（v${res.version} @ ${res.localSha}）`);
    } else {
      showToast(res?.error || '检查更新失败');
    }
    renderAll();
  }

  async function runUpdateNow() {
    state.busy = true;
    renderAll();
    const res = await rpc('runUpdate');
    state.busy = false;
    state.updateInfo = res || null;
    if (res && res.ok) {
      if (res.localSha) {
        state.localVersion = { ...(state.localVersion || {}), version: res.version, localSha: res.localSha };
      }
      showToast(res.impact?.reloadHint || res.message || '更新完成');
    } else {
      showToast(res?.error || '更新失败');
    }
    renderAll();
  }

  async function copyUpdateCmd() {
    try {
      await navigator.clipboard.writeText('harness-studio update');
      showToast('已复制命令：harness-studio update');
    } catch {
      showToast('请在终端运行：harness-studio update');
    }
  }

  async function handleFeedbackAction(saveFile, rootEl) {
    const category = rootEl?.getElementById('hs-fb-cat')?.value || state.feedbackCategory || '体验建议';
    const summary = rootEl?.getElementById('hs-fb-summary')?.value?.trim() || state.feedbackSummary || '';
    state.feedbackCategory = category;
    state.feedbackSummary = summary;
    state.busy = true;
    renderAll();
    const res = await rpc('exportFeedback', {
      category,
      summary,
      saveFile: Boolean(saveFile),
    });
    state.busy = false;
    if (!res || !res.ok) {
      showToast(res?.error || '生成反馈包失败');
      renderAll();
      return;
    }
    if (saveFile) {
      state.feedbackExportPath = res.displayPath || res.filePath || '';
      showToast(`已导出反馈文件：${state.feedbackExportPath}（可直接发飞书/微信群）`);
    } else {
      try {
        await navigator.clipboard.writeText(res.markdown || '');
        showToast('已复制完整脱敏反馈包，可直接发群里或粘贴提交');
      } catch {
        showToast('请运行 harness-studio feedback 导出本地文件');
      }
    }
    renderAll();
  }

  function renderModulesTab() {
    const modules = state.catalog?.modules || [];
    const conflicts = state.doctor?.conflicts || [];
    const conflictMap = new Map(conflicts.map((c) => [c.moduleId, c]));

    const saved = window.__harnessTheme?.getSettings() || state.savedTheme;
    const skin = state.quickSkin ?? (!saved?.enabled ? 'original' : saved.family === 'suite' ? saved.variant : null);
    const cards = modules.map((m) => {
      const checked = Boolean(state.draftEnabled[m.id]);
      const rt = state.runtime?.[m.id];
      const conflict = conflictMap.get(m.id);
      const isRunning = Boolean(rt?.backendAlive || rt?.sidecarAlive);
      const statusText = conflict ? '已装旧版' : isRunning ? '运行中' : checked ? '待同步' : '未启用';
      const statusClass = conflict ? 'badge-warn' : isRunning ? 'badge-ok' : 'badge-muted';
      const triggerText = Array.isArray(m.triggers) && m.triggers.length > 0 ? m.triggers[0] : '';
      const iconSvg = MODULE_ICONS[m.id] || MODULE_ICONS['system-control'];
      return `
        <div class="mod-card ${checked ? 'is-on' : ''}">
          <div class="mod-head">
            <div class="mod-title-row">
              <span class="mod-icon">${iconSvg}</span>
              <div class="mod-title-block">
                <div class="mod-name-line">
                  <span class="mod-name">${esc(m.name)}</span>
                  ${m.badge ? `<span class="mod-role-tag">${esc(m.badge)}</span>` : ''}
                </div>
              </div>
            </div>
            <label class="switch">
              <input type="checkbox" data-toggle="${esc(m.id)}" ${checked ? 'checked' : ''} />
              <span class="slider"></span>
            </label>
          </div>
          <p class="mod-desc">${esc(m.tagline || m.description || '')}</p>
          ${m.id === 'harness-theme' ? `
            <div class="btn-row" aria-label="快捷皮肤">
              ${Object.entries({ original: '保持原版', her: '素白', spring: '春带彩', night: '暗夜' }).map(([key, label]) =>
                `<button class="seg-btn ${(checked ? skin : 'original') === key ? 'active' : ''}" aria-pressed="${(checked ? skin : 'original') === key}" data-skin="${key}">${label}</button>`).join('')}
            </div>
            <small class="muted">更多主题家族可在「外观与侧栏」细调。</small>` : ''}
          <div class="mod-foot">
            <span class="badge ${statusClass}"><span class="dot"></span>${esc(statusText)}</span>
            ${triggerText ? `<span class="wake-chip">${esc(triggerText)}</span>` : ''}
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="setting-group workspace-pick">
        <label class="field">
          <b>个人主工作区</b>
          <span class="muted">主工作区用于存放你的全局规则、记忆与角色库，日常对话临时切换项目文件夹不会改变主工作区。</span>
          <input id="hs-main-workspace" value="${esc(state.workspaceDraft ?? state.config?.workspaceDir ?? '')}" placeholder="输入已有文件夹的绝对路径" />
        </label>
        ${state.projects.map(({ dir, markers }, index) => `
          <button type="button" class="btn btn-ghost workspace-choice" data-project="${index}" aria-pressed="${dir === (state.workspaceDraft ?? state.config?.workspaceDir)}">
            ${esc(dir)} ${markers.length ? `<small>${esc(markers.join(' · '))}</small>` : ''}
          </button>`).join('')}
      </div>
      <div class="sec-head">
        <div>
          <h3>模块卡片选装</h3>
          <p class="sub">按需勾选启停 7 大模块，应用后由后台统一热同步，零多余进程。</p>
        </div>
        <div class="btn-row">
          <button class="btn btn-ghost" data-preset="recommended">推荐默认</button>
          <button class="btn btn-ghost" data-preset="all">全部开启</button>
        </div>
      </div>
      <div class="mod-grid">${cards}</div>
    `;
  }

  function renderModuleFooter() {
    const modules = state.catalog?.modules || [];
    const enabledCount = Object.values(state.draftEnabled).filter(Boolean).length;
    return `
      <div class="action-bar">
        <span class="muted">已选 <b>${enabledCount}</b> / ${modules.length} 个模块${state.dirty ? ' · 有未保存变更' : ''}</span>
        <button class="btn btn-primary" id="hs-apply-btn" ${state.busy ? 'disabled' : ''}>
          ${state.busy ? '同步中...' : '应用勾选并热生效'}
        </button>
      </div>
    `;
  }

  function renderAppearanceTab() {
    const themeApi = window.__harnessTheme;
    const tCfg = themeApi?.getSettings ? themeApi.getSettings() : null;
    const navItems = themeApi?.getSidebarItems ? themeApi.getSidebarItems() : [];
    const mochiVariants = [
      { id: 'cloud', label: '云朵', dot: '#318eff', bg: 'linear-gradient(135deg,#eaf4ff,#d9ecff)' },
      { id: 'peach', label: '白桃', dot: '#ff7e6b', bg: 'linear-gradient(135deg,#fff0ec,#ffe2db)' },
      { id: 'sesame', label: '芝麻', dot: '#222226', bg: 'linear-gradient(135deg,#f3f3f5,#e5e5ea)' },
      { id: 'candy', label: '糖果', dot: '#7364ff', bg: 'linear-gradient(135deg,#f0edff,#ffeaf5)' },
    ];
    const appModes = [
      { id: 'auto', label: '自动' },
      { id: 'light', label: '浅色' },
      { id: 'dark', label: '深色' },
    ];
    const frostModes = [
      { id: 'soft', label: '轻雾' },
      { id: 'medium', label: '标准' },
      { id: 'deep', label: '浓磨砂' },
    ];
    const seasonalModes = [
      { id: 'color', label: '原色' },
      { id: 'mono', label: '单色' },
      { id: 'off', label: '屏蔽' },
    ];

    const overrideKeys = tCfg && tCfg.overrides ? Object.keys(tCfg.overrides) : [];
    const family = tCfg?.family || 'suite';
    const variant = tCfg?.variant || 'spring';
    const opts = tCfg?.options || {};

    const activeCardId = !tCfg?.enabled
      ? ''
      : family === 'archive'
        ? 'family:archive'
        : family === 'mochi'
          ? 'family:mochi'
          : `suite:${variant}`;

    const themeCards = [
      {
        id: 'suite:auto',
        name: '跟随系统',
        sub: '自动素白 / 暗夜',
        preview: 'background:linear-gradient(135deg,#f8f9fb 0 50%,#1c1f26 50% 100%);',
        bar: 'background:linear-gradient(90deg,#1b1d22 0 50%,#f2f3f6 50% 100%);',
      },
      {
        id: 'suite:her',
        name: '素白',
        sub: '清爽浅灰白',
        preview: 'background:linear-gradient(180deg,#ffffff,#f3f4f7);',
        bar: 'background:#1b1d22;',
      },
      {
        id: 'suite:spring',
        name: '春带彩',
        sub: '紫黄翠淡彩光',
        preview: 'background:radial-gradient(circle at 20% 20%,rgba(196,178,255,.55),transparent 58%),radial-gradient(circle at 82% 80%,rgba(126,230,196,.48),transparent 55%),#faf9fc;',
        bar: 'background:linear-gradient(90deg,#9b7df7,#e8c668,#59c9a5);',
      },
      {
        id: 'suite:night',
        name: '暗夜',
        sub: '深炭柔和暗色',
        preview: 'background:linear-gradient(180deg,#1f222a,#15171c);',
        bar: 'background:#d6dae4;',
      },
      {
        id: 'family:archive',
        name: '档案',
        sub: '克制线条与信号色',
        preview: 'background:linear-gradient(180deg,#f7f7f5,#ecece8);',
        bar: `background:${esc(family === 'archive' && tCfg?.accent ? tCfg.accent : '#ff6b00')};`,
      },
      {
        id: 'family:mochi',
        name: '麻薯',
        sub: '四色通透毛玻璃',
        preview: (() => {
          const hit = mochiVariants.find((m) => m.id === (family === 'mochi' ? variant : 'peach'));
          return `background:${hit ? hit.bg : 'linear-gradient(135deg,#fff0ec,#e6f0ff)'};`;
        })(),
        bar: `background:${esc(family === 'mochi' && tCfg?.accent ? tCfg.accent : '#ff7e6b')};`,
      },
    ];

    let subToolbar = '';
    let advSection = '';
    if (tCfg && tCfg.enabled && (family === 'archive' || family === 'mochi')) {
      const mochiPickHtml = family === 'mochi' ? `
        <div class="theme-sub-group">
          <span class="theme-sub-lbl">配色</span>
          <div class="theme-vchips">
            ${mochiVariants.map((m) => `
              <button type="button" class="theme-vchip ${variant === m.id ? 'active' : ''}" data-theme-mochi-var="${m.id}">
                <span class="theme-vdot" style="background:${m.dot}"></span>${m.label}
              </button>
            `).join('')}
          </div>
        </div>
      ` : '';

      subToolbar = `
        <div class="theme-sub-bar">
          ${mochiPickHtml}
          <div class="theme-sub-group">
            <span class="theme-sub-lbl">明暗</span>
            <div class="seg-group">
              ${appModes.map((m) => `
                <button type="button" class="seg-btn ${tCfg.appearance === m.id ? 'active' : ''}" data-theme-app="${m.id}">${m.label}</button>
              `).join('')}
            </div>
          </div>
        </div>
      `;

      const presetAccents = family === 'archive'
        ? ['#ff6b00', '#e52521', '#1d63b8', '#09090b']
        : ['#318eff', '#ff7e6b', '#222226', '#7364ff'];
      const curAcc = (tCfg.accent || presetAccents[0]).toLowerCase();

      const extraStyleRow = family === 'archive' ? `
        <div class="setting-row">
          <div class="setting-label">
            <b>四角定位标</b>
            <small>在空会话主页展示定位角标与底栏追踪器。</small>
          </div>
          <label class="switch">
            <input type="checkbox" data-theme-opt="chassis" ${opts.chassis !== false ? 'checked' : ''} />
            <span class="slider"></span>
          </label>
        </div>
      ` : `
        <div class="setting-row">
          <div class="setting-label">
            <b>毛玻璃厚度</b>
            <small>调节侧栏、输入框与模块浮窗的磨砂层次。</small>
          </div>
          <div class="seg-group">
            ${frostModes.map((m) => `
              <button type="button" class="seg-btn ${(opts.frost || 'medium') === m.id ? 'active' : ''}" data-theme-frost="${m.id}">${m.label}</button>
            `).join('')}
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <b>主页小麻薯伴侣</b>
            <small>在空会话主页显示随配色变化的小麻薯。</small>
          </div>
          <label class="switch">
            <input type="checkbox" data-theme-opt="companion" ${opts.companion !== false ? 'checked' : ''} />
            <span class="slider"></span>
          </label>
        </div>
      `;

      advSection = `
        <div class="theme-adv">
          <button type="button" class="theme-adv-toggle" id="hs-theme-adv-toggle" aria-expanded="${state.themeAdvOpen ? 'true' : 'false'}">
            <span>外观微调</span>
            <span class="theme-adv-hint">强调色${family === 'mochi' ? ' · 磨砂 · 小麻薯' : ' · 角标'} · 动效</span>
            <span class="theme-adv-arrow">${state.themeAdvOpen ? '▾' : '▸'}</span>
          </button>
          ${state.themeAdvOpen ? `
            <div class="theme-adv-body">
              <div class="setting-row">
                <div class="setting-label">
                  <b>强调色</b>
                  <small>选预设色点或自定义色值。</small>
                </div>
                <div class="btn-row">
                  ${presetAccents.map((hex) => `
                    <button type="button" class="theme-sw ${curAcc === hex ? 'active' : ''}" data-theme-accent-preset="${hex}" style="background:${hex}" data-tip="${hex}" aria-label="强调色 ${hex}"></button>
                  `).join('')}
                  <input type="color" id="hs-theme-accent-color" value="${esc(curAcc)}" style="width:24px;height:24px;padding:0;border:1px solid var(--line-2);border-radius:6px;background:transparent;cursor:pointer;" />
                  <input type="text" id="hs-theme-accent-hex" class="field-input" value="${esc(curAcc.toUpperCase())}" maxlength="7" style="width:76px;height:24px;padding:2px 6px;font-size:11.5px;border:1px solid var(--line-2);border-radius:6px;background:var(--input-bg);color:var(--ink);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;" />
                  <button type="button" class="btn btn-ghost" id="hs-theme-accent-reset" style="padding:3px 8px;font-size:11.5px;">重置</button>
                </div>
              </div>
              ${extraStyleRow}
              <div class="setting-row">
                <div class="setting-label">
                  <b>季节特效</b>
                  <small>控制节日积雪与霜花层的显示方式。</small>
                </div>
                <div class="seg-group">
                  ${seasonalModes.map((m) => `
                    <button type="button" class="seg-btn ${(opts.seasonal || 'color') === m.id ? 'active' : ''}" data-theme-seasonal="${m.id}">${m.label}</button>
                  `).join('')}
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-label">
                  <b>减弱动效</b>
                  <small>降低弹簧回弹与流光过渡强度。</small>
                </div>
                <label class="switch">
                  <input type="checkbox" data-theme-opt="reduceMotion" ${opts.reduceMotion ? 'checked' : ''} />
                  <span class="slider"></span>
                </label>
              </div>
            </div>
          ` : ''}
        </div>
      `;
    }

    const themeSection = tCfg ? `
      <div class="setting-group">
        <div class="setting-row" style="padding-bottom:${tCfg.enabled ? '12px' : '0'};">
          <div class="setting-label">
            <b>启用统一主题</b>
            <small>同步联动主界面、全部 6 个模块与独立网页端。</small>
          </div>
          <div class="btn-row">
            ${overrideKeys.length > 0 ? `<button type="button" class="btn btn-ghost" id="hs-theme-clear-ov" data-tip="当前单独覆写：${esc(overrideKeys.join('、'))}" style="padding:4px 9px;font-size:11.5px;">重置单模块覆写 (${overrideKeys.length})</button>` : ''}
            <label class="switch">
              <input type="checkbox" id="hs-theme-enable" ${tCfg.enabled ? 'checked' : ''} />
              <span class="slider"></span>
            </label>
          </div>
        </div>
        ${tCfg.enabled ? `
          <div class="theme-cards" role="radiogroup" aria-label="全局主题">
            ${themeCards.map((c) => `
              <button type="button" class="theme-card ${activeCardId === c.id ? 'active' : ''}" data-theme-card="${c.id}" aria-pressed="${activeCardId === c.id ? 'true' : 'false'}">
                <span class="theme-card-preview" style="${c.preview}">
                  <span class="theme-card-bar" style="${c.bar}"></span>
                </span>
                <span class="theme-card-meta">
                  <b>${c.name}</b>
                  <small>${c.sub}</small>
                </span>
              </button>
            `).join('')}
          </div>
          ${subToolbar}
          ${advSection}
        ` : ''}
      </div>
    ` : `
      <div class="empty-tip">
        当前未启用「主题外观」模块（或尚未加载完成）。如需换肤与管理侧栏显隐，请先在「模块卡片」中开启 <b>主题外观</b>。
      </div>
    `;

    const navRows = navItems.length > 0 ? navItems.map((it) => `
      <label class="nav-check-row">
        <span class="nav-check-label">${esc(it.label)}</span>
        <input type="checkbox" data-nav-key="${esc(it.key)}" ${it.visible ? 'checked' : ''} />
      </label>
    `).join('') : `
      <div class="muted" style="padding:6px 0;">暂未检测到可管理的侧栏菜单项（请确认已启用「主题外观」模块）。</div>
    `;

    return `
      <div class="sec-head">
        <div>
          <h3>外观与侧栏</h3>
          <p class="sub">选定全局主题后全端同步；在单个模块菜单里也可为该模块单独换肤。</p>
        </div>
      </div>
      ${themeSection}
      <div class="setting-group" style="margin-top:14px;">
        <div class="setting-row" style="border-top:0;padding-top:0;">
          <div class="setting-label">
            <b>左侧栏菜单显示</b>
            <small>取消勾选即可隐藏对应入口，随时可在此恢复。</small>
          </div>
          ${navItems.length > 0 ? '<button type="button" class="btn btn-ghost" id="hs-nav-reset-btn">全部显示</button>' : ''}
        </div>
        <div class="nav-check-grid">${navRows}</div>
      </div>
    `;
  }

  function renderWorkspaceTab() {
    const cfg = state.config || {};
    return `
      <div class="sec-head">
        <div>
          <h3>工作区与模型配置</h3>
          <p class="sub">统一配置 Harness 角色工作区路径、称呼，以及任务管理自动重命名使用的轻量模型。</p>
        </div>
      </div>
      <div class="setting-group">
        <div class="form-stack">
          <label class="field">
            <span>本地 Harness 工作区目录（存放 06_Agents 角色与工作区文件）</span>
            <input id="hs-ws-input" type="text" value="${esc(cfg.workspaceDir || '')}" placeholder="~/Documents/HarnessWorkspace" />
          </label>
          <div class="form-two">
            <label class="field">
              <span>你的称呼</span>
              <input id="hs-user-input" type="text" value="${esc(cfg.userName || '你')}" />
            </label>
            <label class="field">
              <span>默认助手称呼</span>
              <input id="hs-asst-input" type="text" value="${esc(cfg.assistantName || '助手')}" />
            </label>
          </div>
          <label class="field">
            <span>任务管理自动重命名模型（留空默认 <code>gemini-4-neon-low</code>）</span>
            <input id="hs-rename-model-input" type="text" value="${esc(cfg.renameModel || '')}" placeholder="gemini-4-neon-low" />
            <small class="field-hint">用于 <code>daily-session-hub</code> 会话自动重命名，建议指定低成本快速模型。</small>
          </label>
        </div>

      </div>

      <div class="setting-group" style="margin-top:14px;">
        <div class="setting-label" style="margin-bottom:10px;">
          <b>@@角色化速查（在任意会话中直接输入即可调度对应插件）</b>
        </div>
        <div class="cheat-grid">
          <div><code>@@角色管理</code> 角色花名册、四步新建角色</div>
          <div><code>@@任务管理</code> 聚拢今日会话、推进待办</div>
          <div><code>@@系统中控</code> 12 项健康体检与上下文透视</div>
          <div><code>@@团队通讯</code> 多源收件箱与助手值守草稿</div>
          <div><code>@@思维行囊</code> 灵感便签、悬浮 Pin 球</div>
          <div><code>@@超级小熊</code> 今日战绩与夸夸时间线</div>
        </div>
      </div>
    `;
  }

  function renderDoctorTab() {
    const doc = state.doctor;
    const score = doc?.score ?? '--';
    const gradeLabel = doc?.gradeLabel || '检测中';
    const checks = doc?.checks || [];
    const rows = checks.map((c) => {
      const icon = c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✕';
      return `
        <div class="check-row">
          <span class="check-icon ${esc(c.status)}">${icon}</span>
          <div class="check-body">
            <div class="check-title">${esc(c.title)}</div>
            <div class="check-detail">${esc(c.detail)}</div>
            ${c.fix ? `<div class="check-fix">建议：${esc(c.fix)}</div>` : ''}
          </div>
        </div>
      `;
    }).join('');

    const ver = state.localVersion?.version || state.catalog?.version || '0.1.0';
    const localSha = state.localVersion?.localSha || '';
    const upd = state.updateInfo;
    let updSummary = `当前版本 v${ver}${localSha ? ` @ ${localSha}` : ''}，点击检测远端是否有新版本。`;
    if (upd) {
      if (!upd.ok) {
        updSummary = upd.error || '检查更新失败，可稍后重试或运行 harness-studio update。';
      } else if (upd.updated) {
        updSummary = `${upd.message || '更新完成'} ${upd.impact?.reloadHint || ''}`;
      } else if (upd.hasUpdate) {
        updSummary = `发现 ${upd.behind} 个新提交（${upd.localSha} → ${upd.remoteSha}）。${upd.impact?.reloadHint || ''}`;
      } else {
        updSummary = `已是最新版本（v${upd.version || ver}${upd.localSha ? ` @ ${upd.localSha}` : ''}）。`;
      }
    }

    return `
      <div class="sec-head">
        <div>
          <h3>环境体检与开源共创</h3>
          <p class="sub">当前本地适配度 <b>${esc(score)}/100（${esc(gradeLabel)}）</b>，遇到问题可一键导出脱敏诊断包。</p>
        </div>
        <div class="btn-row">
          <button class="btn btn-ghost" id="hs-recheck-btn" ${state.busy ? 'disabled' : ''}>重新体检</button>
          <button class="btn btn-primary" id="hs-copy-diag-btn">复制脱敏诊断包</button>
        </div>
      </div>

      <div class="setting-group" style="margin-bottom:14px;">
        <div class="setting-row" style="border-top:0;padding-top:0;">
          <div class="setting-label">
            <b>版本检测与一键更新</b>
            <small>${esc(updSummary)}</small>
          </div>
          <div class="btn-row">
            <button class="btn btn-ghost" id="hs-check-upd-btn" ${state.busy ? 'disabled' : ''}>检测更新</button>
            ${upd?.ok && upd?.hasUpdate && !upd?.updated ? `<button class="btn btn-primary" id="hs-run-upd-btn" ${state.busy ? 'disabled' : ''}>一键更新</button>` : ''}
            <button class="btn btn-ghost" id="hs-copy-upd-btn">复制更新命令</button>
          </div>
        </div>
      </div>

      <div class="checks-list">${rows}</div>

      <div class="setting-group" style="margin-top:14px;">
        <div class="setting-row" style="border-top:0;padding-top:0;align-items:flex-start;">
          <div class="setting-label">
            <b>免 GitHub 账号快速反馈（推荐内部同事使用）</b>
            <small>无需登录 GitHub：写一句话即可一键导出本地脱敏反馈文件，直接拖进飞书/微信群发给维护者。${state.feedbackExportPath ? ` 最近导出：${esc(state.feedbackExportPath)}` : ''}</small>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center;">
          <div class="seg-group" id="hs-fb-cat-group" role="radiogroup" aria-label="反馈类型">
            ${['体验建议', 'Bug 报错', '环境适配'].map((cat) => `
              <button type="button" class="seg-btn ${state.feedbackCategory === cat ? 'active' : ''}" data-fb-cat="${esc(cat)}">${esc(cat)}</button>
            `).join('')}
          </div>
          <input id="hs-fb-summary" class="field-input" style="flex:1;min-width:200px;" placeholder="一句话说说遇到的问题或建议（可留空直接导出诊断）" value="${esc(state.feedbackSummary)}" />
        </div>
        <div class="btn-row" style="margin-top:10px;">
          <button class="btn btn-primary" id="hs-fb-export-btn" ${state.busy ? 'disabled' : ''}>导出反馈文件（发群用）</button>
          <button class="btn btn-ghost" id="hs-fb-copy-btn" ${state.busy ? 'disabled' : ''}>复制完整反馈</button>
          <a class="btn btn-ghost" href="https://github.com/yiliqi78/harness-studio/issues/new/choose" target="_blank" rel="noreferrer">GitHub 提交 Issue ↗</a>
          <a class="btn btn-ghost" href="https://github.com/yiliqi78/harness-studio" target="_blank" rel="noreferrer">GitHub 仓库 ↗</a>
        </div>
      </div>
    `;
  }

  function sharedCss(dark) {
    // Strictly aligned with Harness UI tokens v0.8.2 (shared/design/tokens.css)
    const vars = dark
      ? `--paper:#181a1f;--surface:#20232a;--card:#23262e;--card-on:#272b34;--raise:#2c303a;--ink:#f2f3f6;--ink-2:rgba(242,243,246,.74);--ink-3:rgba(242,243,246,.52);--line:rgba(255,255,255,.1);--line-2:rgba(255,255,255,.16);--fill-1:rgba(255,255,255,.05);--fill-2:rgba(255,255,255,.09);--acc:#f2f3f6;--on-acc:#181a1f;--ok:#34d399;--ok-bg:rgba(52,211,153,.14);--warn:#fbbf24;--warn-bg:rgba(251,191,36,.14);--fail:#f87171;--fail-bg:rgba(248,113,113,.14);--input-bg:#16181d;`
      : `--paper:#ffffff;--surface:#fafafb;--card:#ffffff;--card-on:#fafafb;--raise:#ffffff;--ink:#1b1d22;--ink-2:rgba(27,29,34,.74);--ink-3:rgba(27,29,34,.54);--line:rgba(27,29,34,.09);--line-2:rgba(27,29,34,.15);--fill-1:rgba(27,29,34,.04);--fill-2:rgba(27,29,34,.07);--acc:#23262d;--on-acc:#fafafb;--ok:#0ea361;--ok-bg:rgba(14,163,97,.11);--warn:#c47a12;--warn-bg:rgba(227,148,32,.14);--fail:#d93036;--fail-bg:rgba(230,56,57,.12);--input-bg:#ffffff;`;
    return `
      *{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Helvetica Neue",sans-serif;}
      :host{${vars}}
      .pane-shell{width:100%;height:100%;background:var(--paper);color:var(--ink);display:flex;flex-direction:column;overflow:hidden;border-left:1px solid var(--line);}
      .pane-header{flex:none;padding:20px 26px 14px;border-bottom:1px solid var(--line);background:var(--paper);}
      .top-header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;}
      .top-title{display:flex;align-items:center;gap:8px;}
      .top-title h2{margin:0;font-size:16px;font-weight:600;letter-spacing:-.01em;color:var(--ink);}
      .ver-pill{font-size:11px;font-weight:500;padding:1px 7px;border-radius:999px;background:var(--fill-2);color:var(--ink-3);}
      .sub-tabs{display:inline-flex;gap:2px;padding:3px;border-radius:9px;background:var(--fill-1);border:1px solid var(--line);max-width:100%;overflow-x:auto;}
      .sub-tab{border:0;background:transparent;color:var(--ink-3);padding:5px 12px;border-radius:6px;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background-color .14s ease,color .14s ease;}
      .sub-tab:hover{color:var(--ink);}
      .sub-tab.active{background:var(--raise);color:var(--ink);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08);}
      .pane-scroll{flex:1;min-height:0;overflow-y:auto;padding:18px 26px 28px;}
      .pane-inner{width:100%;max-width:740px;}
      .sec-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px;}
      .sec-head h3{margin:0;font-size:14px;font-weight:600;color:var(--ink);}
      .sec-head .sub{margin:3px 0 0;font-size:12px;color:var(--ink-3);line-height:1.5;}
      .mod-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px;}
      .mod-card{border:1px solid var(--line);border-radius:11px;padding:12px 13px;background:var(--card);display:flex;flex-direction:column;gap:8px;transition:border-color .14s ease,background-color .14s ease;}
      .mod-card:hover{border-color:var(--line-2);}
      .mod-card.is-on{background:var(--card-on);border-color:var(--line-2);}
      .mod-head{display:flex;align-items:center;justify-content:space-between;gap:10px;}
      .mod-title-row{display:flex;align-items:center;gap:9px;min-width:0;}
      .mod-icon{width:28px;height:28px;border-radius:7px;background:var(--fill-1);border:1px solid var(--line);display:inline-flex;align-items:center;justify-content:center;color:var(--ink-2);flex:none;}
      .mod-icon svg{width:15px;height:15px;}
      .mod-title-block{min-width:0;}
      .mod-name-line{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
      .mod-name{font-size:13px;font-weight:600;color:var(--ink);}
      .mod-role-tag{font-size:10.5px;padding:1px 6px;border-radius:5px;background:var(--fill-1);color:var(--ink-3);font-weight:500;}
      .mod-desc{margin:0;font-size:12px;color:var(--ink-2);line-height:1.5;flex:1;}
      .mod-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:2px;}
      .badge{display:inline-flex;align-items:center;gap:5px;font-size:11px;padding:2px 7px;border-radius:999px;font-weight:500;}
      .badge .dot{width:5px;height:5px;border-radius:50%;background:currentColor;}
      .badge-ok{background:var(--ok-bg);color:var(--ok);}
      .badge-warn{background:var(--warn-bg);color:var(--warn);}
      .badge-muted{background:var(--fill-1);color:var(--ink-3);}
      .wake-chip{font-size:11px;padding:1px 6px;border-radius:5px;background:var(--fill-1);color:var(--ink-2);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}
      .switch{position:relative;display:inline-block;width:34px;height:19px;flex:none;}
      .switch input{opacity:0;width:0;height:0;}
      .slider{position:absolute;inset:0;cursor:pointer;background:var(--fill-2);border:1px solid var(--line);border-radius:999px;transition:.16s;}
      .slider:before{position:absolute;content:"";height:13px;width:13px;left:2px;top:2px;background:#fff;border-radius:50%;transition:.16s;box-shadow:0 1px 2px rgba(0,0,0,.22);}
      .switch input:checked + .slider{background:var(--acc);border-color:var(--acc);}
      .switch input:checked + .slider:before{transform:translateX(15px);background:var(--on-acc);}
      .workspace-pick{margin-bottom:1em;}
      .workspace-choice{white-space:normal;overflow-wrap:anywhere;height:auto;max-width:100%;}
      .workspace-choice[aria-pressed=true]{background:var(--fill-2);}
      .action-bar{flex:none;padding:10px 13px;border-radius:10px;border:1px solid var(--line);background:var(--surface);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;}
      .setting-group{border:1px solid var(--line);border-radius:11px;padding:13px 15px;background:var(--surface);}
      .setting-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:11px 0;border-top:1px solid var(--line);flex-wrap:wrap;}
      .setting-row:first-child{border-top:0;padding-top:0;}
      .setting-row:last-child{padding-bottom:0;}
      .setting-label{display:flex;flex-direction:column;gap:2px;flex:1 1 220px;min-width:0;}
      .setting-label b{font-size:12.5px;font-weight:600;color:var(--ink);}
      .setting-label small{font-size:11.5px;color:var(--ink-3);line-height:1.45;}
      .seg-group{display:inline-flex;gap:2px;padding:3px;border-radius:8px;background:var(--fill-1);border:1px solid var(--line);}
      .seg-btn{border:0;background:transparent;color:var(--ink-3);padding:4px 10px;border-radius:6px;font-size:12px;font-weight:500;cursor:pointer;}
      .seg-btn:hover{color:var(--ink);}
      .seg-btn.active{background:var(--raise);color:var(--ink);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08);}
      .theme-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;padding-top:12px;border-top:1px solid var(--line);}
      .theme-card{display:flex;flex-direction:column;gap:7px;padding:7px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink);text-align:left;cursor:pointer;transition:border-color .14s ease,box-shadow .14s ease,transform .12s ease;}
      .theme-card:hover{border-color:var(--line-2);}
      .theme-card:focus-visible{outline:none;box-shadow:0 0 0 2px var(--line-2);}
      .theme-card.active{border-color:var(--acc);box-shadow:0 0 0 1px var(--acc);}
      .theme-card-preview{position:relative;display:block;width:100%;height:38px;border-radius:6px;border:1px solid rgba(128,128,136,.16);overflow:hidden;}
      .theme-card-bar{position:absolute;left:7px;bottom:7px;width:28px;height:6px;border-radius:999px;box-shadow:0 1px 2px rgba(0,0,0,.12);}
      .theme-card-meta{display:flex;flex-direction:column;gap:1px;padding:0 2px;}
      .theme-card-meta b{font-size:12.5px;font-weight:600;color:var(--ink);}
      .theme-card-meta small{font-size:11px;color:var(--ink-3);}
      .theme-sub-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:11px;padding-top:11px;border-top:1px solid var(--line);}
      .theme-sub-group{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
      .theme-sub-lbl{font-size:12px;font-weight:500;color:var(--ink-3);}
      .theme-vchips{display:inline-flex;gap:5px;flex-wrap:wrap;}
      .theme-vchip{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 9px;border-radius:7px;border:1px solid var(--line);background:var(--card);color:var(--ink-2);font-size:12px;font-weight:500;cursor:pointer;transition:border-color .12s ease,background-color .12s ease,color .12s ease;}
      .theme-vchip:hover{color:var(--ink);border-color:var(--line-2);}
      .theme-vchip.active{background:var(--raise);color:var(--ink);font-weight:600;border-color:var(--acc);}
      .theme-vdot{width:9px;height:9px;border-radius:50%;flex:none;box-shadow:inset 0 0 0 1px rgba(0,0,0,.14);}
      .theme-adv{margin-top:11px;padding-top:8px;border-top:1px solid var(--line);}
      .theme-adv-toggle{display:flex;align-items:center;gap:8px;width:100%;padding:5px 2px;border:0;background:transparent;color:var(--ink-2);font-size:12px;font-weight:600;cursor:pointer;text-align:left;}
      .theme-adv-toggle:hover{color:var(--ink);}
      .theme-adv-hint{font-size:11.5px;font-weight:400;color:var(--ink-3);}
      .theme-adv-arrow{margin-left:auto;font-size:12px;color:var(--ink-3);}
      .theme-adv-body{margin-top:6px;padding:4px 10px;border-radius:9px;background:var(--card);border:1px solid var(--line);}
      .theme-sw{width:20px;height:20px;border-radius:50%;border:2px solid transparent;cursor:pointer;box-shadow:inset 0 0 0 1px rgba(0,0,0,.16);}
      .theme-sw.active{border-color:var(--ink);transform:scale(1.08);}
      .nav-check-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px;margin-top:10px;}
      .nav-check-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:8px;background:var(--card);border:1px solid var(--line);cursor:pointer;font-size:12px;color:var(--ink);}
      .nav-check-row input{accent-color:var(--acc);width:14px;height:14px;cursor:pointer;}
      .nav-check-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
      .form-stack{display:flex;flex-direction:column;gap:11px;}
      .form-two{display:grid;grid-template-columns:1fr 1fr;gap:10px;}
      .field{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--ink-2);}
      .field input{border:1px solid var(--line-2);border-radius:8px;padding:7px 10px;font-size:12.5px;color:var(--ink);background:var(--input-bg);outline:none;width:100%;}
      .field input:focus{border-color:var(--acc);}
      .field-hint{font-size:11px;color:var(--ink-3);}
      .field code,.cheat-grid code{background:var(--fill-2);color:var(--ink);padding:1px 5px;border-radius:4px;font-size:11px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}
      .cheat-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;font-size:12px;color:var(--ink-2);}
      .checks-list{display:flex;flex-direction:column;gap:7px;}
      .check-row{display:flex;gap:10px;padding:9px 12px;border:1px solid var(--line);border-radius:9px;background:var(--card);}
      .check-icon{width:19px;height:19px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:700;flex:none;margin-top:1px;}
      .check-icon.pass{background:var(--ok-bg);color:var(--ok);}
      .check-icon.warn{background:var(--warn-bg);color:var(--warn);}
      .check-icon.fail{background:var(--fail-bg);color:var(--fail);}
      .check-title{font-size:12.5px;font-weight:600;color:var(--ink);}
      .check-detail{font-size:11.5px;color:var(--ink-2);margin-top:2px;word-break:break-word;}
      .check-fix{font-size:11.5px;color:var(--warn);margin-top:3px;}
      .btn-row{display:flex;gap:7px;flex-wrap:wrap;align-items:center;}
      .btn{border:1px solid var(--line-2);background:var(--card);color:var(--ink);padding:5px 11px;border-radius:7px;font-size:12px;font-weight:500;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:4px;transition:background-color .12s ease,border-color .12s ease;}
      .btn:hover{background:var(--fill-1);}
      .btn-primary{background:var(--acc);border-color:var(--acc);color:var(--on-acc);font-weight:600;}
      .btn-primary:hover{opacity:.92;background:var(--acc);}
      .btn-ghost{background:transparent;border-color:var(--line);}
      .btn:disabled{opacity:.5;cursor:not-allowed;}
      .muted{font-size:12px;color:var(--ink-3);}
      .empty-tip{padding:11px 13px;border-radius:9px;background:var(--surface);border:1px solid var(--line);font-size:12px;color:var(--ink-2);line-height:1.5;}
      .toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:var(--acc);color:var(--on-acc);padding:7px 14px;border-radius:999px;font-size:12px;box-shadow:0 8px 22px rgba(0,0,0,.22);z-index:10;}
      .backdrop{position:fixed;inset:0;background:rgba(15,23,42,.3);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:24px;}
      .modal{width:min(820px,92vw);height:min(80vh,720px);background:var(--paper);color:var(--ink);border:1px solid var(--line-2);border-radius:14px;box-shadow:0 24px 60px rgba(15,23,42,.22);display:flex;flex-direction:column;overflow:hidden;}
      .modal .pane-shell{border-left:0;}
      .close-btn{border:0;background:transparent;font-size:16px;color:var(--ink-3);cursor:pointer;padding:4px 8px;border-radius:6px;}
      @media(max-height:400px){
        .backdrop{padding:0;}
        .modal{height:100dvh;}
        .pane-header,.action-bar{padding:.4em .8em;}
        .top-header{margin-bottom:0;}
        .action-bar .muted{display:none;}
        .action-bar .btn{padding-inline:.6em;}
        .action-bar{justify-content:flex-end;}
      }
      .close-btn:hover{background:var(--fill-1);color:var(--ink);}
    `;
  }

  function buildInnerHtml(isModal) {
    const bodyHtml = activeTab === 'modules'
      ? renderModulesTab()
      : activeTab === 'appearance'
        ? renderAppearanceTab()
        : activeTab === 'workspace'
          ? renderWorkspaceTab()
          : renderDoctorTab();

    const docScore = state.doctor ? `${state.doctor.score}分` : '体检';
    const ver = state.catalog?.version || '0.1.0';
    return `
      <div class="pane-shell">
        <div class="pane-header">
          <div class="top-header">
            <div class="top-title">
              <h2>Harness Studio</h2>
              <span class="ver-pill">v${esc(ver)}</span>
            </div>
            ${isModal ? '<button class="close-btn" id="hs-close-btn" data-tip="关闭">✕</button>' : ''}
          </div>
          <div class="sub-tabs">
            <button class="sub-tab ${activeTab === 'modules' ? 'active' : ''}" data-tab="modules">模块卡片</button>
            <button class="sub-tab ${activeTab === 'appearance' ? 'active' : ''}" data-tab="appearance">外观与侧栏</button>
            <button class="sub-tab ${activeTab === 'workspace' ? 'active' : ''}" data-tab="workspace">工作区与模型</button>
            <button class="sub-tab ${activeTab === 'doctor' ? 'active' : ''}" data-tab="doctor">体检与反馈 (${esc(docScore)})</button>
          </div>
        </div>
        <div class="pane-scroll">
          <div class="pane-inner">${bodyHtml}</div>
        </div>
        ${activeTab === 'modules' ? renderModuleFooter() : ''}
        ${activeTab === 'workspace' ? `
        <div class="action-bar">
          <button class="btn btn-primary" id="hs-save-id-btn" ${state.busy ? 'disabled' : ''}>保存配置</button>
          <button class="btn btn-ghost" id="hs-init-ws-btn" ${state.busy ? 'disabled' : ''}>初始化工作区骨架</button>
        </div>
        ` : ''}
        ${state.toast ? `<div class="toast">${esc(state.toast)}</div>` : ''}
      </div>
    `;
  }

  function bindEvents(root, isModal) {
    if (isModal) {
      root.getElementById('hs-close-btn')?.addEventListener('click', () => setModalOpen(false));
      root.getElementById('hs-backdrop')?.addEventListener('click', (e) => {
        if (e.target && e.target.id === 'hs-backdrop') setModalOpen(false);
      });
    }
    root.querySelectorAll('[data-tab]').forEach((el) => {
      el.addEventListener('click', () => {
        activeTab = el.getAttribute('data-tab') || 'modules';
        renderAll();
      });
    });
    root.querySelectorAll('[data-toggle]').forEach((el) => {
      el.addEventListener('change', () => {
        const id = el.getAttribute('data-toggle');
        state.draftEnabled[id] = Boolean(el.checked);
        state.dirty = true;
        renderAll();
      });
    });
    root.querySelectorAll('[data-preset]').forEach((el) => {
      el.addEventListener('click', () => {
        const preset = el.getAttribute('data-preset');
        const mods = state.catalog?.modules || [];
        for (const m of mods) {
          state.draftEnabled[m.id] = preset === 'all' ? true : Boolean(m.defaultEnabled);
        }
        state.dirty = true;
        renderAll();
      });
    });
    root.getElementById('hs-main-workspace')?.addEventListener('input', (e) => {
      state.workspaceDraft = e.target.value;
      state.dirty = true;
      root.querySelectorAll('[data-project]').forEach((b) => b.setAttribute('aria-pressed', String(state.projects[b.dataset.project].dir === state.workspaceDraft)));
    });
    root.querySelectorAll('[data-project]').forEach((b) => b.addEventListener('click', () => {
      state.workspaceDraft = state.projects[b.dataset.project].dir;
      state.dirty = true;
      renderAll();
    }));
    root.querySelectorAll('[data-skin]').forEach((b) => b.addEventListener('click', () => {
      state.quickSkin = b.dataset.skin;
      if (state.quickSkin !== 'original') state.draftEnabled['harness-theme'] = true;
      state.dirty = true;
      renderAll();
    }));
    root.getElementById('hs-apply-btn')?.addEventListener('click', applyModules);
    root.getElementById('hs-recheck-btn')?.addEventListener('click', runDoctorNow);
    root.getElementById('hs-init-ws-btn')?.addEventListener('click', () => saveWorkspaceAndInit(true, root));
    root.getElementById('hs-save-id-btn')?.addEventListener('click', () => saveWorkspaceAndInit(false, root));
    root.getElementById('hs-copy-diag-btn')?.addEventListener('click', copyDiagnostic);
    root.getElementById('hs-check-upd-btn')?.addEventListener('click', checkUpdateNow);
    root.getElementById('hs-run-upd-btn')?.addEventListener('click', runUpdateNow);
    root.getElementById('hs-copy-upd-btn')?.addEventListener('click', copyUpdateCmd);
    root.querySelectorAll('[data-fb-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.feedbackCategory = btn.getAttribute('data-fb-cat') || '体验建议';
        renderAll();
      });
    });
    root.getElementById('hs-fb-summary')?.addEventListener('input', (e) => {
      state.feedbackSummary = e.target.value || '';
    });
    root.getElementById('hs-fb-export-btn')?.addEventListener('click', () => handleFeedbackAction(true, root));
    root.getElementById('hs-fb-copy-btn')?.addEventListener('click', () => handleFeedbackAction(false, root));

    root.getElementById('hs-theme-enable')?.addEventListener('change', (e) => {
      const api = window.__harnessTheme;
      if (!api) return;
      if (e.target.checked) api.setGlobalTheme({ enabled: true }, { clearOverrides: false });
      else api.disableHostTheme();
      showToast(e.target.checked ? '已启用统一主题皮肤' : '已还原原生宿主外观');
    });
    root.querySelectorAll('[data-theme-card]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cardId = btn.getAttribute('data-theme-card') || '';
        const api = window.__harnessTheme;
        if (!api?.setGlobalTheme || !cardId) return;
        const cur = api.getSettings?.() || {};
        if (cardId.startsWith('suite:')) {
          api.setGlobalTheme({ enabled: true, family: 'suite', variant: cardId.slice(6) });
        } else if (cardId === 'family:archive') {
          api.setGlobalTheme({ enabled: true, family: 'archive', variant: 'default' });
        } else if (cardId === 'family:mochi') {
          const nextVar = cur.family === 'mochi' ? cur.variant : 'peach';
          api.setGlobalTheme({ enabled: true, family: 'mochi', variant: nextVar });
        }
        showToast('已切换全局主题并同步全部模块');
      });
    });
    root.getElementById('hs-theme-adv-toggle')?.addEventListener('click', () => {
      state.themeAdvOpen = !state.themeAdvOpen;
      renderAll();
    });
    root.querySelectorAll('[data-theme-accent-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hex = btn.getAttribute('data-theme-accent-preset');
        if (hex) window.__harnessTheme?.setGlobalTheme?.({ accent: hex }, { clearOverrides: false });
        renderAll();
      });
    });
    root.querySelectorAll('[data-theme-mochi-var]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.getAttribute('data-theme-mochi-var');
        window.__harnessTheme?.setGlobalTheme?.({ enabled: true, family: 'mochi', variant: v });
        showToast('已切换麻薯配色并联动全模块');
      });
    });
    root.querySelectorAll('[data-theme-app]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const app = btn.getAttribute('data-theme-app');
        const cur = window.__harnessTheme?.getSettings?.() || {};
        window.__harnessTheme?.setGlobalTheme?.({ enabled: true, family: cur.family || 'mochi', variant: cur.variant, appearance: app });
        showToast('已切换浅色/深色模式');
      });
    });
    root.querySelectorAll('[data-theme-frost]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const frost = btn.getAttribute('data-theme-frost');
        window.__harnessTheme?.setGlobalTheme?.({ options: { frost } }, { clearOverrides: false });
        renderAll();
      });
    });
    root.querySelectorAll('[data-theme-seasonal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const seasonal = btn.getAttribute('data-theme-seasonal');
        window.__harnessTheme?.setGlobalTheme?.({ options: { seasonal } }, { clearOverrides: false });
        renderAll();
      });
    });
    root.querySelectorAll('[data-theme-opt]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const k = chk.getAttribute('data-theme-opt');
        if (!k) return;
        window.__harnessTheme?.setGlobalTheme?.({ options: { [k]: Boolean(chk.checked) } }, { clearOverrides: false });
        renderAll();
      });
    });
    const accColor = root.getElementById('hs-theme-accent-color');
    const accHex = root.getElementById('hs-theme-accent-hex');
    if (accColor) {
      accColor.addEventListener('change', (e) => {
        const val = String(e.target.value || '').trim();
        if (val) window.__harnessTheme?.setGlobalTheme?.({ accent: val }, { clearOverrides: false });
        renderAll();
      });
    }
    if (accHex) {
      accHex.addEventListener('change', (e) => {
        const val = String(e.target.value || '').trim();
        if (/^#?[0-9a-f]{6}$/i.test(val)) {
          window.__harnessTheme?.setGlobalTheme?.({ accent: val.startsWith('#') ? val : '#' + val }, { clearOverrides: false });
        }
        renderAll();
      });
    }
    root.getElementById('hs-theme-accent-reset')?.addEventListener('click', () => {
      const cur = window.__harnessTheme?.getSettings?.() || {};
      const T = window.HarnessThemes;
      const defAcc = T ? T.getDefaultAccent(cur.family, cur.variant) : '';
      if (defAcc) window.__harnessTheme?.setGlobalTheme?.({ accent: defAcc }, { clearOverrides: false });
      renderAll();
    });
    root.getElementById('hs-theme-clear-ov')?.addEventListener('click', () => {
      window.__harnessTheme?.clearAllOverrides?.();
      showToast('全部模块已恢复跟随全局主题');
    });
    root.querySelectorAll('[data-nav-key]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const key = chk.getAttribute('data-nav-key');
        const api = window.__harnessTheme;
        if (!api?.setSidebarItemVisible || !key) return;
        api.setSidebarItemVisible(key, Boolean(chk.checked));
      });
    });
    root.getElementById('hs-nav-reset-btn')?.addEventListener('click', () => {
      const api = window.__harnessTheme;
      if (!api?.resetSidebarItems) return;
      api.resetSidebarItems();
      showToast('已恢复显示全部侧栏菜单项');
    });
  }

  function renderAll() {
    const dark = isDarkMode();
    if (paneShadow) {
      if (!embeddedOpen) {
        paneShadow.replaceChildren();
        if (paneHost) paneHost.style.display = 'none';
      } else {
        const prevScroll = paneShadow.querySelector('.pane-scroll')?.scrollTop || 0;
        syncPanePosition();
        window.HarnessUI.renderInto(paneShadow, `<style>${sharedCss(dark)}</style>${buildInnerHtml(false)}`);
        const nextScroll = paneShadow.querySelector('.pane-scroll');
        if (nextScroll && prevScroll > 0) nextScroll.scrollTop = prevScroll;
        bindEvents(paneShadow, false);
      }
    }
    if (modalShadow) {
      if (!modalOpen) {
        modalShadow.replaceChildren();
        if (modalHost) modalHost.style.pointerEvents = 'none';
      } else {
        const prevScroll = modalShadow.querySelector('.pane-scroll')?.scrollTop || 0;
        modalHost.style.pointerEvents = 'auto';
        window.HarnessUI.renderInto(modalShadow, `
          <style>${sharedCss(dark)}</style>
          <div class="backdrop" id="hs-backdrop">
            <div class="modal" role="dialog" aria-label="Harness Studio 引导中心">
              ${buildInnerHtml(true)}
            </div>
          </div>
        `);
        const nextScroll = modalShadow.querySelector('.pane-scroll');
        if (nextScroll && prevScroll > 0) nextScroll.scrollTop = prevScroll;
        bindEvents(modalShadow, true);
      }
    }
  }

  function onResize() {
    if (embeddedOpen) syncPanePosition();
  }

  let observerTimer = null;

  function scheduleEnsureSettingsMenu() {
    if (disposed || observerTimer) return;
    observerTimer = setTimeout(() => {
      observerTimer = null;
      if (!disposed) ensureSettingsMenu();
    }, 120);
  }

  function onThemeChange() {
    if (!disposed && (embeddedOpen || modalOpen)) renderAll();
  }

  function tryAutoOpenOnboarding() {
    if (!pendingAutoOnboarding || disposed || modalOpen || embeddedOpen || state.config?.onboardingCompleted) return;
    if (/^\/onboarding(\/|$)/i.test(location.pathname)) return;
    pendingAutoOnboarding = false;
    setModalOpen(true, 'modules');
  }

  function start() {
    ensureSettingsMenu();
    window.addEventListener('harness:theme-change', onThemeChange);
    scanTimer = setInterval(() => {
      tryAutoOpenOnboarding();
      ensureSettingsMenu();
      if (embeddedOpen) syncPanePosition();
    }, 600);
    if (!resizeBound) {
      resizeBound = true;
      window.addEventListener('resize', onResize);
    }
    try {
      domObserver = new MutationObserver(() => {
        scheduleEnsureSettingsMenu();
      });
      domObserver.observe(document.body, { childList: true, subtree: true });
    } catch {}
    tryAutoOpenOnboarding();
  }

  function stop() {
    disposed = true;
    window.removeEventListener('harness:theme-change', onThemeChange);
    if (scanTimer) clearInterval(scanTimer);
    if (observerTimer) {
      clearTimeout(observerTimer);
      observerTimer = null;
    }
    if (resizeBound) {
      window.removeEventListener('resize', onResize);
      resizeBound = false;
    }
    try { domObserver?.disconnect(); } catch {}
    try { document.getElementById(MENU_WRAP_ID)?.remove(); } catch {}
    try { document.getElementById(MENU_STYLE_ID)?.remove(); } catch {}
    try { document.getElementById(LEGACY_SETTINGS_SEC_ID)?.remove(); } catch {}
    try { document.querySelector(`[data-testid="${LEGACY_NAV_TEST_ID}"]`)?.remove(); } catch {}
    try { paneHost?.remove(); } catch {}
    try { modalHost?.remove(); } catch {}
  }

  window.__harnessStudio = {
    codeHash: CODE_HASH,
    resolveRpc,
    open: (tab) => setModalOpen(true, tab),
    close: () => { setModalOpen(false); setEmbeddedOpen(false); },
    stop,
  };

  start();
})();
